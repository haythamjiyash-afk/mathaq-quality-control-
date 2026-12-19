import express from 'express';
import type {
  CorrectiveActionStatus,
  FoodSafetyDashboardSummary,
  FoodSafetyDepartmentSummaryRow,
  FoodSafetyPolicyConfig,
  FoodSafetyViolation,
  HygieneCategory,
  HygieneChecklistTemplate,
  HygieneInspection,
  HygieneInspectionItem,
  HygieneItemResult,
  HygieneOverallResult,
  ProductQualityCheck,
  QualityCriterionResult,
  QualityOverallResult,
  ReinspectionResult,
  TemperatureCheckpoint,
  TemperatureCheckpointCategory,
  TemperatureLog,
  TemperatureRangeStatus,
  ViolationSeverity,
  ViolationSourceType,
  ViolationStatus,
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


export function createFoodSafetyRouterPg(pool: pg.Pool, db: AsyncPgDb): express.Router {
  const foodSafetyRouter = express.Router();
  const requireAuth = createRequireAuthPg(pool);

  // Enforce authentication and block HR across ALL Food Safety & Quality endpoints
  foodSafetyRouter.use(
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor')
  );

  const CHECKPOINT_CATEGORIES: TemperatureCheckpointCategory[] = [
    'chiller',
    'freezer',
    'hot_holding',
    'cooking',
    'prep_area',
    'other',
  ];

  const HYGIENE_CATEGORIES: HygieneCategory[] = [
    'surfaces_equipment',
    'floors_utensils',
    'staff_ppe',
    'equipment_prep_area',
  ];

  const ITEM_RESULTS: HygieneItemResult[] = ['pass', 'attention', 'fail'];
  const QUALITY_RESULTS: QualityCriterionResult[] = ['pass', 'attention', 'fail'];
  const VIOLATION_SEVERITIES: ViolationSeverity[] = ['low', 'medium', 'high', 'critical'];
  const VIOLATION_SOURCE_TYPES: ViolationSourceType[] = [
    'temperature_log',
    'hygiene_inspection',
    'product_quality_check',
    'report',
    'manual',
  ];
  const REINSPECTION_RESULTS: ReinspectionResult[] = ['passed', 'failed', 'partial'];

  function todayDateStr(): string {
    return new Date().toISOString().slice(0, 10);
  }

  function nowTimeStr(): string {
    return new Date().toTimeString().slice(0, 5);
  }

  function isValidIsoDate(val: unknown): val is string {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
  }

  function addDays(dateStr: string, deltaDays: number): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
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

  function parseNullableNumber(value: unknown): { ok: boolean; value: number | null } {
    if (value === undefined || value === null || value === '') {
      return { ok: true, value: null };
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return { ok: false, value: null };
    }
    return { ok: true, value: Math.round(num * 100) / 100 };
  }

  function computeTemperatureStatus(
    recordedValue: number,
    minLimit: number | null,
    maxLimit: number | null
  ): { isOutOfRange: boolean; rangeStatus: TemperatureRangeStatus } {
    const hasMin = minLimit !== null && minLimit !== undefined && Number.isFinite(Number(minLimit));
    const hasMax = maxLimit !== null && maxLimit !== undefined && Number.isFinite(Number(maxLimit));
    if (!hasMin && !hasMax) {
      return { isOutOfRange: false, rangeStatus: 'unconfigured' };
    }
    const belowMin = hasMin && recordedValue < Number(minLimit);
    const aboveMax = hasMax && recordedValue > Number(maxLimit);
    if (belowMin || aboveMax) {
      return { isOutOfRange: true, rangeStatus: 'out_of_range' };
    }
    return { isOutOfRange: false, rangeStatus: 'within_range' };
  }

  function mapCheckpointRow(row: any): TemperatureCheckpoint {
    const minLimit = row.min_limit === null || row.min_limit === undefined ? null : Number(row.min_limit);
    const maxLimit = row.max_limit === null || row.max_limit === undefined ? null : Number(row.max_limit);
    return {
      id: row.id,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      name: row.name,
      category: row.category as TemperatureCheckpointCategory,
      minLimit,
      maxLimit,
      unit: row.unit || '°C',
      expectedChecksPerDay: Number(row.expected_checks_per_day ?? 1),
      isActive: Boolean(row.is_active),
      boundsConfigured: minLimit !== null || maxLimit !== null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function mapTemperatureLogRow(row: any): TemperatureLog {
    const minSnap =
      row.min_limit_snapshot === null || row.min_limit_snapshot === undefined
        ? null
        : Number(row.min_limit_snapshot);
    const maxSnap =
      row.max_limit_snapshot === null || row.max_limit_snapshot === undefined
        ? null
        : Number(row.max_limit_snapshot);
    const boundsExist = minSnap !== null || maxSnap !== null;
    const isOut = Boolean(row.is_out_of_range);
    const rangeStatus: TemperatureRangeStatus = !boundsExist
      ? 'unconfigured'
      : isOut
      ? 'out_of_range'
      : 'within_range';

    return {
      id: row.id,
      checkpointId: row.checkpoint_id,
      checkpointName: row.checkpoint_name || '',
      checkpointCategory: (row.checkpoint_category || 'other') as TemperatureCheckpointCategory,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      recordedValue: Number(row.recorded_value),
      unit: row.unit_snapshot || '°C',
      minLimitSnapshot: minSnap,
      maxLimitSnapshot: maxSnap,
      isOutOfRange: isOut,
      rangeStatus,
      inspectionDate: row.inspection_date,
      inspectionTime: row.inspection_time,
      responsiblePerson: row.responsible_person,
      recordedByUserId: row.recorded_by_user_id,
      recordedByName: row.recorded_by_name,
      notes: row.notes || '',
      linkedViolationId: row.linked_violation_id ?? null,
      createdAt: row.created_at,
    };
  }

  function mapHygieneTemplateRow(row: any): HygieneChecklistTemplate {
    return {
      id: row.id,
      departmentId: row.department_id ?? null,
      departmentName: row.department_name || 'عام لجميع الأقسام',
      category: row.category as HygieneCategory,
      title: row.title,
      sortOrder: Number(row.sort_order ?? 1),
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function mapHygieneInspectionRow(row: any, items?: HygieneInspectionItem[]): HygieneInspection {
    return {
      id: row.id,
      inspectionCode: row.inspection_code,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      inspectionDate: row.inspection_date,
      inspectionTime: row.inspection_time,
      inspectorUserId: row.inspector_user_id,
      inspectorName: row.inspector_name,
      overallResult: row.overall_result as HygieneOverallResult,
      notes: row.notes || '',
      itemsCount: row.items_count !== undefined ? Number(row.items_count) : items?.length,
      failedCount: row.failed_count !== undefined ? Number(row.failed_count) : undefined,
      attentionCount: row.attention_count !== undefined ? Number(row.attention_count) : undefined,
      linkedViolationId: row.linked_violation_id ?? null,
      createdAt: row.created_at,
      ...(items ? { items } : {}),
    };
  }

  function mapQualityCheckRow(row: any): ProductQualityCheck {
    return {
      id: row.id,
      checkCode: row.check_code,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      productId: row.product_id,
      productName: row.product_name || '',
      productUnit: row.product_unit || '',
      productionPlanId: row.production_plan_id ?? null,
      planNumber: row.plan_number || null,
      checkDate: row.check_date,
      checkTime: row.check_time,
      recipeAdherence: row.recipe_adherence as QualityCriterionResult,
      tasteConsistency: row.taste_consistency as QualityCriterionResult,
      donenessPresentation: row.doneness_presentation as QualityCriterionResult,
      specCompliance: row.spec_compliance as QualityCriterionResult,
      overallResult: row.overall_result as QualityOverallResult,
      requiredAction: row.required_action || '',
      notes: row.notes || '',
      checkedByUserId: row.checked_by_user_id,
      checkedByName: row.checked_by_name,
      linkedViolationId: row.linked_violation_id ?? null,
      createdAt: row.created_at,
    };
  }

  function mapViolationRow(row: any): FoodSafetyViolation {
    return {
      id: row.id,
      violationCode: row.violation_code,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      sourceType: row.source_type as ViolationSourceType,
      sourceId: row.source_id ?? null,
      reportId: row.report_id ?? null,
      reportNumber: row.report_number || null,
      correctiveActionId: row.corrective_action_id ?? null,
      correctiveActionCode: row.corrective_action_code || null,
      correctiveActionStatus: (row.corrective_action_status || null) as CorrectiveActionStatus | null,
      correctiveActionTargetDate: row.corrective_action_target_date || null,
      correctiveActionResponsible: row.corrective_action_responsible || null,
      correctiveActionRequired: row.corrective_action_required || null,
      correctiveActionFollowupNotes: row.corrective_action_followup_notes || null,
      violationDate: row.violation_date,
      title: row.title,
      description: row.description || '',
      severity: row.severity as ViolationSeverity,
      status: row.status as ViolationStatus,
      followupNotes: row.followup_notes || '',
      reinspectionDate: row.reinspection_date || null,
      reinspectionResult: (row.reinspection_result || null) as ReinspectionResult | null,
      reinspectionNotes: row.reinspection_notes || '',
      verifiedByUserId: row.verified_by_user_id ?? null,
      verifiedByName: row.verified_by_name || '',
      closedAt: row.closed_at || null,
      createdByUserId: row.created_by_user_id,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async function insertLinkedCorrectiveAction(params: {
    departmentId: number;
    reportId: number | null;
    problemDescription: string;
    rootCause?: string;
    requiredAction: string;
    responsiblePerson: string;
    recordedDate: string;
    targetDate: string;
    userId: number;
    userName: string;
  }): Promise<{ id: number; actionCode: string }> {
    const actionCode = await nextActionCodePg(db);
    const info = await db
      .prepare(
        `INSERT INTO corrective_actions (
          action_code, report_id, department_id, problem_description, root_cause,
          required_action, responsible_person, recorded_date, target_date,
          status, created_by_user_id, created_by_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
      )
      .run(
        actionCode,
        params.reportId,
        params.departmentId,
        params.problemDescription.trim(),
        (params.rootCause || '').trim(),
        params.requiredAction.trim(),
        params.responsiblePerson.trim(),
        params.recordedDate,
        params.targetDate,
        params.userId,
        params.userName
      );
    return { id: Number(info.lastInsertRowid), actionCode };
  }

  async function getViolationById(id: number): Promise<FoodSafetyViolation | null> {
    const row = await db
      .prepare(
        `SELECT fsv.*,
                d.name AS department_name,
                r.report_number AS report_number,
                ca.action_code AS corrective_action_code,
                ca.status AS corrective_action_status,
                ca.target_date AS corrective_action_target_date,
                ca.responsible_person AS corrective_action_responsible,
                ca.required_action AS corrective_action_required,
                ca.followup_notes AS corrective_action_followup_notes
         FROM food_safety_violations fsv
         JOIN departments d ON d.id = fsv.department_id
         LEFT JOIN reports r ON r.id = fsv.report_id
         LEFT JOIN corrective_actions ca ON ca.id = fsv.corrective_action_id
         WHERE fsv.id = ?`
      )
      .get(id) as any;
    return row ? mapViolationRow(row) : null;
  }

  // ============================================================================
  // 1. Policy Config (Admin writes, Authorized roles read)
  // ============================================================================

  foodSafetyRouter.get('/policy', asyncHandler(async (_req, res) => {
    res.json({ policy: await getFoodSafetyPolicyConfigPg(db) });
  }));

  foodSafetyRouter.put(
    '/policy',
    requireRolePg('admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const { defaultUnit, requireHygieneCheckDaily, dailyCutoffTime } = req.body as Partial<FoodSafetyPolicyConfig>;
      const current = await getFoodSafetyPolicyConfigPg(db);
      const next: FoodSafetyPolicyConfig = {
        defaultUnit:
          typeof defaultUnit === 'string' && defaultUnit.trim()
            ? defaultUnit.trim().slice(0, 16)
            : current.defaultUnit,
        requireHygieneCheckDaily:
          typeof requireHygieneCheckDaily === 'boolean'
            ? requireHygieneCheckDaily
            : current.requireHygieneCheckDaily,
        dailyCutoffTime:
          typeof dailyCutoffTime === 'string'
            ? dailyCutoffTime.trim().slice(0, 10)
            : current.dailyCutoffTime,
      };

      await db.prepare(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES ('food_safety_config', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
      ).run(JSON.stringify(next));

      await writeAuditLogPgDb(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'UPDATE_FOOD_SAFETY_POLICY',
        entityType: 'system',
        entityId: 'food_safety_config',
        details: `تحديث سياسة سلامة الغذاء (الوحدة: ${next.defaultUnit})`,
      });

      res.json({ policy: next });
    })
  );

  // ============================================================================
  // 2. Temperature Checkpoints (Admin configures limits; NO hardcoded bounds)
  // ============================================================================

  foodSafetyRouter.get('/checkpoints', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, includeInactive } = req.query as Record<string, string | undefined>;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على نقاط قياس الحرارة لقسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT tc.*, d.name AS department_name
      FROM temperature_checkpoints tc
      JOIN departments d ON d.id = tc.department_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (includeInactive !== 'true') {
      sql += ` AND tc.is_active = 1 AND d.is_active = 1`;
    }
    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({ checkpoints: [] });
        return;
      }
      sql += ` AND tc.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
    if (departmentId) {
      sql += ` AND tc.department_id = ?`;
      params.push(Number(departmentId));
    }

    sql += ` ORDER BY d.id ASC, tc.name ASC`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ checkpoints: rows.map(mapCheckpointRow) });
  }));

  foodSafetyRouter.post(
    '/checkpoints',
    requireRolePg('admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const {
        departmentId,
        name,
        category,
        minLimit,
        maxLimit,
        unit,
        expectedChecksPerDay,
      } = req.body as {
        departmentId?: number;
        name?: string;
        category?: TemperatureCheckpointCategory;
        minLimit?: number | string | null;
        maxLimit?: number | string | null;
        unit?: string;
        expectedChecksPerDay?: number;
      };

      if (!departmentId || !name?.trim()) {
        res.status(400).json({ error: 'يرجى تحديد القسم واسم نقطة القياس' });
        return;
      }

      const dept = await db
        .prepare(`SELECT id, name FROM departments WHERE id = ?`)
        .get(Number(departmentId)) as { id: number; name: string } | undefined;
      if (!dept) {
        res.status(404).json({ error: 'القسم غير موجود' });
        return;
      }

      const resolvedCat: TemperatureCheckpointCategory =
        category && CHECKPOINT_CATEGORIES.includes(category) ? category : 'other';
      const parsedMin = parseNullableNumber(minLimit);
      const parsedMax = parseNullableNumber(maxLimit);
      if (!parsedMin.ok || !parsedMax.ok) {
        res.status(400).json({ error: 'قيم الحدود الحرارية يجب أن تكون أرقاماً صالحة أو فارغة' });
        return;
      }
      if (
        parsedMin.value !== null &&
        parsedMax.value !== null &&
        parsedMin.value > parsedMax.value
      ) {
        res.status(400).json({ error: 'الحد الأدنى لدرجة الحرارة لا يمكن أن يتجاوز الحد الأقصى' });
        return;
      }

      const expected =
        expectedChecksPerDay === undefined
          ? 1
          : Math.max(0, Math.min(24, Math.floor(Number(expectedChecksPerDay) || 0)));
      const resolvedUnit = unit?.trim() || (await getFoodSafetyPolicyConfigPg(db)).defaultUnit || '°C';

      try {
        const info = await db
          .prepare(
            `INSERT INTO temperature_checkpoints (
              department_id, name, category, min_limit, max_limit, unit,
              expected_checks_per_day, is_active, created_by_user_id, updated_by_user_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(
            dept.id,
            name.trim(),
            resolvedCat,
            parsedMin.value,
            parsedMax.value,
            resolvedUnit,
            expected,
            user.id,
            user.id
          );

        const created = await db
          .prepare(
            `SELECT tc.*, d.name AS department_name
             FROM temperature_checkpoints tc
             JOIN departments d ON d.id = tc.department_id
             WHERE tc.id = ?`
          )
          .get(Number(info.lastInsertRowid)) as any;

        await writeAuditLogPgDb(db, {
          userId: user.id,
          userName: user.fullName,
          userRole: user.role,
          action: 'CREATE_TEMP_CHECKPOINT',
          entityType: 'temperature_checkpoint',
          entityId: created.id,
          details: `إضافة نقطة قياس حرارة (${name.trim()}) لقسم ${dept.name}`,
        });

        res.status(201).json({ checkpoint: mapCheckpointRow(created) });
      } catch {
        res.status(400).json({ error: 'تعذر إضافة نقطة القياس (قد يكون الاسم مكرراً في نفس القسم)' });
      }
    })
  );

  foodSafetyRouter.put(
    '/checkpoints/:id',
    requireRolePg('admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const checkpointId = Number(req.params.id);
      const existing = await db
        .prepare(`SELECT * FROM temperature_checkpoints WHERE id = ?`)
        .get(checkpointId) as any;
      if (!existing) {
        res.status(404).json({ error: 'نقطة قياس الحرارة غير موجودة' });
        return;
      }

      const {
        name,
        category,
        minLimit,
        maxLimit,
        unit,
        expectedChecksPerDay,
        isActive,
      } = req.body as {
        name?: string;
        category?: TemperatureCheckpointCategory;
        minLimit?: number | string | null;
        maxLimit?: number | string | null;
        unit?: string;
        expectedChecksPerDay?: number;
        isActive?: boolean;
      };

      const nextMin =
        minLimit !== undefined ? parseNullableNumber(minLimit) : { ok: true, value: existing.min_limit };
      const nextMax =
        maxLimit !== undefined ? parseNullableNumber(maxLimit) : { ok: true, value: existing.max_limit };
      if (!nextMin.ok || !nextMax.ok) {
        res.status(400).json({ error: 'قيم الحدود الحرارية يجب أن تكون أرقاماً صالحة أو فارغة' });
        return;
      }
      if (
        nextMin.value !== null &&
        nextMax.value !== null &&
        Number(nextMin.value) > Number(nextMax.value)
      ) {
        res.status(400).json({ error: 'الحد الأدنى لدرجة الحرارة لا يمكن أن يتجاوز الحد الأقصى' });
        return;
      }

      const nextCat =
        category && CHECKPOINT_CATEGORIES.includes(category) ? category : existing.category;
      const nextExpected =
        expectedChecksPerDay !== undefined
          ? Math.max(0, Math.min(24, Math.floor(Number(expectedChecksPerDay) || 0)))
          : existing.expected_checks_per_day;

      try {
        await db.prepare(
          `UPDATE temperature_checkpoints SET
            name = ?, category = ?, min_limit = ?, max_limit = ?,
            unit = ?, expected_checks_per_day = ?, is_active = ?,
            updated_by_user_id = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          name?.trim() || existing.name,
          nextCat,
          nextMin.value,
          nextMax.value,
          unit?.trim() || existing.unit,
          nextExpected,
          typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active,
          user.id,
          checkpointId
        );

        const updated = await db
          .prepare(
            `SELECT tc.*, d.name AS department_name
             FROM temperature_checkpoints tc
             JOIN departments d ON d.id = tc.department_id
             WHERE tc.id = ?`
          )
          .get(checkpointId) as any;

        await writeAuditLogPgDb(db, {
          userId: user.id,
          userName: user.fullName,
          userRole: user.role,
          action: 'UPDATE_TEMP_CHECKPOINT',
          entityType: 'temperature_checkpoint',
          entityId: checkpointId,
          details: `تحديث إعدادات نقطة القياس (${updated.name})`,
        });

        res.json({ checkpoint: mapCheckpointRow(updated) });
      } catch {
        res.status(400).json({ error: 'تعذر تحديث نقطة القياس (قد يكون الاسم مكرراً في نفس القسم)' });
      }
    })
  );

  // ============================================================================
  // 3. Temperature Logs (Snapshot bounds at reading time; immutable history)
  // ============================================================================

  foodSafetyRouter.get('/temperature-logs', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, checkpointId, fromDate, toDate, outOfRangeOnly } = req.query as Record<
      string,
      string | undefined
    >;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على قراءات الحرارة لقسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT tl.*,
             tc.name AS checkpoint_name,
             tc.category AS checkpoint_category,
             d.name AS department_name,
             (
               SELECT fsv.id
               FROM food_safety_violations fsv
               WHERE fsv.source_type = 'temperature_log' AND fsv.source_id = tl.id
               ORDER BY fsv.id DESC
               LIMIT 1
             ) AS linked_violation_id
      FROM temperature_logs tl
      JOIN temperature_checkpoints tc ON tc.id = tl.checkpoint_id
      JOIN departments d ON d.id = tl.department_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({ logs: [] });
        return;
      }
      sql += ` AND tl.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
    if (departmentId) {
      sql += ` AND tl.department_id = ?`;
      params.push(Number(departmentId));
    }
    if (checkpointId) {
      sql += ` AND tl.checkpoint_id = ?`;
      params.push(Number(checkpointId));
    }
    if (fromDate && isValidIsoDate(fromDate)) {
      sql += ` AND tl.inspection_date >= ?`;
      params.push(fromDate);
    }
    if (toDate && isValidIsoDate(toDate)) {
      sql += ` AND tl.inspection_date <= ?`;
      params.push(toDate);
    }
    if (outOfRangeOnly === 'true') {
      sql += ` AND tl.is_out_of_range = 1`;
    }

    sql += ` ORDER BY tl.inspection_date DESC, tl.inspection_time DESC, tl.id DESC LIMIT 300`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ logs: rows.map(mapTemperatureLogRow) });
  }));

  foodSafetyRouter.post('/temperature-logs', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const {
      checkpointId,
      recordedValue,
      inspectionDate,
      inspectionTime,
      responsiblePerson,
      notes,
      createViolation,
      violationTitle,
      violationSeverity,
      createCorrectiveAction,
    } = req.body as {
      checkpointId?: number;
      recordedValue?: number | string;
      inspectionDate?: string;
      inspectionTime?: string;
      responsiblePerson?: string;
      notes?: string;
      createViolation?: boolean;
      violationTitle?: string;
      violationSeverity?: ViolationSeverity;
      createCorrectiveAction?: {
        requiredAction?: string;
        responsiblePerson?: string;
        targetDate?: string;
        rootCause?: string;
      };
    };

    if (!checkpointId || recordedValue === undefined || recordedValue === null || recordedValue === '') {
      res.status(400).json({ error: 'يرجى تحديد نقطة القياس وإدخال قيمة درجة الحرارة' });
      return;
    }

    const numericVal = Number(recordedValue);
    if (!Number.isFinite(numericVal)) {
      res.status(400).json({ error: 'قيمة درجة الحرارة غير صالحة' });
      return;
    }

    const checkpoint = await db
      .prepare(
        `SELECT tc.*, d.name AS department_name
         FROM temperature_checkpoints tc
         JOIN departments d ON d.id = tc.department_id
         WHERE tc.id = ? AND tc.is_active = 1`
      )
      .get(Number(checkpointId)) as any;

    if (!checkpoint) {
      res.status(404).json({ error: 'نقطة قياس الحرارة غير موجودة أو موقوفة' });
      return;
    }

    if (user.role === 'supervisor') {
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!assigned.includes(checkpoint.department_id)) {
        res.status(403).json({ error: 'غير مصرح لك بتسجيل قراءة حرارة لقسم غير مسند إليك' });
        return;
      }
      if (createViolation && violationSeverity && violationSeverity !== 'medium') {
        res.status(403).json({ error: 'غير مصرح للمشرف بتحديد أو تعديل درجة خطورة المخالفة' });
        return;
      }
      if (createViolation && createCorrectiveAction) {
        res.status(403).json({ error: 'غير مصرح للمشرف باعتماد أو إنشاء إجراء تصحيحي رسمي مباشرة' });
        return;
      }
    }

    const resolvedDate = isValidIsoDate(inspectionDate) ? inspectionDate.trim() : todayDateStr();
    const resolvedTime =
      typeof inspectionTime === 'string' && inspectionTime.trim()
        ? inspectionTime.trim().slice(0, 8)
        : nowTimeStr();
    const resolvedResponsible = responsiblePerson?.trim() || user.fullName;

    const minSnap =
      checkpoint.min_limit === null || checkpoint.min_limit === undefined
        ? null
        : Number(checkpoint.min_limit);
    const maxSnap =
      checkpoint.max_limit === null || checkpoint.max_limit === undefined
        ? null
        : Number(checkpoint.max_limit);

    const { isOutOfRange } = computeTemperatureStatus(numericVal, minSnap, maxSnap);

    if (createViolation && createCorrectiveAction) {
      if (
        !createCorrectiveAction.requiredAction?.trim() ||
        !createCorrectiveAction.responsiblePerson?.trim() ||
        !createCorrectiveAction.targetDate?.trim()
      ) {
        res.status(400).json({ error: 'يرجى استكمال بيانات الإجراء التصحيحي المطلوبة' });
        return;
      }
    }

    const tx = db.transaction(async () => {
      const info = await db
        .prepare(
          `INSERT INTO temperature_logs (
            checkpoint_id, department_id, recorded_value, unit_snapshot,
            min_limit_snapshot, max_limit_snapshot, is_out_of_range,
            inspection_date, inspection_time, responsible_person,
            recorded_by_user_id, recorded_by_name, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          checkpoint.id,
          checkpoint.department_id,
          Math.round(numericVal * 100) / 100,
          checkpoint.unit || '°C',
          minSnap,
          maxSnap,
          isOutOfRange ? 1 : 0,
          resolvedDate,
          resolvedTime,
          resolvedResponsible,
          user.id,
          user.fullName,
          notes?.trim() || ''
        );

      const logId = Number(info.lastInsertRowid);
      let createdViolationId: number | null = null;

      if (createViolation) {
        const vCode = await nextFoodSafetyViolationCodePg(db);
        const severity: ViolationSeverity =
          user.role === 'supervisor'
            ? 'medium'
            : violationSeverity && VIOLATION_SEVERITIES.includes(violationSeverity)
            ? violationSeverity
            : isOutOfRange
            ? 'high'
            : 'medium';

        const title =
          violationTitle?.trim() ||
          `تجاوز درجة الحرارة في ${checkpoint.name} (${numericVal} ${checkpoint.unit || '°C'})`;
        const desc =
          notes?.trim() ||
          `قراءة مسجلة: ${numericVal} ${checkpoint.unit || '°C'} بتاريخ ${resolvedDate} ${resolvedTime}`;

        let caId: number | null = null;
        if (user.role !== 'supervisor' && createCorrectiveAction) {
          const ca = await insertLinkedCorrectiveAction({
            departmentId: checkpoint.department_id,
            reportId: null,
            problemDescription: `[${vCode}] ${title}`,
            rootCause: createCorrectiveAction.rootCause,
            requiredAction: createCorrectiveAction.requiredAction!,
            responsiblePerson: createCorrectiveAction.responsiblePerson!,
            recordedDate: resolvedDate,
            targetDate: createCorrectiveAction.targetDate!,
            userId: user.id,
            userName: user.fullName,
          });
          caId = ca.id;
        }

        const vInfo = await db
          .prepare(
            `INSERT INTO food_safety_violations (
              violation_code, department_id, source_type, source_id, report_id,
              corrective_action_id, violation_date, title, description,
              severity, status, created_by_user_id, created_by_name
            ) VALUES (?, ?, 'temperature_log', ?, NULL, ?, ?, ?, ?, ?, 'open', ?, ?)`
          )
          .run(
            vCode,
            checkpoint.department_id,
            logId,
            caId,
            resolvedDate,
            title,
            desc,
            severity,
            user.id,
            user.fullName
          );
        createdViolationId = Number(vInfo.lastInsertRowid);
      }

      return { logId, createdViolationId };
    });

    const result = await tx();
    const createdRow = await db
      .prepare(
        `SELECT tl.*,
                tc.name AS checkpoint_name,
                tc.category AS checkpoint_category,
                d.name AS department_name,
                ? AS linked_violation_id
         FROM temperature_logs tl
         JOIN temperature_checkpoints tc ON tc.id = tl.checkpoint_id
         JOIN departments d ON d.id = tl.department_id
         WHERE tl.id = ?`
      )
      .get(result.createdViolationId, result.logId) as any;

    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'RECORD_TEMP_LOG',
      entityType: 'temperature_log',
      entityId: result.logId,
      details: `تسجيل قراءة حرارة (${checkpoint.name}): ${numericVal} ${checkpoint.unit || '°C'}`,
    });

    res.status(201).json({
      log: mapTemperatureLogRow(createdRow),
      violationId: result.createdViolationId,
    });
  }));

  // ============================================================================
  // 4. Hygiene Checklist Templates & Inspections
  // ============================================================================

  foodSafetyRouter.get('/hygiene-templates', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, includeInactive } = req.query as Record<string, string | undefined>;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على قوالب فحص قسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT ht.*, d.name AS department_name
      FROM hygiene_checklist_templates ht
      LEFT JOIN departments d ON d.id = ht.department_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (includeInactive !== 'true') {
      sql += ` AND ht.is_active = 1`;
    }

    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        sql += ` AND ht.department_id IS NULL`;
      } else {
        sql += ` AND (ht.department_id IS NULL OR ht.department_id IN (${assignedIds.map(() => '?').join(',')}))`;
        params.push(...assignedIds);
      }
    } else if (departmentId === 'global') {
      sql += ` AND ht.department_id IS NULL`;
    } else if (departmentId) {
      sql += ` AND (ht.department_id IS NULL OR ht.department_id = ?)`;
      params.push(Number(departmentId));
    }

    sql += ` ORDER BY ht.category ASC, ht.sort_order ASC, ht.id ASC`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ templates: rows.map(mapHygieneTemplateRow) });
  }));

  foodSafetyRouter.post(
    '/hygiene-templates',
    requireRolePg('admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const { departmentId, category, title, sortOrder } = req.body as {
        departmentId?: number | null;
        category?: HygieneCategory;
        title?: string;
        sortOrder?: number;
      };

      if (!category || !HYGIENE_CATEGORIES.includes(category) || !title?.trim()) {
        res.status(400).json({ error: 'يرجى تحديد فئة النظافة وعنوان البند' });
        return;
      }

      const resolvedDeptId = departmentId ? Number(departmentId) : null;
      if (resolvedDeptId !== null) {
        const dept = await db.prepare(`SELECT id FROM departments WHERE id = ?`).get(resolvedDeptId);
        if (!dept) {
          res.status(404).json({ error: 'القسم غير موجود' });
          return;
        }
      }

      const order = Math.max(1, Math.floor(Number(sortOrder) || 1));
      const info = await db
        .prepare(
          `INSERT INTO hygiene_checklist_templates (department_id, category, title, sort_order, is_active)
           VALUES (?, ?, ?, ?, 1)`
        )
        .run(resolvedDeptId, category, title.trim(), order);

      const created = await db
        .prepare(
          `SELECT ht.*, d.name AS department_name
           FROM hygiene_checklist_templates ht
           LEFT JOIN departments d ON d.id = ht.department_id
           WHERE ht.id = ?`
        )
        .get(Number(info.lastInsertRowid)) as any;

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'CREATE_HYGIENE_TEMPLATE',
        entityType: 'hygiene_template',
        entityId: created.id,
        details: `إضافة بند فحص نظافة: ${title.trim()}`,
      });

      res.status(201).json({ template: mapHygieneTemplateRow(created) });
    })
  );

  foodSafetyRouter.put(
    '/hygiene-templates/:id',
    requireRolePg('admin'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const templateId = Number(req.params.id);
      const existing = await db
        .prepare(`SELECT * FROM hygiene_checklist_templates WHERE id = ?`)
        .get(templateId) as any;
      if (!existing) {
        res.status(404).json({ error: 'بند فحص النظافة غير موجود' });
        return;
      }

      const { category, title, sortOrder, isActive, departmentId } = req.body as {
        category?: HygieneCategory;
        title?: string;
        sortOrder?: number;
        isActive?: boolean;
        departmentId?: number | null;
      };

      const nextCategory =
        category && HYGIENE_CATEGORIES.includes(category) ? category : existing.category;
      const nextDeptId =
        departmentId !== undefined ? (departmentId ? Number(departmentId) : null) : existing.department_id;

      await db.prepare(
        `UPDATE hygiene_checklist_templates SET
          department_id = ?, category = ?, title = ?, sort_order = ?, is_active = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        nextDeptId,
        nextCategory,
        title?.trim() || existing.title,
        sortOrder !== undefined ? Math.max(1, Math.floor(Number(sortOrder) || 1)) : existing.sort_order,
        typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active,
        templateId
      );

      const updated = await db
        .prepare(
          `SELECT ht.*, d.name AS department_name
           FROM hygiene_checklist_templates ht
           LEFT JOIN departments d ON d.id = ht.department_id
           WHERE ht.id = ?`
        )
        .get(templateId) as any;

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'UPDATE_HYGIENE_TEMPLATE',
        entityType: 'hygiene_template',
        entityId: templateId,
        details: `تحديث بند فحص النظافة: ${updated.title}`,
      });

      res.json({ template: mapHygieneTemplateRow(updated) });
    })
  );

  foodSafetyRouter.get('/hygiene-inspections', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, fromDate, toDate, overallResult } = req.query as Record<
      string,
      string | undefined
    >;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على فحوصات النظافة لقسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT hi.*,
             d.name AS department_name,
             (SELECT COUNT(*) FROM hygiene_inspection_items hii WHERE hii.inspection_id = hi.id) AS items_count,
             (SELECT COUNT(*) FROM hygiene_inspection_items hii WHERE hii.inspection_id = hi.id AND hii.result = 'fail') AS failed_count,
             (SELECT COUNT(*) FROM hygiene_inspection_items hii WHERE hii.inspection_id = hi.id AND hii.result = 'attention') AS attention_count,
             (
               SELECT fsv.id
               FROM food_safety_violations fsv
               WHERE fsv.source_type = 'hygiene_inspection' AND fsv.source_id = hi.id
               ORDER BY fsv.id DESC
               LIMIT 1
             ) AS linked_violation_id
      FROM hygiene_inspections hi
      JOIN departments d ON d.id = hi.department_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({ inspections: [] });
        return;
      }
      sql += ` AND hi.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
    if (departmentId) {
      sql += ` AND hi.department_id = ?`;
      params.push(Number(departmentId));
    }
    if (fromDate && isValidIsoDate(fromDate)) {
      sql += ` AND hi.inspection_date >= ?`;
      params.push(fromDate);
    }
    if (toDate && isValidIsoDate(toDate)) {
      sql += ` AND hi.inspection_date <= ?`;
      params.push(toDate);
    }
    if (overallResult) {
      sql += ` AND hi.overall_result = ?`;
      params.push(overallResult);
    }

    sql += ` ORDER BY hi.inspection_date DESC, hi.id DESC LIMIT 200`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ inspections: rows.map((r) => mapHygieneInspectionRow(r)) });
  }));

  foodSafetyRouter.get('/hygiene-inspections/:id', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const inspectionId = Number(req.params.id);
    const row = await db
      .prepare(
        `SELECT hi.*,
                d.name AS department_name,
                (
                  SELECT fsv.id
                  FROM food_safety_violations fsv
                  WHERE fsv.source_type = 'hygiene_inspection' AND fsv.source_id = hi.id
                  ORDER BY fsv.id DESC
                  LIMIT 1
                ) AS linked_violation_id
         FROM hygiene_inspections hi
         JOIN departments d ON d.id = hi.department_id
         WHERE hi.id = ?`
      )
      .get(inspectionId) as any;

    if (!row) {
      res.status(404).json({ error: 'فحص النظافة غير موجود' });
      return;
    }

    if (user.role === 'supervisor') {
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!assigned.includes(row.department_id)) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على فحص نظافة لقسم غير مسند إليك' });
        return;
      }
    }

    const itemRows = await db
      .prepare(`SELECT * FROM hygiene_inspection_items WHERE inspection_id = ? ORDER BY id ASC`)
      .all(inspectionId) as Array<any>;

    const items: HygieneInspectionItem[] = itemRows.map((it) => ({
      id: it.id,
      inspectionId: it.inspection_id,
      templateItemId: it.template_item_id ?? null,
      category: it.category as HygieneCategory,
      itemTitle: it.item_title_snapshot,
      result: it.result as HygieneItemResult,
      note: it.note || '',
    }));

    res.json({ inspection: mapHygieneInspectionRow(row, items) });
  }));

  foodSafetyRouter.post('/hygiene-inspections', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const {
      departmentId,
      inspectionDate,
      inspectionTime,
      notes,
      items,
      createViolation,
      violationTitle,
      violationSeverity,
    } = req.body as {
      departmentId?: number;
      inspectionDate?: string;
      inspectionTime?: string;
      notes?: string;
      items?: Array<{
        templateItemId?: number | null;
        category?: HygieneCategory;
        itemTitle?: string;
        result?: HygieneItemResult;
        note?: string;
      }>;
      createViolation?: boolean;
      violationTitle?: string;
      violationSeverity?: ViolationSeverity;
    };

    if (!departmentId || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'يرجى تحديد القسم وإدخال بنود فحص النظافة' });
      return;
    }

    const dept = await db
      .prepare(`SELECT id, name FROM departments WHERE id = ? AND is_active = 1`)
      .get(Number(departmentId)) as { id: number; name: string } | undefined;
    if (!dept) {
      res.status(404).json({ error: 'القسم غير موجود أو غير نشط' });
      return;
    }

    if (user.role === 'supervisor') {
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!assigned.includes(dept.id)) {
        res.status(403).json({ error: 'غير مصرح لك بتسجيل فحص نظافة لقسم غير مسند إليك' });
        return;
      }
      if (createViolation && violationSeverity && violationSeverity !== 'medium') {
        res.status(403).json({ error: 'غير مصرح للمشرف بتحديد أو تعديل درجة خطورة المخالفة' });
        return;
      }
    }

    const normalizedItems: HygieneInspectionItem[] = [];
    for (const rawItem of items) {
      if (
        !rawItem.category ||
        !HYGIENE_CATEGORIES.includes(rawItem.category) ||
        !rawItem.itemTitle?.trim() ||
        !rawItem.result ||
        !ITEM_RESULTS.includes(rawItem.result)
      ) {
        res.status(400).json({ error: 'أحد بنود فحص النظافة غير مكتمل أو نتيجته غير صالحة' });
        return;
      }
      normalizedItems.push({
        templateItemId: rawItem.templateItemId ? Number(rawItem.templateItemId) : null,
        category: rawItem.category,
        itemTitle: rawItem.itemTitle.trim(),
        result: rawItem.result,
        note: (rawItem.note || '').trim(),
      });
    }

    const hasFail = normalizedItems.some((it) => it.result === 'fail');
    const hasAttention = normalizedItems.some((it) => it.result === 'attention');
    const overallResult: HygieneOverallResult = hasFail
      ? 'non_compliant'
      : hasAttention
      ? 'needs_followup'
      : 'compliant';

    const resolvedDate = isValidIsoDate(inspectionDate) ? inspectionDate.trim() : todayDateStr();
    const resolvedTime =
      typeof inspectionTime === 'string' && inspectionTime.trim()
        ? inspectionTime.trim().slice(0, 8)
        : nowTimeStr();

    const tx = db.transaction(async () => {
      const inspectionCode = await nextHygieneInspectionCodePg(db);
      const info = await db
        .prepare(
          `INSERT INTO hygiene_inspections (
            inspection_code, department_id, inspection_date, inspection_time,
            inspector_user_id, inspector_name, overall_result, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          inspectionCode,
          dept.id,
          resolvedDate,
          resolvedTime,
          user.id,
          user.fullName,
          overallResult,
          notes?.trim() || ''
        );
      const inspectionId = Number(info.lastInsertRowid);

      const itemStmt = db.prepare(
        `INSERT INTO hygiene_inspection_items (
          inspection_id, template_item_id, category, item_title_snapshot, result, note
        ) VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const it of normalizedItems) {
        await itemStmt.run(
          inspectionId,
          it.templateItemId,
          it.category,
          it.itemTitle,
          it.result,
          it.note
        );
      }

      let createdViolationId: number | null = null;
      if (createViolation) {
        const vCode = await nextFoodSafetyViolationCodePg(db);
        const severity: ViolationSeverity =
          user.role === 'supervisor'
            ? 'medium'
            : violationSeverity && VIOLATION_SEVERITIES.includes(violationSeverity)
            ? violationSeverity
            : hasFail
            ? 'high'
            : 'medium';
        const failedLabels = normalizedItems
          .filter((i) => i.result !== 'pass')
          .map((i) => i.itemTitle)
          .slice(0, 4)
          .join('، ');
        const title =
          violationTitle?.trim() ||
          `ملاحظة نظافة في ${dept.name} (${inspectionCode})`;
        const desc =
          notes?.trim() ||
          (failedLabels ? `بنود تحتاج معالجة: ${failedLabels}` : `فحص نظافة بتاريخ ${resolvedDate}`);

        const vInfo = await db
          .prepare(
            `INSERT INTO food_safety_violations (
              violation_code, department_id, source_type, source_id, report_id,
              corrective_action_id, violation_date, title, description,
              severity, status, created_by_user_id, created_by_name
            ) VALUES (?, ?, 'hygiene_inspection', ?, NULL, NULL, ?, ?, ?, ?, 'open', ?, ?)`
          )
          .run(
            vCode,
            dept.id,
            inspectionId,
            resolvedDate,
            title,
            desc,
            severity,
            user.id,
            user.fullName
          );
        createdViolationId = Number(vInfo.lastInsertRowid);
      }

      return { inspectionId, inspectionCode, createdViolationId };
    });

    const created = await tx();
    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CREATE_HYGIENE_INSPECTION',
      entityType: 'hygiene_inspection',
      entityId: created.inspectionCode,
      details: `تسجيل فحص نظافة لقسم ${dept.name} (${created.inspectionCode})`,
    });

    res.status(201).json({
      id: created.inspectionId,
      inspectionCode: created.inspectionCode,
      overallResult,
      violationId: created.createdViolationId,
    });
  }));

  // ============================================================================
  // 5. Product Quality Control (Reuses existing `products` & `production_plans`)
  // ============================================================================

  foodSafetyRouter.get('/product-quality-checks', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, productId, fromDate, toDate, overallResult } = req.query as Record<
      string,
      string | undefined
    >;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على فحوصات جودة قسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT pqc.*,
             d.name AS department_name,
             p.name AS product_name,
             p.unit AS product_unit,
             pp.plan_number AS plan_number,
             (
               SELECT fsv.id
               FROM food_safety_violations fsv
               WHERE fsv.source_type = 'product_quality_check' AND fsv.source_id = pqc.id
               ORDER BY fsv.id DESC
               LIMIT 1
             ) AS linked_violation_id
      FROM product_quality_checks pqc
      JOIN departments d ON d.id = pqc.department_id
      JOIN products p ON p.id = pqc.product_id
      LEFT JOIN production_plans pp ON pp.id = pqc.production_plan_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({ checks: [] });
        return;
      }
      sql += ` AND pqc.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
    if (departmentId) {
      sql += ` AND pqc.department_id = ?`;
      params.push(Number(departmentId));
    }
    if (productId) {
      sql += ` AND pqc.product_id = ?`;
      params.push(Number(productId));
    }
    if (fromDate && isValidIsoDate(fromDate)) {
      sql += ` AND pqc.check_date >= ?`;
      params.push(fromDate);
    }
    if (toDate && isValidIsoDate(toDate)) {
      sql += ` AND pqc.check_date <= ?`;
      params.push(toDate);
    }
    if (overallResult) {
      sql += ` AND pqc.overall_result = ?`;
      params.push(overallResult);
    }

    sql += ` ORDER BY pqc.check_date DESC, pqc.id DESC LIMIT 200`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ checks: rows.map(mapQualityCheckRow) });
  }));

  foodSafetyRouter.post('/product-quality-checks', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const {
      departmentId,
      productId,
      productionPlanId,
      checkDate,
      checkTime,
      recipeAdherence,
      tasteConsistency,
      donenessPresentation,
      specCompliance,
      requiredAction,
      notes,
      createViolation,
      violationTitle,
      violationSeverity,
    } = req.body as {
      departmentId?: number;
      productId?: number;
      productionPlanId?: number | null;
      checkDate?: string;
      checkTime?: string;
      recipeAdherence?: QualityCriterionResult;
      tasteConsistency?: QualityCriterionResult;
      donenessPresentation?: QualityCriterionResult;
      specCompliance?: QualityCriterionResult;
      requiredAction?: string;
      notes?: string;
      createViolation?: boolean;
      violationTitle?: string;
      violationSeverity?: ViolationSeverity;
    };

    if (!departmentId || !productId) {
      res.status(400).json({ error: 'يرجى تحديد القسم والمنتج من قائمة المنتجات المعتمدة' });
      return;
    }

    if (
      !recipeAdherence ||
      !QUALITY_RESULTS.includes(recipeAdherence) ||
      !tasteConsistency ||
      !QUALITY_RESULTS.includes(tasteConsistency) ||
      !donenessPresentation ||
      !QUALITY_RESULTS.includes(donenessPresentation) ||
      !specCompliance ||
      !QUALITY_RESULTS.includes(specCompliance)
    ) {
      res.status(400).json({ error: 'يرجى استكمال جميع بنود فحص جودة المنتج بنتائج صالحة' });
      return;
    }

    const dept = await db
      .prepare(`SELECT id, name FROM departments WHERE id = ? AND is_active = 1`)
      .get(Number(departmentId)) as { id: number; name: string } | undefined;
    if (!dept) {
      res.status(404).json({ error: 'القسم غير موجود أو غير نشط' });
      return;
    }

    if (user.role === 'supervisor') {
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!assigned.includes(dept.id)) {
        res.status(403).json({ error: 'غير مصرح لك بتسجيل فحص جودة لقسم غير مسند إليك' });
        return;
      }
      if (createViolation && violationSeverity && violationSeverity !== 'medium') {
        res.status(403).json({ error: 'غير مصرح للمشرف بتحديد أو تعديل درجة خطورة المخالفة' });
        return;
      }
    }

    const product = await db
      .prepare(`SELECT id, name, department_id FROM products WHERE id = ?`)
      .get(Number(productId)) as { id: number; name: string; department_id: number } | undefined;
    if (!product || product.department_id !== dept.id) {
      res.status(400).json({ error: 'المنتج المختار غير موجود أو لا يتبع هذا القسم' });
      return;
    }

    let resolvedPlanId: number | null = null;
    if (productionPlanId) {
      const plan = await db
        .prepare(`SELECT id, department_id FROM production_plans WHERE id = ?`)
        .get(Number(productionPlanId)) as { id: number; department_id: number } | undefined;
      if (!plan || plan.department_id !== dept.id) {
        res.status(400).json({ error: 'خطة الإنتاج المرتبطة غير موجودة أو لا تتبع هذا القسم' });
        return;
      }
      resolvedPlanId = plan.id;
    }

    const results = [recipeAdherence, tasteConsistency, donenessPresentation, specCompliance];
    const overallResult: QualityOverallResult = results.includes('fail')
      ? 'fail'
      : results.includes('attention')
      ? 'needs_action'
      : 'pass';

    const resolvedDate = isValidIsoDate(checkDate) ? checkDate.trim() : todayDateStr();
    const resolvedTime =
      typeof checkTime === 'string' && checkTime.trim()
        ? checkTime.trim().slice(0, 8)
        : nowTimeStr();

    const tx = db.transaction(async () => {
      const checkCode = await nextProductQualityCheckCodePg(db);
      const info = await db
        .prepare(
          `INSERT INTO product_quality_checks (
            check_code, department_id, product_id, production_plan_id,
            check_date, check_time, recipe_adherence, taste_consistency,
            doneness_presentation, spec_compliance, overall_result,
            required_action, notes, checked_by_user_id, checked_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          checkCode,
          dept.id,
          product.id,
          resolvedPlanId,
          resolvedDate,
          resolvedTime,
          recipeAdherence,
          tasteConsistency,
          donenessPresentation,
          specCompliance,
          overallResult,
          requiredAction?.trim() || '',
          notes?.trim() || '',
          user.id,
          user.fullName
        );
      const checkId = Number(info.lastInsertRowid);

      let createdViolationId: number | null = null;
      if (createViolation) {
        const vCode = await nextFoodSafetyViolationCodePg(db);
        const severity: ViolationSeverity =
          user.role === 'supervisor'
            ? 'medium'
            : violationSeverity && VIOLATION_SEVERITIES.includes(violationSeverity)
            ? violationSeverity
            : overallResult === 'fail'
            ? 'high'
            : 'medium';
        const title =
          violationTitle?.trim() ||
          `انحراف جودة منتج: ${product.name} (${checkCode})`;
        const desc =
          [notes?.trim(), requiredAction?.trim()].filter(Boolean).join(' — ') ||
          `فحص جودة بتاريخ ${resolvedDate}`;

        const vInfo = await db
          .prepare(
            `INSERT INTO food_safety_violations (
              violation_code, department_id, source_type, source_id, report_id,
              corrective_action_id, violation_date, title, description,
              severity, status, created_by_user_id, created_by_name
            ) VALUES (?, ?, 'product_quality_check', ?, NULL, NULL, ?, ?, ?, ?, 'open', ?, ?)`
          )
          .run(
            vCode,
            dept.id,
            checkId,
            resolvedDate,
            title,
            desc,
            severity,
            user.id,
            user.fullName
          );
        createdViolationId = Number(vInfo.lastInsertRowid);
      }

      return { checkId, checkCode, createdViolationId };
    });

    const created = await tx();
    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CREATE_PRODUCT_QUALITY_CHECK',
      entityType: 'product_quality_check',
      entityId: created.checkCode,
      details: `فحص جودة منتج (${product.name}) في قسم ${dept.name}`,
    });

    res.status(201).json({
      id: created.checkId,
      checkCode: created.checkCode,
      overallResult,
      violationId: created.createdViolationId,
    });
  }));

  // ============================================================================
  // 6. Food Safety Violations, Re-inspection & Corrective Actions Integration
  // ============================================================================

  foodSafetyRouter.get(
    '/violations/available-actions',
    requireRolePg('admin', 'production_manager'),
    asyncHandler(async (req, res) => {
      const { departmentId } = req.query as Record<string, string | undefined>;
      let sql = `
        SELECT ca.id, ca.action_code, ca.department_id, d.name AS department_name,
               ca.problem_description, ca.responsible_person, ca.target_date, ca.status
        FROM corrective_actions ca
        JOIN departments d ON d.id = ca.department_id
        WHERE 1=1
      `;
      const params: unknown[] = [];
      if (departmentId) {
        sql += ` AND ca.department_id = ?`;
        params.push(Number(departmentId));
      }
      sql += ` ORDER BY ca.id DESC LIMIT 100`;
      const rows = await db.prepare(sql).all(...params) as Array<any>;
      res.json({
        actions: rows.map((r) => ({
          id: r.id,
          actionCode: r.action_code,
          departmentId: r.department_id,
          departmentName: r.department_name,
          problemDescription: r.problem_description,
          responsiblePerson: r.responsible_person,
          targetDate: r.target_date,
          status: r.status,
        })),
      });
    })
  );

  foodSafetyRouter.get('/violations/available-reports', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId } = req.query as Record<string, string | undefined>;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على تقارير قسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT id, report_number, department_id, department_name_snapshot, evaluation_date,
             status, has_critical_food_safety_violation
      FROM reports
      WHERE 1=1
    `;
    const params: unknown[] = [];
    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({ reports: [] });
        return;
      }
      sql += ` AND department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
    if (departmentId) {
      sql += ` AND department_id = ?`;
      params.push(Number(departmentId));
    }
    sql += ` ORDER BY has_critical_food_safety_violation DESC, evaluation_date DESC, id DESC LIMIT 100`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({
      reports: rows.map((r) => ({
        id: r.id,
        reportNumber: r.report_number,
        departmentId: r.department_id,
        departmentName: r.department_name_snapshot,
        evaluationDate: r.evaluation_date,
        status: r.status,
        hasCriticalFoodSafetyViolation: Boolean(r.has_critical_food_safety_violation),
      })),
    });
  }));

  foodSafetyRouter.get('/violations', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { departmentId, status, severity, fromDate, toDate } = req.query as Record<
      string,
      string | undefined
    >;
    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على مخالفات قسم غير مسند إليك' });
      return;
    }

    let sql = `
      SELECT fsv.*,
             d.name AS department_name,
             r.report_number AS report_number,
             ca.action_code AS corrective_action_code,
             ca.status AS corrective_action_status,
             ca.target_date AS corrective_action_target_date,
             ca.responsible_person AS corrective_action_responsible,
             ca.required_action AS corrective_action_required,
             ca.followup_notes AS corrective_action_followup_notes
      FROM food_safety_violations fsv
      JOIN departments d ON d.id = fsv.department_id
      LEFT JOIN reports r ON r.id = fsv.report_id
      LEFT JOIN corrective_actions ca ON ca.id = fsv.corrective_action_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        res.json({ violations: [] });
        return;
      }
      sql += ` AND fsv.department_id IN (${assignedIds.map(() => '?').join(',')})`;
      params.push(...assignedIds);
    }
    if (departmentId) {
      sql += ` AND fsv.department_id = ?`;
      params.push(Number(departmentId));
    }
    if (status) {
      sql += ` AND fsv.status = ?`;
      params.push(status);
    }
    if (severity) {
      sql += ` AND fsv.severity = ?`;
      params.push(severity);
    }
    if (fromDate && isValidIsoDate(fromDate)) {
      sql += ` AND fsv.violation_date >= ?`;
      params.push(fromDate);
    }
    if (toDate && isValidIsoDate(toDate)) {
      sql += ` AND fsv.violation_date <= ?`;
      params.push(toDate);
    }

    sql += ` ORDER BY CASE WHEN fsv.status = 'closed' THEN 1 ELSE 0 END ASC, fsv.violation_date DESC, fsv.id DESC LIMIT 300`;
    const rows = await db.prepare(sql).all(...params) as Array<any>;
    res.json({ violations: rows.map(mapViolationRow) });
  }));

  foodSafetyRouter.post('/violations', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const {
      departmentId,
      sourceType,
      sourceId,
      reportId,
      correctiveActionId,
      createCorrectiveAction,
      violationDate,
      title,
      description,
      severity,
    } = req.body as {
      departmentId?: number;
      sourceType?: ViolationSourceType;
      sourceId?: number | null;
      reportId?: number | null;
      correctiveActionId?: number | null;
      createCorrectiveAction?: {
        requiredAction?: string;
        responsiblePerson?: string;
        targetDate?: string;
        rootCause?: string;
      };
      violationDate?: string;
      title?: string;
      description?: string;
      severity?: ViolationSeverity;
    };

    if (!departmentId || !title?.trim()) {
      res.status(400).json({ error: 'يرجى تحديد القسم وعنوان المخالفة' });
      return;
    }

    const dept = await db
      .prepare(`SELECT id, name FROM departments WHERE id = ? AND is_active = 1`)
      .get(Number(departmentId)) as { id: number; name: string } | undefined;
    if (!dept) {
      res.status(404).json({ error: 'القسم غير موجود أو غير نشط' });
      return;
    }

    if (user.role === 'supervisor') {
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!assigned.includes(dept.id)) {
        res.status(403).json({ error: 'غير مصرح لك بتسجيل مخالفة لقسم غير مسند إليك' });
        return;
      }
      if (severity !== undefined && severity !== 'medium') {
        res.status(403).json({ error: 'غير مصرح للمشرف بتحديد أو تعديل درجة خطورة المخالفة' });
        return;
      }
      if (correctiveActionId || createCorrectiveAction) {
        res.status(403).json({ error: 'غير مصرح للمشرف بربط أو إنشاء إجراء تصحيحي رسمي' });
        return;
      }
    }

    const resolvedSourceType: ViolationSourceType =
      sourceType && VIOLATION_SOURCE_TYPES.includes(sourceType) ? sourceType : 'manual';
    const resolvedDate = isValidIsoDate(violationDate) ? violationDate.trim() : todayDateStr();
    const resolvedSeverity: ViolationSeverity =
      user.role === 'supervisor'
        ? 'medium'
        : severity && VIOLATION_SEVERITIES.includes(severity)
        ? severity
        : 'medium';

    let resolvedReportId: number | null = null;
    if (reportId) {
      const rep = await db
        .prepare(`SELECT id, department_id FROM reports WHERE id = ?`)
        .get(Number(reportId)) as { id: number; department_id: number } | undefined;
      if (!rep || rep.department_id !== dept.id) {
        res.status(400).json({ error: 'التقرير المرتبط غير موجود أو لا يتبع نفس القسم' });
        return;
      }
      resolvedReportId = rep.id;
    }

    if (correctiveActionId && createCorrectiveAction) {
      res.status(400).json({ error: 'اختر ربط إجراء تصحيحي قائم أو إنشاء إجراء جديد، وليس كلاهما معاً' });
      return;
    }

    let resolvedActionId: number | null = null;
    if (correctiveActionId) {
      const ca = await db
        .prepare(`SELECT id, department_id FROM corrective_actions WHERE id = ?`)
        .get(Number(correctiveActionId)) as { id: number; department_id: number } | undefined;
      if (!ca || ca.department_id !== dept.id) {
        res.status(400).json({ error: 'الإجراء التصحيحي المختار غير موجود أو لا يتبع نفس القسم' });
        return;
      }
      resolvedActionId = ca.id;
    }

    if (createCorrectiveAction) {
      if (
        !createCorrectiveAction.requiredAction?.trim() ||
        !createCorrectiveAction.responsiblePerson?.trim() ||
        !createCorrectiveAction.targetDate?.trim()
      ) {
        res.status(400).json({ error: 'يرجى استكمال الإجراء المطلوب والمسؤول والتاريخ المستهدف' });
        return;
      }
    }

    const tx = db.transaction(async () => {
      const vCode = await nextFoodSafetyViolationCodePg(db);

      if (createCorrectiveAction) {
        const ca = await insertLinkedCorrectiveAction({
          departmentId: dept.id,
          reportId: resolvedReportId,
          problemDescription: `[${vCode}] ${title.trim()}`,
          rootCause: createCorrectiveAction.rootCause,
          requiredAction: createCorrectiveAction.requiredAction!,
          responsiblePerson: createCorrectiveAction.responsiblePerson!,
          recordedDate: resolvedDate,
          targetDate: createCorrectiveAction.targetDate!,
          userId: user.id,
          userName: user.fullName,
        });
        resolvedActionId = ca.id;
      }

      const info = await db
        .prepare(
          `INSERT INTO food_safety_violations (
            violation_code, department_id, source_type, source_id, report_id,
            corrective_action_id, violation_date, title, description,
            severity, status, created_by_user_id, created_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
        )
        .run(
          vCode,
          dept.id,
          resolvedSourceType,
          sourceId ? Number(sourceId) : null,
          resolvedReportId,
          resolvedActionId,
          resolvedDate,
          title.trim(),
          description?.trim() || '',
          resolvedSeverity,
          user.id,
          user.fullName
        );

      return { id: Number(info.lastInsertRowid), violationCode: vCode };
    });

    const created = await tx();
    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'CREATE_FOOD_SAFETY_VIOLATION',
      entityType: 'food_safety_violation',
      entityId: created.violationCode,
      details: `تسجيل مخالفة سلامة غذاء (${created.violationCode}) في قسم ${dept.name}`,
    });

    res.status(201).json({ violation: await getViolationById(created.id) });
  }));

  foodSafetyRouter.put('/violations/:id', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const violationId = Number(req.params.id);
    const existing = await db
      .prepare(`SELECT * FROM food_safety_violations WHERE id = ?`)
      .get(violationId) as any;

    if (!existing) {
      res.status(404).json({ error: 'المخالفة غير موجودة' });
      return;
    }

    if (user.role === 'supervisor') {
      const assigned = await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName);
      if (!assigned.includes(existing.department_id)) {
        res.status(403).json({ error: 'غير مصرح لك بتعديل مخالفة لقسم غير مسند إليك' });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const restrictedKeys = [
        'severity',
        'status',
        'reinspectionDate',
        'reinspectionResult',
        'reinspectionNotes',
        'correctiveActionId',
        'createCorrectiveAction',
        'title',
        'description',
        'reportId',
        'closedAt',
        'verifiedByUserId',
      ];
      for (const key of restrictedKeys) {
        if (body[key] !== undefined) {
          res.status(403).json({
            error: 'صلاحية المشرف تقتصر على إضافة ملاحظات التنفيذ والمتابعة فقط دون تعديل الخطورة أو الإغلاق',
          });
          return;
        }
      }

      const followupNotes = typeof body.followupNotes === 'string' ? body.followupNotes.trim() : existing.followup_notes;
      await db.prepare(
        `UPDATE food_safety_violations SET followup_notes = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(followupNotes, violationId);

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'ADD_VIOLATION_FOLLOWUP_NOTE',
        entityType: 'food_safety_violation',
        entityId: existing.violation_code,
        details: `إضافة ملاحظة متابعة وتنفيذ من المشرف على المخالفة (${existing.violation_code})`,
      });

      res.json({ violation: await getViolationById(violationId) });
      return;
    }

    // admin or production_manager
    const {
      title,
      description,
      severity,
      status,
      followupNotes,
      correctiveActionId,
      createCorrectiveAction,
    } = req.body as {
      title?: string;
      description?: string;
      severity?: ViolationSeverity;
      status?: ViolationStatus;
      followupNotes?: string;
      correctiveActionId?: number | null;
      createCorrectiveAction?: {
        requiredAction?: string;
        responsiblePerson?: string;
        targetDate?: string;
        rootCause?: string;
      };
    };

    if (status === 'closed') {
      res.status(400).json({
        error: 'لا يمكن إغلاق المخالفة بمجرد التعديل؛ يجب توثيق إعادة الفحص واعتماد الإغلاق رسمياً',
      });
      return;
    }

    const allowedMutableStatuses: ViolationStatus[] = ['open', 'in_progress', 'pending_reinspection'];
    if (status && !allowedMutableStatuses.includes(status)) {
      res.status(400).json({ error: 'حالة المخالفة غير صالحة' });
      return;
    }

    if (severity && !VIOLATION_SEVERITIES.includes(severity)) {
      res.status(400).json({ error: 'درجة خطورة المخالفة غير صالحة' });
      return;
    }

    if (createCorrectiveAction) {
      if (
        !createCorrectiveAction.requiredAction?.trim() ||
        !createCorrectiveAction.responsiblePerson?.trim() ||
        !createCorrectiveAction.targetDate?.trim()
      ) {
        res.status(400).json({ error: 'يرجى استكمال بيانات الإجراء التصحيحي المطلوبة' });
        return;
      }
    }

    const tx = db.transaction(async () => {
      let nextCaId: number | null = existing.corrective_action_id ?? null;

      if (correctiveActionId !== undefined) {
        if (correctiveActionId === null) {
          nextCaId = null;
        } else {
          const ca = await db
            .prepare(`SELECT id, department_id FROM corrective_actions WHERE id = ?`)
            .get(Number(correctiveActionId)) as { id: number; department_id: number } | undefined;
          if (!ca || ca.department_id !== existing.department_id) {
            throw new Error('ACTION_MISMATCH');
          }
          nextCaId = ca.id;
        }
      } else if (createCorrectiveAction) {
        const ca = await insertLinkedCorrectiveAction({
          departmentId: existing.department_id,
          reportId: existing.report_id ?? null,
          problemDescription: `[${existing.violation_code}] ${(title?.trim() || existing.title)}`,
          rootCause: createCorrectiveAction.rootCause,
          requiredAction: createCorrectiveAction.requiredAction!,
          responsiblePerson: createCorrectiveAction.responsiblePerson!,
          recordedDate: existing.violation_date,
          targetDate: createCorrectiveAction.targetDate!,
          userId: user.id,
          userName: user.fullName,
        });
        nextCaId = ca.id;
      }

      await db.prepare(
        `UPDATE food_safety_violations SET
          title = ?, description = ?, severity = ?, status = ?,
          followup_notes = ?, corrective_action_id = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        title?.trim() || existing.title,
        description !== undefined ? description.trim() : existing.description,
        severity || existing.severity,
        status || (existing.status === 'closed' ? 'in_progress' : existing.status),
        followupNotes !== undefined ? followupNotes.trim() : existing.followup_notes,
        nextCaId,
        violationId
      );
    });

    try {
      await tx();
    } catch (err: any) {
      if (err?.message === 'ACTION_MISMATCH') {
        res.status(400).json({ error: 'الإجراء التصحيحي المختار غير موجود أو لا يتبع نفس القسم' });
        return;
      }
      throw err;
    }

    await writeAuditLogPgDb(db, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'UPDATE_FOOD_SAFETY_VIOLATION',
      entityType: 'food_safety_violation',
      entityId: existing.violation_code,
      details: `تحديث بيانات المخالفة (${existing.violation_code})`,
    });

    res.json({ violation: await getViolationById(violationId) });
  }));

  foodSafetyRouter.post(
    '/violations/:id/reinspection',
    requireRolePg('admin', 'production_manager'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const violationId = Number(req.params.id);
      const existing = await db
        .prepare(`SELECT * FROM food_safety_violations WHERE id = ?`)
        .get(violationId) as any;

      if (!existing) {
        res.status(404).json({ error: 'المخالفة غير موجودة' });
        return;
      }

      const { reinspectionDate, reinspectionResult, reinspectionNotes, approveClosure } = req.body as {
        reinspectionDate?: string;
        reinspectionResult?: ReinspectionResult;
        reinspectionNotes?: string;
        approveClosure?: boolean;
      };

      if (!reinspectionResult || !REINSPECTION_RESULTS.includes(reinspectionResult)) {
        res.status(400).json({ error: 'يرجى تحديد نتيجة إعادة الفحص' });
        return;
      }

      if (!reinspectionNotes?.trim()) {
        res.status(400).json({ error: 'يجب توثيق ملاحظات ونتيجة التحقق من إعادة الفحص' });
        return;
      }

      if (approveClosure && reinspectionResult !== 'passed') {
        res.status(400).json({
          error: 'لا يمكن اعتماد إغلاق المخالفة إلا إذا كانت نتيجة إعادة الفحص مطابقة (ناجحة)',
        });
        return;
      }

      const resolvedDate = isValidIsoDate(reinspectionDate) ? reinspectionDate.trim() : todayDateStr();
      const shouldClose = Boolean(approveClosure && reinspectionResult === 'passed');
      const nextStatus: ViolationStatus = shouldClose
        ? 'closed'
        : reinspectionResult === 'passed'
        ? 'pending_reinspection'
        : 'in_progress';

      const tx = db.transaction(async () => {
        await db.prepare(
          `UPDATE food_safety_violations SET
            status = ?,
            reinspection_date = ?,
            reinspection_result = ?,
            reinspection_notes = ?,
            verified_by_user_id = ?,
            verified_by_name = ?,
            closed_at = ?,
            updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          nextStatus,
          resolvedDate,
          reinspectionResult,
          reinspectionNotes.trim(),
          user.id,
          user.fullName,
          shouldClose ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null,
          violationId
        );

        if (shouldClose && existing.corrective_action_id) {
          await db.prepare(
            `UPDATE corrective_actions SET
              verification_result = COALESCE(NULLIF(verification_result, ''), ?),
              updated_at = datetime('now')
             WHERE id = ?`
          ).run(
            `تم التحقق وإغلاق مخالفة سلامة الغذاء (${existing.violation_code}) بواسطة ${user.fullName}: ${reinspectionNotes.trim()}`,
            existing.corrective_action_id
          );
        }
      });

      await tx();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: shouldClose ? 'VERIFY_AND_CLOSE_VIOLATION' : 'RECORD_VIOLATION_REINSPECTION',
        entityType: 'food_safety_violation',
        entityId: existing.violation_code,
        details: shouldClose
          ? `إعادة فحص ناجحة واعتماد إغلاق المخالفة (${existing.violation_code})`
          : `توثيق إعادة فحص للمخالفة (${existing.violation_code}) بالنتيجة: ${reinspectionResult}`,
      });

      res.json({ violation: await getViolationById(violationId) });
    })
  );

  // ============================================================================
  // 7. Monitoring Dashboard & Printable/Exportable Summary
  // ============================================================================

  foodSafetyRouter.get('/dashboard', asyncHandler(async (req: AuthenticatedPgRequest, res) => {
    const user = req.user!;
    const { date, range, departmentId } = req.query as Record<string, string | undefined>;
    const targetDate = isValidIsoDate(date) ? date.trim() : todayDateStr();
    const rangeMode: 'daily' | 'weekly' = range === 'weekly' ? 'weekly' : 'daily';
    const fromDate = rangeMode === 'weekly' ? addDays(targetDate, -6) : targetDate;
    const toDate = targetDate;

    const assignedIds =
      user.role === 'supervisor'
        ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
        : null;

    if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على لوحة متابعة قسم غير مسند إليك' });
      return;
    }

    let deptSql = `SELECT id, name FROM departments WHERE is_active = 1`;
    const deptParams: unknown[] = [];
    if (assignedIds !== null) {
      if (assignedIds.length === 0) {
        const emptySummary: FoodSafetyDashboardSummary = {
          date: targetDate,
          range: rangeMode,
          fromDate,
          toDate,
          kpis: {
            expectedDailyTempChecks: 0,
            completedTodayTempChecks: 0,
            overdueTempChecksCount: 0,
            totalTempLogsInRange: 0,
            outOfRangeTempLogsCount: 0,
            unconfiguredTempLogsCount: 0,
            totalHygieneInspectionsInRange: 0,
            nonCompliantHygieneCount: 0,
            totalProductQualityChecksInRange: 0,
            failedProductQualityCount: 0,
            openViolationsCount: 0,
            pendingReinspectionCount: 0,
            closedViolationsInRangeCount: 0,
            criticalOpenViolationsCount: 0,
            compliancePercentage: null,
          },
          departmentRows: [],
          recentOutOfRangeTemps: [],
          openViolations: [],
        };
        res.json({ summary: emptySummary });
        return;
      }
      deptSql += ` AND id IN (${assignedIds.map(() => '?').join(',')})`;
      deptParams.push(...assignedIds);
    }
    if (departmentId) {
      deptSql += ` AND id = ?`;
      deptParams.push(Number(departmentId));
    }
    deptSql += ` ORDER BY id ASC`;
    const depts = await db.prepare(deptSql).all(...deptParams) as Array<{ id: number; name: string }>;

    const deptIdList = depts.map((d) => d.id);
    if (deptIdList.length === 0) {
      res.json({
        summary: {
          date: targetDate,
          range: rangeMode,
          fromDate,
          toDate,
          kpis: {
            expectedDailyTempChecks: 0,
            completedTodayTempChecks: 0,
            overdueTempChecksCount: 0,
            totalTempLogsInRange: 0,
            outOfRangeTempLogsCount: 0,
            unconfiguredTempLogsCount: 0,
            totalHygieneInspectionsInRange: 0,
            nonCompliantHygieneCount: 0,
            totalProductQualityChecksInRange: 0,
            failedProductQualityCount: 0,
            openViolationsCount: 0,
            pendingReinspectionCount: 0,
            closedViolationsInRangeCount: 0,
            criticalOpenViolationsCount: 0,
            compliancePercentage: null,
          },
          departmentRows: [],
          recentOutOfRangeTemps: [],
          openViolations: [],
        } satisfies FoodSafetyDashboardSummary,
      });
      return;
    }

    const inClause = deptIdList.map(() => '?').join(',');

    // Active checkpoints per department
    const cpRows = await db
      .prepare(
        `SELECT id, department_id, expected_checks_per_day
         FROM temperature_checkpoints
         WHERE is_active = 1 AND department_id IN (${inClause})`
      )
      .all(...deptIdList) as Array<{ id: number; department_id: number; expected_checks_per_day: number }>;

    // Today's temperature logs per checkpoint (to compute completed vs overdue per checkpoint accurately)
    const todayCpCounts = await db
      .prepare(
        `SELECT checkpoint_id, COUNT(*) AS cnt
         FROM temperature_logs
         WHERE inspection_date = ? AND department_id IN (${inClause})
         GROUP BY checkpoint_id`
      )
      .all(targetDate, ...deptIdList) as Array<{ checkpoint_id: number; cnt: number }>;
    const todayByCp = new Map(todayCpCounts.map((r) => [r.checkpoint_id, Number(r.cnt)]));

    // Range temp logs per dept
    const rangeTempStats = await db
      .prepare(
        `SELECT department_id,
                COUNT(*) AS total_cnt,
                SUM(CASE WHEN is_out_of_range = 1 THEN 1 ELSE 0 END) AS out_cnt,
                SUM(CASE WHEN min_limit_snapshot IS NULL AND max_limit_snapshot IS NULL THEN 1 ELSE 0 END) AS unconf_cnt
         FROM temperature_logs
         WHERE inspection_date >= ? AND inspection_date <= ? AND department_id IN (${inClause})
         GROUP BY department_id`
      )
      .all(fromDate, toDate, ...deptIdList) as Array<any>;
    const tempStatsByDept = new Map(rangeTempStats.map((r) => [r.department_id, r]));

    // Range hygiene inspections per dept
    const rangeHygieneStats = await db
      .prepare(
        `SELECT department_id,
                COUNT(*) AS total_cnt,
                SUM(CASE WHEN overall_result = 'compliant' THEN 1 ELSE 0 END) AS compliant_cnt,
                SUM(CASE WHEN overall_result = 'non_compliant' THEN 1 ELSE 0 END) AS non_compliant_cnt
         FROM hygiene_inspections
         WHERE inspection_date >= ? AND inspection_date <= ? AND department_id IN (${inClause})
         GROUP BY department_id`
      )
      .all(fromDate, toDate, ...deptIdList) as Array<any>;
    const hygieneStatsByDept = new Map(rangeHygieneStats.map((r) => [r.department_id, r]));

    // Range product quality checks per dept
    const rangeQualityStats = await db
      .prepare(
        `SELECT department_id,
                COUNT(*) AS total_cnt,
                SUM(CASE WHEN overall_result = 'pass' THEN 1 ELSE 0 END) AS pass_cnt,
                SUM(CASE WHEN overall_result = 'fail' THEN 1 ELSE 0 END) AS fail_cnt
         FROM product_quality_checks
         WHERE check_date >= ? AND check_date <= ? AND department_id IN (${inClause})
         GROUP BY department_id`
      )
      .all(fromDate, toDate, ...deptIdList) as Array<any>;
    const qualityStatsByDept = new Map(rangeQualityStats.map((r) => [r.department_id, r]));

    // Violations per dept (current open/pending + closed in range)
    const violationStats = await db
      .prepare(
        `SELECT department_id,
                SUM(CASE WHEN status IN ('open', 'in_progress') THEN 1 ELSE 0 END) AS open_cnt,
                SUM(CASE WHEN status = 'pending_reinspection' THEN 1 ELSE 0 END) AS pending_cnt,
                SUM(CASE WHEN status != 'closed' AND severity = 'critical' THEN 1 ELSE 0 END) AS critical_open_cnt,
                SUM(CASE WHEN status = 'closed' AND violation_date >= ? AND violation_date <= ? THEN 1 ELSE 0 END) AS closed_range_cnt
         FROM food_safety_violations
         WHERE department_id IN (${inClause})
         GROUP BY department_id`
      )
      .all(fromDate, toDate, ...deptIdList) as Array<any>;
    const violationStatsByDept = new Map(violationStats.map((r) => [r.department_id, r]));

    const departmentRows: FoodSafetyDepartmentSummaryRow[] = depts.map((dept) => {
      const deptCps = cpRows.filter((c) => c.department_id === dept.id);
      let expectedToday = 0;
      let completedTodayCapped = 0;
      let overdueToday = 0;
      for (const cp of deptCps) {
        const exp = Number(cp.expected_checks_per_day ?? 0);
        const done = todayByCp.get(cp.id) ?? 0;
        expectedToday += exp;
        completedTodayCapped += Math.min(exp, done);
        if (done < exp) overdueToday += exp - done;
      }

      const tStat = tempStatsByDept.get(dept.id);
      const hStat = hygieneStatsByDept.get(dept.id);
      const qStat = qualityStatsByDept.get(dept.id);
      const vStat = violationStatsByDept.get(dept.id);

      const tempLogsCount = Number(tStat?.total_cnt ?? 0);
      const outOfRangeTempCount = Number(tStat?.out_cnt ?? 0);
      const unconfiguredTempCount = Number(tStat?.unconf_cnt ?? 0);
      const hygieneInspectionsCount = Number(hStat?.total_cnt ?? 0);
      const hygieneCompliantCount = Number(hStat?.compliant_cnt ?? 0);
      const productQualityChecksCount = Number(qStat?.total_cnt ?? 0);
      const productQualityPassCount = Number(qStat?.pass_cnt ?? 0);
      const openViolationsCount = Number(vStat?.open_cnt ?? 0);
      const pendingReinspectionCount = Number(vStat?.pending_cnt ?? 0);
      const closedViolationsCount = Number(vStat?.closed_range_cnt ?? 0);

      const configuredTempChecks = Math.max(0, tempLogsCount - unconfiguredTempCount);
      const compliantTempChecks = Math.max(0, configuredTempChecks - outOfRangeTempCount);
      const totalEvaluatedChecks =
        configuredTempChecks + hygieneInspectionsCount + productQualityChecksCount;
      const totalCompliantChecks =
        compliantTempChecks + hygieneCompliantCount + productQualityPassCount;

      const compliancePercentage =
        totalEvaluatedChecks > 0
          ? Math.round((totalCompliantChecks / totalEvaluatedChecks) * 1000) / 10
          : null;

      const needsFollowup =
        overdueToday > 0 ||
        outOfRangeTempCount > 0 ||
        openViolationsCount > 0 ||
        pendingReinspectionCount > 0 ||
        Number(hStat?.non_compliant_cnt ?? 0) > 0 ||
        Number(qStat?.fail_cnt ?? 0) > 0;

      return {
        departmentId: dept.id,
        departmentName: dept.name,
        expectedDailyTempChecks: expectedToday,
        completedTodayTempChecks: completedTodayCapped,
        overdueTempChecks: overdueToday,
        tempLogsCount,
        outOfRangeTempCount,
        unconfiguredTempCount,
        hygieneInspectionsCount,
        hygieneCompliantCount,
        productQualityChecksCount,
        productQualityPassCount,
        openViolationsCount,
        pendingReinspectionCount,
        closedViolationsCount,
        needsFollowup,
        compliancePercentage,
      };
    });

    const totals = departmentRows.reduce(
      (acc, row) => {
        acc.expectedDailyTempChecks += row.expectedDailyTempChecks;
        acc.completedTodayTempChecks += row.completedTodayTempChecks;
        acc.overdueTempChecksCount += row.overdueTempChecks;
        acc.totalTempLogsInRange += row.tempLogsCount;
        acc.outOfRangeTempLogsCount += row.outOfRangeTempCount;
        acc.unconfiguredTempLogsCount += row.unconfiguredTempCount;
        acc.totalHygieneInspectionsInRange += row.hygieneInspectionsCount;
        acc.totalProductQualityChecksInRange += row.productQualityChecksCount;
        acc.openViolationsCount += row.openViolationsCount;
        acc.pendingReinspectionCount += row.pendingReinspectionCount;
        acc.closedViolationsInRangeCount += row.closedViolationsCount;
        return acc;
      },
      {
        expectedDailyTempChecks: 0,
        completedTodayTempChecks: 0,
        overdueTempChecksCount: 0,
        totalTempLogsInRange: 0,
        outOfRangeTempLogsCount: 0,
        unconfiguredTempLogsCount: 0,
        totalHygieneInspectionsInRange: 0,
        nonCompliantHygieneCount: 0,
        totalProductQualityChecksInRange: 0,
        failedProductQualityCount: 0,
        openViolationsCount: 0,
        pendingReinspectionCount: 0,
        closedViolationsInRangeCount: 0,
        criticalOpenViolationsCount: 0,
      }
    );

    for (const d of depts) {
      totals.nonCompliantHygieneCount += Number(hygieneStatsByDept.get(d.id)?.non_compliant_cnt ?? 0);
      totals.failedProductQualityCount += Number(qualityStatsByDept.get(d.id)?.fail_cnt ?? 0);
      totals.criticalOpenViolationsCount += Number(violationStatsByDept.get(d.id)?.critical_open_cnt ?? 0);
    }

    const totalConfiguredTemp = Math.max(0, totals.totalTempLogsInRange - totals.unconfiguredTempLogsCount);
    const totalCompliantTemp = Math.max(0, totalConfiguredTemp - totals.outOfRangeTempLogsCount);
    const totalCompliantHygiene = departmentRows.reduce((s, r) => s + r.hygieneCompliantCount, 0);
    const totalPassQuality = departmentRows.reduce((s, r) => s + r.productQualityPassCount, 0);
    const allChecks =
      totalConfiguredTemp + totals.totalHygieneInspectionsInRange + totals.totalProductQualityChecksInRange;
    const allCompliant = totalCompliantTemp + totalCompliantHygiene + totalPassQuality;

    const recentOutOfRangeRows = await db
      .prepare(
        `SELECT tl.*, tc.name AS checkpoint_name, tc.category AS checkpoint_category, d.name AS department_name,
                (
                  SELECT fsv.id FROM food_safety_violations fsv
                  WHERE fsv.source_type = 'temperature_log' AND fsv.source_id = tl.id
                  ORDER BY fsv.id DESC LIMIT 1
                ) AS linked_violation_id
         FROM temperature_logs tl
         JOIN temperature_checkpoints tc ON tc.id = tl.checkpoint_id
         JOIN departments d ON d.id = tl.department_id
         WHERE tl.is_out_of_range = 1 AND tl.inspection_date >= ? AND tl.inspection_date <= ?
           AND tl.department_id IN (${inClause})
         ORDER BY tl.inspection_date DESC, tl.id DESC
         LIMIT 15`
      )
      .all(fromDate, toDate, ...deptIdList) as Array<any>;

    const openViolationRows = await db
      .prepare(
        `SELECT fsv.*,
                d.name AS department_name,
                r.report_number AS report_number,
                ca.action_code AS corrective_action_code,
                ca.status AS corrective_action_status,
                ca.target_date AS corrective_action_target_date,
                ca.responsible_person AS corrective_action_responsible,
                ca.required_action AS corrective_action_required,
                ca.followup_notes AS corrective_action_followup_notes
         FROM food_safety_violations fsv
         JOIN departments d ON d.id = fsv.department_id
         LEFT JOIN reports r ON r.id = fsv.report_id
         LEFT JOIN corrective_actions ca ON ca.id = fsv.corrective_action_id
         WHERE fsv.status != 'closed' AND fsv.department_id IN (${inClause})
         ORDER BY CASE fsv.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END ASC,
                  fsv.violation_date DESC, fsv.id DESC
         LIMIT 20`
      )
      .all(...deptIdList) as Array<any>;

    const summary: FoodSafetyDashboardSummary = {
      date: targetDate,
      range: rangeMode,
      fromDate,
      toDate,
      kpis: {
        ...totals,
        compliancePercentage:
          allChecks > 0 ? Math.round((allCompliant / allChecks) * 1000) / 10 : null,
      },
      departmentRows,
      recentOutOfRangeTemps: recentOutOfRangeRows.map(mapTemperatureLogRow),
      openViolations: openViolationRows.map(mapViolationRow),
    };

    res.json({ summary });
  }));

  return foodSafetyRouter;
}
