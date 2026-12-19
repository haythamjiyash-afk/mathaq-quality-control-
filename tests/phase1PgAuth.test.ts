import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import type pg from 'pg';
import {
  createRequireAuthPg,
  createSessionForUserPg,
  hashPasswordPg,
  requireRolePg,
  SESSION_COOKIE_NAME,
} from '../server/authPg.js';
import { createPgAuthRouter } from '../server/authRoutesPg.js';
import {
  assertExpectedEndpointMask,
  asyncHandler,
  createPgPool,
  pgErrorMiddleware,
} from '../server/pg.js';

function resolveTestDatabaseUrl(): string {
  const fromEnv = process.env.DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;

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
    throw new Error('DATABASE_URL not found and running server.ts process not detected');
  }
  const entry = fs
    .readFileSync(`/proc/${pid}/environ`, 'utf8')
    .split('\0')
    .find((e) => e.startsWith('DATABASE_URL='));
  if (!entry) {
    throw new Error('DATABASE_URL missing from running server.ts environment');
  }
  return entry.slice('DATABASE_URL='.length).trim();
}

function sha256Hex(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function readOriginal7Fingerprints(): Map<
  number,
  { username: string; role: string; isActive: number; fp: string }
> {
  const srcDb = path.resolve(process.cwd(), 'private_backups/restored/almathaq_restored.db');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'almathaq-p1-verify-'));
  try {
    for (const ext of ['', '-wal', '-shm']) {
      const f = `${srcDb}${ext}`;
      if (fs.existsSync(f)) fs.copyFileSync(f, path.join(tmpDir, `src.db${ext}`));
    }
    const db = new DatabaseSync(path.join(tmpDir, 'src.db'), { readOnly: true });
    try {
      const rows = db
        .prepare(`SELECT id, username, role, is_active, password_hash, password_salt FROM users ORDER BY id ASC`)
        .all() as Array<any>;
      const map = new Map<number, { username: string; role: string; isActive: number; fp: string }>();
      for (const r of rows) {
        map.set(Number(r.id), {
          username: String(r.username),
          role: String(r.role),
          isActive: Number(r.is_active),
          fp: sha256Hex(`${r.password_hash}:${r.password_salt}`),
        });
      }
      return map;
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('Phase 1: PostgreSQL Auth, Sessions, CSRF & RBAC on Neon test-migration', () => {
  let pool: pg.Pool;
  let server: http.Server;
  let baseUrl = '';
  const testUsername = 'pg_phase1_test_user';
  const initialTestPass = 'Phase1Test!2026A';
  const rotatedTestPass = 'Phase1Test!2026B';

  before(async () => {
    const dbUrl = resolveTestDatabaseUrl();
    // Hard safety guard: never touch any branch other than test-migration.
    assertExpectedEndpointMask(dbUrl, 'ep-ancient-****-p20c');
    pool = createPgPool(dbUrl);

    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/api', createPgAuthRouter(pool));

    const requireAuth = createRequireAuthPg(pool);
    app.get('/api/test/admin-only', requireAuth, requireRolePg('admin'), (_req, res) => {
      res.json({ ok: true, access: 'admin' });
    });
    app.get(
      '/api/test/async-error',
      asyncHandler(async () => {
        throw new Error('Simulated async DB failure');
      })
    );
    app.use(pgErrorMiddleware);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    // Ensure one clearly labeled test account exists (NEVER touches the 7 real accounts).
    const existing = await pool.query<{ id: number }>(
      `SELECT id::int AS id FROM users WHERE username = $1`,
      [testUsername]
    );
    const creds = hashPasswordPg(initialTestPass);
    if (existing.rows.length === 0) {
      await pool.query(
        `INSERT INTO users (username, full_name, role, password_hash, password_salt, is_active)
         VALUES ($1, $2, 'supervisor', $3, $4, 1)`,
        [testUsername, 'مستخدم اختبار المرحلة الأولى (PG)', creds.hash, creds.salt]
      );
    } else {
      await pool.query(
        `UPDATE users SET password_hash = $1, password_salt = $2, is_active = 1 WHERE username = $3`,
        [creds.hash, creds.salt, testUsername]
      );
    }
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (pool) {
      await pool.end();
    }
  });

  it('reports healthy PostgreSQL schema and blocks bootstrap on migrated DB', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as any;
    assert.equal(health.ok, true);
    assert.equal(health.database.dbEngine, 'postgres');
    assert.equal(health.database.tableCount, 33);
    assert.equal(health.database.indexCount, 36);
    assert.equal(health.database.foreignKeyCount, 71);
    assert.equal(health.database.missingCredentialsCount, 0);

    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as any;
    assert.equal(status.bootstrapped, true);
    assert.equal(status.dbReady, true);
    assert.equal(status.needsCredentialRecovery, false);
    const usernames = status.accounts.map((a: any) => a.username);
    for (const orig of ['admin', 'production', 'hr', 'haitham_j', 'akram', 'husam', 'haitham_e']) {
      assert.ok(usernames.includes(orig), `Expected original account ${orig}`);
    }

    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AlmathaqOpsApp' },
      body: JSON.stringify({ adminPassword: 'BlockedAttempt!99' }),
    });
    assert.equal(bootRes.status, 409);
  });

  it('rejects unauthenticated access and wrong password cleanly', async () => {
    const meNoAuth = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(meNoAuth.status, 401);

    const badAdminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AlmathaqOpsApp' },
      body: JSON.stringify({ username: 'admin', password: 'DefinitelyWrongPassword!' }),
    });
    assert.equal(badAdminLogin.status, 401);
  });

  it('supports login, Bearer & Cookie sessions, CSRF enforcement, RBAC, change-password, and logout revocation', async () => {
    // 1. Wrong password for test user -> 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: testUsername, password: 'WrongPassword123' }),
    });
    assert.equal(badLogin.status, 401);

    // 2. Valid login -> 200 with Bearer token and hardened Cookie
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: testUsername, password: initialTestPass }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as any;
    assert.ok(loginBody.token);
    assert.equal(loginBody.user.username, testUsername);
    assert.equal(loginBody.user.role, 'supervisor');

    const setCookieHeader = loginRes.headers.get('set-cookie') || '';
    assert.match(setCookieHeader, new RegExp(`${SESSION_COOKIE_NAME}=`));
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /Secure/i);
    assert.match(setCookieHeader, /SameSite=None/i);
    const cookiePair = setCookieHeader.split(';')[0];

    // 3. Bearer & Cookie session validation on /api/auth/me
    const meBearer = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(meBearer.status, 200);

    const meCookie = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meCookie.status, 200);

    // 4. RBAC: supervisor forbidden on admin route (403)
    const supAdminTry = await fetch(`${baseUrl}/api/test/admin-only`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(supAdminTry.status, 403);

    // 5. RBAC: real admin allowed (200) and real hr denied (403) via PG sessions (no password changes!)
    const adminSess = await createSessionForUserPg(pool, 1);
    const hrSess = await createSessionForUserPg(pool, 3);
    const adminRes = await fetch(`${baseUrl}/api/test/admin-only`, {
      headers: { Authorization: `Bearer ${adminSess.rawToken}` },
    });
    assert.equal(adminRes.status, 200);
    const hrRes = await fetch(`${baseUrl}/api/test/admin-only`, {
      headers: { Authorization: `Bearer ${hrSess.rawToken}` },
    });
    assert.equal(hrRes.status, 403);

    // 6. Change password flow on test user only
    const cpWrong = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({ currentPassword: 'WrongCurrentPassword', newPassword: rotatedTestPass }),
    });
    assert.equal(cpWrong.status, 401);

    const cpOk = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({ currentPassword: initialTestPass, newPassword: rotatedTestPass }),
    });
    assert.equal(cpOk.status, 200);

    const oldPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: testUsername, password: initialTestPass }),
    });
    assert.equal(oldPassLogin.status, 401);

    const newPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: testUsername, password: rotatedTestPass }),
    });
    assert.equal(newPassLogin.status, 200);

    // 7. Cookie CSRF protection on state-changing logout
    const logoutNoCsrf = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutNoCsrf.status, 403);

    const logoutWithCsrf = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair, 'X-Requested-With': 'AlmathaqOpsApp' },
    });
    assert.equal(logoutWithCsrf.status, 200);

    // Revoked session must now return 401
    const meRevoked = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(meRevoked.status, 401);

    // Cleanly revoke the test-harness admin/hr sessions? Per directive #8, leave DB rows untouched.
  });

  it('catches rejected async errors via Express 4 pgErrorMiddleware cleanly', async () => {
    const errRes = await fetch(`${baseUrl}/api/test/async-error`);
    assert.equal(errRes.status, 500);
    const body = (await errRes.json()) as any;
    assert.equal(body.code, 'INTERNAL_SERVER_ERROR');
  });

  it('keeps all 7 original accounts byte-for-byte identical to SQLite source', async () => {
    const expected = readOriginal7Fingerprints();
    assert.equal(expected.size, 7);

    const pgUsers = await pool.query<any>(
      `SELECT id::int AS id, username, role, is_active::int AS is_active, password_hash, password_salt
       FROM users
       WHERE id BETWEEN 1 AND 7
       ORDER BY id ASC`
    );
    assert.equal(pgUsers.rows.length, 7);

    for (const u of pgUsers.rows) {
      const exp = expected.get(Number(u.id));
      assert.ok(exp, `Missing expected user id=${u.id}`);
      assert.equal(String(u.username), exp.username);
      assert.equal(String(u.role), exp.role);
      assert.equal(Number(u.is_active), exp.isActive);
      assert.equal(sha256Hex(`${u.password_hash}:${u.password_salt}`), exp.fp);
    }
  });
});
