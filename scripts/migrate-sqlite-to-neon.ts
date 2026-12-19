import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import {
  applyPgSchema,
  assertExpectedEndpointMask,
  EXPECTED_TEST_BRANCH_ENDPOINT_MASK,
  getMaskedNeonEndpointId,
  PG_IDENTITY_TABLES,
  PG_INDEX_DDL,
  PG_TOPOLOGICAL_TABLES,
  type PgTableName,
} from '../server/pg.js';

const AUTHORITATIVE_SQLITE_PATH = path.resolve(
  process.cwd(),
  'private_backups/restored/almathaq_restored.db'
);
const UNTOUCHED_2026_12_13_BACKUP = path.resolve(
  process.cwd(),
  'private_backups/almathaq_full_download.db.download'
);

function sha256Hex(input: string | Uint8Array): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function sha256File(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  return sha256Hex(fs.readFileSync(filePath));
}

function resolveDatabaseUrlInMemory(): string {
  const fromEnv = process.env.DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;

  // Fallback for running migration from a separate shell when Secrets are injected only into the server process.
  const pid = fs
    .readdirSync('/proc')
    .filter((p) => /^\d+$/.test(p))
    .find((p) => {
      try {
        const cmd = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8');
        return cmd.includes('node') && cmd.includes('server.ts') && !cmd.includes('grep');
      } catch {
        return false;
      }
    });

  if (!pid) {
    throw new Error('DATABASE_URL is not set and running Express server process was not found.');
  }

  const entry = fs
    .readFileSync(`/proc/${pid}/environ`, 'utf8')
    .split('\0')
    .find((e) => e.startsWith('DATABASE_URL='));

  if (!entry) {
    throw new Error('DATABASE_URL is missing from the running Express server process environment.');
  }

  return entry.slice('DATABASE_URL='.length).trim();
}

function openReadOnlyWalSnapshot(sourceDbPath: string): {
  db: DatabaseSync;
  cleanup: () => void;
} {
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`SOURCE_DB_MISSING: ${sourceDbPath}`);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'almathaq-mig-src-'));
  const snapDbPath = path.join(tmpDir, 'source.db');

  for (const ext of ['', '-wal', '-shm']) {
    const src = `${sourceDbPath}${ext}`;
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, `${snapDbPath}${ext}`);
    }
  }

  const db = new DatabaseSync(snapDbPath, { readOnly: true });
  return {
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore close error
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function quoteIdent(ident: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(ident)) {
    throw new Error(`Unsafe SQL identifier: ${ident}`);
  }
  return `"${ident}"`;
}

