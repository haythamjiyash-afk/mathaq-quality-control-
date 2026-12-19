import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import {
  DEFAULT_AUTO_APPROVAL_MIN_SCORE,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  DEFAULT_RATING_THRESHOLDS,
} from '../shared/calculations.js';
import type { FoodSafetyPolicyConfig, SystemSettings } from '../shared/types.js';
import { PG_IDENTITY_TABLES } from './pg.js';

// Parse PostgreSQL int8 (OID 20, used by COUNT/SUM/MAX) as JS numbers when safe.
pg.types.setTypeParser(20, (val: string) => {
  const n = Number(val);
  return Number.isSafeInteger(n) ? n : val;
});

const IDENTITY_TABLE_SET = new Set<string>(PG_IDENTITY_TABLES);
const UTC_NOW_EXPR = "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";

type SqliteParam = null | number | bigint | string | Uint8Array;

function normalizePgParams(params: unknown[]): SqliteParam[] {
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (
      typeof value === 'number' ||
      typeof value === 'bigint' ||
      typeof value === 'string' ||
      value instanceof Uint8Array
    ) {
      return value;
    }
    return String(value);
  });
}

/**
 * Deterministic SQLite-to-PostgreSQL SQL translator that respects single-quoted string literals.
 * Leaves already-parameterized ($1..) queries untouched.
 */
export function translateSqliteToPg(rawSql: string): {
  sql: string;
  insertedIdentityTable: string | null;
} {
  // Replace non-string tokens outside single-quoted literals.
  const replaceOutsideQuotes = (input: string, fn: (segment: string) => string): string => {
    let out = '';
    let i = 0;
    let buf = '';
    while (i < input.length) {
      const ch = input[i];
      if (ch === "'") {
        if (buf) {
          out += fn(buf);
          buf = '';
        }
        let j = i + 1;
        while (j < input.length) {
          if (input[j] === "'" && input[j + 1] === "'") {
            j += 2;
            continue;
          }
          if (input[j] === "'") {
            j += 1;
            break;
          }
          j += 1;
        }
        out += input.slice(i, j);
        i = j;
      } else {
        buf += ch;
        i += 1;
      }
    }
    if (buf) out += fn(buf);
    return out;
  };

  // 1. datetime('now') -> UTC ISO-like string expression matching SQLite format
  let sql = rawSql.replace(/datetime\s*\(\s*'now'\s*\)/gi, UTC_NOW_EXPR);

  // 2. INSERT OR IGNORE / INSERT OR REPLACE
  let addConflictDoNothing = false;
  let replaceDeptSupervisor = false;
  sql = replaceOutsideQuotes(sql, (seg) => {
    let s = seg;
    if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(s)) {
      addConflictDoNothing = true;
      s = s.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');
    }
    if (/\bINSERT\s+OR\s+REPLACE\s+INTO\s+department_supervisors\b/i.test(s)) {
      replaceDeptSupervisor = true;
      s = s.replace(/\bINSERT\s+OR\s+REPLACE\s+INTO\b/gi, 'INSERT INTO');
    }
    // LIKE -> ILIKE for SQLite ASCII case-insensitive search parity
    s = s.replace(/\bLIKE\b/gi, 'ILIKE');
    return s;
  });

  // 3. Convert `?` placeholders outside quotes to `$1, $2, ...`
  let paramIdx = 0;
  sql = replaceOutsideQuotes(sql, (seg) =>
    seg.replace(/\?/g, () => {
      paramIdx += 1;
      return `$${paramIdx}`;
    })
  );

  const trimmed = sql.trim().replace(/;+\s*$/, '');
  sql = trimmed;

  if (addConflictDoNothing && !/\bON\s+CONFLICT\b/i.test(sql)) {
    sql += ' ON CONFLICT DO NOTHING';
  }
  if (replaceDeptSupervisor && !/\bON\s+CONFLICT\b/i.test(sql)) {
    sql += ` ON CONFLICT (department_id) DO UPDATE SET supervisor_id = EXCLUDED.supervisor_id, assigned_at = ${UTC_NOW_EXPR}`;
  }

  // 4. Detect INSERT into an identity table so we can return `lastInsertRowid` via RETURNING id
  let insertedIdentityTable: string | null = null;
  const insertMatch = sql.match(/^\s*INSERT\s+INTO\s+"?([a-z_][a-z0-9_]*)"?\s*\(/i);
  if (insertMatch && !/\bRETURNING\b/i.test(sql)) {
    const tbl = insertMatch[1].toLowerCase();
    if (IDENTITY_TABLE_SET.has(tbl)) {
      insertedIdentityTable = tbl;
      sql += ' RETURNING id';
    }
  }

  // 5. Fix sessions expires_at comparison against UTC_NOW_EXPR using TIMESTAMPTZ semantics
  if (sql.includes('expires_at < ' + UTC_NOW_EXPR)) {
    sql = sql.replace(
      'expires_at < ' + UTC_NOW_EXPR,
      "expires_at::timestamptz < CURRENT_TIMESTAMP"
    );
  }

  // 6. Compatibility for SQLite UNIQUE error message checks in route catch blocks:
  return { sql, insertedIdentityTable };
}

