import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_AUTO_APPROVAL_MIN_SCORE,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  DEFAULT_RATING_THRESHOLDS,
} from '../shared/calculations.js';
import type { FoodSafetyPolicyConfig, SystemSettings } from '../shared/types.js';
import { INITIAL_SUPERVISORS_AND_DEPARTMENTS } from './seedData.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIGURED_DB_PATH = Boolean(process.env.ALMATHAQ_DB_PATH?.trim());
export const DB_PATH = CONFIGURED_DB_PATH
  ? path.resolve(process.env.ALMATHAQ_DB_PATH!.trim())
  : path.join(DATA_DIR, 'almathaq.db');

export interface DatabasePathGuardOptions {
  requireExistingDb?: boolean;
  allowCreate?: boolean;
}

export function shouldRequireExistingDb(options?: DatabasePathGuardOptions): boolean {
  if (typeof options?.requireExistingDb === 'boolean') return options.requireExistingDb;
  if (process.env.ALMATHAQ_REQUIRE_EXISTING_DB === 'true') return true;
  if (options?.allowCreate === true || process.env.ALMATHAQ_ALLOW_DB_CREATE === 'true') return false;
  return process.env.NODE_ENV === 'production' && CONFIGURED_DB_PATH;
}

export function assertDatabaseFileAvailable(targetPath: string, options?: DatabasePathGuardOptions): boolean {
  const exists = fs.existsSync(targetPath);
  if (!exists && shouldRequireExistingDb(options)) {
    throw new Error(
      `DATABASE_MISSING: Database file "${path.basename(targetPath)}" does not exist at the configured path. ` +
        `Refusing to silently create an empty database. Restore your backup or set ALMATHAQ_ALLOW_DB_CREATE=true for explicit first-time setup.`
    );
  }
  return exists;
}

const DB_EXISTED_BEFORE_OPEN = assertDatabaseFileAvailable(DB_PATH);

if (!CONFIGURED_DB_PATH && !fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
const dbParentDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbParentDir)) {
  fs.mkdirSync(dbParentDir, { recursive: true });
}

type SqliteParam = null | number | bigint | string | Uint8Array;

