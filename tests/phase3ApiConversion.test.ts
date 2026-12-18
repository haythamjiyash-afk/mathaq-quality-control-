import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import {
  addDaysToIsoDate,
  EMPLOYEE_EVALUATION_CRITERIA,
  round2,
} from '../shared/calculations.ts';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildCriteriaScores(passedCount: number) {
  return EMPLOYEE_EVALUATION_CRITERIA.map((c, idx) => {
    const passed = idx < passedCount;
    return {
      criterionId: c.id,
      passed,
      reason: passed ? '' : `ملاحظة على المعيار ${idx + 1}`,
    };
  });
}

describe('Phase 3: API Conversion to Employee Evaluations Primary Source & Legacy Archive Isolation', () => {
  let tempDir = '';
  let prevDbPath: string | undefined;
  let server: http.Server | null = null;
  let baseUrl = '';
  let adminToken = '';
  let supervisorToken = '';
  let dbRef: typeof import('../server/db.ts').db;

  // Dynamic test fixture IDs populated during setup
  let deptAId = 0; // assigned to sup1
  let deptBId = 0; // assigned to sup2 (unassigned to sup1)
  let deptCId = 0; // attendance-only department (0 evaluations -> must return null)
  let sup1Id = 0;
  let empA1Id = 0; // works in deptA then transferred to deptB
  let empB1Id = 0; // stays in deptB
  let empC1Id = 0; // in deptC with only absent / on_leave attendance records
  let legacyReportId = 0;
  let empA1Day1EvalId = 0;
  let empA1Day1EvalNum = '';

  const today = todayIso();
  const yesterday = addDaysToIsoDate(today, -1);
  const twoDaysAgo = addDaysToIsoDate(today, -2);
  const prevWeekDay = addDaysToIsoDate(today, -8);

  async function apiJson<T = any>(
    urlPath: string,
    options: { method?: string; token?: string; body?: unknown } = {}
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathaq-phase3-api-'));
    const tempDbPath = path.join(tempDir, 'phase3-isolated.db');
    prevDbPath = process.env.ALMATHAQ_DB_PATH;
    process.env.ALMATHAQ_DB_PATH = tempDbPath;

    const dbMod = await import('../server/db.ts');
    const { apiRouter } = await import('../server/routes.ts');
    dbRef = dbMod.db;
    dbMod.initDatabase();

    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/api', apiRouter);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Bootstrap & login admin + supervisor
    const adminPass = 'Phase3Admin#2026';
    const teamPass = 'Phase3Team#2026';
    const bootRes = await apiJson<{ token: string }>('/api/auth/bootstrap', {
      method: 'POST',
      body: { adminPassword: adminPass, teamPassword: teamPass },
    });
    assert.equal(bootRes.status, 200);
    adminToken = bootRes.data.token;

    // Inspect seeded departments & supervisors from initDatabase()
    const depts = dbRef
      .prepare(
        `SELECT d.id, d.name, ds.supervisor_id
         FROM departments d
         LEFT JOIN department_supervisors ds ON ds.department_id = d.id
         WHERE d.is_active = 1
         ORDER BY d.id ASC`
      )
      .all() as Array<{ id: number; name: string; supervisor_id: number | null }>;
    assert.ok(depts.length >= 3);

    const supUsers = dbRef
      .prepare(
        `SELECT u.id as user_id, u.username, s.id as supervisor_id
         FROM users u
         JOIN supervisors s ON s.user_id = u.id
         WHERE u.role = 'supervisor' AND u.is_active = 1
         ORDER BY s.id ASC`
      )
      .all() as Array<{ user_id: number; username: string; supervisor_id: number }>;
    assert.ok(supUsers.length >= 2);

    const sup1Dept = depts.find((d) => d.supervisor_id === supUsers[0].supervisor_id)!;
    const sup2Dept = depts.find(
      (d) => d.supervisor_id !== null && d.supervisor_id !== supUsers[0].supervisor_id
    )!;
    const thirdDept = depts.find((d) => d.id !== sup1Dept.id && d.id !== sup2Dept.id)!;

    deptAId = sup1Dept.id;
    deptBId = sup2Dept.id;
    deptCId = thirdDept.id;
    sup1Id = supUsers[0].supervisor_id;

    const supLogin = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { username: supUsers[0].username, password: teamPass },
    });
    assert.equal(supLogin.status, 200);
    supervisorToken = supLogin.data.token;

    // Create 3 test employees: empA1 in deptA, empB1 in deptB, empC1 in deptC
    const cEmpA1 = await apiJson<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'P3-EMP-01',
        fullName: 'سالم المنقول',
        departmentId: deptAId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(cEmpA1.status, 201);
    empA1Id = cEmpA1.data.employee.id;

    const cEmpB1 = await apiJson<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'P3-EMP-02',
        fullName: 'خالد الثابت',
        departmentId: deptBId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(cEmpB1.status, 201);
    empB1Id = cEmpB1.data.employee.id;

    const cEmpC1 = await apiJson<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'P3-EMP-03',
        fullName: 'ماجد الغائب',
        departmentId: deptCId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(cEmpC1.status, 201);
    empC1Id = cEmpC1.data.employee.id;

    // ------------------------------------------------------------------
    // Seed Legacy Approved Report (low score 2.0 / 20%) to verify isolation
    // ------------------------------------------------------------------
    const adminUser = dbRef
      .prepare(`SELECT id, full_name FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as { id: number; full_name: string };

    const repInfo = dbRef
      .prepare(
        `INSERT INTO reports (
           report_number, evaluation_date, evaluation_time, shift,
           department_id, department_name_snapshot, supervisor_id, supervisor_name_snapshot,
           created_by_user_id, created_by_name, updated_by_user_id, updated_by_name,
           criteria_average, discipline_score, overall_score, overall_percentage,
           rating_label, rating_color, notes, status, approved_by_user_id, approved_by_name,
           approved_at, approval_method, submitted_at
         ) VALUES (
           'RPT-LEGACY-0001', ?, '09:00', 'morning',
           ?, ?, ?, 'مشرف أرشيفي',
           ?, ?, ?, ?,
           2.0, 2.0, 2.0, 20.0,
           'يحتاج إلى تحسين', 'red', 'تقرير قسم قديم يجب ألا يدخل في المتوسط الجديد',
           'approved', ?, ?, datetime('now'), 'manual', datetime('now')
         )`
      )
      .run(
        today,
        deptAId,
        sup1Dept.name,
        sup1Id,
        adminUser.id,
        adminUser.full_name,
        adminUser.id,
        adminUser.full_name,
        adminUser.id,
        adminUser.full_name
      );
    legacyReportId = Number(repInfo.lastInsertRowid);

    dbRef
      .prepare(
        `INSERT INTO approval_logs (
           report_id, report_number, department_id, department_name, supervisor_name,
           submitted_at, approved_at, approval_method, decision_status, review_reason,
           actor_user_id, actor_name
         ) VALUES (?, 'RPT-LEGACY-0001', ?, ?, 'مشرف أرشيفي', datetime('now'), datetime('now'), 'manual', 'approved', NULL, ?, ?)`
      )
      .run(legacyReportId, deptAId, sup1Dept.name, adminUser.id, adminUser.full_name);

    // ------------------------------------------------------------------
    // Timeline of real employee evaluations & attendance
    // ------------------------------------------------------------------
    // 1. Previous week: empB1 present in deptB with 4/6 (66.67%)
    const prevEvalRes = await apiJson('/api/employee-evaluations', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeId: empB1Id,
        workDate: prevWeekDay,
        attendanceStatus: 'present',
        scores: buildCriteriaScores(4),
      },
    });
    assert.equal(prevEvalRes.status, 201);

    // 2. Two days ago: empA1 present in deptA with 6/6 (100%)
    const evalA1Day1 = await apiJson<{ evaluation: { id: number; evaluationNumber: string } }>(
      '/api/employee-evaluations',
      {
        method: 'POST',
        token: adminToken,
        body: {
          employeeId: empA1Id,
          workDate: twoDaysAgo,
          attendanceStatus: 'present',
          scores: buildCriteriaScores(6),
          generalNotes: 'أداء متميز قبل النقل',
        },
      }
    );
    assert.equal(evalA1Day1.status, 201);
    empA1Day1EvalId = evalA1Day1.data.evaluation.id;
    empA1Day1EvalNum = evalA1Day1.data.evaluation.evaluationNumber;

    // 3. Yesterday: empA1 excused_absence in deptA (NO eval score!), empB1 absent in deptB, empC1 on_leave in deptC
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: adminToken,
          body: {
            employeeId: empA1Id,
            workDate: yesterday,
            attendanceStatus: 'excused_absence',
            absenceReason: 'مراجعة طبية',
          },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: adminToken,
          body: {
            employeeId: empB1Id,
            workDate: yesterday,
            attendanceStatus: 'unexcused_absence',
          },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: adminToken,
          body: {
            employeeId: empC1Id,
            workDate: yesterday,
            attendanceStatus: 'on_leave',
            absenceReason: 'إجازة سنوية',
          },
        })
      ).status,
      201
    );

    // 4. Transfer empA1 from deptA -> deptB BEFORE today's evaluation
    const transferRes = await apiJson(`/api/employees/${empA1Id}/transfer`, {
      method: 'POST',
      token: adminToken,
      body: {
        toDepartmentId: deptBId,
        transferDate: today,
        reason: 'دعم خط الإنتاج في القسم ب',
        markStatusAsTransferred: false,
      },
    });
    assert.equal(transferRes.status, 200);

    // 5. Today: empA1 (now in deptB) evaluated 3/6 (50%), empB1 in deptB evaluated 6/6 (100%), empC1 absent in deptC
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: adminToken,
          body: {
            employeeId: empA1Id,
            workDate: today,
            attendanceStatus: 'present',
            scores: buildCriteriaScores(3),
            generalNotes: 'يحتاج إلى متابعة بعد النقل',
            improvementSuggestion: 'توجيه عملي يومي',
          },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: adminToken,
          body: {
            employeeId: empB1Id,
            workDate: today,
            attendanceStatus: 'present',
            scores: buildCriteriaScores(6),
          },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: adminToken,
          body: {
            employeeId: empC1Id,
            workDate: today,
            attendanceStatus: 'absent',
          },
        })
      ).status,
      201
    );
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (prevDbPath === undefined) delete process.env.ALMATHAQ_DB_PATH;
    else process.env.ALMATHAQ_DB_PATH = prevDbPath;
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. computes dashboard KPIs, supervisor metrics, trendSeries, and employee-reports from employee_evaluations with RBAC', async () => {
    // Facility evaluations total = 4: prevWeekDay (66.67%), twoDaysAgo (100%), today empA1 (50%), today empB1 (100%)
    const expectedFacilityAvgPct = round2((66.67 + 100 + 50 + 100) / 4); // 79.17
    const expectedFacilityScore = round2(expectedFacilityAvgPct / 10); // 7.92

    const dash = await apiJson<any>('/api/dashboard', { token: adminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.kpis.submittedReportsCount, 4);
    assert.equal(dash.data.kpis.approvedReportsCount, 4);
    assert.equal(dash.data.kpis.dailyReportsCount, 2); // today: empA1 + empB1
    assert.equal(dash.data.kpis.weeklyReportsCount, 3); // twoDaysAgo + today x2
    assert.equal(dash.data.kpis.monthlyReportsCount, 4);
    assert.equal(dash.data.kpis.facilityAveragePercentage, expectedFacilityAvgPct);
    assert.equal(dash.data.kpis.facilityAverageScore, expectedFacilityScore);
    assert.equal(dash.data.kpis.evaluatedDepartmentsCount, 2);
    // Transfer deduplication: only empA1 and empB1 were evaluated at facility level
    assert.equal(dash.data.kpis.evaluatedEmployeesCount, 2);

    // Attendance across facility: 4 present, 5 non-present (excused_absence + unexcused_absence + on_leave + absent) = 8 total
    assert.equal(dash.data.kpis.attendance.presentDaysCount, 4);
    assert.equal(dash.data.kpis.attendance.absentDaysCount, 3); // excused + unexcused + absent
    assert.equal(dash.data.kpis.attendance.leaveDaysCount, 1); // on_leave
    assert.equal(dash.data.kpis.attendance.totalRecordedAttendanceDays, 8);
    assert.equal(dash.data.kpis.attendance.attendanceRegularityPercentage, 50);

    // trendSeries should cover the 3 evaluated dates
    assert.equal(dash.data.trendSeries.length, 3);
    const todayPoint = dash.data.trendSeries.find((t: any) => t.date === today);
    assert.ok(todayPoint);
    assert.equal(todayPoint.averagePercentage, 75);
    assert.equal(todayPoint.reportsCount, 2);

    // Supervisor RBAC on /api/analytics/summary & /api/employee-reports
    const forbiddenAnalytics = await apiJson(`/api/analytics/summary?date=${today}&departmentId=${deptBId}`, {
      token: supervisorToken,
    });
    assert.equal(forbiddenAnalytics.status, 403);

    const forbiddenEmpReports = await apiJson(`/api/employee-reports?date=${today}&departmentId=${deptBId}`, {
      token: supervisorToken,
    });
    assert.equal(forbiddenEmpReports.status, 403);

    const supAnalytics = await apiJson<any>(`/api/analytics/summary?date=${today}`, {
      token: supervisorToken,
    });
    assert.equal(supAnalytics.status, 200);
    assert.equal(supAnalytics.data.supervisors.length, 1);
    assert.equal(supAnalytics.data.supervisors[0].supervisorId, sup1Id);
    const assignedDepts = supAnalytics.data.supervisors[0].assignedDepartmentsCount;
    assert.ok(assignedDepts >= 1);
    assert.equal(supAnalytics.data.monthly.departments.length, assignedDepts);
    const supDeptA = supAnalytics.data.monthly.departments.find((d: any) => d.departmentId === deptAId);
    assert.ok(supDeptA);
    assert.equal(supDeptA.averagePercentage, 100);
    const otherSupDepts = supAnalytics.data.monthly.departments.filter((d: any) => d.departmentId !== deptAId);
    for (const d of otherSupDepts) {
      assert.equal(d.averagePercentage, null);
    }
  });

  it('2. attributes historical evaluations to the department recorded at evaluation time after employee transfer', async () => {
    // Analytics summary for today (weekly & monthly windows include both pre-transfer deptA and post-transfer deptB)
    const analytics = await apiJson<any>(`/api/analytics/summary?date=${today}`, {
      token: adminToken,
    });
    assert.equal(analytics.status, 200);

    const monthlyDeptA = analytics.data.monthly.departments.find((d: any) => d.departmentId === deptAId);
    const monthlyDeptB = analytics.data.monthly.departments.find((d: any) => d.departmentId === deptBId);
    assert.ok(monthlyDeptA && monthlyDeptB);

    // Dept A must retain empA1's pre-transfer evaluation (100%)
    assert.equal(monthlyDeptA.evaluationsCount, 1);
    assert.equal(monthlyDeptA.evaluatedEmployeesCount, 1);
    assert.equal(monthlyDeptA.averagePercentage, 100);

    // Dept B gets prevWeekDay empB1 (66.67%), today empA1 (50%), today empB1 (100%) => mean = 72.22%
    assert.equal(monthlyDeptB.evaluationsCount, 3);
    assert.equal(monthlyDeptB.evaluatedEmployeesCount, 2);
    assert.equal(monthlyDeptB.averagePercentage, round2((66.67 + 50 + 100) / 3));

    // Weekly Dept B only counts current week (today empA1 50% + today empB1 100% = 75%), prevWeek = 66.67%
    const weeklyDeptB = analytics.data.weekly.departments.find((d: any) => d.departmentId === deptBId);
    assert.ok(weeklyDeptB);
    assert.equal(weeklyDeptB.currentAveragePercentage, 75);
    assert.equal(weeklyDeptB.previousAveragePercentage, 66.67);
    assert.equal(weeklyDeptB.trendStatus, 'improved');

    // Filtered employee-reports for Dept A on today must STILL include transferred empA1's historical evaluation in Dept A ONLY!
    const empReportsDeptA = await apiJson<any>(
      `/api/employee-reports?date=${today}&departmentId=${deptAId}`,
      { token: adminToken }
    );
    assert.equal(empReportsDeptA.status, 200);
    const transferredMonthlyRow = empReportsDeptA.data.monthlyRows.find(
      (r: any) => r.employee.id === empA1Id
    );
    assert.ok(transferredMonthlyRow, 'Transferred employee must remain visible in historical Dept A report');
    assert.equal(transferredMonthlyRow.evaluatedDaysCount, 1);
    assert.equal(transferredMonthlyRow.averagePercentage, 100);
    assert.equal(transferredMonthlyRow.absentDaysCount, 1); // excused_absence yesterday was recorded in deptA
  });

  it('3. excludes absent/leave statuses from performance scores and returns null (never 0) when zero evaluations exist', async () => {
    // Dept C has only attendance records (on_leave + absent) and ZERO evaluations -> must be null everywhere
    const dash = await apiJson<any>('/api/dashboard', { token: adminToken });
    const deptCDashRow = dash.data.departmentRows.find((d: any) => d.departmentId === deptCId);
    assert.ok(deptCDashRow);
    assert.equal(deptCDashRow.evaluationsCount, 0);
    assert.equal(deptCDashRow.averagePercentage, null);
    assert.equal(deptCDashRow.averageScore, null);
    assert.equal(deptCDashRow.ratingLabel, null);
    assert.equal(deptCDashRow.attendance.absentDaysCount, 1);
    assert.equal(deptCDashRow.attendance.leaveDaysCount, 1);
    assert.equal(deptCDashRow.attendance.attendanceRegularityPercentage, 0);

    const analyticsDeptC = await apiJson<any>(
      `/api/analytics/summary?date=${today}&departmentId=${deptCId}`,
      { token: adminToken }
    );
    assert.equal(analyticsDeptC.status, 200);
    assert.equal(analyticsDeptC.data.daily.averagePercentage, null);
    assert.equal(analyticsDeptC.data.daily.averageScore, null);
    assert.equal(analyticsDeptC.data.daily.reports.length, 0);
    assert.equal(analyticsDeptC.data.monthly.departments[0].averagePercentage, null);
    assert.equal(analyticsDeptC.data.monthly.departments[0].attendance.totalRecordedAttendanceDays, 2);

    const empReportsDeptC = await apiJson<any>(
      `/api/employee-reports?date=${today}&departmentId=${deptCId}`,
      { token: adminToken }
    );
    assert.equal(empReportsDeptC.status, 200);
    assert.equal(empReportsDeptC.data.summary.dailyAveragePercentage, null);
    assert.equal(empReportsDeptC.data.monthlyRows[0].evaluatedDaysCount, 0);
    assert.equal(empReportsDeptC.data.monthlyRows[0].averagePercentage, null);
    assert.equal(empReportsDeptC.data.monthlyRows[0].ratingLabel, null);
    assert.equal(empReportsDeptC.data.monthlyRows[0].absentDaysCount, 1);
    assert.equal(empReportsDeptC.data.monthlyRows[0].leaveDaysCount, 1);
    assert.equal(empReportsDeptC.data.monthlyRows[0].attendanceRegularityPct, 0);

    // Check employee-incentives endpoint for current month uses aggregateSingleEmployeePerformance cleanly
    const monthKey = today.slice(0, 7);
    const incentives = await apiJson<any>(`/api/employee-incentives?month=${monthKey}`, {
      token: adminToken,
    });
    assert.equal(incentives.status, 200);
    const incEmpC = incentives.data.records.find((r: any) => r.employeeId === empC1Id);
    assert.ok(incEmpC);
    assert.equal(incEmpC.evaluatedDaysCount, 0);
    assert.equal(incEmpC.monthlyAveragePercentage, null);
    assert.equal(incEmpC.monthlyAveragePoints, null);
    assert.equal(incEmpC.ratingLabel, null);
    assert.equal(incEmpC.absentDaysCount, 1);
    assert.equal(incEmpC.leaveDaysCount, 1);
  });

  it('4. preserves legacy reports and approval logs as read-only archive without mixing them into new KPIs', async () => {
    // Legacy report has overall_percentage = 20%, which was NOT averaged into deptA (100%) or facility (79.17%)
    const dash = await apiJson<any>('/api/dashboard', { token: adminToken });
    const deptARow = dash.data.departmentRows.find((d: any) => d.departmentId === deptAId);
    assert.equal(deptARow.averagePercentage, 100);
    assert.equal(dash.data.kpis.facilityAveragePercentage, 79.17);

    // Legacy archive routes continue serving historical reports & approval logs untouched
    const legacyList = await apiJson<any>('/api/reports?limit=50', { token: adminToken });
    assert.equal(legacyList.status, 200);
    const foundLegacy = legacyList.data.reports.find((r: any) => r.id === legacyReportId);
    assert.ok(foundLegacy);
    assert.equal(foundLegacy.reportNumber, 'RPT-LEGACY-0001');
    assert.equal(foundLegacy.overallPercentage, 20);

    const legacyDetail = await apiJson<any>(`/api/reports/${legacyReportId}`, { token: adminToken });
    assert.equal(legacyDetail.status, 200);
    assert.equal(legacyDetail.data.report.reportNumber, 'RPT-LEGACY-0001');

    const logsRes = await apiJson<any>('/api/approval-logs', { token: adminToken });
    assert.equal(logsRes.status, 200);
    assert.ok(logsRes.data.logs.some((l: any) => l.reportId === legacyReportId));
  });

  it('5. creates and queries corrective_actions linked with employee_evaluation_id alongside legacy report_id', async () => {
    // Reject nonexistent employeeEvaluationId
    const badCreate = await apiJson('/api/corrective-actions', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeEvaluationId: 999999,
        departmentId: deptAId,
        problemDescription: 'مشكلة غير مرتبطة بتقييم صالح',
        requiredAction: 'مراجعة',
        responsiblePerson: 'مشرف القسم',
        targetDate: today,
      },
    });
    assert.equal(badCreate.status, 404);

    // Create corrective action linked to employee_evaluation_id (past due date -> appears in dashboard overdueActions)
    const empActionCreate = await apiJson<{
      id: number;
      actionCode: string;
      reportId: number | null;
      employeeEvaluationId: number | null;
    }>('/api/corrective-actions', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeEvaluationId: empA1Day1EvalId,
        departmentId: deptAId,
        problemDescription: 'مخالفة معيار سلامة شخصية للموظف',
        rootCause: 'نسيان القفازات',
        requiredAction: 'إعادة التنبيه والتدريب',
        responsiblePerson: 'مشرف القسم أ',
        recordedDate: twoDaysAgo,
        targetDate: yesterday,
      },
    });
    assert.equal(empActionCreate.status, 201);
    assert.equal(empActionCreate.data.reportId, null);
    assert.equal(empActionCreate.data.employeeEvaluationId, empA1Day1EvalId);

    // Create corrective action linked to legacy report_id as well
    const legacyActionCreate = await apiJson<{
      id: number;
      reportId: number | null;
      employeeEvaluationId: number | null;
    }>('/api/corrective-actions', {
      method: 'POST',
      token: adminToken,
      body: {
        reportId: legacyReportId,
        departmentId: deptAId,
        problemDescription: 'إجراء أرشيفي قديم',
        requiredAction: 'توثيق',
        responsiblePerson: 'مسؤول الإنتاج',
        recordedDate: twoDaysAgo,
        targetDate: today,
      },
    });
    assert.equal(legacyActionCreate.status, 201);
    assert.equal(legacyActionCreate.data.reportId, legacyReportId);
    assert.equal(legacyActionCreate.data.employeeEvaluationId, null);

    // Query filtering by employeeEvaluationId
    const filteredActions = await apiJson<{ actions: Array<any> }>(
      `/api/corrective-actions?employeeEvaluationId=${empA1Day1EvalId}`,
      { token: adminToken }
    );
    assert.equal(filteredActions.status, 200);
    assert.equal(filteredActions.data.actions.length, 1);
    assert.equal(filteredActions.data.actions[0].employeeEvaluationId, empA1Day1EvalId);
    assert.equal(filteredActions.data.actions[0].employeeEvaluationNumber, empA1Day1EvalNum);
    assert.equal(filteredActions.data.actions[0].reportId, null);
    assert.equal(filteredActions.data.actions[0].isOverdue, true);

    // Dashboard overdueActions must expose employeeEvaluationId & employeeEvaluationNumber
    const dash = await apiJson<any>('/api/dashboard', { token: adminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.kpis.openActionsCount, 2);
    assert.equal(dash.data.kpis.overdueActionsCount, 1);
    assert.equal(dash.data.overdueActions[0].employeeEvaluationId, empA1Day1EvalId);
    assert.equal(dash.data.overdueActions[0].employeeEvaluationNumber, empA1Day1EvalNum);
  });
});
