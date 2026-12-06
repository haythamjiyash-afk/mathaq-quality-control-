import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { DEFAULT_RATING_THRESHOLDS } from '../shared/calculations.js';
import type { SystemSettings } from '../shared/types.js';
import { INITIAL_SUPERVISORS_AND_DEPARTMENTS } from './seedData.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'almathaq.db');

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
  };
}

export const db = createSqliteWrapper(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'production_manager', 'supervisor')),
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
        status IN ('draft', 'submitted', 'under_review', 'approved', 'needs_corrective_action')
      ),
      approved_by_user_id INTEGER,
      approved_by_name TEXT,
      approved_at TEXT,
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

    CREATE INDEX IF NOT EXISTS idx_reports_dept_date ON reports(department_id, evaluation_date);
    CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
    CREATE INDEX IF NOT EXISTS idx_reports_sup ON reports(supervisor_id);
    CREATE INDEX IF NOT EXISTS idx_actions_dept_status ON corrective_actions(department_id, status);
    CREATE INDEX IF NOT EXISTS idx_criteria_dept ON evaluation_criteria(department_id, sort_order);
  `);

  seedInitialCatalog();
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
      ratingThresholds: DEFAULT_RATING_THRESHOLDS,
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

  const userCount = db.prepare(`SELECT COUNT(*) as cnt FROM users`).get() as { cnt: number };
  if (userCount.cnt > 0) {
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

  if (!row) {
    return {
      facilityName: 'مطاعم المذاق اليمني – صالة الإنتاج المركزية',
      allowSupervisorEditReturned: true,
      allowSupervisorEditApproved: false,
      ratingThresholds: DEFAULT_RATING_THRESHOLDS,
    };
  }
  return JSON.parse(row.value_json) as SystemSettings;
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
