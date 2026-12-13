import express from 'express';
import {
  addDaysToIsoDate,
  calculateEmployeeEvaluationMetrics,
  classifyEmployeePercentage,
  computeEmployeePercentageComparison,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  EMPLOYEE_EVALUATION_CRITERIA,
  getComparisonPeriods,
  round2,
} from '../shared/calculations.js';
import type {
  EmployeeAttendanceStatus,
  EmployeeStatus,
  IncentiveWorkflowStatus,
  UserRole,
} from '../shared/types.js';
import {
  type AuthenticatedRequest,
  requireAuth,
  requireRole,
} from './auth.js';
import {
  db,
  getSystemSettings,
  nextEmployeeEvaluationNumber,
  writeAuditLog,
} from './db.js';

export const employeeRouter = express.Router();

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function resolveSupervisorIdForUser(
  supervisorId: number | null,
  userId?: number,
  fullName?: string
): number | null {
  if (supervisorId) return supervisorId;
  if (userId) {
    const byUser = db
      .prepare(`SELECT id FROM supervisors WHERE user_id = ? LIMIT 1`)
      .get(userId) as { id: number } | undefined;
    if (byUser?.id) return byUser.id;
  }
  if (fullName?.trim()) {
    const byName = db
      .prepare(`SELECT id FROM supervisors WHERE trim(display_name) = trim(?) LIMIT 1`)
      .get(fullName) as { id: number } | undefined;
    if (byName?.id) return byName.id;
  }
  return null;
}

function getAssignedDepartmentIdsForSupervisor(
  supervisorId: number | null,
  userId?: number,
  fullName?: string
): number[] {
  const resolvedId = resolveSupervisorIdForUser(supervisorId, userId, fullName);
  if (!resolvedId) return [];
  const rows = db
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

function loadEvaluationScoresMap(evalIds: number[]): Map<number, any[]> {
  const map = new Map<number, any[]>();
  if (evalIds.length === 0) return map;
  const placeholders = evalIds.map(() => '?').join(',');
  const rows = db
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    scores,
  };
}

// ============================================================================
// 1. Employee Directory & Lifecycle (Admin CRUD + Transfer + Suspend)
// ============================================================================

employeeRouter.get('/employees', requireAuth, (req: AuthenticatedRequest, res) => {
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
    const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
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

  const rows = db.prepare(sql).all(...params) as Array<any>;
  res.json({ employees: rows.map(mapEmployeeRow) });
});

employeeRouter.get('/employees/:id/history', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const employeeId = Number(req.params.id);

  const emp = db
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

  if (user.role === 'supervisor') {
    const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
    if (
      !resolvedSupId ||
      !assigned.includes(emp.department_id) ||
      Number(emp.effective_supervisor_id) !== Number(resolvedSupId)
    ) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على سجل موظف خارج أقسامك أو إشرافك' });
      return;
    }
  }

  const transfers = db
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
       WHERE t.employee_id = ?
       ORDER BY t.id DESC`
    )
    .all(employeeId) as Array<any>;

  const evaluations = db
    .prepare(
      `SELECT * FROM employee_evaluations WHERE employee_id = ? ORDER BY work_date DESC, id DESC LIMIT 30`
    )
    .all(employeeId) as Array<any>;
  const scoresMap = loadEvaluationScoresMap(evaluations.map((e) => e.id));

  const attendance = db
    .prepare(
      `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
       FROM employee_attendance a
       JOIN departments d ON d.id = a.department_id
       LEFT JOIN supervisors s ON s.id = a.supervisor_id
       WHERE a.employee_id = ?
       ORDER BY a.work_date DESC, a.id DESC LIMIT 30`
    )
    .all(employeeId) as Array<any>;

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
  });
});

employeeRouter.post('/employees', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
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

  const dept = db
    .prepare(
      `SELECT d.id, d.name, ds.supervisor_id
       FROM departments d
       LEFT JOIN department_supervisors ds ON ds.department_id = d.id
       WHERE d.id = ?`
    )
    .get(Number(departmentId)) as { id: number; name: string; supervisor_id: number | null } | undefined;

  if (!dept) {
    res.status(400).json({ error: 'القسم المحدد غير موجود' });
    return;
  }

  const resolvedSupId = supervisorId ? Number(supervisorId) : dept.supervisor_id ?? null;
  if (resolvedSupId) {
    const supExists = db.prepare(`SELECT id FROM supervisors WHERE id = ?`).get(resolvedSupId);
    if (!supExists) {
      res.status(400).json({ error: 'المشرف المحدد غير موجود' });
      return;
    }
  }

  const nextStatus: EmployeeStatus =
    status && ['active', 'suspended', 'transferred'].includes(status) ? status : 'active';
  const shiftVal = fixedShift?.trim() || 'الوردية الصباحية';

  try {
    const info = db
      .prepare(
        `INSERT INTO employees (
          employee_code, full_name, department_id, supervisor_id, fixed_shift, status, start_date, notes, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        employeeCode.trim(),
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
    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CREATE_EMPLOYEE',
      entityType: 'employee',
      entityId: createdId,
      details: `إضافة الموظف ${fullName.trim()} (${employeeCode.trim()}) في قسم ${dept.name}`,
    });

    const created = db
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
});

