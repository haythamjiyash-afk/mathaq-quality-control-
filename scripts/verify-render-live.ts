/**
 * Reusable live verification script for the deployed Render PostgreSQL service.
 *
 * Read-only by default (zero writes, zero secrets printed).
 *
 * Basic usage:
 *   npm run verify:live
 *
 * Optional custom URL:
 *   VERIFY_BASE_URL=https://mathaq-quality-control.onrender.com npm run verify:live
 *
 * Optional authenticated read checks (pass credentials via env only, never commit):
 *   VERIFY_USERNAME=... VERIFY_PASSWORD=... npm run verify:live
 *
 * Optional disposable write + duplicate-409 check (ONLY on test-migration branch!):
 *   VERIFY_USERNAME=... VERIFY_PASSWORD=... VERIFY_ALLOW_TEST_WRITE=true npm run verify:live
 *
 * Optional restart persistence check for a previously created disposable code:
 *   VERIFY_USERNAME=... VERIFY_PASSWORD=... VERIFY_CHECK_EMPLOYEE_CODE=SMK-... npm run verify:live
 */

import { EMPLOYEE_EVALUATION_CRITERIA } from '../shared/calculations.js';

const BASE_URL = (process.env.VERIFY_BASE_URL || 'https://mathaq-quality-control.onrender.com')
  .trim()
  .replace(/\/+$/, '');

const PROTECTED_READ_ROUTES = [
  '/api/auth/me',
  '/api/dashboard',
  '/api/departments',
  '/api/supervisors',
  '/api/employees',
  '/api/employee-evaluations/daily-board',
  '/api/employee-reports',
  '/api/employee-incentives',
  '/api/reports',
  '/api/production-plans',
  '/api/food-safety/dashboard',
  '/api/settings',
  '/api/admin/users',
];

const BLOCKED_PRIVATE_PATHS = [
  '/.env',
  '/server/pg.ts',
  '/render.yaml',
  '/Dockerfile',
  '/private_backups/restored/almathaq_restored.db',
];

const ALLOWED_CORS_ORIGINS = [
  BASE_URL,
  'https://localhost',
  'capacitor://localhost',
];

interface CheckResult {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  detail: string;
}

const results: CheckResult[] = [];

