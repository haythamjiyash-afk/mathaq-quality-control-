import express from 'express';
import { calculateEvaluationMetrics, round2 } from '../shared/calculations.js';
import type {
  CorrectiveActionStatus,
  ReportStatus,
  ShiftType,
  SystemSettings,
  UserRole,
} from '../shared/types.js';
import {
  type AuthenticatedRequest,
  clearSessionCookie,
  createSessionForUser,
  hashPassword,
  isSystemBootstrapped,
  requireAuth,
  requireRole,
  setSessionCookie,
  verifyPassword,
} from './auth.js';
import {
  db,
  getSystemSettings,
  nextActionCode,
  nextReportNumber,
  writeAuditLog,
} from './db.js';

export const apiRouter = express.Router();

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function getAssignedDepartmentIdsForSupervisor(supervisorId: number | null): number[] {
  if (!supervisorId) return [];
  const rows = db
    .prepare(`SELECT department_id FROM department_supervisors WHERE supervisor_id = ?`)
    .all(supervisorId) as Array<{ department_id: number }>;
  return rows.map((r) => r.department_id);
}

function findDuplicateSubmittedEvaluation(params: {
  departmentId: number;
  evaluationDate: string;
  shift?: ShiftType;
  excludeReportId?: number;
}): {
  id: number;
  reportNumber: string;
  evaluationDate: string;
  shift: ShiftType;
  supervisorName: string;
  evaluationTime: string;
} | null {
  const sql = params.excludeReportId
    ? `SELECT id, report_number, evaluation_date, shift, supervisor_name_snapshot, evaluation_time
       FROM reports
       WHERE department_id = ?
         AND evaluation_date = ?
         AND status != 'draft'
         AND id != ?
       ORDER BY id DESC
       LIMIT 1`
    : `SELECT id, report_number, evaluation_date, shift, supervisor_name_snapshot, evaluation_time
       FROM reports
       WHERE department_id = ?
         AND evaluation_date = ?
         AND status != 'draft'
       ORDER BY id DESC
       LIMIT 1`;

  const row = (
    params.excludeReportId
      ? db
          .prepare(sql)
          .get(params.departmentId, params.evaluationDate, params.excludeReportId)
      : db.prepare(sql).get(params.departmentId, params.evaluationDate)
  ) as
    | {
        id: number;
        report_number: string;
        evaluation_date: string;
        shift: ShiftType;
        supervisor_name_snapshot: string;
        evaluation_time: string;
      }
    | undefined;

  if (!row) return null;

  return {
    id: row.id,
    reportNumber: row.report_number,
    evaluationDate: row.evaluation_date,
    shift: 'single',
    supervisorName: row.supervisor_name_snapshot || '',
    evaluationTime: row.evaluation_time || '',
  };
}

// ============================================================================
// Health & Auth Routes
// ============================================================================

apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

apiRouter.get('/auth/status', (_req, res) => {
  const bootstrapped = isSystemBootstrapped();
  const accounts = db
    .prepare(
      `SELECT username, full_name as fullName, role FROM users WHERE is_active = 1 ORDER BY
       CASE role WHEN 'admin' THEN 1 WHEN 'production_manager' THEN 2 ELSE 3 END, id ASC`
    )
    .all() as Array<{ username: string; fullName: string; role: UserRole }>;
  res.json({ bootstrapped, accounts });
});

apiRouter.post('/auth/bootstrap', (req, res) => {
  if (isSystemBootstrapped()) {
    res.status(409).json({ error: 'تم تفعيل النظام مسبقًا. يرجى تسجيل الدخول.' });
    return;
  }

  const { adminPassword, teamPassword } = req.body as {
    adminPassword?: string;
    teamPassword?: string;
  };

  if (!adminPassword || adminPassword.trim().length < 6) {
    res.status(400).json({ error: 'يجب أن تكون كلمة مرور مدير النظام 6 أحرف على الأقل' });
    return;
  }

  const effectiveTeamPassword =
    teamPassword && teamPassword.trim().length >= 6 ? teamPassword.trim() : adminPassword.trim();

  const adminCreds = hashPassword(adminPassword.trim());
  const teamCreds = hashPassword(effectiveTeamPassword);

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE role = 'admin'`
    ).run(adminCreds.hash, adminCreds.salt);

    db.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE role != 'admin'`
    ).run(teamCreds.hash, teamCreds.salt);
  });
  tx();

  const adminUser = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.is_active, s.id as supervisor_id
       FROM users u LEFT JOIN supervisors s ON s.user_id = u.id
       WHERE u.role = 'admin' LIMIT 1`
    )
    .get() as {
    id: number;
    username: string;
    full_name: string;
    role: UserRole;
    is_active: number;
    supervisor_id: number | null;
  };

  const session = createSessionForUser(adminUser.id);
  setSessionCookie(res, session.rawToken);

  writeAuditLog({
    userId: adminUser.id,
    userName: adminUser.full_name,
    userRole: adminUser.role,
    action: 'BOOTSTRAP_SYSTEM',
    entityType: 'system',
    entityId: 'init',
    details: 'تم إعداد وتفعيل كلمات المرور الأولية للنظام',
  });

  res.json({
    token: session.rawToken,
    user: {
      id: adminUser.id,
      username: adminUser.username,
      fullName: adminUser.full_name,
      role: adminUser.role,
      supervisorId: adminUser.supervisor_id ?? null,
      isActive: Boolean(adminUser.is_active),
    },
  });
});

apiRouter.post('/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
    return;
  }

  const userRow = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.password_hash, u.password_salt, u.is_active, s.id as supervisor_id
       FROM users u LEFT JOIN supervisors s ON s.user_id = u.id
       WHERE u.username = ?`
    )
    .get(username.trim()) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        password_hash: string;
        password_salt: string;
        is_active: number;
        supervisor_id: number | null;
      }
    | undefined;

  if (!userRow) {
    res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    return;
  }

  if (!userRow.is_active) {
    res.status(403).json({ error: 'هذا الحساب موقوف، يرجى مراجعة مدير النظام' });
    return;
  }

  let valid = false;
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (userRow.role === 'admin' && envPasscode) {
    valid = password === envPasscode;
  } else {
    valid = verifyPassword(password, userRow.password_hash, userRow.password_salt);
  }

  if (!valid) {
    res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    return;
  }

  const session = createSessionForUser(userRow.id);
  setSessionCookie(res, session.rawToken);

  writeAuditLog({
    userId: userRow.id,
    userName: userRow.full_name,
    userRole: userRow.role,
    action: 'LOGIN',
    entityType: 'user',
    entityId: userRow.id,
    details: 'تسجيل دخول إلى النظام',
  });

  res.json({
    token: session.rawToken,
    user: {
      id: userRow.id,
      username: userRow.username,
      fullName: userRow.full_name,
      role: userRow.role,
      supervisorId: userRow.supervisor_id ?? null,
      isActive: Boolean(userRow.is_active),
    },
  });
});

apiRouter.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.sessionTokenHash) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(req.sessionTokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

apiRouter.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };

  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية وكلمة المرور الجديدة' });
    return;
  }

  const trimmedNew = newPassword.trim();
  if (trimmedNew.length < 6) {
    res.status(400).json({ error: 'يجب أن تكون كلمة المرور الجديدة 6 أحرف على الأقل' });
    return;
  }

  if (currentPassword === trimmedNew) {
    res.status(400).json({ error: 'يجب أن تكون كلمة المرور الجديدة مختلفة عن كلمة المرور الحالية' });
    return;
  }

  const userRow = db
    .prepare(
      `SELECT id, username, full_name, role, password_hash, password_salt, is_active
       FROM users WHERE id = ?`
    )
    .get(req.user!.id) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        password_hash: string;
        password_salt: string;
        is_active: number;
      }
    | undefined;

  if (!userRow || !userRow.is_active) {
    res.status(403).json({ error: 'الحساب غير متاح أو موقوف' });
    return;
  }

  const isCurrentValid = verifyPassword(
    currentPassword,
    userRow.password_hash,
    userRow.password_salt
  );

  if (!isCurrentValid) {
    res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    return;
  }

  const nextCreds = hashPassword(trimmedNew);

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE users
       SET password_hash = ?, password_salt = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextCreds.hash, nextCreds.salt, userRow.id);

    if (req.sessionTokenHash) {
      db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).run(
        userRow.id,
        req.sessionTokenHash
      );
    }
  });
  tx();

  writeAuditLog({
    userId: userRow.id,
    userName: userRow.full_name,
    userRole: userRow.role,
    action: 'CHANGE_PASSWORD',
    entityType: 'user',
    entityId: userRow.id,
    details: `تغيير كلمة المرور ذاتياً للحساب (${userRow.username})`,
  });

  res.json({ ok: true, message: 'تم تحديث كلمة المرور بنجاح' });
});

// ============================================================================
// Dashboard Route
// ============================================================================

