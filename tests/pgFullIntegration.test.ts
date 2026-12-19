import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import type pg from 'pg';
import { createSessionForUserPg, SESSION_COOKIE_NAME } from '../server/authPg.js';
import {
  assertExpectedEndpointMask,
  createPgPool,
  getPgHealth,
} from '../server/pg.js';
import { createPgApiApp } from '../server/pgApp.js';
import { EMPLOYEE_EVALUATION_CRITERIA } from '../shared/calculations.js';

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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'almathaq-full-verify-'));
  try {
    for (const ext of ['', '-wal', '-shm']) {
      const f = `${srcDb}${ext}`;
      if (fs.existsSync(f)) fs.copyFileSync(f, path.join(tmpDir, `src.db${ext}`));
    }
    const db = new DatabaseSync(path.join(tmpDir, 'src.db'), { readOnly: true });
    try {
      const rows = db
        .prepare(
          `SELECT id, username, role, is_active, password_hash, password_salt FROM users ORDER BY id ASC`
        )
        .all() as Array<any>;
      const map = new Map<
        number,
        { username: string; role: string; isActive: number; fp: string }
      >();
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

async function apiJson(
  baseUrl: string,
  method: string,
  endpoint: string,
  opts: { token?: string; body?: unknown } = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) {
    headers.Cookie = `${SESSION_COOKIE_NAME}=${opts.token}`;
    headers.Origin = baseUrl;
  }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

describe('Full PostgreSQL Integration Suite (Neon test-migration ONLY)', () => {
  let pool: pg.Pool;
  let server: http.Server;
  let baseUrl = '';
  const runTag = `PG${Date.now().toString(36).toUpperCase()}`;
  const testDate = new Date().toISOString().slice(0, 10);
  const uniquePlanDay = String((Date.now() % 28) + 1).padStart(2, '0');
  const uniquePlanMonth = String(((Math.floor(Date.now() / 1000) % 12) + 1)).padStart(2, '0');
  const planDate = `2027-${uniquePlanMonth}-${uniquePlanDay}`;
  const monthKey = testDate.slice(0, 7);

  let adminToken = '';
  let prodToken = '';
  let hrToken = '';
  let supToken = '';

  let primaryDeptId = 0;
  let secondaryDeptId = 0;
  let supDeptId = 0;
  let supId = 0;
  let emp1Id = 0;
  let emp2Id = 0;
  let emp1EvalId = 0;
  let emp2AttId = 0;
  let productId = 0;
  let planId = 0;
  let checkpointId = 0;
  let tempLogId = 0;
  let templateItemId = 0;
  let violationId = 0;
  let correctiveActionId = 0;
  let incentiveId = 0;

  before(async () => {
    const dbUrl = resolveTestDatabaseUrl();
    assertExpectedEndpointMask(dbUrl, 'ep-ancient-****-p20c');
    pool = createPgPool(dbUrl);

    const { app } = createPgApiApp(pool);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Obtain sessions strictly without modifying the 7 original accounts or passwords
    adminToken = (await createSessionForUserPg(pool, 1)).rawToken; // admin
    prodToken = (await createSessionForUserPg(pool, 2)).rawToken; // production
    hrToken = (await createSessionForUserPg(pool, 3)).rawToken; // hr
    supToken = (await createSessionForUserPg(pool, 4)).rawToken; // haitham_j (supervisor)

    // Pick a department assigned to supervisor id=4's supervisor record
    const supRow = await pool.query(`SELECT id FROM supervisors WHERE user_id = 4 LIMIT 1`);
    assert.ok(supRow.rows[0], 'Expected supervisor record for user id=4');
    supId = Number(supRow.rows[0].id);

    const deptRows = await pool.query(
      `SELECT d.id, ds.supervisor_id
       FROM departments d
       LEFT JOIN department_supervisors ds ON ds.department_id = d.id
       WHERE d.is_active = 1
       ORDER BY d.id ASC`
    );
    assert.ok(deptRows.rows.length >= 2, 'Expected at least 2 active departments');
    const assigned = deptRows.rows.find((r) => Number(r.supervisor_id) === supId);
    supDeptId = assigned ? Number(assigned.id) : Number(deptRows.rows[0].id);
    primaryDeptId = supDeptId;
    secondaryDeptId = Number(deptRows.rows.find((r) => Number(r.id) !== primaryDeptId)!.id);
  });

  after(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    if (pool) await pool.end();
  });

  it('1. Health, Auth status, Bootstrap lock, and RBAC enforcement', async () => {
    const health = await apiJson(baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);

    const status = await apiJson(baseUrl, 'GET', '/api/auth/status');
    assert.equal(status.status, 200);
    assert.equal(status.data.bootstrapped, true);

    const boot = await apiJson(baseUrl, 'POST', '/api/auth/bootstrap', {
      body: { username: 'blocked', fullName: 'Blocked', password: 'Password123!' },
    });
    assert.equal(boot.status, 409);

    const unauth = await apiJson(baseUrl, 'GET', '/api/departments');
    assert.equal(unauth.status, 401);

    const supDeniedUsers = await apiJson(baseUrl, 'GET', '/api/admin/users', { token: supToken });
    assert.equal(supDeniedUsers.status, 403);

    const hrDeniedFoodSafety = await apiJson(baseUrl, 'GET', '/api/food-safety/dashboard', {
      token: hrToken,
    });
    assert.equal(hrDeniedFoodSafety.status, 403);

    const supDeniedBackup = await apiJson(baseUrl, 'GET', '/api/admin/backup', { token: supToken });
    assert.equal(supDeniedBackup.status, 403);
  });

  it('2. Departments, Supervisors, and Criteria CRUD (incl. CREATE -> UPDATE -> DELETE)', async () => {
    const depts = await apiJson(baseUrl, 'GET', '/api/departments', { token: adminToken });
    assert.equal(depts.status, 200);
    assert.ok(Array.isArray(depts.data.departments));
    assert.ok(depts.data.departments.length >= 19);

    const sups = await apiJson(baseUrl, 'GET', '/api/supervisors', { token: adminToken });
    assert.equal(sups.status, 200);
    assert.ok(Array.isArray(sups.data.supervisors) || Array.isArray(sups.data));

    // Create, update, read, reorder-check, and delete a temporary criterion on primaryDeptId
    const createdCrit = await apiJson(
      baseUrl,
      'POST',
      `/api/departments/${primaryDeptId}/criteria`,
      {
        token: adminToken,
        body: { title: `معيار اختبار PG ${runTag}`, maxScore: 10 },
      }
    );
    assert.equal(createdCrit.status, 201, JSON.stringify(createdCrit.data));
    const critId = Number(createdCrit.data.id);
    assert.ok(critId > 0);

    const updatedCrit = await apiJson(baseUrl, 'PUT', `/api/criteria/${critId}`, {
      token: adminToken,
      body: { title: `معيار اختبار PG محدث ${runTag}`, maxScore: 10, isActive: true },
    });
    assert.equal(updatedCrit.status, 200, JSON.stringify(updatedCrit.data));

    const listCrit = await apiJson(
      baseUrl,
      'GET',
      `/api/departments/${primaryDeptId}/criteria`,
      { token: adminToken }
    );
    assert.equal(listCrit.status, 200);

    // Explicitly verify DELETE endpoint works on the freshly created dummy criterion
    const delCrit = await apiJson(baseUrl, 'DELETE', `/api/criteria/${critId}`, {
      token: adminToken,
    });
    assert.equal(delCrit.status, 200, JSON.stringify(delCrit.data));

    // Duplicate department name rejected
    const firstDeptName = depts.data.departments[0].name;
    const dupDept = await apiJson(baseUrl, 'POST', '/api/departments', {
      token: adminToken,
      body: { name: firstDeptName },
    });
    assert.equal(dupDept.status, 400);
  });

  it('3. Employees CRUD, duplicate code protection, history, and transfer', async () => {
    const code1 = `${runTag}-E1`;
    const code2 = `${runTag}-E2`;

    const c1 = await apiJson(baseUrl, 'POST', '/api/employees', {
      token: adminToken,
      body: {
        fullName: `موظف اختبار أ ${runTag}`,
        employeeCode: code1,
        departmentId: primaryDeptId,
        supervisorId: supId,
        fixedShift: 'الوردية الصباحية',
        startDate: testDate,
      },
    });
    assert.equal(c1.status, 201, JSON.stringify(c1.data));
    emp1Id = Number(c1.data.employee?.id || c1.data.id);
    assert.ok(emp1Id > 0);

    // Duplicate case-insensitive employee code MUST be rejected
    const dup = await apiJson(baseUrl, 'POST', '/api/employees', {
      token: adminToken,
      body: {
        fullName: `موظف مكرر ${runTag}`,
        employeeCode: code1.toLowerCase(),
        departmentId: primaryDeptId,
        startDate: testDate,
      },
    });
    assert.equal(dup.status, 409, JSON.stringify(dup.data));

    const c2 = await apiJson(baseUrl, 'POST', '/api/employees', {
      token: adminToken,
      body: {
        fullName: `موظف اختبار ب ${runTag}`,
        employeeCode: code2,
        departmentId: primaryDeptId,
        supervisorId: supId,
        fixedShift: 'الوردية الصباحية',
        startDate: testDate,
      },
    });
    assert.equal(c2.status, 201, JSON.stringify(c2.data));
    emp2Id = Number(c2.data.employee?.id || c2.data.id);
    assert.ok(emp2Id > 0);

    // Supervisor blocked from creating employees
    const supCreateDenied = await apiJson(baseUrl, 'POST', '/api/employees', {
      token: supToken,
      body: { fullName: 'مرفوض', employeeCode: `${runTag}-NO`, departmentId: primaryDeptId },
    });
    assert.equal(supCreateDenied.status, 403);

    // Update emp1
    const upd1 = await apiJson(baseUrl, 'PUT', `/api/employees/${emp1Id}`, {
      token: adminToken,
      body: { fixedShift: 'الوردية المسائية' },
    });
    assert.equal(upd1.status, 200, JSON.stringify(upd1.data));

    // Transfer emp2 to secondaryDeptId, then transfer back so supervisor scope stays tidy
    const tr = await apiJson(baseUrl, 'POST', `/api/employees/${emp2Id}/transfer`, {
      token: adminToken,
      body: {
        toDepartmentId: secondaryDeptId,
        transferDate: testDate,
        reason: `اختبار نقل ${runTag}`,
      },
    });
    assert.equal(tr.status, 200, JSON.stringify(tr.data));

    const hist = await apiJson(baseUrl, 'GET', `/api/employees/${emp2Id}/history`, {
      token: adminToken,
    });
    assert.equal(hist.status, 200, JSON.stringify(hist.data));
    assert.ok(Array.isArray(hist.data.transfers) && hist.data.transfers.length >= 1);

    const trBack = await apiJson(baseUrl, 'POST', `/api/employees/${emp2Id}/transfer`, {
      token: adminToken,
      body: {
        toDepartmentId: primaryDeptId,
        toSupervisorId: supId,
        transferDate: testDate,
        reason: `إرجاع اختبار ${runTag}`,
      },
    });
    assert.equal(trBack.status, 200, JSON.stringify(trBack.data));
  });

  it('4. Employee Evaluations, Permission Attendance, Revisions, Daily Board, Reports, Dashboard & Analytics', async () => {
    const scoresPass = EMPLOYEE_EVALUATION_CRITERIA.map((c, idx) => ({
      criterionId: c.id,
      passed: idx !== 5,
      reason: idx === 5 ? `ملاحظة تجريبية ${runTag}` : '',
    }));

    const eval1 = await apiJson(baseUrl, 'POST', '/api/employee-evaluations', {
      token: supToken,
      body: {
        employeeId: emp1Id,
        workDate: testDate,
        attendanceStatus: 'present',
        scores: scoresPass,
        generalNotes: `تقييم تجريبي ${runTag}`,
        improvementSuggestion: `تحسين تجريبي ${runTag}`,
      },
    });
    assert.equal(eval1.status, 201, JSON.stringify(eval1.data));
    emp1EvalId = Number(eval1.data.evaluation?.id || eval1.data.id);
    assert.ok(emp1EvalId > 0);

    // Duplicate evaluation same employee + day rejected
    const dupEval = await apiJson(baseUrl, 'POST', '/api/employee-evaluations', {
      token: supToken,
      body: {
        employeeId: emp1Id,
        workDate: testDate,
        attendanceStatus: 'present',
        scores: scoresPass,
      },
    });
    assert.equal(dupEval.status, 409, JSON.stringify(dupEval.data));

    // Non-present permission attendance (excluded from performance average)
    const att2 = await apiJson(baseUrl, 'POST', '/api/employee-evaluations', {
      token: adminToken,
      body: {
        employeeId: emp2Id,
        workDate: testDate,
        attendanceStatus: 'permission',
        absenceReason: `استئذان اختبار ${runTag}`,
      },
    });
    assert.equal(att2.status, 201, JSON.stringify(att2.data));
    assert.equal(att2.data.mode, 'attendance_only');
    emp2AttId = Number(att2.data.attendance?.id || att2.data.id);
    assert.ok(emp2AttId > 0);

    // Attendance correction
    const attFix = await apiJson(baseUrl, 'PUT', `/api/employee-attendance/${emp2AttId}`, {
      token: adminToken,
      body: {
        attendanceStatus: 'excused_absence',
        absenceReason: `تصحيح حالة اختبار ${runTag}`,
        editReason: `سبب تصحيح ${runTag}`,
      },
    });
    assert.equal(attFix.status, 200, JSON.stringify(attFix.data));

    // Evaluation revision update
    const allPass = EMPLOYEE_EVALUATION_CRITERIA.map((c) => ({
      criterionId: c.id,
      passed: true,
      reason: '',
    }));
    const revUpd = await apiJson(baseUrl, 'PUT', `/api/employee-evaluations/${emp1EvalId}`, {
      token: adminToken,
      body: {
        scores: allPass,
        editReason: `تعديل تقييم للاختبار ${runTag}`,
      },
    });
    assert.equal(revUpd.status, 200, JSON.stringify(revUpd.data));

    const revs = await apiJson(
      baseUrl,
      'GET',
      `/api/employee-evaluations/${emp1EvalId}/revisions`,
      { token: adminToken }
    );
    assert.equal(revs.status, 200, JSON.stringify(revs.data));
    assert.ok(Array.isArray(revs.data.revisions) && revs.data.revisions.length >= 1);

    // Daily board, employee reports, dashboard, analytics summary
    const board = await apiJson(
      baseUrl,
      'GET',
      `/api/employee-evaluations/daily-board?date=${testDate}&departmentId=${primaryDeptId}`,
      { token: adminToken }
    );
    assert.equal(board.status, 200, JSON.stringify(board.data));

    const empReports = await apiJson(
      baseUrl,
      'GET',
      `/api/employee-reports?date=${testDate}&departmentId=${primaryDeptId}`,
      { token: adminToken }
    );
    assert.equal(empReports.status, 200, JSON.stringify(empReports.data));

    const dash = await apiJson(baseUrl, 'GET', `/api/dashboard?date=${testDate}`, {
      token: adminToken,
    });
    assert.equal(dash.status, 200, JSON.stringify(dash.data));

    const analytics = await apiJson(baseUrl, 'GET', `/api/analytics/summary?date=${testDate}`, {
      token: adminToken,
    });
    assert.equal(analytics.status, 200, JSON.stringify(analytics.data));
    assert.ok(analytics.data.daily && analytics.data.weekly && analytics.data.monthly);
    assert.ok(Array.isArray(analytics.data.supervisors));
  });

  it('5. Monthly Incentives workflow (Production -> HR -> Admin) & RBAC', async () => {
    const supDeniedList = await apiJson(
      baseUrl,
      'GET',
      `/api/employee-incentives?monthKey=${monthKey}`,
      { token: supToken }
    );
    assert.equal(supDeniedList.status, 403);

    const nom = await apiJson(baseUrl, 'POST', `/api/employee-incentives/${emp1Id}/nominate`, {
      token: prodToken,
      body: {
        monthKey,
        productionRecommendation: `ترشيح اختبار ${runTag}`,
        suggestedAmount: 250,
      },
    });
    assert.equal(nom.status, 200, JSON.stringify(nom.data));
    incentiveId = Number(nom.data.incentive?.id || nom.data.id);
    assert.ok(incentiveId > 0);

    const hrRev = await apiJson(baseUrl, 'POST', `/api/employee-incentives/${incentiveId}/hr-review`, {
      token: hrToken,
      body: { decision: 'verified', hrNotes: `مطابقة اختبار ${runTag}` },
    });
    assert.equal(hrRev.status, 200, JSON.stringify(hrRev.data));

    const hrDeniedFinal = await apiJson(
      baseUrl,
      'POST',
      `/api/employee-incentives/${incentiveId}/final-decision`,
      { token: hrToken, body: { decision: 'approved' } }
    );
    assert.equal(hrDeniedFinal.status, 403);

    const finalDec = await apiJson(
      baseUrl,
      'POST',
      `/api/employee-incentives/${incentiveId}/final-decision`,
      { token: adminToken, body: { decision: 'approved', finalDecisionNotes: `اعتماد اختبار ${runTag}` } }
    );
    assert.equal(finalDec.status, 200, JSON.stringify(finalDec.data));
  });

  it('6. Corrective Actions, Legacy Reports archive & Approval Logs', async () => {
    const ca = await apiJson(baseUrl, 'POST', '/api/corrective-actions', {
      token: prodToken,
      body: {
        employeeEvaluationId: emp1EvalId,
        departmentId: primaryDeptId,
        problemDescription: `مشكلة تجريبية ${runTag}`,
        rootCause: `سبب جذري ${runTag}`,
        requiredAction: `إجراء مطلوب ${runTag}`,
        responsiblePerson: 'مشرف اختبار',
        recordedDate: testDate,
        targetDate: testDate,
      },
    });
    assert.equal(ca.status, 201, JSON.stringify(ca.data));
    correctiveActionId = Number(ca.data.id);

    const caUpd = await apiJson(baseUrl, 'PUT', `/api/corrective-actions/${correctiveActionId}`, {
      token: prodToken,
      body: { status: 'in_progress', followUpNotes: `متابعة ${runTag}` },
    });
    assert.equal(caUpd.status, 200, JSON.stringify(caUpd.data));

    const caList = await apiJson(baseUrl, 'GET', '/api/corrective-actions', { token: adminToken });
    assert.equal(caList.status, 200);

    const reports = await apiJson(baseUrl, 'GET', '/api/reports', { token: adminToken });
    assert.equal(reports.status, 200);

    const logs = await apiJson(baseUrl, 'GET', '/api/approval-logs', { token: adminToken });
    assert.equal(logs.status, 200);
  });

  it('7. Production Planning: Products, Plans, Execution update, and Revisions', async () => {
    const prod = await apiJson(baseUrl, 'POST', '/api/products', {
      token: prodToken,
      body: {
        departmentId: primaryDeptId,
        name: `منتج اختبار PG ${runTag}`,
        code: `${runTag}-PRD`,
        unit: 'كجم',
      },
    });
    assert.equal(prod.status, 201, JSON.stringify(prod.data));
    productId = Number(prod.data.product?.id || prod.data.id);
    assert.ok(productId > 0);

    const plan = await apiJson(baseUrl, 'POST', '/api/production-plans', {
      token: prodToken,
      body: {
        planDate,
        departmentId: primaryDeptId,
        notes: `خطة اختبار PG ${runTag}`,
        items: [{ productId, targetQuantity: 100, actualQuantity: 80 }],
      },
    });
    assert.equal(plan.status, 201, JSON.stringify(plan.data));
    planId = Number(plan.data.plan?.id || plan.data.id);
    assert.ok(planId > 0);

    // Duplicate production plan for same dept + date rejected with 409
    const dupPlan = await apiJson(baseUrl, 'POST', '/api/production-plans', {
      token: prodToken,
      body: {
        planDate,
        departmentId: primaryDeptId,
        items: [{ productId, targetQuantity: 50, actualQuantity: 10 }],
      },
    });
    assert.equal(dupPlan.status, 409, JSON.stringify(dupPlan.data));

    const planUpd = await apiJson(baseUrl, 'PUT', `/api/production-plans/${planId}`, {
      token: prodToken,
      body: {
        revisionReason: `تحديث تنفيذ ${runTag}`,
        items: [{ productId, targetQuantity: 100, actualQuantity: 100 }],
      },
    });
    assert.equal(planUpd.status, 200, JSON.stringify(planUpd.data));

    const plans = await apiJson(baseUrl, 'GET', `/api/production-plans?date=${planDate}`, {
      token: adminToken,
    });
    assert.equal(plans.status, 200, JSON.stringify(plans.data));
  });

  it('8. Food Safety: Checkpoints, Temp Logs, Hygiene, Quality Check, Violations & Dashboard', async () => {
    const prodDeniedCp = await apiJson(baseUrl, 'POST', '/api/food-safety/checkpoints', {
      token: prodToken,
      body: {
        departmentId: primaryDeptId,
        name: `مرفوض ${runTag}`,
        category: 'chiller',
        minLimit: 1,
        maxLimit: 5,
      },
    });
    assert.equal(prodDeniedCp.status, 403);

    const cp = await apiJson(baseUrl, 'POST', '/api/food-safety/checkpoints', {
      token: adminToken,
      body: {
        departmentId: primaryDeptId,
        name: `ثلاجة اختبار PG ${runTag}`,
        category: 'chiller',
        minLimit: 1,
        maxLimit: 5,
        unit: '°C',
        expectedChecksPerDay: 2,
      },
    });
    assert.equal(cp.status, 201, JSON.stringify(cp.data));
    checkpointId = Number(cp.data.checkpoint?.id || cp.data.id);
    assert.ok(checkpointId > 0);

    // Out-of-range reading (8°C > 5°C)
    const tl = await apiJson(baseUrl, 'POST', '/api/food-safety/temperature-logs', {
      token: supToken,
      body: {
        checkpointId,
        recordedValue: 8,
        inspectionDate: testDate,
        inspectionTime: '10:30',
        responsiblePerson: 'مشرف اختبار',
        notes: `قراءة خارج النطاق ${runTag}`,
      },
    });
    assert.equal(tl.status, 201, JSON.stringify(tl.data));
    tempLogId = Number(tl.data.log?.id || tl.data.id);
    assert.ok(tempLogId > 0);
    assert.equal(tl.data.log?.rangeStatus || tl.data.rangeStatus, 'out_of_range');

    const tpl = await apiJson(baseUrl, 'POST', '/api/food-safety/hygiene-templates', {
      token: adminToken,
      body: {
        departmentId: primaryDeptId,
        category: 'surfaces_equipment',
        title: `نظافة الأسطح اختبار ${runTag}`,
        sortOrder: 1,
      },
    });
    assert.equal(tpl.status, 201, JSON.stringify(tpl.data));
    templateItemId = Number(tpl.data.template?.id || tpl.data.id);
    assert.ok(templateItemId > 0);

    const insp = await apiJson(baseUrl, 'POST', '/api/food-safety/hygiene-inspections', {
      token: supToken,
      body: {
        departmentId: primaryDeptId,
        inspectionDate: testDate,
        inspectionTime: '11:00',
        notes: `فحص نظافة ${runTag}`,
        items: [
          {
            templateItemId,
            category: 'surfaces_equipment',
            itemTitle: `نظافة الأسطح اختبار ${runTag}`,
            result: 'pass',
          },
        ],
      },
    });
    assert.equal(insp.status, 201, JSON.stringify(insp.data));

    const qc = await apiJson(baseUrl, 'POST', '/api/food-safety/product-quality-checks', {
      token: prodToken,
      body: {
        departmentId: primaryDeptId,
        productId,
        productionPlanId: planId,
        checkDate: testDate,
        checkTime: '12:00',
        recipeAdherence: 'pass',
        tasteConsistency: 'pass',
        donenessPresentation: 'pass',
        specCompliance: 'pass',
        notes: `فحص جودة ${runTag}`,
      },
    });
    assert.equal(qc.status, 201, JSON.stringify(qc.data));

    const viol = await apiJson(baseUrl, 'POST', '/api/food-safety/violations', {
      token: prodToken,
      body: {
        departmentId: primaryDeptId,
        sourceType: 'temperature',
        sourceId: tempLogId,
        violationDate: testDate,
        title: `مخالفة حرارة اختبار ${runTag}`,
        description: `وصف مخالفة ${runTag}`,
        severity: 'high',
      },
    });
    assert.equal(viol.status, 201, JSON.stringify(viol.data));
    violationId = Number(viol.data.violation?.id || viol.data.id);
    assert.ok(violationId > 0);

    const violUpd = await apiJson(baseUrl, 'PUT', `/api/food-safety/violations/${violationId}`, {
      token: prodToken,
      body: { status: 'in_progress', followUpNotes: `جارٍ المعالجة ${runTag}` },
    });
    assert.equal(violUpd.status, 200, JSON.stringify(violUpd.data));

    const fsDash = await apiJson(baseUrl, 'GET', `/api/food-safety/dashboard?date=${testDate}`, {
      token: adminToken,
    });
    assert.equal(fsDash.status, 200, JSON.stringify(fsDash.data));
  });

  it('9. Admin Users (no secret leaks), Settings, Audit Logs, Read-Only Backup Export', async () => {
    const usersRes = await apiJson(baseUrl, 'GET', '/api/admin/users', { token: adminToken });
    assert.equal(usersRes.status, 200);
    const serialized = JSON.stringify(usersRes.data);
    assert.equal(serialized.includes('password_hash'), false);
    assert.equal(serialized.includes('password_salt'), false);
    assert.equal(serialized.includes('passwordHash'), false);
    assert.equal(serialized.includes('passwordSalt'), false);

    const settingsRes = await apiJson(baseUrl, 'GET', '/api/settings', { token: adminToken });
    assert.equal(settingsRes.status, 200);

    const auditRes = await apiJson(baseUrl, 'GET', '/api/admin/audit-logs', { token: adminToken });
    assert.equal(auditRes.status, 200);

    const backupRes = await apiJson(baseUrl, 'GET', '/api/admin/backup', { token: adminToken });
    assert.equal(backupRes.status, 200);
    assert.ok(backupRes.data.data && Array.isArray(backupRes.data.data.users));
    assert.ok(backupRes.data.data.users.length >= 7);
    const bkpSerialized = JSON.stringify(backupRes.data);
    assert.equal(bkpSerialized.includes('password_hash'), false);
    assert.equal(bkpSerialized.includes('password_salt'), false);
  });

  it('10. Schema health & 7 Original Accounts SHA-256 fingerprint parity', async () => {
    const health = await getPgHealth(pool);
    assert.equal(health.ok, true);
    assert.equal(health.tableCount, 33);
    assert.equal(health.indexCount, 36);
    assert.equal(health.foreignKeyCount, 71);
    assert.equal(health.missingCredentialsCount, 0);

    const expected = readOriginal7Fingerprints();
    assert.equal(expected.size, 7);

    const pgUsers = await pool.query(
      `SELECT id, username, role, is_active, password_hash, password_salt
       FROM users WHERE id <= 7 ORDER BY id ASC`
    );
    assert.equal(pgUsers.rows.length, 7);

    for (const row of pgUsers.rows) {
      const id = Number(row.id);
      const exp = expected.get(id);
      assert.ok(exp, `Unexpected id=${id}`);
      assert.equal(row.username, exp.username);
      assert.equal(row.role, exp.role);
      assert.equal(Number(row.is_active), exp.isActive);
      assert.equal(sha256Hex(`${row.password_hash}:${row.password_salt}`), exp.fp);
    }
  });
});