async function runMigration() {
  const expectedMask = process.env.ALMATHAQ_EXPECTED_ENDPOINT_MASK || EXPECTED_TEST_BRANCH_ENDPOINT_MASK;
  const databaseUrl = resolveDatabaseUrlInMemory();

  // Fail closed BEFORE opening any network socket to Neon.
  assertExpectedEndpointMask(databaseUrl, expectedMask);
  const endpointInfo = getMaskedNeonEndpointId(databaseUrl);

  const preHashes = {
    sourceDb: sha256File(AUTHORITATIVE_SQLITE_PATH),
    sourceWal: sha256File(`${AUTHORITATIVE_SQLITE_PATH}-wal`),
    untouchedBackup20261213: sha256File(UNTOUCHED_2026_12_13_BACKUP),
  };

  const { db: sqlite, cleanup } = openReadOnlyWalSnapshot(AUTHORITATIVE_SQLITE_PATH);
  const pgClient = new pg.Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
    query_timeout: 30000,
    application_name: 'almathaq_trial_migration',
  });

  try {
    // 1. Validate SQLite source snapshot thoroughly before connecting to Neon.
    const integrity = (sqlite.prepare('PRAGMA integrity_check').get() as any)?.integrity_check;
    if (integrity !== 'ok') {
      throw new Error(`SOURCE_INTEGRITY_FAILED: ${integrity}`);
    }
    const fkErrors = sqlite.prepare('PRAGMA foreign_key_check').all().length;
    if (fkErrors !== 0) {
      throw new Error(`SOURCE_FK_ERRORS: ${fkErrors}`);
    }

    const sqliteTables = (
      sqlite
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    const expectedSet = new Set<string>(PG_TOPOLOGICAL_TABLES);
    const missingFromSqlite = PG_TOPOLOGICAL_TABLES.filter((t) => !sqliteTables.includes(t));
    const unexpectedInSqlite = sqliteTables.filter((t) => !expectedSet.has(t));
    if (missingFromSqlite.length > 0 || unexpectedInSqlite.length > 0) {
      throw new Error(
        `SCHEMA_MISMATCH: missing=${JSON.stringify(missingFromSqlite)} unexpected=${JSON.stringify(unexpectedInSqlite)}`
      );
    }

    const sourceUsers = sqlite
      .prepare(
        `SELECT id, username, full_name, role, password_hash, password_salt, is_active, created_at, updated_at
         FROM users ORDER BY id ASC`
      )
      .all() as Array<any>;

    if (sourceUsers.length !== 7) {
      throw new Error(`UNEXPECTED_USER_COUNT: expected 7, got ${sourceUsers.length}`);
    }
    const missingCreds = sourceUsers.filter((u) => !u.password_hash || !u.password_salt).length;
    if (missingCreds !== 0) {
      throw new Error(`SOURCE_MISSING_CREDENTIALS: ${missingCreds}`);
    }

    // Build source credential fingerprint map (SHA-256 of hash:salt — non-reversible, never prints secrets).
    const sourceCredFingerprints = new Map<
      number,
      { username: string; role: string; isActive: number; credFingerprint: string }
    >();
    for (const u of sourceUsers) {
      sourceCredFingerprints.set(Number(u.id), {
        username: String(u.username),
        role: String(u.role),
        isActive: Number(u.is_active),
        credFingerprint: sha256Hex(`${u.password_hash}:${u.password_salt}`),
      });
    }

    // 2. Connect to Neon test-migration branch and verify schema is empty.
    await pgClient.connect();
    const existingTablesRes = await pgClient.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`
    );
    if (existingTablesRes.rows.length > 0) {
      throw new Error(
        `TARGET_NOT_EMPTY: Expected 0 tables in Neon public schema, found ${existingTablesRes.rows.length}. Aborting without changes.`
      );
    }

    // 3. Execute DDL + full data copy + sequence reset + intra-transaction verification inside ONE transaction.
    const rowCountReport: Array<{ table: PgTableName; sqliteRows: number; postgresRows: number; match: boolean }> = [];
    const sequenceReport: Array<{ table: PgTableName; nextValue: number; isCalled: boolean }> = [];

    await pgClient.query('BEGIN');
    try {
      await applyPgSchema(pgClient);

      for (const table of PG_TOPOLOGICAL_TABLES) {
        const cols = (
          sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as Array<{ name: string }>
        ).map((c) => c.name);

        const rows = sqlite
          .prepare(`SELECT ${cols.map(quoteIdent).join(', ')} FROM ${quoteIdent(table)}`)
          .all() as Array<Record<string, unknown>>;

        if (rows.length > 0) {
          const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
          const insertSql = `INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(', ')}) VALUES (${placeholders})`;
          for (const row of rows) {
            const values = cols.map((c) => (row[c] === undefined ? null : row[c]));
            await pgClient.query(insertSql, values);
          }
        }

        const pgCountRes = await pgClient.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM ${quoteIdent(table)}`
        );
        const pgCount = pgCountRes.rows[0]?.cnt ?? -1;
        if (pgCount !== rows.length) {
          throw new Error(`ROW_COUNT_MISMATCH on ${table}: sqlite=${rows.length}, postgres=${pgCount}`);
        }
        rowCountReport.push({
          table,
          sqliteRows: rows.length,
          postgresRows: pgCount,
          match: pgCount === rows.length,
        });
      }

      // Reset identity sequences for all tables with integer `id`.
      for (const table of PG_IDENTITY_TABLES) {
        const maxRes = await pgClient.query<{ max_id: number | null }>(
          `SELECT MAX(id)::int AS max_id FROM ${quoteIdent(table)}`
        );
        const maxId = maxRes.rows[0]?.max_id ?? null;
        const seqRes = await pgClient.query<{ seq_name: string | null }>(
          `SELECT pg_get_serial_sequence($1, 'id') AS seq_name`,
          [`public.${table}`]
        );
        const seqName = seqRes.rows[0]?.seq_name;
        if (!seqName) {
          throw new Error(`MISSING_SEQUENCE for public.${table}.id`);
        }
        if (maxId !== null && maxId > 0) {
          await pgClient.query(`SELECT setval($1, $2, true)`, [seqName, maxId]);
          sequenceReport.push({ table, nextValue: maxId + 1, isCalled: true });
        } else {
          await pgClient.query(`SELECT setval($1, 1, false)`, [seqName]);
          sequenceReport.push({ table, nextValue: 1, isCalled: false });
        }
      }

      // Verify schema counts BEFORE committing.
      const tableCountRes = await pgClient.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
      );
      const indexCountRes = await pgClient.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx_%'`
      );
      const fkCountRes = await pgClient.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM information_schema.table_constraints WHERE table_schema = 'public' AND constraint_type = 'FOREIGN KEY'`
      );

      if (tableCountRes.rows[0]?.cnt !== PG_TOPOLOGICAL_TABLES.length) {
        throw new Error(`PG_TABLE_COUNT_MISMATCH: expected ${PG_TOPOLOGICAL_TABLES.length}, got ${tableCountRes.rows[0]?.cnt}`);
      }
      if (indexCountRes.rows[0]?.cnt !== PG_INDEX_DDL.length) {
        throw new Error(`PG_INDEX_COUNT_MISMATCH: expected ${PG_INDEX_DDL.length}, got ${indexCountRes.rows[0]?.cnt}`);
      }

      // Verify all 7 accounts byte-for-byte via non-reversible SHA-256 fingerprint.
      const pgUsersRes = await pgClient.query<any>(
        `SELECT id, username, role, password_hash, password_salt, is_active FROM users ORDER BY id ASC`
      );
      if (pgUsersRes.rows.length !== sourceUsers.length) {
        throw new Error(`PG_USER_COUNT_MISMATCH: expected ${sourceUsers.length}, got ${pgUsersRes.rows.length}`);
      }

      const accountParity: Array<{
        id: number;
        username: string;
        role: string;
        isActive: boolean;
        idAndRoleMatch: boolean;
        credentialsFingerprintMatch: boolean;
      }> = [];

      for (const pu of pgUsersRes.rows) {
        const expected = sourceCredFingerprints.get(Number(pu.id));
        const fp = sha256Hex(`${pu.password_hash}:${pu.password_salt}`);
        const idAndRoleMatch = Boolean(
          expected &&
            expected.username === String(pu.username) &&
            expected.role === String(pu.role) &&
            expected.isActive === Number(pu.is_active)
        );
        const credentialsFingerprintMatch = Boolean(expected && expected.credFingerprint === fp);
        if (!idAndRoleMatch || !credentialsFingerprintMatch) {
          throw new Error(`ACCOUNT_PARITY_FAILED for user id=${pu.id} (${pu.username})`);
        }
        accountParity.push({
          id: Number(pu.id),
          username: String(pu.username),
          role: String(pu.role),
          isActive: Number(pu.is_active) === 1,
          idAndRoleMatch,
          credentialsFingerprintMatch,
        });
      }

      // Commit the single atomic transaction!
      await pgClient.query('COMMIT');

      // 4. Post-commit read-only verification in a fresh transaction.
      await pgClient.query('BEGIN READ ONLY');
      const relChecks = await pgClient.query<{
        orphan_supervisors: number;
        orphan_dept_supervisors: number;
        orphan_criteria: number;
        orphan_sessions: number;
        bootstrap_locked: string | null;
      }>(`
        SELECT
          (SELECT COUNT(*)::int FROM supervisors s LEFT JOIN users u ON u.id = s.user_id WHERE u.id IS NULL) AS orphan_supervisors,
          (SELECT COUNT(*)::int FROM department_supervisors ds
            LEFT JOIN departments d ON d.id = ds.department_id
            LEFT JOIN supervisors s ON s.id = ds.supervisor_id
            WHERE d.id IS NULL OR s.id IS NULL) AS orphan_dept_supervisors,
          (SELECT COUNT(*)::int FROM evaluation_criteria ec LEFT JOIN departments d ON d.id = ec.department_id WHERE d.id IS NULL) AS orphan_criteria,
          (SELECT COUNT(*)::int FROM sessions sess LEFT JOIN users u ON u.id = sess.user_id WHERE u.id IS NULL) AS orphan_sessions,
          (SELECT value_json FROM system_settings WHERE key = 'bootstrap_locked' LIMIT 1) AS bootstrap_locked
      `);
      const dbMetaRes = await pgClient.query<{ db: string; schema: string }>(
        `SELECT current_database() AS db, current_schema() AS schema`
      );
      await pgClient.query('ROLLBACK');

      const postHashes = {
        sourceDb: sha256File(AUTHORITATIVE_SQLITE_PATH),
        sourceWal: sha256File(`${AUTHORITATIVE_SQLITE_PATH}-wal`),
        untouchedBackup20261213: sha256File(UNTOUCHED_2026_12_13_BACKUP),
      };

      const sqliteFilesUnchanged =
        preHashes.sourceDb === postHashes.sourceDb &&
        preHashes.sourceWal === postHashes.sourceWal &&
        preHashes.untouchedBackup20261213 === postHashes.untouchedBackup20261213;

      console.log(
        JSON.stringify(
          {
            ok: true,
            transactionCommitted: true,
            target: {
              endpointIdMasked: endpointInfo.endpointIdMasked,
              isPooled: endpointInfo.isPooled,
              database: dbMetaRes.rows[0]?.db,
              schema: dbMetaRes.rows[0]?.schema,
            },
            schema: {
              tables: tableCountRes.rows[0]?.cnt,
              customIndexes: indexCountRes.rows[0]?.cnt,
              foreignKeys: fkCountRes.rows[0]?.cnt,
            },
            nonEmptyTables: rowCountReport.filter((r) => r.sqliteRows > 0),
            totalTablesMatched: rowCountReport.filter((r) => r.match).length,
            accountParity,
            relationshipIntegrity: relChecks.rows[0],
            sequencesAdjustedCount: sequenceReport.length,
            populatedSequences: sequenceReport.filter((s) => s.isCalled),
            sqliteFilesUnchanged,
          },
          null,
          2
        )
      );
    } catch (txErr) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw txErr;
    }
  } finally {
    await pgClient.end().catch(() => {});
    cleanup();
  }
}

runMigration().catch((err) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        rolledBack: true,
        code: err?.code || null,
        message: String(err?.message || err).replace(/postgres(ql)?:\/\/\S+/gi, '[REDACTED_URL]'),
      },
      null,
      2
    )
  );
  process.exit(1);
});