function record(name: string, status: CheckResult['status'], detail: string) {
  results.push({ name, status, detail });
  const icon = status === 'PASS' ? '[PASS]' : status === 'FAIL' ? '[FAIL]' : '[SKIP]';
  console.log(`${icon} ${name}: ${detail}`);
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function run() {
  console.log(`Verifying live deployment: ${BASE_URL}\n`);

  // 1. GET /health
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/health`);
    const ct = res.headers.get('content-type') || '';
    const isJson = ct.includes('application/json');
    if (!isJson) {
      record('GET /health (JSON)', 'FAIL', `Expected JSON, got HTTP ${res.status} (${ct})`);
    } else {
      const body = (await res.json()) as Record<string, any>;
      const ok =
        res.status === 200 &&
        body.ok === true &&
        body.engine === 'postgresql' &&
        Number(body.tables) === 33;
      record(
        'GET /health (PostgreSQL)',
        ok ? 'PASS' : 'FAIL',
        `status=${res.status} ok=${body.ok} engine=${body.engine} tables=${body.tables} missingCreds=${body.missingCredentialsCount}`
      );
    }
  } catch (err: any) {
    record('GET /health (PostgreSQL)', 'FAIL', err?.message || 'Request failed');
  }

  // 2. GET /api/health & security headers
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/api/health`);
    const ct = res.headers.get('content-type') || '';
    const xPoweredBy = res.headers.get('x-powered-by');
    const nosniff = res.headers.get('x-content-type-options');
    const cacheControl = res.headers.get('cache-control') || '';
    if (!ct.includes('application/json')) {
      record('GET /api/health', 'FAIL', `Expected JSON, got ${res.status} (${ct})`);
    } else {
      const body = (await res.json()) as Record<string, any>;
      const db = body.database || {};
      const ok =
        res.status === 200 &&
        body.ok === true &&
        db.dbEngine === 'postgres' &&
        Number(db.tableCount) === 33 &&
        db.storageWarning === null;
      record(
        'GET /api/health (PostgreSQL)',
        ok ? 'PASS' : 'FAIL',
        `status=${res.status} ok=${body.ok} dbEngine=${db.dbEngine} tables=${db.tableCount} bootstrapped=${db.bootstrapped} storageWarning=${db.storageWarning}`
      );
      const secOk = !xPoweredBy && nosniff === 'nosniff' && cacheControl.includes('no-store');
      record(
        'Security headers',
        secOk ? 'PASS' : 'FAIL',
        `x-powered-by=${xPoweredBy || 'hidden'} nosniff=${nosniff || 'missing'} cache-control=${cacheControl || 'missing'}`
      );
    }
  } catch (err: any) {
    record('GET /api/health (PostgreSQL)', 'FAIL', err?.message || 'Request failed');
  }

  // 3. CORS preflight for web + Capacitor Android + untrusted origin rejection
  for (const origin of ALLOWED_CORS_ORIGINS) {
    try {
      const res = await fetchWithTimeout(`${BASE_URL}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Authorization, X-Requested-With',
        },
      });
      const acao = res.headers.get('access-control-allow-origin');
      const acac = res.headers.get('access-control-allow-credentials');
      const ok = res.status === 204 && acao === origin && acac === 'true';
      record(`CORS allow (${origin})`, ok ? 'PASS' : 'FAIL', `status=${res.status} allow-origin=${acao || 'none'} creds=${acac || 'none'}`);
    } catch (err: any) {
      record(`CORS allow (${origin})`, 'FAIL', err?.message || 'Request failed');
    }
  }

  try {
    const res = await fetchWithTimeout(`${BASE_URL}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'POST',
      },
    });
    record(
      'CORS reject untrusted origin',
      res.status === 403 ? 'PASS' : 'FAIL',
      `status=${res.status} (expected 403)`
    );
  } catch (err: any) {
    record('CORS reject untrusted origin', 'FAIL', err?.message || 'Request failed');
  }

  // 4. Unauthenticated protected routes must return 401 JSON
  let auth401Count = 0;
  for (const route of PROTECTED_READ_ROUTES) {
    try {
      const res = await fetchWithTimeout(`${BASE_URL}${route}`);
      const ct = res.headers.get('content-type') || '';
      if (res.status === 401 && ct.includes('application/json')) {
        auth401Count += 1;
      }
    } catch {
      // counted as failure below
    }
  }
  record(
    'Protected API routes require auth (401 JSON)',
    auth401Count === PROTECTED_READ_ROUTES.length ? 'PASS' : 'FAIL',
    `${auth401Count}/${PROTECTED_READ_ROUTES.length}`
  );

  // 5. Private paths must return 404
  let blocked404Count = 0;
  for (const p of BLOCKED_PRIVATE_PATHS) {
    try {
      const res = await fetchWithTimeout(`${BASE_URL}${p}`);
      if (res.status === 404) blocked404Count += 1;
    } catch {
      // counted as failure below
    }
  }
  record(
    'Private & config paths blocked (404)',
    blocked404Count === BLOCKED_PRIVATE_PATHS.length ? 'PASS' : 'FAIL',
    `${blocked404Count}/${BLOCKED_PRIVATE_PATHS.length}`
  );

  // 6. Frontend bundle sanity & Excel Arabic RTL export presence
  try {
    const htmlRes = await fetchWithTimeout(`${BASE_URL}/`);
    const html = await htmlRes.text();
    const match = html.match(/src="(\/assets\/index-[^"]+\.js)"/);
    if (!match) {
      record('Frontend bundle & Excel export', 'FAIL', 'Could not locate /assets/index-*.js in HTML');
    } else {
      const jsRes = await fetchWithTimeout(`${BASE_URL}${match[1]}`);
      const js = await jsRes.text();
      const hasSecretLeak = /postgresql:\/\/|postgres:\/\/|SESSION_SECRET|DATABASE_URL|neon\.tech/i.test(js);
      const hasExcelExport = js.includes('ملخص الموظفين الشهري');
      const ok = jsRes.status === 200 && !hasSecretLeak && hasExcelExport;
      record(
        'Frontend bundle & Excel export',
        ok ? 'PASS' : 'FAIL',
        `bundle=${match[1]} secretLeak=${hasSecretLeak} excelSheetFound=${hasExcelExport}`
      );
    }
  } catch (err: any) {
    record('Frontend bundle & Excel export', 'FAIL', err?.message || 'Request failed');
  }

  // 7. Optional authenticated session, RBAC, monthly reports, duplicate-409 & persistence checks
  const username = process.env.VERIFY_USERNAME?.trim() || '';
  const password = process.env.VERIFY_PASSWORD || '';
  if (!username || !password) {
    record(
      'Authenticated checks (login, RBAC, reports, 409, persistence)',
      'SKIP',
      'Provide VERIFY_USERNAME and VERIFY_PASSWORD env vars to run authenticated checks'
    );
  } else {
    const loginRes = await fetchWithTimeout(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'AlmathaqOpsApp',
      },
      body: JSON.stringify({ username, password }),
    });
    const loginData = (await loginRes.json().catch(() => ({}))) as Record<string, any>;
    if (loginRes.status !== 200 || !loginData.token) {
      record('Login (Bearer token)', 'FAIL', `status=${loginRes.status}`);
    } else {
      const token = String(loginData.token);
      const authHeaders = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'AlmathaqOpsApp',
      };
      record('Login (Bearer token)', 'PASS', `role=${loginData.user?.role || 'unknown'}`);

      // Session /me
      const meRes = await fetchWithTimeout(`${BASE_URL}/api/auth/me`, { headers: authHeaders });
      record('Session GET /api/auth/me', meRes.status === 200 ? 'PASS' : 'FAIL', `status=${meRes.status}`);

      // Monthly reports read
      const monthKey = new Date().toISOString().slice(0, 7);
      const repRes = await fetchWithTimeout(
        `${BASE_URL}/api/employee-reports?month=${encodeURIComponent(monthKey)}`,
        { headers: authHeaders }
      );
      record(
        'Monthly reports GET /api/employee-reports',
        repRes.status === 200 ? 'PASS' : 'FAIL',
        `status=${repRes.status} month=${monthKey}`
      );

      // Optional check for previously created disposable test employee after Render restart
      const checkCode = process.env.VERIFY_CHECK_EMPLOYEE_CODE?.trim() || '';
      if (checkCode) {
        const empListRes = await fetchWithTimeout(`${BASE_URL}/api/employees`, { headers: authHeaders });
        const empData = (await empListRes.json().catch(() => ({}))) as Record<string, any>;
        const list = Array.isArray(empData.employees) ? empData.employees : [];
        const found = list.some((e: any) => String(e.employeeCode || '').trim() === checkCode);
        record(
          'Post-restart persistence check',
          found ? 'PASS' : 'FAIL',
          found ? `Found ${checkCode}` : `Missing ${checkCode}`
        );
      }

      // Optional disposable write + duplicate 409 check (test-migration ONLY)
      if (process.env.VERIFY_ALLOW_TEST_WRITE === 'true') {
        const deptRes = await fetchWithTimeout(`${BASE_URL}/api/departments`, { headers: authHeaders });
        const deptData = (await deptRes.json().catch(() => ({}))) as Record<string, any>;
        const depts = Array.isArray(deptData.departments) ? deptData.departments : [];
        const deptId = Number(process.env.VERIFY_TEST_DEPT_ID || depts[0]?.id || 0);
        const tag = `SMK-${Date.now().toString(36).toUpperCase()}`;
        const testDate = new Date().toISOString().slice(0, 10);

        const createEmpRes = await fetchWithTimeout(`${BASE_URL}/api/employees`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            fullName: `موظف فحص ${tag}`,
            employeeCode: tag,
            departmentId: deptId,
            fixedShift: 'الوردية الصباحية',
            startDate: testDate,
          }),
        });
        const empCreated = (await createEmpRes.json().catch(() => ({}))) as Record<string, any>;
        const empId = Number(empCreated.employee?.id || empCreated.id || 0);
        record(
          'Create disposable test employee',
          createEmpRes.status === 201 && empId > 0 ? 'PASS' : 'FAIL',
          `status=${createEmpRes.status} code=${tag}`
        );

        if (empId > 0) {
          const scores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => ({
            criterionId: c.id,
            passed: true,
            reason: '',
          }));
          const evalPayload = {
            employeeId: empId,
            workDate: testDate,
            attendanceStatus: 'present',
            scores,
            generalNotes: `فحص تشغيلي ${tag}`,
          };

          const eval1Res = await fetchWithTimeout(`${BASE_URL}/api/employee-evaluations`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify(evalPayload),
          });
          record(
            'Create disposable test evaluation',
            eval1Res.status === 201 ? 'PASS' : 'FAIL',
            `status=${eval1Res.status}`
          );

          const dupEvalRes = await fetchWithTimeout(`${BASE_URL}/api/employee-evaluations`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify(evalPayload),
          });
          record(
            'Duplicate evaluation blocked (409)',
            dupEvalRes.status === 409 ? 'PASS' : 'FAIL',
            `status=${dupEvalRes.status} (expected 409)`
          );
          console.log(
            `\nTo verify restart persistence after restarting Render, run:\n` +
              `  VERIFY_CHECK_EMPLOYEE_CODE=${tag} npm run verify:live (with VERIFY_USERNAME/VERIFY_PASSWORD)\n`
          );
        }
      }

      // Logout to avoid leaving stray session
      await fetchWithTimeout(`${BASE_URL}/api/auth/logout`, {
        method: 'POST',
        headers: authHeaders,
      }).catch(() => {});
    }
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  const passed = results.filter((r) => r.status === 'PASS');
  const skipped = results.filter((r) => r.status === 'SKIP');
  console.log(`\nSummary: ${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Verification fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