employeeRouter.put('/employees/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const employeeId = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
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

  const nextCode = employeeCode?.trim() || existing.employee_code;
  const nextName = fullName?.trim() || existing.full_name;
  const nextDeptId = departmentId ? Number(departmentId) : existing.department_id;
  const nextShift = fixedShift?.trim() || existing.fixed_shift;
  const nextStatus: EmployeeStatus =
    status && ['active', 'suspended', 'transferred'].includes(status) ? status : existing.status;
  const nextStartDate = isValidIsoDate(startDate) ? startDate.trim() : existing.start_date;
  const nextNotes = notes !== undefined ? notes.trim() : existing.notes;

  const dept = db
    .prepare(
      `SELECT d.id, d.name, ds.supervisor_id
       FROM departments d
       LEFT JOIN department_supervisors ds ON ds.department_id = d.id
       WHERE d.id = ?`
    )
    .get(nextDeptId) as { id: number; name: string; supervisor_id: number | null } | undefined;

  if (!dept) {
    res.status(400).json({ error: 'القسم المحدد غير موجود' });
    return;
  }

  const nextSupId =
    supervisorId !== undefined
      ? supervisorId
        ? Number(supervisorId)
        : dept.supervisor_id ?? null
      : existing.department_id !== nextDeptId
        ? dept.supervisor_id ?? existing.supervisor_id
        : existing.supervisor_id;

  try {
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE employees SET
          employee_code = ?, full_name = ?, department_id = ?, supervisor_id = ?,
          fixed_shift = ?, status = ?, start_date = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(nextCode, nextName, nextDeptId, nextSupId, nextShift, nextStatus, nextStartDate, nextNotes, employeeId);

      if (existing.department_id !== nextDeptId) {
        db.prepare(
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
          todayDateStr(),
          'تحديث قسم الموظف من شاشة بيانات الموظفين',
          user.id,
          user.fullName
        );
      }
    });
    tx();

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'UPDATE_EMPLOYEE',
      entityType: 'employee',
      entityId: employeeId,
      details: `تعديل بيانات الموظف ${nextName} (${nextCode}) - الحالة: ${nextStatus}`,
    });

    const updated = db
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
});

employeeRouter.post('/employees/:id/transfer', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const employeeId = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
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

  const targetDept = db
    .prepare(
      `SELECT d.id, d.name, ds.supervisor_id
       FROM departments d
       LEFT JOIN department_supervisors ds ON ds.department_id = d.id
       WHERE d.id = ?`
    )
    .get(Number(toDepartmentId)) as { id: number; name: string; supervisor_id: number | null } | undefined;

  if (!targetDept) {
    res.status(400).json({ error: 'القسم المستهدف غير موجود' });
    return;
  }

  const resolvedSupId = toSupervisorId ? Number(toSupervisorId) : targetDept.supervisor_id ?? null;
  const effDate = isValidIsoDate(transferDate) ? transferDate.trim() : todayDateStr();
  const nextStatus: EmployeeStatus = markStatusAsTransferred ? 'transferred' : 'active';

  const tx = db.transaction(() => {
    db.prepare(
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

    db.prepare(
      `UPDATE employees SET department_id = ?, supervisor_id = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(targetDept.id, resolvedSupId, nextStatus, employeeId);
  });
  tx();

  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: 'TRANSFER_EMPLOYEE',
    entityType: 'employee',
    entityId: employeeId,
    details: `نقل الموظف ${existing.full_name} إلى قسم ${targetDept.name} (${reason?.trim() || 'نقل تشغيلي'})`,
  });

  const updated = db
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
});

employeeRouter.patch('/employees/:id/status', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const employeeId = Number(req.params.id);
  const { status } = req.body as { status?: EmployeeStatus };

  if (!status || !['active', 'suspended', 'transferred'].includes(status)) {
    res.status(400).json({ error: 'حالة الموظف غير صالحة' });
    return;
  }

  const existing = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
  if (!existing) {
    res.status(404).json({ error: 'الموظف غير موجود' });
    return;
  }

  db.prepare(`UPDATE employees SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, employeeId);

  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: 'CHANGE_EMPLOYEE_STATUS',
    entityType: 'employee',
    entityId: employeeId,
    details: `تغيير حالة الموظف ${existing.full_name} إلى ${status} دون حذف السجلات السابقة`,
  });

  res.json({ ok: true, status });
});