export interface AsyncPgRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface AsyncPgStatement {
  get: (...params: unknown[]) => Promise<any>;
  all: (...params: unknown[]) => Promise<any[]>;
  run: (...params: unknown[]) => Promise<AsyncPgRunResult>;
}

export interface AsyncPgDb {
  pool: pg.Pool;
  exec: (sql: string) => Promise<void>;
  pragma: (_sql: string) => Promise<void>;
  prepare: (sql: string) => AsyncPgStatement;
  queryRaw: <T extends pg.QueryResultRow = any>(sql: string, params?: unknown[]) => Promise<pg.QueryResult<T>>;
  transaction: <TArgs extends unknown[], TResult>(
    fn: (...args: TArgs) => Promise<TResult> | TResult
  ) => (...args: TArgs) => Promise<TResult>;
}

interface TxContext {
  client: pg.PoolClient;
  depth: number;
}

function wrapPgError(err: any): any {
  // Preserve `UNIQUE` keyword check compatibility alongside native PostgreSQL `code === '23505'`.
  if (err && err.code === '23505' && typeof err.message === 'string' && !err.message.includes('UNIQUE')) {
    err.message = `UNIQUE constraint violation: ${err.message}`;
  }
  return err;
}

export function createAsyncPgDb(pool: pg.Pool): AsyncPgDb {
  const txStorage = new AsyncLocalStorage<TxContext>();

  const getExecutor = (): pg.Pool | pg.PoolClient => {
    const ctx = txStorage.getStore();
    return ctx ? ctx.client : pool;
  };

  const queryRaw = async <T extends pg.QueryResultRow = any>(
    sql: string,
    params: unknown[] = []
  ): Promise<pg.QueryResult<T>> => {
    try {
      return await getExecutor().query<T>(sql, normalizePgParams(params));
    } catch (err) {
      throw wrapPgError(err);
    }
  };

  return {
    pool,
    async exec(sql: string) {
      try {
        await getExecutor().query(sql);
      } catch (err) {
        throw wrapPgError(err);
      }
    },
    async pragma(_sql: string) {
      // SQLite PRAGMAs are no-ops on PostgreSQL; health/integrity checks use information_schema.
    },
    prepare(rawSql: string): AsyncPgStatement {
      const { sql, insertedIdentityTable } = translateSqliteToPg(rawSql);
      return {
        async get(...params: unknown[]) {
          const res = await queryRaw(sql, params);
          return res.rows[0];
        },
        async all(...params: unknown[]) {
          const res = await queryRaw(sql, params);
          return res.rows;
        },
        async run(...params: unknown[]) {
          const res = await queryRaw(sql, params);
          const lastId = insertedIdentityTable ? Number(res.rows[0]?.id ?? 0) : 0;
          return {
            changes: res.rowCount ?? 0,
            lastInsertRowid: Number.isFinite(lastId) ? lastId : 0,
          };
        },
      };
    },
    queryRaw,
    transaction<TArgs extends unknown[], TResult>(
      fn: (...args: TArgs) => Promise<TResult> | TResult
    ) {
      return async (...args: TArgs): Promise<TResult> => {
        const existing = txStorage.getStore();
        if (existing) {
          const savepoint = `sp_${existing.depth + 1}`;
          const nextCtx: TxContext = { client: existing.client, depth: existing.depth + 1 };
          await existing.client.query(`SAVEPOINT ${savepoint}`);
          try {
            const result = await txStorage.run(nextCtx, async () => await fn(...args));
            await existing.client.query(`RELEASE SAVEPOINT ${savepoint}`);
            return result;
          } catch (err) {
            await existing.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`).catch(() => {});
            throw err;
          }
        }

        const client = await pool.connect();
        const rootCtx: TxContext = { client, depth: 0 };
        try {
          await client.query('BEGIN');
          const result = await txStorage.run(rootCtx, async () => await fn(...args));
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      };
    },
  };
}

export async function getSystemSettingsPg(db: AsyncPgDb): Promise<SystemSettings> {
  const row = (await db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'system_config'`)
    .get()) as { value_json: string } | undefined;

  const defaults: SystemSettings = {
    facilityName: 'مطاعم المذاق اليمني – صالة الإنتاج المركزية',
    allowSupervisorEditReturned: true,
    allowSupervisorEditApproved: false,
    autoApprovalEnabled: true,
    autoApprovalMinScore: DEFAULT_AUTO_APPROVAL_MIN_SCORE,
    ratingThresholds: DEFAULT_RATING_THRESHOLDS,
    employeeRatingThresholds: DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  };

  if (!row) return defaults;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<SystemSettings>;
    return {
      ...defaults,
      ...parsed,
      autoApprovalEnabled:
        typeof parsed.autoApprovalEnabled === 'boolean'
          ? parsed.autoApprovalEnabled
          : defaults.autoApprovalEnabled,
      autoApprovalMinScore:
        typeof parsed.autoApprovalMinScore === 'number' && Number.isFinite(parsed.autoApprovalMinScore)
          ? Math.max(0, Math.min(10, parsed.autoApprovalMinScore))
          : defaults.autoApprovalMinScore,
      ratingThresholds:
        Array.isArray(parsed.ratingThresholds) && parsed.ratingThresholds.length > 0
          ? parsed.ratingThresholds
          : defaults.ratingThresholds,
      employeeRatingThresholds:
        Array.isArray(parsed.employeeRatingThresholds) && parsed.employeeRatingThresholds.length > 0
          ? parsed.employeeRatingThresholds
          : defaults.employeeRatingThresholds,
    };
  } catch {
    return defaults;
  }
}

export async function getFoodSafetyPolicyConfigPg(db: AsyncPgDb): Promise<FoodSafetyPolicyConfig> {
  const row = (await db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'food_safety_config'`)
    .get()) as { value_json: string } | undefined;
  const defaults: FoodSafetyPolicyConfig = {
    defaultUnit: '°C',
    requireHygieneCheckDaily: true,
    dailyCutoffTime: '',
  };
  if (!row) return defaults;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<FoodSafetyPolicyConfig>;
    return {
      defaultUnit:
        typeof parsed.defaultUnit === 'string' && parsed.defaultUnit.trim()
          ? parsed.defaultUnit.trim()
          : defaults.defaultUnit,
      requireHygieneCheckDaily:
        typeof parsed.requireHygieneCheckDaily === 'boolean'
          ? parsed.requireHygieneCheckDaily
          : defaults.requireHygieneCheckDaily,
      dailyCutoffTime: typeof parsed.dailyCutoffTime === 'string' ? parsed.dailyCutoffTime.trim() : '',
    };
  } catch {
    return defaults;
  }
}

async function nextSequenceNumberPg(db: AsyncPgDb, key: string): Promise<number> {
  // Atomic upsert increment in PostgreSQL prevents duplicate numbers under concurrency.
  const res = await db.queryRaw<{ val: number }>(
    `INSERT INTO system_settings (key, value_json, updated_at)
     VALUES ($1, '1', ${UTC_NOW_EXPR})
     ON CONFLICT (key) DO UPDATE
       SET value_json = ((CASE WHEN system_settings.value_json ~ '^[0-9]+$' THEN system_settings.value_json::bigint ELSE 0 END) + 1)::text,
           updated_at = ${UTC_NOW_EXPR}
     RETURNING value_json::int AS val`,
    [key]
  );
  return Number(res.rows[0]?.val ?? 1);
}

export async function nextReportNumberPg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'report_sequence');
  return `RPT-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
}

export async function nextEmployeeEvaluationNumberPg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'employee_eval_sequence');
  return `EMP-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
}

export async function nextActionCodePg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'action_sequence');
  return `CA-${String(next).padStart(4, '0')}`;
}

export async function nextProductionPlanNumberPg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'production_plan_sequence');
  return `PLAN-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
}

export async function nextHygieneInspectionCodePg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'hygiene_inspection_sequence');
  return `HYG-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
}

export async function nextProductQualityCheckCodePg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'quality_check_sequence');
  return `PQC-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
}

export async function nextFoodSafetyViolationCodePg(db: AsyncPgDb): Promise<string> {
  const next = await nextSequenceNumberPg(db, 'violation_sequence');
  return `FSV-${new Date().getFullYear()}-${String(next).padStart(4, '0')}`;
}

export async function writeAuditLogPgDb(
  db: AsyncPgDb,
  params: {
    userId: number | null;
    userName: string;
    userRole: string;
    action: string;
    entityType: string;
    entityId: string | number;
    details: string;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, details)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.userId,
      params.userName,
      params.userRole,
      params.action,
      params.entityType,
      String(params.entityId),
      params.details
    );
}
