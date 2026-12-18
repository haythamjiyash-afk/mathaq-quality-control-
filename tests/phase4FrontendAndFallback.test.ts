import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { EMPLOYEE_EVALUATION_CRITERIA, addDaysToIsoDate, round2 } from '../shared/calculations.ts';
import {
  apiRequest,
  clearLocalApiCache,
  setAuthToken,
} from '../src/lib/api.ts';

function toLocalIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeCriteriaScores(passedCount: number) {
  return EMPLOYEE_EVALUATION_CRITERIA.map((c, idx) => {
    const passed = idx < passedCount;
    return {
      criterionId: c.id,
      passed,
      reason: passed ? '' : `ملاحظة غير مطابقة #${c.id}`,
    };
  });
}

// Simulate static fallback mode in Node (404 non-JSON response)
const stub404Fetch = (async () =>
  new Response('Not Found', {
    status: 404,
    headers: { 'content-type': 'text/plain' },
  })) as unknown as typeof fetch;

async function callFallback<T = any>(
  urlPath: string,
  options: RequestInit = {}
): Promise<T> {
  return apiRequest<T>(urlPath, options, {
    strictBackend: false,
    fetchImpl: stub404Fetch,
  });
}

describe('Phase 4: Frontend API Fallback Consistency & UI Regression Checks', () => {
  const prevLocalStorage = (globalThis as any).localStorage;
  const memMap = new Map<string, string>();
  const today = toLocalIso(new Date());
  const yesterday = addDaysToIsoDate(today, -1);

  before(() => {
    (globalThis as any).localStorage = {
      getItem: (k: string) => memMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memMap.set(k, String(v));
      },
      removeItem: (k: string) => {
        memMap.delete(k);
      },
      clear: () => {
        memMap.clear();
      },
    };
  });

  after(() => {
    setAuthToken(null);
    memMap.clear();
    if (prevLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prevLocalStorage;
    }
  });

  beforeEach(() => {
    memMap.clear();
    clearLocalApiCache();
    setAuthToken('static-session-admin');
  });

  it('1. isolates legacy /api/reports from /api/dashboard and /api/analytics/summary, preserves 0 vs null, and tracks permission attendance', async () => {
    // Seed a legacy department report with 20% score that must stay archive-only
    await callFallback('/api/reports', {
      method: 'POST',
      body: JSON.stringify({
        reportNumber: 'RPT-LEGACY-ARCH-01',
        evaluationDate: today,
        departmentId: 1,
        departmentName: 'المضغوط والشواية',
        supervisorId: 101,
        supervisorName: 'هيثم جياش',
        disciplineScore: 2,
        scores: [{ criterionId: 101, score: 2, notes: 'تقرير أرشيفي قديم' }],
        status: 'approved',
      }),
    });

    // Create 2 employees: Emp A in Dept 1 (assigned to haytham.jayash), Emp B in Dept 5 (assigned to akram.aljaradi)
    const empARes = await callFallback<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      body: JSON.stringify({
        employeeCode: 'P4-001',
        fullName: 'عبدالله الموظف الأول',
        departmentId: 1,
        startDate: '2026-01-01',
      }),
    });
    const empBRes = await callFallback<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      body: JSON.stringify({
        employeeCode: 'P4-002',
        fullName: 'سعيد الموظف الثاني',
        departmentId: 5,
        startDate: '2026-01-01',
      }),
    });
    const empCRes = await callFallback<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      body: JSON.stringify({
        employeeCode: 'P4-003',
        fullName: 'فهد المستأذن',
        departmentId: 1,
        startDate: '2026-01-01',
      }),
    });

    const empAId = empARes.employee.id;
    const empBId = empBRes.employee.id;
    const empCId = empCRes.employee.id;

    // Emp A gets a 0/6 score (0%) today — must be represented as numeric 0, NOT null!
    const evalZero = await callFallback<{ evaluation: any }>('/api/employee-evaluations', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: empAId,
        workDate: today,
        attendanceStatus: 'present',
        scores: makeCriteriaScores(0),
      }),
    });
    assert.equal(evalZero.evaluation.percentage, 0);
    assert.equal(evalZero.evaluation.totalPoints, 0);
    assert.equal(evalZero.evaluation.isApproved, false);
    assert.equal(evalZero.evaluation.approvalWorkflow, 'none');

    // Emp B gets a 6/6 score (100%) today in Dept 5
    await callFallback('/api/employee-evaluations', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: empBId,
        workDate: today,
        attendanceStatus: 'present',
        scores: makeCriteriaScores(6),
      }),
    });

    // Emp C gets permission ('استئذان') today in Dept 1 — must NOT dilute Dept 1's 0% score!
    const permRes = await callFallback<{ mode: string; attendance: any; evaluation: any }>(
      '/api/employee-evaluations',
      {
        method: 'POST',
        body: JSON.stringify({
          employeeId: empCId,
          workDate: today,
          attendanceStatus: 'permission',
          absenceReason: 'ظرف عائلي طارئ',
        }),
      }
    );
    assert.equal(permRes.mode, 'attendance_only');
    assert.equal(permRes.evaluation, null);

    // Facility dashboard: 2 evaluations (0% and 100%) => average 50%, evaluatedDepartmentsCount=2, evaluatedEmployeesCount=2
    const dash = await callFallback<any>('/api/dashboard');
    assert.equal(dash.kpis.facilityAveragePercentage, 50);
    assert.equal(dash.kpis.facilityAverageScore, 5);
    assert.equal(dash.kpis.evaluatedEmployeesCount, 2);
    assert.equal(dash.kpis.evaluatedDepartmentsCount, 2);
    assert.equal(dash.kpis.attendance.presentDaysCount, 2);
    assert.equal(dash.kpis.attendance.permissionDaysCount, 1);
    assert.equal(dash.kpis.attendance.absentDaysCount, 0);
    assert.equal(dash.kpis.attendance.leaveDaysCount, 0);
    assert.equal(dash.kpis.attendance.totalRecordedAttendanceDays, 3);
    assert.equal(dash.kpis.attendance.attendanceRegularityPercentage, round2((2 / 3) * 100));

    // Dept 1 must show strict numeric 0 (not null, not mixed with 20% legacy report)
    const dept1Dash = dash.departmentRows.find((d: any) => d.departmentId === 1);
    assert.equal(dept1Dash.evaluationsCount, 1);
    assert.equal(dept1Dash.evaluatedEmployeesCount, 1);
    assert.equal(dept1Dash.averagePercentage, 0);
    assert.equal(dept1Dash.averageScore, 0);
    assert.equal(dept1Dash.attendance.permissionDaysCount, 1);

    // Dept 2 has no evaluations -> strict null
    const dept2Dash = dash.departmentRows.find((d: any) => d.departmentId === 2);
    assert.equal(dept2Dash.evaluationsCount, 0);
    assert.equal(dept2Dash.averagePercentage, null);
    assert.equal(dept2Dash.averageScore, null);

    // Daily board & employee reports include permissionCount
    const board = await callFallback<any>(`/api/employee-evaluations/daily-board?date=${today}&departmentId=1`);
    assert.equal(board.summary.permissionCount, 1);
    assert.equal(board.summary.presentCount, 1);
    assert.equal(board.summary.evaluatedCount, 1);

    const empReports = await callFallback<any>(`/api/employee-reports?date=${today}&departmentId=1`);
    assert.equal(empReports.summary.dailyPermissionCount, 1);
    assert.equal(empReports.summary.dailyAveragePercentage, 0);

    // Analytics summary scoped to supervisor haytham.jayash (Depts 1..4 ONLY, excludes Dept 5)
    setAuthToken('static-session-haytham.jayash');
    const supDash = await callFallback<any>('/api/dashboard');
    assert.equal(supDash.kpis.facilityAveragePercentage, 0);
    assert.equal(supDash.kpis.evaluatedDepartmentsCount, 1);
    assert.equal(supDash.departmentRows.some((d: any) => d.departmentId === 5), false);

    const supAnalytics = await callFallback<any>(`/api/analytics/summary?date=${today}`);
    assert.equal(supAnalytics.daily.averagePercentage, 0);
    assert.equal(supAnalytics.supervisors.length, 1);
    assert.equal(supAnalytics.monthly.departments.some((d: any) => d.departmentId === 5), false);
  });

  it('2. enforces explicit boolean criteria validation, attendance correction via PUT /api/employee-attendance/:id, and corrective action linking', async () => {
    const empRes = await callFallback<{ employee: { id: number } }>('/api/employees', {
      method: 'POST',
      body: JSON.stringify({
        employeeCode: 'P4-010',
        fullName: 'محمد المراجع',
        departmentId: 1,
        startDate: '2026-01-01',
      }),
    });
    const empId = empRes.employee.id;

    // Missing explicit boolean on criteria must fail with 400
    await assert.rejects(
      () =>
        callFallback('/api/employee-evaluations', {
          method: 'POST',
          body: JSON.stringify({
            employeeId: empId,
            workDate: today,
            attendanceStatus: 'present',
            scores: [{ criterionId: 1, passed: true, reason: '' }],
          }),
        }),
      (err: any) => err?.status === 400
    );

    // Record yesterday's evaluation as present (5/6)
    const evalYesterday = await callFallback<{ attendance: any; evaluation: any }>(
      '/api/employee-evaluations',
      {
        method: 'POST',
        body: JSON.stringify({
          employeeId: empId,
          workDate: yesterday,
          attendanceStatus: 'present',
          scores: makeCriteriaScores(5),
        }),
      }
    );
    const yesterdayAttId = evalYesterday.attendance.id;
    const yesterdayEvalId = evalYesterday.evaluation.id;

    // Create corrective action linked to employeeEvaluationId
    const caRes = await callFallback<any>('/api/corrective-actions', {
      method: 'POST',
      body: JSON.stringify({
        employeeEvaluationId: yesterdayEvalId,
        departmentId: 1,
        problemDescription: 'قصور في بند واحد',
        requiredAction: 'متابعة يومية',
        responsiblePerson: 'هيثم جياش',
        recordedDate: today,
        targetDate: today,
      }),
    });
    assert.equal(caRes.employeeEvaluationId, yesterdayEvalId);
    assert.equal(caRes.employeeEvaluationNumber, evalYesterday.evaluation.evaluationNumber);

    // Supervisor MUST be forbidden from editing yesterday's attendance record
    setAuthToken('static-session-haytham.jayash');
    await assert.rejects(
      () =>
        callFallback(`/api/employee-attendance/${yesterdayAttId}`, {
          method: 'PUT',
          body: JSON.stringify({
            attendanceStatus: 'permission',
            absenceReason: 'استئذان مسجل متأخراً',
            editReason: 'تصحيح الحالة',
          }),
        }),
      (err: any) => err?.status === 403
    );

    // Admin changes yesterday's attendance present -> permission => deletes linked evaluation
    setAuthToken('static-session-admin');
    const corr1 = await callFallback<any>(`/api/employee-attendance/${yesterdayAttId}`, {
      method: 'PUT',
      body: JSON.stringify({
        attendanceStatus: 'permission',
        absenceReason: 'استئذان موثق من الإدارة',
        editReason: 'تعديل سجل الحضور بعد مراجعة البوابة',
      }),
    });
    assert.equal(corr1.mode, 'attendance_only');
    assert.equal(corr1.attendance.attendanceStatus, 'permission');

    const dashAfterDelete = await callFallback<any>('/api/dashboard');
    assert.equal(dashAfterDelete.kpis.submittedReportsCount, 0);
    assert.equal(dashAfterDelete.kpis.attendance.permissionDaysCount, 1);

    // Admin changes permission -> present WITHOUT full 6 boolean criteria => 400
    await assert.rejects(
      () =>
        callFallback(`/api/employee-attendance/${yesterdayAttId}`, {
          method: 'PUT',
          body: JSON.stringify({
            attendanceStatus: 'present',
            editReason: 'تصحيح إلى حاضر',
            scores: [],
          }),
        }),
      (err: any) => err?.status === 400
    );

    // Admin changes permission -> present WITH full 6 boolean criteria => creates evaluation cleanly
    const corr2 = await callFallback<any>(`/api/employee-attendance/${yesterdayAttId}`, {
      method: 'PUT',
      body: JSON.stringify({
        attendanceStatus: 'present',
        editReason: 'تأكيد حضور الموظف مع التقييم',
        scores: makeCriteriaScores(6),
      }),
    });
    assert.equal(corr2.mode, 'evaluated');
    assert.equal(corr2.evaluation.percentage, 100);

    const dashAfterRestore = await callFallback<any>('/api/dashboard');
    assert.equal(dashAfterRestore.kpis.submittedReportsCount, 1);
    assert.equal(dashAfterRestore.kpis.facilityAveragePercentage, 100);
    assert.equal(dashAfterRestore.kpis.attendance.presentDaysCount, 1);
    assert.equal(dashAfterRestore.kpis.attendance.permissionDaysCount, 0);
  });

  it('3. verifies frontend source files adhere to Phase 4 architectural requirements', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

    const dashboardSrc = readSrc('src/components/DashboardView.tsx');
    assert.equal(dashboardSrc.includes('evaluationSync'), false);
    assert.equal(dashboardSrc.includes('LOCAL_CLOUD_REPORTS_KEY'), false);
    assert.equal(dashboardSrc.includes("'/api/reports'"), false);
    assert.equal(dashboardSrc.includes('/api/dashboard'), true);
    assert.equal(dashboardSrc.includes('evaluatedEmployeesCount'), true);
    assert.equal(dashboardSrc.includes('evaluatedDepartmentsCount'), true);
    assert.equal(dashboardSrc.includes('permissionDaysCount'), true);
    assert.equal(dashboardSrc.includes('trendSeries'), true);

    const analyticsSrc = readSrc('src/components/ReportsAnalyticsView.tsx');
    assert.equal(analyticsSrc.includes('evaluationSync'), false);
    assert.equal(analyticsSrc.includes('LOCAL_CLOUD_REPORTS_KEY'), false);
    assert.equal(analyticsSrc.includes('PATCH'), false);
    assert.equal(analyticsSrc.includes('/api/analytics/summary'), true);
    assert.equal(analyticsSrc.includes('permissionDaysCount'), true);
    assert.equal(analyticsSrc.includes('لا توجد تقييمات فعلية'), true);

    const empEvalSrc = readSrc('src/components/EmployeeEvaluationView.tsx');
    assert.equal(empEvalSrc.includes('found ? found.passed : true'), false);
    assert.equal(empEvalSrc.includes("value: 'permission'"), true);
    assert.equal(empEvalSrc.includes('/api/employee-attendance/'), true);
    assert.equal(empEvalSrc.includes('onCreateCorrectiveAction'), true);

    const empReportsSrc = readSrc('src/components/EmployeeReportsView.tsx');
    assert.equal(empReportsSrc.includes('permission:'), true);
    assert.equal(empReportsSrc.includes('dailyPermissionCount'), true);
    assert.equal(empReportsSrc.includes('onCreateCorrectiveAction'), true);

    const correctiveSrc = readSrc('src/components/CorrectiveActionsView.tsx');
    assert.equal(correctiveSrc.includes('employeeEvaluationId'), true);
    assert.equal(correctiveSrc.includes('prefillFromEmployeeEvaluation'), true);

    const appSrc = readSrc('src/App.tsx');
    assert.equal(appSrc.includes('emp_evaluate'), true);
    assert.equal(appSrc.includes('prefillEmployeeAction'), true);
    assert.equal(appSrc.includes('/api/dashboard'), true);
  });
});