// ============================================================================
// 2. Daily Employee Evaluation Board, Submission & Revision History
// ============================================================================

employeeRouter.get('/employee-evaluations/daily-board', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { departmentId, date } = req.query as { departmentId?: string; date?: string };
  const workDate = isValidIsoDate(date) ? date.trim() : todayDateStr();

  const assignedIds =
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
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
  const departments = db.prepare(deptSql).all(...deptParams) as Array<any>;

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
        evaluatedCount: 0,
        pendingCount: 0,
      },
    });
    return;
  }

  // Contextual department evaluation status (kept strictly separate from employee averages)
  const deptReport = db
    .prepare(
      `SELECT id, report_number, status, overall_score, overall_percentage
       FROM reports
       WHERE department_id = ? AND evaluation_date = ? AND status != 'draft'
       ORDER BY id DESC LIMIT 1`
    )
    .get(selectedDept.id, workDate) as any;

  const resolvedSupId =
    user.role === 'supervisor'
      ? resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName)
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
      empBoardSql += ` AND COALESCE(e.supervisor_id, ds.supervisor_id) = ?`;
      empBoardParams.push(resolvedSupId);
    }
  }
  empBoardSql += ` ORDER BY e.full_name ASC`;

  const employees = db.prepare(empBoardSql).all(...empBoardParams) as Array<any>;

  const empIds = employees.map((e) => e.id);
  const attMap = new Map<number, any>();
  const evalMap = new Map<number, any>();

  if (empIds.length > 0) {
    const placeholders = empIds.map(() => '?').join(',');
    const attRows = db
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

    const evalRows = db
      .prepare(
        `SELECT * FROM employee_evaluations
         WHERE work_date = ? AND employee_id IN (${placeholders})`
      )
      .all(workDate, ...empIds) as Array<any>;
    const scoresMap = loadEvaluationScoresMap(evalRows.map((ev) => ev.id));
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
      evaluatedCount,
      pendingCount,
    },
  });
});

