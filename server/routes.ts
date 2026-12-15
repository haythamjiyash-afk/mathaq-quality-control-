import express from 'express';
import {
  calculateEvaluationMetrics,
  computePeriodComparison,
  evaluateAutoApproval,
  getComparisonPeriods,
  round2,
  SYSTEM_AUTO_APPROVAL_LABEL,
} from '../shared/calculations.js';
import type {
  ApprovalMethod,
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
  revokeAllSessions,
  revokeSessionsForUser,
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
import { employeeRouter } from './employeeRoutes.js';
import { foodSafetyRouter } from './foodSafetyRoutes.js';
import { productionPlanningRouter } from './productionPlanningRoutes.js';

export const apiRouter = express.Router();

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
       CASE role WHEN 'admin' THEN 1 WHEN 'production_manager' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END, id ASC`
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

  let adminUser: {
    id: number;
    username: string;
    full_name: string;
    role: UserRole;
    is_active: number;
    supervisor_id: number | null;
  } | undefined;

  try {
    const tx = db.transaction(() => {
      if (isSystemBootstrapped()) {
        throw new Error('ALREADY_BOOTSTRAPPED');
      }

      const activeAdmin = db
        .prepare(`SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1`)
        .get() as { id: number } | undefined;
      if (!activeAdmin) {
        throw new Error('NO_ACTIVE_ADMIN');
      }

      db.prepare(
        `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE role = 'admin'`
      ).run(adminCreds.hash, adminCreds.salt);

      db.prepare(
        `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE role != 'admin'`
      ).run(teamCreds.hash, teamCreds.salt);

      db.prepare(
        `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('bootstrap_locked', 'true', datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
      ).run();
    });
    tx();

    adminUser = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.role, u.is_active, s.id as supervisor_id
         FROM users u LEFT JOIN supervisors s ON s.user_id = u.id
         WHERE u.role = 'admin' AND u.is_active = 1 LIMIT 1`
      )
      .get() as typeof adminUser;
  } catch (err: any) {
    if (err?.message === 'ALREADY_BOOTSTRAPPED') {
      res.status(409).json({ error: 'تم تفعيل النظام مسبقًا. يرجى تسجيل الدخول.' });
      return;
    }
    res.status(409).json({ error: 'تعذر إتمام التفعيل الأولي لعدم توفر حساب مدير نظام نشط.' });
    return;
  }

  if (!adminUser) {
    res.status(409).json({ error: 'تعذر إتمام التفعيل الأولي لعدم توفر حساب مدير نظام نشط.' });
    return;
  }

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

const USERNAME_ALIASES: Record<string, string> = {
  production_manager: 'production',
  'production.manager': 'production',
  hr: 'hr',
  hr_manager: 'hr',
  'hr.manager': 'hr',
  'haytham.jayash': 'haitham_j',
  haytham_jayash: 'haitham_j',
  'akram.aljaradi': 'akram',
  akram_aljaradi: 'akram',
  'hussam.almahya': 'husam',
  hussam_almahya: 'husam',
  'haytham.essa': 'haitham_e',
  haytham_essa: 'haitham_e',
};

apiRouter.post('/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
    return;
  }

  const rawTrimmed = username.trim();
  const canonicalUsername = USERNAME_ALIASES[rawTrimmed.toLowerCase()] || rawTrimmed;

  const userRow = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.password_hash, u.password_salt, u.is_active, s.id as supervisor_id
       FROM users u LEFT JOIN supervisors s ON s.user_id = u.id
       WHERE u.username = ? OR lower(u.username) = lower(?)`
    )
    .get(canonicalUsername, rawTrimmed) as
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

  const resolvedSupId =
    userRow.role === 'supervisor'
      ? resolveSupervisorIdForUser(userRow.supervisor_id ?? null, userRow.id, userRow.full_name)
      : userRow.supervisor_id ?? null;

  let departmentNames: string[] = [];
  if (userRow.role === 'supervisor' && resolvedSupId) {
    const deptRows = db
      .prepare(
        `SELECT d.name FROM department_supervisors ds
         JOIN departments d ON d.id = ds.department_id
         WHERE ds.supervisor_id = ? AND d.is_active = 1
         ORDER BY d.id ASC`
      )
      .all(resolvedSupId) as Array<{ name: string }>;
    departmentNames = deptRows.map((d) => d.name);
  }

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
      supervisorId: resolvedSupId,
      isActive: Boolean(userRow.is_active),
      departmentNames,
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
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
      : null;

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
      : `status IN ('submitted', 'under_review', 'approved', 'needs_corrective_action', 'rejected')`;

  let reportsWhere = `WHERE ${statusFilter}`;
  let scopeAllWhere = `WHERE status != 'draft'`;
  const reportParams: unknown[] = [];
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      reportsWhere += ` AND 1 = 0`;
      scopeAllWhere += ` AND 1 = 0`;
    } else {
      reportsWhere += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      scopeAllWhere += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      reportParams.push(...assignedIds);
    }
  }

  const submittedReports = db
    .prepare(
      `SELECT id, department_id, overall_score, overall_percentage, rating_label, rating_color,
              evaluation_date, notes, status, approval_method
       FROM reports ${reportsWhere}
       ORDER BY evaluation_date DESC, id DESC`
    )
    .all(...reportParams) as Array<{
    id: number;
    department_id: number;
    overall_score: number | null;
    overall_percentage: number | null;
    rating_label: string;
    rating_color: string;
    evaluation_date: string;
    notes: string;
    status: ReportStatus;
    approval_method: ApprovalMethod | null;
  }>;

  const statusTotalsRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved_cnt,
         SUM(CASE WHEN status = 'approved' AND approval_method = 'auto' THEN 1 ELSE 0 END) as auto_approved_cnt,
         SUM(CASE WHEN status IN ('under_review', 'needs_corrective_action') THEN 1 ELSE 0 END) as under_review_cnt,
         SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected_cnt
       FROM reports ${scopeAllWhere}`
    )
    .get(...reportParams) as {
    approved_cnt: number | null;
    auto_approved_cnt: number | null;
    under_review_cnt: number | null;
    rejected_cnt: number | null;
  };

  const recentApprovedRaw = db
    .prepare(
      `SELECT id, report_number, department_id, department_name_snapshot, supervisor_name_snapshot,
              overall_score, overall_percentage, rating_label, approval_method,
              approved_by_name, approved_at, evaluation_date
       FROM reports ${scopeAllWhere} AND status = 'approved'
       ORDER BY COALESCE(approved_at, updated_at) DESC, id DESC
       LIMIT 8`
    )
    .all(...reportParams) as Array<any>;

  const recentApprovedReports = recentApprovedRaw.map((r) => ({
    id: r.id,
    reportNumber: r.report_number,
    departmentId: r.department_id,
    departmentName: r.department_name_snapshot,
    supervisorName: r.supervisor_name_snapshot,
    overallScore: r.overall_score,
    overallPercentage: r.overall_percentage,
    ratingLabel: r.rating_label,
    approvalMethod: (r.approval_method || null) as ApprovalMethod | null,
    approvedByName: r.approved_by_name || null,
    approvedAt: r.approved_at || null,
    evaluationDate: r.evaluation_date,
  }));

  const submittedReportsCount = submittedReports.length;
  const approvedReportsCount = Number(statusTotalsRow?.approved_cnt || 0);
  const autoApprovedReportsCount = Number(statusTotalsRow?.auto_approved_cnt || 0);
  const underReviewReportsCount = Number(statusTotalsRow?.under_review_cnt || 0);
  const rejectedReportsCount = Number(statusTotalsRow?.rejected_cnt || 0);
  const dailyReportsCount = submittedReports.filter((r) => r.evaluation_date === today).length;
  const weeklyReportsCount = submittedReports.filter((r) => r.evaluation_date >= weekAgo).length;
  const monthlyReportsCount = submittedReports.filter((r) => r.evaluation_date >= monthAgo).length;

  let facilityAverageScore: number | null = null;
  let facilityAveragePercentage: number | null = null;
  const scoredSubmitted = submittedReports.filter(
    (r) => typeof r.overall_score === 'number' && Number.isFinite(r.overall_score)
  );
  if (scoredSubmitted.length > 0) {
    const sumScore = scoredSubmitted.reduce((a, r) => a + (r.overall_score ?? 0), 0);
    facilityAverageScore = round2(sumScore / scoredSubmitted.length);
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
      autoApprovedReportsCount,
      underReviewReportsCount,
      rejectedReportsCount,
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
    recentApprovedReports,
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
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
      : null;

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
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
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
    approvalMethod: (r.approval_method || null) as ApprovalMethod | null,
    reviewReason: r.review_reason || null,
    submittedAt: r.submitted_at || (r.status !== 'draft' ? r.created_at : null),
    hasCriticalFoodSafetyViolation: Boolean(r.has_critical_food_safety_violation),
    requiresManagerReview: Boolean(r.requires_manager_review),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function writeApprovalLog(params: {
  reportId: number;
  reportNumber: string;
  departmentId: number;
  departmentName: string;
  supervisorName: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvalMethod: ApprovalMethod;
  decisionStatus: ReportStatus;
  reviewReason: string | null;
  actorUserId: number | null;
  actorName: string;
}): void {
  db.prepare(
    `INSERT INTO approval_logs (
      report_id, report_number, department_id, department_name, supervisor_name,
      submitted_at, approved_at, approval_method, decision_status, review_reason,
      actor_user_id, actor_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.reportId,
    params.reportNumber,
    params.departmentId,
    params.departmentName,
    params.supervisorName,
    params.submittedAt,
    params.approvedAt,
    params.approvalMethod,
    params.decisionStatus,
    params.reviewReason,
    params.actorUserId,
    params.actorName
  );
}