apiRouter.get('/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = req.query.scope === 'approved_only' ? 'approved_only' : 'all_submitted';
  const today = todayDateStr();

  const weekAgoDate = new Date();
  weekAgoDate.setDate(weekAgoDate.getDate() - 6);
  const weekAgo = weekAgoDate.toISOString().slice(0, 10);

  const monthAgoDate = new Date();
  monthAgoDate.setDate(monthAgoDate.getDate() - 29);
  const monthAgo = monthAgoDate.toISOString().slice(0, 10);

  const assignedIds =
    user.role === 'supervisor' ? getAssignedDepartmentIdsForSupervisor(user.supervisorId) : null;

  let deptQuery = `
    SELECT d.id, d.name, d.code, d.is_active,
           s.id as supervisor_id, s.display_name as supervisor_name
    FROM departments d
    LEFT JOIN department_supervisors ds ON ds.department_id = d.id
    LEFT JOIN supervisors s ON s.id = ds.supervisor_id
    WHERE d.is_active = 1
  `;
  const deptParams: unknown[] = [];
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      deptQuery += ` AND 1 = 0`;
    } else {
      deptQuery += ` AND d.id IN (${assignedIds.map(() => '?').join(',')})`;
      deptParams.push(...assignedIds);
    }
  }
  deptQuery += ` ORDER BY d.id ASC`;

  const activeDepts = db.prepare(deptQuery).all(...deptParams) as Array<{
    id: number;
    name: string;
    code: string;
    is_active: number;
    supervisor_id: number | null;
    supervisor_name: string | null;
  }>;

  const statusFilter =
    scope === 'approved_only'
      ? `status = 'approved'`
      : `status IN ('submitted', 'under_review', 'approved', 'needs_corrective_action')`;

  let reportsWhere = `WHERE ${statusFilter}`;
  const reportParams: unknown[] = [];
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      reportsWhere += ` AND 1 = 0`;
    } else {
      reportsWhere += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      reportParams.push(...assignedIds);
    }
  }

  const submittedReports = db
    .prepare(
      `SELECT id, department_id, overall_score, overall_percentage, rating_label, rating_color,
              evaluation_date, notes, status
       FROM reports ${reportsWhere}
       ORDER BY evaluation_date DESC, id DESC`
    )
    .all(...reportParams) as Array<{
    id: number;
    department_id: number;
    overall_score: number;
    overall_percentage: number;
    rating_label: string;
    rating_color: string;
    evaluation_date: string;
    notes: string;
    status: ReportStatus;
  }>;

  const submittedReportsCount = submittedReports.length;
  const approvedReportsCount = submittedReports.filter((r) => r.status === 'approved').length;
  const dailyReportsCount = submittedReports.filter((r) => r.evaluation_date === today).length;
  const weeklyReportsCount = submittedReports.filter((r) => r.evaluation_date >= weekAgo).length;
  const monthlyReportsCount = submittedReports.filter((r) => r.evaluation_date >= monthAgo).length;

  let facilityAverageScore: number | null = null;
  let facilityAveragePercentage: number | null = null;
  if (submittedReportsCount > 0) {
    const sumScore = submittedReports.reduce((a, r) => a + (r.overall_score ?? 0), 0);
    facilityAverageScore = round2(sumScore / submittedReportsCount);
    facilityAveragePercentage = round2((facilityAverageScore / 10) * 100);
  }

  let actionsQuery = `
    SELECT ca.*, d.name as department_name, r.report_number
    FROM corrective_actions ca
    JOIN departments d ON d.id = ca.department_id
    LEFT JOIN reports r ON r.id = ca.report_id
    WHERE 1=1
  `;
  const actionParams: unknown[] = [];
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      actionsQuery += ` AND 1 = 0`;
    } else {
      actionsQuery += ` AND ca.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      actionParams.push(...assignedIds);
    }
  }
  actionsQuery += ` ORDER BY ca.target_date ASC, ca.id DESC`;

  const allActionsRaw = db.prepare(actionsQuery).all(...actionParams) as Array<any>;
  const allActions = allActionsRaw.map((a) => ({
    id: a.id,
    actionCode: a.action_code,
    reportId: a.report_id,
    reportNumber: a.report_number,
    departmentId: a.department_id,
    departmentName: a.department_name,
    problemDescription: a.problem_description,
    rootCause: a.root_cause,
    requiredAction: a.required_action,
    responsiblePerson: a.responsible_person,
    recordedDate: a.recorded_date,
    targetDate: a.target_date,
    status: a.status as CorrectiveActionStatus,
    followupNotes: a.followup_notes,
    verificationResult: a.verification_result,
    createdByName: a.created_by_name,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
    isOverdue: a.status !== 'completed' && a.target_date < today,
  }));

  const openActionsCount = allActions.filter((a) => a.status !== 'completed').length;
  const overdueActions = allActions.filter((a) => a.isOverdue);

  const settings = getSystemSettings();

  const departmentRows = activeDepts.map((dept) => {
    const deptReports = submittedReports.filter((r) => r.department_id === dept.id);
    const deptActions = allActions.filter((a) => a.departmentId === dept.id);
    const evaluationsCount = deptReports.length;
    const approvedCount = deptReports.filter((r) => r.status === 'approved').length;

    let averageScore: number | null = null;
    let averagePercentage: number | null = null;
    let ratingLabel: string | null = null;
    let ratingColor: string | null = null;

    if (evaluationsCount > 0) {
      averageScore = round2(
        deptReports.reduce((acc, r) => acc + (r.overall_score ?? 0), 0) / evaluationsCount
      );
      averagePercentage = round2((averageScore / 10) * 100);
      const sorted = [...settings.ratingThresholds].sort((a, b) => b.minScore - a.minScore);
      const matched = sorted.find((t) => averageScore! >= t.minScore) || sorted[sorted.length - 1];
      ratingLabel = matched?.label ?? null;
      ratingColor = matched?.color ?? null;
    }

    const latestReport = deptReports[0] ?? null;
    const latestWithNote = deptReports.find((r) => r.notes && r.notes.trim().length > 0);

    return {
      departmentId: dept.id,
      departmentName: dept.name,
      supervisorName: dept.supervisor_name || 'غير معين',
      evaluationsCount,
      approvedCount,
      averageScore,
      averagePercentage,
      ratingLabel,
      ratingColor,
      lastEvaluationDate: latestReport ? latestReport.evaluation_date : null,
      topHighlightNote: latestWithNote ? latestWithNote.notes : null,
      openCorrectiveActions: deptActions.filter((a) => a.status !== 'completed').length,
      overdueCorrectiveActions: deptActions.filter((a) => a.isOverdue).length,
    };
  });

  const evaluatedDepts = departmentRows
    .filter((d) => d.averageScore !== null)
    .map((d) => ({
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      averageScore: d.averageScore!,
      averagePercentage: d.averagePercentage!,
      evaluationsCount: d.evaluationsCount,
    }));

  const topDepartments = [...evaluatedDepts]
    .sort((a, b) => b.averageScore - a.averageScore)
    .slice(0, 5);

  const needsImprovementDepartments = evaluatedDepts
    .filter((d) => d.averageScore < 7)
    .sort((a, b) => a.averageScore - b.averageScore)
    .slice(0, 5);

  const dateMap = new Map<string, { sum: number; count: number }>();
  for (const r of submittedReports) {
    const existing = dateMap.get(r.evaluation_date) || { sum: 0, count: 0 };
    existing.sum += r.overall_score ?? 0;
    existing.count += 1;
    dateMap.set(r.evaluation_date, existing);
  }
  const trendSeries = Array.from(dateMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([date, stats]) => ({
      date,
      averageScore: round2(stats.sum / stats.count),
      reportsCount: stats.count,
    }));

  res.json({
    kpis: {
      totalActiveDepartments: activeDepts.length,
      submittedReportsCount,
      approvedReportsCount,
      facilityAverageScore,
      facilityAveragePercentage,
      dailyReportsCount,
      weeklyReportsCount,
      monthlyReportsCount,
      overdueActionsCount: overdueActions.length,
      openActionsCount,
    },
    topDepartments,
    needsImprovementDepartments,
    departmentRows,
    trendSeries,
    overdueActions,
  });
});

// ============================================================================
// Departments & Criteria Routes
// ============================================================================

apiRouter.get('/departments', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const includeInactive = req.query.includeInactive === 'true' && user.role === 'admin';
  const assignedIds =
    user.role === 'supervisor' ? getAssignedDepartmentIdsForSupervisor(user.supervisorId) : null;

  let sql = `
    SELECT d.id, d.name, d.code, d.is_active, d.target_criteria_count,
           s.id as supervisor_id, s.display_name as supervisor_name,
           (SELECT COUNT(*) FROM evaluation_criteria ec WHERE ec.department_id = d.id AND ec.is_active = 1) as criteria_count
    FROM departments d
    LEFT JOIN department_supervisors ds ON ds.department_id = d.id
    LEFT JOIN supervisors s ON s.id = ds.supervisor_id
    WHERE 1=1
  `;
  const params: unknown[] = [];
  if (!includeInactive) {
    sql += ` AND d.is_active = 1`;
  }
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      sql += ` AND 1 = 0`;
    } else {
      sql += ` AND d.id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
  }
  sql += ` ORDER BY d.id ASC`;

  const rows = db.prepare(sql).all(...params) as Array<any>;
  res.json({
    departments: rows.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      isActive: Boolean(r.is_active),
      supervisorId: r.supervisor_id ?? null,
      supervisorName: r.supervisor_name ?? null,
      criteriaCount: r.criteria_count,
      targetCriteriaCount: r.target_criteria_count,
    })),
  });
});