employeeRouter.post(
  '/employee-evaluations',
  requireAuth,
  requireRole('admin', 'production_manager', 'supervisor'),
  (req: AuthenticatedRequest, res) => {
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

    const validAttendanceStatuses: EmployeeAttendanceStatus[] = [
      'present',
      'absent',
      'on_leave',
      'excused_absence',
      'unexcused_absence',
    ];
    if (!attendanceStatus || !validAttendanceStatuses.includes(attendanceStatus)) {
      res.status(400).json({ error: 'يرجى تحديد حالة الحضور اليومية للموظف' });
      return;
    }

    const emp = db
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
      .get(Number(employeeId)) as any;

    if (!emp) {
      res.status(404).json({ error: 'الموظف غير موجود' });
      return;
    }

    if (user.role === 'supervisor') {
      const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
      const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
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

    const cleanDate = workDate.trim();
    const existingAtt = db
      .prepare(`SELECT id FROM employee_attendance WHERE employee_id = ? AND work_date = ?`)
      .get(emp.id, cleanDate);
    const existingEval = db
      .prepare(`SELECT id FROM employee_evaluations WHERE employee_id = ? AND work_date = ?`)
      .get(emp.id, cleanDate);

    if (existingAtt || existingEval) {
      res.status(409).json({
        error: 'تم تسجيل حضور أو تقييم هذا الموظف مسبقًا في نفس تاريخ العمل؛ لا يسمح بالتكرار',
        code: 'DUPLICATE_EMPLOYEE_EVALUATION',
      });
      return;
    }

    // Non-present: save independent attendance record ONLY, NEVER create a 0 score evaluation
    if (attendanceStatus !== 'present') {
      if (
        (attendanceStatus === 'excused_absence' || attendanceStatus === 'on_leave') &&
        !absenceReason?.trim()
      ) {
        res.status(400).json({ error: 'يرجى توضيح سبب الغياب بعذر أو الإجازة' });
        return;
      }

      const info = db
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
      const savedAtt = db
        .prepare(
          `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
           FROM employee_attendance a
           JOIN departments d ON d.id = a.department_id
           LEFT JOIN supervisors s ON s.id = a.supervisor_id
           WHERE a.id = ?`
        )
        .get(attId) as any;

      writeAuditLog({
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

    // Present: require all 6 fixed T/F criteria
    if (!Array.isArray(scores) || scores.length !== EMPLOYEE_EVALUATION_CRITERIA.length) {
      res.status(400).json({ error: 'يجب استكمال تقييم جميع المعايير الستة للموظف الحاضر' });
      return;
    }

    const scoreMap = new Map<number, { passed: boolean; reason: string }>();
    for (const item of scores) {
      if (typeof item?.passed !== 'boolean') {
        res.status(400).json({ error: 'لكل معيار خياران فقط: صح أو خطأ' });
        return;
      }
      const cleanReason = typeof item.reason === 'string' ? item.reason.trim() : '';
      if (!item.passed && !cleanReason) {
        const critDef = EMPLOYEE_EVALUATION_CRITERIA.find((c) => c.id === Number(item.criterionId));
        res.status(400).json({
          error: `يرجى كتابة سبب اختيار «خطأ» في معيار: ${critDef?.title || item.criterionId}`,
        });
        return;
      }
      scoreMap.set(Number(item.criterionId), { passed: item.passed, reason: cleanReason });
    }

    const orderedScores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
      const entry = scoreMap.get(c.id);
      if (!entry) {
        throw new Error(`المعيار المطلوب (${c.title}) مفقود`);
      }
      return {
        criterionId: c.id,
        criterionTitle: c.title,
        sortOrder: c.sortOrder,
        passed: entry.passed,
        reason: entry.passed ? entry.reason : entry.reason,
      };
    });

    const settings = getSystemSettings();
    const metrics = calculateEmployeeEvaluationMetrics(
      orderedScores.map((s) => s.passed),
      settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
    );

    const tx = db.transaction(() => {
      const attInfo = db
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
      const evalNumber = nextEmployeeEvaluationNumber();

      const evalInfo = db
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
        insertScore.run(evalId, s.criterionId, s.criterionTitle, s.sortOrder, s.passed ? 1 : 0, s.reason);
      }

      return { attId, evalId, evalNumber };
    });

    const created = tx();

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CREATE_EMPLOYEE_EVALUATION',
      entityType: 'employee_evaluation',
      entityId: created.evalNumber,
      details: `تقييم الموظف ${emp.full_name} بتاريخ ${cleanDate}: ${metrics.totalPoints}/6 (${metrics.percentage}%) - ${metrics.ratingLabel}`,
    });

    const savedAtt = db
      .prepare(
        `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
         FROM employee_attendance a
         JOIN departments d ON d.id = a.department_id
         LEFT JOIN supervisors s ON s.id = a.supervisor_id
         WHERE a.id = ?`
      )
      .get(created.attId) as any;
    const savedEval = db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(created.evalId) as any;
    const scoresMap = loadEvaluationScoresMap([created.evalId]);

    res.status(201).json({
      mode: 'evaluated',
      attendance: mapAttendanceRow(savedAtt),
      evaluation: mapEvaluationRow(savedEval, scoresMap.get(created.evalId) || []),
    });
  }
);

