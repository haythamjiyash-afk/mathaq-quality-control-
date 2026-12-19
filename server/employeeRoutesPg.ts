import express from 'express';
import {
  addDaysToIsoDate,
  aggregateFacilityPerformanceFromEmployees,
  aggregateSingleEmployeePerformance,
  calculateEmployeeEvaluationMetrics,
  classifyEmployeePercentage,
  computeEmployeePercentageComparison,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  EMPLOYEE_EVALUATION_CRITERIA,
  getComparisonPeriods,
  round2,
} from '../shared/calculations.js';
import type {
  EmployeeAttendanceAggregateInput,
  EmployeeAttendanceStatus,
  EmployeeEvaluationAggregateInput,
  EmployeeStatus,
  IncentiveWorkflowStatus,
  UserRole,
} from '../shared/types.js';
import type pg from 'pg';
import {
  type AuthenticatedPgRequest,
  clearSessionCookiePg,
  createRequireAuthPg,
  hashPasswordPg,
  requireRolePg,
  revokeAllSessionsPg,
  revokeSessionsForUserPg,
  verifyPasswordPg,
} from './authPg.js';
import { asyncHandler, PG_IDENTITY_TABLES } from './pg.js';
import {
  type AsyncPgDb,
  getFoodSafetyPolicyConfigPg,
  getSystemSettingsPg,
  nextActionCodePg,
  nextEmployeeEvaluationNumberPg,
  nextFoodSafetyViolationCodePg,
  nextHygieneInspectionCodePg,
  nextProductionPlanNumberPg,
  nextProductQualityCheckCodePg,
  nextReportNumberPg,
  writeAuditLogPgDb,
} from './pgCompat.js';