apiRouter.post('/departments', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const { name, code, supervisorId, targetCriteriaCount } = req.body as {
    name?: string;
    code?: string;
    supervisorId?: number | null;
    targetCriteriaCount?: number;
  };
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'يرجى إدخال اسم القسم' });
    return;
  }
  const cleanName = name.trim();
  const cleanCode = code?.trim() || `DEPT-${Date.now().toString().slice(-4)}`;
  const targetCount = Math.max(1, Math.min(30, Number(targetCriteriaCount) || 9));

  try {
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO departments (name, code, target_criteria_count, is_active) VALUES (?, ?, ?, 1)`
        )
        .run(cleanName, cleanCode, targetCount);
      const deptId = Number(info.lastInsertRowid);
      if (supervisorId) {
        db.prepare(
          `INSERT INTO department_supervisors (department_id, supervisor_id) VALUES (?, ?)`
        ).run(deptId, supervisorId);
      }
      return deptId;
    });
    const deptId = tx();
    writeAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'CREATE_DEPARTMENT',
      entityType: 'department',
      entityId: deptId,
      details: `إضافة قسم جديد: ${cleanName}`,
    });
    res.status(201).json({ id: deptId });
  } catch {
    res.status(400).json({ error: 'تعذر إضافة القسم، تأكد من عدم تكرار الاسم أو الرمز' });
  }
});

apiRouter.put('/departments/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const deptId = Number(req.params.id);
  const { name, isActive, supervisorId, targetCriteriaCount } = req.body as {
    name?: string;
    isActive?: boolean;
    supervisorId?: number | null;
    targetCriteriaCount?: number;
  };

  const existing = db.prepare(`SELECT * FROM departments WHERE id = ?`).get(deptId) as any;
  if (!existing) {
    res.status(404).json({ error: 'القسم غير موجود' });
    return;
  }

  try {
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE departments
         SET name = ?, is_active = ?, target_criteria_count = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        name?.trim() || existing.name,
        typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active,
        targetCriteriaCount ? Math.max(1, Math.min(30, Number(targetCriteriaCount))) : existing.target_criteria_count,
        deptId
      );

      if (supervisorId !== undefined) {
        db.prepare(`DELETE FROM department_supervisors WHERE department_id = ?`).run(deptId);
        if (supervisorId) {
          db.prepare(
            `INSERT INTO department_supervisors (department_id, supervisor_id) VALUES (?, ?)`
          ).run(deptId, supervisorId);
        }
      }
    });
    tx();

    writeAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'UPDATE_DEPARTMENT',
      entityType: 'department',
      entityId: deptId,
      details: `تحديث بيانات القسم: ${name?.trim() || existing.name}`,
    });
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: 'تعذر تحديث القسم، قد يكون الاسم مستخدمًا مسبقًا' });
  }
});

apiRouter.get('/departments/:id/criteria', requireAuth, (req: AuthenticatedRequest, res) => {
  const deptId = Number(req.params.id);
  const user = req.user!;

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId);
    if (!assigned.includes(deptId)) {
      res.status(403).json({ error: 'غير مصرح لك بالوصول إلى معايير هذا القسم' });
      return;
    }
  }

  const rows = db
    .prepare(
      `SELECT id, department_id, title, description, sort_order, is_required, is_active
       FROM evaluation_criteria
       WHERE department_id = ? AND is_active = 1
       ORDER BY sort_order ASC, id ASC`
    )
    .all(deptId) as Array<any>;

  res.json({
    criteria: rows.map((c) => ({
      id: c.id,
      departmentId: c.department_id,
      title: c.title,
      description: c.description,
      sortOrder: c.sort_order,
      isRequired: Boolean(c.is_required),
      isActive: Boolean(c.is_active),
    })),
  });
});

apiRouter.post('/departments/:id/criteria', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const deptId = Number(req.params.id);
  const { title, description, isRequired } = req.body as {
    title?: string;
    description?: string;
    isRequired?: boolean;
  };
  if (!title || !title.trim()) {
    res.status(400).json({ error: 'يرجى إدخال اسم المعيار' });
    return;
  }

  const maxRow = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM evaluation_criteria WHERE department_id = ? AND is_active = 1`)
    .get(deptId) as { m: number };

  const info = db
    .prepare(
      `INSERT INTO evaluation_criteria (department_id, title, description, sort_order, is_required, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(deptId, title.trim(), description?.trim() || '', maxRow.m + 1, isRequired === false ? 0 : 1);

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'CREATE_CRITERION',
    entityType: 'criterion',
    entityId: Number(info.lastInsertRowid),
    details: `إضافة معيار للقسم ${deptId}: ${title.trim()}`,
  });

  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

apiRouter.put('/criteria/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const critId = Number(req.params.id);
  const { title, description, isRequired } = req.body as {
    title?: string;
    description?: string;
    isRequired?: boolean;
  };
  const existing = db.prepare(`SELECT * FROM evaluation_criteria WHERE id = ?`).get(critId) as any;
  if (!existing) {
    res.status(404).json({ error: 'المعيار غير موجود' });
    return;
  }

  db.prepare(
    `UPDATE evaluation_criteria
     SET title = ?, description = ?, is_required = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    title?.trim() || existing.title,
    description !== undefined ? description.trim() : existing.description,
    typeof isRequired === 'boolean' ? (isRequired ? 1 : 0) : existing.is_required,
    critId
  );

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'UPDATE_CRITERION',
    entityType: 'criterion',
    entityId: critId,
    details: `تعديل المعيار: ${title?.trim() || existing.title}`,
  });

  res.json({ ok: true });
});

apiRouter.delete('/criteria/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const critId = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM evaluation_criteria WHERE id = ?`).get(critId) as any;
  if (!existing) {
    res.status(404).json({ error: 'المعيار غير موجود' });
    return;
  }

  db.prepare(`UPDATE evaluation_criteria SET is_active = 0, updated_at = datetime('now') WHERE id = ?`).run(critId);

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'DELETE_CRITERION',
    entityType: 'criterion',
    entityId: critId,
    details: `حذف المعيار: ${existing.title}`,
  });

  res.json({ ok: true });
});

apiRouter.put('/departments/:id/criteria/reorder', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const deptId = Number(req.params.id);
  const { orderedIds } = req.body as { orderedIds?: number[] };
  if (!Array.isArray(orderedIds)) {
    res.status(400).json({ error: 'قائمة الترتيب غير صالحة' });
    return;
  }

  const updateStmt = db.prepare(
    `UPDATE evaluation_criteria SET sort_order = ?, updated_at = datetime('now') WHERE id = ? AND department_id = ?`
  );
  const tx = db.transaction(() => {
    orderedIds.forEach((cid, idx) => {
      updateStmt.run(idx + 1, cid, deptId);
    });
  });
  tx();

  res.json({ ok: true });
});

// ============================================================================
// Reports & Evaluations Routes
// ============================================================================