employeeRouter.put(
  '/employee-evaluations/:id',
  requireAuth,
  requireRole('admin', 'production_manager', 'supervisor'),
  (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const evalId = Number(req.params.id);
    const existing = db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(evalId) as any;
    if (!existing) {
      res.status(404).json({ error: 'التقييم غير موجود' });
      return;
    }

    if (user.role === 'supervisor') {
      const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
      const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      const empOwner = db
        .prepare(
          `SELECT e.department_id, COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id
           FROM employees e
           LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
           WHERE e.id = ?`
        )
        .get(existing.employee_id) as { department_id: number; effective_supervisor_id: number | null } | undefined;
      const effSupId = existing.supervisor_id ?? empOwner?.effective_supervisor_id ?? null;
      if (
        !resolvedSupId ||
        !assigned.includes(existing.department_id) ||
        Number(effSupId) !== Number(resolvedSupId)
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

    if (!Array.isArray(scores) || scores.length !== EMPLOYEE_EVALUATION_CRITERIA.length) {
      res.status(400).json({ error: 'يجب استكمال جميع المعايير الستة عند التعديل' });
      return;
    }

    const scoreMap = new Map<number, { passed: boolean; reason: string }>();
    for (const item of scores) {
      if (typeof item?.passed !== 'boolean') {
        res.status(400).json({ error: 'لكل معيار خياران فقط: صح أو خطأ' });
        return;
      }
      const cleanReason = typeof item.reason === 'string' ? item.reason.trim() : '';
      if (!item.passed && !cleanReason) {
        const critDef = EMPLOYEE_EVALUATION_CRITERIA.find((c) => c.id === Number(item.criterionId));
        res.status(400).json({
          error: `يرجى كتابة سبب اختيار «خطأ» في معيار: ${critDef?.title || item.criterionId}`,
        });
        return;
      }
      scoreMap.set(Number(item.criterionId), { passed: item.passed, reason: cleanReason });
    }

    const orderedScores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
      const entry = scoreMap.get(c.id)!;
      return {
        criterionId: c.id,
        criterionTitle: c.title,
        sortOrder: c.sortOrder,
        passed: entry.passed,
        reason: entry.reason,
      };
    });

    const settings = getSystemSettings();
    const metrics = calculateEmployeeEvaluationMetrics(
      orderedScores.map((s) => s.passed),
      settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
    );

    const oldScoresRows = db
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

    const tx = db.transaction(() => {
      db.prepare(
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

      db.prepare(`DELETE FROM employee_evaluation_scores WHERE evaluation_id = ?`).run(evalId);
      const ins = db.prepare(
        `INSERT INTO employee_evaluation_scores (
          evaluation_id, criterion_id, criterion_title, sort_order, passed, reason
        ) VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const s of orderedScores) {
        ins.run(evalId, s.criterionId, s.criterionTitle, s.sortOrder, s.passed ? 1 : 0, s.reason);
      }

      db.prepare(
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
    tx();

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CORRECT_EMPLOYEE_EVALUATION',
      entityType: 'employee_evaluation',
      entityId: existing.evaluation_number,
      details: `تصحيح تقييم ${existing.employee_name_snapshot} (${existing.work_date}): من ${existing.total_points}/6 إلى ${metrics.totalPoints}/6 — السبب: ${editReason.trim()}`,
    });

    const updated = db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(evalId) as any;
    const scoresMap = loadEvaluationScoresMap([evalId]);
    res.json({ evaluation: mapEvaluationRow(updated, scoresMap.get(evalId) || []) });
  }
);

employeeRouter.get('/employee-evaluations/:id/revisions', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const evalId = Number(req.params.id);
  const ev = db.prepare(`SELECT * FROM employee_evaluations WHERE id = ?`).get(evalId) as any;
  if (!ev) {
    res.status(404).json({ error: 'التقييم غير موجود' });
    return;
  }

  if (user.role === 'supervisor') {
    const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
    const empOwner = db
      .prepare(
        `SELECT COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id
         FROM employees e
         LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
         WHERE e.id = ?`
      )
      .get(ev.employee_id) as { effective_supervisor_id: number | null } | undefined;
    const effSupId = ev.supervisor_id ?? empOwner?.effective_supervisor_id ?? null;
    if (
      !resolvedSupId ||
      !assigned.includes(ev.department_id) ||
      Number(effSupId) !== Number(resolvedSupId)
    ) {
      res.status(403).json({ error: 'غير مصرح لك بعرض سجل تعديلات موظف خارج أقسامك أو إشرافك' });
      return;
    }
  }

  const rows = db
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
});

// ============================================================================
// 3. Employee Reports & Analytics (Daily, Weekly, Monthly - Excluding Absences)
// ============================================================================

employeeRouter.get('/employee-reports', requireAuth, (req: AuthenticatedRequest, res) => {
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

  const assignedIds =
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
      : null;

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
    const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
    if (departmentId && departmentId !== 'all') {
      const reqDeptNum = Number(departmentId);
      if (Number.isFinite(reqDeptNum) && reqDeptNum > 0 && !assignedIds.includes(reqDeptNum)) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على تقارير موظفي قسم غير مسند إليك' });
        return;
      }
    }
    if (employeeId && employeeId !== 'all') {
      const reqEmpNum = Number(employeeId);
      if (Number.isFinite(reqEmpNum) && reqEmpNum > 0) {
        const targetEmp = db
          .prepare(
            `SELECT e.department_id, COALESCE(e.supervisor_id, ds.supervisor_id) as effective_supervisor_id
             FROM employees e
             LEFT JOIN department_supervisors ds ON ds.department_id = e.department_id
             WHERE e.id = ?`
          )
          .get(reqEmpNum) as { department_id: number; effective_supervisor_id: number | null } | undefined;
        if (
          targetEmp &&
          (!resolvedSupId ||
            !assignedIds.includes(targetEmp.department_id) ||
            Number(targetEmp.effective_supervisor_id) !== Number(resolvedSupId))
        ) {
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
          dailyAveragePercentage: null,
        },
        dailyRows: [],
        weeklyRows: [],
        monthlyRows: [],
      });
      return;
    }
    empSql += ` AND e.department_id IN (${assignedIds.map(() => '?').join(',')}) AND COALESCE(e.supervisor_id, ds.supervisor_id) = ?`;
    empParams.push(...assignedIds, resolvedSupId);
  }

  if (departmentId && departmentId !== 'all') {
    const dNum = Number(departmentId);
    if (Number.isFinite(dNum) && dNum > 0) {
      empSql += ` AND e.department_id = ?`;
      empParams.push(dNum);
    }
  }

  if (employeeId && employeeId !== 'all') {
    const eNum = Number(employeeId);
    if (Number.isFinite(eNum) && eNum > 0) {
      empSql += ` AND e.id = ?`;
      empParams.push(eNum);
    }
  }

  empSql += ` ORDER BY d.id ASC, e.full_name ASC`;
  const employees = db.prepare(empSql).all(...empParams) as Array<any>;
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
        dailyAveragePercentage: null,
      },
      dailyRows: [],
      weeklyRows: [],
      monthlyRows: [],
    });
    return;
  }

  const placeholders = empIds.map(() => '?').join(',');
  const minLookback = mPrevStart < wPrevStart ? mPrevStart : wPrevStart;

  const attRows = db
    .prepare(
      `SELECT a.*, d.name as department_name, s.display_name as supervisor_name
       FROM employee_attendance a
       JOIN departments d ON d.id = a.department_id
       LEFT JOIN supervisors s ON s.id = a.supervisor_id
       WHERE a.employee_id IN (${placeholders}) AND a.work_date >= ? AND a.work_date <= ?
       ORDER BY a.work_date DESC`
    )
    .all(...empIds, minLookback, targetDate) as Array<any>;

  const evalRows = db
    .prepare(
      `SELECT * FROM employee_evaluations
       WHERE employee_id IN (${placeholders}) AND work_date >= ? AND work_date <= ?
       ORDER BY work_date DESC`
    )
    .all(...empIds, minLookback, targetDate) as Array<any>;

  const scoresMap = loadEvaluationScoresMap(evalRows.map((ev) => ev.id));
  const settings = getSystemSettings();
  const thresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

  // Daily rows (for targetDate)
  const dailyRows = employees
    .map((emp) => {
      const att = attRows.find((a) => a.employee_id === emp.id && a.work_date === targetDate);
      const ev = evalRows.find((e) => e.employee_id === emp.id && e.work_date === targetDate);
      if (!att && !ev && emp.status !== 'active') return null;
      return {
        employee: mapEmployeeRow(emp),
        attendance: att ? mapAttendanceRow(att) : null,
        evaluation: ev ? mapEvaluationRow(ev, scoresMap.get(ev.id) || []) : null,
      };
    })
    .filter(Boolean);

  const dailyEvaluated = dailyRows.filter((r: any) => r.evaluation !== null);
  const dailyPresentCount = dailyRows.filter(
    (r: any) => r.attendance?.attendanceStatus === 'present'
  ).length;
  const dailyAbsentOrLeaveCount = dailyRows.filter(
    (r: any) => r.attendance && r.attendance.attendanceStatus !== 'present'
  ).length;
  const dailyAveragePercentage =
    dailyEvaluated.length > 0
      ? round2(
          dailyEvaluated.reduce((s: number, r: any) => s + Number(r.evaluation.percentage), 0) /
            dailyEvaluated.length
        )
      : null;

  // Weekly rows (7d vs previous 7d)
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
      if (curAtt.length === 0 && curEvals.length === 0 && prevEvals.length === 0 && emp.status !== 'active') {
        return null;
      }

      const presentDays = curAtt.filter((a) => a.attendance_status === 'present').length;
      const leaveDays = curAtt.filter((a) => a.attendance_status === 'on_leave').length;
      const absentDays = curAtt.filter((a) =>
        ['absent', 'excused_absence', 'unexcused_absence'].includes(a.attendance_status)
      ).length;

      const cmp = computeEmployeePercentageComparison(
        curEvals.map((e) => Number(e.percentage)),
        prevEvals.map((e) => Number(e.percentage))
      );

      const avgPoints =
        curEvals.length > 0
          ? round2(curEvals.reduce((s, e) => s + Number(e.total_points), 0) / curEvals.length)
          : null;
      const totalCorrect = curEvals.reduce((s, e) => s + Number(e.correct_count), 0);
      const totalIncorrect = curEvals.reduce((s, e) => s + Number(e.incorrect_count), 0);
      const rating =
        cmp.currentAverage !== null ? classifyEmployeePercentage(cmp.currentAverage, thresholds) : null;

      return {
        employee: mapEmployeeRow(emp),
        evaluatedDaysCount: curEvals.length,
        previousEvaluatedDaysCount: prevEvals.length,
        presentDaysCount: presentDays,
        absentDaysCount: absentDays,
        leaveDaysCount: leaveDays,
        totalCorrect,
        totalIncorrect,
        averagePoints: avgPoints,
        averagePercentage: cmp.currentAverage,
        previousAveragePercentage: cmp.previousAverage,
        deltaPercentage: cmp.deltaPercentage,
        trendStatus: cmp.trendStatus,
        trendLabel: cmp.trendLabel,
        ratingLabel: rating?.label || null,
        ratingColor: rating?.color || null,
        fairnessContext:
          curEvals.length > 0
            ? `احتُسب المتوسط على ${curEvals.length} يوم تقييم فعلي${absentDays + leaveDays > 0 ? ` (استُبعد ${absentDays + leaveDays} غياب/إجازة)` : ''}`
            : 'لا توجد تقييمات في هذا الأسبوع',
      };
    })
    .filter(Boolean);

  // Monthly rows (30d vs previous 30d + criteria strengths/weaknesses)
  const monthlyRows = employees
    .map((emp) => {
      const curAtt = attRows.filter(
        (a) => a.employee_id === emp.id && a.work_date >= mCurStart && a.work_date <= targetDate
      );
      const curEvals = evalRows.filter(
        (e) => e.employee_id === emp.id && e.work_date >= mCurStart && e.work_date <= targetDate
      );
      const prevEvals = evalRows.filter(
        (e) => e.employee_id === emp.id && e.work_date >= mPrevStart && e.work_date <= mPrevEnd
      );
      if (curAtt.length === 0 && curEvals.length === 0 && prevEvals.length === 0 && emp.status !== 'active') {
        return null;
      }

      const presentDays = curAtt.filter((a) => a.attendance_status === 'present').length;
      const leaveDays = curAtt.filter((a) => a.attendance_status === 'on_leave').length;
      const absentDays = curAtt.filter((a) =>
        ['absent', 'excused_absence', 'unexcused_absence'].includes(a.attendance_status)
      ).length;
      const totalRecordedDays = curAtt.length;
      const attendanceRegularityPct =
        totalRecordedDays > 0 ? round2((presentDays / totalRecordedDays) * 100) : null;

      const cmp = computeEmployeePercentageComparison(
        curEvals.map((e) => Number(e.percentage)),
        prevEvals.map((e) => Number(e.percentage))
      );
      const avgPoints =
        curEvals.length > 0
          ? round2(curEvals.reduce((s, e) => s + Number(e.total_points), 0) / curEvals.length)
          : null;
      const rating =
        cmp.currentAverage !== null ? classifyEmployeePercentage(cmp.currentAverage, thresholds) : null;

      // Aggregate per-criterion pass rates
      const critStats = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
        let total = 0;
        let passed = 0;
        for (const ev of curEvals) {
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
        evaluatedDaysCount: curEvals.length,
        previousEvaluatedDaysCount: prevEvals.length,
        presentDaysCount: presentDays,
        absentDaysCount: absentDays,
        leaveDaysCount: leaveDays,
        attendanceRegularityPct,
        averagePoints: avgPoints,
        averagePercentage: cmp.currentAverage,
        previousAveragePercentage: cmp.previousAverage,
        deltaPercentage: cmp.deltaPercentage,
        trendStatus: cmp.trendStatus,
        trendLabel: cmp.trendLabel,
        ratingLabel: rating?.label || null,
        ratingColor: rating?.color || null,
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
      dailyEvaluatedCount: dailyEvaluated.length,
      dailyPresentCount,
      dailyAbsentOrLeaveCount,
      dailyAveragePercentage,
    },
    dailyRows,
    weeklyRows,
    monthlyRows,
  });
});

// ============================================================================
// 4. Incentives Nomination Workflow (PM Nominate -> HR Verify -> Admin Approve)
// ============================================================================

employeeRouter.get(
  '/employee-incentives',
  requireAuth,
  requireRole('admin', 'production_manager', 'hr'),
  (req: AuthenticatedRequest, res) => {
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
    const employees = db.prepare(empSql).all(...params) as Array<any>;

    const evals = db
      .prepare(
        `SELECT * FROM employee_evaluations WHERE work_date >= ? AND work_date <= ?`
      )
      .all(startDate, endDate) as Array<any>;

    const atts = db
      .prepare(
        `SELECT * FROM employee_attendance WHERE work_date >= ? AND work_date <= ?`
      )
      .all(startDate, endDate) as Array<any>;

    const incentiveRows = db
      .prepare(`SELECT * FROM employee_incentives WHERE month_key = ?`)
      .all(monthKey) as Array<any>;
    const incMap = new Map<number, any>(incentiveRows.map((r) => [r.employee_id, r]));

    const settings = getSystemSettings();
    const thresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

    const records = employees
      .map((emp) => {
        const empEvals = evals.filter((e) => e.employee_id === emp.id);
        const empAtts = atts.filter((a) => a.employee_id === emp.id);
        const inc = incMap.get(emp.id);
        if (emp.status !== 'active' && empEvals.length === 0 && !inc) {
          return null;
        }

        const presentDaysCount = empAtts.filter((a) => a.attendance_status === 'present').length;
        const leaveDaysCount = empAtts.filter((a) => a.attendance_status === 'on_leave').length;
        const absentDaysCount = empAtts.filter((a) =>
          ['absent', 'excused_absence', 'unexcused_absence'].includes(a.attendance_status)
        ).length;

        const monthlyAveragePercentage =
          empEvals.length > 0
            ? round2(empEvals.reduce((s, e) => s + Number(e.percentage), 0) / empEvals.length)
            : null;
        const monthlyAveragePoints =
          empEvals.length > 0
            ? round2(empEvals.reduce((s, e) => s + Number(e.total_points), 0) / empEvals.length)
            : null;
        const rating =
          monthlyAveragePercentage !== null
            ? classifyEmployeePercentage(monthlyAveragePercentage, thresholds)
            : null;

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
          evaluatedDaysCount: empEvals.length,
          presentDaysCount,
          absentDaysCount,
          leaveDaysCount,
          monthlyAveragePercentage,
          monthlyAveragePoints,
          ratingLabel: rating?.label || null,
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
  }
);

employeeRouter.post(
  '/employee-incentives/:employeeId/nominate',
  requireAuth,
  requireRole('production_manager', 'admin'),
  (req: AuthenticatedRequest, res) => {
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

    const emp = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(employeeId) as any;
    if (!emp) {
      res.status(404).json({ error: 'الموظف غير موجود' });
      return;
    }

    const existing = db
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
      db.prepare(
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
      const info = db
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

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'NOMINATE_EMPLOYEE_INCENTIVE',
      entityType: 'employee_incentive',
      entityId: incentiveId,
      details: `ترشيح الموظف ${emp.full_name} لحافز شهر ${monthKey.trim()} — بانتظار مراجعة الموارد البشرية`,
    });

    res.json({ ok: true, id: incentiveId, workflowStatus: 'nominated_by_production' });
  }
);

employeeRouter.post(
  '/employee-incentives/:id/hr-review',
  requireAuth,
  requireRole('hr', 'admin'),
  (req: AuthenticatedRequest, res) => {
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

    const existing = db.prepare(`SELECT * FROM employee_incentives WHERE id = ?`).get(incentiveId) as any;
    if (!existing) {
      res.status(404).json({ error: 'سجل الترشيح غير موجود؛ يجب الترشيح أولاً من مسؤول الإنتاج' });
      return;
    }

    if (existing.workflow_status === 'final_approved') {
      res.status(409).json({ error: 'تم اعتماد هذا الترشيح نهائيًا بالفعل' });
      return;
    }

    if (decision === 'returned' && !hrNotes?.trim()) {
      res.status(400).json({ error: 'يرجى توضيح ملاحظات الموارد البشرية عند إعادة الترشيح' });
      return;
    }

    const nextWorkflow: IncentiveWorkflowStatus =
      decision === 'verified' ? 'hr_approved' : 'hr_returned';

    db.prepare(
      `UPDATE employee_incentives SET
        workflow_status = ?, hr_decision = ?, hr_notes = ?,
        hr_reviewed_by_user_id = ?, hr_reviewed_by_name = ?, hr_reviewed_at = datetime('now'),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextWorkflow, decision, hrNotes?.trim() || '', user.id, user.fullName, incentiveId);

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'HR_REVIEW_INCENTIVE',
      entityType: 'employee_incentive',
      entityId: incentiveId,
      details: `مراجعة الموارد البشرية للترشيح #${incentiveId}: ${decision} (${hrNotes?.trim() || 'بدون ملاحظات'})`,
    });

    res.json({ ok: true, workflowStatus: nextWorkflow });
  }
);

employeeRouter.post(
  '/employee-incentives/:id/final-decision',
  requireAuth,
  requireRole('admin'),
  (req: AuthenticatedRequest, res) => {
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

    const existing = db.prepare(`SELECT * FROM employee_incentives WHERE id = ?`).get(incentiveId) as any;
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

    db.prepare(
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

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'FINAL_INCENTIVE_DECISION',
      entityType: 'employee_incentive',
      entityId: incentiveId,
      details: `القرار النهائي للحافز #${incentiveId}: ${nextWorkflow}`,
    });

    res.json({ ok: true, workflowStatus: nextWorkflow });
  }
);
