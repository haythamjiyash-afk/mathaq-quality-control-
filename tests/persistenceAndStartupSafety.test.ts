import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error('Could not acquire free port')));
      }
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<Response> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status === 200 || res.status === 503) {
        return res;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server did not respond on ${baseUrl}/api/health in time: ${String(lastErr)}`);
}

function startServerProcess(envOverrides: Record<string, string>): {
  proc: ChildProcess;
  getLogs: () => string;
} {
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  let logs = '';
  const proc = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DISABLE_HMR: 'true',
      ...envOverrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout?.on('data', (chunk) => {
    logs += chunk.toString();
  });
  proc.stderr?.on('data', (chunk) => {
    logs += chunk.toString();
  });
  return { proc, getLogs: () => logs };
}

async function stopServerGracefully(proc: ChildProcess): Promise<number | null> {
  if (proc.exitCode !== null) return proc.exitCode;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
    }, 6000);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    proc.kill('SIGTERM');
  });
}

describe('Persistence, Startup Safeguards & Recovery Protection', () => {
  const tempDirs: string[] = [];

  const createTempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'almathaq-persist-'));
    tempDirs.push(dir);
    return dir;
  };

  after(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to silently create an empty DB when ALMATHAQ_REQUIRE_EXISTING_DB=true and file is missing', async () => {
    const dir = createTempDir();
    const missingDbPath = path.join(dir, 'missing.db');
    const port = await getFreePort();

    const { proc, getLogs } = startServerProcess({
      PORT: String(port),
      ALMATHAQ_DB_PATH: missingDbPath,
      ALMATHAQ_REQUIRE_EXISTING_DB: 'true',
      ALMATHAQ_ALLOW_DB_CREATE: 'false',
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve(null);
      }, 10000);
      proc.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

    assert.equal(exitCode, 1, `Expected fatal exit code 1, got ${exitCode}. Logs:\n${getLogs()}`);
    assert.match(getLogs(), /DATABASE_MISSING/);
    assert.equal(fs.existsSync(missingDbPath), false, 'Missing DB file must NOT be silently created');
  });

  it('persists employees, evaluations, and active sessions across graceful server restarts', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'persistent_test.db');
    const port1 = await getFreePort();
    const baseUrl1 = `http://127.0.0.1:${port1}`;

    // Build dist? Wait: NODE_ENV=production serves dist/index.html only for non-/api routes.
    // All tests below hit /api/* routes directly.
    const s1 = startServerProcess({
      PORT: String(port1),
      ALMATHAQ_DB_PATH: dbPath,
      ALMATHAQ_REQUIRE_EXISTING_DB: 'false',
      ALMATHAQ_ALLOW_DB_CREATE: 'true',
    });

    let sessionToken = '';
    let createdEmpId = 0;
    let deptId = 0;

    try {
      const health1Res = await waitForHealth(baseUrl1);
      assert.equal(health1Res.status, 200);
      const health1 = (await health1Res.json()) as any;
      assert.equal(health1.ok, true);
      assert.equal(health1.database.integrity, 'ok');
      assert.equal(health1.database.dbExistedOnBoot, false);
      assert.equal(health1.database.bootstrapped, false);
      assert.equal(health1.database.needsCredentialRecovery, false);
      // Ensure no sensitive data leaks on /api/health
      const healthStr = JSON.stringify(health1);
      assert.equal(healthStr.includes('password_hash'), false);
      assert.equal(healthStr.includes('password_salt'), false);
      assert.equal(healthStr.includes(dbPath), false);

      // 1. Initial bootstrap
      const bootRes = await fetch(`${baseUrl1}/api/auth/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AlmathaqOpsApp' },
        body: JSON.stringify({ adminPassword: 'TestAdminPassword!9', teamPassword: 'TestTeamPassword!9' }),
      });
      assert.equal(bootRes.status, 200);
      const bootData = (await bootRes.json()) as any;
      sessionToken = bootData.token;
      assert.ok(sessionToken);

      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
        'X-Requested-With': 'AlmathaqOpsApp',
      };

      // 2. Fetch departments and fixed 6 employee criteria
      const deptsRes = await fetch(`${baseUrl1}/api/departments`, { headers: authHeaders });
      assert.equal(deptsRes.status, 200);
      const deptsPayload = (await deptsRes.json()) as { departments: any[] };
      assert.ok(Array.isArray(deptsPayload.departments) && deptsPayload.departments.length > 0);
      deptId = Number(deptsPayload.departments[0].id);

      const boardRes = await fetch(`${baseUrl1}/api/employee-evaluations/daily-board?date=2026-12-18`, {
        headers: authHeaders,
      });
      assert.equal(boardRes.status, 200);
      const boardPayload = (await boardRes.json()) as { criteria: any[] };
      const criteria = boardPayload.criteria;
      assert.equal(criteria.length, 6);

      // 3. Create employee
      const empRes = await fetch(`${baseUrl1}/api/employees`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          employeeCode: 'PERSIST-EMP-001',
          fullName: 'موظف اختبار الثبات',
          departmentId: deptId,
          startDate: '2026-12-01',
          fixedShift: 'الوردية الصباحية',
        }),
      });
      assert.equal(empRes.status, 201);
      const empData = (await empRes.json()) as { employee: any };
      createdEmpId = Number(empData.employee.id);
      assert.ok(createdEmpId > 0);

      // 4. Create evaluation for employee
      const evalRes = await fetch(`${baseUrl1}/api/employee-evaluations`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          employeeId: createdEmpId,
          workDate: '2026-12-18',
          attendanceStatus: 'present',
          scores: criteria.map((c: any) => ({ criterionId: c.id, passed: true })),
          generalNotes: 'تقييم اختبار استمرارية البيانات بعد إعادة التشغيل',
        }),
      });
      assert.equal(evalRes.status, 201, `evalRes failed: ${await evalRes.clone().text()}`);
      const evalData = (await evalRes.json()) as { evaluation: any };
      assert.equal(Number(evalData.evaluation.employeeId), createdEmpId);
      assert.equal(Number(evalData.evaluation.percentage), 100);
    } finally {
      const code = await stopServerGracefully(s1.proc);
      assert.equal(code, 0, `Expected graceful exit 0, got ${code}. Logs:\n${s1.getLogs()}`);
    }

    // 5. Restart a completely new server process pointing at the same DB with REQUIRE_EXISTING_DB=true
    const port2 = await getFreePort();
    const baseUrl2 = `http://127.0.0.1:${port2}`;
    const s2 = startServerProcess({
      PORT: String(port2),
      ALMATHAQ_DB_PATH: dbPath,
      ALMATHAQ_REQUIRE_EXISTING_DB: 'true',
      ALMATHAQ_ALLOW_DB_CREATE: 'false',
    });

    try {
      const health2Res = await waitForHealth(baseUrl2);
      assert.equal(health2Res.status, 200);
      const health2 = (await health2Res.json()) as any;
      assert.equal(health2.ok, true);
      assert.equal(health2.database.dbExistedOnBoot, true);
      assert.equal(health2.database.bootstrapped, true);
      assert.equal(health2.database.needsCredentialRecovery, false);
      assert.equal(health2.database.counts.employees, 1);
      assert.equal(health2.database.counts.employeeEvaluations, 1);

      // Auth status must report bootstrapped=true (never first-time setup)
      const statusRes = await fetch(`${baseUrl2}/api/auth/status`);
      assert.equal(statusRes.status, 200);
      const statusData = (await statusRes.json()) as any;
      assert.equal(statusData.bootstrapped, true);
      assert.equal(statusData.dbReady, true);
      assert.equal(statusData.needsCredentialRecovery, false);

      // Existing session MUST still be valid after server restart
      const authHeaders = {
        Authorization: `Bearer ${sessionToken}`,
        'X-Requested-With': 'AlmathaqOpsApp',
      };
      const meRes = await fetch(`${baseUrl2}/api/auth/me`, { headers: authHeaders });
      assert.equal(meRes.status, 200);
      const meData = (await meRes.json()) as any;
      assert.equal(meData.user.role, 'admin');

      // Employee MUST still exist
      const listRes = await fetch(`${baseUrl2}/api/employees`, { headers: authHeaders });
      assert.equal(listRes.status, 200);
      const listPayload = (await listRes.json()) as { employees: any[] };
      assert.equal(listPayload.employees.length, 1);
      assert.equal(listPayload.employees[0].employeeCode, 'PERSIST-EMP-001');

      // Evaluation MUST still exist with exact score
      const board2Res = await fetch(`${baseUrl2}/api/employee-evaluations/daily-board?date=2026-12-18`, {
        headers: authHeaders,
      });
      assert.equal(board2Res.status, 200);
      const board2 = (await board2Res.json()) as { rows: any[] };
      const empRow = board2.rows.find((r: any) => Number(r.employee?.id) === createdEmpId);
      assert.ok(empRow?.evaluation, 'Evaluation must survive server restart');
      assert.equal(Number(empRow.evaluation.percentage), 100);

      // Logout revokes session cleanly without resetting bootstrapped state
      const logoutRes = await fetch(`${baseUrl2}/api/auth/logout`, {
        method: 'POST',
        headers: authHeaders,
      });
      assert.equal(logoutRes.status, 200);

      const meAfterLogout = await fetch(`${baseUrl2}/api/auth/me`, { headers: authHeaders });
      assert.equal(meAfterLogout.status, 401);

      const statusAfterLogout = (await (await fetch(`${baseUrl2}/api/auth/status`)).json()) as any;
      assert.equal(statusAfterLogout.bootstrapped, true);
    } finally {
      await stopServerGracefully(s2.proc);
    }

    // 6. Simulate cleared credentials while business data exists -> MUST block re-bootstrap!
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`UPDATE users SET password_hash = '', password_salt = ''`);
    rawDb.exec(`DELETE FROM system_settings WHERE key = 'bootstrap_locked'`);
    rawDb.exec(`DELETE FROM audit_logs`);
    rawDb.close();

    const port3 = await getFreePort();
    const baseUrl3 = `http://127.0.0.1:${port3}`;
    const s3 = startServerProcess({
      PORT: String(port3),
      ALMATHAQ_DB_PATH: dbPath,
      ALMATHAQ_REQUIRE_EXISTING_DB: 'true',
      ALMATHAQ_ALLOW_DB_CREATE: 'false',
    });

    try {
      const health3Res = await waitForHealth(baseUrl3);
      assert.equal(health3Res.status, 503);
      const health3 = (await health3Res.json()) as any;
      assert.equal(health3.ok, false);
      assert.equal(health3.database.bootstrapped, true);
      assert.equal(health3.database.needsCredentialRecovery, true);
      assert.equal(health3.database.counts.employees, 1);

      const status3 = (await (await fetch(`${baseUrl3}/api/auth/status`)).json()) as any;
      assert.equal(status3.bootstrapped, true);
      assert.equal(status3.needsCredentialRecovery, true);

      const blockedBoot = await fetch(`${baseUrl3}/api/auth/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AlmathaqOpsApp' },
        body: JSON.stringify({ adminPassword: 'OverwriteAttempt!1' }),
      });
      assert.equal(blockedBoot.status, 409);
      const blockedBody = (await blockedBoot.json()) as any;
      assert.equal(blockedBody.code, 'CREDENTIAL_RECOVERY_REQUIRED');
    } finally {
      await stopServerGracefully(s3.proc);
    }
  });
});