function mapReportRow(r: any) {
  return {
    id: r.id,
    reportNumber: r.report_number,
    evaluationDate: r.evaluation_date,
    evaluationTime: r.evaluation_time,
    shift: 'single' as ShiftType,
    departmentId: r.department_id,
    departmentName: r.department_name_snapshot,
    supervisorId: r.supervisor_id,
    supervisorName: r.supervisor_name_snapshot,
    createdByUserId: r.created_by_user_id,
    createdByName: r.created_by_name,
    updatedByUserId: r.updated_by_user_id,
    updatedByName: r.updated_by_name,
    criteriaAverage: r.criteria_average,
    disciplineScore: r.discipline_score,
    overallScore: r.overall_score,
    overallPercentage: r.overall_percentage,
    ratingLabel: r.rating_label,
    ratingColor: r.rating_color,
    notes: r.notes,
    improvementSuggestions: r.improvement_suggestions,
    status: r.status as ReportStatus,
    approvedByName: r.approved_by_name,
    approvedAt: r.approved_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

apiRouter.get('/reports/check-duplicate', requireAuth, (req: AuthenticatedRequest, res) => {
  const departmentId = Number(req.query.departmentId);
  const evaluationDate = String(req.query.evaluationDate || todayDateStr()).slice(0, 10);
  const shift: ShiftType = 'single';
  const excludeReportId = req.query.excludeReportId ? Number(req.query.excludeReportId) : undefined;

  if (!departmentId || !Number.isFinite(departmentId)) {
    res.json({ duplicate: false, existingReport: null });
    return;
  }

  const existing = findDuplicateSubmittedEvaluation({
    departmentId,
    evaluationDate,
    shift,
    excludeReportId,
  });

  res.json({
    duplicate: Boolean(existing),
    message: existing ? 'لقد تم التقييم سابقاً' : null,
    existingReport: existing,
  });
});

apiRouter.get('/reports', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { departmentId, supervisorId, shift, status, ratingLabel, from, to, search } = req.query as Record<
    string,
    string | undefined
  >;

  let sql = `SELECT * FROM reports WHERE 1=1`;
  const params: unknown[] = [];

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId);
    if (assigned.length === 0) {
      sql += ` AND created_by_user_id = ?`;
      params.push(user.id);
    } else {
      sql += ` AND (department_id IN (${assigned.map(() => '?').join(',')}) OR created_by_user_id = ?)`;
      params.push(...assigned, user.id);
    }
  } else {
    if (!status || status !== 'draft') {
      sql += ` AND (status != 'draft' OR created_by_user_id = ?)`;
      params.push(user.id);
    } else {
      sql += ` AND created_by_user_id = ?`;
      params.push(user.id);
    }
  }

  if (departmentId) {
    sql += ` AND department_id = ?`;
    params.push(Number(departmentId));
  }
  if (supervisorId) {
    sql += ` AND supervisor_id = ?`;
    params.push(Number(supervisorId));
  }
  if (shift === 'morning' || shift === 'evening' || shift === 'single') {
    // Single-shift system: all reports belong to the single shift
  }
  if (status) {
    sql += ` AND status = ?`;
    params.push(status);
  }
  if (ratingLabel) {
    sql += ` AND rating_label = ?`;
    params.push(ratingLabel);
  }
  if (from) {
    sql += ` AND evaluation_date >= ?`;
    params.push(from);
  }
  if (to) {
    sql += ` AND evaluation_date <= ?`;
    params.push(to);
  }
  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    sql += ` AND (report_number LIKE ? OR department_name_snapshot LIKE ? OR supervisor_name_snapshot LIKE ? OR notes LIKE ?)`;
    params.push(q, q, q, q);
  }

  sql += ` ORDER BY evaluation_date DESC, id DESC`;

  const rows = db.prepare(sql).all(...params) as Array<any>;
  res.json({ reports: rows.map(mapReportRow) });
});

apiRouter.get('/reports/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const reportId = Number(req.params.id);
  const user = req.user!;
  const reportRow = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;

  if (!reportRow) {
    res.status(404).json({ error: 'التقرير غير موجود' });
    return;
  }

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId);
    if (!assigned.includes(reportRow.department_id) && reportRow.created_by_user_id !== user.id) {
      res.status(403).json({ error: 'ليس لديك صلاحية لعرض هذا التقرير' });
      return;
    }
  } else if (reportRow.status === 'draft' && reportRow.created_by_user_id !== user.id) {
    res.status(403).json({ error: 'هذه المسودة خاصة بمنشئها ولم تُرسل بعد' });
    return;
  }

  const scoreRows = db
    .prepare(
      `SELECT cs.id as snapshot_criterion_id, cs.original_criterion_id, cs.title, cs.description, cs.sort_order, cs.is_required,
              rs.id as score_id, rs.score, rs.criterion_note
       FROM criteria_snapshots cs
       LEFT JOIN report_scores rs ON rs.snapshot_criterion_id = cs.id AND rs.report_id = cs.report_id
       WHERE cs.report_id = ?
       ORDER BY cs.sort_order ASC, cs.id ASC`
    )
    .all(reportId) as Array<any>;

  const attachments = db
    .prepare(`SELECT id, file_name, mime_type, file_data_url FROM report_attachments WHERE report_id = ?`)
    .all(reportId) as Array<any>;

  res.json({
    report: {
      ...mapReportRow(reportRow),
      scores: scoreRows.map((s) => ({
        id: s.score_id,
        snapshotCriterionId: s.snapshot_criterion_id,
        originalCriterionId: s.original_criterion_id,
        title: s.title,
        description: s.description,
        sortOrder: s.sort_order,
        isRequired: Boolean(s.is_required),
        score: s.score,
        criterionNote: s.criterion_note || '',
      })),
      attachments: attachments.map((a) => ({
        id: a.id,
        fileName: a.file_name,
        mimeType: a.mime_type,
        fileDataUrl: a.file_data_url,
      })),
    },
  });
});

apiRouter.post('/reports', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const {
    departmentId,
    evaluationDate,
    evaluationTime,
    shift,
    scores,
    disciplineScore,
    notes,
    improvementSuggestions,
    attachments,
    action,
    submissionToken,
  } = req.body as {
    departmentId?: number;
    evaluationDate?: string;
    evaluationTime?: string;
    shift?: ShiftType;
    scores?: Array<{ criterionId: number; score: number | null; criterionNote?: string }>;
    disciplineScore?: number | null;
    notes?: string;
    improvementSuggestions?: string;
    attachments?: Array<{ fileName: string; mimeType: string; fileDataUrl: string }>;
    action?: 'draft' | 'submit';
    submissionToken?: string;
  };

  if (submissionToken) {
    const existingByToken = db
      .prepare(`SELECT * FROM reports WHERE submission_token = ?`)
      .get(submissionToken) as any;
    if (existingByToken) {
      res.status(200).json({ report: mapReportRow(existingByToken), deduplicated: true });
      return;
    }
  }

  if (!departmentId) {
    res.status(400).json({ error: 'يرجى اختيار القسم' });
    return;
  }

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId);
    if (!assigned.includes(departmentId)) {
      res.status(403).json({ error: 'غير مصرح لك بتقييم قسم غير مسند إليك' });
      return;
    }
  }

  const dept = db
    .prepare(
      `SELECT d.id, d.name, d.is_active, s.id as supervisor_id, s.display_name as supervisor_name
       FROM departments d
       LEFT JOIN department_supervisors ds ON ds.department_id = d.id
       LEFT JOIN supervisors s ON s.id = ds.supervisor_id
       WHERE d.id = ?`
    )
    .get(departmentId) as any;

  if (!dept || !dept.is_active) {
    res.status(404).json({ error: 'القسم غير موجود أو موقوف حاليًا' });
    return;
  }

  const evalDate = evaluationDate || todayDateStr();
  const evalTime = evaluationTime || new Date().toTimeString().slice(0, 5);
  const evalShift = 'morning'; // Stored as 'morning' for SQLite CHECK compatibility; exposed as 'single'
  const isSubmitting = action !== 'draft';

  if (isSubmitting) {
    const duplicate = findDuplicateSubmittedEvaluation({
      departmentId: dept.id,
      evaluationDate: evalDate,
      shift: evalShift,
    });

    if (duplicate) {
      res.status(409).json({
        error: 'لقد تم التقييم سابقاً',
        code: 'DUPLICATE_EVALUATION',
        existingReport: duplicate,
      });
      return;
    }
  }

  const activeCriteria = db
    .prepare(
      `SELECT id, title, description, sort_order, is_required
       FROM evaluation_criteria
       WHERE department_id = ? AND is_active = 1
       ORDER BY sort_order ASC, id ASC`
    )
    .all(departmentId) as Array<{
    id: number;
    title: string;
    description: string;
    sort_order: number;
    is_required: number;
  }>;

  if (activeCriteria.length === 0) {
    res.status(400).json({ error: 'لا توجد معايير تقييم مفعلة لهذا القسم' });
    return;
  }

  const scoreMap = new Map<number, { score: number | null; note: string }>();
  if (Array.isArray(scores)) {
    for (const s of scores) {
      if (s.score !== null && s.score !== undefined) {
        if (!Number.isFinite(s.score) || s.score < 0 || s.score > 10) {
          res.status(400).json({ error: 'يجب أن تكون جميع درجات المعايير بين 0 و 10' });
          return;
        }
      }
      scoreMap.set(s.criterionId, {
        score: s.score ?? null,
        note: s.criterionNote?.trim() || '',
      });
    }
  }

  if (isSubmitting) {
    for (const c of activeCriteria) {
      const entry = scoreMap.get(c.id);
      if (c.is_required && (entry?.score === null || entry?.score === undefined)) {
        res.status(400).json({ error: `يرجى إدخال درجة المعيار الإلزامي: ${c.title}` });
        return;
      }
    }
    if (disciplineScore === null || disciplineScore === undefined || !Number.isFinite(disciplineScore) || disciplineScore < 0 || disciplineScore > 10) {
      res.status(400).json({ error: 'يرجى إدخال درجة الانضباط وتحمل المسؤولية بين 0 و 10' });
      return;
    }
  } else if (disciplineScore !== null && disciplineScore !== undefined) {
    if (!Number.isFinite(disciplineScore) || disciplineScore < 0 || disciplineScore > 10) {
      res.status(400).json({ error: 'درجة الانضباط يجب أن تكون بين 0 و 10' });
      return;
    }
  }

  const safeAttachments: Array<{ fileName: string; mimeType: string; fileDataUrl: string }> = [];
  if (Array.isArray(attachments)) {
    for (const att of attachments.slice(0, 5)) {
      if (
        att.fileDataUrl &&
        typeof att.fileDataUrl === 'string' &&
        /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(att.fileDataUrl) &&
        att.fileDataUrl.length < 3_000_000
      ) {
        safeAttachments.push({
          fileName: (att.fileName || 'image.jpg').slice(0, 120),
          mimeType: att.mimeType || 'image/jpeg',
          fileDataUrl: att.fileDataUrl,
        });
      }
    }
  }

  const settings = getSystemSettings();
  let criteriaAverage: number | null = null;
  let overallScore: number | null = null;
  let overallPercentage: number | null = null;
  let ratingLabel: string | null = null;
  let ratingColor: string | null = null;

  const numericScores = activeCriteria
    .map((c) => scoreMap.get(c.id)?.score)
    .filter((v): v is number => v !== null && v !== undefined);

  if (isSubmitting || (numericScores.length === activeCriteria.length && disciplineScore !== null && disciplineScore !== undefined)) {
    const allScores = activeCriteria.map((c) => scoreMap.get(c.id)?.score ?? 0);
    const calc = calculateEvaluationMetrics(allScores, disciplineScore ?? 0, settings.ratingThresholds);
    criteriaAverage = calc.criteriaAverage;
    overallScore = calc.overallScore;
    overallPercentage = calc.overallPercentage;
    ratingLabel = calc.ratingLabel;
    ratingColor = calc.ratingColor;
  }

  const supName = user.role === 'supervisor' ? user.fullName : dept.supervisor_name || user.fullName;
  const supId = user.role === 'supervisor' ? user.supervisorId : dept.supervisor_id ?? null;

  const tx = db.transaction(() => {
    const reportNumber = nextReportNumber();
    const resInsert = db
      .prepare(
        `INSERT INTO reports (
          report_number, submission_token, evaluation_date, evaluation_time, shift,
          department_id, department_name_snapshot, supervisor_id, supervisor_name_snapshot,
          created_by_user_id, created_by_name, updated_by_user_id, updated_by_name,
          criteria_average, discipline_score, overall_score, overall_percentage,
          rating_label, rating_color, notes, improvement_suggestions, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        reportNumber,
        submissionToken || null,
        evalDate,
        evalTime,
        evalShift,
        dept.id,
        dept.name,
        supId,
        supName,
        user.id,
        user.fullName,
        user.id,
        user.fullName,
        criteriaAverage,
        disciplineScore ?? null,
        overallScore,
        overallPercentage,
        ratingLabel,
        ratingColor,
        notes?.trim() || '',
        improvementSuggestions?.trim() || '',
        isSubmitting ? 'submitted' : 'draft'
      );

    const reportId = Number(resInsert.lastInsertRowid);

    const insertSnap = db.prepare(
      `INSERT INTO criteria_snapshots (report_id, original_criterion_id, title, description, sort_order, is_required)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertScore = db.prepare(
      `INSERT INTO report_scores (report_id, snapshot_criterion_id, score, criterion_note) VALUES (?, ?, ?, ?)`
    );

    for (const c of activeCriteria) {
      const snapRes = insertSnap.run(reportId, c.id, c.title, c.description, c.sort_order, c.is_required);
      const snapId = Number(snapRes.lastInsertRowid);
      const entry = scoreMap.get(c.id);
      insertScore.run(reportId, snapId, entry?.score ?? null, entry?.note || '');
    }

    const insertAtt = db.prepare(
      `INSERT INTO report_attachments (report_id, file_name, mime_type, file_data_url) VALUES (?, ?, ?, ?)`
    );
    for (const att of safeAttachments) {
      insertAtt.run(reportId, att.fileName, att.mimeType, att.fileDataUrl);
    }

    if (notes && notes.trim()) {
      db.prepare(
        `INSERT INTO report_notes (report_id, department_id, author_user_id, author_name, note_type, content)
         VALUES (?, ?, ?, ?, 'observation', ?)`
      ).run(reportId, dept.id, user.id, user.fullName, notes.trim());
    }

    return reportId;
  });

  const reportId = tx();
  const created = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;

  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: isSubmitting ? 'SUBMIT_REPORT' : 'SAVE_DRAFT_REPORT',
    entityType: 'report',
    entityId: created.report_number,
    details: `${isSubmitting ? 'إرسال تقييم' : 'حفظ مسودة'} لقسم ${dept.name}`,
  });

  res.status(201).json({ report: mapReportRow(created) });
});