function normalizeParams(params: unknown[]): SqliteParam[] {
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

function createSqliteWrapper(filename: string) {
  const raw = new DatabaseSync(filename);
  let txDepth = 0;

  return {
    exec(sql: string) {
      raw.exec(sql);
    },
    pragma(pragmaSql: string) {
      raw.exec(`PRAGMA ${pragmaSql}`);
    },
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        get(...params: unknown[]) {
          return stmt.get(...normalizeParams(params));
        },
        all(...params: unknown[]) {
          return stmt.all(...normalizeParams(params));
        },
        run(...params: unknown[]) {
          return stmt.run(...normalizeParams(params));
        },
      };
    },
    transaction<TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult) {
      return (...args: TArgs): TResult => {
        const isRoot = txDepth === 0;
        const savepoint = `sp_${txDepth}`;
        txDepth += 1;
        raw.exec(isRoot ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
        try {
          const result = fn(...args);
          raw.exec(isRoot ? 'COMMIT' : `RELEASE ${savepoint}`);
          return result;
        } catch (err) {
          try {
            raw.exec(isRoot ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}`);
          } catch {
            // ignore rollback error
          }
          throw err;
        } finally {
          txDepth -= 1;
        }
      };
    },
    checkpoint(mode: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE' = 'TRUNCATE') {
      try {
        raw.exec(`PRAGMA wal_checkpoint(${mode})`);
      } catch {
        // ignore checkpoint error during shutdown/readonly
      }
    },
    close() {
      try {
        raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore checkpoint error during shutdown
      }
      raw.close();
    },
  };
}

export const db = createSqliteWrapper(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export interface DatabaseHealthSummary {
  ok: boolean;
  integrity: string;
  foreignKeyErrors: number;
  dbExistedOnBoot: boolean;
  dbMode: 'configured_path' | 'default_data_dir';
  dbFileName: string;
  bootstrapped: boolean;
  needsCredentialRecovery: boolean;
  missingCredentialsCount: number;
  counts: {
    users: number;
    departments: number;
    employees: number;
    employeeEvaluations: number;
    employeeAttendance: number;
    reports: number;
    sessions: number;
    auditLogs: number;
  };
  storageWarning: string | null;
}

function safeTableCount(tableName: string): number {
  const allowedTables = new Set([
    'users',
    'departments',
    'employees',
    'employee_evaluations',
    'employee_attendance',
    'reports',
    'sessions',
    'audit_logs',
  ]);
  if (!allowedTables.has(tableName)) return 0;
  try {
    const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tableName}`).get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  } catch {
    return 0;
  }
}

function detectEphemeralStorageWarning(): string | null {
  try {
    if (fs.existsSync('/proc/mounts')) {
      const mounts = fs.readFileSync('/proc/mounts', 'utf8');
      const rootMount = mounts.split('\n').find((line) => line.split(' ')[1] === '/');
      if (rootMount && rootMount.split(' ')[2] === 'overlay') {
        const dbResolved = path.resolve(DB_PATH);
        const insideWorkspace = dbResolved.startsWith(path.resolve(process.cwd()));
        if (insideWorkspace) {
          return 'Database is stored inside an ephemeral container filesystem (overlay). Data may be lost on container rebuild or reset.';
        }
      }
    }
  } catch {
    // ignore mount inspection errors
  }
  return null;
}

export function getDatabaseHealth(): DatabaseHealthSummary {
  let integrity = 'error';
  try {
    const integrityRow = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    integrity = String(integrityRow?.integrity_check ?? 'error');
  } catch {
    integrity = 'error';
  }

  let foreignKeyErrors = 0;
  try {
    const fkRows = db.prepare('PRAGMA foreign_key_check').all();
    foreignKeyErrors = fkRows.length;
  } catch {
    foreignKeyErrors = -1;
  }

  const users = safeTableCount('users');
  const departments = safeTableCount('departments');
  const employees = safeTableCount('employees');
  const employeeEvaluations = safeTableCount('employee_evaluations');
  const employeeAttendance = safeTableCount('employee_attendance');
  const reports = safeTableCount('reports');
  const sessions = safeTableCount('sessions');
  const auditLogs = safeTableCount('audit_logs');

  let missingCredentialsCount = 0;
  let adminMissingCreds = false;
  try {
    const missingRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM users WHERE password_hash = '' OR password_salt = ''`
      )
      .get() as { cnt?: number } | undefined;
    missingCredentialsCount = Number(missingRow?.cnt ?? 0);

    const adminMissingRow = db
      .prepare(
        `SELECT 1 AS ok FROM users WHERE role = 'admin' AND (password_hash = '' OR password_salt = '') LIMIT 1`
      )
      .get() as { ok?: number } | undefined;
    adminMissingCreds = adminMissingRow?.ok === 1;
  } catch {
    missingCredentialsCount = 0;
  }

  let bootstrapLocked = false;
  try {
    const lockRow = db
      .prepare(`SELECT value_json FROM system_settings WHERE key = 'bootstrap_locked' LIMIT 1`)
      .get() as { value_json?: string } | undefined;
    bootstrapLocked = lockRow?.value_json === 'true';
  } catch {
    bootstrapLocked = false;
  }

  let hasBootstrapAudit = false;
  try {
    const auditRow = db
      .prepare(
        `SELECT 1 AS ok FROM audit_logs WHERE action IN ('BOOTSTRAP_SYSTEM', 'RESTORE_BACKUP', 'LOGIN') LIMIT 1`
      )
      .get() as { ok?: number } | undefined;
    hasBootstrapAudit = auditRow?.ok === 1;
  } catch {
    hasBootstrapAudit = false;
  }

  const hasBusinessData = employees > 0 || employeeEvaluations > 0 || employeeAttendance > 0 || reports > 0;
  const anyUserWithCreds = users > missingCredentialsCount;
  const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());

  const bootstrapped =
    envPasscodeSet || bootstrapLocked || anyUserWithCreds || hasBootstrapAudit || hasBusinessData;

  const needsCredentialRecovery =
    missingCredentialsCount > 0 &&
    !envPasscodeSet &&
    (hasBusinessData || hasBootstrapAudit || bootstrapLocked || (adminMissingCreds && anyUserWithCreds));

  const storageWarning = detectEphemeralStorageWarning();
  const ok = integrity === 'ok' && foreignKeyErrors === 0 && !needsCredentialRecovery;

  return {
    ok,
    integrity,
    foreignKeyErrors,
    dbExistedOnBoot: DB_EXISTED_BEFORE_OPEN,
    dbMode: CONFIGURED_DB_PATH ? 'configured_path' : 'default_data_dir',
    dbFileName: path.basename(DB_PATH),
    bootstrapped,
    needsCredentialRecovery,
    missingCredentialsCount,
    counts: {
      users,
      departments,
      employees,
      employeeEvaluations,
      employeeAttendance,
      reports,
      sessions,
      auditLogs,
    },
    storageWarning,
  };
}

export function verifyDatabaseStartupState(): DatabaseHealthSummary {
  const health = getDatabaseHealth();
  if (health.integrity !== 'ok') {
    throw new Error(`DATABASE_INTEGRITY_FAILED: PRAGMA integrity_check returned "${health.integrity}".`);
  }
  return health;
}

export function checkpointDatabase(): void {
  db.checkpoint('PASSIVE');
}

export function closeDatabase(): void {
  db.close();
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'production_manager', 'supervisor', 'hr')),
      password_hash TEXT NOT NULL DEFAULT '',
      password_salt TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS supervisors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE,
      target_criteria_count INTEGER NOT NULL DEFAULT 9,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS department_supervisors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL UNIQUE,
      supervisor_id INTEGER NOT NULL,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE,
      FOREIGN KEY (supervisor_id) REFERENCES supervisors(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS evaluation_criteria (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_required INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_number TEXT NOT NULL UNIQUE,
      submission_token TEXT UNIQUE,
      evaluation_date TEXT NOT NULL,
      evaluation_time TEXT NOT NULL,
      shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
      department_id INTEGER NOT NULL,
      department_name_snapshot TEXT NOT NULL,
      supervisor_id INTEGER,
      supervisor_name_snapshot TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      updated_by_name TEXT NOT NULL,
      criteria_average REAL,
      discipline_score REAL,
      overall_score REAL,
      overall_percentage REAL,
      rating_label TEXT,
      rating_color TEXT,
      notes TEXT NOT NULL DEFAULT '',
      improvement_suggestions TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'submitted', 'under_review', 'approved', 'needs_corrective_action', 'rejected')
      ),
      approved_by_user_id INTEGER,
      approved_by_name TEXT,
      approved_at TEXT,
      approval_method TEXT CHECK (approval_method IN ('auto', 'manual')),
      review_reason TEXT,
      submitted_at TEXT,
      has_critical_food_safety_violation INTEGER NOT NULL DEFAULT 0,
      requires_manager_review INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (supervisor_id) REFERENCES supervisors(id),
      FOREIGN KEY (created_by_user_id) REFERENCES users(id),
      FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS criteria_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL,
      original_criterion_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL,
      is_required INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS report_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL,
      snapshot_criterion_id INTEGER NOT NULL,
      score REAL,
      criterion_note TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
      FOREIGN KEY (snapshot_criterion_id) REFERENCES criteria_snapshots(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS report_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_data_url TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS report_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER,
      department_id INTEGER NOT NULL,
      author_user_id INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      note_type TEXT NOT NULL DEFAULT 'observation',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE SET NULL,
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (author_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS corrective_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action_code TEXT NOT NULL UNIQUE,
      report_id INTEGER,
      employee_evaluation_id INTEGER,
      department_id INTEGER NOT NULL,
      problem_description TEXT NOT NULL,
      root_cause TEXT NOT NULL DEFAULT '',
      required_action TEXT NOT NULL,
      responsible_person TEXT NOT NULL,
      recorded_date TEXT NOT NULL,
      target_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (
        status IN ('new', 'in_progress', 'completed', 'not_resolved', 'needs_followup')
      ),
      followup_notes TEXT NOT NULL DEFAULT '',
      verification_result TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE SET NULL,
      FOREIGN KEY (employee_evaluation_id) REFERENCES employee_evaluations(id) ON DELETE SET NULL,
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (created_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS approval_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL,
      report_number TEXT NOT NULL,
      department_id INTEGER NOT NULL,
      department_name TEXT NOT NULL,
      supervisor_name TEXT NOT NULL DEFAULT '',
      submitted_at TEXT,
      approved_at TEXT,
      approval_method TEXT NOT NULL CHECK (approval_method IN ('auto', 'manual')),
      decision_status TEXT NOT NULL CHECK (
        decision_status IN ('submitted', 'under_review', 'approved', 'needs_corrective_action', 'rejected')
      ),
      review_reason TEXT,
      actor_user_id INTEGER,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_reports_dept_date ON reports(department_id, evaluation_date);
    CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
    CREATE INDEX IF NOT EXISTS idx_reports_sup ON reports(supervisor_id);
    CREATE INDEX IF NOT EXISTS idx_actions_dept_status ON corrective_actions(department_id, status);
    CREATE INDEX IF NOT EXISTS idx_criteria_dept ON evaluation_criteria(department_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_approval_logs_report ON approval_logs(report_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_approval_logs_created ON approval_logs(created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      department_id INTEGER NOT NULL,
      supervisor_id INTEGER,
      fixed_shift TEXT NOT NULL DEFAULT 'الوردية الصباحية',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'transferred')),
      start_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (supervisor_id) REFERENCES supervisors(id),
      FOREIGN KEY (created_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS employee_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      from_department_id INTEGER,
      to_department_id INTEGER NOT NULL,
      from_supervisor_id INTEGER,
      to_supervisor_id INTEGER,
      transfer_date TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      transferred_by_user_id INTEGER,
      transferred_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      FOREIGN KEY (from_department_id) REFERENCES departments(id),
      FOREIGN KEY (to_department_id) REFERENCES departments(id),
      FOREIGN KEY (from_supervisor_id) REFERENCES supervisors(id),
      FOREIGN KEY (to_supervisor_id) REFERENCES supervisors(id)
    );

    CREATE TABLE IF NOT EXISTS employee_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      supervisor_id INTEGER,
      work_date TEXT NOT NULL,
      attendance_status TEXT NOT NULL CHECK (
        attendance_status IN ('present', 'absent', 'on_leave', 'excused_absence', 'unexcused_absence', 'permission')
      ),
      absence_reason TEXT NOT NULL DEFAULT '',
      recorded_by_user_id INTEGER NOT NULL,
      recorded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(employee_id, work_date),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (supervisor_id) REFERENCES supervisors(id),
      FOREIGN KEY (recorded_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS employee_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      evaluation_number TEXT NOT NULL UNIQUE,
      employee_id INTEGER NOT NULL,
      employee_code_snapshot TEXT NOT NULL,
      employee_name_snapshot TEXT NOT NULL,
      fixed_shift_snapshot TEXT NOT NULL DEFAULT '',
      department_id INTEGER NOT NULL,
      department_name_snapshot TEXT NOT NULL,
      supervisor_id INTEGER,
      supervisor_name_snapshot TEXT NOT NULL DEFAULT '',
      work_date TEXT NOT NULL,
      attendance_id INTEGER,
      total_points INTEGER NOT NULL,
      max_points INTEGER NOT NULL DEFAULT 6,
      correct_count INTEGER NOT NULL,
      incorrect_count INTEGER NOT NULL,
      percentage REAL NOT NULL,
      rating_label TEXT NOT NULL,
      rating_color TEXT NOT NULL,
      general_notes TEXT NOT NULL DEFAULT '',
      improvement_suggestion TEXT NOT NULL DEFAULT '',
      evaluated_by_user_id INTEGER NOT NULL,
      evaluated_by_name TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      updated_by_name TEXT NOT NULL,
      revision_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(employee_id, work_date),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (supervisor_id) REFERENCES supervisors(id),
      FOREIGN KEY (attendance_id) REFERENCES employee_attendance(id),
      FOREIGN KEY (evaluated_by_user_id) REFERENCES users(id),
      FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS employee_evaluation_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      evaluation_id INTEGER NOT NULL,
      criterion_id INTEGER NOT NULL,
      criterion_title TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
      reason TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (evaluation_id) REFERENCES employee_evaluations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS employee_evaluation_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      evaluation_id INTEGER NOT NULL,
      edited_by_user_id INTEGER NOT NULL,
      edited_by_name TEXT NOT NULL,
      edited_by_role TEXT NOT NULL,
      edit_reason TEXT NOT NULL DEFAULT '',
      old_total_points INTEGER NOT NULL,
      new_total_points INTEGER NOT NULL,
      old_percentage REAL NOT NULL,
      new_percentage REAL NOT NULL,
      old_rating_label TEXT NOT NULL,
      new_rating_label TEXT NOT NULL,
      old_payload_json TEXT NOT NULL,
      new_payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (evaluation_id) REFERENCES employee_evaluations(id) ON DELETE CASCADE,
      FOREIGN KEY (edited_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS employee_incentives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month_key TEXT NOT NULL,
      employee_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      workflow_status TEXT NOT NULL DEFAULT 'pending_nomination' CHECK (
        workflow_status IN (
          'pending_nomination',
          'nominated_by_production',
          'hr_approved',
          'hr_returned',
          'final_approved',
          'final_rejected'
        )
      ),
      production_recommendation TEXT NOT NULL DEFAULT '',
      suggested_amount REAL,
      nominated_by_user_id INTEGER,
      nominated_by_name TEXT,
      nominated_at TEXT,
      hr_decision TEXT CHECK (hr_decision IN ('pending', 'verified', 'returned')),
      hr_notes TEXT NOT NULL DEFAULT '',
      hr_reviewed_by_user_id INTEGER,
      hr_reviewed_by_name TEXT,
      hr_reviewed_at TEXT,
      final_decision_notes TEXT NOT NULL DEFAULT '',
      final_decision_by_user_id INTEGER,
      final_decision_by_name TEXT,
      final_decision_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(month_key, employee_id),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );

    CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees(department_id, status);
    CREATE INDEX IF NOT EXISTS idx_employees_sup ON employees(supervisor_id, status);
    CREATE INDEX IF NOT EXISTS idx_emp_attendance_date ON employee_attendance(work_date, department_id);
    CREATE INDEX IF NOT EXISTS idx_emp_attendance_dept_date ON employee_attendance(department_id, work_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_emp_attendance_emp_date ON employee_attendance(employee_id, work_date DESC);
    CREATE INDEX IF NOT EXISTS idx_emp_eval_date ON employee_evaluations(work_date, department_id);
    CREATE INDEX IF NOT EXISTS idx_emp_eval_dept_date ON employee_evaluations(department_id, work_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_emp_eval_sup_date ON employee_evaluations(supervisor_id, work_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_emp_eval_emp ON employee_evaluations(employee_id, work_date);
    CREATE INDEX IF NOT EXISTS idx_emp_eval_scores_eval ON employee_evaluation_scores(evaluation_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_emp_incentives_month ON employee_incentives(month_key, workflow_status);

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by_user_id INTEGER,
      updated_by_user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(department_id, name),
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );

    CREATE TABLE IF NOT EXISTS production_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_number TEXT NOT NULL UNIQUE,
      plan_date TEXT NOT NULL,
      department_id INTEGER NOT NULL,
      department_name_snapshot TEXT NOT NULL,
      shift TEXT NOT NULL DEFAULT 'single' CHECK (shift IN ('single')),
      status TEXT NOT NULL DEFAULT 'not_started' CHECK (
        status IN ('not_started', 'in_progress', 'completed', 'needs_review')
      ),
      notes TEXT NOT NULL DEFAULT '',
      total_target REAL NOT NULL DEFAULT 0,
      total_actual REAL NOT NULL DEFAULT 0,
      total_remaining REAL NOT NULL DEFAULT 0,
      total_variance REAL NOT NULL DEFAULT 0,
      completion_percentage REAL NOT NULL DEFAULT 0,
      created_by_user_id INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      updated_by_name TEXT NOT NULL,
      revision_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(department_id, plan_date, shift),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (created_by_user_id) REFERENCES users(id),
      FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS production_plan_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name_snapshot TEXT NOT NULL,
      unit_snapshot TEXT NOT NULL DEFAULT '',
      target_quantity REAL NOT NULL CHECK (target_quantity >= 0),
      actual_quantity REAL NOT NULL DEFAULT 0 CHECK (actual_quantity >= 0),
      remaining_quantity REAL NOT NULL DEFAULT 0,
      variance_quantity REAL NOT NULL DEFAULT 0,
      variance_reason TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      updated_by_user_id INTEGER,
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(plan_id, product_id),
      FOREIGN KEY (plan_id) REFERENCES production_plans(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS production_plan_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER NOT NULL,
      action_type TEXT NOT NULL CHECK (action_type IN ('CREATE_PLAN', 'UPDATE_PLAN', 'RECORD_EXECUTION')),
      edited_by_user_id INTEGER NOT NULL,
      edited_by_name TEXT NOT NULL,
      edited_by_role TEXT NOT NULL,
      edit_reason TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      old_payload_json TEXT NOT NULL,
      new_payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (plan_id) REFERENCES production_plans(id) ON DELETE CASCADE,
      FOREIGN KEY (edited_by_user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_products_dept ON products(department_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_prod_plans_date_dept ON production_plans(plan_date DESC, department_id);
    CREATE INDEX IF NOT EXISTS idx_prod_plans_status ON production_plans(status, plan_date DESC);
    CREATE INDEX IF NOT EXISTS idx_prod_plan_items_plan ON production_plan_items(plan_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_prod_plan_rev_plan ON production_plan_revisions(plan_id, id DESC);

    CREATE TABLE IF NOT EXISTS temperature_checkpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other' CHECK (
        category IN ('chiller', 'freezer', 'hot_holding', 'cooking', 'prep_area', 'other')
      ),
      min_limit REAL,
      max_limit REAL,
      unit TEXT NOT NULL DEFAULT '°C',
      expected_checks_per_day INTEGER NOT NULL DEFAULT 1 CHECK (expected_checks_per_day >= 0),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by_user_id INTEGER,
      updated_by_user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(department_id, name),
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );

    CREATE TABLE IF NOT EXISTS temperature_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      checkpoint_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      recorded_value REAL NOT NULL,
      unit_snapshot TEXT NOT NULL DEFAULT '°C',
      min_limit_snapshot REAL,
      max_limit_snapshot REAL,
      is_out_of_range INTEGER NOT NULL DEFAULT 0 CHECK (is_out_of_range IN (0, 1)),
      inspection_date TEXT NOT NULL,
      inspection_time TEXT NOT NULL,
      responsible_person TEXT NOT NULL,
      recorded_by_user_id INTEGER NOT NULL,
      recorded_by_name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (checkpoint_id) REFERENCES temperature_checkpoints(id),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (recorded_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS hygiene_checklist_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER,
      category TEXT NOT NULL CHECK (
        category IN ('surfaces_equipment', 'floors_utensils', 'staff_ppe', 'equipment_prep_area')
      ),
      title TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS hygiene_inspections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inspection_code TEXT NOT NULL UNIQUE,
      department_id INTEGER NOT NULL,
      inspection_date TEXT NOT NULL,
      inspection_time TEXT NOT NULL,
      inspector_user_id INTEGER NOT NULL,
      inspector_name TEXT NOT NULL,
      overall_result TEXT NOT NULL CHECK (
        overall_result IN ('compliant', 'needs_followup', 'non_compliant')
      ),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (inspector_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS hygiene_inspection_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inspection_id INTEGER NOT NULL,
      template_item_id INTEGER,
      category TEXT NOT NULL CHECK (
        category IN ('surfaces_equipment', 'floors_utensils', 'staff_ppe', 'equipment_prep_area')
      ),
      item_title_snapshot TEXT NOT NULL,
      result TEXT NOT NULL CHECK (result IN ('pass', 'attention', 'fail')),
      note TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (inspection_id) REFERENCES hygiene_inspections(id) ON DELETE CASCADE,
      FOREIGN KEY (template_item_id) REFERENCES hygiene_checklist_templates(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS product_quality_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      check_code TEXT NOT NULL UNIQUE,
      department_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      production_plan_id INTEGER,
      check_date TEXT NOT NULL,
      check_time TEXT NOT NULL,
      recipe_adherence TEXT NOT NULL CHECK (recipe_adherence IN ('pass', 'attention', 'fail')),
      taste_consistency TEXT NOT NULL CHECK (taste_consistency IN ('pass', 'attention', 'fail')),
      doneness_presentation TEXT NOT NULL CHECK (doneness_presentation IN ('pass', 'attention', 'fail')),
      spec_compliance TEXT NOT NULL CHECK (spec_compliance IN ('pass', 'attention', 'fail')),
      overall_result TEXT NOT NULL CHECK (overall_result IN ('pass', 'needs_action', 'fail')),
      required_action TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      checked_by_user_id INTEGER NOT NULL,
      checked_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (production_plan_id) REFERENCES production_plans(id) ON DELETE SET NULL,
      FOREIGN KEY (checked_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS food_safety_violations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      violation_code TEXT NOT NULL UNIQUE,
      department_id INTEGER NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'manual' CHECK (
        source_type IN ('temperature_log', 'hygiene_inspection', 'product_quality_check', 'report', 'manual')
      ),
      source_id INTEGER,
      report_id INTEGER,
      corrective_action_id INTEGER,
      violation_date TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL DEFAULT 'medium' CHECK (
        severity IN ('low', 'medium', 'high', 'critical')
      ),
      status TEXT NOT NULL DEFAULT 'open' CHECK (
        status IN ('open', 'in_progress', 'pending_reinspection', 'closed')
      ),
      followup_notes TEXT NOT NULL DEFAULT '',
      reinspection_date TEXT,
      reinspection_result TEXT CHECK (
        reinspection_result IS NULL OR reinspection_result IN ('passed', 'failed', 'partial')
      ),
      reinspection_notes TEXT NOT NULL DEFAULT '',
      verified_by_user_id INTEGER,
      verified_by_name TEXT NOT NULL DEFAULT '',
      closed_at TEXT,
      created_by_user_id INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id),
      FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE SET NULL,
      FOREIGN KEY (corrective_action_id) REFERENCES corrective_actions(id) ON DELETE SET NULL,
      FOREIGN KEY (verified_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (created_by_user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_temp_cp_dept ON temperature_checkpoints(department_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_temp_logs_dept_date ON temperature_logs(department_id, inspection_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_temp_logs_cp_date ON temperature_logs(checkpoint_id, inspection_date DESC);
    CREATE INDEX IF NOT EXISTS idx_hygiene_tpl_dept ON hygiene_checklist_templates(department_id, category, sort_order);
    CREATE INDEX IF NOT EXISTS idx_hygiene_insp_dept_date ON hygiene_inspections(department_id, inspection_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_hygiene_items_insp ON hygiene_inspection_items(inspection_id);
    CREATE INDEX IF NOT EXISTS idx_quality_checks_dept_date ON product_quality_checks(department_id, check_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_quality_checks_product ON product_quality_checks(product_id, check_date DESC);
    CREATE INDEX IF NOT EXISTS idx_fs_violations_dept_status ON food_safety_violations(department_id, status, violation_date DESC);
    CREATE INDEX IF NOT EXISTS idx_fs_violations_ca ON food_safety_violations(corrective_action_id);
    CREATE INDEX IF NOT EXISTS idx_fs_violations_source ON food_safety_violations(source_type, source_id);
  `);

  migrateUsersTableIfNeeded();
  migrateReportsTableIfNeeded();
  migrateCorrectiveActionsTableIfNeeded();
  migrateEmployeeAttendanceTableIfNeeded();
  ensureEmployeeCodeCaseInsensitiveIndex();
  seedInitialCatalog();
}

function ensureEmployeeCodeCaseInsensitiveIndex(): void {
  const dup = db
    .prepare(
      `SELECT lower(trim(employee_code)) as norm_code, COUNT(*) as cnt
       FROM employees
       GROUP BY lower(trim(employee_code))
       HAVING cnt > 1
       LIMIT 1`
    )
    .get() as { norm_code: string; cnt: number } | undefined;
  if (!dup) {
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_code_ci ON employees(lower(trim(employee_code)));`
    );
  }
}

function migrateEmployeeAttendanceTableIfNeeded(): void {
  const tableDef = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'employee_attendance'`)
    .get() as { sql?: string } | undefined;

  if (!tableDef?.sql || tableDef.sql.includes("'permission'")) {
    return;
  }

  db.pragma('foreign_keys = OFF');
  try {
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE employee_attendance_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL,
          department_id INTEGER NOT NULL,
          supervisor_id INTEGER,
          work_date TEXT NOT NULL,
          attendance_status TEXT NOT NULL CHECK (
            attendance_status IN ('present', 'absent', 'on_leave', 'excused_absence', 'unexcused_absence', 'permission')
          ),
          absence_reason TEXT NOT NULL DEFAULT '',
          recorded_by_user_id INTEGER NOT NULL,
          recorded_by_name TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(employee_id, work_date),
          FOREIGN KEY (employee_id) REFERENCES employees(id),
          FOREIGN KEY (department_id) REFERENCES departments(id),
          FOREIGN KEY (supervisor_id) REFERENCES supervisors(id),
          FOREIGN KEY (recorded_by_user_id) REFERENCES users(id)
        );

        INSERT INTO employee_attendance_migrated (
          id, employee_id, department_id, supervisor_id, work_date, attendance_status,
          absence_reason, recorded_by_user_id, recorded_by_name, created_at, updated_at
        )
        SELECT
          id, employee_id, department_id, supervisor_id, work_date, attendance_status,
          absence_reason, recorded_by_user_id, recorded_by_name, created_at, updated_at
        FROM employee_attendance;

        DROP TABLE employee_attendance;
        ALTER TABLE employee_attendance_migrated RENAME TO employee_attendance;
        CREATE INDEX IF NOT EXISTS idx_emp_attendance_date ON employee_attendance(work_date, department_id);
        CREATE INDEX IF NOT EXISTS idx_emp_attendance_dept_date ON employee_attendance(department_id, work_date DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_emp_attendance_emp_date ON employee_attendance(employee_id, work_date DESC);
      `);
    });
    migrateTx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

function migrateCorrectiveActionsTableIfNeeded(): void {
  const cols = db
    .prepare(`PRAGMA table_info(corrective_actions)`)
    .all() as Array<{ name: string }>;

  if (cols.length === 0) {
    return;
  }

  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('employee_evaluation_id')) {
    db.exec(
      `ALTER TABLE corrective_actions ADD COLUMN employee_evaluation_id INTEGER REFERENCES employee_evaluations(id) ON DELETE SET NULL;`
    );
  }

  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_actions_emp_eval ON corrective_actions(employee_evaluation_id);`
  );
}

function migrateUsersTableIfNeeded(): void {
  const tableDef = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
    .get() as { sql?: string } | undefined;

  if (!tableDef?.sql || tableDef.sql.includes("'hr'")) {
    return;
  }

  db.pragma('foreign_keys = OFF');
  try {
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE users_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'production_manager', 'supervisor', 'hr')),
          password_hash TEXT NOT NULL DEFAULT '',
          password_salt TEXT NOT NULL DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO users_migrated (
          id, username, full_name, role, password_hash, password_salt, is_active, created_at, updated_at
        )
        SELECT
          id, username, full_name, role, password_hash, password_salt, is_active, created_at, updated_at
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_migrated RENAME TO users;
      `);
    });
    migrateTx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

function migrateReportsTableIfNeeded(): void {
  const tableDef = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'reports'`)
    .get() as { sql?: string } | undefined;

  if (!tableDef?.sql) return;

  const cols = db.prepare(`PRAGMA table_info(reports)`).all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  const hasRejectedInCheck = tableDef.sql.includes("'rejected'");
  const hasAllNewCols =
    colNames.has('approval_method') &&
    colNames.has('review_reason') &&
    colNames.has('submitted_at') &&
    colNames.has('has_critical_food_safety_violation') &&
    colNames.has('requires_manager_review');

  if (hasRejectedInCheck && hasAllNewCols) {
    return;
  }

  db.pragma('foreign_keys = OFF');
  try {
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE reports_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          report_number TEXT NOT NULL UNIQUE,
          submission_token TEXT UNIQUE,
          evaluation_date TEXT NOT NULL,
          evaluation_time TEXT NOT NULL,
          shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
          department_id INTEGER NOT NULL,
          department_name_snapshot TEXT NOT NULL,
          supervisor_id INTEGER,
          supervisor_name_snapshot TEXT NOT NULL DEFAULT '',
          created_by_user_id INTEGER NOT NULL,
          created_by_name TEXT NOT NULL,
          updated_by_user_id INTEGER NOT NULL,
          updated_by_name TEXT NOT NULL,
          criteria_average REAL,
          discipline_score REAL,
          overall_score REAL,
          overall_percentage REAL,
          rating_label TEXT,
          rating_color TEXT,
          notes TEXT NOT NULL DEFAULT '',
          improvement_suggestions TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'draft' CHECK (
            status IN ('draft', 'submitted', 'under_review', 'approved', 'needs_corrective_action', 'rejected')
          ),
          approved_by_user_id INTEGER,
          approved_by_name TEXT,
          approved_at TEXT,
          approval_method TEXT CHECK (approval_method IN ('auto', 'manual')),
          review_reason TEXT,
          submitted_at TEXT,
          has_critical_food_safety_violation INTEGER NOT NULL DEFAULT 0,
          requires_manager_review INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (department_id) REFERENCES departments(id),
          FOREIGN KEY (supervisor_id) REFERENCES supervisors(id),
          FOREIGN KEY (created_by_user_id) REFERENCES users(id),
          FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
        );
      `);

      const approvalMethodExpr = colNames.has('approval_method') ? 'approval_method' : 'NULL';
      const reviewReasonExpr = colNames.has('review_reason') ? 'review_reason' : 'NULL';
      const submittedAtExpr = colNames.has('submitted_at')
        ? 'submitted_at'
        : `CASE WHEN status != 'draft' THEN created_at ELSE NULL END`;
      const foodSafetyExpr = colNames.has('has_critical_food_safety_violation')
        ? 'has_critical_food_safety_violation'
        : '0';
      const managerReviewExpr = colNames.has('requires_manager_review')
        ? 'requires_manager_review'
        : '0';

      db.exec(`
        INSERT INTO reports_migrated (
          id, report_number, submission_token, evaluation_date, evaluation_time, shift,
          department_id, department_name_snapshot, supervisor_id, supervisor_name_snapshot,
          created_by_user_id, created_by_name, updated_by_user_id, updated_by_name,
          criteria_average, discipline_score, overall_score, overall_percentage,
          rating_label, rating_color, notes, improvement_suggestions, status,
          approved_by_user_id, approved_by_name, approved_at,
          approval_method, review_reason, submitted_at,
          has_critical_food_safety_violation, requires_manager_review,
          created_at, updated_at
        )
        SELECT
          id, report_number, submission_token, evaluation_date, evaluation_time, shift,
          department_id, department_name_snapshot, supervisor_id, supervisor_name_snapshot,
          created_by_user_id, created_by_name, updated_by_user_id, updated_by_name,
          criteria_average, discipline_score, overall_score, overall_percentage,
          rating_label, rating_color, notes, improvement_suggestions, status,
          approved_by_user_id, approved_by_name, approved_at,
          ${approvalMethodExpr}, ${reviewReasonExpr}, ${submittedAtExpr},
          ${foodSafetyExpr}, ${managerReviewExpr},
          created_at, updated_at
        FROM reports;
      `);

      db.exec(`
        DROP TABLE reports;
        ALTER TABLE reports_migrated RENAME TO reports;
        CREATE INDEX IF NOT EXISTS idx_reports_dept_date ON reports(department_id, evaluation_date);
        CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
        CREATE INDEX IF NOT EXISTS idx_reports_sup ON reports(supervisor_id);
      `);
    });
    migrateTx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

function seedInitialCatalog(): void {
  const existingSetting = db
    .prepare(`SELECT key FROM system_settings WHERE key = 'system_config'`)
    .get();

  if (!existingSetting) {
    const defaultSettings: SystemSettings = {
      facilityName: 'مطاعم المذاق اليمني – صالة الإنتاج المركزية',
      allowSupervisorEditReturned: true,
      allowSupervisorEditApproved: false,
      autoApprovalEnabled: true,
      autoApprovalMinScore: DEFAULT_AUTO_APPROVAL_MIN_SCORE,
      ratingThresholds: DEFAULT_RATING_THRESHOLDS,
      employeeRatingThresholds: DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
    };
    db.prepare(
      `INSERT INTO system_settings (key, value_json) VALUES ('system_config', ?)`
    ).run(JSON.stringify(defaultSettings));
  }

  const seqExists = db
    .prepare(`SELECT key FROM system_settings WHERE key = 'report_sequence'`)
    .get();
  if (!seqExists) {
    db.prepare(
      `INSERT INTO system_settings (key, value_json) VALUES ('report_sequence', '0')`
    ).run();
  }

  const actionSeqExists = db
    .prepare(`SELECT key FROM system_settings WHERE key = 'action_sequence'`)
    .get();
  if (!actionSeqExists) {
    db.prepare(
      `INSERT INTO system_settings (key, value_json) VALUES ('action_sequence', '0')`
    ).run();
  }

  const empEvalSeqExists = db
    .prepare(`SELECT key FROM system_settings WHERE key = 'employee_eval_sequence'`)
    .get();
  if (!empEvalSeqExists) {
    db.prepare(
      `INSERT INTO system_settings (key, value_json) VALUES ('employee_eval_sequence', '0')`
    ).run();
  }

  const hrExists = db.prepare(`SELECT id FROM users WHERE role = 'hr' LIMIT 1`).get();

  const userCount = db.prepare(`SELECT COUNT(*) as cnt FROM users`).get() as { cnt: number };
  if (userCount.cnt > 0) {
    if (!hrExists) {
      db.prepare(
        `INSERT OR IGNORE INTO users (username, full_name, role, password_hash, password_salt, is_active) VALUES ('hr', 'الموارد البشرية', 'hr', '', '', 1)`
      ).run();
    }
    return;
  }

  const insertUser = db.prepare(
    `INSERT INTO users (username, full_name, role, password_hash, password_salt, is_active) VALUES (?, ?, ?, '', '', 1)`
  );
  const insertSupervisor = db.prepare(
    `INSERT INTO supervisors (user_id, display_name, phone, notes, is_active) VALUES (?, ?, '', '', 1)`
  );
  const insertDept = db.prepare(
    `INSERT INTO departments (name, code, target_criteria_count, is_active) VALUES (?, ?, 9, 1)`
  );
  const insertMapping = db.prepare(
    `INSERT INTO department_supervisors (department_id, supervisor_id) VALUES (?, ?)`
  );
  const insertCriterion = db.prepare(
    `INSERT INTO evaluation_criteria (department_id, title, description, sort_order, is_required, is_active) VALUES (?, ?, ?, ?, ?, 1)`
  );

  const seedTx = db.transaction(() => {
    insertUser.run('admin', 'مدير النظام', 'admin');
    insertUser.run('production', 'مسؤول الإنتاج', 'production_manager');
    insertUser.run('hr', 'الموارد البشرية', 'hr');

    for (const supDef of INITIAL_SUPERVISORS_AND_DEPARTMENTS) {
      const uRes = insertUser.run(supDef.username, supDef.displayName, 'supervisor');
      const userId = Number(uRes.lastInsertRowid);
      const sRes = insertSupervisor.run(userId, supDef.displayName);
      const supervisorId = Number(sRes.lastInsertRowid);

      for (const deptDef of supDef.departments) {
        const dRes = insertDept.run(deptDef.name, deptDef.code);
        const deptId = Number(dRes.lastInsertRowid);
        insertMapping.run(deptId, supervisorId);

        deptDef.criteria.forEach((crit, idx) => {
          insertCriterion.run(
            deptId,
            crit.title,
            crit.description,
            idx + 1,
            crit.isRequired === false ? 0 : 1
          );
        });
      }
    }
  });

  seedTx();
}

export function getSystemSettings(): SystemSettings {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'system_config'`)
    .get() as { value_json: string } | undefined;

  const defaults: SystemSettings = {
    facilityName: 'مطاعم المذاق اليمني – صالة الإنتاج المركزية',
    allowSupervisorEditReturned: true,
    allowSupervisorEditApproved: false,
    autoApprovalEnabled: true,
    autoApprovalMinScore: DEFAULT_AUTO_APPROVAL_MIN_SCORE,
    ratingThresholds: DEFAULT_RATING_THRESHOLDS,
    employeeRatingThresholds: DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  };

  if (!row) {
    return defaults;
  }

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

