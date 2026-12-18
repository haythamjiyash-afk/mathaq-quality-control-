import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import {
  addDaysToIsoDate,
  aggregateSingleEmployeePerformance,
  calculateEmployeeEvaluationMetrics,
  EMPLOYEE_EVALUATION_CRITERIA,
  isNonPresentAttendanceStatus,
  round2,
  summarizeEmployeeAttendance,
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
      reason: passed ? '' : `سبب خطأ المعيار ${idx + 1}`,
    };
  });
}

describe('Step 2: Backend Hardening, Permission Status, Attendance Correction & Integration', () => {
  let tempDir = '';
  let prevDbPath: string | undefined;
  let server: http.Server | null = null;
  let baseUrl = '';
  let dbRef: typeof import('../server/db.ts').db;

  let adminToken = '';
  let pmToken = '';
  let hrToken = '';
  let sup1Token = '';
  let sup2Token = '';

  let deptAId = 0; // initially sup1
  let deptBId = 0; // initially sup2
  let inactiveDeptId = 0;
  let sup1Id = 0;
  let sup2Id = 0;

  const today = todayIso();
  const yesterday = addDaysToIsoDate(today, -1);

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
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathaq-step2-hardening-'));
    const tempDbPath = path.join(tempDir, 'step2-isolated.db');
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

    const adminPass = 'Step2Admin#2026';
    const teamPass = 'Step2Team#2026';
    const bootRes = await apiJson<{ token: string }>('/api/auth/bootstrap', {
      method: 'POST',
      body: { adminPassword: adminPass, teamPassword: teamPass },
    });
    assert.equal(bootRes.status, 200);
    adminToken = bootRes.data.token;

    const pmLogin = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { username: 'production', password: teamPass },
    });
    assert.equal(pmLogin.status, 200);
    pmToken = pmLogin.data.token;

    const hrLogin = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { username: 'hr', password: teamPass },
    });
    assert.equal(hrLogin.status, 200);
    hrToken = hrLogin.data.token;

    const supUsers = dbRef
      .prepare(
        `SELECT u.username, s.id as supervisor_id
         FROM users u
         JOIN supervisors s ON s.user_id = u.id
         WHERE u.role = 'supervisor' AND u.is_active = 1
         ORDER BY s.id ASC`
      )
      .all() as Array<{ username: string; supervisor_id: number }>;
    assert.ok(supUsers.length >= 2);

    sup1Id = supUsers[0].supervisor_id;
    sup2Id = supUsers[1].supervisor_id;

    const s1Login = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { username: supUsers[0].username, password: teamPass },
    });
    assert.equal(s1Login.status, 200);
    sup1Token = s1Login.data.token;

    const s2Login = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { username: supUsers[1].username, password: teamPass },
    });
    assert.equal(s2Login.status, 200);
    sup2Token = s2Login.data.token;

    const depts = dbRef
      .prepare(
        `SELECT d.id, ds.supervisor_id
         FROM departments d
         LEFT JOIN department_supervisors ds ON ds.department_id = d.id
         WHERE d.is_active = 1
         ORDER BY d.id ASC`
      )
      .all() as Array<{ id: number; supervisor_id: number | null }>;

    deptAId = depts.find((d) => d.supervisor_id === sup1Id)!.id;
    deptBId = depts.find((d) => d.supervisor_id === sup2Id)!.id;

    // Create an inactive department for validation tests
    const createInactive = await apiJson<{ id: number }>('/api/departments', {
      method: 'POST',
      token: adminToken,
      body: { name: 'قسم أرشيفي متوقف', code: 'INACTIVE-S2', supervisorId: sup1Id },
    });
    assert.equal(createInactive.status, 201);
    inactiveDeptId = createInactive.data.id;
    const deactivate = await apiJson(`/api/departments/${inactiveDeptId}`, {
      method: 'PUT',
      token: adminToken,
      body: { isActive: false },
    });
    assert.equal(deactivate.status, 200);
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

  it('1. validates employee creation, case-insensitive employee_code uniqueness, inactive department blocking, supervisor existence, transfers, suspend/reactivate, and supervisor 403 on mutations', async () => {
    // Reject nonexistent supervisorId
    const badSupCreate = await apiJson('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'S2-BAD-SUP',
        fullName: 'موظف بمشرف غير موجود',
        departmentId: deptAId,
        supervisorId: 999999,
        startDate: '2026-01-01',
      },
    });
    assert.equal(badSupCreate.status, 400);

    // Reject adding employee into inactive department
    const inactiveCreate = await apiJson('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'S2-INACT-DEPT',
        fullName: 'موظف في قسم متوقف',
        departmentId: inactiveDeptId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(inactiveCreate.status, 400);

    // Valid employee creation
    const createEmp1 = await apiJson<{ employee: any }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'S2-EMP-01',
        fullName: 'عبدالله القحطاني',
        departmentId: deptAId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(createEmp1.status, 201);
    const emp1Id = createEmp1.data.employee.id;
    assert.equal(createEmp1.data.employee.supervisorId, sup1Id);

    // Case-insensitive + whitespace duplicate employeeCode must be rejected (409)
    const dupCaseCreate = await apiJson('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: '  s2-emp-01  ',
        fullName: 'اسم مكرر',
        departmentId: deptAId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(dupCaseCreate.status, 409);

    // Supervisor must receive 403 on all employee CRUD/transfer/status routes
    assert.equal(
      (
        await apiJson('/api/employees', {
          method: 'POST',
          token: sup1Token,
          body: {
            employeeCode: 'SUP-TRY',
            fullName: 'محاولة مشرف',
            departmentId: deptAId,
            startDate: '2026-01-01',
          },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/employees/${emp1Id}`, {
          method: 'PUT',
          token: sup1Token,
          body: { fullName: 'تعديل مرفوض' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/employees/${emp1Id}/transfer`, {
          method: 'POST',
          token: sup1Token,
          body: { toDepartmentId: deptBId },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/employees/${emp1Id}/status`, {
          method: 'PATCH',
          token: sup1Token,
          body: { status: 'suspended' },
        })
      ).status,
      403
    );

    // Transfer validation: reject nonexistent toSupervisorId and inactive target department
    assert.equal(
      (
        await apiJson(`/api/employees/${emp1Id}/transfer`, {
          method: 'POST',
          token: adminToken,
          body: { toDepartmentId: deptBId, toSupervisorId: 888888 },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await apiJson(`/api/employees/${emp1Id}/transfer`, {
          method: 'POST',
          token: adminToken,
          body: { toDepartmentId: inactiveDeptId },
        })
      ).status,
      400
    );

    // Edit via PUT /employees/:id with custom transferDate and reason -> must log custom transfer
    const customTransferRes = await apiJson<{ employee: any }>(`/api/employees/${emp1Id}`, {
      method: 'PUT',
      token: adminToken,
      body: {
        departmentId: deptBId,
        transferDate: '2026-12-05',
        reason: 'تعديل القسم لتغطية الوردية المسائية',
      },
    });
    assert.equal(customTransferRes.status, 200);
    assert.equal(customTransferRes.data.employee.departmentId, deptBId);
    assert.equal(customTransferRes.data.employee.supervisorId, sup2Id);

    const historyAfterPut = await apiJson<any>(`/api/employees/${emp1Id}/history`, {
      token: adminToken,
    });
    assert.equal(historyAfterPut.status, 200);
    assert.equal(historyAfterPut.data.transfers[0].transferDate, '2026-12-05');
    assert.equal(historyAfterPut.data.transfers[0].reason, 'تعديل القسم لتغطية الوردية المسائية');

    // Suspend & verify new evaluation blocked (400), then reactivate back to deptAId
    const suspendRes = await apiJson(`/api/employees/${emp1Id}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'suspended' },
    });
    assert.equal(suspendRes.status, 200);

    const evalSuspended = await apiJson('/api/employee-evaluations', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeId: emp1Id,
        workDate: today,
        attendanceStatus: 'present',
        scores: buildCriteriaScores(6),
      },
    });
    assert.equal(evalSuspended.status, 400);

    // Reactivate & transfer back to deptAId
    const reactivateRes = await apiJson(`/api/employees/${emp1Id}/transfer`, {
      method: 'POST',
      token: adminToken,
      body: {
        toDepartmentId: deptAId,
        transferDate: yesterday,
        reason: 'إعادة للقسم الأصلي وتفعيل',
        markStatusAsTransferred: false,
      },
    });
    assert.equal(reactivateRes.status, 200);
    assert.equal(reactivateRes.data.employee.status, 'active');
    assert.equal(reactivateRes.data.employee.departmentId, deptAId);
    assert.equal(reactivateRes.data.employee.supervisorId, sup1Id);
  });

  it('2. updates current employees when department supervisor changes, preserves historical snapshots, and grants previous supervisor read-only history access', async () => {
    // Create a fresh department assigned to sup1 with 1 employee
    const deptCreate = await apiJson<{ id: number }>('/api/departments', {
      method: 'POST',
      token: adminToken,
      body: { name: 'قسم التحضير التجريبي', code: 'PREP-S2', supervisorId: sup1Id },
    });
    assert.equal(deptCreate.status, 201);
    const dynamicDeptId = deptCreate.data.id;

    const empCreate = await apiJson<{ employee: any }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'S2-EMP-SUP',
        fullName: 'فهد الحربي',
        departmentId: dynamicDeptId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(empCreate.status, 201);
    const empId = empCreate.data.employee.id;

    // Sup1 records yesterday's evaluation for empId (snapshot supervisor_id = sup1Id)
    const evalBySup1 = await apiJson<{ evaluation: any }>('/api/employee-evaluations', {
      method: 'POST',
      token: sup1Token,
      body: {
        employeeId: empId,
        workDate: yesterday,
        attendanceStatus: 'present',
        scores: buildCriteriaScores(5),
      },
    });
    assert.equal(evalBySup1.status, 201);
    const oldEvalId = evalBySup1.data.evaluation.id;
    assert.equal(evalBySup1.data.evaluation.supervisorId, sup1Id);
    const oldSupNameSnapshot = evalBySup1.data.evaluation.supervisorName;

    // Admin validates invalid supervisorId rejected on department update
    assert.equal(
      (
        await apiJson(`/api/departments/${dynamicDeptId}`, {
          method: 'PUT',
          token: adminToken,
          body: { supervisorId: 777777 },
        })
      ).status,
      400
    );

    // Admin reassigns dynamicDeptId supervisor from sup1 -> sup2
    const reassign = await apiJson<{ ok: boolean; updatedEmployeesCount: number }>(
      `/api/departments/${dynamicDeptId}`,
      {
        method: 'PUT',
        token: adminToken,
        body: { supervisorId: sup2Id },
      }
    );
    assert.equal(reassign.status, 200);
    assert.equal(reassign.data.updatedEmployeesCount, 1);

    // Verify employee now belongs to sup2
    const sup2Emps = await apiJson<{ employees: any[] }>(`/api/employees?departmentId=${dynamicDeptId}`, {
      token: sup2Token,
    });
    assert.equal(sup2Emps.status, 200);
    assert.equal(sup2Emps.data.employees.length, 1);
    assert.equal(sup2Emps.data.employees[0].supervisorId, sup2Id);

    // Sup2 can evaluate empId today
    const evalBySup2 = await apiJson<{ evaluation: any }>('/api/employee-evaluations', {
      method: 'POST',
      token: sup2Token,
      body: {
        employeeId: empId,
        workDate: today,
        attendanceStatus: 'present',
        scores: buildCriteriaScores(6),
      },
    });
    assert.equal(evalBySup2.status, 201);
    assert.equal(evalBySup2.data.evaluation.supervisorId, sup2Id);

    // Old evaluation snapshot MUST keep original sup1Id & supervisorNameSnapshot
    const adminHist = await apiJson<any>(`/api/employees/${empId}/history`, { token: adminToken });
    const oldHistEval = adminHist.data.evaluations.find((e: any) => e.id === oldEvalId);
    assert.equal(oldHistEval.supervisorId, sup1Id);
    assert.equal(oldHistEval.supervisorName, oldSupNameSnapshot);

    // Previous supervisor (sup1) retains READ-ONLY access to /history (seeing their historical record),
    // while mutations (evaluating/editing) are strictly 403!
    const sup1Hist = await apiJson<any>(`/api/employees/${empId}/history`, { token: sup1Token });
    assert.equal(sup1Hist.status, 200);
    assert.equal(sup1Hist.data.evaluations.length, 1);
    assert.equal(sup1Hist.data.evaluations[0].id, oldEvalId);
    assert.ok(sup1Hist.data.pagination);

    const sup1EvalAttempt = await apiJson('/api/employee-evaluations', {
      method: 'POST',
      token: sup1Token,
      body: {
        employeeId: empId,
        workDate: addDaysToIsoDate(today, -2),
        attendanceStatus: 'present',
        scores: buildCriteriaScores(6),
      },
    });
    assert.equal(sup1EvalAttempt.status, 403);

    const sup1EditSup2Eval = await apiJson(`/api/employee-evaluations/${evalBySup2.data.evaluation.id}`, {
      method: 'PUT',
      token: sup1Token,
      body: {
        scores: buildCriteriaScores(5),
        editReason: 'محاولة غير مصرح بها',
      },
    });
    assert.equal(sup1EditSup2Eval.status, 403);
  });

  it('3. records permission («استئذان») independently from absence/leave and scores, and supports safe same-day attendance correction with audit logs & RBAC', async () => {
    const createEmp = await apiJson<{ employee: any }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'S2-EMP-PERM',
        fullName: 'تركي الزهراني',
        departmentId: deptAId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(createEmp.status, 201);
    const empId = createEmp.data.employee.id;

    // 1. Yesterday: recorded as absent by admin (later tested for supervisor past-day correction block)
    const yestAtt = await apiJson<{ mode: string; attendance: any; evaluation: any }>(
      '/api/employee-evaluations',
      {
        method: 'POST',
        token: adminToken,
        body: {
          employeeId: empId,
          workDate: yesterday,
          attendanceStatus: 'absent',
        },
      }
    );
    assert.equal(yestAtt.status, 201);
    assert.equal(yestAtt.data.mode, 'attendance_only');
    assert.equal(yestAtt.data.evaluation, null);
    const yestAttId = yestAtt.data.attendance.id;

    // Duplicate on same date rejected (409)
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: sup1Token,
          body: {
            employeeId: empId,
            workDate: yesterday,
            attendanceStatus: 'permission',
            absenceReason: 'استئذان متأخر',
          },
        })
      ).status,
      409
    );

    // 2. Today: supervisor records 'permission' -> requires absenceReason
    const missingPermReason = await apiJson('/api/employee-evaluations', {
      method: 'POST',
      token: sup1Token,
      body: {
        employeeId: empId,
        workDate: today,
        attendanceStatus: 'permission',
      },
    });
    assert.equal(missingPermReason.status, 400);

    const todayPerm = await apiJson<{ mode: string; attendance: any; evaluation: any }>(
      '/api/employee-evaluations',
      {
        method: 'POST',
        token: sup1Token,
        body: {
          employeeId: empId,
          workDate: today,
          attendanceStatus: 'permission',
          absenceReason: 'ظرف عائلي طارئ لمدة ساعتين',
        },
      }
    );
    assert.equal(todayPerm.status, 201);
    assert.equal(todayPerm.data.mode, 'attendance_only');
    assert.equal(todayPerm.data.attendance.attendanceStatus, 'permission');
    assert.equal(todayPerm.data.evaluation, null);
    const todayAttId = todayPerm.data.attendance.id;

    // Reports & Daily Board must count permission separately and exclude it from score averages (averagePercentage stays null)
    const boardPerm = await apiJson<any>(
      `/api/employee-evaluations/daily-board?date=${today}&departmentId=${deptAId}`,
      { token: sup1Token }
    );
    assert.equal(boardPerm.status, 200);
    assert.equal(boardPerm.data.summary.permissionCount, 1);

    const empReports = await apiJson<any>(
      `/api/employee-reports?date=${today}&departmentId=${deptAId}&employeeId=${empId}`,
      { token: sup1Token }
    );
    assert.equal(empReports.status, 200);
    assert.equal(empReports.data.summary.dailyPermissionCount, 1);
    assert.equal(empReports.data.monthlyRows[0].permissionDaysCount, 1);
    assert.equal(empReports.data.monthlyRows[0].absentDaysCount, 1);
    assert.equal(empReports.data.monthlyRows[0].leaveDaysCount, 0);
    assert.equal(empReports.data.monthlyRows[0].evaluatedDaysCount, 0);
    assert.equal(empReports.data.monthlyRows[0].averagePercentage, null);

    // 3. Attendance correction RBAC:
    // Supervisor blocked on yesterday (403) & out-of-scope sup2 blocked on today (403)
    assert.equal(
      (
        await apiJson(`/api/employee-attendance/${yestAttId}`, {
          method: 'PUT',
          token: sup1Token,
          body: {
            attendanceStatus: 'permission',
            absenceReason: 'تصحيح متأخر',
            editReason: 'تصحيح يوم سابق',
          },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/employee-attendance/${todayAttId}`, {
          method: 'PUT',
          token: sup2Token,
          body: {
            attendanceStatus: 'absent',
            editReason: 'محاولة مشرف غير مختص',
          },
        })
      ).status,
      403
    );

    // Missing editReason rejected (400)
    assert.equal(
      (
        await apiJson(`/api/employee-attendance/${todayAttId}`, {
          method: 'PUT',
          token: sup1Token,
          body: { attendanceStatus: 'excused_absence', absenceReason: 'تحديث' },
        })
      ).status,
      400
    );

    // Non-present -> present requires complete 6 scores
    assert.equal(
      (
        await apiJson(`/api/employee-attendance/${todayAttId}`, {
          method: 'PUT',
          token: sup1Token,
          body: {
            attendanceStatus: 'present',
            editReason: 'الموظف باشر العمل اليوم',
            scores: buildCriteriaScores(6).slice(0, 4), // incomplete -> 400
          },
        })
      ).status,
      400
    );

    // Supervisor corrects today's 'permission' -> 'present' with all 6 scores atomically
    const toPresentRes = await apiJson<{ mode: string; attendance: any; evaluation: any }>(
      `/api/employee-attendance/${todayAttId}`,
      {
        method: 'PUT',
        token: sup1Token,
        body: {
          attendanceStatus: 'present',
          editReason: 'حضر الموظف وأكمل الوردية',
          scores: buildCriteriaScores(5),
          generalNotes: 'التزام ممتاز بعد الحضور',
        },
      }
    );
    assert.equal(toPresentRes.status, 200);
    assert.equal(toPresentRes.data.mode, 'evaluated');
    assert.equal(toPresentRes.data.attendance.attendanceStatus, 'present');
    assert.equal(toPresentRes.data.evaluation.totalPoints, 5);
    assert.equal(toPresentRes.data.evaluation.percentage, round2((5 / 6) * 100));
    assert.equal(toPresentRes.data.evaluation.evaluationStatus, 'evaluated');
    assert.equal(toPresentRes.data.evaluation.isApproved, false);
    assert.equal(toPresentRes.data.evaluation.approvalWorkflow, 'none');

    // Admin can correct yesterday's 'absent' -> 'permission'
    const adminPastCorrect = await apiJson<{ mode: string; attendance: any }>(
      `/api/employee-attendance/${yestAttId}`,
      {
        method: 'PUT',
        token: adminToken,
        body: {
          attendanceStatus: 'permission',
          absenceReason: 'تم اعتماد ورقة الاستئذان من الموارد البشرية',
          editReason: 'اعتماد الاستئذان لليوم السابق',
        },
      }
    );
    assert.equal(adminPastCorrect.status, 200);
    assert.equal(adminPastCorrect.data.attendance.attendanceStatus, 'permission');

    // Production Manager can correct today's 'present' -> 'permission' (must remove linked evaluation so no orphaned score remains)
    const backToPermRes = await apiJson<{ mode: string; attendance: any; evaluation: any }>(
      `/api/employee-attendance/${todayAttId}`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          attendanceStatus: 'permission',
          absenceReason: 'تبين مغادرة الموظف بإذن رسمي قبل بدء العمل الفعلي',
          editReason: 'تصحيح خطأ إدخال الحضور',
        },
      }
    );
    assert.equal(backToPermRes.status, 200);
    assert.equal(backToPermRes.data.mode, 'attendance_only');
    assert.equal(backToPermRes.data.evaluation, null);

    // Confirm no orphaned employee_evaluations row exists for today, and audit_logs recorded UPDATE_EMPLOYEE_ATTENDANCE
    const evalCountAfterRevert = dbRef
      .prepare(`SELECT COUNT(*) as cnt FROM employee_evaluations WHERE employee_id = ? AND work_date = ?`)
      .get(empId, today) as { cnt: number };
    assert.equal(evalCountAfterRevert.cnt, 0);

    const auditEntries = dbRef
      .prepare(
        `SELECT action, details FROM audit_logs WHERE entity_type = 'employee_attendance' AND entity_id = ?`
      )
      .all(String(todayAttId)) as Array<{ action: string; details: string }>;
    assert.ok(auditEntries.some((a) => a.action === 'UPDATE_EMPLOYEE_ATTENDANCE'));
  });

  it('4. enforces strict 6-criteria validation (no default passed=true), revision trail, same-day supervisor edit limit, and 3-stage incentive workflow RBAC', async () => {
    const createEmp = await apiJson<{ employee: any }>('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeCode: 'S2-EMP-REV',
        fullName: 'سعيد الشهري',
        departmentId: deptAId,
        startDate: '2026-01-01',
      },
    });
    assert.equal(createEmp.status, 201);
    const empId = createEmp.data.employee.id;

    // Duplicate criterionId (missing criterion 6) must return 400 (never auto-fill passed=true)
    const dupCriterionPayload = [
      { criterionId: 1, passed: true },
      { criterionId: 1, passed: true },
      { criterionId: 2, passed: true },
      { criterionId: 3, passed: true },
      { criterionId: 4, passed: true },
      { criterionId: 5, passed: true },
    ];
    assert.equal(
      (
        await apiJson('/api/employee-evaluations', {
          method: 'POST',
          token: sup1Token,
          body: {
            employeeId: empId,
            workDate: today,
            attendanceStatus: 'present',
            scores: dupCriterionPayload,
          },
        })
      ).status,
      400
    );

    // Valid creation by supervisor for today & yesterday (admin creates yesterday)
    const todayEvalCreate = await apiJson<{ evaluation: any }>('/api/employee-evaluations', {
      method: 'POST',
      token: sup1Token,
      body: {
        employeeId: empId,
        workDate: today,
        attendanceStatus: 'present',
        scores: buildCriteriaScores(4),
      },
    });
    assert.equal(todayEvalCreate.status, 201);
    const todayEvalId = todayEvalCreate.data.evaluation.id;
    assert.equal(todayEvalCreate.data.evaluation.isApproved, false);
    assert.equal(todayEvalCreate.data.evaluation.approvalWorkflow, 'none');

    const yestEvalCreate = await apiJson<{ evaluation: any }>('/api/employee-evaluations', {
      method: 'POST',
      token: adminToken,
      body: {
        employeeId: empId,
        workDate: yesterday,
        attendanceStatus: 'present',
        scores: buildCriteriaScores(6),
      },
    });
    assert.equal(yestEvalCreate.status, 201);
    const yestEvalId = yestEvalCreate.data.evaluation.id;

    // Supervisor blocked from editing yesterday's evaluation (403)
    assert.equal(
      (
        await apiJson(`/api/employee-evaluations/${yestEvalId}`, {
          method: 'PUT',
          token: sup1Token,
          body: {
            scores: buildCriteriaScores(5),
            editReason: 'تعديل مرفوض لليوم السابق',
          },
        })
      ).status,
      403
    );

    // Supervisor edits today's evaluation -> creates revision record
    const editTodayRes = await apiJson<{ evaluation: any }>(
      `/api/employee-evaluations/${todayEvalId}`,
      {
        method: 'PUT',
        token: sup1Token,
        body: {
          scores: buildCriteriaScores(6),
          editReason: 'تصحيح درجة الالتزام بعد المراجعة',
        },
      }
    );
    assert.equal(editTodayRes.status, 200);
    assert.equal(editTodayRes.data.evaluation.totalPoints, 6);
    assert.equal(editTodayRes.data.evaluation.revisionCount, 1);
    assert.equal(editTodayRes.data.evaluation.isApproved, false);

    const revRes = await apiJson<{ revisions: any[] }>(
      `/api/employee-evaluations/${todayEvalId}/revisions`,
      { token: sup1Token }
    );
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.revisions.length, 1);
    assert.equal(revRes.data.revisions[0].oldTotalPoints, 4);
    assert.equal(revRes.data.revisions[0].newTotalPoints, 6);
    assert.equal(revRes.data.revisions[0].editReason, 'تصحيح درجة الالتزام بعد المراجعة');

    // 3-Stage Incentives Workflow (PM nominate -> HR review -> Admin final decision)
    const monthKey = today.slice(0, 7);

    // Supervisor cannot view or act on incentives (403)
    assert.equal(
      (await apiJson(`/api/employee-incentives?month=${monthKey}`, { token: sup1Token })).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/employee-incentives/${empId}/nominate`, {
          method: 'POST',
          token: hrToken,
          body: { monthKey, productionRecommendation: 'غير مصرح' },
        })
      ).status,
      403
    );

    // PM nominates empId
    const nominateRes = await apiJson<{ ok: boolean; id: number; workflowStatus: string }>(
      `/api/employee-incentives/${empId}/nominate`,
      {
        method: 'POST',
        token: pmToken,
        body: {
          monthKey,
          productionRecommendation: 'انضباط وإتقان مستمر طوال الشهر',
          suggestedAmount: 500,
        },
      }
    );
    assert.equal(nominateRes.status, 200);
    assert.equal(nominateRes.data.workflowStatus, 'nominated_by_production');
    const incentiveId = nominateRes.data.id;

    // Admin cannot final-approve before HR verification (400)
    assert.equal(
      (
        await apiJson(`/api/employee-incentives/${incentiveId}/final-decision`, {
          method: 'POST',
          token: adminToken,
          body: { decision: 'approved', finalDecisionNotes: 'اعتماد مبكر' },
        })
      ).status,
      400
    );

    // PM cannot call HR review (403)
    assert.equal(
      (
        await apiJson(`/api/employee-incentives/${incentiveId}/hr-review`, {
          method: 'POST',
          token: pmToken,
          body: { decision: 'verified', hrNotes: 'غير مصرح' },
        })
      ).status,
      403
    );

    // HR verifies
    const hrRes = await apiJson<{ ok: boolean; workflowStatus: string }>(
      `/api/employee-incentives/${incentiveId}/hr-review`,
      {
        method: 'POST',
        token: hrToken,
        body: { decision: 'verified', hrNotes: 'مستوفي شروط الانتظام والحوافز' },
      }
    );
    assert.equal(hrRes.status, 200);
    assert.equal(hrRes.data.workflowStatus, 'hr_approved');

    // HR cannot call final-decision (403)
    assert.equal(
      (
        await apiJson(`/api/employee-incentives/${incentiveId}/final-decision`, {
          method: 'POST',
          token: hrToken,
          body: { decision: 'approved' },
        })
      ).status,
      403
    );

    // Admin grants final approval
    const finalRes = await apiJson<{ ok: boolean; workflowStatus: string }>(
      `/api/employee-incentives/${incentiveId}/final-decision`,
      {
        method: 'POST',
        token: adminToken,
        body: {
          decision: 'approved',
          finalDecisionNotes: 'معتمد نهائيًا للصرف',
          suggestedAmount: 600,
        },
      }
    );
    assert.equal(finalRes.status, 200);
    assert.equal(finalRes.data.workflowStatus, 'final_approved');

    // Double approval rejected (409)
    assert.equal(
      (
        await apiJson(`/api/employee-incentives/${incentiveId}/final-decision`, {
          method: 'POST',
          token: adminToken,
          body: { decision: 'approved' },
        })
      ).status,
      409
    );

    // Verify GET /employee-incentives reflects final_approved + separate permissionDaysCount
    const listRes = await apiJson<{ records: any[] }>(`/api/employee-incentives?month=${monthKey}`, {
      token: hrToken,
    });
    assert.equal(listRes.status, 200);
    const rec = listRes.data.records.find((r) => r.employeeId === empId);
    assert.ok(rec);
    assert.equal(rec.workflowStatus, 'final_approved');
    assert.equal(rec.suggestedAmount, 600);
    assert.equal(rec.permissionDaysCount, 0);
  });

  it('5. migrates an existing SQLite DB lacking permission in employee_attendance CHECK constraint without data loss or FK errors', () => {
    const migTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathaq-step2-mig-'));
    const migDbPath = path.join(migTempDir, 'legacy-attendance.db');

    try {
      const legacyDb = new DatabaseSync(migDbPath);
      try {
        legacyDb.exec(`
          PRAGMA foreign_keys = ON;
          CREATE TABLE users (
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
          CREATE TABLE supervisors (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            phone TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
          CREATE TABLE departments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            code TEXT NOT NULL UNIQUE,
            target_criteria_count INTEGER NOT NULL DEFAULT 9,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE employees (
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
          CREATE TABLE employee_attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            employee_id INTEGER NOT NULL,
            department_id INTEGER NOT NULL,
            supervisor_id INTEGER,
            work_date TEXT NOT NULL,
            attendance_status TEXT NOT NULL CHECK (
              attendance_status IN ('present', 'absent', 'on_leave', 'excused_absence', 'unexcused_absence')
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
          CREATE TABLE employee_evaluations (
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

          INSERT INTO users (id, username, full_name, role) VALUES (1, 'admin', 'مدير النظام', 'admin');
          INSERT INTO departments (id, name, code) VALUES (1, 'المضغوط', 'D-01');
          INSERT INTO employees (id, employee_code, full_name, department_id, start_date) VALUES (1, 'MIG-01', 'موظف قديم', 1, '2026-01-01');
          INSERT INTO employee_attendance (id, employee_id, department_id, work_date, attendance_status, absence_reason, recorded_by_user_id, recorded_by_name)
            VALUES (1, 1, 1, '2026-12-10', 'present', '', 1, 'مدير النظام');
          INSERT INTO employee_evaluations (
            id, evaluation_number, employee_id, employee_code_snapshot, employee_name_snapshot,
            department_id, department_name_snapshot, work_date, attendance_id,
            total_points, max_points, correct_count, incorrect_count, percentage,
            rating_label, rating_color, evaluated_by_user_id, evaluated_by_name,
            updated_by_user_id, updated_by_name
          ) VALUES (
            1, 'EMP-2026-0001', 1, 'MIG-01', 'موظف قديم',
            1, 'المضغوط', '2026-12-10', 1,
            6, 6, 6, 0, 100, 'متميز', 'emerald', 1, 'مدير النظام', 1, 'مدير النظام'
          );
        `);
      } finally {
        legacyDb.close();
      }

      execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '-e',
          `import('./server/db.ts').then(m => { m.initDatabase(); m.initDatabase(); })`,
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            ALMATHAQ_DB_PATH: migDbPath,
          },
          stdio: 'pipe',
        }
      );

      const migratedDb = new DatabaseSync(migDbPath);
      try {
        const fkViolations = migratedDb.prepare(`PRAGMA foreign_key_check`).all();
        assert.equal(fkViolations.length, 0);

        const existingAtt = migratedDb
          .prepare(`SELECT id, attendance_status FROM employee_attendance WHERE id = 1`)
          .get() as { id: number; attendance_status: string };
        assert.equal(existingAtt.attendance_status, 'present');

        // Insert a new 'permission' row -> must succeed after migration
        migratedDb
          .prepare(
            `INSERT INTO employee_attendance (
              employee_id, department_id, work_date, attendance_status, absence_reason, recorded_by_user_id, recorded_by_name
            ) VALUES (1, 1, '2026-12-11', 'permission', 'استئذان خاص', 1, 'مدير النظام')`
          )
          .run();

        const permRow = migratedDb
          .prepare(`SELECT attendance_status FROM employee_attendance WHERE work_date = '2026-12-11'`)
          .get() as { attendance_status: string };
        assert.equal(permRow.attendance_status, 'permission');

        // Verify case-insensitive unique index exists on employees
        const ciIdx = migratedDb
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_employees_code_ci'`)
          .get() as { name: string } | undefined;
        assert.ok(ciIdx);
      } finally {
        migratedDb.close();
      }
    } finally {
      fs.rmSync(migTempDir, { recursive: true, force: true });
    }
  });

  it('6. Shared calculations: permission is excluded from averages, tracked separately, and metrics reject non-booleans', () => {
    assert.equal(isNonPresentAttendanceStatus('permission'), true);
    assert.equal(isNonPresentAttendanceStatus('present'), false);

    const summary = summarizeEmployeeAttendance([
      { employeeId: 1, workDate: '2026-12-01', attendanceStatus: 'present' },
      { employeeId: 1, workDate: '2026-12-02', attendanceStatus: 'permission' },
      { employeeId: 1, workDate: '2026-12-03', attendanceStatus: 'excused_absence' },
      { employeeId: 1, workDate: '2026-12-04', attendanceStatus: 'on_leave' },
    ]);

    assert.equal(summary.presentDaysCount, 1);
    assert.equal(summary.permissionDaysCount, 1);
    assert.equal(summary.excusedAbsenceDaysCount, 1);
    assert.equal(summary.absentDaysCount, 1);
    assert.equal(summary.leaveDaysCount, 1);
    assert.equal(summary.totalRecordedAttendanceDays, 4);
    assert.equal(summary.attendanceRegularityPercentage, 25);

    const agg = aggregateSingleEmployeePerformance({
      employeeId: 1,
      evaluations: [
        { employeeId: 1, departmentId: 1, workDate: '2026-12-01', percentage: 100, totalPoints: 6 },
        // Even if an orphaned evaluation row were passed on a permission day, it must be excluded:
        { employeeId: 1, departmentId: 1, workDate: '2026-12-02', percentage: 0, totalPoints: 0 },
      ],
      attendanceRecords: [
        { employeeId: 1, departmentId: 1, workDate: '2026-12-01', attendanceStatus: 'present' },
        { employeeId: 1, departmentId: 1, workDate: '2026-12-02', attendanceStatus: 'permission' },
      ],
    });

    assert.equal(agg.evaluatedDaysCount, 1);
    assert.equal(agg.averagePercentage, 100);
    assert.equal(agg.attendance.permissionDaysCount, 1);
    assert.equal(agg.attendance.presentDaysCount, 1);

    assert.throws(
      () => calculateEmployeeEvaluationMetrics([true, true, true, true, true, 'true' as unknown as boolean]),
      /قيمة صريحة واحدة فقط/
    );
    assert.throws(
      () => calculateEmployeeEvaluationMetrics([true, true, true, true, true]),
      /جميع المعايير الستة/
    );

    const calc = calculateEmployeeEvaluationMetrics([true, true, true, false, true, true]);
    assert.equal(calc.correctCount, 5);
    assert.equal(calc.incorrectCount, 1);
    assert.equal(calc.percentage, round2((5 / 6) * 100));
  });
});