apiRouter.put('/reports/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const reportId = Number(req.params.id);
  const user = req.user!;
  const existing = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;

  if (!existing) {
    res.status(404).json({ error: 'التقرير غير موجود' });
    return;
  }

  const settings = getSystemSettings();

  if (user.role === 'supervisor') {
    if (existing.created_by_user_id !== user.id) {
      res.status(403).json({ error: 'غير مصرح لك بتعديل هذا التقرير' });
      return;
    }
    if (existing.status === 'approved' && !settings.allowSupervisorEditApproved) {
      res.status(403).json({ error: 'لا يمكن للمشرف تعديل تقرير معتمد وفق صلاحيات النظام' });
      return;
    }
    if (
      existing.status !== 'draft' &&
      !(existing.status === 'needs_corrective_action' && settings.allowSupervisorEditReturned) &&
      !(existing.status === 'approved' && settings.allowSupervisorEditApproved)
    ) {
      res.status(403).json({ error: 'لا يمكن تعديل التقرير بعد إرساله للمراجعة' });
      return;
    }
  }

  const {
    evaluationDate,
    evaluationTime,
    shift,
    scores,
    disciplineScore,
    notes,
    improvementSuggestions,
    action,
  } = req.body as {
    evaluationDate?: string;
    evaluationTime?: string;
    shift?: ShiftType;
    scores?: Array<{ snapshotCriterionId: number; score: number | null; criterionNote?: string }>;
    disciplineScore?: number | null;
    notes?: string;
    improvementSuggestions?: string;
    action?: 'draft' | 'submit';
  };

  const nextEvalDate = evaluationDate || existing.evaluation_date;
  const nextShift = 'morning'; // Stored as 'morning' for SQLite CHECK compatibility; exposed as 'single'
  const isSubmitting = action !== 'draft';

  if (isSubmitting) {
    const duplicate = findDuplicateSubmittedEvaluation({
      departmentId: existing.department_id,
      evaluationDate: nextEvalDate,
      shift: nextShift,
      excludeReportId: reportId,
    });

    if (duplicate) {
      res.status(409).json({
        error: 'لقد تم التقييم سابقاً',
        code: 'DUPLICATE_EVALUATION',
        existingReport: duplicate,
      });
      return;
    }
  }

  const snapshots = db
    .prepare(`SELECT * FROM criteria_snapshots WHERE report_id = ? ORDER BY sort_order ASC`)
    .all(reportId) as Array<any>;

  const scoreMap = new Map<number, { score: number | null; note: string }>();
  if (Array.isArray(scores)) {
    for (const s of scores) {
      if (s.score !== null && s.score !== undefined && (!Number.isFinite(s.score) || s.score < 0 || s.score > 10)) {
        res.status(400).json({ error: 'الدرجات يجب أن تكون بين 0 و 10' });
        return;
      }
      scoreMap.set(s.snapshotCriterionId, { score: s.score ?? null, note: s.criterionNote?.trim() || '' });
    }
  }

  if (isSubmitting) {
    for (const snap of snapshots) {
      const entry = scoreMap.get(snap.id);
      if (snap.is_required && (entry?.score === null || entry?.score === undefined)) {
        res.status(400).json({ error: `يرجى إدخال درجة المعيار الإلزامي: ${snap.title}` });
        return;
      }
    }
    if (disciplineScore === null || disciplineScore === undefined || disciplineScore < 0 || disciplineScore > 10) {
      res.status(400).json({ error: 'يرجى إدخال درجة الانضباط بين 0 و 10' });
      return;
    }
  }

  let criteriaAverage: number | null = null;
  let overallScore: number | null = null;
  let overallPercentage: number | null = null;
  let ratingLabel: string | null = null;
  let ratingColor: string | null = null;

  const allNumeric = snapshots.every((snap) => {
    const val = scoreMap.get(snap.id)?.score;
    return val !== null && val !== undefined;
  });

  if (isSubmitting || (allNumeric && disciplineScore !== null && disciplineScore !== undefined)) {
    const allScores = snapshots.map((snap) => scoreMap.get(snap.id)?.score ?? 0);
    const calc = calculateEvaluationMetrics(allScores, disciplineScore ?? 0, settings.ratingThresholds);
    criteriaAverage = calc.criteriaAverage;
    overallScore = calc.overallScore;
    overallPercentage = calc.overallPercentage;
    ratingLabel = calc.ratingLabel;
    ratingColor = calc.ratingColor;
  }

  const nextStatus: ReportStatus =
    existing.status === 'approved'
      ? 'approved'
      : isSubmitting
        ? 'submitted'
        : 'draft';

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE reports SET
        evaluation_date = ?, evaluation_time = ?, shift = ?,
        updated_by_user_id = ?, updated_by_name = ?,
        criteria_average = ?, discipline_score = ?, overall_score = ?, overall_percentage = ?,
        rating_label = ?, rating_color = ?,
        notes = ?, improvement_suggestions = ?, status = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextEvalDate,
      evaluationTime || existing.evaluation_time,
      nextShift,
      user.id,
      user.fullName,
      criteriaAverage,
      disciplineScore ?? null,
      overallScore,
      overallPercentage,
      ratingLabel,
      ratingColor,
      notes !== undefined ? notes.trim() : existing.notes,
      improvementSuggestions !== undefined ? improvementSuggestions.trim() : existing.improvement_suggestions,
      nextStatus,
      reportId
    );

    const updateScore = db.prepare(
      `UPDATE report_scores SET score = ?, criterion_note = ? WHERE report_id = ? AND snapshot_criterion_id = ?`
    );
    for (const snap of snapshots) {
      const entry = scoreMap.get(snap.id);
      if (entry) {
        updateScore.run(entry.score, entry.note, reportId, snap.id);
      }
    }
  });
  tx();

  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: 'UPDATE_REPORT',
    entityType: 'report',
    entityId: existing.report_number,
    details: `تعديل التقرير (${existing.report_number})`,
  });

  const updated = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;
  res.json({ report: mapReportRow(updated) });
});