export function createEmployeeRouterPg(pool: pg.Pool, db: AsyncPgDb): express.Router {
  const employeeRouter = express.Router();
  const requireAuth = createRequireAuthPg(pool);

  function todayDateStr(): string {
    return new Date().toISOString().slice(0, 10);
  }

  async function resolveSupervisorIdForUser(
    supervisorId: number | null,
    userId?: number,
    fullName?: string
  ): Promise<number | null> {
    if (supervisorId) return supervisorId;
    if (userId) {
      const byUser = await db
        .prepare(`SELECT id FROM supervisors WHERE user_id = ? LIMIT 1`)
        .get(userId) as { id: number } | undefined;
      if (byUser?.id) return byUser.id;
    }
    if (fullName?.trim()) {
      const byName = await db
        .prepare(`SELECT id FROM supervisors WHERE trim(display_name) = trim(?) LIMIT 1`)
        .get(fullName) as { id: number } | undefined;
      if (byName?.id) return byName.id;
    }
    return null;
  }

  async function getAssignedDepartmentIdsForSupervisor(
    supervisorId: number | null,
    userId?: number,
    fullName?: string
  ): Promise<number[]> {
    const resolvedId = await resolveSupervisorIdForUser(supervisorId, userId, fullName);
    if (!resolvedId) return [];
    const rows = await db
      .prepare(
        `SELECT ds.department_id
         FROM department_supervisors ds
         JOIN departments d ON d.id = ds.department_id
         WHERE ds.supervisor_id = ? AND d.is_active = 1
         ORDER BY ds.department_id ASC`
      )
      .all(resolvedId) as Array<{ department_id: number }>;
    return rows.map((r) => r.department_id);
  }

  function isValidIsoDate(val: unknown): val is string {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
  }

  function isValidMonthKey(val: unknown): val is string {
    return typeof val === 'string' && /^\d{4}-\d{2}$/.test(val.trim());
  }

  function getMonthDateRange(monthKey: string): { startDate: string; endDate: string; prevStart: string; prevEnd: string } {
    const [yStr, mStr] = monthKey.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startDate = `${yStr}-${mStr}-01`;
    const endDate = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;

    const prevMonthDate = new Date(Date.UTC(y, m - 2, 1));
    const py = prevMonthDate.getUTCFullYear();
    const pm = prevMonthDate.getUTCMonth() + 1;
    const prevLastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const prevStart = `${py}-${String(pm).padStart(2, '0')}-01`;
    const prevEnd = `${py}-${String(pm).padStart(2, '0')}-${String(prevLastDay).padStart(2, '0')}`;

    return { startDate, endDate, prevStart, prevEnd };
  }

  function mapEmployeeRow(row: any) {
    return {
      id: row.id,
      employeeCode: row.employee_code,
      fullName: row.full_name,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      supervisorId: row.effective_supervisor_id ?? row.supervisor_id ?? null,
      supervisorName: row.effective_supervisor_name || row.supervisor_name || 'غير معيّن',
      fixedShift: row.fixed_shift || 'الوردية الصباحية',
      status: row.status as EmployeeStatus,
      startDate: row.start_date,
      notes: row.notes || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function mapAttendanceRow(row: any) {
    return {
      id: row.id,
      employeeId: row.employee_id,
      employeeCode: row.employee_code || '',
      employeeName: row.employee_name || '',
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      supervisorId: row.supervisor_id ?? null,
      supervisorName: row.supervisor_name || 'غير معيّن',
      workDate: row.work_date,
      attendanceStatus: row.attendance_status as EmployeeAttendanceStatus,
      absenceReason: row.absence_reason || '',
      recordedByUserId: row.recorded_by_user_id,
      recordedByName: row.recorded_by_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async function loadEvaluationScoresMap(evalIds: number[]): Promise<Map<number, any[]>> {
    const map = new Map<number, any[]>();
    if (evalIds.length === 0) return map;
    const placeholders = evalIds.map(() => '?').join(',');
    const rows = await db
      .prepare(
        `SELECT * FROM employee_evaluation_scores
         WHERE evaluation_id IN (${placeholders})
         ORDER BY sort_order ASC, id ASC`
      )
      .all(...evalIds) as Array<any>;
    for (const s of rows) {
      const list = map.get(s.evaluation_id) || [];
      list.push({
        id: s.id,
        criterionId: s.criterion_id,
        criterionTitle: s.criterion_title,
        sortOrder: s.sort_order,
        passed: Boolean(s.passed),
        reason: s.reason || '',
      });
      map.set(s.evaluation_id, list);
    }
    return map;
  }

  function mapEvaluationRow(row: any, scores: any[] = []) {
    return {
      id: row.id,
      evaluationNumber: row.evaluation_number,
      employeeId: row.employee_id,
      employeeCode: row.employee_code_snapshot,
      employeeName: row.employee_name_snapshot,
      fixedShift: row.fixed_shift_snapshot || '',
      departmentId: row.department_id,
      departmentName: row.department_name_snapshot,
      supervisorId: row.supervisor_id ?? null,
      supervisorName: row.supervisor_name_snapshot || 'غير معيّن',
      workDate: row.work_date,
      attendanceId: row.attendance_id ?? null,
      attendanceStatus: 'present' as EmployeeAttendanceStatus,
      totalPoints: Number(row.total_points),
      maxPoints: Number(row.max_points || 6),
      correctCount: Number(row.correct_count),
      incorrectCount: Number(row.incorrect_count),
      percentage: Number(row.percentage),
      ratingLabel: row.rating_label,
      ratingColor: row.rating_color,
      generalNotes: row.general_notes || '',
      improvementSuggestion: row.improvement_suggestion || '',
      evaluatedByUserId: row.evaluated_by_user_id,
      evaluatedByName: row.evaluated_by_name,
      updatedByUserId: row.updated_by_user_id,
      updatedByName: row.updated_by_name,
      revisionCount: Number(row.revision_count || 0),
      evaluationStatus: 'evaluated' as const,
      isApproved: false,
      approvalWorkflow: 'none' as const,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      scores,
    };
  }

  const VALID_EMPLOYEE_ATTENDANCE_STATUSES: readonly EmployeeAttendanceStatus[] = [
    'present',
    'absent',
    'on_leave',
    'excused_absence',
    'unexcused_absence',
    'permission',
  ];

  const REASON_REQUIRED_ATTENDANCE_STATUSES: ReadonlySet<EmployeeAttendanceStatus> = new Set([
    'excused_absence',
    'on_leave',
    'permission',
  ]);

  async function validateSupervisorExists(
    rawSupId: unknown
  ): Promise<{ ok: true; supervisorId: number } | { ok: false; error: string }> {
    const supNum = Number(rawSupId);
    if (!Number.isInteger(supNum) || supNum <= 0) {
      return { ok: false, error: 'معرّف المشرف غير صالح' };
    }
    const supExists = await db.prepare(`SELECT id FROM supervisors WHERE id = ?`).get(supNum) as
      | { id: number }
      | undefined;
    if (!supExists) {
      return { ok: false, error: 'المشرف المحدد غير موجود' };
    }
    return { ok: true, supervisorId: supExists.id };
  }

  async function findDuplicateEmployeeCode(employeeCode: string, excludeEmployeeId?: number): Promise<boolean> {
    const cleanNormalized = employeeCode.trim().toLowerCase();
    if (!cleanNormalized) return false;
    const row = excludeEmployeeId
      ? await db
          .prepare(`SELECT id FROM employees WHERE lower(trim(employee_code)) = ? AND id != ? LIMIT 1`)
          .get(cleanNormalized, excludeEmployeeId)
      : await db
          .prepare(`SELECT id FROM employees WHERE lower(trim(employee_code)) = ? LIMIT 1`)
          .get(cleanNormalized);
    return Boolean(row);
  }

  async function validateEvaluationScoresStrict(
    scores: unknown
  ): Promise<
    | {
        ok: true;
        orderedScores: Array<{
          criterionId: number;
          criterionTitle: string;
          sortOrder: number;
          passed: boolean;
          reason: string;
        }>;
      }
    | { ok: false; error: string }
  > {
    if (!Array.isArray(scores) || scores.length !== EMPLOYEE_EVALUATION_CRITERIA.length) {
      return { ok: false, error: 'يجب استكمال تقييم جميع المعايير الستة' };
    }

    const validIds = new Set(EMPLOYEE_EVALUATION_CRITERIA.map((c) => c.id));
    const scoreMap = new Map<number, { passed: boolean; reason: string }>();

    for (const item of scores) {
      const cid = Number((item as any)?.criterionId);
      if (!Number.isInteger(cid) || !validIds.has(cid)) {
        return { ok: false, error: 'معرّف معيار التقييم غير صالح' };
      }
      if (scoreMap.has(cid)) {
        return { ok: false, error: 'لا يُسمح بتكرار نفس المعيار داخل التقييم الواحد' };
      }
      if (typeof (item as any)?.passed !== 'boolean') {
        return { ok: false, error: 'لكل معيار خياران صريحان فقط: صح أو خطأ' };
      }
      const cleanReason = typeof (item as any)?.reason === 'string' ? (item as any).reason.trim() : '';
      if (!(item as any).passed && !cleanReason) {
        const critDef = EMPLOYEE_EVALUATION_CRITERIA.find((c) => c.id === cid);
        return {
          ok: false,
          error: `يرجى كتابة سبب اختيار «خطأ» في معيار: ${critDef?.title || cid}`,
        };
      }
      scoreMap.set(cid, { passed: (item as any).passed, reason: cleanReason });
    }

    const orderedScores: Array<{
      criterionId: number;
      criterionTitle: string;
      sortOrder: number;
      passed: boolean;
      reason: string;
    }> = [];

    for (const c of EMPLOYEE_EVALUATION_CRITERIA) {
      const entry = scoreMap.get(c.id);
      if (!entry) {
        return { ok: false, error: `المعيار المطلوب (${c.title}) مفقود` };
      }
      orderedScores.push({
        criterionId: c.id,
        criterionTitle: c.title,
        sortOrder: c.sortOrder,
        passed: entry.passed,
        reason: entry.reason,
      });
    }

    return { ok: true, orderedScores };
  }

  // ============================================================================
  // 1. Employee Directory & Lifecycle (Admin CRUD + Transfer + Suspend)
  // ============================================================================

  employeeRouter.get('/employees', requireAuth, asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, status, search } = req.query as {
      departmentId?: string;
      status?: string;
      search?: string;
    };

    let sql = `
      SELECT e.*,
             d.name as department_name,
             COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
             COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
      FROM employees e
      JOIN departments d ON d.id = e.department_id
      LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
      LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
      LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (user.role === 'supervisor') {
      const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (departmentId && departmentId !== 'all') {
        const reqDeptNum = Number(departmentId);
        if (Number.isFinite(reqDeptNum) && reqDeptNum > 0 && !assigned.includes(reqDeptNum)) {
          res.status(403).json({ error: 'غير مصرح لك بالاطلاع على موظفي قسم غير مسند إليك' });
          return;
        }
      }
      if (assigned.length === 0 || !resolvedSupId) {
        res.json({ employees: [] });
        return;
      }
      sql += ` AND e.department_id IN (${assigned.map(() => '?').join(',')}) AND COALESCE(e.supervisor_id, ds.supervisor_id) = ?`;
      params.push(...assigned, resolvedSupId);
    }

    if (departmentId && departmentId !== 'all') {
      const deptNum = Number(departmentId);
      if (Number.isFinite(deptNum) && deptNum > 0) {
        sql += ` AND e.department_id = ?`;
        params.push(deptNum);
      }
    }

    if (status && status !== 'all' && ['active', 'suspended', 'transferred'].includes(status)) {
      sql += ` AND e.status = ?`;
      params.push(status);
    }

    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      sql += ` AND (e.full_name LIKE ? OR e.employee_code LIKE ? OR d.name LIKE ?)`;
      params.push(q, q, q);
    }

    sql += ` ORDER BY CASE e.status WHEN 'active' THEN 1 WHEN 'transferred' THEN 2 ELSE 3 END, d.id ASC, e.full_name ASC`;

    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ employees: rows.map(mapEmployeeRow) });
  }));

  employeeRouter.get('/employees/:id/history', requireAuth, asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const employeeId = Number(req.params.id);
    const rawLimit = req.query.limit ? Number(req.query.limit) : 100;
    const rawOffset = req.query.offset ? Number(req.query.offset) : 0;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(1000, Math.floor(rawLimit)) : 100;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const emp = await db
      .prepare(
        `SELECT e.*, d.name as department_name,
                COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
                COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
         FROM employees e
         JOIN departments d ON d.id = e.department_id
         LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
         LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
         LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
         WHERE e.id = ?`
      )
      .get(employeeId) as any;

    if (!emp) {
      res.status(404).json({ error: 'الموظف غير موجود' });
      return;
    }

    let isCurrentSupervisor = false;
    let resolvedSupId: number | null = null;
    let assigned: number[] = [];

    if (user.role === 'supervisor') {
      resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
      assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!resolvedSupId) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على سجل موظف خارج أقسامك أو إشرافك' });
        return;
      }
      isCurrentSupervisor =
        assigned.includes(emp.department_id) &&
        Number(emp.effective_supervisor_id) === Number(resolvedSupId);

      if (!isCurrentSupervisor) {
        const hasHistoricalEval = await db
          .prepare(
            `SELECT 1 FROM employee_evaluations WHERE employee_id = ? AND supervisor_id = ? LIMIT 1`
          )
          .get(employeeId, resolvedSupId);
        const hasHistoricalAtt = await db
          .prepare(
            `SELECT 1 FROM employee_attendance WHERE employee_id = ? AND supervisor_id = ? LIMIT 1`
          )
          .get(employeeId, resolvedSupId);
        const hasHistoricalTransfer = await db
          .prepare(
            `SELECT 1 FROM employee_transfers
             WHERE employee_id = ? AND (from_supervisor_id = ? OR to_supervisor_id = ?)
             LIMIT 1`
          )
          .get(employeeId, resolvedSupId, resolvedSupId);

        if (!hasHistoricalEval && !hasHistoricalAtt && !hasHistoricalTransfer) {
          res.status(403).json({ error: 'غير مصرح لك بالاطلاع على سجل موظف خارج أقسامك أو إشرافك' });
          return;
        }
      }
    }

    const supHistoricalScopeOnly = user.role === 'supervisor' && !isCurrentSupervisor && resolvedSupId !== null;

    let transferWhere = `t.employee_id = ?`;
    const transferParams: unknown[] = [employeeId];
    if (supHistoricalScopeOnly) {
      transferWhere += ` AND (t.from_supervisor_id = ? OR t.to_supervisor_id = ?)`;
      transferParams.push(resolvedSupId, resolvedSupId);
    }

    const transfers = await db
      .prepare(
        `SELECT t.*,
                fd.name as from_department_name,
                td.name as to_department_name,
                fs.display_name as from_supervisor_name,
                ts.display_name as to_supervisor_name
         FROM employee_transfers t
         LEFT JOIN departments fd ON fd.id = t.from_department_id
         JOIN departments td ON td.id = t.to_department_id
         LEFT JOIN supervisors fs ON fs.id = t.from_supervisor_id
         LEFT JOIN supervisors ts ON ts.id = t.to_supervisor_id
         WHERE ${transferWhere}
         ORDER BY t.id DESC`
      )
      .all(...transferParams) as Array<any>;

    let evalWhere = `employee_id = ?`;
    const evalParams: unknown[] = [employeeId];
    if (supHistoricalScopeOnly) {
      evalWhere += ` AND supervisor_id = ?`;
      evalParams.push(resolvedSupId);
    }

    const totalEvaluationsRow = await db
      .prepare(`SELECT COUNT(*) as cnt FROM employee_evaluations WHERE ${evalWhere}`)
      .get(...evalParams) as { cnt: number };

    const evaluations = await db
      .prepare(
        `SELECT * FROM employee_evaluations WHERE ${evalWhere} ORDER BY work_date DESC, id DESC LIMIT ? OFFSET ?`
      )
      .all(...evalParams, limit, offset) as Array<any>;
    const scoresMap = await loadEvaluationScoresMap(evaluations.map((e) => e.id));

    let attWhere = `a.employee_id = ?`;
    const attParams: unknown[] = [employeeId];
    if (supHistoricalScopeOnly) {
      attWhere += ` AND a.supervisor_id = ?`;
      attParams.push(resolvedSupId);
    }

    const totalAttendanceRow = await db
      .prepare(`SELECT COUNT(*) as cnt FROM employee_attendance a WHERE ${attWhere}`)
      .get(...attParams) as { cnt: number };

    const attendance = await db
      .prepare(
        `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
         FROM employee_attendance a
         JOIN departments d ON d.id = a.department_id
         LEFT JOIN supervisors s ON s.id = a.supervisor_id
         WHERE ${attWhere}
         ORDER BY a.work_date DESC, a.id DESC LIMIT ? OFFSET ?`
      )
      .all(...attParams, limit, offset) as Array<any>;

    res.json({
      employee: mapEmployeeRow(emp),
      transfers: transfers.map((t) => ({
        id: t.id,
        employeeId: t.employee_id,
        fromDepartmentId: t.from_department_id,
        fromDepartmentName: t.from_department_name || 'غير محدد',
        toDepartmentId: t.to_department_id,
        toDepartmentName: t.to_department_name,
        fromSupervisorName: t.from_supervisor_name || 'غير معيّن',
        toSupervisorName: t.to_supervisor_name || 'غير معيّن',
        transferDate: t.transfer_date,
        reason: t.reason || '',
        transferredByName: t.transferred_by_name,
        createdAt: t.created_at,
      })),
      evaluations: evaluations.map((e) => mapEvaluationRow(e, scoresMap.get(e.id) || [])),
      attendance: attendance.map((a) => mapAttendanceRow(a)),
      pagination: {
        limit,
        offset,
        totalTransfers: transfers.length,
        totalEvaluations: Number(totalEvaluationsRow?.cnt || 0),
        totalAttendance: Number(totalAttendanceRow?.cnt || 0),
      },
    });
  }));

  employeeRouter.post('/employees', requireAuth, requireRolePg('admin'), asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const {
      employeeCode,
      fullName,
      departmentId,
      supervisorId,
      fixedShift,
      status,
      startDate,
      notes,
    } = req.body as {
      employeeCode?: string;
      fullName?: string;
      departmentId?: number;
      supervisorId?: number | null;
      fixedShift?: string;
      status?: EmployeeStatus;
      startDate?: string;
      notes?: string;
    };

    if (!employeeCode?.trim() || !fullName?.trim() || !departmentId || !isValidIsoDate(startDate)) {
      res.status(400).json({ error: 'يرجى إدخال الرقم الوظيفي واسم الموظف والقسم وتاريخ بداية العمل' });
      return;
    }

    const cleanCode = employeeCode.trim();
    if (await findDuplicateEmployeeCode(cleanCode)) {
      res.status(409).json({ error: 'الرقم الوظيفي مسجل مسبقًا لموظف آخر' });
      return;
    }

    const dept = await db
      .prepare(
        `SELECT d.id, d.name, d.is_active, ds.supervisor_id
         FROM departments d
         LEFT JOIN department_supervisors ds ON ds.department_id = d.id
         WHERE d.id = ?`
      )
      .get(Number(departmentId)) as
      | { id: number; name: string; is_active: number; supervisor_id: number | null }
      | undefined;

    if (!dept) {
      res.status(400).json({ error: 'القسم المحدد غير موجود' });
      return;
    }

    if (dept.is_active !== 1) {
      res.status(400).json({ error: 'لا يمكن إضافة موظف إلى قسم غير نشط' });
      return;
    }

    let resolvedSupId: number | null = dept.supervisor_id ?? null;
    if (supervisorId !== undefined && supervisorId !== null) {
      const supCheck = await validateSupervisorExists(supervisorId);
      if (!supCheck.ok) {
        res.status(400).json({ error: supCheck.error });
        return;
      }
      resolvedSupId = supCheck.supervisorId;
    } else if (resolvedSupId !== null) {
      const supCheck = await validateSupervisorExists(resolvedSupId);
      if (!supCheck.ok) {
        res.status(400).json({ error: supCheck.error });
        return;
      }
    }

    const nextStatus: EmployeeStatus =
      status && ['active', 'suspended', 'transferred'].includes(status) ? status : 'active';
    const shiftVal = fixedShift?.trim() || 'الوردية الصباحية';

    try {
      const info = await db
        .prepare(
          `INSERT INTO employees (
            employee_code, full_name, department_id, supervisor_id, fixed_shift, status, start_date, notes, created_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          cleanCode,
          fullName.trim(),
          dept.id,
          resolvedSupId,
          shiftVal,
          nextStatus,
          startDate.trim(),
          notes?.trim() || '',
          user.id
        );

      const createdId = Number(info.lastInsertRowid);
      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'CREATE_EMPLOYEE',
        entityType: 'employee',
        entityId: createdId,
        details: `إضافة الموظف ${fullName.trim()} (${cleanCode}) في قسم ${dept.name}`,
      });

      const created = await db
        .prepare(
          `SELECT e.*, d.name as department_name,
                  COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
                  COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
           FROM employees e
           JOIN departments d ON d.id = e.department_id
           LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
           LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
           LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
           WHERE e.id = ?`
        )
        .get(createdId) as any;

      res.status(201).json({ employee: mapEmployeeRow(created) });
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: 'الرقم الوظيفي مسجل مسبقًا لموظف آخر' });
        return;
      }
      res.status(400).json({ error: 'تعذر حفظ بيانات الموظف' });
    }
  }));

  employeeRouter.put('/employees/:id', requireAuth, requireRolePg('admin'), asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const employeeId = Number(req.params.id);
    const existing = await db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
    if (!existing) {
      res.status(404).json({ error: 'الموظف غير موجود' });
      return;
    }

    const {
      employeeCode,
      fullName,
      departmentId,
      supervisorId,
      fixedShift,
      status,
      startDate,
      notes,
      transferDate,
      reason,
    } = req.body as {
      employeeCode?: string;
      fullName?: string;
      departmentId?: number;
      supervisorId?: number | null;
      fixedShift?: string;
      status?: EmployeeStatus;
      startDate?: string;
      notes?: string;
      transferDate?: string;
      reason?: string;
    };

    if (employeeCode !== undefined && !employeeCode.trim()) {
      res.status(400).json({ error: 'يرجى إدخال الرقم الوظيفي' });
      return;
    }
    const nextCode = employeeCode !== undefined ? employeeCode.trim() : existing.employee_code;
    if (await findDuplicateEmployeeCode(nextCode, employeeId)) {
      res.status(409).json({ error: 'الرقم الوظيفي مسجل مسبقًا لموظف آخر' });
      return;
    }

    const nextName = fullName?.trim() || existing.full_name;
    const nextDeptId = departmentId ? Number(departmentId) : existing.department_id;
    const nextShift = fixedShift?.trim() || existing.fixed_shift;
    const nextStatus: EmployeeStatus =
      status && ['active', 'suspended', 'transferred'].includes(status) ? status : existing.status;
    const nextStartDate = isValidIsoDate(startDate) ? startDate.trim() : existing.start_date;
    const nextNotes = notes !== undefined ? notes.trim() : existing.notes;

    const dept = await db
      .prepare(
        `SELECT d.id, d.name, d.is_active, ds.supervisor_id
         FROM departments d
         LEFT JOIN department_supervisors ds ON ds.department_id = d.id
         WHERE d.id = ?`
      )
      .get(nextDeptId) as
      | { id: number; name: string; is_active: number; supervisor_id: number | null }
      | undefined;

    if (!dept) {
      res.status(400).json({ error: 'القسم المحدد غير موجود' });
      return;
    }

    if (existing.department_id !== nextDeptId && dept.is_active !== 1) {
      res.status(400).json({ error: 'لا يمكن نقل الموظف أو تعيينه في قسم غير نشط' });
      return;
    }

    if (nextStatus === 'active' && dept.is_active !== 1) {
      res.status(400).json({ error: 'لا يمكن تفعيل موظف ضمن قسم غير نشط' });
      return;
    }

    if (existing.department_id !== nextDeptId && transferDate !== undefined && transferDate !== '' && !isValidIsoDate(transferDate)) {
      res.status(400).json({ error: 'صيغة تاريخ النقل غير صحيحة (YYYY-MM-DD)' });
      return;
    }

    let nextSupId: number | null = existing.supervisor_id ?? null;
    if (supervisorId !== undefined) {
      if (supervisorId === null) {
        nextSupId = dept.supervisor_id ?? null;
      } else {
        const supCheck = await validateSupervisorExists(supervisorId);
        if (!supCheck.ok) {
          res.status(400).json({ error: supCheck.error });
          return;
        }
        nextSupId = supCheck.supervisorId;
      }
    } else if (existing.department_id !== nextDeptId) {
      nextSupId = dept.supervisor_id ?? existing.supervisor_id ?? null;
    }

    const effTransferDate = isValidIsoDate(transferDate) ? transferDate.trim() : todayDateStr();
    const effTransferReason = reason?.trim() || 'تحديث قسم الموظف من شاشة بيانات الموظفين';

    try {
      const tx = db.transaction(async () => {
        await db.prepare(
          `UPDATE employees SET
            employee_code = ?, full_name = ?, department_id = ?, supervisor_id = ?,
            fixed_shift = ?, status = ?, start_date = ?, notes = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(nextCode, nextName, nextDeptId, nextSupId, nextShift, nextStatus, nextStartDate, nextNotes, employeeId);

        if (existing.department_id !== nextDeptId) {
          await db.prepare(
            `INSERT INTO employee_transfers (
              employee_id, from_department_id, to_department_id, from_supervisor_id, to_supervisor_id,
              transfer_date, reason, transferred_by_user_id, transferred_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            employeeId,
            existing.department_id,
            nextDeptId,
            existing.supervisor_id,
            nextSupId,
            effTransferDate,
            effTransferReason,
            user.id,
            user.fullName
          );
        }
      });
      await tx();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'UPDATE_EMPLOYEE',
        entityType: 'employee',
        entityId: employeeId,
        details: `تعديل بيانات الموظف ${nextName} (${nextCode}) - الحالة: ${nextStatus}`,
      });

      const updated = await db
        .prepare(
          `SELECT e.*, d.name as department_name,
                  COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
                  COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
           FROM employees e
           JOIN departments d ON d.id = e.department_id
           LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
           LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
           LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
           WHERE e.id = ?`
        )
        .get(employeeId) as any;

      res.json({ employee: mapEmployeeRow(updated) });
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE')) {
        res.status(409).json({ error: 'الرقم الوظيفي مسجل مسبقًا لموظف آخر' });
        return;
      }
      res.status(400).json({ error: 'تعذر تحديث بيانات الموظف' });
    }
  }));

  employeeRouter.post('/employees/:id/transfer', requireAuth, requireRolePg('admin'), asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const employeeId = Number(req.params.id);
    const existing = await db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
    if (!existing) {
      res.status(404).json({ error: 'الموظف غير موجود' });
      return;
    }

    const { toDepartmentId, toSupervisorId, transferDate, reason, markStatusAsTransferred } = req.body as {
      toDepartmentId?: number;
      toSupervisorId?: number | null;
      transferDate?: string;
      reason?: string;
      markStatusAsTransferred?: boolean;
    };

    if (!toDepartmentId) {
      res.status(400).json({ error: 'يرجى تحديد القسم المنقول إليه' });
      return;
    }

    const targetDept = await db
      .prepare(
        `SELECT d.id, d.name, d.is_active, ds.supervisor_id
         FROM departments d
         LEFT JOIN department_supervisors ds ON ds.department_id = d.id
         WHERE d.id = ?`
      )
      .get(Number(toDepartmentId)) as
      | { id: number; name: string; is_active: number; supervisor_id: number | null }
      | undefined;

    if (!targetDept) {
      res.status(400).json({ error: 'القسم المستهدف غير موجود' });
      return;
    }

    if (targetDept.is_active !== 1) {
      res.status(400).json({ error: 'لا يمكن نقل الموظف إلى قسم غير نشط' });
      return;
    }

    let resolvedSupId: number | null = targetDept.supervisor_id ?? null;
    if (toSupervisorId !== undefined && toSupervisorId !== null) {
      const supCheck = await validateSupervisorExists(toSupervisorId);
      if (!supCheck.ok) {
        res.status(400).json({ error: supCheck.error });
        return;
      }
      resolvedSupId = supCheck.supervisorId;
    }

    if (transferDate !== undefined && transferDate !== '' && !isValidIsoDate(transferDate)) {
      res.status(400).json({ error: 'صيغة تاريخ النقل غير صحيحة (YYYY-MM-DD)' });
      return;
    }

    const effDate = isValidIsoDate(transferDate) ? transferDate.trim() : todayDateStr();
    const nextStatus: EmployeeStatus = markStatusAsTransferred ? 'transferred' : 'active';

    const tx = db.transaction(async () => {
      await db.prepare(
        `INSERT INTO employee_transfers (
          employee_id, from_department_id, to_department_id, from_supervisor_id, to_supervisor_id,
          transfer_date, reason, transferred_by_user_id, transferred_by_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        employeeId,
        existing.department_id,
        targetDept.id,
        existing.supervisor_id,
        resolvedSupId,
        effDate,
        reason?.trim() || 'نقل تشغيلي بين الأقسام',
        user.id,
        user.fullName
      );

      await db.prepare(
        `UPDATE employees SET department_id = ?, supervisor_id = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(targetDept.id, resolvedSupId, nextStatus, employeeId);
    });
    await tx();

    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'TRANSFER_EMPLOYEE',
      entityType: 'employee',
      entityId: employeeId,
      details: `نقل الموظف ${existing.full_name} إلى قسم ${targetDept.name} (${reason?.trim() || 'نقل تشغيلي'})`,
    });

    const updated = await db
      .prepare(
        `SELECT e.*, d.name as department_name,
                COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
                COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
         FROM employees e
         JOIN departments d ON d.id = e.department_id
         LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
         LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
         LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
         WHERE e.id = ?`
      )
      .get(employeeId) as any;

    res.json({ employee: mapEmployeeRow(updated) });
  }));

  employeeRouter.patch('/employees/:id/status', requireAuth, requireRolePg('admin'), asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const employeeId = Number(req.params.id);
    const { status } = req.body as { status?: EmployeeStatus };

    if (!status || !['active', 'suspended', 'transferred'].includes(status)) {
      res.status(400).json({ error: 'حالة الموظف غير صالحة' });
      return;
    }

    const existing = await db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
    if (!existing) {
      res.status(404).json({ error: 'الموظف غير موجود' });
      return;
    }

    await db.prepare(`UPDATE employees SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, employeeId);

    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CHANGE_EMPLOYEE_STATUS',
      entityType: 'employee',
      entityId: employeeId,
      details: `تغيير حالة الموظف ${existing.full_name} إلى ${status} دون حذف السجلات السابقة`,
    });

    res.json({ ok: true, status });
  }));

  // ============================================================================
  // 2. Daily Employee Evaluation Board, Submission & Revision History
  // ============================================================================

  employeeRouter.get('/employee-evaluations/daily-board', requireAuth, asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, date } = req.query as { departmentId?: string; date?: string };
    const workDate = isValidIsoDate(date) ? date.trim() : todayDateStr();

    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    let deptSql = `
      SELECT d.id, d.name, d.code, d.is_active,
             ds.supervisor_id, s.display_name as supervisor_name
      FROM departments d
      LEFT JOIN department_supervisors ds ON ds.department_id = d.id
      LEFT JOIN supervisors s ON s.id = ds.supervisor_id
      WHERE d.is_active = 1
    `;
    const deptParams: unknown[] = [];
    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({
          workDate,
          supervisorName: user.fullName,
          criteria: EMPLOYEE_EVALUATION_CRITERIA,
          departments: [],
          selectedDepartmentId: null,
          departmentContext: null,
          rows: [],
          summary: {
            totalEmployees: 0,
            presentCount: 0,
            absentOrLeaveCount: 0,
            permissionCount: 0,
            evaluatedCount: 0,
            pendingCount: 0,
          },
        });
        return;
      }
      deptSql += ` AND d.id IN (${assignedIds.map(() => '?').join(',')})`;
      deptParams.push(...assignedIds);
    }
    deptSql += ` ORDER BY d.id ASC`;
    const departments = await db.prepare(deptSql).all(...deptParams) as Array<any>;

    const requestedDeptId = departmentId ? Number(departmentId) : null;
    if (user.role === 'supervisor' && requestedDeptId && (!assignedIds || !assignedIds.includes(requestedDeptId))) {
      res.status(403).json({ error: 'غير مصرح لك بالوصول إلى قسم غير مسند إليك' });
      return;
    }
    const selectedDept =
      (requestedDeptId ? departments.find((d) => d.id === requestedDeptId) : null) || departments[0] || null;

    if (!selectedDept) {
      res.json({
        workDate,
        supervisorName: user.fullName,
        criteria: EMPLOYEE_EVALUATION_CRITERIA,
        departments: [],
        selectedDepartmentId: null,
        departmentContext: null,
        rows: [],
        summary: {
          totalEmployees: 0,
          presentCount: 0,
          absentOrLeaveCount: 0,
          permissionCount: 0,
          evaluatedCount: 0,
          pendingCount: 0,
        },
      });
      return;
    }

    // Contextual department evaluation status (kept strictly separate from employee averages)
    const deptReport = await db
      .prepare(
        `SELECT id, report_number, status, overall_score, overall_percentage
         FROM reports
         WHERE department_id = ? AND evaluation_date = ? AND status != 'draft'
         ORDER BY id DESC LIMIT 1`
      )
      .get(selectedDept.id, workDate) as any;

    const resolvedSupId =
      user.role === 'supervisor'
        ? await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName)
        : null;

    let empBoardSql = `
      SELECT DISTINCT e.*, d.name as department_name,
             COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
             COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
      FROM employees e
      JOIN departments d ON d.id = e.department_id
      LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
      LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
      LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
      LEFT JOIN employee_attendance ea ON ea.employee_id = e.id AND ea.work_date = ?
      LEFT JOIN employee_evaluations ee ON ee.employee_id = e.id AND ee.work_date = ?
      WHERE (
        (e.department_id = ? AND e.status = 'active')
        OR (ea.department_id = ? AND ea.work_date = ?)
        OR (ee.department_id = ? AND ee.work_date = ?)
      )
    `;
    const empBoardParams: unknown[] = [
      workDate,
      workDate,
      selectedDept.id,
      selectedDept.id,
      workDate,
      selectedDept.id,
      workDate,
    ];
    if (user.role === 'supervisor') {
      if (!resolvedSupId) {
        empBoardSql += ` AND 1 = 0`;
      } else {
        empBoardSql += ` AND (COALESCE(e.supervisor_id, ds.supervisor_id) = ? OR ea.supervisor_id = ? OR ee.supervisor_id = ?)`;
        empBoardParams.push(resolvedSupId, resolvedSupId, resolvedSupId);
      }
    }
    empBoardSql += ` ORDER BY e.full_name ASC`;

    const employees = await db.prepare(empBoardSql).all(...empBoardParams) as Array<any>;

    const empIds = employees.map((e) => e.id);
    const attMap = new Map<number, any>();
    const evalMap = new Map<number, any>();

    if (empIds.length > 0) {
      const placeholders = empIds.map(() => '?').join(',');
      const attRows = await db
        .prepare(
          `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
           FROM employee_attendance a
           JOIN departments d ON d.id = a.department_id
           LEFT JOIN supervisors s ON s.id = a.supervisor_id
           WHERE a.work_date = ? AND a.employee_id IN (${placeholders})`
        )
        .all(workDate, ...empIds) as Array<any>;
      for (const a of attRows) {
        attMap.set(a.employee_id, mapAttendanceRow(a));
      }

      const evalRows = await db
        .prepare(
          `SELECT * FROM employee_evaluations
           WHERE work_date = ? AND employee_id IN (${placeholders})`
        )
        .all(workDate, ...empIds) as Array<any>;
      const scoresMap = await loadEvaluationScoresMap(evalRows.map((ev) => ev.id));
      for (const ev of evalRows) {
        evalMap.set(ev.employee_id, mapEvaluationRow(ev, scoresMap.get(ev.id) || []));
      }
    }

    const rows = employees.map((e) => ({
      employee: mapEmployeeRow(e),
      attendance: attMap.get(e.id) || null,
      evaluation: evalMap.get(e.id) || null,
    }));

    const presentCount = rows.filter((r) => r.attendance?.attendanceStatus === 'present').length;
    const permissionCount = rows.filter((r) => r.attendance?.attendanceStatus === 'permission').length;
    const absentOrLeaveCount = rows.filter(
      (r) => r.attendance && r.attendance.attendanceStatus !== 'present'
    ).length;
    const evaluatedCount = rows.filter((r) => r.evaluation !== null).length;
    const pendingCount = rows.filter((r) => r.attendance === null).length;

    res.json({
      workDate,
      supervisorName: user.fullName,
      criteria: EMPLOYEE_EVALUATION_CRITERIA,
      departments: departments.map((d) => ({
        id: d.id,
        name: d.name,
        code: d.code,
        supervisorId: d.supervisor_id,
        supervisorName: d.supervisor_name || 'غير معيّن',
      })),
      selectedDepartmentId: selectedDept.id,
      departmentContext: {
        departmentId: selectedDept.id,
        departmentName: selectedDept.name,
        supervisorName: selectedDept.supervisor_name || 'غير معيّن',
        hasDepartmentReport: Boolean(deptReport),
        departmentReportNumber: deptReport?.report_number || null,
        departmentReportStatus: deptReport?.status || null,
      },
      rows,
      summary: {
        totalEmployees: rows.length,
        presentCount,
        absentOrLeaveCount,
        permissionCount,
        evaluatedCount,
        pendingCount,
      },
    });
  }));

  employeeRouter.post(
    '/employee-evaluations',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const {
        employeeId,
        workDate,
        attendanceStatus,
        absenceReason,
        scores,
        generalNotes,
        improvementSuggestion,
      } = req.body as {
        employeeId?: number;
        workDate?: string;
        attendanceStatus?: EmployeeAttendanceStatus;
        absenceReason?: string;
        scores?: Array<{ criterionId: number; passed: boolean; reason?: string }>;
        generalNotes?: string;
        improvementSuggestion?: string;
      };

      if (!employeeId || !isValidIsoDate(workDate)) {
        res.status(400).json({ error: 'يرجى تحديد الموظف وتاريخ العمل بشكل صحيح' });
        return;
      }

      if (!attendanceStatus || !VALID_EMPLOYEE_ATTENDANCE_STATUSES.includes(attendanceStatus)) {
        res.status(400).json({ error: 'يرجى تحديد حالة الحضور اليومية للموظف' });
        return;
      }

      const emp = await db
        .prepare(
          `SELECT e.*, d.name as department_name, d.is_active as department_is_active,
                  COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
                  COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
           FROM employees e
           JOIN departments d ON d.id = e.department_id
           LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
           LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
           LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
           WHERE e.id = ?`
        )
        .get(Number(employeeId)) as any;

      if (!emp) {
        res.status(404).json({ error: 'الموظف غير موجود' });
        return;
      }

      if (user.role === 'supervisor') {
        const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
        const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
        if (
          !resolvedSupId ||
          !assigned.includes(emp.department_id) ||
          Number(emp.effective_supervisor_id) !== Number(resolvedSupId)
        ) {
          res.status(403).json({ error: 'غير مصرح لك بتقييم موظف غير تابع لك أو خارج أقسامك' });
          return;
        }
      }

      if (emp.status !== 'active') {
        res.status(400).json({ error: 'لا يمكن تسجيل تقييم جديد لموظف موقوف أو منقول' });
        return;
      }

      if (emp.department_is_active !== 1) {
        res.status(400).json({ error: 'لا يمكن تسجيل حضور أو تقييم لموظف في قسم غير نشط' });
        return;
      }

      const cleanDate = workDate.trim();
      const existingAtt = await db
        .prepare(`SELECT id FROM employee_attendance WHERE employee_id = ? AND work_date = ?`)
        .get(emp.id, cleanDate);
      const existingEval = await db
        .prepare(`SELECT id FROM employee_evaluations WHERE employee_id = ? AND work_date = ?`)
        .get(emp.id, cleanDate);

      if (existingAtt || existingEval) {
        res.status(409).json({
          error: 'تم تسجيل حضور أو تقييم هذا الموظف مسبقًا في نفس تاريخ العمل؛ لا يسمح بالتكرار',
          code: 'DUPLICATE_EMPLOYEE_EVALUATION',
        });
        return;
      }

      // Non-present (absent, excused_absence, unexcused_absence, on_leave, permission):
      // save independent attendance record ONLY, NEVER create a 0 score evaluation
      if (attendanceStatus !== 'present') {
        if (REASON_REQUIRED_ATTENDANCE_STATUSES.has(attendanceStatus) && !absenceReason?.trim()) {
          res.status(400).json({ error: 'يرجى توضيح سبب الغياب بعذر أو الإجازة أو الاستئذان' });
          return;
        }

        const info = await db
          .prepare(
            `INSERT INTO employee_attendance (
              employee_id, department_id, supervisor_id, work_date, attendance_status, absence_reason,
              recorded_by_user_id, recorded_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            emp.id,
            emp.department_id,
            emp.effective_supervisor_id ?? null,
            cleanDate,
            attendanceStatus,
            absenceReason?.trim() || '',
            user.id,
            user.fullName
          );

        const attId = Number(info.lastInsertRowid);
        const savedAtt = await db
          .prepare(
            `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
             FROM employee_attendance a
             JOIN departments d ON d.id = a.department_id
             LEFT JOIN supervisors s ON s.id = a.supervisor_id
             WHERE a.id = ?`
          )
          .get(attId) as any;

        await writeAuditLogPgDb(db, {
          userId: user.id,
          userName: user.fullName,
          userRole: user.role,
          action: 'RECORD_EMPLOYEE_ATTENDANCE',
          entityType: 'employee_attendance',
          entityId: attId,
          details: `تسجيل حالة (${attendanceStatus}) للموظف ${emp.full_name} بتاريخ ${cleanDate} دون احتساب تقييم أداء`,
        });

        res.status(201).json({
          mode: 'attendance_only',
          attendance: mapAttendanceRow(savedAtt),
          evaluation: null,
        });
        return;
      }

      // Present: require all 6 fixed T/F criteria explicitly (no defaults)
      const validatedScores = await validateEvaluationScoresStrict(scores);
      if (!validatedScores.ok) {
        res.status(400).json({ error: validatedScores.error });
        return;
      }
      const orderedScores = validatedScores.orderedScores;

      const settings = await getSystemSettingsPg(db);
      const metrics = calculateEmployeeEvaluationMetrics(
        orderedScores.map((s) => s.passed),
        settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
      );

      const tx = db.transaction(async () => {
        const attInfo = await db
          .prepare(
            `INSERT INTO employee_attendance (
              employee_id, department_id, supervisor_id, work_date, attendance_status, absence_reason,
              recorded_by_user_id, recorded_by_name
            ) VALUES (?, ?, ?, ?, 'present', '', ?, ?)`
          )
          .run(
            emp.id,
            emp.department_id,
            emp.effective_supervisor_id ?? null,
            cleanDate,
            user.id,
            user.fullName
          );
        const attId = Number(attInfo.lastInsertRowid);
        const evalNumber = await nextEmployeeEvaluationNumberPg(db);

        const evalInfo = await db
          .prepare(
            `INSERT INTO employee_evaluations (
              evaluation_number, employee_id, employee_code_snapshot, employee_name_snapshot,
              fixed_shift_snapshot, department_id, department_name_snapshot,
              supervisor_id, supervisor_name_snapshot, work_date, attendance_id,
              total_points, max_points, correct_count, incorrect_count, percentage,
              rating_label, rating_color, general_notes, improvement_suggestion,
              evaluated_by_user_id, evaluated_by_name, updated_by_user_id, updated_by_name, revision_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
          )
          .run(
            evalNumber,
            emp.id,
            emp.employee_code,
            emp.full_name,
            emp.fixed_shift,
            emp.department_id,
            emp.department_name,
            emp.effective_supervisor_id ?? null,
            emp.effective_supervisor_name || user.fullName,
            cleanDate,
            attId,
            metrics.totalPoints,
            metrics.maxPoints,
            metrics.correctCount,
            metrics.incorrectCount,
            metrics.percentage,
            metrics.ratingLabel,
            metrics.ratingColor,
            generalNotes?.trim() || '',
            improvementSuggestion?.trim() || '',
            user.id,
            user.fullName,
            user.id,
            user.fullName
          );

        const evalId = Number(evalInfo.lastInsertRowid);
        const insertScore = db.prepare(
          `INSERT INTO employee_evaluation_scores (
            evaluation_id, criterion_id, criterion_title, sort_order, passed, reason
          ) VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const s of orderedScores) {
          await insertScore.run(evalId, s.criterionId, s.criterionTitle, s.sortOrder, s.passed ? 1 : 0, s.reason);
        }

        return { attId, evalId, evalNumber };
      });

      const created = await tx();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'CREATE_EMPLOYEE_EVALUATION',
        entityType: 'employee_evaluation',
        entityId: created.evalNumber,
        details: `تقييم الموظف ${emp.full_name} بتاريخ ${cleanDate}: ${metrics.totalPoints}/6 (${metrics.percentage}%) - ${metrics.ratingLabel}`,
      });

      const savedAtt = await db
        .prepare(
          `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
           FROM employee_attendance a
           JOIN departments d ON d.id = a.department_id
           LEFT JOIN supervisors s ON s.id = a.supervisor_id
           WHERE a.id = ?`
        )
        .get(created.attId) as any;
      const savedEval = await db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(created.evalId) as any;
      const scoresMap = await loadEvaluationScoresMap([created.evalId]);

      res.status(201).json({
        mode: 'evaluated',
        attendance: mapAttendanceRow(savedAtt),
        evaluation: mapEvaluationRow(savedEval, scoresMap.get(created.evalId) || []),
      });
    })
  );

  employeeRouter.put(
    '/employee-attendance/:id',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const attId = Number(req.params.id);
      const existingAtt = await db
        .prepare(
          `SELECT a.*, d.name as department_name
           FROM employee_attendance a
           JOIN departments d ON d.id = a.department_id
           WHERE a.id = ?`
        )
        .get(attId) as any;

      if (!existingAtt) {
        res.status(404).json({ error: 'سجل الحضور غير موجود' });
        return;
      }

      const emp = await db
        .prepare(
          `SELECT e.*, d.name as department_name,
                  COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
                  COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
           FROM employees e
           JOIN departments d ON d.id = e.department_id
           LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
           LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
           LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
           WHERE e.id = ?`
        )
        .get(existingAtt.employee_id) as any;

      if (!emp) {
        res.status(404).json({ error: 'الموظف المرتبط بسجل الحضور غير موجود' });
        return;
      }

      if (user.role === 'supervisor') {
        const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
        const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
        if (
          !resolvedSupId ||
          !assigned.includes(existingAtt.department_id) ||
          emp.department_id !== existingAtt.department_id ||
          Number(emp.effective_supervisor_id) !== Number(resolvedSupId)
        ) {
          res.status(403).json({ error: 'غير مصرح لك بتعديل سجل حضور لموظف خارج أقسامك أو إشرافك' });
          return;
        }
        if (existingAtt.work_date !== todayDateStr()) {
          res.status(403).json({
            error: 'لا يمكن للمشرف تعديل سجل حضور يوم سابق؛ يرجى رفع طلب التصحيح لمدير النظام أو مسؤول الإنتاج',
          });
          return;
        }
      }

      const {
        attendanceStatus,
        absenceReason,
        editReason,
        scores,
        generalNotes,
        improvementSuggestion,
      } = req.body as {
        attendanceStatus?: EmployeeAttendanceStatus;
        absenceReason?: string;
        editReason?: string;
        scores?: Array<{ criterionId: number; passed: boolean; reason?: string }>;
        generalNotes?: string;
        improvementSuggestion?: string;
      };

      if (!editReason?.trim()) {
        res.status(400).json({ error: 'يرجى كتابة سبب تصحيح سجل الحضور لتوثيقه في سجل التدقيق' });
        return;
      }

      if (!attendanceStatus || !VALID_EMPLOYEE_ATTENDANCE_STATUSES.includes(attendanceStatus)) {
        res.status(400).json({ error: 'حالة الحضور المحددة غير صالحة' });
        return;
      }

      const cleanEditReason = editReason.trim();
      const prevStatus = existingAtt.attendance_status as EmployeeAttendanceStatus;

      // Case 1: Correcting to a non-present status (absent / excused / unexcused / on_leave / permission)
      if (attendanceStatus !== 'present') {
        if (REASON_REQUIRED_ATTENDANCE_STATUSES.has(attendanceStatus) && !absenceReason?.trim()) {
          res.status(400).json({ error: 'يرجى توضيح سبب الغياب بعذر أو الإجازة أو الاستئذان' });
          return;
        }

        const linkedEval = await db
          .prepare(
            `SELECT * FROM employee_evaluations
             WHERE attendance_id = ? OR (employee_id = ? AND work_date = ?)
             LIMIT 1`
          )
          .get(attId, existingAtt.employee_id, existingAtt.work_date) as any;

        const tx = db.transaction(async () => {
          await db.prepare(
            `UPDATE employee_attendance
             SET attendance_status = ?, absence_reason = ?, updated_at = datetime('now')
             WHERE id = ?`
          ).run(attendanceStatus, absenceReason?.trim() || '', attId);

          if (linkedEval) {
            await db.prepare(`DELETE FROM employee_evaluations WHERE id = ?`).run(linkedEval.id);
          }
        });
        await tx();

        const removedEvalNote = linkedEval
          ? ` (تم إلغاء تقييم ${linkedEval.evaluation_number} بدرجة ${linkedEval.total_points}/6 لضمان عدم بقاء تقييم في يوم غير حاضر)`
          : '';

        await writeAuditLogPgDb(db, {
          userId: user.id,
          userName: user.fullName,
          userRole: user.role,
          action: 'UPDATE_EMPLOYEE_ATTENDANCE',
          entityType: 'employee_attendance',
          entityId: attId,
          details: `تصحيح حضور ${emp.full_name} بتاريخ ${existingAtt.work_date}: من (${prevStatus}) إلى (${attendanceStatus}) — السبب: ${cleanEditReason}${removedEvalNote}`,
        });

        const updatedAtt = await db
          .prepare(
            `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
             FROM employee_attendance a
             JOIN departments d ON d.id = a.department_id
             LEFT JOIN supervisors s ON s.id = a.supervisor_id
             WHERE a.id = ?`
          )
          .get(attId) as any;

        res.json({
          mode: 'attendance_only',
          attendance: mapAttendanceRow(updatedAtt),
          evaluation: null,
        });
        return;
      }

      // Case 2: Target status is 'present'
      const existingEval = await db
        .prepare(
          `SELECT * FROM employee_evaluations
           WHERE attendance_id = ? OR (employee_id = ? AND work_date = ?)
           LIMIT 1`
        )
        .get(attId, existingAtt.employee_id, existingAtt.work_date) as any;

      if (prevStatus === 'present' && existingEval) {
        res.status(400).json({
          error: 'حالة الحضور مسجلة بالفعل كحاضر؛ لتعديل درجات التقييم استخدم مسار تصحيح التقييم',
        });
        return;
      }

      if (existingEval) {
        res.status(409).json({
          error: 'يوجد تقييم مسجل بالفعل لهذا الموظف في نفس التاريخ',
          code: 'DUPLICATE_EMPLOYEE_EVALUATION',
        });
        return;
      }

      if (emp.status !== 'active') {
        res.status(400).json({ error: 'لا يمكن تسجيل تقييم جديد لموظف موقوف أو منقول' });
        return;
      }

      const validatedScores = await validateEvaluationScoresStrict(scores);
      if (!validatedScores.ok) {
        res.status(400).json({
          error: `عند تصحيح الحضور إلى «حاضر وعمل»، ${validatedScores.error}`,
        });
        return;
      }
      const orderedScores = validatedScores.orderedScores;

      const settings = await getSystemSettingsPg(db);
      const metrics = calculateEmployeeEvaluationMetrics(
        orderedScores.map((s) => s.passed),
        settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
      );

      const attDeptName = existingAtt.department_name || emp.department_name;
      const attSupId = existingAtt.supervisor_id ?? emp.effective_supervisor_id ?? null;
      const attSupRow = attSupId
        ? (await db.prepare(`SELECT display_name FROM supervisors WHERE id = ?`).get(attSupId) as
            | { display_name: string }
            | undefined)
        : undefined;
      const attSupName = attSupRow?.display_name || emp.effective_supervisor_name || user.fullName;

      const tx = db.transaction(async () => {
        await db.prepare(
          `UPDATE employee_attendance
           SET attendance_status = 'present', absence_reason = '', updated_at = datetime('now')
           WHERE id = ?`
        ).run(attId);

        const evalNumber = await nextEmployeeEvaluationNumberPg(db);
        const evalInfo = await db
          .prepare(
            `INSERT INTO employee_evaluations (
              evaluation_number, employee_id, employee_code_snapshot, employee_name_snapshot,
              fixed_shift_snapshot, department_id, department_name_snapshot,
              supervisor_id, supervisor_name_snapshot, work_date, attendance_id,
              total_points, max_points, correct_count, incorrect_count, percentage,
              rating_label, rating_color, general_notes, improvement_suggestion,
              evaluated_by_user_id, evaluated_by_name, updated_by_user_id, updated_by_name, revision_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
          )
          .run(
            evalNumber,
            emp.id,
            emp.employee_code,
            emp.full_name,
            emp.fixed_shift,
            existingAtt.department_id,
            attDeptName,
            attSupId,
            attSupName,
            existingAtt.work_date,
            attId,
            metrics.totalPoints,
            metrics.maxPoints,
            metrics.correctCount,
            metrics.incorrectCount,
            metrics.percentage,
            metrics.ratingLabel,
            metrics.ratingColor,
            generalNotes?.trim() || '',
            improvementSuggestion?.trim() || '',
            user.id,
            user.fullName,
            user.id,
            user.fullName
          );

        const evalId = Number(evalInfo.lastInsertRowid);
        const insertScore = db.prepare(
          `INSERT INTO employee_evaluation_scores (
            evaluation_id, criterion_id, criterion_title, sort_order, passed, reason
          ) VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const s of orderedScores) {
          await insertScore.run(evalId, s.criterionId, s.criterionTitle, s.sortOrder, s.passed ? 1 : 0, s.reason);
        }

        return { evalId, evalNumber };
      });

      const created = await tx();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'UPDATE_EMPLOYEE_ATTENDANCE',
        entityType: 'employee_attendance',
        entityId: attId,
        details: `تصحيح حضور ${emp.full_name} بتاريخ ${existingAtt.work_date}: من (${prevStatus}) إلى (present) وإنشاء التقييم ${created.evalNumber} (${metrics.totalPoints}/6) — السبب: ${cleanEditReason}`,
      });

      const updatedAtt = await db
        .prepare(
          `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
           FROM employee_attendance a
           JOIN departments d ON d.id = a.department_id
           LEFT JOIN supervisors s ON s.id = a.supervisor_id
           WHERE a.id = ?`
        )
        .get(attId) as any;
      const savedEval = await db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(created.evalId) as any;
      const scoresMap = await loadEvaluationScoresMap([created.evalId]);

      res.json({
        mode: 'evaluated',
        attendance: mapAttendanceRow(updatedAtt),
        evaluation: mapEvaluationRow(savedEval, scoresMap.get(created.evalId) || []),
      });
    })
  );

  employeeRouter.put(
    '/employee-evaluations/:id',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const evalId = Number(req.params.id);
      const existing = await db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(evalId) as any;
      if (!existing) {
        res.status(404).json({ error: 'التقييم غير موجود' });
        return;
      }

      if (user.role === 'supervisor') {
        const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
        const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
        const empOwner = await db
          .prepare(
            `SELECT e.department_id, COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id
             FROM employees e
             LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
             WHERE e.id = ?`
          )
          .get(existing.employee_id) as { department_id: number; effective_supervisor_id: number | null } | undefined;
        if (
          !resolvedSupId ||
          !empOwner ||
          !assigned.includes(empOwner.department_id) ||
          empOwner.department_id !== existing.department_id ||
          Number(empOwner.effective_supervisor_id) !== Number(resolvedSupId)
        ) {
          res.status(403).json({ error: 'غير مصرح لك بتعديل تقييم لموظف خارج أقسامك أو إشرافك' });
          return;
        }
        if (existing.work_date !== todayDateStr()) {
          res.status(403).json({
            error: 'لا يمكن للمشرف تعديل تقييم يوم سابق؛ يرجى رفع طلب التصحيح لمدير النظام أو مسؤول الإنتاج',
          });
          return;
        }
      }

      const { scores, generalNotes, improvementSuggestion, editReason } = req.body as {
        scores?: Array<{ criterionId: number; passed: boolean; reason?: string }>;
        generalNotes?: string;
        improvementSuggestion?: string;
        editReason?: string;
      };

      if (!editReason?.trim()) {
        res.status(400).json({ error: 'يرجى كتابة سبب تصحيح التقييم لتوثيقه في سجل المراجعات' });
        return;
      }

      const validatedScores = await validateEvaluationScoresStrict(scores);
      if (!validatedScores.ok) {
        res.status(400).json({ error: validatedScores.error });
        return;
      }
      const orderedScores = validatedScores.orderedScores;

      const settings = await getSystemSettingsPg(db);
      const metrics = calculateEmployeeEvaluationMetrics(
        orderedScores.map((s) => s.passed),
        settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
      );

      const oldScoresRows = await db
        .prepare(`SELECT * FROM employee_evaluation_scores WHERE evaluation_id = ? ORDER BY sort_order ASC`)
        .all(evalId) as Array<any>;

      const oldPayload = {
        totalPoints: existing.total_points,
        percentage: existing.percentage,
        ratingLabel: existing.rating_label,
        generalNotes: existing.general_notes,
        improvementSuggestion: existing.improvement_suggestion,
        scores: oldScoresRows.map((s) => ({
          criterionId: s.criterion_id,
          criterionTitle: s.criterion_title,
          passed: Boolean(s.passed),
          reason: s.reason || '',
        })),
      };

      const nextNotes = generalNotes !== undefined ? generalNotes.trim() : existing.general_notes;
      const nextSuggestion =
        improvementSuggestion !== undefined ? improvementSuggestion.trim() : existing.improvement_suggestion;

      const newPayload = {
        totalPoints: metrics.totalPoints,
        percentage: metrics.percentage,
        ratingLabel: metrics.ratingLabel,
        generalNotes: nextNotes,
        improvementSuggestion: nextSuggestion,
        scores: orderedScores,
      };

      const tx = db.transaction(async () => {
        await db.prepare(
          `UPDATE employee_evaluations SET
            total_points = ?, correct_count = ?, incorrect_count = ?, percentage = ?,
            rating_label = ?, rating_color = ?, general_notes = ?, improvement_suggestion = ?,
            updated_by_user_id = ?, updated_by_name = ?,
            revision_count = revision_count + 1,
            updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          metrics.totalPoints,
          metrics.correctCount,
          metrics.incorrectCount,
          metrics.percentage,
          metrics.ratingLabel,
          metrics.ratingColor,
          nextNotes,
          nextSuggestion,
          user.id,
          user.fullName,
          evalId
        );

        await db.prepare(`DELETE FROM employee_evaluation_scores WHERE evaluation_id = ?`).run(evalId);
        const ins = db.prepare(
          `INSERT INTO employee_evaluation_scores (
            evaluation_id, criterion_id, criterion_title, sort_order, passed, reason
          ) VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const s of orderedScores) {
          await ins.run(evalId, s.criterionId, s.criterionTitle, s.sortOrder, s.passed ? 1 : 0, s.reason);
        }

        await db.prepare(
          `INSERT INTO employee_evaluation_revisions (
            evaluation_id, edited_by_user_id, edited_by_name, edited_by_role, edit_reason,
            old_total_points, new_total_points, old_percentage, new_percentage,
            old_rating_label, new_rating_label, old_payload_json, new_payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          evalId,
          user.id,
          user.fullName,
          user.role,
          editReason.trim(),
          existing.total_points,
          metrics.totalPoints,
          existing.percentage,
          metrics.percentage,
          existing.rating_label,
          metrics.ratingLabel,
          JSON.stringify(oldPayload),
          JSON.stringify(newPayload)
        );
      });
      await tx();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'CORRECT_EMPLOYEE_EVALUATION',
        entityType: 'employee_evaluation',
        entityId: existing.evaluation_number,
        details: `تصحيح تقييم ${existing.employee_name_snapshot} (${existing.work_date}): من ${existing.total_points}/6 إلى ${metrics.totalPoints}/6 — السبب: ${editReason.trim()}`,
      });

      const updated = await db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(evalId) as any;
      const scoresMap = await loadEvaluationScoresMap([evalId]);
      res.json({ evaluation: mapEvaluationRow(updated, scoresMap.get(evalId) || []) });
    })
  );

  employeeRouter.get('/employee-evaluations/:id/revisions', requireAuth, asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const evalId = Number(req.params.id);
    const ev = await db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(evalId) as any;
    if (!ev) {
      res.status(404).json({ error: 'التقييم غير موجود' });
      return;
    }

    if (user.role === 'supervisor') {
      const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      const empOwner = await db
        .prepare(
          `SELECT e.department_id, COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id
           FROM employees e
           LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
           WHERE e.id = ?`
        )
        .get(ev.employee_id) as { department_id: number; effective_supervisor_id: number | null } | undefined;
      const isCurrentSup =
        resolvedSupId &&
        empOwner &&
        assigned.includes(empOwner.department_id) &&
        Number(empOwner.effective_supervisor_id) === Number(resolvedSupId);
      const isHistoricalSup = resolvedSupId && Number(ev.supervisor_id) === Number(resolvedSupId);
      if (!isCurrentSup && !isHistoricalSup) {
        res.status(403).json({ error: 'غير مصرح لك بعرض سجل تعديلات موظف خارج أقسامك أو إشرافك' });
        return;
      }
    }

    const rows = await db
      .prepare(
        `SELECT * FROM employee_evaluation_revisions WHERE evaluation_id = ? ORDER BY id DESC`
      )
      .all(evalId) as Array<any>;

    res.json({
      revisions: rows.map((r) => ({
        id: r.id,
        evaluationId: r.evaluation_id,
        editedByUserId: r.edited_by_user_id,
        editedByName: r.edited_by_name,
        editedByRole: r.edited_by_role,
        editReason: r.edit_reason,
        oldTotalPoints: r.old_total_points,
        newTotalPoints: r.new_total_points,
        oldPercentage: r.old_percentage,
        newPercentage: r.new_percentage,
        oldRatingLabel: r.old_rating_label,
        newRatingLabel: r.new_rating_label,
        oldPayloadJson: r.old_payload_json,
        newPayloadJson: r.new_payload_json,
        createdAt: r.created_at,
      })),
    });
  }));

  // ============================================================================
  // 3. Employee Reports & Analytics (Daily, Weekly, Monthly - Excluding Absences)
  // ============================================================================

  employeeRouter.get('/employee-reports', requireAuth, asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { date, departmentId, employeeId } = req.query as {
      date?: string;
      departmentId?: string;
      employeeId?: string;
    };

    const periods = getComparisonPeriods(date || todayDateStr());
    const targetDate = periods.targetDate;
    const { currentStart: wCurStart, previousStart: wPrevStart, previousEnd: wPrevEnd } = periods.weekly;
    const { currentStart: mCurStart, previousStart: mPrevStart, previousEnd: mPrevEnd } = periods.monthly;
    const minLookback = mPrevStart < wPrevStart ? mPrevStart : wPrevStart;

    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    const requestedDeptId =
      departmentId && departmentId !== 'all' && Number.isFinite(Number(departmentId)) && Number(departmentId) > 0
        ? Number(departmentId)
        : null;

    if (assignedIds !== null) {
      const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
      if (requestedDeptId !== null && !assignedIds.includes(requestedDeptId)) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على تقارير موظفي قسم غير مسند إليك' });
        return;
      }
      if (employeeId && employeeId !== 'all') {
        const reqEmpNum = Number(employeeId);
        if (Number.isFinite(reqEmpNum) && reqEmpNum > 0) {
          const targetEmp = await db
            .prepare(
              `SELECT e.department_id, COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id
               FROM employees e
               LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
               WHERE e.id = ?`
            )
            .get(reqEmpNum) as { department_id: number; effective_supervisor_id: number | null } | undefined;
          const hasCurrentAccess =
            targetEmp &&
            resolvedSupId &&
            assignedIds.includes(targetEmp.department_id) &&
            Number(targetEmp.effective_supervisor_id) === Number(resolvedSupId);
          const hasDeptEvalHistory =
            assignedIds.length > 0 &&
            Boolean(
              await db
                .prepare(
                  `SELECT 1 FROM employee_evaluations
                   WHERE employee_id = ? AND department_id IN (${assignedIds.map(() => '?').join(',')})
                   LIMIT 1`
                )
                .get(reqEmpNum, ...assignedIds) ||
                await db
                  .prepare(
                    `SELECT 1 FROM employee_attendance
                     WHERE employee_id = ? AND department_id IN (${assignedIds.map(() => '?').join(',')})
                     LIMIT 1`
                  )
                  .get(reqEmpNum, ...assignedIds)
            );

          if (targetEmp && !hasCurrentAccess && !hasDeptEvalHistory) {
            res.status(403).json({ error: 'غير مصرح لك بالاطلاع على تقارير موظف غير تابع لك' });
            return;
          }
        }
      }
      if (assignedIds.length === 0 || !resolvedSupId) {
        res.json({
          targetDate,
          periods,
          summary: {
            totalEmployees: 0,
            dailyEvaluatedCount: 0,
            dailyPresentCount: 0,
            dailyAbsentOrLeaveCount: 0,
            dailyPermissionCount: 0,
            dailyAveragePercentage: null,
          },
          dailyRows: [],
          weeklyRows: [],
          monthlyRows: [],
          departmentSummaries: [],
          facilitySummary: null,
        });
        return;
      }
    }

    let empSql = `
      SELECT e.*, d.name as department_name,
             COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
             COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
      FROM employees e
      JOIN departments d ON d.id = e.department_id
      LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
      LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
      LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
      WHERE 1=1
    `;
    const empParams: unknown[] = [];

    if (assignedIds !== null) {
      const resolvedSupId = await resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName)!;
      const placeholdersSup = assignedIds.map(() => '?').join(',');
      empSql += ` AND (
        (e.department_id IN (${placeholdersSup}) AND COALESCE(e.supervisor_id, ds.supervisor_id) = ?)
        OR EXISTS (
          SELECT 1 FROM employee_evaluations ee
          WHERE ee.employee_id = e.id
            AND ee.department_id IN (${placeholdersSup})
            AND ee.work_date >= ? AND ee.work_date <= ?
        )
        OR EXISTS (
          SELECT 1 FROM employee_attendance ea
          WHERE ea.employee_id = e.id
            AND ea.department_id IN (${placeholdersSup})
            AND ea.work_date >= ? AND ea.work_date <= ?
        )
      )`;
      empParams.push(
        ...assignedIds,
        resolvedSupId,
        ...assignedIds,
        minLookback,
        targetDate,
        ...assignedIds,
        minLookback,
        targetDate
      );
    }

    if (requestedDeptId !== null) {
      empSql += ` AND (
        e.department_id = ?
        OR EXISTS (
          SELECT 1 FROM employee_evaluations ee
          WHERE ee.employee_id = e.id AND ee.department_id = ?
            AND ee.work_date >= ? AND ee.work_date <= ?
        )
        OR EXISTS (
          SELECT 1 FROM employee_attendance ea
          WHERE ea.employee_id = e.id AND ea.department_id = ?
            AND ea.work_date >= ? AND ea.work_date <= ?
        )
      )`;
      empParams.push(
        requestedDeptId,
        requestedDeptId,
        minLookback,
        targetDate,
        requestedDeptId,
        minLookback,
        targetDate
      );
    }

    if (employeeId && employeeId !== 'all') {
      const eNum = Number(employeeId);
      if (Number.isFinite(eNum) && eNum > 0) {
        empSql += ` AND e.id = ?`;
        empParams.push(eNum);
      }
    }

    empSql += ` ORDER BY d.id ASC, e.full_name ASC`;
    const employees = await db.prepare(empSql).all(...empParams) as Array<any>;
    const empIds = employees.map((e) => e.id);

    if (empIds.length === 0) {
      res.json({
        targetDate,
        periods,
        summary: {
          totalEmployees: 0,
          dailyEvaluatedCount: 0,
          dailyPresentCount: 0,
          dailyAbsentOrLeaveCount: 0,
          dailyPermissionCount: 0,
          dailyAveragePercentage: null,
        },
        dailyRows: [],
        weeklyRows: [],
        monthlyRows: [],
        departmentSummaries: [],
        facilitySummary: null,
      });
      return;
    }

    const placeholders = empIds.map(() => '?').join(',');

    let attSql = `
      SELECT a.*, d.name as department_name, s.display_name as supervisor_name
      FROM employee_attendance a
      JOIN departments d ON d.id = a.department_id
      LEFT JOIN supervisors s ON s.id = a.supervisor_id
      WHERE a.employee_id IN (${placeholders}) AND a.work_date >= ? AND a.work_date <= ?
    `;
    const attParams: unknown[] = [...empIds, minLookback, targetDate];
    if (assignedIds !== null) {
      attSql += ` AND a.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      attParams.push(...assignedIds);
    }
    if (requestedDeptId !== null) {
      attSql += ` AND a.department_id = ?`;
      attParams.push(requestedDeptId);
    }
    attSql += ` ORDER BY a.work_date DESC`;
    const attRows = await db.prepare(attSql).all(...attParams) as Array<any>;

    let evalSql = `
      SELECT * FROM employee_evaluations
      WHERE employee_id IN (${placeholders}) AND work_date >= ? AND work_date <= ?
    `;
    const evalParams: unknown[] = [...empIds, minLookback, targetDate];
    if (assignedIds !== null) {
      evalSql += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      evalParams.push(...assignedIds);
    }
    if (requestedDeptId !== null) {
      evalSql += ` AND department_id = ?`;
      evalParams.push(requestedDeptId);
    }
    evalSql += ` ORDER BY work_date DESC`;
    const evalRows = await db.prepare(evalSql).all(...evalParams) as Array<any>;

    const scoresMap = await loadEvaluationScoresMap(evalRows.map((ev) => ev.id));
    const settings = await getSystemSettingsPg(db);
    const thresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

    const toEvalInputs = (rows: Array<any>): EmployeeEvaluationAggregateInput[] =>
      rows.map((e) => ({
        employeeId: Number(e.employee_id),
        departmentId: Number(e.department_id),
        departmentName: e.department_name_snapshot || '',
        workDate: String(e.work_date),
        percentage: Number(e.percentage),
        totalPoints: Number(e.total_points),
        maxPoints: Number(e.max_points || 6),
      }));

    const toAttInputs = (rows: Array<any>): EmployeeAttendanceAggregateInput[] =>
      rows.map((a) => ({
        employeeId: Number(a.employee_id),
        departmentId: Number(a.department_id),
        departmentName: a.department_name || '',
        workDate: String(a.work_date),
        attendanceStatus: a.attendance_status as EmployeeAttendanceStatus,
      }));

    // Daily rows (for targetDate)
    const dailyRows = employees
      .map((emp) => {
        const att = attRows.find((a) => a.employee_id === emp.id && a.work_date === targetDate);
        const ev = evalRows.find((e) => e.employee_id === emp.id && e.work_date === targetDate);
        if (requestedDeptId !== null && emp.department_id !== requestedDeptId && !att && !ev) {
          return null;
        }
        if (!att && !ev && emp.status !== 'active') return null;
        return {
          employee: mapEmployeeRow(emp),
          attendance: att ? mapAttendanceRow(att) : null,
          evaluation: ev ? mapEvaluationRow(ev, scoresMap.get(ev.id) || []) : null,
        };
      })
      .filter(Boolean);

    const dailyAttInputs = toAttInputs(attRows.filter((a) => a.work_date === targetDate));
    const dailyEvalInputs = toEvalInputs(evalRows.filter((e) => e.work_date === targetDate));
    const activeDeptsSql =
      requestedDeptId !== null
        ? `SELECT id, name FROM departments WHERE id = ?`
        : assignedIds !== null
        ? `SELECT id, name FROM departments WHERE id IN (${assignedIds.map(() => '?').join(',')}) ORDER BY id ASC`
        : `SELECT id, name FROM departments WHERE is_active = 1 ORDER BY id ASC`;
    const activeDeptsArgs =
      requestedDeptId !== null ? [requestedDeptId] : assignedIds !== null ? assignedIds : [];
    const deptDefs = (await db.prepare(activeDeptsSql).all(...activeDeptsArgs) as Array<{ id: number; name: string }>).map(
      (d) => ({ departmentId: d.id, departmentName: d.name })
    );

    const dailyFacilityAgg = aggregateFacilityPerformanceFromEmployees({
      departments: deptDefs,
      evaluations: dailyEvalInputs,
      attendanceRecords: dailyAttInputs,
      thresholds,
    });

    // Weekly rows (7d vs previous 7d) using shared/calculations.ts
    const weeklyRows = employees
      .map((emp) => {
        const curAtt = attRows.filter(
          (a) => a.employee_id === emp.id && a.work_date >= wCurStart && a.work_date <= targetDate
        );
        const curEvals = evalRows.filter(
          (e) => e.employee_id === emp.id && e.work_date >= wCurStart && e.work_date <= targetDate
        );
        const prevEvals = evalRows.filter(
          (e) => e.employee_id === emp.id && e.work_date >= wPrevStart && e.work_date <= wPrevEnd
        );
        const prevAtt = attRows.filter(
          (a) => a.employee_id === emp.id && a.work_date >= wPrevStart && a.work_date <= wPrevEnd
        );
        if (requestedDeptId !== null && emp.department_id !== requestedDeptId && curAtt.length === 0 && curEvals.length === 0) {
          return null;
        }
        if (curAtt.length === 0 && curEvals.length === 0 && prevEvals.length === 0 && emp.status !== 'active') {
          return null;
        }

        const curAgg = aggregateSingleEmployeePerformance({
          employeeId: emp.id,
          evaluations: toEvalInputs(curEvals),
          attendanceRecords: toAttInputs(curAtt),
          thresholds,
        });
        const prevAgg = aggregateSingleEmployeePerformance({
          employeeId: emp.id,
          evaluations: toEvalInputs(prevEvals),
          attendanceRecords: toAttInputs(prevAtt),
          thresholds,
        });

        const curValidSet = new Set(
          curAtt.filter((a) => a.attendance_status !== 'present').map((a) => String(a.work_date))
        );
        const prevValidSet = new Set(
          prevAtt.filter((a) => a.attendance_status !== 'present').map((a) => String(a.work_date))
        );
        const cmp = computeEmployeePercentageComparison(
          curEvals.filter((e) => !curValidSet.has(String(e.work_date))).map((e) => Number(e.percentage)),
          prevEvals.filter((e) => !prevValidSet.has(String(e.work_date))).map((e) => Number(e.percentage))
        );

        const totalCorrect = curEvals.reduce((s, e) => s + Number(e.correct_count), 0);
        const totalIncorrect = curEvals.reduce((s, e) => s + Number(e.incorrect_count), 0);
        const excludedDays = curAgg.attendance.absentDaysCount + curAgg.attendance.leaveDaysCount;
        const excludedParts: string[] = [];
        if (excludedDays > 0) excludedParts.push(`${excludedDays} غياب/إجازة`);
        if (curAgg.attendance.permissionDaysCount > 0) {
          excludedParts.push(`${curAgg.attendance.permissionDaysCount} استئذان`);
        }

        return {
          employee: mapEmployeeRow(emp),
          evaluatedDaysCount: curAgg.evaluatedDaysCount,
          previousEvaluatedDaysCount: prevAgg.evaluatedDaysCount,
          presentDaysCount: curAgg.attendance.presentDaysCount,
          absentDaysCount: curAgg.attendance.absentDaysCount,
          leaveDaysCount: curAgg.attendance.leaveDaysCount,
          permissionDaysCount: curAgg.attendance.permissionDaysCount,
          attendanceRegularityPct: curAgg.attendance.attendanceRegularityPercentage,
          totalCorrect,
          totalIncorrect,
          averagePoints: curAgg.averagePoints,
          averagePercentage: curAgg.averagePercentage,
          previousAveragePercentage: prevAgg.averagePercentage,
          deltaPercentage: cmp.deltaPercentage,
          trendStatus: cmp.trendStatus,
          trendLabel: cmp.trendLabel,
          ratingLabel: curAgg.ratingLabel,
          ratingColor: curAgg.ratingColor,
          fairnessContext:
            curAgg.evaluatedDaysCount > 0
              ? `احتُسب المتوسط على ${curAgg.evaluatedDaysCount} يوم تقييم فعلي${excludedParts.length > 0 ? ` (استُبعد ${excludedParts.join(' و ')})` : ''}`
              : 'لا توجد تقييمات في هذا الأسبوع',
        };
      })
      .filter(Boolean);

    // Monthly rows (30d vs previous 30d + criteria strengths/weaknesses) using shared/calculations.ts
    const curMonthAttRows = attRows.filter((a) => a.work_date >= mCurStart && a.work_date <= targetDate);
    const curMonthEvalRows = evalRows.filter((e) => e.work_date >= mCurStart && e.work_date <= targetDate);

    const monthlyFacilityAgg = aggregateFacilityPerformanceFromEmployees({
      departments: deptDefs,
      evaluations: toEvalInputs(curMonthEvalRows),
      attendanceRecords: toAttInputs(curMonthAttRows),
      thresholds,
    });

    const monthlyRows = employees
      .map((emp) => {
        const curAtt = curMonthAttRows.filter((a) => a.employee_id === emp.id);
        const curEvals = curMonthEvalRows.filter((e) => e.employee_id === emp.id);
        const prevEvals = evalRows.filter(
          (e) => e.employee_id === emp.id && e.work_date >= mPrevStart && e.work_date <= mPrevEnd
        );
        const prevAtt = attRows.filter(
          (a) => a.employee_id === emp.id && a.work_date >= mPrevStart && a.work_date <= mPrevEnd
        );
        if (requestedDeptId !== null && emp.department_id !== requestedDeptId && curAtt.length === 0 && curEvals.length === 0) {
          return null;
        }
        if (curAtt.length === 0 && curEvals.length === 0 && prevEvals.length === 0 && emp.status !== 'active') {
          return null;
        }

        const curAgg = aggregateSingleEmployeePerformance({
          employeeId: emp.id,
          evaluations: toEvalInputs(curEvals),
          attendanceRecords: toAttInputs(curAtt),
          thresholds,
        });
        const prevAgg = aggregateSingleEmployeePerformance({
          employeeId: emp.id,
          evaluations: toEvalInputs(prevEvals),
          attendanceRecords: toAttInputs(prevAtt),
          thresholds,
        });

        const curValidSet = new Set(
          curAtt.filter((a) => a.attendance_status !== 'present').map((a) => String(a.work_date))
        );
        const prevValidSet = new Set(
          prevAtt.filter((a) => a.attendance_status !== 'present').map((a) => String(a.work_date))
        );
        const validCurEvals = curEvals.filter((e) => !curValidSet.has(String(e.work_date)));
        const cmp = computeEmployeePercentageComparison(
          validCurEvals.map((e) => Number(e.percentage)),
          prevEvals.filter((e) => !prevValidSet.has(String(e.work_date))).map((e) => Number(e.percentage))
        );

        // Aggregate per-criterion pass rates
        const critStats = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
          let total = 0;
          let passed = 0;
          for (const ev of validCurEvals) {
            const evScores = scoresMap.get(ev.id) || [];
            const found = evScores.find((s) => Number(s.criterionId) === c.id);
            if (found) {
              total += 1;
              if (found.passed) passed += 1;
            }
          }
          return {
            criterionId: c.id,
            title: c.title,
            total,
            passed,
            passRate: total > 0 ? round2((passed / total) * 100) : null,
          };
        }).filter((cs) => cs.total > 0);

        const strengths = critStats
          .filter((cs) => (cs.passRate ?? 0) >= 85)
          .sort((a, b) => (b.passRate ?? 0) - (a.passRate ?? 0));
        const improvementAreas = critStats
          .filter((cs) => (cs.passRate ?? 0) < 85)
          .sort((a, b) => (a.passRate ?? 0) - (b.passRate ?? 0));

        return {
          employee: mapEmployeeRow(emp),
          evaluatedDaysCount: curAgg.evaluatedDaysCount,
          previousEvaluatedDaysCount: prevAgg.evaluatedDaysCount,
          presentDaysCount: curAgg.attendance.presentDaysCount,
          absentDaysCount: curAgg.attendance.absentDaysCount,
          leaveDaysCount: curAgg.attendance.leaveDaysCount,
          permissionDaysCount: curAgg.attendance.permissionDaysCount,
          attendanceRegularityPct: curAgg.attendance.attendanceRegularityPercentage,
          averagePoints: curAgg.averagePoints,
          averagePercentage: curAgg.averagePercentage,
          previousAveragePercentage: prevAgg.averagePercentage,
          deltaPercentage: cmp.deltaPercentage,
          trendStatus: cmp.trendStatus,
          trendLabel: cmp.trendLabel,
          ratingLabel: curAgg.ratingLabel,
          ratingColor: curAgg.ratingColor,
          strengths,
          improvementAreas,
          criteriaBreakdown: critStats,
        };
      })
      .filter(Boolean);

    res.json({
      targetDate,
      periods,
      summary: {
        totalEmployees: dailyRows.length,
        dailyEvaluatedCount: dailyFacilityAgg.evaluationsCount,
        dailyPresentCount: dailyFacilityAgg.attendance.presentDaysCount,
        dailyAbsentOrLeaveCount:
          dailyFacilityAgg.attendance.absentDaysCount + dailyFacilityAgg.attendance.leaveDaysCount,
        dailyPermissionCount: dailyFacilityAgg.attendance.permissionDaysCount,
        dailyAveragePercentage: dailyFacilityAgg.facilityAveragePercentage,
      },
      dailyRows,
      weeklyRows,
      monthlyRows,
      departmentSummaries: monthlyFacilityAgg.departmentRows,
      facilitySummary: monthlyFacilityAgg,
    });
  }));

  // ============================================================================
  // 4. Incentives Nomination Workflow (PM Nominate -> HR Verify -> Admin Approve)
  // ============================================================================

  employeeRouter.get(
    '/employee-incentives',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'hr'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const { month, departmentId } = req.query as { month?: string; departmentId?: string };
      const monthKey = isValidMonthKey(month) ? month.trim() : todayDateStr().slice(0, 7);
      const { startDate, endDate } = getMonthDateRange(monthKey);

      let empSql = `
        SELECT e.*, d.name as department_name,
               COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id,
               COALESCE(s_emp.display_name, s_dept.display_name) as effective_supervisor_name
        FROM employees e
        JOIN departments d ON d.id = e.department_id
        LEFT JOIN supervisors s_emp ON s_emp.id = e.supervisor_id
        LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
        LEFT JOIN supervisors s_dept ON s_dept.id = ds.supervisor_id
        WHERE 1=1
      `;
      const params: unknown[] = [];

      if (departmentId && departmentId !== 'all') {
        const dNum = Number(departmentId);
        if (Number.isFinite(dNum) && dNum > 0) {
          empSql += ` AND e.department_id = ?`;
          params.push(dNum);
        }
      }
      empSql += ` ORDER BY d.id ASC, e.full_name ASC`;
      const employees = await db.prepare(empSql).all(...params) as Array<any>;

      const evals = await db
        .prepare(
          `SELECT * FROM employee_evaluations WHERE work_date >= ? AND work_date <= ?`
        )
        .all(startDate, endDate) as Array<any>;

      const atts = await db
        .prepare(
          `SELECT * FROM employee_attendance WHERE work_date >= ? AND work_date <= ?`
        )
        .all(startDate, endDate) as Array<any>;

      const incentiveRows = await db
        .prepare(`SELECT * FROM employee_incentives WHERE month_key = ?`)
        .all(monthKey) as Array<any>;
      const incMap = new Map<number, any>(incentiveRows.map((r) => [r.employee_id, r]));

      const settings = await getSystemSettingsPg(db);
      const thresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

      const records = employees
        .map((emp) => {
          const empEvals = evals.filter((e) => e.employee_id === emp.id);
          const empAtts = atts.filter((a) => a.employee_id === emp.id);
          const inc = incMap.get(emp.id);
          if (emp.status !== 'active' && empEvals.length === 0 && !inc) {
            return null;
          }

          const empAgg = aggregateSingleEmployeePerformance({
            employeeId: emp.id,
            evaluations: empEvals.map((e) => ({
              employeeId: Number(e.employee_id),
              departmentId: Number(e.department_id),
              workDate: String(e.work_date),
              percentage: Number(e.percentage),
              totalPoints: Number(e.total_points),
              maxPoints: Number(e.max_points || 6),
            })),
            attendanceRecords: empAtts.map((a) => ({
              employeeId: Number(a.employee_id),
              departmentId: Number(a.department_id),
              workDate: String(a.work_date),
              attendanceStatus: a.attendance_status as EmployeeAttendanceStatus,
            })),
            thresholds,
          });

          const notesList = empEvals
            .map((e) => e.general_notes || e.improvement_suggestion)
            .filter((t) => typeof t === 'string' && t.trim().length > 0)
            .slice(0, 3);

          return {
            id: inc?.id ?? null,
            monthKey,
            employeeId: emp.id,
            employeeCode: emp.employee_code,
            employeeName: emp.full_name,
            departmentId: emp.department_id,
            departmentName: emp.department_name,
            supervisorName: emp.effective_supervisor_name || 'غير معيّن',
            fixedShift: emp.fixed_shift,
            employeeStatus: emp.status as EmployeeStatus,
            evaluatedDaysCount: empAgg.evaluatedDaysCount,
            presentDaysCount: empAgg.attendance.presentDaysCount,
            absentDaysCount: empAgg.attendance.absentDaysCount,
            leaveDaysCount: empAgg.attendance.leaveDaysCount,
            permissionDaysCount: empAgg.attendance.permissionDaysCount,
            monthlyAveragePercentage: empAgg.averagePercentage,
            monthlyAveragePoints: empAgg.averagePoints,
            ratingLabel: empAgg.ratingLabel,
            supervisorNotesSummary: notesList.join(' | '),
            workflowStatus: (inc?.workflow_status || 'pending_nomination') as IncentiveWorkflowStatus,
            productionRecommendation: inc?.production_recommendation || '',
            suggestedAmount: inc?.suggested_amount ?? null,
            nominatedByName: inc?.nominated_by_name || null,
            nominatedAt: inc?.nominated_at || null,
            hrDecision: inc?.hr_decision || null,
            hrNotes: inc?.hr_notes || '',
            hrReviewedByName: inc?.hr_reviewed_by_name || null,
            hrReviewedAt: inc?.hr_reviewed_at || null,
            finalDecisionNotes: inc?.final_decision_notes || '',
            finalDecisionByName: inc?.final_decision_by_name || null,
            finalDecisionAt: inc?.final_decision_at || null,
            updatedAt: inc?.updated_at || null,
          };
        })
        .filter(Boolean);

      res.json({
        monthKey,
        startDate,
        endDate,
        records,
      });
    })
  );

  employeeRouter.post(
    '/employee-incentives/:employeeId/nominate',
    requireAuth,
    requireRolePg('production_manager', 'admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const employeeId = Number(req.params.employeeId);
      const { monthKey, productionRecommendation, suggestedAmount } = req.body as {
        monthKey?: string;
        productionRecommendation?: string;
        suggestedAmount?: number | null;
      };

      if (!isValidMonthKey(monthKey)) {
        res.status(400).json({ error: 'يرجى تحديد الشهر بصيغة YYYY-MM' });
        return;
      }

      if (!productionRecommendation?.trim()) {
        res.status(400).json({ error: 'يرجى كتابة توصية ومبرر ترشيح الموظف للحافز' });
        return;
      }

      const emp = await db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
      if (!emp) {
        res.status(404).json({ error: 'الموظف غير موجود' });
        return;
      }

      const existing = await db
        .prepare(`SELECT * FROM employee_incentives WHERE month_key = ? AND employee_id = ?`)
        .get(monthKey.trim(), employeeId) as any;

      if (existing?.workflow_status === 'final_approved') {
        res.status(409).json({ error: 'تم اعتماد الحافز نهائيًا لهذا الموظف في هذا الشهر مسبقًا' });
        return;
      }

      const parsedAmount =
        suggestedAmount !== undefined && suggestedAmount !== null && Number.isFinite(Number(suggestedAmount))
          ? Math.max(0, Number(suggestedAmount))
          : null;

      let incentiveId: number;
      if (existing) {
        await db.prepare(
          `UPDATE employee_incentives SET
            department_id = ?, workflow_status = 'nominated_by_production',
            production_recommendation = ?, suggested_amount = ?,
            nominated_by_user_id = ?, nominated_by_name = ?, nominated_at = datetime('now'),
            hr_decision = 'pending', updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          emp.department_id,
          productionRecommendation.trim(),
          parsedAmount,
          user.id,
          user.fullName,
          existing.id
        );
        incentiveId = existing.id;
      } else {
        const info = await db
          .prepare(
            `INSERT INTO employee_incentives (
              month_key, employee_id, department_id, workflow_status,
              production_recommendation, suggested_amount,
              nominated_by_user_id, nominated_by_name, nominated_at, hr_decision
            ) VALUES (?, ?, ?, 'nominated_by_production', ?, ?, ?, ?, datetime('now'), 'pending')`
          )
          .run(
            monthKey.trim(),
            employeeId,
            emp.department_id,
            productionRecommendation.trim(),
            parsedAmount,
            user.id,
            user.fullName
          );
        incentiveId = Number(info.lastInsertRowid);
      }

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'NOMINATE_EMPLOYEE_INCENTIVE',
        entityType: 'employee_incentive',
        entityId: incentiveId,
        details: `ترشيح الموظف ${emp.full_name} لحافز شهر ${monthKey.trim()} — بانتظار مراجعة الموارد البشرية`,
      });

      res.json({ ok: true, id: incentiveId, workflowStatus: 'nominated_by_production' });
    })
  );

  employeeRouter.post(
    '/employee-incentives/:id/hr-review',
    requireAuth,
    requireRolePg('hr', 'admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const incentiveId = Number(req.params.id);
      const { decision, hrNotes } = req.body as {
        decision?: 'verified' | 'returned';
        hrNotes?: string;
      };

      if (!decision || !['verified', 'returned'].includes(decision)) {
        res.status(400).json({ error: 'يرجى تحديد قرار الموارد البشرية (مطابق/معتمد للمراجعة أو معاد)' });
        return;
      }

      const existing = await db.prepare(`SELECT * FROM employee_incentives WHERE id = ?`).get(incentiveId) as any;
      if (!existing) {
        res.status(404).json({ error: 'سجل الترشيح غير موجود؛ يجب الترشيح أولاً من مسؤول الإنتاج' });
        return;
      }

      if (existing.workflow_status === 'final_approved') {
        res.status(409).json({ error: 'تم اعتماد هذا الترشيح نهائيًا بالفعل' });
        return;
      }

      if (
        existing.workflow_status !== 'nominated_by_production' &&
        existing.workflow_status !== 'hr_returned'
      ) {
        res.status(400).json({ error: 'لا يمكن مراجعة هذا السجل من الموارد البشرية قبل ترشيحه من مسؤول الإنتاج' });
        return;
      }

      if (decision === 'returned' && !hrNotes?.trim()) {
        res.status(400).json({ error: 'يرجى توضيح ملاحظات الموارد البشرية عند إعادة الترشيح' });
        return;
      }

      const nextWorkflow: IncentiveWorkflowStatus =
        decision === 'verified' ? 'hr_approved' : 'hr_returned';

      await db.prepare(
        `UPDATE employee_incentives SET
          workflow_status = ?, hr_decision = ?, hr_notes = ?,
          hr_reviewed_by_user_id = ?, hr_reviewed_by_name = ?, hr_reviewed_at = datetime('now'),
          updated_at = datetime('now')
         WHERE id = ?`
      ).run(nextWorkflow, decision, hrNotes?.trim() || '', user.id, user.fullName, incentiveId);

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'HR_REVIEW_INCENTIVE',
        entityType: 'employee_incentive',
        entityId: incentiveId,
        details: `مراجعة الموارد البشرية للترشيح #${incentiveId}: ${decision} (${hrNotes?.trim() || 'بدون ملاحظات'})`,
      });

      res.json({ ok: true, workflowStatus: nextWorkflow });
    })
  );

  employeeRouter.post(
    '/employee-incentives/:id/final-decision',
    requireAuth,
    requireRolePg('admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const incentiveId = Number(req.params.id);
      const { decision, finalDecisionNotes, suggestedAmount } = req.body as {
        decision?: 'approved' | 'rejected';
        finalDecisionNotes?: string;
        suggestedAmount?: number | null;
      };

      if (!decision || !['approved', 'rejected'].includes(decision)) {
        res.status(400).json({ error: 'يرجى تحديد القرار النهائي (اعتماد أو رفض)' });
        return;
      }

      const existing = await db.prepare(`SELECT * FROM employee_incentives WHERE id = ?`).get(incentiveId) as any;
      if (!existing) {
        res.status(404).json({ error: 'سجل الترشيح غير موجود' });
        return;
      }

      if (existing.workflow_status === 'final_approved') {
        res.status(409).json({ error: 'تم اعتماد هذا الحافز نهائيًا مسبقًا ولا يمكن اعتماده مرتين' });
        return;
      }

      if (decision === 'approved' && existing.workflow_status !== 'hr_approved') {
        res.status(400).json({
          error: 'لا يمكن الاعتماد النهائي للحافز قبل ترشيح مسؤول الإنتاج واستكمال مراجعة الموارد البشرية',
        });
        return;
      }

      if (decision === 'rejected' && !finalDecisionNotes?.trim()) {
        res.status(400).json({ error: 'يرجى توضيح سبب رفض الحافز في الملاحظات النهائية' });
        return;
      }

      const nextWorkflow: IncentiveWorkflowStatus =
        decision === 'approved' ? 'final_approved' : 'final_rejected';
      const nextAmount =
        suggestedAmount !== undefined && suggestedAmount !== null && Number.isFinite(Number(suggestedAmount))
          ? Math.max(0, Number(suggestedAmount))
          : existing.suggested_amount;

      await db.prepare(
        `UPDATE employee_incentives SET
          workflow_status = ?, suggested_amount = ?, final_decision_notes = ?,
          final_decision_by_user_id = ?, final_decision_by_name = ?, final_decision_at = datetime('now'),
          updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        nextWorkflow,
        nextAmount,
        finalDecisionNotes?.trim() || '',
        user.id,
        user.fullName,
        incentiveId
      );

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'FINAL_INCENTIVE_DECISION',
        entityType: 'employee_incentive',
        entityId: incentiveId,
        details: `القرار النهائي للحافز #${incentiveId}: ${nextWorkflow}`,
      });

      res.json({ ok: true, workflowStatus: nextWorkflow });
    })
  );

  return employeeRouter;
}