export function nextReportNumber(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'report_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('report_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  const year = new Date().getFullYear();
  return `RPT-${year}-${String(next).padStart(4, '0')}`;
}

export function nextEmployeeEvaluationNumber(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'employee_eval_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('employee_eval_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  const year = new Date().getFullYear();
  return `EMP-${year}-${String(next).padStart(4, '0')}`;
}

export function nextActionCode(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'action_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('action_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  return `CA-${String(next).padStart(4, '0')}`;
}

export function nextProductionPlanNumber(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'production_plan_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('production_plan_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  const year = new Date().getFullYear();
  return `PLAN-${year}-${String(next).padStart(4, '0')}`;
}

export function nextHygieneInspectionCode(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'hygiene_inspection_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('hygiene_inspection_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  const year = new Date().getFullYear();
  return `HYG-${year}-${String(next).padStart(4, '0')}`;
}

export function nextProductQualityCheckCode(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'quality_check_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('quality_check_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  const year = new Date().getFullYear();
  return `PQC-${year}-${String(next).padStart(4, '0')}`;
}

export function nextFoodSafetyViolationCode(): string {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'violation_sequence'`)
    .get() as { value_json: string } | undefined;
  const current = row ? Number(row.value_json) : 0;
  const next = current + 1;
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('violation_sequence', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(String(next));
  const year = new Date().getFullYear();
  return `FSV-${year}-${String(next).padStart(4, '0')}`;
}

export function getFoodSafetyPolicyConfig(): FoodSafetyPolicyConfig {
  const row = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'food_safety_config'`)
    .get() as { value_json: string } | undefined;
  const defaults: FoodSafetyPolicyConfig = {
    defaultUnit: '°C',
    requireHygieneCheckDaily: true,
    dailyCutoffTime: '',
  };
  if (!row) return defaults;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<FoodSafetyPolicyConfig>;
    return {
      defaultUnit: typeof parsed.defaultUnit === 'string' && parsed.defaultUnit.trim() ? parsed.defaultUnit.trim() : defaults.defaultUnit,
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

export function writeAuditLog(params: {
  userId: number | null;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string | number;
  details: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.userId,
    params.userName,
    params.userRole,
    params.action,
    params.entityType,
    String(params.entityId),
    params.details
  );
}