apiRouter.patch(
  '/reports/:id/status',
  requireAuth,
  requireRole('admin', 'production_manager'),
  (req: AuthenticatedRequest, res) => {
    const reportId = Number(req.params.id);
    const { status } = req.body as { status?: ReportStatus };
    const allowed: ReportStatus[] = ['under_review', 'approved', 'needs_corrective_action'];
    if (!status || !allowed.includes(status)) {
      res.status(400).json({ error: 'حالة التقرير المطلوبة غير صالحة' });
      return;
    }

    const existing = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;
    if (!existing) {
      res.status(404).json({ error: 'التقرير غير موجود' });
      return;
    }
    if (existing.status === 'draft') {
      res.status(400).json({ error: 'لا يمكن اعتماد مسودة لم يتم إرسالها من المشرف' });
      return;
    }

    const user = req.user!;
    db.prepare(
      `UPDATE reports SET
        status = ?,
        approved_by_user_id = CASE WHEN ? = 'approved' THEN ? ELSE approved_by_user_id END,
        approved_by_name = CASE WHEN ? = 'approved' THEN ? ELSE approved_by_name END,
        approved_at = CASE WHEN ? = 'approved' THEN datetime('now') ELSE approved_at END,
        updated_by_user_id = ?, updated_by_name = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(status, status, user.id, status, user.fullName, status, user.id, user.fullName, reportId);

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CHANGE_REPORT_STATUS',
      entityType: 'report',
      entityId: existing.report_number,
      details: `تغيير حالة التقرير ${existing.report_number} إلى ${status}`,
    });

    const updated = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;
    res.json({ report: mapReportRow(updated) });
  }
);

// ============================================================================
// Analytics Reports Routes (Daily, Weekly, Monthly, Supervisor Performance)
// ============================================================================

apiRouter.get('/analytics/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const targetDate = (req.query.date as string) || todayDateStr();
  const assignedIds =
    user.role === 'supervisor' ? getAssignedDepartmentIdsForSupervisor(user.supervisorId) : null;

  let whereBase = `WHERE status IN ('submitted', 'under_review', 'approved', 'needs_corrective_action')`;
  const params: unknown[] = [];
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      whereBase += ` AND 1=0`;
    } else {
      whereBase += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
  }

  const allReports = db
    .prepare(`SELECT * FROM reports ${whereBase} ORDER BY evaluation_date DESC, id DESC`)
    .all(...params) as Array<any>;

  const rawDailyReports = allReports
    .filter((r) => r.evaluation_date === targetDate)
    .map(mapReportRow);

  const dailyByDeptMap = new Map<number, ReturnType<typeof mapReportRow>>();
  for (const r of rawDailyReports) {
    const existing = dailyByDeptMap.get(r.departmentId);
    if (!existing) {
      dailyByDeptMap.set(r.departmentId, r);
    } else if (existing.status !== 'approved' && r.status === 'approved') {
      dailyByDeptMap.set(r.departmentId, r);
    }
  }
  const dailyReports = Array.from(dailyByDeptMap.values());

  const dEnd = new Date(targetDate);
  const dStart = new Date(dEnd);
  dStart.setDate(dStart.getDate() - 6);
  const dPrevEnd = new Date(dStart);
  dPrevEnd.setDate(dPrevEnd.getDate() - 1);
  const dPrevStart = new Date(dPrevEnd);
  dPrevStart.setDate(dPrevStart.getDate() - 6);

  const wStartStr = dStart.toISOString().slice(0, 10);
  const wPrevStartStr = dPrevStart.toISOString().slice(0, 10);
  const wPrevEndStr = dPrevEnd.toISOString().slice(0, 10);

  const currentWeekReports = allReports.filter(
    (r) => r.evaluation_date >= wStartStr && r.evaluation_date <= targetDate
  );
  const prevWeekReports = allReports.filter(
    (r) => r.evaluation_date >= wPrevStartStr && r.evaluation_date <= wPrevEndStr
  );

  const mStart = new Date(dEnd);
  mStart.setDate(mStart.getDate() - 29);
  const mStartStr = mStart.toISOString().slice(0, 10);
  const monthlyReports = allReports.filter(
    (r) => r.evaluation_date >= mStartStr && r.evaluation_date <= targetDate
  );

  const depts = db
    .prepare(`SELECT id, name FROM departments WHERE is_active = 1`)
    .all() as Array<{ id: number; name: string }>;

  const weeklyDepartmentComparison = depts
    .filter((d) => assignedIds === null || assignedIds.includes(d.id))
    .map((dept) => {
      const cur = currentWeekReports.filter((r) => r.department_id === dept.id);
      const prev = prevWeekReports.filter((r) => r.department_id === dept.id);
      const curAvg =
        cur.length > 0
          ? round2(cur.reduce((s, r) => s + (r.overall_score ?? 0), 0) / cur.length)
          : null;
      const prevAvg =
        prev.length > 0
          ? round2(prev.reduce((s, r) => s + (r.overall_score ?? 0), 0) / prev.length)
          : null;
      const delta = curAvg !== null && prevAvg !== null ? round2(curAvg - prevAvg) : null;
      return {
        departmentId: dept.id,
        departmentName: dept.name,
        currentAverage: curAvg,
        previousAverage: prevAvg,
        delta,
        evaluationsCount: cur.length,
      };
    });

  const monthlyDepartmentSummary = depts
    .filter((d) => assignedIds === null || assignedIds.includes(d.id))
    .map((dept) => {
      const list = monthlyReports.filter((r) => r.department_id === dept.id);
      const avg =
        list.length > 0
          ? round2(list.reduce((s, r) => s + (r.overall_score ?? 0), 0) / list.length)
          : null;
      const discAvg =
        list.length > 0
          ? round2(list.reduce((s, r) => s + (r.discipline_score ?? 0), 0) / list.length)
          : null;
      return {
        departmentId: dept.id,
        departmentName: dept.name,
        evaluationsCount: list.length,
        approvedCount: list.filter((r) => r.status === 'approved').length,
        averageScore: avg,
        averagePercentage: avg !== null ? round2((avg / 10) * 100) : null,
        disciplineAverage: discAvg,
      };
    });

  let supSql = `
    SELECT s.id, s.display_name, u.id as user_id
    FROM supervisors s
    JOIN users u ON u.id = s.user_id
    WHERE s.is_active = 1
  `;
  const supParams: unknown[] = [];
  if (user.role === 'supervisor' && user.supervisorId) {
    supSql += ` AND s.id = ?`;
    supParams.push(user.supervisorId);
  }
  const supervisors = db.prepare(supSql).all(...supParams) as Array<{
    id: number;
    display_name: string;
    user_id: number;
  }>;

  const supervisorMetrics = supervisors.map((sup) => {
    const assignedDepts = db
      .prepare(
        `SELECT d.id, d.name FROM department_supervisors ds
         JOIN departments d ON d.id = ds.department_id
         WHERE ds.supervisor_id = ? AND d.is_active = 1`
      )
      .all(sup.id) as Array<{ id: number; name: string }>;

    const supReports = allReports.filter(
      (r) => r.supervisor_id === sup.id || r.created_by_user_id === sup.user_id
    );
    const activeDates = new Set(supReports.map((r) => r.evaluation_date));
    const deptIds = assignedDepts.map((d) => d.id);
    const deptReports = allReports.filter((r) => deptIds.includes(r.department_id));

    const departmentsAverageScore =
      deptReports.length > 0
        ? round2(
            deptReports.reduce((s, r) => s + (r.overall_score ?? 0), 0) / deptReports.length
          )
        : null;

    return {
      supervisorId: sup.id,
      supervisorName: sup.display_name,
      assignedDepartmentsCount: assignedDepts.length,
      assignedDepartmentNames: assignedDepts.map((d) => d.name),
      evaluationsSubmittedCount: supReports.length,
      activeMonitoringDaysCount: activeDates.size,
      approvedReportsCount: supReports.filter((r) => r.status === 'approved').length,
      departmentsAverageScore,
      departmentsAveragePercentage:
        departmentsAverageScore !== null ? round2((departmentsAverageScore / 10) * 100) : null,
      lastSubmissionDate: supReports[0]?.evaluation_date ?? null,
    };
  });

  res.json({
    targetDate,
    daily: {
      date: targetDate,
      reports: dailyReports,
      averageScore:
        dailyReports.length > 0
          ? round2(dailyReports.reduce((s, r) => s + (r.overallScore ?? 0), 0) / dailyReports.length)
          : null,
    },
    weekly: {
      startDate: wStartStr,
      endDate: targetDate,
      totalEvaluations: currentWeekReports.length,
      departments: weeklyDepartmentComparison,
      recurringIssues: currentWeekReports
        .filter((r) => r.notes && r.notes.trim())
        .slice(0, 15)
        .map((r) => ({
          reportNumber: r.report_number,
          departmentName: r.department_name_snapshot,
          date: r.evaluation_date,
          note: r.notes,
        })),
    },
    monthly: {
      startDate: mStartStr,
      endDate: targetDate,
      totalEvaluations: monthlyReports.length,
      departments: monthlyDepartmentSummary,
      recommendations: monthlyReports
        .filter((r) => r.improvement_suggestions && r.improvement_suggestions.trim())
        .slice(0, 20)
        .map((r) => ({
          reportNumber: r.report_number,
          departmentName: r.department_name_snapshot,
          date: r.evaluation_date,
          suggestion: r.improvement_suggestions,
        })),
    },
    supervisors: supervisorMetrics,
  });
});

// ============================================================================
// Corrective Actions & Notes Routes
// ============================================================================

apiRouter.get('/corrective-actions', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { departmentId, status, overdueOnly } = req.query as Record<string, string | undefined>;
  const today = todayDateStr();
  const assignedIds =
    user.role === 'supervisor' ? getAssignedDepartmentIdsForSupervisor(user.supervisorId) : null;

  let sql = `
    SELECT ca.*, d.name as department_name, r.report_number
    FROM corrective_actions ca
    JOIN departments d ON d.id = ca.department_id
    LEFT JOIN reports r ON r.id = ca.report_id
    WHERE 1=1
  `;
  const params: unknown[] = [];

  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      sql += ` AND 1=0`;
    } else {
      sql += ` AND ca.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
  }
  if (departmentId) {
    sql += ` AND ca.department_id = ?`;
    params.push(Number(departmentId));
  }
  if (status) {
    sql += ` AND ca.status = ?`;
    params.push(status);
  }

  sql += ` ORDER BY ca.target_date ASC, ca.id DESC`;
  const rows = db.prepare(sql).all(...params) as Array<any>;

  let actions = rows.map((a) => ({
    id: a.id,
    actionCode: a.action_code,
    reportId: a.report_id,
    reportNumber: a.report_number,
    departmentId: a.department_id,
    departmentName: a.department_name,
    problemDescription: a.problem_description,
    rootCause: a.root_cause,
    requiredAction: a.required_action,
    responsiblePerson: a.responsible_person,
    recordedDate: a.recorded_date,
    targetDate: a.target_date,
    status: a.status as CorrectiveActionStatus,
    followupNotes: a.followup_notes,
    verificationResult: a.verification_result,
    createdByName: a.created_by_name,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
    isOverdue: a.status !== 'completed' && a.target_date < today,
  }));

  if (overdueOnly === 'true') {
    actions = actions.filter((a) => a.isOverdue);
  }

  res.json({ actions });
});

