import express from 'express';
import {
  calculateProductionItemMetrics,
  calculateProductionPlanTotals,
  round2,
} from '../shared/calculations.js';
import type {
  DepartmentProductionSummary,
  Product,
  ProductionHallSummary,
  ProductionPlan,
  ProductionPlanItem,
  ProductionPlanRevision,
  ProductionPlanStatus,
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


export function createProductionPlanningRouterPg(pool: pg.Pool, db: AsyncPgDb): express.Router {
  const productionPlanningRouter = express.Router();
  const requireAuth = createRequireAuthPg(pool);

  const ALLOWED_PLAN_STATUSES: ProductionPlanStatus[] = [
    'not_started',
    'in_progress',
    'completed',
    'needs_review',
  ];

  function todayDateStr(): string {
    return new Date().toISOString().slice(0, 10);
  }

  function isValidIsoDate(val: unknown): val is string {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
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

  function mapProductRow(row: any): Product {
    return {
      id: row.id,
      departmentId: row.department_id,
      departmentName: row.department_name || '',
      name: row.name,
      code: row.code || '',
      unit: row.unit || '',
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function mapPlanItemRow(row: any): ProductionPlanItem {
    return {
      id: row.id,
      planId: row.plan_id,
      productId: row.product_id,
      productName: row.product_name_snapshot,
      unit: row.unit_snapshot || '',
      targetQuantity: Number(row.target_quantity ?? 0),
      actualQuantity: Number(row.actual_quantity ?? 0),
      remainingQuantity: Number(row.remaining_quantity ?? 0),
      varianceQuantity: Number(row.variance_quantity ?? 0),
      varianceReason: row.variance_reason || '',
      notes: row.notes || '',
      sortOrder: Number(row.sort_order ?? 1),
      updatedByUserId: row.updated_by_user_id ?? null,
      updatedByName: row.updated_by_name || '',
      updatedAt: row.updated_at,
    };
  }

  function mapPlanRevisionRow(row: any): ProductionPlanRevision {
    return {
      id: row.id,
      planId: row.plan_id,
      actionType: row.action_type,
      editedByUserId: row.edited_by_user_id,
      editedByName: row.edited_by_name,
      editedByRole: row.edited_by_role,
      editReason: row.edit_reason || '',
      summary: row.summary || '',
      createdAt: row.created_at,
    };
  }

  function mapPlanRow(row: any): ProductionPlan {
    return {
      id: row.id,
      planNumber: row.plan_number,
      planDate: row.plan_date,
      departmentId: row.department_id,
      departmentName: row.department_name_snapshot,
      shift: 'single',
      status: row.status as ProductionPlanStatus,
      notes: row.notes || '',
      totalTarget: Number(row.total_target ?? 0),
      totalActual: Number(row.total_actual ?? 0),
      totalRemaining: Number(row.total_remaining ?? 0),
      totalVariance: Number(row.total_variance ?? 0),
      completionPercentage: Number(row.completion_percentage ?? 0),
      itemsCount: row.items_count !== undefined ? Number(row.items_count) : undefined,
      createdByUserId: row.created_by_user_id,
      createdByName: row.created_by_name,
      updatedByUserId: row.updated_by_user_id,
      updatedByName: row.updated_by_name,
      revisionCount: Number(row.revision_count ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async function loadPlanDetail(planId: number): Promise<ProductionPlan | null> {
    const planRow = await db
      .prepare(`SELECT * FROM production_plans WHERE id = ?`)
      .get(planId) as any;
    if (!planRow) return null;

    const itemRows = await db
      .prepare(
        `SELECT * FROM production_plan_items WHERE plan_id = ? ORDER BY sort_order ASC, id ASC`
      )
      .all(planId) as Array<any>;

    const revisionRows = await db
      .prepare(
        `SELECT * FROM production_plan_revisions WHERE plan_id = ? ORDER BY id DESC`
      )
      .all(planId) as Array<any>;

    return {
      ...mapPlanRow({ ...planRow, items_count: itemRows.length }),
      items: itemRows.map(mapPlanItemRow),
      revisions: revisionRows.map(mapPlanRevisionRow),
    };
  }

  function translatePlanStatusAr(status: ProductionPlanStatus): string {
    switch (status) {
      case 'not_started':
        return 'لم تبدأ';
      case 'in_progress':
        return 'قيد التنفيذ';
      case 'completed':
        return 'مكتملة';
      case 'needs_review':
        return 'تحتاج مراجعة';
      default:
        return status;
    }
  }

  // ============================================================================
  // Products Catalog Routes (Managed from Settings, Scoped by Department)
  // ============================================================================

  productionPlanningRouter.get(
    '/products',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const { departmentId, includeInactive } = req.query as Record<string, string | undefined>;
      const assignedIds =
        user.role === 'supervisor'
          ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
          : null;

      if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على منتجات قسم غير مسند إليك' });
        return;
      }

      let sql = `
        SELECT p.*, d.name as department_name
        FROM products p
        JOIN departments d ON d.id = p.department_id
        WHERE 1=1
      `;
      const params: unknown[] = [];

      if (includeInactive !== 'true') {
        sql += ` AND p.is_active = 1 AND d.is_active = 1`;
      }

      if (assignedIds !== null) {
        if (assignedIds.length === 0) {
          res.json({ products: [] });
          return;
        }
        sql += ` AND p.department_id IN (${assignedIds.map(() => '?').join(',')})`;
        params.push(...assignedIds);
      }

      if (departmentId) {
        sql += ` AND p.department_id = ?`;
        params.push(Number(departmentId));
      }

      sql += ` ORDER BY d.id ASC, p.name ASC`;
      const rows = await db.prepare(sql).all(...params) as Array<any>;
      res.json({ products: rows.map(mapProductRow) });
    })
  );

  productionPlanningRouter.post(
    '/products',
    requireAuth,
    requireRolePg('admin', 'production_manager'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const { departmentId, name, code, unit } = req.body as {
        departmentId?: number;
        name?: string;
        code?: string;
        unit?: string;
      };

      const deptIdNum = Number(departmentId);
      const cleanName = typeof name === 'string' ? name.trim() : '';
      const cleanCode = typeof code === 'string' ? code.trim() : '';
      const cleanUnit = typeof unit === 'string' ? unit.trim() : '';

      if (!deptIdNum || !Number.isInteger(deptIdNum) || !cleanName) {
        res.status(400).json({ error: 'يرجى تحديد القسم واسم المنتج' });
        return;
      }

      const dept = await db
        .prepare(`SELECT id, name, is_active FROM departments WHERE id = ?`)
        .get(deptIdNum) as { id: number; name: string; is_active: number } | undefined;
      if (!dept || !dept.is_active) {
        res.status(404).json({ error: 'القسم المحدد غير موجود أو غير نشط' });
        return;
      }

      const existing = await db
        .prepare(
          `SELECT id FROM products WHERE department_id = ? AND lower(trim(name)) = lower(trim(?))`
        )
        .get(deptIdNum, cleanName) as { id: number } | undefined;
      if (existing) {
        res.status(409).json({ error: 'يوجد منتج مسجل بنفس الاسم داخل هذا القسم مسبقًا' });
        return;
      }

      const info = await db
        .prepare(
          `INSERT INTO products (department_id, name, code, unit, is_active, created_by_user_id, updated_by_user_id)
           VALUES (?, ?, ?, ?, 1, ?, ?)`
        )
        .run(deptIdNum, cleanName, cleanCode, cleanUnit, user.id, user.id);

      const createdId = Number(info.lastInsertRowid);
      const row = await db
        .prepare(
          `SELECT p.*, d.name as department_name FROM products p JOIN departments d ON d.id = p.department_id WHERE p.id = ?`
        )
        .get(createdId);

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'CREATE_PRODUCT',
        entityType: 'product',
        entityId: createdId,
        details: `إضافة منتج (${cleanName}) لقسم ${dept.name}${cleanUnit ? ` — الوحدة: ${cleanUnit}` : ''}`,
      });

      res.status(201).json({ product: mapProductRow(row) });
    })
  );

  productionPlanningRouter.put(
    '/products/:id',
    requireAuth,
    requireRolePg('admin', 'production_manager'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const productId = Number(req.params.id);
      const existing = await db.prepare(`SELECT * FROM products WHERE id = ?`).get(productId) as any;
      if (!existing) {
        res.status(404).json({ error: 'المنتج غير موجود' });
        return;
      }

      const { departmentId, name, code, unit, isActive } = req.body as {
        departmentId?: number;
        name?: string;
        code?: string;
        unit?: string;
        isActive?: boolean;
      };

      const nextDeptId = departmentId !== undefined ? Number(departmentId) : existing.department_id;
      const nextName = typeof name === 'string' ? name.trim() : existing.name;
      const nextCode = typeof code === 'string' ? code.trim() : existing.code;
      const nextUnit = typeof unit === 'string' ? unit.trim() : existing.unit;
      const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active;

      if (!nextDeptId || !nextName) {
        res.status(400).json({ error: 'يرجى تحديد القسم واسم المنتج' });
        return;
      }

      const dept = await db
        .prepare(`SELECT id, name FROM departments WHERE id = ?`)
        .get(nextDeptId) as { id: number; name: string } | undefined;
      if (!dept) {
        res.status(404).json({ error: 'القسم المحدد غير موجود' });
        return;
      }

      const dup = await db
        .prepare(
          `SELECT id FROM products WHERE department_id = ? AND lower(trim(name)) = lower(trim(?)) AND id != ?`
        )
        .get(nextDeptId, nextName, productId) as { id: number } | undefined;
      if (dup) {
        res.status(409).json({ error: 'يوجد منتج آخر بنفس الاسم داخل هذا القسم' });
        return;
      }

      await db.prepare(
        `UPDATE products
         SET department_id = ?, name = ?, code = ?, unit = ?, is_active = ?, updated_by_user_id = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(nextDeptId, nextName, nextCode, nextUnit, nextActive, user.id, productId);

      const updated = await db
        .prepare(
          `SELECT p.*, d.name as department_name FROM products p JOIN departments d ON d.id = p.department_id WHERE p.id = ?`
        )
        .get(productId);

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'UPDATE_PRODUCT',
        entityType: 'product',
        entityId: productId,
        details: `تحديث المنتج (${nextName}) في قسم ${dept.name} — الحالة: ${nextActive ? 'نشط' : 'موقوف'}`,
      });

      res.json({ product: mapProductRow(updated) });
    })
  );

  // ============================================================================
  // Daily Production Plans & Execution Tracking Routes
  // ============================================================================

  productionPlanningRouter.get(
    '/production-plans/summary',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const rawDate = (req.query.date as string | undefined) || todayDateStr();
      const targetDate = isValidIsoDate(rawDate) ? rawDate.trim() : todayDateStr();

      const assignedIds =
        user.role === 'supervisor'
          ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
          : null;

      let deptSql = `SELECT id, name FROM departments WHERE is_active = 1`;
      const deptParams: unknown[] = [];
      if (assignedIds !== null) {
        if (assignedIds.length === 0) {
          const emptySummary: ProductionHallSummary = {
            date: targetDate,
            totalDepartments: 0,
            plannedDepartmentsCount: 0,
            notStartedPlansCount: 0,
            inProgressPlansCount: 0,
            completedPlansCount: 0,
            needsReviewPlansCount: 0,
            totalTarget: 0,
            totalActual: 0,
            totalRemaining: 0,
            totalVariance: 0,
            completionPercentage: 0,
            departments: [],
          };
          res.json({ summary: emptySummary });
          return;
        }
        deptSql += ` AND id IN (${assignedIds.map(() => '?').join(',')})`;
        deptParams.push(...assignedIds);
      }
      deptSql += ` ORDER BY id ASC`;

      const departments = await db.prepare(deptSql).all(...deptParams) as Array<{
        id: number;
        name: string;
      }>;

      const plansRows = await db
        .prepare(
          `SELECT p.*,
                  (SELECT COUNT(*) FROM production_plan_items i WHERE i.plan_id = p.id) as items_count
           FROM production_plans p
           WHERE p.plan_date = ? AND p.shift = 'single'`
        )
        .all(targetDate) as Array<any>;

      const planByDeptId = new Map<number, any>();
      for (const p of plansRows) {
        planByDeptId.set(p.department_id, p);
      }

      let hallTarget = 0;
      let hallActual = 0;
      let hallRemaining = 0;
      let plannedDepartmentsCount = 0;
      let notStartedPlansCount = 0;
      let inProgressPlansCount = 0;
      let completedPlansCount = 0;
      let needsReviewPlansCount = 0;

      const deptSummaries: DepartmentProductionSummary[] = departments.map((dept) => {
        const plan = planByDeptId.get(dept.id);
        if (!plan) {
          return {
            departmentId: dept.id,
            departmentName: dept.name,
            planId: null,
            planNumber: null,
            status: null,
            itemsCount: 0,
            totalTarget: 0,
            totalActual: 0,
            totalRemaining: 0,
            totalVariance: 0,
            completionPercentage: 0,
            updatedByName: null,
            updatedAt: null,
          };
        }

        plannedDepartmentsCount += 1;
        if (plan.status === 'not_started') notStartedPlansCount += 1;
        else if (plan.status === 'in_progress') inProgressPlansCount += 1;
        else if (plan.status === 'completed') completedPlansCount += 1;
        else if (plan.status === 'needs_review') needsReviewPlansCount += 1;

        const t = Number(plan.total_target ?? 0);
        const a = Number(plan.total_actual ?? 0);
        const r = Number(plan.total_remaining ?? 0);

        hallTarget += t;
        hallActual += a;
        hallRemaining += r;

        return {
          departmentId: dept.id,
          departmentName: dept.name,
          planId: plan.id,
          planNumber: plan.plan_number,
          status: plan.status as ProductionPlanStatus,
          itemsCount: Number(plan.items_count ?? 0),
          totalTarget: round2(t),
          totalActual: round2(a),
          totalRemaining: round2(r),
          totalVariance: round2(Number(plan.total_variance ?? a - t)),
          completionPercentage: Number(plan.completion_percentage ?? 0),
          updatedByName: plan.updated_by_name || null,
          updatedAt: plan.updated_at || null,
        };
      });

      hallTarget = round2(hallTarget);
      hallActual = round2(hallActual);
      hallRemaining = round2(hallRemaining);
      const hallVariance = round2(hallActual - hallTarget);
      const hallCompletion = hallTarget > 0 ? round2((hallActual / hallTarget) * 100) : 0;

      const summary: ProductionHallSummary = {
        date: targetDate,
        totalDepartments: departments.length,
        plannedDepartmentsCount,
        notStartedPlansCount,
        inProgressPlansCount,
        completedPlansCount,
        needsReviewPlansCount,
        totalTarget: hallTarget,
        totalActual: hallActual,
        totalRemaining: hallRemaining,
        totalVariance: hallVariance,
        completionPercentage: hallCompletion,
        departments: deptSummaries,
      };

      res.json({ summary });
    })
  );

  productionPlanningRouter.get(
    '/production-plans',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const { date, dateFrom, dateTo, departmentId, status, search } = req.query as Record<
        string,
        string | undefined
      >;

      const assignedIds =
        user.role === 'supervisor'
          ? await getAssignedDepartmentIdsForSupervisor(user.supervisorId, user.id, user.fullName)
          : null;

      if (assignedIds !== null && departmentId && !assignedIds.includes(Number(departmentId))) {
        res.status(403).json({ error: 'غير مصرح لك بالاطلاع على خطط إنتاج قسم غير مسند إليك' });
        return;
      }

      let sql = `
        SELECT p.*,
               (SELECT COUNT(*) FROM production_plan_items i WHERE i.plan_id = p.id) as items_count
        FROM production_plans p
        WHERE 1=1
      `;
      const params: unknown[] = [];

      if (assignedIds !== null) {
        if (assignedIds.length === 0) {
          res.json({ plans: [] });
          return;
        }
        sql += ` AND p.department_id IN (${assignedIds.map(() => '?').join(',')})`;
        params.push(...assignedIds);
      }

      if (date && isValidIsoDate(date)) {
        sql += ` AND p.plan_date = ?`;
        params.push(date.trim());
      }
      if (dateFrom && isValidIsoDate(dateFrom)) {
        sql += ` AND p.plan_date >= ?`;
        params.push(dateFrom.trim());
      }
      if (dateTo && isValidIsoDate(dateTo)) {
        sql += ` AND p.plan_date <= ?`;
        params.push(dateTo.trim());
      }
      if (departmentId) {
        sql += ` AND p.department_id = ?`;
        params.push(Number(departmentId));
      }
      if (status && ALLOWED_PLAN_STATUSES.includes(status as ProductionPlanStatus)) {
        sql += ` AND p.status = ?`;
        params.push(status);
      }
      if (search && search.trim()) {
        const q = `%${search.trim()}%`;
        sql += ` AND (
          p.plan_number LIKE ?
          OR p.department_name_snapshot LIKE ?
          OR p.notes LIKE ?
          OR EXISTS (
            SELECT 1 FROM production_plan_items i
            WHERE i.plan_id = p.id AND i.product_name_snapshot LIKE ?
          )
        )`;
        params.push(q, q, q, q);
      }

      sql += ` ORDER BY p.plan_date DESC, p.id DESC LIMIT 200`;
      const rows = await db.prepare(sql).all(...params) as Array<any>;
      res.json({ plans: rows.map(mapPlanRow) });
    })
  );

  productionPlanningRouter.get(
    '/production-plans/:id',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const planId = Number(req.params.id);
      if (!Number.isInteger(planId) || planId <= 0) {
        res.status(400).json({ error: 'معرف خطة الإنتاج غير صالح' });
        return;
      }

      const plan = await loadPlanDetail(planId);
      if (!plan) {
        res.status(404).json({ error: 'خطة الإنتاج غير موجودة' });
        return;
      }

      if (user.role === 'supervisor') {
        const assigned = await getAssignedDepartmentIdsForSupervisor(
          user.supervisorId,
          user.id,
          user.fullName
        );
        if (!assigned.includes(plan.departmentId)) {
          res.status(403).json({ error: 'غير مصرح لك بالاطلاع على خطة إنتاج قسم غير مسند إليك' });
          return;
        }
      }

      res.json({ plan });
    })
  );

  productionPlanningRouter.post(
    '/production-plans',
    requireAuth,
    requireRolePg('admin', 'production_manager'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const { planDate, departmentId, notes, status, items } = req.body as {
        planDate?: string;
        departmentId?: number;
        notes?: string;
        status?: ProductionPlanStatus;
        items?: Array<{
          productId?: number;
          targetQuantity?: number;
          actualQuantity?: number;
          varianceReason?: string;
          notes?: string;
        }>;
      };

      if (!isValidIsoDate(planDate)) {
        res.status(400).json({ error: 'يرجى تحديد تاريخ خطة إنتاج صالح (YYYY-MM-DD)' });
        return;
      }

      const deptIdNum = Number(departmentId);
      if (!deptIdNum || !Number.isInteger(deptIdNum)) {
        res.status(400).json({ error: 'يرجى اختيار القسم التشغيلي' });
        return;
      }

      const dept = await db
        .prepare(`SELECT id, name, is_active FROM departments WHERE id = ?`)
        .get(deptIdNum) as { id: number; name: string; is_active: number } | undefined;
      if (!dept || !dept.is_active) {
        res.status(404).json({ error: 'القسم المحدد غير موجود أو غير نشط' });
        return;
      }

      const cleanDate = planDate.trim();
      const duplicate = await db
        .prepare(
          `SELECT id, plan_number FROM production_plans WHERE department_id = ? AND plan_date = ? AND shift = 'single'`
        )
        .get(deptIdNum, cleanDate) as { id: number; plan_number: string } | undefined;

      if (duplicate) {
        res.status(409).json({
          error: `توجد خطة إنتاج يومية مسجلة مسبقًا لقسم ${dept.name} بتاريخ ${cleanDate} (${duplicate.plan_number})`,
          code: 'DUPLICATE_PRODUCTION_PLAN',
          existingPlanId: duplicate.id,
          existingPlanNumber: duplicate.plan_number,
        });
        return;
      }

      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'يجب إضافة منتج واحد على الأقل داخل خطة الإنتاج اليومية' });
        return;
      }

      const seenProductIds = new Set<number>();
      const preparedItems: Array<{
        productId: number;
        productName: string;
        unit: string;
        targetQuantity: number;
        actualQuantity: number;
        remainingQuantity: number;
        varianceQuantity: number;
        varianceReason: string;
        notes: string;
        sortOrder: number;
      }> = [];

      for (let idx = 0; idx < items.length; idx++) {
        const rawItem = items[idx];
        const prodId = Number(rawItem?.productId);
        if (!prodId || !Number.isInteger(prodId)) {
          res.status(400).json({ error: 'أحد بنود الخطة يحتوي على معرف منتج غير صالح' });
          return;
        }
        if (seenProductIds.has(prodId)) {
          res.status(400).json({ error: 'لا يمكن تكرار نفس المنتج أكثر من مرة داخل نفس الخطة' });
          return;
        }
        seenProductIds.add(prodId);

        const product = await db
          .prepare(`SELECT id, department_id, name, unit, is_active FROM products WHERE id = ?`)
          .get(prodId) as
          | { id: number; department_id: number; name: string; unit: string; is_active: number }
          | undefined;

        if (!product || !product.is_active) {
          res.status(400).json({ error: 'أحد المنتجات المختارة غير موجود أو موقوف' });
          return;
        }
        if (product.department_id !== deptIdNum) {
          res.status(400).json({
            error: `المنتج «${product.name}» لا يتبع قسم «${dept.name}»`,
          });
          return;
        }

        const targetQty = Number(rawItem?.targetQuantity);
        const actualQty =
          rawItem?.actualQuantity !== undefined && rawItem?.actualQuantity !== null
            ? Number(rawItem.actualQuantity)
            : 0;

        let metrics;
        try {
          metrics = calculateProductionItemMetrics(targetQty, actualQty);
        } catch (err: any) {
          res.status(400).json({ error: err?.message || 'قيم الكميات غير صالحة' });
          return;
        }

        preparedItems.push({
          productId: product.id,
          productName: product.name,
          unit: product.unit || '',
          targetQuantity: metrics.targetQuantity,
          actualQuantity: metrics.actualQuantity,
          remainingQuantity: metrics.remainingQuantity,
          varianceQuantity: metrics.varianceQuantity,
          varianceReason: typeof rawItem?.varianceReason === 'string' ? rawItem.varianceReason.trim() : '',
          notes: typeof rawItem?.notes === 'string' ? rawItem.notes.trim() : '',
          sortOrder: idx + 1,
        });
      }

      const totals = calculateProductionPlanTotals(preparedItems);
      let nextStatus: ProductionPlanStatus = 'not_started';
      if (status && ALLOWED_PLAN_STATUSES.includes(status)) {
        nextStatus = status;
      } else if (totals.totalActual > 0) {
        nextStatus = totals.totalRemaining === 0 ? 'completed' : 'in_progress';
      }

      const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

      const createdPlanId = await db.transaction(async () => {
        const planNumber = await nextProductionPlanNumberPg(db);
        const planInfo = await db
          .prepare(
            `INSERT INTO production_plans (
              plan_number, plan_date, department_id, department_name_snapshot, shift,
              status, notes, total_target, total_actual, total_remaining, total_variance,
              completion_percentage, created_by_user_id, created_by_name,
              updated_by_user_id, updated_by_name, revision_count
            ) VALUES (?, ?, ?, ?, 'single', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
          )
          .run(
            planNumber,
            cleanDate,
            dept.id,
            dept.name,
            nextStatus,
            cleanNotes,
            totals.totalTarget,
            totals.totalActual,
            totals.totalRemaining,
            totals.totalVariance,
            totals.completionPercentage,
            user.id,
            user.fullName,
            user.id,
            user.fullName
          );

        const planId = Number(planInfo.lastInsertRowid);
        const insertItemStmt = db.prepare(
          `INSERT INTO production_plan_items (
            plan_id, product_id, product_name_snapshot, unit_snapshot,
            target_quantity, actual_quantity, remaining_quantity, variance_quantity,
            variance_reason, notes, sort_order, updated_by_user_id, updated_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const item of preparedItems) {
          await insertItemStmt.run(
            planId,
            item.productId,
            item.productName,
            item.unit,
            item.targetQuantity,
            item.actualQuantity,
            item.remainingQuantity,
            item.varianceQuantity,
            item.varianceReason,
            item.notes,
            item.sortOrder,
            user.id,
            user.fullName
          );
        }

        const newSnapshot = {
          status: nextStatus,
          notes: cleanNotes,
          totals,
          items: preparedItems,
        };

        await db.prepare(
          `INSERT INTO production_plan_revisions (
            plan_id, action_type, edited_by_user_id, edited_by_name, edited_by_role,
            edit_reason, summary, old_payload_json, new_payload_json
          ) VALUES (?, 'CREATE_PLAN', ?, ?, ?, '', ?, '{}', ?)`
        ).run(
          planId,
          user.id,
          user.fullName,
          user.role,
          `إعداد خطة إنتاج يومية لقسم ${dept.name} (${preparedItems.length} منتجات، المستهدف الإجمالي: ${totals.totalTarget})`,
          JSON.stringify(newSnapshot)
        );

        return { planId, planNumber };
      })();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'CREATE_PRODUCTION_PLAN',
        entityType: 'production_plan',
        entityId: createdPlanId.planNumber,
        details: `إنشاء خطة إنتاج ${createdPlanId.planNumber} لقسم ${dept.name} بتاريخ ${cleanDate} (المستهدف: ${totals.totalTarget})`,
      });

      const detail = await loadPlanDetail(createdPlanId.planId);
      res.status(201).json({ plan: detail });
    })
  );

  productionPlanningRouter.put(
    '/production-plans/:id',
    requireAuth,
    requireRolePg('admin', 'production_manager', 'supervisor'),
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const user = req.user!;
      const planId = Number(req.params.id);
      if (!Number.isInteger(planId) || planId <= 0) {
        res.status(400).json({ error: 'معرف خطة الإنتاج غير صالح' });
        return;
      }

      const existingPlan = await loadPlanDetail(planId);
      if (!existingPlan) {
        res.status(404).json({ error: 'خطة الإنتاج غير موجودة' });
        return;
      }

      if (user.role === 'supervisor') {
        const assigned = await getAssignedDepartmentIdsForSupervisor(
          user.supervisorId,
          user.id,
          user.fullName
        );
        if (!assigned.includes(existingPlan.departmentId)) {
          res.status(403).json({ error: 'غير مصرح لك بتعديل خطة إنتاج قسم غير مسند إليك' });
          return;
        }
      }

      const { status, notes, editReason, items } = req.body as {
        status?: ProductionPlanStatus;
        notes?: string;
        editReason?: string;
        items?: Array<{
          productId?: number;
          targetQuantity?: number;
          actualQuantity?: number;
          varianceReason?: string;
          notes?: string;
        }>;
      };

      if (status !== undefined && !ALLOWED_PLAN_STATUSES.includes(status)) {
        res.status(400).json({ error: 'حالة خطة الإنتاج المحددة غير صالحة' });
        return;
      }

      const existingItems = existingPlan.items || [];
      const existingByProductId = new Map<number, ProductionPlanItem>();
      for (const item of existingItems) {
        existingByProductId.set(item.productId, item);
      }

      let nextPreparedItems: Array<{
        productId: number;
        productName: string;
        unit: string;
        targetQuantity: number;
        actualQuantity: number;
        remainingQuantity: number;
        varianceQuantity: number;
        varianceReason: string;
        notes: string;
        sortOrder: number;
      }> = [];

      let targetsOrCatalogChanged = false;

      if (Array.isArray(items)) {
        if (items.length === 0) {
          res.status(400).json({ error: 'يجب أن تحتوي خطة الإنتاج على منتج واحد على الأقل' });
          return;
        }

        if (user.role === 'supervisor') {
          if (items.length !== existingItems.length) {
            res.status(403).json({
              error: 'لا يملك المشرف صلاحية إضافة أو حذف منتجات الخطة أو تعديل الكميات المستهدفة',
            });
            return;
          }
        }

        const seenProductIds = new Set<number>();
        for (let idx = 0; idx < items.length; idx++) {
          const rawItem = items[idx];
          const prodId = Number(rawItem?.productId);
          if (!prodId || !Number.isInteger(prodId)) {
            res.status(400).json({ error: 'أحد بنود الخطة يحتوي على معرف منتج غير صالح' });
            return;
          }
          if (seenProductIds.has(prodId)) {
            res.status(400).json({ error: 'لا يمكن تكرار نفس المنتج داخل الخطة' });
            return;
          }
          seenProductIds.add(prodId);

          const prevItem = existingByProductId.get(prodId);

          if (user.role === 'supervisor') {
            if (!prevItem) {
              res.status(403).json({
                error: 'لا يملك المشرف صلاحية تغيير منتجات خطة الإنتاج المعتمدة من مسؤول الإنتاج',
              });
              return;
            }
            if (
              rawItem.targetQuantity !== undefined &&
              round2(Number(rawItem.targetQuantity)) !== round2(prevItem.targetQuantity)
            ) {
              res.status(403).json({
                error: 'لا يملك المشرف صلاحية تعديل الكمية المستهدفة في الخطة',
              });
              return;
            }
          }

          let productName = prevItem?.productName || '';
          let unit = prevItem?.unit || '';

          if (!prevItem) {
            targetsOrCatalogChanged = true;
            const product = await db
              .prepare(`SELECT id, department_id, name, unit, is_active FROM products WHERE id = ?`)
              .get(prodId) as
              | { id: number; department_id: number; name: string; unit: string; is_active: number }
              | undefined;
            if (!product || !product.is_active) {
              res.status(400).json({ error: 'أحد المنتجات المضافة غير موجود أو موقوف' });
              return;
            }
            if (product.department_id !== existingPlan.departmentId) {
              res.status(400).json({
                error: `المنتج «${product.name}» لا يتبع قسم «${existingPlan.departmentName}»`,
              });
              return;
            }
            productName = product.name;
            unit = product.unit || '';
          }

          const targetQty =
            user.role === 'supervisor'
              ? prevItem!.targetQuantity
              : rawItem.targetQuantity !== undefined
                ? Number(rawItem.targetQuantity)
                : prevItem?.targetQuantity ?? 0;

          if (prevItem && round2(targetQty) !== round2(prevItem.targetQuantity)) {
            targetsOrCatalogChanged = true;
          }

          const actualQty =
            rawItem.actualQuantity !== undefined
              ? Number(rawItem.actualQuantity)
              : prevItem?.actualQuantity ?? 0;

          let metrics;
          try {
            metrics = calculateProductionItemMetrics(targetQty, actualQty);
          } catch (err: any) {
            res.status(400).json({ error: err?.message || 'قيم الكميات غير صالحة' });
            return;
          }

          nextPreparedItems.push({
            productId: prodId,
            productName,
            unit,
            targetQuantity: metrics.targetQuantity,
            actualQuantity: metrics.actualQuantity,
            remainingQuantity: metrics.remainingQuantity,
            varianceQuantity: metrics.varianceQuantity,
            varianceReason:
              rawItem.varianceReason !== undefined
                ? String(rawItem.varianceReason || '').trim()
                : prevItem?.varianceReason || '',
            notes:
              rawItem.notes !== undefined
                ? String(rawItem.notes || '').trim()
                : prevItem?.notes || '',
            sortOrder: idx + 1,
          });
        }

        if (nextPreparedItems.length !== existingItems.length) {
          targetsOrCatalogChanged = true;
        }
      } else {
        nextPreparedItems = existingItems.map((item, idx) => ({
          productId: item.productId,
          productName: item.productName,
          unit: item.unit,
          targetQuantity: item.targetQuantity,
          actualQuantity: item.actualQuantity,
          remainingQuantity: item.remainingQuantity,
          varianceQuantity: item.varianceQuantity,
          varianceReason: item.varianceReason,
          notes: item.notes,
          sortOrder: idx + 1,
        }));
      }

      const totals = calculateProductionPlanTotals(nextPreparedItems);
      const nextStatus = status ?? existingPlan.status;
      const nextNotes = notes !== undefined ? String(notes || '').trim() : existingPlan.notes;
      const cleanReason = typeof editReason === 'string' ? editReason.trim() : '';

      const actionType: 'UPDATE_PLAN' | 'RECORD_EXECUTION' = targetsOrCatalogChanged
        ? 'UPDATE_PLAN'
        : 'RECORD_EXECUTION';

      const summaryParts: string[] = [];
      if (nextStatus !== existingPlan.status) {
        summaryParts.push(
          `تغيير الحالة من «${translatePlanStatusAr(existingPlan.status)}» إلى «${translatePlanStatusAr(nextStatus)}»`
        );
      }
      if (targetsOrCatalogChanged) {
        summaryParts.push(
          `تعديل بنود الخطة/المستهدفات (${existingPlan.totalTarget} -> ${totals.totalTarget})`
        );
      }
      if (round2(totals.totalActual) !== round2(existingPlan.totalActual)) {
        summaryParts.push(
          `تحديث الإنتاج الفعلي (${existingPlan.totalActual} -> ${totals.totalActual})`
        );
      }
      if (summaryParts.length === 0) {
        summaryParts.push('تحديث ملاحظات أو أسباب الانحراف في الخطة');
      }
      const revisionSummary = summaryParts.join(' · ');

      const oldSnapshot = {
        status: existingPlan.status,
        notes: existingPlan.notes,
        totalTarget: existingPlan.totalTarget,
        totalActual: existingPlan.totalActual,
        totalRemaining: existingPlan.totalRemaining,
        totalVariance: existingPlan.totalVariance,
        items: existingItems,
      };

      const newSnapshot = {
        status: nextStatus,
        notes: nextNotes,
        totalTarget: totals.totalTarget,
        totalActual: totals.totalActual,
        totalRemaining: totals.totalRemaining,
        totalVariance: totals.totalVariance,
        items: nextPreparedItems,
      };

      db.transaction(async () => {
        await db.prepare(
          `UPDATE production_plans SET
            status = ?, notes = ?, total_target = ?, total_actual = ?,
            total_remaining = ?, total_variance = ?, completion_percentage = ?,
            updated_by_user_id = ?, updated_by_name = ?,
            revision_count = revision_count + 1,
            updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          nextStatus,
          nextNotes,
          totals.totalTarget,
          totals.totalActual,
          totals.totalRemaining,
          totals.totalVariance,
          totals.completionPercentage,
          user.id,
          user.fullName,
          planId
        );

        await db.prepare(`DELETE FROM production_plan_items WHERE plan_id = ?`).run(planId);

        const insertItemStmt = db.prepare(
          `INSERT INTO production_plan_items (
            plan_id, product_id, product_name_snapshot, unit_snapshot,
            target_quantity, actual_quantity, remaining_quantity, variance_quantity,
            variance_reason, notes, sort_order, updated_by_user_id, updated_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const item of nextPreparedItems) {
          await insertItemStmt.run(
            planId,
            item.productId,
            item.productName,
            item.unit,
            item.targetQuantity,
            item.actualQuantity,
            item.remainingQuantity,
            item.varianceQuantity,
            item.varianceReason,
            item.notes,
            item.sortOrder,
            user.id,
            user.fullName
          );
        }

        await db.prepare(
          `INSERT INTO production_plan_revisions (
            plan_id, action_type, edited_by_user_id, edited_by_name, edited_by_role,
            edit_reason, summary, old_payload_json, new_payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          planId,
          actionType,
          user.id,
          user.fullName,
          user.role,
          cleanReason,
          revisionSummary,
          JSON.stringify(oldSnapshot),
          JSON.stringify(newSnapshot)
        );
      })();

      await writeAuditLogPgDb(db, {
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: actionType === 'UPDATE_PLAN' ? 'UPDATE_PRODUCTION_PLAN' : 'RECORD_PRODUCTION_EXECUTION',
        entityType: 'production_plan',
        entityId: existingPlan.planNumber,
        details: `${existingPlan.planNumber} (${existingPlan.departmentName}): ${revisionSummary}`,
      });

      const updatedPlan = await loadPlanDetail(planId);
      res.json({ plan: updatedPlan });
    })
  );

  return productionPlanningRouter;
}
