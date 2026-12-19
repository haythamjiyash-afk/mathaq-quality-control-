import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertExpectedEndpointMask,
  createPgPool,
  getMaskedNeonEndpointId,
  PG_TOPOLOGICAL_TABLES,
} from '../server/pg.js';

/**
 * Read-only Neon PostgreSQL backup exporter (NO writes, NO deletes, NO restores).
 *
 * Usage:
 *   DATABASE_URL=... PG_EXPECTED_ENDPOINT_MASK="ep-ancient-****-p20c" npx tsx scripts/backup-neon-readonly.ts
 *
 * Safety:
 * - Requires PG_EXPECTED_ENDPOINT_MASK to prevent exporting the wrong branch by mistake.
 * - Executes inside a PostgreSQL READ ONLY transaction.
 * - Strips password_hash and password_salt by default (pass --include-credentials only for encrypted vault storage).
 * - Writes output JSON and SHA-256 manifest with 0600 permissions inside private_backups/neon_exports/.
 */
async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const expectedMask = process.env.PG_EXPECTED_ENDPOINT_MASK?.trim();
  const includeCredentials = process.argv.includes('--include-credentials');

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required.');
  }
  if (!expectedMask) {
    throw new Error('PG_EXPECTED_ENDPOINT_MASK is required for safety before exporting.');
  }

  assertExpectedEndpointMask(databaseUrl, expectedMask);
  const endpointInfo = getMaskedNeonEndpointId(databaseUrl);

  const pool = createPgPool(databaseUrl);
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const data: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};

    for (const table of PG_TOPOLOGICAL_TABLES) {
      const res = await client.query(`SELECT * FROM "${table}"`);
      const rows =
        table === 'users' && !includeCredentials
          ? res.rows.map(({ password_hash: _h, password_salt: _s, ...rest }) => rest)
          : res.rows;
      data[table] = rows;
      counts[table] = rows.length;
    }

    await client.query('COMMIT');

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.resolve(process.cwd(), 'private_backups/neon_exports');
    fs.mkdirSync(outDir, { recursive: true });

    const payload = {
      exportedAt: new Date().toISOString(),
      engine: 'postgresql',
      endpointMask: endpointInfo.endpointIdMasked,
      includesCredentials: includeCredentials,
      tableCount: PG_TOPOLOGICAL_TABLES.length,
      counts,
      data,
    };

    const json = JSON.stringify(payload, null, 2);
    const sha256 = crypto.createHash('sha256').update(json).digest('hex');

    const fileName = `neon_backup_${timestamp}.json`;
    const filePath = path.join(outDir, fileName);
    const hashPath = `${filePath}.sha256`;

    fs.writeFileSync(filePath, json, { mode: 0o600 });
    fs.writeFileSync(hashPath, `${sha256}  ${fileName}\n`, { mode: 0o600 });

    console.log(
      `Read-only backup written: private_backups/neon_exports/${fileName} (tables=${PG_TOPOLOGICAL_TABLES.length}, sha256=${sha256.slice(0, 12)}..., credentials=${includeCredentials ? 'included' : 'redacted'})`
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[Backup Error]', err instanceof Error ? err.message : err);
  process.exit(1);
});