apiRouter.post(
  '/corrective-actions',
  requireAuth,
  requireRole('admin', 'production_manager'),
  (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const {
      reportId,
      departmentId,
      problemDescription,
      rootCause,
      requiredAction,
      responsiblePerson,
      recordedDate,
      targetDate,
    } = req.body as {
      reportId?: number | null;
      departmentId?: number;
      problemDescription?: string;
      rootCause?: string;
      requiredAction?: string;
      responsiblePerson?: string;
      recordedDate?: string;
      targetDate?: string;
    };

    if (!departmentId || !problemDescription?.trim() || !requiredAction?.trim() || !responsiblePerson?.trim() || !targetDate) {
      res.status(400).json({ error: 'يرجى استكمال جميع الحقول المطلوبة للإجراء التصحيحي' });
      return;
    }

    const tx = db.transaction(() => {
      const actionCode = nextActionCode();
      const info = db
        .prepare(
          `INSERT INTO corrective_actions (
            action_code, report_id, department_id, problem_description, root_cause,
            required_action, responsible_person, recorded_date, target_date,
            status, created_by_user_id, created_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
        )
        .run(
          actionCode,
          reportId || null,
          departmentId,
          problemDescription.trim(),
          rootCause?.trim() || '',
          requiredAction.trim(),
          responsiblePerson.trim(),
          recordedDate || todayDateStr(),
          targetDate,
          user.id,
          user.fullName
        );
      return { id: Number(info.lastInsertRowid), actionCode };
    });

    const created = tx();
    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CREATE_CORRECTIVE_ACTION',
      entityType: 'corrective_action',
      entityId: created.actionCode,
      details: `إنشاء إجراء تصحيحي: ${problemDescription.trim().slice(0, 80)}`,
    });

    res.status(201).json(created);
  }
);

apiRouter.put('/corrective-actions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const actionId = Number(req.params.id);
  const user = req.user!;
  const existing = db.prepare(`SELECT * FROM corrective_actions WHERE id = ?`).get(actionId) as any;
  if (!existing) {
    res.status(404).json({ error: 'الإجراء التصحيحي غير موجود' });
    return;
  }

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId);
    if (!assigned.includes(existing.department_id)) {
      res.status(403).json({ error: 'غير مصرح لك بتعديل إجراء تصحيحي لقسم آخر' });
      return;
    }
    const { followupNotes } = req.body as { followupNotes?: string };
    db.prepare(
      `UPDATE corrective_actions SET followup_notes = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(followupNotes?.trim() ?? existing.followup_notes, actionId);
    res.json({ ok: true });
    return;
  }

  const {
    problemDescription,
    rootCause,
    requiredAction,
    responsiblePerson,
    targetDate,
    status,
    followupNotes,
    verificationResult,
  } = req.body as {
    problemDescription?: string;
    rootCause?: string;
    requiredAction?: string;
    responsiblePerson?: string;
    targetDate?: string;
    status?: CorrectiveActionStatus;
    followupNotes?: string;
    verificationResult?: string;
  };

  db.prepare(
    `UPDATE corrective_actions SET
      problem_description = ?, root_cause = ?, required_action = ?,
      responsible_person = ?, target_date = ?, status = ?,
      followup_notes = ?, verification_result = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    problemDescription?.trim() || existing.problem_description,
    rootCause !== undefined ? rootCause.trim() : existing.root_cause,
    requiredAction?.trim() || existing.required_action,
    responsiblePerson?.trim() || existing.responsible_person,
    targetDate || existing.target_date,
    status || existing.status,
    followupNotes !== undefined ? followupNotes.trim() : existing.followup_notes,
    verificationResult !== undefined ? verificationResult.trim() : existing.verification_result,
    actionId
  );

  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: 'UPDATE_CORRECTIVE_ACTION',
    entityType: 'corrective_action',
    entityId: existing.action_code,
    details: `تحديث الإجراء التصحيحي (${existing.action_code}) إلى حالة ${status || existing.status}`,
  });

  res.json({ ok: true });
});

// ============================================================================
// Admin Users, Supervisors, Settings & Backup/Restore Routes
// ============================================================================

apiRouter.get('/supervisors', requireAuth, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.user_id, u.username, s.display_name, s.phone, s.notes, s.is_active
       FROM supervisors s
       JOIN users u ON u.id = s.user_id
       ORDER BY s.id ASC`
    )
    .all() as Array<any>;

  const mappings = db
    .prepare(
      `SELECT ds.supervisor_id, d.id as department_id, d.name as department_name
       FROM department_supervisors ds
       JOIN departments d ON d.id = ds.department_id
       WHERE d.is_active = 1`
    )
    .all() as Array<{ supervisor_id: number; department_id: number; department_name: string }>;

  res.json({
    supervisors: rows.map((s) => {
      const assigned = mappings.filter((m) => m.supervisor_id === s.id);
      return {
        id: s.id,
        userId: s.user_id,
        username: s.username,
        displayName: s.display_name,
        phone: s.phone,
        notes: s.notes,
        isActive: Boolean(s.is_active),
        departmentIds: assigned.map((a) => a.department_id),
        departmentNames: assigned.map((a) => a.department_name),
      };
    }),
  });
});

apiRouter.get('/admin/users', requireAuth, requireRole('admin'), (_req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.created_at,
              s.id as supervisor_id, s.phone, s.notes
       FROM users u
       LEFT JOIN supervisors s ON s.user_id = u.id
       ORDER BY u.id ASC`
    )
    .all() as Array<any>;

  const mappings = db
    .prepare(
      `SELECT ds.supervisor_id, d.id as department_id, d.name as department_name
       FROM department_supervisors ds
       JOIN departments d ON d.id = ds.department_id`
    )
    .all() as Array<any>;

  res.json({
    users: users.map((u) => {
      const assigned = u.supervisor_id
        ? mappings.filter((m) => m.supervisor_id === u.supervisor_id)
        : [];
      return {
        id: u.id,
        username: u.username,
        fullName: u.full_name,
        role: u.role,
        isActive: Boolean(u.is_active),
        supervisorId: u.supervisor_id ?? null,
        phone: u.phone || '',
        notes: u.notes || '',
        departmentIds: assigned.map((a) => a.department_id),
        departmentNames: assigned.map((a) => a.department_name),
        createdAt: u.created_at,
      };
    }),
  });
});

apiRouter.post('/admin/users', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const { username, fullName, role, password, phone, departmentIds } = req.body as {
    username?: string;
    fullName?: string;
    role?: UserRole;
    password?: string;
    phone?: string;
    departmentIds?: number[];
  };

  if (!username?.trim() || !fullName?.trim() || !role || !password || password.length < 6) {
    res.status(400).json({ error: 'يرجى إدخال اسم المستخدم والاسم الكامل والدور وكلمة مرور لا تقل عن 6 أحرف' });
    return;
  }

  const creds = hashPassword(password);

  try {
    const tx = db.transaction(() => {
      const uRes = db
        .prepare(
          `INSERT INTO users (username, full_name, role, password_hash, password_salt, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .run(username.trim(), fullName.trim(), role, creds.hash, creds.salt);
      const userId = Number(uRes.lastInsertRowid);

      if (role === 'supervisor') {
        const sRes = db
          .prepare(`INSERT INTO supervisors (user_id, display_name, phone, is_active) VALUES (?, ?, ?, 1)`)
          .run(userId, fullName.trim(), phone?.trim() || '');
        const supervisorId = Number(sRes.lastInsertRowid);
        if (Array.isArray(departmentIds)) {
          const insMap = db.prepare(
            `INSERT OR REPLACE INTO department_supervisors (department_id, supervisor_id) VALUES (?, ?)`
          );
          for (const dId of departmentIds) {
            insMap.run(dId, supervisorId);
          }
        }
      }
      return userId;
    });

    const userId = tx();
    writeAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'CREATE_USER',
      entityType: 'user',
      entityId: userId,
      details: `إنشاء حساب ${fullName.trim()} (${role})`,
    });
    res.status(201).json({ id: userId });
  } catch {
    res.status(400).json({ error: 'اسم المستخدم مسجل مسبقًا' });
  }
});