apiRouter.get('/reports/check-duplicate', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const departmentId = Number(req.query.departmentId);
  const evaluationDate = String(req.query.evaluationDate || todayDateStr()).slice(0, 10);
  const shift: ShiftType = 'single';
  const excludeReportId = req.query.excludeReportId ? Number(req.query.excludeReportId) : undefined;

  if (!departmentId || !Number.isFinite(departmentId)) {
    res.json({ duplicate: false, existingReport: null });
    return;
  }

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
    if (!assigned.includes(departmentId)) {
      res.status(403).json({ error: 'غير مصرح لك بالوصول إلى تقارير قسم غير مسند إليك' });
      return;
    }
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
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
    const ownSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
    if (departmentId) {
      const reqDeptId = Number(departmentId);
      if (!assigned.includes(reqDeptId)) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على تقارير قسم غير مسند إليك' });
        return;
      }
    }
    if (supervisorId && ownSupId && Number(supervisorId) !== ownSupId) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على تقارير مشرف آخر' });
      return;
    }
    if (assigned.length === 0) {
      sql += ` AND 1 = 0`;
    } else {
      sql += ` AND department_id IN (${assigned.map(() => '?').join(',')})`;
      params.push(...assigned);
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
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
    if (!assigned.includes(reportRow.department_id)) {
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

apiRouter.post('/reports', requireAuth, requireRole('admin', 'production_manager', 'supervisor'), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const {
    departmentId,
    evaluationDate,
    evaluationTime,
    supervisorName: bodySupervisorName,
    scores,
    disciplineScore,
    notes,
    improvementSuggestions,
    attachments,
    action,
    submissionToken,
    hasCriticalFoodSafetyViolation,
    requiresManagerReview,
  } = req.body as {
    departmentId?: number;
    evaluationDate?: string;
    evaluationTime?: string;
    shift?: ShiftType;
    supervisorName?: string;
    scores?: Array<{ criterionId?: number; originalCriterionId?: number; score: number | null; criterionNote?: string }>;
    disciplineScore?: number | null;
    notes?: string;
    improvementSuggestions?: string;
    attachments?: Array<{ fileName: string; mimeType: string; fileDataUrl: string }>;
    action?: 'draft' | 'submit';
    submissionToken?: string;
    hasCriticalFoodSafetyViolation?: boolean;
    requiresManagerReview?: boolean;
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
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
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
      const targetCritId = Number(s.criterionId ?? s.originalCriterionId ?? 0);
      if (s.score !== null && s.score !== undefined) {
        if (!Number.isFinite(s.score) || s.score < 0 || s.score > 10) {
          res.status(400).json({ error: 'يجب أن تكون جميع درجات المعايير بين 0 و 10' });
          return;
        }
      }
      if (targetCritId > 0) {
        scoreMap.set(targetCritId, {
          score: s.score ?? null,
          note: s.criterionNote?.trim() || '',
        });
      }
    }
  }

  if (disciplineScore !== null && disciplineScore !== undefined) {
    if (!Number.isFinite(disciplineScore) || disciplineScore < 0 || disciplineScore > 10) {
      res.status(400).json({ error: 'درجة الانضباط يجب أن تكون بين 0 و 10' });
      return;
    }
  }

  const missingCriteriaTitles: string[] = [];
  for (const c of activeCriteria) {
    const entry = scoreMap.get(c.id);
    if (entry?.score === null || entry?.score === undefined) {
      missingCriteriaTitles.push(c.title);
    }
  }

  const enteredScores = activeCriteria
    .map((c) => scoreMap.get(c.id)?.score)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));

  if (isSubmitting && enteredScores.length === 0) {
    res.status(400).json({ error: 'يرجى إدخال درجات معايير التقييم بين 0 و 10 قبل الإرسال' });
    return;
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

  const effectiveDiscipline =
    disciplineScore !== null && disciplineScore !== undefined && Number.isFinite(disciplineScore)
      ? disciplineScore
      : null;

  if (enteredScores.length > 0 && effectiveDiscipline !== null) {
    const calc = calculateEvaluationMetrics(enteredScores, effectiveDiscipline, settings.ratingThresholds);
    criteriaAverage = calc.criteriaAverage;
    overallScore = calc.overallScore;
    overallPercentage = calc.overallPercentage;
    ratingLabel = calc.ratingLabel;
    ratingColor = calc.ratingColor;
  } else if (enteredScores.length > 0) {
    criteriaAverage = round2(enteredScores.reduce((a, b) => a + b, 0) / enteredScores.length);
  }

  const supName =
    bodySupervisorName?.trim() ||
    (user.role === 'supervisor' ? user.fullName : dept.supervisor_name || user.fullName);
  const supId = user.role === 'supervisor' ? user.supervisorId : dept.supervisor_id ?? null;

  let hasMissingOrInvalidData = false;
  let missingOrInvalidReason: string | null = null;
  if (isSubmitting) {
    const missingParts: string[] = [];
    if (!supName.trim()) missingParts.push('اسم المشرف');
    if (!evalDate || !evalTime) missingParts.push('تاريخ أو وقت التقييم');
    if (missingCriteriaTitles.length > 0) {
      missingParts.push(`درجات معايير ناقصة (${missingCriteriaTitles.length})`);
    }
    if (effectiveDiscipline === null) {
      missingParts.push('درجة الانضباط وتحمل المسؤولية');
    }
    if (missingParts.length > 0) {
      hasMissingOrInvalidData = true;
      missingOrInvalidReason = `بيانات ناقصة أو غير مكتملة: ${missingParts.join('، ')}`;
    }
  }

  const foodSafetyFlag = Boolean(hasCriticalFoodSafetyViolation);
  const managerReviewFlag = Boolean(requiresManagerReview);

  const autoDecision = isSubmitting
    ? evaluateAutoApproval({
        autoApprovalEnabled: settings.autoApprovalEnabled,
        autoApprovalMinScore: settings.autoApprovalMinScore,
        hasMissingOrInvalidData,
        missingOrInvalidReason,
        overallScore,
        hasCriticalFoodSafetyViolation: foodSafetyFlag,
        requiresManagerReview: managerReviewFlag,
        notes: notes?.trim() || '',
        improvementSuggestions: improvementSuggestions?.trim() || '',
      })
    : null;

  const initialStatus: ReportStatus = isSubmitting ? autoDecision!.status : 'draft';
  const nowTimestampSql = db.prepare(`SELECT datetime('now') as ts`).get() as { ts: string };
  const submittedAtVal = isSubmitting ? nowTimestampSql.ts : null;
  const approvedAtVal = autoDecision?.approved ? nowTimestampSql.ts : null;
  const approvedByNameVal = autoDecision?.approved ? SYSTEM_AUTO_APPROVAL_LABEL : null;
  const approvalMethodVal = autoDecision?.approved ? 'auto' : null;
  const reviewReasonVal = isSubmitting ? autoDecision?.reviewReason || null : null;

  const tx = db.transaction(() => {
    const reportNumber = nextReportNumber();
    const resInsert = db
      .prepare(
        `INSERT INTO reports (
          report_number, submission_token, evaluation_date, evaluation_time, shift,
          department_id, department_name_snapshot, supervisor_id, supervisor_name_snapshot,
          created_by_user_id, created_by_name, updated_by_user_id, updated_by_name,
          criteria_average, discipline_score, overall_score, overall_percentage,
          rating_label, rating_color, notes, improvement_suggestions, status,
          approved_by_user_id, approved_by_name, approved_at,
          approval_method, review_reason, submitted_at,
          has_critical_food_safety_violation, requires_manager_review
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        effectiveDiscipline,
        overallScore,
        overallPercentage,
        ratingLabel,
        ratingColor,
        notes?.trim() || '',
        improvementSuggestions?.trim() || '',
        initialStatus,
        null,
        approvedByNameVal,
        approvedAtVal,
        approvalMethodVal,
        reviewReasonVal,
        submittedAtVal,
        foodSafetyFlag ? 1 : 0,
        managerReviewFlag ? 1 : 0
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

    if (isSubmitting && autoDecision) {
      writeApprovalLog({
        reportId,
        reportNumber,
        departmentId: dept.id,
        departmentName: dept.name,
        supervisorName: supName,
        submittedAt: submittedAtVal,
        approvedAt: approvedAtVal,
        approvalMethod: 'auto',
        decisionStatus: autoDecision.status,
        reviewReason: autoDecision.reviewReason,
        actorUserId: null,
        actorName: autoDecision.approved ? SYSTEM_AUTO_APPROVAL_LABEL : 'فحص الاعتماد التلقائي (النظام)',
      });
    }

    return reportId;
  });

  const reportId = tx();
  const created = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;

  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: !isSubmitting
      ? 'SAVE_DRAFT_REPORT'
      : autoDecision?.approved
        ? 'AUTO_APPROVE_REPORT'
        : 'FLAG_REPORT_FOR_REVIEW',
    entityType: 'report',
    entityId: created.report_number,
    details: !isSubmitting
      ? `حفظ مسودة لقسم ${dept.name}`
      : autoDecision?.approved
        ? `إرسال واعتماد تلقائي بواسطة النظام لقسم ${dept.name} (الأداء: ${overallScore})`
        : `إرسال وتحويل إلى المراجعة لقسم ${dept.name}: ${autoDecision?.reviewReason || ''}`,
  });

  res.status(201).json({ report: mapReportRow(created) });
});

apiRouter.put('/reports/:id', requireAuth, requireRole('admin', 'production_manager', 'supervisor'), (req: AuthenticatedRequest, res) => {
  const reportId = Number(req.params.id);
  const user = req.user!;
  const existing = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;

  if (!existing) {
    res.status(404).json({ error: 'التقرير غير موجود' });
    return;
  }

  const settings = getSystemSettings();

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
    if (!assigned.includes(existing.department_id) || existing.created_by_user_id !== user.id) {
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
    scores,
    disciplineScore,
    notes,
    improvementSuggestions,
    action,
    hasCriticalFoodSafetyViolation,
    requiresManagerReview,
  } = req.body as {
    evaluationDate?: string;
    evaluationTime?: string;
    shift?: ShiftType;
    scores?: Array<{ snapshotCriterionId?: number; criterionId?: number; score: number | null; criterionNote?: string }>;
    disciplineScore?: number | null;
    notes?: string;
    improvementSuggestions?: string;
    action?: 'draft' | 'submit';
    hasCriticalFoodSafetyViolation?: boolean;
    requiresManagerReview?: boolean;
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
      const targetId = Number(s.snapshotCriterionId ?? s.criterionId ?? 0);
      if (s.score !== null && s.score !== undefined && (!Number.isFinite(s.score) || s.score < 0 || s.score > 10)) {
        res.status(400).json({ error: 'الدرجات يجب أن تكون بين 0 و 10' });
        return;
      }
      if (targetId > 0) {
        scoreMap.set(targetId, { score: s.score ?? null, note: s.criterionNote?.trim() || '' });
      }
    }
  }

  if (disciplineScore !== null && disciplineScore !== undefined) {
    if (!Number.isFinite(disciplineScore) || disciplineScore < 0 || disciplineScore > 10) {
      res.status(400).json({ error: 'درجة الانضباط يجب أن تكون بين 0 و 10' });
      return;
    }
  }

  const enteredScores = snapshots
    .map((snap) => scoreMap.get(snap.id)?.score)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));

  if (isSubmitting && enteredScores.length === 0) {
    res.status(400).json({ error: 'يرجى إدخال درجات معايير التقييم بين 0 و 10 قبل الإرسال' });
    return;
  }

  let criteriaAverage: number | null = null;
  let overallScore: number | null = null;
  let overallPercentage: number | null = null;
  let ratingLabel: string | null = null;
  let ratingColor: string | null = null;

  const effectiveDiscipline =
    disciplineScore !== null && disciplineScore !== undefined && Number.isFinite(disciplineScore)
      ? disciplineScore
      : null;

  if (enteredScores.length > 0 && effectiveDiscipline !== null) {
    const calc = calculateEvaluationMetrics(enteredScores, effectiveDiscipline, settings.ratingThresholds);
    criteriaAverage = calc.criteriaAverage;
    overallScore = calc.overallScore;
    overallPercentage = calc.overallPercentage;
    ratingLabel = calc.ratingLabel;
    ratingColor = calc.ratingColor;
  } else if (enteredScores.length > 0) {
    criteriaAverage = round2(enteredScores.reduce((a, b) => a + b, 0) / enteredScores.length);
  }

  const nextNotes = notes !== undefined ? notes.trim() : existing.notes;
  const nextSuggestions =
    improvementSuggestions !== undefined ? improvementSuggestions.trim() : existing.improvement_suggestions;
  const foodSafetyFlag =
    typeof hasCriticalFoodSafetyViolation === 'boolean'
      ? hasCriticalFoodSafetyViolation
      : Boolean(existing.has_critical_food_safety_violation);
  const managerReviewFlag =
    typeof requiresManagerReview === 'boolean'
      ? requiresManagerReview
      : Boolean(existing.requires_manager_review);

  const wasAlreadyApproved = existing.status === 'approved';
  const nowTimestampSql = db.prepare(`SELECT datetime('now') as ts`).get() as { ts: string };

  let nextStatus: ReportStatus = existing.status as ReportStatus;
  let nextApprovedByUserId: number | null = existing.approved_by_user_id ?? null;
  let nextApprovedByName: string | null = existing.approved_by_name ?? null;
  let nextApprovedAt: string | null = existing.approved_at ?? null;
  let nextApprovalMethod: ApprovalMethod | null = existing.approval_method ?? null;
  let nextReviewReason: string | null = existing.review_reason ?? null;
  let nextSubmittedAt: string | null = existing.submitted_at ?? null;
  let autoDecisionForLog: ReturnType<typeof evaluateAutoApproval> | null = null;

  if (!wasAlreadyApproved) {
    if (!isSubmitting) {
      nextStatus = 'draft';
    } else {
      const missingCount = snapshots.length - enteredScores.length;
      const hasMissingOrInvalidData = missingCount > 0 || effectiveDiscipline === null;
      const missingReason = hasMissingOrInvalidData
        ? `بيانات ناقصة أو غير مكتملة (${missingCount > 0 ? `${missingCount} معايير بدون درجة` : ''}${missingCount > 0 && effectiveDiscipline === null ? '، ' : ''}${effectiveDiscipline === null ? 'درجة الانضباط غير مدخلة' : ''})`
        : null;

      autoDecisionForLog = evaluateAutoApproval({
        autoApprovalEnabled: settings.autoApprovalEnabled,
        autoApprovalMinScore: settings.autoApprovalMinScore,
        hasMissingOrInvalidData,
        missingOrInvalidReason: missingReason,
        overallScore,
        hasCriticalFoodSafetyViolation: foodSafetyFlag,
        requiresManagerReview: managerReviewFlag,
        notes: nextNotes,
        improvementSuggestions: nextSuggestions,
      });

      nextStatus = autoDecisionForLog.status;
      nextSubmittedAt = existing.submitted_at || nowTimestampSql.ts;
      if (autoDecisionForLog.approved) {
        nextApprovedByUserId = null;
        nextApprovedByName = SYSTEM_AUTO_APPROVAL_LABEL;
        nextApprovedAt = nowTimestampSql.ts;
        nextApprovalMethod = 'auto';
        nextReviewReason = null;
      } else {
        nextApprovedByUserId = null;
        nextApprovedByName = null;
        nextApprovedAt = null;
        nextApprovalMethod = null;
        nextReviewReason = autoDecisionForLog.reviewReason;
      }
    }
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE reports SET
        evaluation_date = ?, evaluation_time = ?, shift = ?,
        updated_by_user_id = ?, updated_by_name = ?,
        criteria_average = ?, discipline_score = ?, overall_score = ?, overall_percentage = ?,
        rating_label = ?, rating_color = ?,
        notes = ?, improvement_suggestions = ?, status = ?,
        approved_by_user_id = ?, approved_by_name = ?, approved_at = ?,
        approval_method = ?, review_reason = ?, submitted_at = ?,
        has_critical_food_safety_violation = ?, requires_manager_review = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextEvalDate,
      evaluationTime || existing.evaluation_time,
      nextShift,
      user.id,
      user.fullName,
      criteriaAverage,
      effectiveDiscipline,
      overallScore,
      overallPercentage,
      ratingLabel,
      ratingColor,
      nextNotes,
      nextSuggestions,
      nextStatus,
      nextApprovedByUserId,
      nextApprovedByName,
      nextApprovedAt,
      nextApprovalMethod,
      nextReviewReason,
      nextSubmittedAt,
      foodSafetyFlag ? 1 : 0,
      managerReviewFlag ? 1 : 0,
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

    if (!wasAlreadyApproved && isSubmitting && autoDecisionForLog) {
      writeApprovalLog({
        reportId,
        reportNumber: existing.report_number,
        departmentId: existing.department_id,
        departmentName: existing.department_name_snapshot,
        supervisorName: existing.supervisor_name_snapshot,
        submittedAt: nextSubmittedAt,
        approvedAt: nextApprovedAt,
        approvalMethod: 'auto',
        decisionStatus: autoDecisionForLog.status,
        reviewReason: autoDecisionForLog.reviewReason,
        actorUserId: null,
        actorName: autoDecisionForLog.approved
          ? SYSTEM_AUTO_APPROVAL_LABEL
          : 'فحص الاعتماد التلقائي (النظام)',
      });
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
    details: `تعديل التقرير (${existing.report_number}) — الحالة: ${nextStatus}`,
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
    const { status, reviewReason } = req.body as {
      status?: ReportStatus;
      reviewReason?: string;
    };
    const allowed: ReportStatus[] = ['under_review', 'approved', 'needs_corrective_action', 'rejected'];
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

    // Double-approval guard: forbid approving an already approved report
    if (status === 'approved' && existing.status === 'approved') {
      res.status(409).json({
        error: 'تم اعتماد هذا التقرير مسبقًا ولا يمكن اعتماده مرتين',
        code: 'ALREADY_APPROVED',
      });
      return;
    }

    if (status === 'rejected' && (!reviewReason || !reviewReason.trim())) {
      res.status(400).json({ error: 'يرجى توضيح سبب رفض التقرير' });
      return;
    }

    const user = req.user!;
    const nowRow = db.prepare(`SELECT datetime('now') as ts`).get() as { ts: string };
    const nextApprovedAt = status === 'approved' ? nowRow.ts : null;
    const nextApprovedById = status === 'approved' ? user.id : null;
    const nextApprovedByName = status === 'approved' ? user.fullName : null;
    const nextApprovalMethod: ApprovalMethod | null = status === 'approved' ? 'manual' : null;
    const nextReviewReason =
      status === 'approved'
        ? null
        : reviewReason?.trim() || existing.review_reason || null;
    const submittedAtVal = existing.submitted_at || existing.created_at;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE reports SET
          status = ?,
          approved_by_user_id = ?,
          approved_by_name = ?,
          approved_at = ?,
          approval_method = ?,
          review_reason = ?,
          updated_by_user_id = ?, updated_by_name = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        status,
        nextApprovedById,
        nextApprovedByName,
        nextApprovedAt,
        nextApprovalMethod,
        nextReviewReason,
        user.id,
        user.fullName,
        reportId
      );

      writeApprovalLog({
        reportId,
        reportNumber: existing.report_number,
        departmentId: existing.department_id,
        departmentName: existing.department_name_snapshot,
        supervisorName: existing.supervisor_name_snapshot,
        submittedAt: submittedAtVal,
        approvedAt: nextApprovedAt,
        approvalMethod: 'manual',
        decisionStatus: status,
        reviewReason: nextReviewReason,
        actorUserId: user.id,
        actorName: user.fullName,
      });
    });
    tx();

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CHANGE_REPORT_STATUS',
      entityType: 'report',
      entityId: existing.report_number,
      details: `تغيير حالة التقرير ${existing.report_number} إلى ${status}${nextReviewReason ? ` (${nextReviewReason})` : ''}`,
    });

    const updated = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId) as any;
    res.json({ report: mapReportRow(updated) });
  }
);

apiRouter.get('/approval-logs', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { method, status, departmentId, search } = req.query as Record<string, string | undefined>;
  const assignedIds =
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
      : null;

  if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
    res.status(403).json({ error: 'غير مصرح لك بالاطلاع على سجل اعتماد قسم غير مسند إليك' });
    return;
  }

  let sql = `SELECT * FROM approval_logs WHERE 1=1`;
  const params: unknown[] = [];

  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      sql += ` AND 1=0`;
    } else {
      sql += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
  }

  if (method === 'auto' || method === 'manual') {
    sql += ` AND approval_method = ?`;
    params.push(method);
  }
  if (status) {
    sql += ` AND decision_status = ?`;
    params.push(status);
  }
  if (departmentId) {
    sql += ` AND department_id = ?`;
    params.push(Number(departmentId));
  }
  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    sql += ` AND (report_number LIKE ? OR department_name LIKE ? OR supervisor_name LIKE ? OR COALESCE(review_reason, '') LIKE ?)`;
    params.push(q, q, q, q);
  }

  sql += ` ORDER BY id DESC LIMIT 300`;

  const rows = db.prepare(sql).all(...params) as Array<any>;
  res.json({
    logs: rows.map((l) => ({
      id: l.id,
      reportId: l.report_id,
      reportNumber: l.report_number,
      departmentId: l.department_id,
      departmentName: l.department_name,
      supervisorName: l.supervisor_name,
      submittedAt: l.submitted_at,
      approvedAt: l.approved_at,
      approvalMethod: l.approval_method,
      decisionStatus: l.decision_status,
      reviewReason: l.review_reason,
      actorUserId: l.actor_user_id,
      actorName: l.actor_name,
      createdAt: l.created_at,
    })),
  });
});

// ============================================================================
// Analytics Reports Routes (Daily, Weekly, Monthly, Supervisor Performance)
// ============================================================================

apiRouter.get('/analytics/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const rawDate = (req.query.date as string) || todayDateStr();
  const periods = getComparisonPeriods(rawDate);
  const targetDate = periods.targetDate;
  const assignedIds =
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
      : null;

  let whereBase = `WHERE status IN ('submitted', 'under_review', 'approved', 'needs_corrective_action', 'rejected')`;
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

  // التقييمات المعتمدة فقط لأغراض المقارنة وحساب متوسطات الفترات
  let whereApproved = `WHERE status = 'approved' AND overall_score IS NOT NULL`;
  const approvedParams: unknown[] = [];
  if (assignedIds !== null) {
    if (assignedIds.length === 0) {
      whereApproved += ` AND 1=0`;
    } else {
      whereApproved += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      approvedParams.push(...assignedIds);
    }
  }

  const allApprovedReports = db
    .prepare(
      `SELECT id, department_id, overall_score, discipline_score, evaluation_date
       FROM reports ${whereApproved}
       ORDER BY evaluation_date DESC, id DESC`
    )
    .all(...approvedParams) as Array<{
    id: number;
    department_id: number;
    overall_score: number;
    discipline_score: number | null;
    evaluation_date: string;
  }>;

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

  const {
    currentStart: wStartStr,
    previousStart: wPrevStartStr,
    previousEnd: wPrevEndStr,
  } = periods.weekly;
  const {
    currentStart: mStartStr,
    previousStart: mPrevStartStr,
    previousEnd: mPrevEndStr,
  } = periods.monthly;

  const currentWeekAll = allReports.filter(
    (r) => r.evaluation_date >= wStartStr && r.evaluation_date <= targetDate
  );
  const currentWeekApproved = allApprovedReports.filter(
    (r) => r.evaluation_date >= wStartStr && r.evaluation_date <= targetDate
  );
  const prevWeekApproved = allApprovedReports.filter(
    (r) => r.evaluation_date >= wPrevStartStr && r.evaluation_date <= wPrevEndStr
  );

  const currentMonthAll = allReports.filter(
    (r) => r.evaluation_date >= mStartStr && r.evaluation_date <= targetDate
  );
  const currentMonthApproved = allApprovedReports.filter(
    (r) => r.evaluation_date >= mStartStr && r.evaluation_date <= targetDate
  );
  const prevMonthApproved = allApprovedReports.filter(
    (r) => r.evaluation_date >= mPrevStartStr && r.evaluation_date <= mPrevEndStr
  );

  const depts = db
    .prepare(`SELECT id, name FROM departments WHERE is_active = 1`)
    .all() as Array<{ id: number; name: string }>;

  const weeklyDepartmentComparison = depts
    .filter((d) => assignedIds === null || assignedIds.includes(d.id))
    .map((dept) => {
      const curScores = currentWeekApproved
        .filter((r) => r.department_id === dept.id)
        .map((r) => r.overall_score);
      const prevScores = prevWeekApproved
        .filter((r) => r.department_id === dept.id)
        .map((r) => r.overall_score);

      const comparison = computePeriodComparison(curScores, prevScores);
      return {
        departmentId: dept.id,
        departmentName: dept.name,
        currentAverage: comparison.currentAverage,
        previousAverage: comparison.previousAverage,
        delta: comparison.delta,
        deltaPercentage: comparison.deltaPercentage,
        trendStatus: comparison.trendStatus,
        trendLabel: comparison.trendLabel,
        evaluationsCount: curScores.length,
        previousEvaluationsCount: prevScores.length,
      };
    });

  const monthlyDepartmentSummary = depts
    .filter((d) => assignedIds === null || assignedIds.includes(d.id))
    .map((dept) => {
      const allInMonth = currentMonthAll.filter((r) => r.department_id === dept.id);
      const curApproved = currentMonthApproved.filter((r) => r.department_id === dept.id);
      const prevApproved = prevMonthApproved.filter((r) => r.department_id === dept.id);

      const curScores = curApproved.map((r) => r.overall_score);
      const prevScores = prevApproved.map((r) => r.overall_score);
      const comparison = computePeriodComparison(curScores, prevScores);

      const validDisciplines = curApproved
        .map((r) => r.discipline_score)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const discAvg =
        validDisciplines.length > 0
          ? round2(validDisciplines.reduce((s, v) => s + v, 0) / validDisciplines.length)
          : null;

      return {
        departmentId: dept.id,
        departmentName: dept.name,
        evaluationsCount: allInMonth.length,
        approvedCount: curApproved.length,
        previousEvaluationsCount: prevApproved.length,
        averageScore: comparison.currentAverage,
        averagePercentage:
          comparison.currentAverage !== null ? round2((comparison.currentAverage / 10) * 100) : null,
        disciplineAverage: discAvg,
        currentAverage: comparison.currentAverage,
        previousAverage: comparison.previousAverage,
        delta: comparison.delta,
        deltaPercentage: comparison.deltaPercentage,
        trendStatus: comparison.trendStatus,
        trendLabel: comparison.trendLabel,
      };
    });

  let supSql = `
    SELECT s.id, s.display_name, u.id as user_id
    FROM supervisors s
    JOIN users u ON u.id = s.user_id
    WHERE s.is_active = 1
  `;
  const supParams: unknown[] = [];
  if (user.role === 'supervisor') {
    const resolvedSupId = resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName);
    if (resolvedSupId) {
      supSql += ` AND s.id = ?`;
      supParams.push(resolvedSupId);
    } else {
      supSql += ` AND 1 = 0`;
    }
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
      previousStartDate: wPrevStartStr,
      previousEndDate: wPrevEndStr,
      totalEvaluations: currentWeekApproved.length,
      previousTotalEvaluations: prevWeekApproved.length,
      departments: weeklyDepartmentComparison,
      recurringIssues: currentWeekAll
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
      previousStartDate: mPrevStartStr,
      previousEndDate: mPrevEndStr,
      totalEvaluations: currentMonthAll.length,
      approvedTotalEvaluations: currentMonthApproved.length,
      previousTotalEvaluations: prevMonthApproved.length,
      departments: monthlyDepartmentSummary,
      recommendations: currentMonthAll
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
    user.role === 'supervisor'
      ? getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
      : null;

  if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
    res.status(403).json({ error: 'غير مصرح لك بالاطلاع على إجراءات تصحيحية لقسم غير مسند إليك' });
    return;
  }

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

apiRouter.put('/corrective-actions/:id', requireAuth, requireRole('admin', 'production_manager', 'supervisor'), (req: AuthenticatedRequest, res) => {
  const actionId = Number(req.params.id);
  const user = req.user!;
  const existing = db.prepare(`SELECT * FROM corrective_actions WHERE id = ?`).get(actionId) as any;
  if (!existing) {
    res.status(404).json({ error: 'الإجراء التصحيحي غير موجود' });
    return;
  }

  if (user.role === 'supervisor') {
    const assigned = getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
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

apiRouter.get('/supervisors', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const resolvedSupId =
    user.role === 'supervisor'
      ? resolveSupervisorIdForUser(user.supervisorId, user.id, user.fullName)
      : null;

  let supSql = `
    SELECT s.id, s.user_id, u.username, s.display_name, s.phone, s.notes, s.is_active
    FROM supervisors s
    JOIN users u ON u.id = s.user_id
  `;
  const supParams: unknown[] = [];
  if (user.role === 'supervisor') {
    if (!resolvedSupId) {
      res.json({ supervisors: [] });
      return;
    }
    supSql += ` WHERE s.id = ?`;
    supParams.push(resolvedSupId);
  }
  supSql += ` ORDER BY s.id ASC`;

  const rows = db.prepare(supSql).all(...supParams) as Array<any>;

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
    if (!nextActive || (password && password.length >= 6) || nextRole !== existing.role) {
      revokeSessionsForUser(userId);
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

  let nextMinScore = current.autoApprovalMinScore;
  if (incoming.autoApprovalMinScore !== undefined) {
    const num = Number(incoming.autoApprovalMinScore);
    if (!Number.isFinite(num) || num < 0 || num > 10) {
      res.status(400).json({ error: 'حد الاعتماد التلقائي يجب أن يكون رقمًا بين 0 و 10' });
      return;
    }
    nextMinScore = round2(num);
  }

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
    autoApprovalEnabled:
      typeof incoming.autoApprovalEnabled === 'boolean'
        ? incoming.autoApprovalEnabled
        : current.autoApprovalEnabled,
    autoApprovalMinScore: nextMinScore,
    ratingThresholds: Array.isArray(incoming.ratingThresholds) && incoming.ratingThresholds.length >= 2
      ? incoming.ratingThresholds
      : current.ratingThresholds,
    employeeRatingThresholds:
      Array.isArray(incoming.employeeRatingThresholds) && incoming.employeeRatingThresholds.length >= 2
        ? incoming.employeeRatingThresholds.map((t) => ({
            id: String(t.id || ''),
            label: String(t.label || '').trim() || 'غير مصنف',
            minPercentage: Math.max(0, Math.min(100, round2(Number(t.minPercentage) || 0))),
            color: t.color || 'blue',
          }))
        : current.employeeRatingThresholds,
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
    details: `تحديث إعدادات النظام (الاعتماد التلقائي: ${next.autoApprovalEnabled ? 'مفعل' : 'موقوف'}، الحد الأدنى: ${next.autoApprovalMinScore})`,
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
    'products',
    'production_plans',
    'production_plan_items',
    'production_plan_revisions',
    'reports',
    'approval_logs',
    'criteria_snapshots',
    'report_scores',
    'report_attachments',
    'report_notes',
    'corrective_actions',
    'temperature_checkpoints',
    'temperature_logs',
    'hygiene_checklist_templates',
    'hygiene_inspections',
    'hygiene_inspection_items',
    'product_quality_checks',
    'food_safety_violations',
    'employees',
    'employee_transfers',
    'employee_attendance',
    'employee_evaluations',
    'employee_evaluation_scores',
    'employee_evaluation_revisions',
    'employee_incentives',
    'audit_logs',
    'system_settings',
  ];

  const payload: Record<string, unknown[]> = {};
  for (const t of tables) {
    if (t === 'users') {
      payload[t] = db
        .prepare(
          `SELECT id, username, full_name, role, is_active, created_at, updated_at FROM users`
        )
        .all();
    } else {
      payload[t] = db.prepare(`SELECT * FROM ${t}`).all();
    }
  }

  writeAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.role,
    action: 'EXPORT_BACKUP',
    entityType: 'system',
    entityId: 'backup',
    details: 'تصدير نسخة احتياطية للنظام (بدون تجزئات كلمات المرور)',
  });

  res.json({
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    facility: 'Almathaq Ops Control',
    data: payload,
  });
});

apiRouter.post('/admin/restore', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
    return;
  }

  const { backupVersion, data } = req.body as {
    backupVersion?: number;
    data?: Record<string, any[]>;
  };

  if (
    backupVersion !== 1 ||
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    !Array.isArray(data.users) ||
    data.users.length === 0 ||
    !Array.isArray(data.departments)
  ) {
    res.status(400).json({ error: 'ملف النسخة الاحتياطية غير صالح أو يفتقر لبيانات المستخدمين والأقسام' });
    return;
  }

  const foodSafetyTables = [
    'food_safety_violations',
    'product_quality_checks',
    'hygiene_inspection_items',
    'hygiene_inspections',
    'hygiene_checklist_templates',
    'temperature_logs',
    'temperature_checkpoints',
  ] as const;

  const planningTables = [
    'production_plan_revisions',
    'production_plan_items',
    'production_plans',
    'products',
  ] as const;

  const coreClearOrder = [
    'employee_incentives',
    'employee_evaluation_revisions',
    'employee_evaluation_scores',
    'employee_evaluations',
    'employee_attendance',
    'employee_transfers',
    'employees',
    'approval_logs',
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

  const allAllowedTables = [...foodSafetyTables, ...planningTables, ...coreClearOrder];

  for (const tbl of allAllowedTables) {
    const tblData = data[tbl];
    if (tblData !== undefined && !Array.isArray(tblData)) {
      res.status(400).json({ error: `بنية جدول (${tbl}) في النسخة الاحتياطية غير صالحة` });
      return;
    }
    if (Array.isArray(tblData)) {
      for (const row of tblData) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          res.status(400).json({ error: `يحتوي جدول (${tbl}) على سجل غير صالح` });
          return;
        }
      }
    }
  }

  // Legacy backup compatibility: if the backup omits food safety tables,
  // preserve current food safety & quality records rather than clearing them.
  const foodSafetyClearOrder: string[] = [];
  if (data.food_safety_violations !== undefined) {
    foodSafetyClearOrder.push('food_safety_violations');
  }
  if (data.product_quality_checks !== undefined) {
    foodSafetyClearOrder.push('product_quality_checks');
  }
  if (data.hygiene_inspections !== undefined || data.hygiene_inspection_items !== undefined) {
    foodSafetyClearOrder.push('hygiene_inspection_items');
  }
  if (data.hygiene_inspections !== undefined) {
    foodSafetyClearOrder.push('hygiene_inspections');
  }
  if (data.hygiene_checklist_templates !== undefined) {
    foodSafetyClearOrder.push('hygiene_checklist_templates');
  }
  if (data.temperature_checkpoints !== undefined || data.temperature_logs !== undefined) {
    foodSafetyClearOrder.push('temperature_logs');
  }
  if (data.temperature_checkpoints !== undefined) {
    foodSafetyClearOrder.push('temperature_checkpoints');
  }

  // Legacy backup compatibility: if the backup omits all production planning tables,
  // preserve current products/plans/items/revisions rather than clearing them.
  let planningClearOrder: string[] = [];
  if (data.products !== undefined) {
    planningClearOrder = [
      'production_plan_revisions',
      'production_plan_items',
      'production_plans',
      'products',
    ];
  } else if (data.production_plans !== undefined) {
    planningClearOrder = [
      'production_plan_revisions',
      'production_plan_items',
      'production_plans',
    ];
  } else {
    if (data.production_plan_revisions !== undefined) {
      planningClearOrder.push('production_plan_revisions');
    }
    if (data.production_plan_items !== undefined) {
      planningClearOrder.push('production_plan_items');
    }
  }

  const preserveExistingFoodSafetyData = foodSafetyClearOrder.length === 0;
  const preserveExistingPlanningData = planningClearOrder.length === 0;
  const clearOrder = [...foodSafetyClearOrder, ...planningClearOrder, ...coreClearOrder];

  const allowedRoles = new Set<UserRole>(['admin', 'production_manager', 'supervisor', 'hr']);
  const existingCredsByUsername = new Map<string, { password_hash: string; password_salt: string }>();
  const existingUsers = db
    .prepare(`SELECT username, password_hash, password_salt FROM users`)
    .all() as Array<{ username: string; password_hash: string; password_salt: string }>;
  for (const u of existingUsers) {
    existingCredsByUsername.set(u.username, {
      password_hash: u.password_hash || '',
      password_salt: u.password_salt || '',
    });
  }

  const resolvedUserCredsByUsername = new Map<string, { hash: string; salt: string }>();
  const seenUsernames = new Set<string>();
  let activeAdminCount = 0;

  for (const rawUser of data.users) {
    const username = typeof rawUser.username === 'string' ? rawUser.username.trim() : '';
    const fullName = typeof rawUser.full_name === 'string' ? rawUser.full_name.trim() : '';
    const role = typeof rawUser.role === 'string' ? (rawUser.role as UserRole) : ('' as UserRole);
    const isActive = rawUser.is_active === undefined ? true : Boolean(Number(rawUser.is_active));

    if (!username || !fullName || !allowedRoles.has(role)) {
      res.status(400).json({ error: 'تحتوي النسخة الاحتياطية على بيانات مستخدم غير مكتملة أو بدور غير صالح' });
      return;
    }
    if (seenUsernames.has(username.toLowerCase())) {
      res.status(400).json({ error: `تحتوي النسخة الاحتياطية على اسم مستخدم مكرر: ${username}` });
      return;
    }
    seenUsernames.add(username.toLowerCase());

    const hasInlineHash = typeof rawUser.password_hash === 'string' && rawUser.password_hash.trim().length > 0;
    const hasInlineSalt = typeof rawUser.password_salt === 'string' && rawUser.password_salt.trim().length > 0;
    if (hasInlineHash !== hasInlineSalt) {
      res.status(400).json({ error: `بيانات التشفير غير مكتملة للحساب: ${username}` });
      return;
    }
    if (hasInlineHash && hasInlineSalt) {
      if (
        !/^[0-9a-f]{32,}$/i.test(rawUser.password_hash.trim()) ||
        !/^[0-9a-f]{16,}$/i.test(rawUser.password_salt.trim())
      ) {
        res.status(400).json({ error: `صيغة كلمة المرور المشفرة غير صالحة للحساب: ${username}` });
        return;
      }
    }

    const prior = existingCredsByUsername.get(username);
    const resolvedHash = hasInlineHash ? rawUser.password_hash.trim() : prior?.password_hash || '';
    const resolvedSalt = hasInlineSalt ? rawUser.password_salt.trim() : prior?.password_salt || '';

    if (role === 'admin' && (!resolvedHash || !resolvedSalt)) {
      res.status(400).json({
        error: `مرفوض: لا يمكن استعادة حساب مدير النظام (${username}) بدون كلمة مرور مشفرة صالحة`,
      });
      return;
    }

    if (isActive && (!resolvedHash || !resolvedSalt)) {
      res.status(400).json({
        error: `مرفوض: الحساب النشط (${username}) يفتقر إلى بيانات اعتماد مشفرة صالحة في النسخة والحالية`,
      });
      return;
    }

    if (username === req.user.username && (role !== 'admin' || !isActive)) {
      res.status(400).json({
        error: 'مرفوض: لا يمكن استعادة نسخة تعطل حساب مدير النظام المنفذ للعملية أو تخفض صلاحيته',
      });
      return;
    }

    if (role === 'admin' && isActive) {
      activeAdminCount += 1;
    }

    resolvedUserCredsByUsername.set(username, { hash: resolvedHash, salt: resolvedSalt });
  }

  if (activeAdminCount < 1) {
    res.status(400).json({
      error: 'مرفوض: يجب أن تحتوي النسخة الاحتياطية على حساب مدير نظام نشط واحد على الأقل بكلمة مرور مشفرة',
    });
    return;
  }

  class RestoreIntegrityError extends Error {}

  const priorPlanSequenceRow = preserveExistingPlanningData
    ? (db
        .prepare(`SELECT value_json FROM system_settings WHERE key = 'production_plan_sequence'`)
        .get() as { value_json: string } | undefined)
    : undefined;

  const preservedFoodSafetySettingsKeys = [
    'hygiene_inspection_sequence',
    'quality_check_sequence',
    'violation_sequence',
    'food_safety_config',
  ];
  const priorFoodSafetySettingsRows = preserveExistingFoodSafetyData
    ? (db
        .prepare(
          `SELECT key, value_json FROM system_settings WHERE key IN (${preservedFoodSafetySettingsKeys
            .map(() => '?')
            .join(',')})`
        )
        .all(...preservedFoodSafetySettingsKeys) as Array<{ key: string; value_json: string }>)
    : [];

  try {
    db.pragma('foreign_keys = OFF');
    const tx = db.transaction(() => {
      for (const tbl of clearOrder) {
        db.prepare(`DELETE FROM ${tbl}`).run();
      }

      const insertOrder = [...clearOrder].reverse();
      for (const tbl of insertOrder) {
        const rows = data[tbl];
        if (!Array.isArray(rows) || rows.length === 0) continue;

        const schemaCols = db
          .prepare(`PRAGMA table_info(${tbl})`)
          .all() as Array<{ name: string }>;
        const allowedCols = new Set(schemaCols.map((c) => c.name));

        const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r)))).filter((c) =>
          allowedCols.has(c)
        );
        if (cols.length === 0) {
          throw new RestoreIntegrityError(`لا توجد أعمدة صالحة للإدراج في جدول (${tbl})`);
        }

        if (tbl === 'users') {
          const insertCols = [...cols];
          if (!insertCols.includes('password_hash')) insertCols.push('password_hash');
          if (!insertCols.includes('password_salt')) insertCols.push('password_salt');
          const placeholders = insertCols.map(() => '?').join(',');
          const stmt = db.prepare(`INSERT INTO users (${insertCols.join(',')}) VALUES (${placeholders})`);
          for (const row of rows) {
            const uname = String(row.username || '').trim();
            const creds = resolvedUserCredsByUsername.get(uname);
            stmt.run(
              ...insertCols.map((c) => {
                if (c === 'password_hash') return creds?.hash || '';
                if (c === 'password_salt') return creds?.salt || '';
                return row[c];
              })
            );
          }
          continue;
        }

        const placeholders = cols.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...cols.map((c) => row[c]));
        }
      }

      if (preserveExistingPlanningData && priorPlanSequenceRow) {
        const restoredSeq = db
          .prepare(`SELECT value_json FROM system_settings WHERE key = 'production_plan_sequence'`)
          .get();
        if (!restoredSeq) {
          db.prepare(
            `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('production_plan_sequence', ?, datetime('now'))`
          ).run(priorPlanSequenceRow.value_json);
        }
      }

      if (preserveExistingFoodSafetyData && priorFoodSafetySettingsRows.length > 0) {
        for (const sRow of priorFoodSafetySettingsRows) {
          const exists = db
            .prepare(`SELECT key FROM system_settings WHERE key = ?`)
            .get(sRow.key);
          if (!exists) {
            db.prepare(
              `INSERT INTO system_settings (key, value_json, updated_at) VALUES (?, ?, datetime('now'))`
            ).run(sRow.key, sRow.value_json);
          }
        }
      }

      db.prepare(
        `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('bootstrap_locked', 'true', datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
      ).run();

      const fkViolations = db.prepare(`PRAGMA foreign_key_check`).all();
      if (fkViolations.length > 0) {
        throw new RestoreIntegrityError('مرفوض: تعارضت العلاقات والمفاتيح الأجنبية في النسخة الاحتياطية');
      }

      // Invalidate all pre-restore active sessions atomically upon successful restore
      revokeAllSessions();
    });
    tx();
  } catch (err: any) {
    if (err instanceof RestoreIntegrityError) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(400).json({
      error: 'تعذر استعادة النسخة الاحتياطية: البيانات غير متوافقة مع قيود قاعدة البيانات',
    });
    return;
  } finally {
    db.pragma('foreign_keys = ON');
  }

  writeAuditLog({
    userId: req.user.id,
    userName: req.user.fullName,
    userRole: req.user.role,
    action: 'RESTORE_BACKUP',
    entityType: 'system',
    entityId: 'restore',
    details: 'استعادة بيانات النظام من نسخة احتياطية وإلغاء جميع الجلسات السابقة',
  });

  clearSessionCookie(res);
  res.json({ ok: true, sessionsRevoked: true });
});

apiRouter.use(employeeRouter);
apiRouter.use(productionPlanningRouter);
apiRouter.use('/food-safety', foodSafetyRouter);