apiRouter.put('/admin/users/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const userId = Number(req.params.id);
  const { fullName, role, isActive, password, phone, departmentIds } = req.body as {
    fullName?: string;
    role?: UserRole;
    isActive?: boolean;
    password?: string;
    phone?: string;
    departmentIds?: number[];
  };

  const existing = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as any;
  if (!existing) {
    res.status(404).json({ error: 'المستخدم غير موجود' });
    return;
  }

  const nextRole = role || existing.role;
  const nextName = fullName?.trim() || existing.full_name;
  const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active;

  const tx = db.transaction(() => {
    if (password && password.length >= 6) {
      const creds = hashPassword(password);
      db.prepare(
        `UPDATE users SET full_name = ?, role = ?, is_active = ?, password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(nextName, nextRole, nextActive, creds.hash, creds.salt, userId);
    } else {
      db.prepare(
        `UPDATE users SET full_name = ?, role = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(nextName, nextRole, nextActive, userId);
    }

    if (nextRole === 'supervisor') {
      let sup = db.prepare(`SELECT id FROM supervisors WHERE user_id = ?`).get(userId) as
        | { id: number }
        | undefined;
      if (!sup) {
        const sRes = db
          .prepare(`INSERT INTO supervisors (user_id, display_name, phone, is_active) VALUES (?, ?, ?, ?)`)
          .run(userId, nextName, phone?.trim() || '', nextActive);
        sup = { id: Number(sRes.lastInsertRowid) };
      } else {
        db.prepare(
          `UPDATE supervisors SET display_name = ?, phone = COALESCE(?, phone), is_active = ? WHERE id = ?`
        ).run(nextName, phone !== undefined ? phone.trim() : null, nextActive, sup.id);
      }

      if (Array.isArray(departmentIds)) {
        db.prepare(`DELETE FROM department_supervisors WHERE supervisor_id = ?`).run(sup.id);
        const insMap = db.prepare(
          `INSERT OR REPLACE INTO department_supervisors (department_id, supervisor_id) VALUES (?, ?)`
        );
        for (const dId of departmentIds) {
          insMap.run(dId, sup.id);
        }
      }
    }
  });
  tx();

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'UPDATE_USER',
    entityType: 'user',
    entityId: userId,
    details: `تحديث حساب المستخدم: ${nextName}`,
  });

  res.json({ ok: true });
});

apiRouter.get('/settings', requireAuth, (_req, res) => {
  res.json({ settings: getSystemSettings() });
});

apiRouter.put('/settings', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const incoming = req.body as Partial<SystemSettings>;
  const current = getSystemSettings();
  const next: SystemSettings = {
    facilityName: incoming.facilityName?.trim() || current.facilityName,
    allowSupervisorEditReturned:
      typeof incoming.allowSupervisorEditReturned === 'boolean'
        ? incoming.allowSupervisorEditReturned
        : current.allowSupervisorEditReturned,
    allowSupervisorEditApproved:
      typeof incoming.allowSupervisorEditApproved === 'boolean'
        ? incoming.allowSupervisorEditApproved
        : current.allowSupervisorEditApproved,
    ratingThresholds: Array.isArray(incoming.ratingThresholds) && incoming.ratingThresholds.length >= 2
      ? incoming.ratingThresholds
      : current.ratingThresholds,
  };

  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('system_config', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(JSON.stringify(next));

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'UPDATE_SETTINGS',
    entityType: 'settings',
    entityId: 'system_config',
    details: 'تحديث إعدادات النظام وحدود التصنيف',
  });

  res.json({ settings: next });
});

apiRouter.get('/admin/audit-logs', requireAuth, requireRole('admin'), (_req, res) => {
  const logs = db
    .prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150`)
    .all() as Array<any>;
  res.json({
    logs: logs.map((l) => ({
      id: l.id,
      userId: l.user_id,
      userName: l.user_name,
      userRole: l.user_role,
      action: l.action,
      entityType: l.entity_type,
      entityId: l.entity_id,
      details: l.details,
      createdAt: l.created_at,
    })),
  });
});

apiRouter.get('/admin/backup', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const tables = [
    'users',
    'supervisors',
    'departments',
    'department_supervisors',
    'evaluation_criteria',
    'reports',
    'criteria_snapshots',
    'report_scores',
    'report_attachments',
    'report_notes',
    'corrective_actions',
    'audit_logs',
    'system_settings',
  ];

  const payload: Record<string, unknown[]> = {};
  for (const t of tables) {
    payload[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'EXPORT_BACKUP',
    entityType: 'system',
    entityId: 'backup',
    details: 'تصدير نسخة احتياطية كاملة للنظام',
  });

  res.json({
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    facility: 'Almathaq Ops Control',
    data: payload,
  });
});

apiRouter.post('/admin/restore', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const { backupVersion, data } = req.body as {
    backupVersion?: number;
    data?: Record<string, any[]>;
  };

  if (backupVersion !== 1 || !data || !Array.isArray(data.users) || !Array.isArray(data.departments)) {
    res.status(400).json({ error: 'ملف النسخة الاحتياطية غير صالح أو تالف' });
    return;
  }

  try {
    db.pragma('foreign_keys = OFF');
    const tx = db.transaction(() => {
      const clearOrder = [
        'report_attachments',
        'report_scores',
        'criteria_snapshots',
        'report_notes',
        'corrective_actions',
        'reports',
        'evaluation_criteria',
        'department_supervisors',
        'departments',
        'supervisors',
        'audit_logs',
        'system_settings',
        'users',
      ];
      for (const tbl of clearOrder) {
        db.prepare(`DELETE FROM ${tbl}`).run();
      }

      const insertOrder = [...clearOrder].reverse();
      for (const tbl of insertOrder) {
        const rows = data[tbl];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const cols = Object.keys(rows[0]).filter((c) => /^[a-z_]+$/.test(c));
        const placeholders = cols.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...cols.map((c) => row[c]));
        }
      }
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'RESTORE_BACKUP',
    entityType: 'system',
    entityId: 'restore',
    details: 'استعادة بيانات النظام من نسخة احتياطية',
  });

  res.json({ ok: true });
});
