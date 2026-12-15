import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  FileCheck2,
  Plus,
  Printer,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Department,
  FoodSafetyDashboardSummary,
  FoodSafetyViolation,
  HygieneCategory,
  HygieneChecklistTemplate,
  HygieneInspection,
  HygieneItemResult,
  Product,
  ProductionPlan,
  ProductQualityCheck,
  QualityCriterionResult,
  ReinspectionResult,
  TemperatureCheckpoint,
  TemperatureLog,
  ViolationSeverity,
  ViolationStatus,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import {
  ACTION_STATUS_AR,
  exportFoodSafetyDashboardToExcel,
  exportFoodSafetyViolationsToExcel,
  exportHygieneInspectionsToExcel,
  exportProductQualityChecksToExcel,
  exportTemperatureLogsToExcel,
  HYGIENE_CATEGORY_AR,
  HYGIENE_OVERALL_AR,
  QUALITY_ITEM_AR,
  QUALITY_OVERALL_AR,
  REINSPECTION_RESULT_AR,
  TEMP_CATEGORY_AR,
  VIOLATION_SEVERITY_AR,
  VIOLATION_STATUS_AR,
} from '../lib/exportUtils';
import { BrandLogo } from './BrandLogo';

type SubTab = 'dashboard' | 'temperatures' | 'hygiene' | 'quality' | 'violations';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function nowTimeIso(): string {
  return new Date().toTimeString().slice(0, 5);
}

const HYGIENE_CATEGORY_ORDER: HygieneCategory[] = [
  'surfaces_equipment',
  'floors_utensils',
  'staff_ppe',
  'equipment_prep_area',
];

export const FoodSafetyQualityView: React.FC<{
  user: AuthUser;
  onOpenFoodSafetySettings?: () => void;
  onOpenCorrectiveActions?: () => void;
}> = ({ user, onOpenFoodSafetySettings, onOpenCorrectiveActions }) => {
  const isAdmin = user.role === 'admin';
  const isManagerOrAdmin = user.role === 'admin' || user.role === 'production_manager';
  const isSupervisor = user.role === 'supervisor';

  const [subTab, setSubTab] = useState<SubTab>('dashboard');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [checkpoints, setCheckpoints] = useState<TemperatureCheckpoint[]>([]);
  const [templates, setTemplates] = useState<HygieneChecklistTemplate[]>([]);

  // Dashboard State
  const [dashDate, setDashDate] = useState(todayIso());
  const [dashRange, setDashRange] = useState<'daily' | 'weekly'>('daily');
  const [dashDeptFilter, setDashDeptFilter] = useState<string>('');
  const [dashboard, setDashboard] = useState<FoodSafetyDashboardSummary | null>(null);

  // Temperature Logs State
  const [tempLogs, setTempLogs] = useState<TemperatureLog[]>([]);
  const [tempDeptFilter, setTempDeptFilter] = useState<string>('');
  const [tempOutOnly, setTempOutOnly] = useState(false);
  const [logCheckpointId, setLogCheckpointId] = useState<string>('');
  const [logValue, setLogValue] = useState<string>('');
  const [logDate, setLogDate] = useState(todayIso());
  const [logTime, setLogTime] = useState(nowTimeIso());
  const [logResponsible, setLogResponsible] = useState(user.fullName);
  const [logNotes, setLogNotes] = useState('');
  const [logCreateViolation, setLogCreateViolation] = useState(false);

  // Hygiene Inspections State
  const [hygieneInspections, setHygieneInspections] = useState<HygieneInspection[]>([]);
  const [hygieneDeptFilter, setHygieneDeptFilter] = useState<string>('');
  const [hygDeptId, setHygDeptId] = useState<string>('');
  const [hygDate, setHygDate] = useState(todayIso());
  const [hygTime, setHygTime] = useState(nowTimeIso());
  const [hygNotes, setHygNotes] = useState('');
  const [hygCreateViolation, setHygCreateViolation] = useState(false);
  const [hygItemResults, setHygItemResults] = useState<
    Record<string, { result: HygieneItemResult; note: string; category: HygieneCategory; title: string; templateItemId: number | null }>
  >({});
  const [viewingInspection, setViewingInspection] = useState<HygieneInspection | null>(null);

  // Product Quality Checks State
  const [qualityChecks, setQualityChecks] = useState<ProductQualityCheck[]>([]);
  const [qualDeptFilter, setQualDeptFilter] = useState<string>('');
  const [qualDeptId, setQualDeptId] = useState<string>('');
  const [deptProducts, setDeptProducts] = useState<Product[]>([]);
  const [deptPlans, setDeptPlans] = useState<ProductionPlan[]>([]);
  const [qualProductId, setQualProductId] = useState<string>('');
  const [qualPlanId, setQualPlanId] = useState<string>('');
  const [qualDate, setQualDate] = useState(todayIso());
  const [qualTime, setQualTime] = useState(nowTimeIso());
  const [qualRecipe, setQualRecipe] = useState<QualityCriterionResult>('pass');
  const [qualTaste, setQualTaste] = useState<QualityCriterionResult>('pass');
  const [qualDoneness, setQualDoneness] = useState<QualityCriterionResult>('pass');
  const [qualSpec, setQualSpec] = useState<QualityCriterionResult>('pass');
  const [qualAction, setQualAction] = useState('');
  const [qualNotes, setQualNotes] = useState('');
  const [qualCreateViolation, setQualCreateViolation] = useState(false);

  // Violations & Reinspection State
  const [violations, setViolations] = useState<FoodSafetyViolation[]>([]);
  const [violDeptFilter, setViolDeptFilter] = useState<string>('');
  const [violStatusFilter, setViolStatusFilter] = useState<string>('');
  const [newViolDeptId, setNewViolDeptId] = useState<string>('');
  const [newViolDate, setNewViolDate] = useState(todayIso());
  const [newViolTitle, setNewViolTitle] = useState('');
  const [newViolDesc, setNewViolDesc] = useState('');
  const [newViolSeverity, setNewViolSeverity] = useState<ViolationSeverity>('medium');
  const [newViolReportId, setNewViolReportId] = useState<string>('');
  const [newViolCaMode, setNewViolCaMode] = useState<'none' | 'link_existing' | 'create_new'>('none');
  const [newViolCaId, setNewViolCaId] = useState<string>('');
  const [newViolCaRequired, setNewViolCaRequired] = useState('');
  const [newViolCaResponsible, setNewViolCaResponsible] = useState('');
  const [newViolCaTargetDate, setNewViolCaTargetDate] = useState(todayIso());
  const [availableActions, setAvailableActions] = useState<
    Array<{ id: number; actionCode: string; departmentId: number; problemDescription: string; status: string }>
  >([]);
  const [availableReports, setAvailableReports] = useState<
    Array<{ id: number; reportNumber: string; departmentId: number; evaluationDate: string; hasCriticalFoodSafetyViolation: boolean }>
  >([]);

  // Edit / Follow-up / Reinspection Modals
  const [editingViolation, setEditingViolation] = useState<FoodSafetyViolation | null>(null);
  const [editFollowupNotes, setEditFollowupNotes] = useState('');
  const [editSeverity, setEditSeverity] = useState<ViolationSeverity>('medium');
  const [editStatus, setEditStatus] = useState<ViolationStatus>('open');
  const [editCaMode, setEditCaMode] = useState<'keep' | 'link_existing' | 'create_new'>('keep');
  const [editCaId, setEditCaId] = useState<string>('');
  const [editCaRequired, setEditCaRequired] = useState('');
  const [editCaResponsible, setEditCaResponsible] = useState('');
  const [editCaTargetDate, setEditCaTargetDate] = useState(todayIso());

  const [reinspectingViolation, setReinspectingViolation] = useState<FoodSafetyViolation | null>(null);
  const [reinspDate, setReinspDate] = useState(todayIso());
  const [reinspResult, setReinspResult] = useState<ReinspectionResult>('passed');
  const [reinspNotes, setReinspNotes] = useState('');
  const [reinspApproveClose, setReinspApproveClose] = useState(true);

  const notify = (msg: string) => {
    setError(null);
    setMessage(msg);
    window.setTimeout(() => setMessage(null), 4500);
  };

  const loadBaseAndDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        date: dashDate,
        range: dashRange,
      });
      if (dashDeptFilter) qs.set('departmentId', dashDeptFilter);

      const [deptRes, cpRes, tplRes, dashRes] = await Promise.all([
        apiRequest<{ departments?: Department[] }>('/api/departments'),
        apiRequest<{ checkpoints?: TemperatureCheckpoint[] }>('/api/food-safety/checkpoints'),
        apiRequest<{ templates?: HygieneChecklistTemplate[] }>('/api/food-safety/hygiene-templates'),
        apiRequest<{ summary?: FoodSafetyDashboardSummary }>(`/api/food-safety/dashboard?${qs.toString()}`),
      ]);

      const activeDepts = (deptRes?.departments || []).filter((d) => d.isActive);
      setDepartments(activeDepts);
      setCheckpoints(cpRes?.checkpoints || []);
      setTemplates(tplRes?.templates || []);
      setDashboard(dashRes?.summary || null);

      if (activeDepts.length > 0) {
        if (!hygDeptId) setHygDeptId(String(activeDepts[0].id));
        if (!qualDeptId) setQualDeptId(String(activeDepts[0].id));
        if (!newViolDeptId) setNewViolDeptId(String(activeDepts[0].id));
      }
      if ((cpRes?.checkpoints || []).length > 0 && !logCheckpointId) {
        setLogCheckpointId(String(cpRes.checkpoints![0].id));
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات سلامة الغذاء والجودة');
    } finally {
      setLoading(false);
    }
  };

  const loadTempLogs = async () => {
    try {
      const qs = new URLSearchParams();
      if (tempDeptFilter) qs.set('departmentId', tempDeptFilter);
      if (tempOutOnly) qs.set('outOfRangeOnly', 'true');
      const res = await apiRequest<{ logs?: TemperatureLog[] }>(
        `/api/food-safety/temperature-logs?${qs.toString()}`
      );
      setTempLogs(res?.logs || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل سجل درجات الحرارة');
    }
  };

  const loadHygieneInspections = async () => {
    try {
      const qs = new URLSearchParams();
      if (hygieneDeptFilter) qs.set('departmentId', hygieneDeptFilter);
      const res = await apiRequest<{ inspections?: HygieneInspection[] }>(
        `/api/food-safety/hygiene-inspections?${qs.toString()}`
      );
      setHygieneInspections(res?.inspections || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل فحوصات النظافة');
    }
  };

  const loadProductQualityChecks = async () => {
    try {
      const qs = new URLSearchParams();
      if (qualDeptFilter) qs.set('departmentId', qualDeptFilter);
      const res = await apiRequest<{ checks?: ProductQualityCheck[] }>(
        `/api/food-safety/product-quality-checks?${qs.toString()}`
      );
      setQualityChecks(res?.checks || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل فحوصات جودة المنتجات');
    }
  };

  const loadViolations = async () => {
    try {
      const qs = new URLSearchParams();
      if (violDeptFilter) qs.set('departmentId', violDeptFilter);
      if (violStatusFilter) qs.set('status', violStatusFilter);
      const [violRes, repRes, actRes] = await Promise.all([
        apiRequest<{ violations?: FoodSafetyViolation[] }>(
          `/api/food-safety/violations?${qs.toString()}`
        ),
        apiRequest<{ reports?: any[] }>('/api/food-safety/violations/available-reports'),
        isManagerOrAdmin
          ? apiRequest<{ actions?: any[] }>('/api/food-safety/violations/available-actions')
          : Promise.resolve({ actions: [] }),
      ]);
      setViolations(violRes?.violations || []);
      setAvailableReports(repRes?.reports || []);
      setAvailableActions(actRes?.actions || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل سجل المخالفات');
    }
  };

  useEffect(() => {
    loadBaseAndDashboard();
  }, [dashDate, dashRange, dashDeptFilter]);

  useEffect(() => {
    if (subTab === 'temperatures') loadTempLogs();
    if (subTab === 'hygiene') loadHygieneInspections();
    if (subTab === 'quality') loadProductQualityChecks();
    if (subTab === 'violations') loadViolations();
  }, [subTab, tempDeptFilter, tempOutOnly, hygieneDeptFilter, qualDeptFilter, violDeptFilter, violStatusFilter]);

  // Rebuild Hygiene Checklist form state whenever selected department or templates change
  useEffect(() => {
    if (!hygDeptId) return;
    const deptNum = Number(hygDeptId);
    const nextState: Record<
      string,
      { result: HygieneItemResult; note: string; category: HygieneCategory; title: string; templateItemId: number | null }
    > = {};

    for (const cat of HYGIENE_CATEGORY_ORDER) {
      const catTemplates = templates.filter(
        (t) =>
          t.isActive &&
          t.category === cat &&
          (t.departmentId === null || t.departmentId === deptNum)
      );
      if (catTemplates.length > 0) {
        for (const tpl of catTemplates) {
          nextState[`tpl_${tpl.id}`] = {
            result: 'pass',
            note: '',
            category: cat,
            title: tpl.title,
            templateItemId: tpl.id,
          };
        }
      } else {
        // Category-level fallback item when admin hasn't defined sub-items yet
        nextState[`cat_${cat}`] = {
          result: 'pass',
          note: '',
          category: cat,
          title: `الفحص العام: ${HYGIENE_CATEGORY_AR[cat]}`,
          templateItemId: null,
        };
      }
    }
    setHygItemResults(nextState);
  }, [hygDeptId, templates]);

  // Load products & production plans for Product Quality Control when department changes
  useEffect(() => {
    if (!qualDeptId) {
      setDeptProducts([]);
      setDeptPlans([]);
      setQualProductId('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [prodRes, planRes] = await Promise.all([
          apiRequest<{ products?: Product[] }>(`/api/products?departmentId=${qualDeptId}`),
          apiRequest<{ plans?: ProductionPlan[] }>(`/api/production-plans?departmentId=${qualDeptId}`),
        ]);
        if (cancelled) return;
        const prods = prodRes?.products || [];
        setDeptProducts(prods);
        setDeptPlans(planRes?.plans || []);
        setQualProductId(prods.length > 0 ? String(prods[0].id) : '');
        setQualPlanId('');
      } catch {
        if (!cancelled) {
          setDeptProducts([]);
          setDeptPlans([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qualDeptId]);

  const selectedCheckpoint = useMemo(
    () => checkpoints.find((c) => String(c.id) === logCheckpointId) || null,
    [checkpoints, logCheckpointId]
  );

  const liveTempPreview = useMemo(() => {
    if (!selectedCheckpoint || logValue.trim() === '') return null;
    const val = Number(logValue);
    if (!Number.isFinite(val)) return null;
    if (!selectedCheckpoint.boundsConfigured) {
      return { status: 'unconfigured' as const, label: 'الحدود غير مضبوطة بعد — ستُسجل للمتابعة' };
    }
    const below =
      selectedCheckpoint.minLimit !== null && val < selectedCheckpoint.minLimit;
    const above =
      selectedCheckpoint.maxLimit !== null && val > selectedCheckpoint.maxLimit;
    if (below || above) {
      return { status: 'out_of_range' as const, label: 'تنبيه: القراءة خارج النطاق المعتمد!' };
    }
    return { status: 'within_range' as const, label: 'ضمن الحدود المعتمدة' };
  }, [selectedCheckpoint, logValue]);

  const handleRecordTemperature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logCheckpointId || logValue.trim() === '') return;
    try {
      const res = await apiRequest<{ log: TemperatureLog; violationId: number | null }>(
        '/api/food-safety/temperature-logs',
        {
          method: 'POST',
          body: JSON.stringify({
            checkpointId: Number(logCheckpointId),
            recordedValue: Number(logValue),
            inspectionDate: logDate,
            inspectionTime: logTime,
            responsiblePerson: logResponsible.trim() || user.fullName,
            notes: logNotes.trim(),
            createViolation: logCreateViolation,
          }),
        }
      );
      setLogValue('');
      setLogNotes('');
      setLogCreateViolation(false);
      await Promise.all([loadTempLogs(), loadBaseAndDashboard()]);
      notify(
        res.log.rangeStatus === 'out_of_range'
          ? 'تم تسجيل القراءة مع رصد تنبيه خارج النطاق'
          : 'تم تسجيل قراءة درجة الحرارة بنجاح'
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر تسجيل قراءة درجة الحرارة');
    }
  };

  const handleSubmitHygieneInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = Object.values(hygItemResults).map((it) => ({
      templateItemId: it.templateItemId,
      category: it.category,
      itemTitle: it.title,
      result: it.result,
      note: it.note,
    }));
    if (!hygDeptId || items.length === 0) return;

    try {
      const res = await apiRequest<{ inspectionCode: string }>(
        '/api/food-safety/hygiene-inspections',
        {
          method: 'POST',
          body: JSON.stringify({
            departmentId: Number(hygDeptId),
            inspectionDate: hygDate,
            inspectionTime: hygTime,
            notes: hygNotes.trim(),
            items,
            createViolation: hygCreateViolation,
          }),
        }
      );
      setHygNotes('');
      setHygCreateViolation(false);
      await Promise.all([loadHygieneInspections(), loadBaseAndDashboard()]);
      notify(`تم حفظ فحص النظافة (${res.inspectionCode}) بنجاح`);
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ فحص النظافة');
    }
  };

  const handleSubmitProductQuality = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qualDeptId || !qualProductId) return;
    try {
      const res = await apiRequest<{ checkCode: string }>(
        '/api/food-safety/product-quality-checks',
        {
          method: 'POST',
          body: JSON.stringify({
            departmentId: Number(qualDeptId),
            productId: Number(qualProductId),
            productionPlanId: qualPlanId ? Number(qualPlanId) : null,
            checkDate: qualDate,
            checkTime: qualTime,
            recipeAdherence: qualRecipe,
            tasteConsistency: qualTaste,
            donenessPresentation: qualDoneness,
            specCompliance: qualSpec,
            requiredAction: qualAction.trim(),
            notes: qualNotes.trim(),
            createViolation: qualCreateViolation,
          }),
        }
      );
      setQualAction('');
      setQualNotes('');
      setQualCreateViolation(false);
      await Promise.all([loadProductQualityChecks(), loadBaseAndDashboard()]);
      notify(`تم تسجيل فحص جودة المنتج (${res.checkCode}) بنجاح`);
    } catch (err: any) {
      setError(err?.message || 'تعذر تسجيل فحص جودة المنتج');
    }
  };

  const handleCreateViolation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newViolDeptId || !newViolTitle.trim()) return;
    try {
      const payload: Record<string, any> = {
        departmentId: Number(newViolDeptId),
        sourceType: newViolReportId ? 'report' : 'manual',
        reportId: newViolReportId ? Number(newViolReportId) : null,
        violationDate: newViolDate,
        title: newViolTitle.trim(),
        description: newViolDesc.trim(),
      };

      if (isManagerOrAdmin) {
        payload.severity = newViolSeverity;
        if (newViolCaMode === 'link_existing' && newViolCaId) {
          payload.correctiveActionId = Number(newViolCaId);
        } else if (newViolCaMode === 'create_new') {
          payload.createCorrectiveAction = {
            requiredAction: newViolCaRequired.trim(),
            responsiblePerson: newViolCaResponsible.trim(),
            targetDate: newViolCaTargetDate,
          };
        }
      }

      const res = await apiRequest<{ violation: FoodSafetyViolation }>(
        '/api/food-safety/violations',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );

      setNewViolTitle('');
      setNewViolDesc('');
      setNewViolReportId('');
      setNewViolCaMode('none');
      setNewViolCaId('');
      setNewViolCaRequired('');
      setNewViolCaResponsible('');
      await Promise.all([loadViolations(), loadBaseAndDashboard()]);
      notify(
        isSupervisor
          ? `تم إرسال المخالفة المبدئية (${res.violation.violationCode}) لمراجعة مسؤول الإنتاج`
          : `تم تسجيل المخالفة (${res.violation.violationCode}) بنجاح`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر تسجيل المخالفة');
    }
  };

  const openEditViolationModal = (v: FoodSafetyViolation) => {
    setEditingViolation(v);
    setEditFollowupNotes(v.followupNotes || '');
    setEditSeverity(v.severity);
    setEditStatus(v.status === 'closed' ? 'pending_reinspection' : v.status);
    setEditCaMode('keep');
    setEditCaId(v.correctiveActionId ? String(v.correctiveActionId) : '');
    setEditCaRequired('');
    setEditCaResponsible('');
    setEditCaTargetDate(todayIso());
  };

  const handleSaveViolationEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingViolation) return;
    try {
      const payload: Record<string, any> = {
        followupNotes: editFollowupNotes.trim(),
      };
      if (isManagerOrAdmin) {
        payload.severity = editSeverity;
        payload.status = editStatus;
        if (editCaMode === 'link_existing' && editCaId) {
          payload.correctiveActionId = Number(editCaId);
        } else if (editCaMode === 'create_new') {
          payload.createCorrectiveAction = {
            requiredAction: editCaRequired.trim(),
            responsiblePerson: editCaResponsible.trim(),
            targetDate: editCaTargetDate,
          };
        }
      }

      await apiRequest(`/api/food-safety/violations/${editingViolation.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setEditingViolation(null);
      await Promise.all([loadViolations(), loadBaseAndDashboard()]);
      notify('تم حفظ التحديثات على المخالفة');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث المخالفة');
    }
  };

  const handleSubmitReinspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reinspectingViolation) return;
    try {
      await apiRequest(`/api/food-safety/violations/${reinspectingViolation.id}/reinspection`, {
        method: 'POST',
        body: JSON.stringify({
          reinspectionDate: reinspDate,
          reinspectionResult: reinspResult,
          reinspectionNotes: reinspNotes.trim(),
          approveClosure: reinspResult === 'passed' ? reinspApproveClose : false,
        }),
      });
      setReinspectingViolation(null);
      setReinspNotes('');
      await Promise.all([loadViolations(), loadBaseAndDashboard()]);
      notify('تم توثيق نتيجة إعادة الفحص بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر توثيق إعادة الفحص');
    }
  };

  const renderRangeBadge = (log: TemperatureLog) => {
    if (log.rangeStatus === 'unconfigured') {
      return (
        <span className="inline-block rounded-md bg-amber-50 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
          غير مضبوط بعد
        </span>
      );
    }
    if (log.rangeStatus === 'out_of_range') {
      return (
        <span className="inline-block rounded-md bg-[#FDEEEF] border border-[#9E1B2B]/30 px-2 py-0.5 text-[11px] font-bold text-[#9E1B2B]">
          خارج النطاق
        </span>
      );
    }
    return (
      <span className="inline-block rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
        ضمن النطاق
      </span>
    );
  };

  const renderSeverityBadge = (severity: ViolationSeverity) => {
    const styles: Record<ViolationSeverity, string> = {
      low: 'bg-slate-100 text-slate-700 border-slate-300',
      medium: 'bg-amber-50 text-amber-800 border-amber-300',
      high: 'bg-orange-50 text-orange-800 border-orange-300',
      critical: 'bg-[#FDEEEF] text-[#9E1B2B] border-[#9E1B2B]/40',
    };
    return (
      <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-bold ${styles[severity]}`}>
        {VIOLATION_SEVERITY_AR[severity] || severity}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            وحدة سلامة الغذاء والجودة
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            مراقبة درجات الحرارة، فحص النظافة، جودة المنتجات، المخالفات وإعادة الفحص
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && onOpenFoodSafetySettings && (
            <button
              type="button"
              onClick={onOpenFoodSafetySettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
            >
              <Settings className="w-4 h-4 text-[#C88A1E]" />
              <span>إعدادات الحدود والقوائم</span>
            </button>
          )}
          {onOpenCorrectiveActions && (
            <button
              type="button"
              onClick={onOpenCorrectiveActions}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
            >
              <ExternalLink className="w-4 h-4 text-[#9E1B2B]" />
              <span>الإجراءات التصحيحية</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="no-print flex flex-wrap gap-1.5 p-1.5 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8] w-fit">
        {(
          [
            { id: 'dashboard', label: 'لوحة المتابعة', icon: <ShieldCheck className="w-4 h-4" /> },
            { id: 'temperatures', label: 'مراقبة درجات الحرارة', icon: <Thermometer className="w-4 h-4" /> },
            { id: 'hygiene', label: 'قوائم فحص النظافة', icon: <ClipboardList className="w-4 h-4" /> },
            { id: 'quality', label: 'رقابة جودة المنتجات', icon: <UtensilsCrossed className="w-4 h-4" /> },
            { id: 'violations', label: 'المخالفات وإعادة الفحص', icon: <ShieldAlert className="w-4 h-4" /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
              subTab === t.id
                ? 'bg-white text-[#9E1B2B] shadow-sm border border-[#E6DCC8]'
                : 'text-[#6B4B3A] hover:text-[#3B1E10]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {message && (
        <div className="no-print rounded-xl border border-[#C88A1E]/50 bg-[#FDF6E7] px-4 py-3 text-xs font-semibold text-[#4A200D]">
          {message}
        </div>
      )}
      {error && (
        <div className="no-print rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B]">
          {error}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 1: Monitoring Dashboard + Printable & Exportable Summary        */}
      {/* =================================================================== */}
      {subTab === 'dashboard' && (
        <div className="space-y-5">
          {/* Print Header (Visible only when printing) */}
          <div className="hidden print:block border-b-2 border-[#9E1B2B] pb-4 mb-4">
            <div className="flex items-center justify-between">
              <BrandLogo size="md" variant="light" />
              <div className="text-left text-xs space-y-1">
                <div className="font-bold text-sm text-[#3B1E10]">
                  تقرير متابعة سلامة الغذاء والجودة
                </div>
                <div className="font-mono-num text-[#6B4B3A]">
                  الفترة: {dashboard?.fromDate || dashDate} إلى {dashboard?.toDate || dashDate}
                </div>
              </div>
            </div>
          </div>

          {/* Filter & Action Bar */}
          <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 flex flex-wrap items-end justify-between gap-3 shadow-xs">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">النطاق</label>
                <div className="flex rounded-lg border border-[#D8CBB3] overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => setDashRange('daily')}
                    className={`px-3 py-1.5 font-semibold ${
                      dashRange === 'daily' ? 'bg-[#9E1B2B] text-white' : 'bg-white text-[#4A200D]'
                    }`}
                  >
                    يومي
                  </button>
                  <button
                    type="button"
                    onClick={() => setDashRange('weekly')}
                    className={`px-3 py-1.5 font-semibold ${
                      dashRange === 'weekly' ? 'bg-[#9E1B2B] text-white' : 'bg-white text-[#4A200D]'
                    }`}
                  >
                    أسبوعي (7 أيام)
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">التاريخ المرجعي</label>
                <input
                  type="date"
                  value={dashDate}
                  onChange={(e) => setDashDate(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">القسم</label>
                <select
                  value={dashDeptFilter}
                  onChange={(e) => setDashDeptFilter(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">جميع الأقسام المصرح بها</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!dashboard}
                onClick={() =>
                  dashboard &&
                  exportFoodSafetyDashboardToExcel(
                    dashboard.departmentRows,
                    `تقرير_سلامة_الغذاء_${dashboard.fromDate}_${dashboard.toDate}.xlsx`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#F2ECE0] disabled:opacity-50"
              >
                <Download className="w-4 h-4 text-[#C88A1E]" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </div>

          {loading && !dashboard ? (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-8 text-center text-xs text-[#6B4B3A]">
              جاري تحميل لوحة متابعة سلامة الغذاء...
            </div>
          ) : dashboard ? (
            <>
              {/* KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-5 print:grid-cols-3 gap-3 print:gap-2">
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs print-break-inside-avoid print:shadow-none print:rounded-lg print:p-3">
                  <div className="text-[11px] text-[#6B4B3A]">نسبة الالتزام العام</div>
                  <div className="font-mono-num text-2xl print:text-xl font-extrabold text-[#3B1E10] mt-1">
                    {dashboard.kpis.compliancePercentage !== null
                      ? `${dashboard.kpis.compliancePercentage}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-[#6B4B3A] mt-1">
                    {dashboard.fromDate} → {dashboard.toDate}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs print-break-inside-avoid print:shadow-none print:rounded-lg print:p-3">
                  <div className="text-[11px] text-[#6B4B3A]">فحوصات الحرارة اليوم</div>
                  <div className="font-mono-num text-2xl print:text-xl font-extrabold text-emerald-700 mt-1">
                    {dashboard.kpis.completedTodayTempChecks} / {dashboard.kpis.expectedDailyTempChecks}
                  </div>
                  <div className="text-[11px] text-[#9E1B2B] font-semibold mt-1">
                    متأخر: {dashboard.kpis.overdueTempChecksCount}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs print-break-inside-avoid print:shadow-none print:rounded-lg print:p-3">
                  <div className="text-[11px] text-[#6B4B3A]">تنبيهات خارج النطاق</div>
                  <div className="font-mono-num text-2xl print:text-xl font-extrabold text-[#9E1B2B] mt-1">
                    {dashboard.kpis.outOfRangeTempLogsCount}
                  </div>
                  <div className="text-[11px] text-[#6B4B3A] mt-1">
                    من أصل {dashboard.kpis.totalTempLogsInRange} قراءة
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs print-break-inside-avoid print:shadow-none print:rounded-lg print:p-3">
                  <div className="text-[11px] text-[#6B4B3A]">النظافة وجودة المنتجات</div>
                  <div className="font-mono-num text-2xl print:text-xl font-extrabold text-[#3B1E10] mt-1">
                    {dashboard.kpis.totalHygieneInspectionsInRange +
                      dashboard.kpis.totalProductQualityChecksInRange}
                  </div>
                  <div className="text-[11px] text-[#6B4B3A] mt-1">
                    غير مطابق: {dashboard.kpis.nonCompliantHygieneCount + dashboard.kpis.failedProductQualityCount}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs print-break-inside-avoid print:shadow-none print:rounded-lg print:p-3">
                  <div className="text-[11px] text-[#6B4B3A]">المخالفات (مفتوحة / مغلقة)</div>
                  <div className="font-mono-num text-2xl print:text-xl font-extrabold text-[#9E1B2B] mt-1">
                    {dashboard.kpis.openViolationsCount + dashboard.kpis.pendingReinspectionCount}
                    <span className="text-sm print:text-xs font-semibold text-emerald-700 mr-2">
                      / {dashboard.kpis.closedViolationsInRangeCount} مغلقة
                    </span>
                  </div>
                  <div className="text-[11px] text-amber-800 font-semibold mt-1">
                    بانتظار إعادة فحص: {dashboard.kpis.pendingReinspectionCount}
                  </div>
                </div>
              </div>

              {/* Per-Department Compliance Table */}
              <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs print:overflow-visible print:shadow-none print:rounded-none">
                <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex items-center justify-between print:px-2 print:py-2">
                  <h2 className="text-sm print:text-xs font-bold text-[#3B1E10]">
                    تقرير الالتزام حسب القسم ({dashboard.departmentRows.length})
                  </h2>
                </div>
                <div className="overflow-x-auto print:overflow-visible">
                  <table className="print-table w-full text-right text-xs print:text-[10px]">
                    <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                      <tr>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">القسم</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الحرارة (اليوم)</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">خارج النطاق</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">فحوصات النظافة</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">جودة المنتجات</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">مخالفات مفتوحة</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">نسبة الالتزام</th>
                        <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">المتابعة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2ECE0]">
                      {dashboard.departmentRows.map((row) => (
                        <tr key={row.departmentId} className="hover:bg-[#FAF7F0]/60 print-break-inside-avoid">
                          <td className="py-3 px-4 font-bold text-[#3B1E10] print:py-1.5 print:px-1.5">{row.departmentName}</td>
                          <td className="py-3 px-4 font-mono-num print:py-1.5 print:px-1.5">
                            {row.completedTodayTempChecks} / {row.expectedDailyTempChecks}
                            {row.overdueTempChecks > 0 && (
                              <span className="text-[#9E1B2B] font-bold mr-1">
                                (متأخر {row.overdueTempChecks})
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono-num font-bold text-[#9E1B2B] print:py-1.5 print:px-1.5">
                            {row.outOfRangeTempCount}
                          </td>
                          <td className="py-3 px-4 font-mono-num print:py-1.5 print:px-1.5">
                            {row.hygieneCompliantCount} / {row.hygieneInspectionsCount}
                          </td>
                          <td className="py-3 px-4 font-mono-num print:py-1.5 print:px-1.5">
                            {row.productQualityPassCount} / {row.productQualityChecksCount}
                          </td>
                          <td className="py-3 px-4 font-mono-num print:py-1.5 print:px-1.5">
                            {row.openViolationsCount + row.pendingReinspectionCount}
                          </td>
                          <td className="py-3 px-4 font-mono-num font-bold print:py-1.5 print:px-1.5">
                            {row.compliancePercentage !== null ? `${row.compliancePercentage}%` : '—'}
                          </td>
                          <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                            {row.needsFollowup ? (
                              <span className="inline-block rounded-md bg-[#FDEEEF] px-2 py-0.5 text-[11px] print:text-[9px] font-bold text-[#9E1B2B] print:px-1.5">
                                يحتاج متابعة
                              </span>
                            ) : (
                              <span className="inline-block rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] print:text-[9px] font-semibold text-emerald-700 print:px-1.5">
                                مستقر
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: Temperature Monitoring                                       */}
      {/* =================================================================== */}
      {subTab === 'temperatures' && (
        <div className="space-y-5">
          <form
            onSubmit={handleRecordTemperature}
            className="no-print bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#3B1E10]">تسجيل قراءة درجة حرارة جديدة</h2>
                <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                  تُحفظ الحدود المعتمدة وقت القياس مع كل قراءة ولا تتأثر السجلات السابقة بأي تعديل مستقبلي.
                </p>
              </div>
              {selectedCheckpoint && (
                <div className="text-xs">
                  {selectedCheckpoint.boundsConfigured ? (
                    <span className="inline-block rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] px-3 py-1 font-mono-num font-semibold text-[#3B1E10]">
                      الحد المعتمد:{' '}
                      {selectedCheckpoint.minLimit !== null ? `من ${selectedCheckpoint.minLimit}` : '—'}{' '}
                      {selectedCheckpoint.maxLimit !== null ? `إلى ${selectedCheckpoint.maxLimit}` : ''}{' '}
                      {selectedCheckpoint.unit}
                    </span>
                  ) : (
                    <span className="inline-block rounded-lg bg-amber-50 border border-amber-300 px-3 py-1 font-semibold text-amber-800">
                      حدود هذه النقطة: غير مضبوط بعد
                    </span>
                  )}
                </div>
              )}
            </div>

            {checkpoints.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                لا توجد نقاط قياس حرارة معرّفة حالياً.{' '}
                {isAdmin
                  ? 'أضف نقاط القياس من تبويب «سلامة الغذاء والجودة» في الإعدادات.'
                  : 'تواصل مع مدير النظام لإضافة نقاط القياس في الإعدادات.'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                      نقطة القياس / الثلاجة
                    </label>
                    <select
                      required
                      value={logCheckpointId}
                      onChange={(e) => setLogCheckpointId(e.target.value)}
                      className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                    >
                      {checkpoints.map((cp) => (
                        <option key={cp.id} value={cp.id}>
                          {cp.departmentName} — {cp.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                      درجة الحرارة المسجلة ({selectedCheckpoint?.unit || '°C'})
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      value={logValue}
                      onChange={(e) => setLogValue(e.target.value)}
                      placeholder="أدخل القراءة..."
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">التاريخ</label>
                    <input
                      type="date"
                      required
                      value={logDate}
                      onChange={(e) => setLogDate(e.target.value)}
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">الوقت</label>
                    <input
                      type="time"
                      required
                      value={logTime}
                      onChange={(e) => setLogTime(e.target.value)}
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">المسؤول عن القياس</label>
                    <input
                      type="text"
                      required
                      value={logResponsible}
                      onChange={(e) => setLogResponsible(e.target.value)}
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                {liveTempPreview && (
                  <div
                    className={`rounded-xl px-4 py-2.5 text-xs font-bold flex items-center gap-2 border ${
                      liveTempPreview.status === 'out_of_range'
                        ? 'bg-[#FDEEEF] border-[#9E1B2B]/40 text-[#9E1B2B]'
                        : liveTempPreview.status === 'unconfigured'
                        ? 'bg-amber-50 border-amber-300 text-amber-800'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{liveTempPreview.label}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <input
                    type="text"
                    value={logNotes}
                    onChange={(e) => setLogNotes(e.target.value)}
                    placeholder="ملاحظات إضافية (اختياري)..."
                    className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
                  />
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#4A200D]">
                    <input
                      type="checkbox"
                      checked={logCreateViolation}
                      onChange={(e) => setLogCreateViolation(e.target.checked)}
                    />
                    <span>
                      {isSupervisor
                        ? 'رفع مخالفة مبدئية مرتبطة بهذه القراءة'
                        : 'فتح مخالفة سلامة غذاء مرتبطة بهذه القراءة'}
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                >
                  <Plus className="w-4 h-4 text-[#E5A93B]" />
                  <span>حفظ قراءة الحرارة</span>
                </button>
              </>
            )}
          </form>

          {/* Temperature Logs Table */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs print:overflow-visible print:shadow-none print:rounded-none">
            <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex flex-wrap items-center justify-between gap-3 print:px-2 print:py-2">
              <h3 className="text-sm print:text-xs font-bold text-[#3B1E10]">
                سجل قراءات درجات الحرارة ({tempLogs.length})
              </h3>
              <div className="no-print flex flex-wrap items-center gap-2">
                <select
                  value={tempDeptFilter}
                  onChange={(e) => setTempDeptFilter(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">جميع الأقسام</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[#4A200D]">
                  <input
                    type="checkbox"
                    checked={tempOutOnly}
                    onChange={(e) => setTempOutOnly(e.target.checked)}
                  />
                  <span>خارج النطاق فقط</span>
                </label>
                <button
                  type="button"
                  onClick={() => exportTemperatureLogsToExcel(tempLogs)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D]"
                >
                  <Download className="w-3.5 h-3.5 text-[#C88A1E]" />
                  <span>Excel</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="print-table w-full text-right text-xs print:text-[10px]">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">التاريخ والوقت</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">القسم</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">نقطة القياس</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الدرجة المسجلة</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الحدود وقت القياس</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الحالة</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">المسؤول</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الملاحظات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {tempLogs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد قراءات حرارة مسجلة بعد.
                      </td>
                    </tr>
                  ) : (
                    tempLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-[#FAF7F0]/60 print-break-inside-avoid">
                        <td className="py-3 px-4 font-mono-num whitespace-nowrap print:py-1.5 print:px-1.5">
                          {l.inspectionDate} · {l.inspectionTime}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#3B1E10] print:py-1.5 print:px-1.5">{l.departmentName}</td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          <div className="font-bold text-[#3B1E10]">{l.checkpointName}</div>
                          <div className="text-[11px] print:text-[9px] text-[#6B4B3A]">
                            {TEMP_CATEGORY_AR[l.checkpointCategory] || l.checkpointCategory}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono-num font-bold text-sm print:text-xs print:py-1.5 print:px-1.5">
                          {l.recordedValue} {l.unit}
                        </td>
                        <td className="py-3 px-4 font-mono-num print:py-1.5 print:px-1.5">
                          {l.minLimitSnapshot === null && l.maxLimitSnapshot === null ? (
                            <span className="text-amber-800 font-semibold">غير مضبوط بعد</span>
                          ) : (
                            <span>
                              {l.minLimitSnapshot !== null ? `من ${l.minLimitSnapshot}` : '—'}{' '}
                              {l.maxLimitSnapshot !== null ? `إلى ${l.maxLimitSnapshot}` : ''} {l.unit}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">{renderRangeBadge(l)}</td>
                        <td className="py-3 px-4 text-[#4A200D] print:py-1.5 print:px-1.5">{l.responsiblePerson}</td>
                        <td className="py-3 px-4 text-[#6B4B3A] print:py-1.5 print:px-1.5">{l.notes || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: Hygiene Checklists                                           */}
      {/* =================================================================== */}
      {subTab === 'hygiene' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSubmitHygieneInspection}
            className="no-print bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-5 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">تسجيل جولة فحص نظافة</h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                فحص حالة الأسطح والمعدات، الأرضيات والأدوات، نظافة الموظفين والزي الوقائي، والأجهزة ومناطق التحضير.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">القسم</label>
                <select
                  required
                  value={hygDeptId}
                  onChange={(e) => setHygDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">التاريخ</label>
                <input
                  type="date"
                  required
                  value={hygDate}
                  onChange={(e) => setHygDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">الوقت</label>
                <input
                  type="time"
                  required
                  value={hygTime}
                  onChange={(e) => setHygTime(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="space-y-4">
              {HYGIENE_CATEGORY_ORDER.map((cat) => {
                const catEntries = Object.entries(hygItemResults).filter(
                  ([, val]) => val.category === cat
                );
                return (
                  <div key={cat} className="rounded-xl border border-[#E6DCC8] overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#FAF7F0] border-b border-[#E6DCC8] text-xs font-bold text-[#3B1E10]">
                      {HYGIENE_CATEGORY_AR[cat]}
                    </div>
                    <div className="divide-y divide-[#F2ECE0]">
                      {catEntries.map(([key, item]) => (
                        <div
                          key={key}
                          className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center text-xs"
                        >
                          <div className="lg:col-span-5 font-semibold text-[#3B1E10]">
                            {item.title}
                          </div>
                          <div className="lg:col-span-3 flex gap-1.5">
                            {(['pass', 'attention', 'fail'] as HygieneItemResult[]).map((r) => (
                              <button
                                key={r}
                                type="button"
                                onClick={() =>
                                  setHygItemResults((prev) => ({
                                    ...prev,
                                    [key]: { ...prev[key], result: r },
                                  }))
                                }
                                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition ${
                                  item.result === r
                                    ? r === 'pass'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : r === 'attention'
                                      ? 'bg-amber-500 text-white border-amber-500'
                                      : 'bg-[#9E1B2B] text-white border-[#9E1B2B]'
                                    : 'bg-white text-[#4A200D] border-[#D8CBB3]'
                                }`}
                              >
                                {QUALITY_ITEM_AR[r]}
                              </button>
                            ))}
                          </div>
                          <div className="lg:col-span-4">
                            <input
                              type="text"
                              value={item.note}
                              onChange={(e) =>
                                setHygItemResults((prev) => ({
                                  ...prev,
                                  [key]: { ...prev[key], note: e.target.value },
                                }))
                              }
                              placeholder="ملاحظة البند (اختياري)..."
                              className="w-full rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <input
                type="text"
                value={hygNotes}
                onChange={(e) => setHygNotes(e.target.value)}
                placeholder="ملاحظات عامة على جولة النظافة..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A200D]">
                <input
                  type="checkbox"
                  checked={hygCreateViolation}
                  onChange={(e) => setHygCreateViolation(e.target.checked)}
                />
                <span>
                  {isSupervisor
                    ? 'رفع مخالفة مبدئية عن عدم المطابقة في هذا الفحص'
                    : 'فتح مخالفة سلامة غذاء مرتبطة بهذا الفحص'}
                </span>
              </label>
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <CheckCircle2 className="w-4 h-4 text-[#E5A93B]" />
              <span>اعتماد وحفظ فحص النظافة</span>
            </button>
          </form>

          {/* Hygiene Inspections History */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs print:overflow-visible print:shadow-none print:rounded-none">
            <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex flex-wrap items-center justify-between gap-3 print:px-2 print:py-2">
              <h3 className="text-sm print:text-xs font-bold text-[#3B1E10]">
                سجل فحوصات النظافة ({hygieneInspections.length})
              </h3>
              <div className="no-print flex flex-wrap items-center gap-2">
                <select
                  value={hygieneDeptFilter}
                  onChange={(e) => setHygieneDeptFilter(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">جميع الأقسام</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => exportHygieneInspectionsToExcel(hygieneInspections)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D]"
                >
                  <Download className="w-3.5 h-3.5 text-[#C88A1E]" />
                  <span>Excel</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="print-table w-full text-right text-xs print:text-[10px]">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الرمز</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">التاريخ والوقت</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">القسم</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">المفتش</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">النتيجة</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">تفاصيل البنود</th>
                    <th className="no-print py-3 px-4 font-semibold text-center">عرض</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {hygieneInspections.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد فحوصات نظافة مسجلة بعد.
                      </td>
                    </tr>
                  ) : (
                    hygieneInspections.map((ins) => (
                      <tr key={ins.id} className="hover:bg-[#FAF7F0]/60 print-break-inside-avoid">
                        <td className="py-3 px-4 font-mono-num font-bold print:py-1.5 print:px-1.5">{ins.inspectionCode}</td>
                        <td className="py-3 px-4 font-mono-num whitespace-nowrap print:py-1.5 print:px-1.5">
                          {ins.inspectionDate} · {ins.inspectionTime}
                        </td>
                        <td className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">{ins.departmentName}</td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">{ins.inspectorName}</td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] print:text-[9px] font-bold print:px-1.5 ${
                              ins.overallResult === 'compliant'
                                ? 'bg-emerald-50 text-emerald-700'
                                : ins.overallResult === 'needs_followup'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-[#FDEEEF] text-[#9E1B2B]'
                            }`}
                          >
                            {HYGIENE_OVERALL_AR[ins.overallResult] || ins.overallResult}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#6B4B3A] font-mono-num print:py-1.5 print:px-1.5">
                          بنود: {ins.itemsCount ?? 0} · غير مطابق: {ins.failedCount ?? 0}
                        </td>
                        <td className="no-print py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await apiRequest<{ inspection: HygieneInspection }>(
                                `/api/food-safety/hygiene-inspections/${ins.id}`
                              );
                              setViewingInspection(res.inspection);
                            }}
                            className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                          >
                            التفاصيل
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {viewingInspection && (
            <div className="no-print fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl border border-[#E6DCC8] max-w-2xl w-full max-h-[85vh] overflow-y-auto p-5 space-y-4 shadow-xl text-xs">
                <div className="flex items-center justify-between border-b border-[#E6DCC8] pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#3B1E10]">
                      تفاصيل فحص النظافة ({viewingInspection.inspectionCode})
                    </h3>
                    <div className="text-[11px] text-[#6B4B3A] mt-0.5">
                      {viewingInspection.departmentName} · {viewingInspection.inspectionDate} ·{' '}
                      {viewingInspection.inspectorName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewingInspection(null)}
                    className="p-1.5 rounded-lg hover:bg-[#FAF7F0]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="divide-y divide-[#F2ECE0]">
                  {(viewingInspection.items || []).map((it, idx) => (
                    <div key={idx} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-[#6B4B3A]">
                          {HYGIENE_CATEGORY_AR[it.category]}
                        </div>
                        <div className="font-semibold text-[#3B1E10]">{it.itemTitle}</div>
                        {it.note && <div className="text-[11px] text-[#6B4B3A] mt-0.5">{it.note}</div>}
                      </div>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold shrink-0 ${
                          it.result === 'pass'
                            ? 'bg-emerald-50 text-emerald-700'
                            : it.result === 'attention'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-[#FDEEEF] text-[#9E1B2B]'
                        }`}
                      >
                        {QUALITY_ITEM_AR[it.result]}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: Product Quality Control (Reuses `products`)                  */}
      {/* =================================================================== */}
      {subTab === 'quality' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSubmitProductQuality}
            className="no-print bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">تسجيل فحص جودة منتج</h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                يعتمد مباشرة على قائمة المنتجات المعتمدة في وحدة تخطيط الإنتاج دون تكرار تعريف المنتجات.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">القسم</label>
                <select
                  required
                  value={qualDeptId}
                  onChange={(e) => setQualDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">المنتج</label>
                <select
                  required
                  value={qualProductId}
                  onChange={(e) => setQualProductId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                >
                  {deptProducts.length === 0 ? (
                    <option value="">لا توجد منتجات مسجلة لهذا القسم</option>
                  ) : (
                    deptProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.unit ? `(${p.unit})` : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                  ربط بخطة إنتاج (اختياري)
                </label>
                <select
                  value={qualPlanId}
                  onChange={(e) => setQualPlanId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                >
                  <option value="">بدون ربط بخطة</option>
                  {deptPlans.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.planNumber} ({pl.planDate})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">التاريخ</label>
                <input
                  type="date"
                  required
                  value={qualDate}
                  onChange={(e) => setQualDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">الوقت</label>
                <input
                  type="time"
                  required
                  value={qualTime}
                  onChange={(e) => setQualTime(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'الالتزام بالوصفة والمعايير', val: qualRecipe, set: setQualRecipe },
                { label: 'ثبات الطعم والجودة', val: qualTaste, set: setQualTaste },
                { label: 'النضج والعرض والتغليف', val: qualDoneness, set: setQualDoneness },
                { label: 'مطابقة المواصفات', val: qualSpec, set: setQualSpec },
              ].map((crit) => (
                <div key={crit.label} className="rounded-xl border border-[#E6DCC8] p-3 bg-[#FAF7F0]/50">
                  <div className="text-xs font-bold text-[#3B1E10] mb-2">{crit.label}</div>
                  <div className="flex gap-1.5">
                    {(['pass', 'attention', 'fail'] as QualityCriterionResult[]).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => crit.set(r)}
                        className={`flex-1 py-1.5 rounded-lg border text-[11px] font-semibold ${
                          crit.val === r
                            ? r === 'pass'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : r === 'attention'
                              ? 'bg-amber-500 text-white border-amber-500'
                              : 'bg-[#9E1B2B] text-white border-[#9E1B2B]'
                            : 'bg-white text-[#4A200D] border-[#D8CBB3]'
                        }`}
                      >
                        {QUALITY_ITEM_AR[r]}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <input
                type="text"
                value={qualAction}
                onChange={(e) => setQualAction(e.target.value)}
                placeholder="الإجراء المطلوب (إن وجد)..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={qualNotes}
                onChange={(e) => setQualNotes(e.target.value)}
                placeholder="ملاحظات الفحص..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A200D]">
                <input
                  type="checkbox"
                  checked={qualCreateViolation}
                  onChange={(e) => setQualCreateViolation(e.target.checked)}
                />
                <span>
                  {isSupervisor
                    ? 'رفع مخالفة جودة مبدئية مرتبطة'
                    : 'فتح مخالفة مرتبطة بهذا الفحص'}
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={!qualProductId}
              className="inline-flex items-center gap-2 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4 text-[#E5A93B]" />
              <span>حفظ فحص جودة المنتج</span>
            </button>
          </form>

          {/* Product Quality History */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs print:overflow-visible print:shadow-none print:rounded-none">
            <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex flex-wrap items-center justify-between gap-3 print:px-2 print:py-2">
              <h3 className="text-sm print:text-xs font-bold text-[#3B1E10]">
                سجل فحوصات جودة المنتجات ({qualityChecks.length})
              </h3>
              <div className="no-print flex flex-wrap items-center gap-2">
                <select
                  value={qualDeptFilter}
                  onChange={(e) => setQualDeptFilter(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">جميع الأقسام</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => exportProductQualityChecksToExcel(qualityChecks)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D]"
                >
                  <Download className="w-3.5 h-3.5 text-[#C88A1E]" />
                  <span>Excel</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="print-table w-full text-right text-xs print:text-[10px]">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الرمز</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">التاريخ</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">القسم / المنتج</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">النتيجة</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الإجراء المطلوب</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">المُفحِص</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {qualityChecks.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد فحوصات جودة منتجات مسجلة بعد.
                      </td>
                    </tr>
                  ) : (
                    qualityChecks.map((c) => (
                      <tr key={c.id} className="hover:bg-[#FAF7F0]/60 print-break-inside-avoid">
                        <td className="py-3 px-4 font-mono-num font-bold print:py-1.5 print:px-1.5">{c.checkCode}</td>
                        <td className="py-3 px-4 font-mono-num whitespace-nowrap print:py-1.5 print:px-1.5">
                          {c.checkDate} · {c.checkTime}
                        </td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          <div className="font-bold text-[#3B1E10]">{c.productName}</div>
                          <div className="text-[11px] print:text-[9px] text-[#6B4B3A]">
                            {c.departmentName}
                            {c.planNumber ? ` · خطة ${c.planNumber}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] print:text-[9px] font-bold print:px-1.5 ${
                              c.overallResult === 'pass'
                                ? 'bg-emerald-50 text-emerald-700'
                                : c.overallResult === 'needs_action'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-[#FDEEEF] text-[#9E1B2B]'
                            }`}
                          >
                            {QUALITY_OVERALL_AR[c.overallResult]}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] print:py-1.5 print:px-1.5">{c.requiredAction || c.notes || '—'}</td>
                        <td className="py-3 px-4 text-[#6B4B3A] print:py-1.5 print:px-1.5">{c.checkedByName}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: Violations, Corrective Actions Link & Re-inspection Closure  */}
      {/* =================================================================== */}
      {subTab === 'violations' && (
        <div className="space-y-5">
          {/* Create Violation Form */}
          <form
            onSubmit={handleCreateViolation}
            className="no-print bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">
                {isSupervisor ? 'رفع مخالفة سلامة غذاء مبدئية' : 'تسجيل مخالفة سلامة غذاء وربطها بالإجراء التصحيحي'}
              </h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                {isSupervisor
                  ? 'يمكنك رفع مخالفة مبدئية في أقسامك المسندة ومتابعة ملاحظات التنفيذ؛ وتُعتمد الخطورة والإجراءات التصحيحية والإغلاق من الإدارة.'
                  : 'ترتبط المخالفة مباشرة بسجل الإجراءات التصحيحية الحالي دون تكرار، ولا تُغلق إلا بعد إعادة الفحص والتحقق.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">القسم</label>
                <select
                  required
                  value={newViolDeptId}
                  onChange={(e) => setNewViolDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">تاريخ المخالفة</label>
                <input
                  type="date"
                  required
                  value={newViolDate}
                  onChange={(e) => setNewViolDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
              {isManagerOrAdmin && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">درجة الخطورة</label>
                  <select
                    value={newViolSeverity}
                    onChange={(e) => setNewViolSeverity(e.target.value as ViolationSeverity)}
                    className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                  >
                    {Object.entries(VIOLATION_SEVERITY_AR).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                  ربط بتقرير تقييم قسم (اختياري)
                </label>
                <select
                  value={newViolReportId}
                  onChange={(e) => setNewViolReportId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                >
                  <option value="">بدون ربط بتقرير</option>
                  {availableReports
                    .filter((r) => String(r.departmentId) === newViolDeptId)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.reportNumber} ({r.evaluationDate})
                        {r.hasCriticalFoodSafetyViolation ? ' — مخالفة حرجة' : ''}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={newViolTitle}
                onChange={(e) => setNewViolTitle(e.target.value)}
                placeholder="عنوان المخالفة..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={newViolDesc}
                onChange={(e) => setNewViolDesc(e.target.value)}
                placeholder="وصف وتفاصيل المخالفة..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
            </div>

            {isManagerOrAdmin && (
              <div className="rounded-xl border border-[#E6DCC8] bg-[#FAF7F0]/60 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-bold text-[#3B1E10]">الربط بالإجراءات التصحيحية:</span>
                  {(
                    [
                      { id: 'none', label: 'بدون ربط الآن' },
                      { id: 'link_existing', label: 'ربط بإجراء تصحيحي قائم' },
                      { id: 'create_new', label: 'إنشاء إجراء تصحيحي مرتبط مباشرة' },
                    ] as const
                  ).map((m) => (
                    <label key={m.id} className="inline-flex items-center gap-1.5 font-semibold">
                      <input
                        type="radio"
                        name="newViolCaMode"
                        checked={newViolCaMode === m.id}
                        onChange={() => setNewViolCaMode(m.id)}
                      />
                      <span>{m.label}</span>
                    </label>
                  ))}
                </div>

                {newViolCaMode === 'link_existing' && (
                  <select
                    required
                    value={newViolCaId}
                    onChange={(e) => setNewViolCaId(e.target.value)}
                    className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                  >
                    <option value="">-- اختر إجراءً تصحيحياً لنفس القسم --</option>
                    {availableActions
                      .filter((a) => String(a.departmentId) === newViolDeptId)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.actionCode} — {a.problemDescription.slice(0, 60)}
                        </option>
                      ))}
                  </select>
                )}

                {newViolCaMode === 'create_new' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      required
                      value={newViolCaRequired}
                      onChange={(e) => setNewViolCaRequired(e.target.value)}
                      placeholder="الإجراء التصحيحي المطلوب..."
                      className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      required
                      value={newViolCaResponsible}
                      onChange={(e) => setNewViolCaResponsible(e.target.value)}
                      placeholder="المسؤول عن التنفيذ..."
                      className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                    />
                    <input
                      type="date"
                      required
                      value={newViolCaTargetDate}
                      onChange={(e) => setNewViolCaTargetDate(e.target.value)}
                      className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-mono-num"
                    />
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <span>{isSupervisor ? 'رفع المخالفة المبدئية' : 'تسجيل المخالفة'}</span>
            </button>
          </form>

          {/* Violations Table */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs print:overflow-visible print:shadow-none print:rounded-none">
            <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex flex-wrap items-center justify-between gap-3 print:px-2 print:py-2">
              <h3 className="text-sm print:text-xs font-bold text-[#3B1E10]">
                سجل المخالفات وإعادة الفحص ({violations.length})
              </h3>
              <div className="no-print flex flex-wrap items-center gap-2">
                <select
                  value={violDeptFilter}
                  onChange={(e) => setViolDeptFilter(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">جميع الأقسام</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <select
                  value={violStatusFilter}
                  onChange={(e) => setViolStatusFilter(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">جميع الحالات</option>
                  {Object.entries(VIOLATION_STATUS_AR).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => exportFoodSafetyViolationsToExcel(violations)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D]"
                >
                  <Download className="w-3.5 h-3.5 text-[#C88A1E]" />
                  <span>Excel</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="print-table w-full text-right text-xs print:text-[10px]">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الرمز / التاريخ</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">القسم والمخالفة</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الخطورة</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الإجراء التصحيحي</th>
                    <th className="py-3 px-4 font-semibold print:py-1.5 print:px-1.5">الحالة / إعادة الفحص</th>
                    <th className="no-print py-3 px-4 font-semibold text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {violations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد مخالفات مسجلة.
                      </td>
                    </tr>
                  ) : (
                    violations.map((v) => (
                      <tr key={v.id} className="hover:bg-[#FAF7F0]/60 print-break-inside-avoid">
                        <td className="py-3 px-4 font-mono-num whitespace-nowrap print:py-1.5 print:px-1.5">
                          <div className="font-bold text-[#3B1E10]">{v.violationCode}</div>
                          <div className="text-[11px] print:text-[9px] text-[#6B4B3A]">{v.violationDate}</div>
                        </td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          <div className="font-bold text-[#3B1E10]">{v.title}</div>
                          <div className="text-[11px] print:text-[9px] text-[#6B4B3A]">
                            {v.departmentName}
                            {v.reportNumber ? ` · تقرير ${v.reportNumber}` : ''}
                          </div>
                          {v.followupNotes && (
                            <div className="text-[11px] print:text-[9px] text-[#4A200D] mt-1">
                              ملاحظات المتابعة: {v.followupNotes}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">{renderSeverityBadge(v.severity)}</td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          {v.correctiveActionCode ? (
                            <div className="space-y-0.5">
                              <div className="font-mono-num font-bold text-[#9E1B2B]">
                                {v.correctiveActionCode}
                              </div>
                              <div className="text-[11px] print:text-[9px] text-[#6B4B3A]">
                                {v.correctiveActionResponsible} ·{' '}
                                {v.correctiveActionStatus
                                  ? ACTION_STATUS_AR[v.correctiveActionStatus] || v.correctiveActionStatus
                                  : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#6B4B3A]">غير مرتبط بعد</span>
                          )}
                        </td>
                        <td className="py-3 px-4 print:py-1.5 print:px-1.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] print:text-[9px] font-bold print:px-1.5 ${
                              v.status === 'closed'
                                ? 'bg-emerald-50 text-emerald-700'
                                : v.status === 'pending_reinspection'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {VIOLATION_STATUS_AR[v.status] || v.status}
                          </span>
                          {v.reinspectionDate && (
                            <div className="text-[11px] print:text-[9px] text-[#6B4B3A] mt-1">
                              إعادة الفحص: {v.reinspectionDate} —{' '}
                              {v.reinspectionResult
                                ? REINSPECTION_RESULT_AR[v.reinspectionResult]
                                : ''}
                              {v.verifiedByName ? ` (${v.verifiedByName})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="no-print py-3 px-4 text-center space-x-1.5 space-x-reverse whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditViolationModal(v)}
                            className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                          >
                            {isSupervisor ? 'ملاحظات المتابعة' : 'إدارة / ربط'}
                          </button>
                          {isManagerOrAdmin && v.status !== 'closed' && (
                            <button
                              type="button"
                              onClick={() => {
                                setReinspectingViolation(v);
                                setReinspDate(todayIso());
                                setReinspResult('passed');
                                setReinspNotes('');
                                setReinspApproveClose(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-[#9E1B2B] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#7F1422]"
                            >
                              <FileCheck2 className="w-3.5 h-3.5" />
                              <span>إعادة الفحص</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Edit / Followup Modal */}
          {editingViolation && (
            <div className="no-print fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveViolationEdit}
                className="bg-white rounded-2xl border border-[#E6DCC8] max-w-lg w-full p-5 space-y-4 shadow-xl text-xs"
              >
                <h3 className="text-sm font-bold text-[#3B1E10]">
                  {isSupervisor
                    ? `إضافة ملاحظات التنفيذ والمتابعة (${editingViolation.violationCode})`
                    : `إدارة المخالفة (${editingViolation.violationCode})`}
                </h3>

                {isManagerOrAdmin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-[#4A200D] mb-1">درجة الخطورة</label>
                      <select
                        value={editSeverity}
                        onChange={(e) => setEditSeverity(e.target.value as ViolationSeverity)}
                        className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                      >
                        {Object.entries(VIOLATION_SEVERITY_AR).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#4A200D] mb-1">
                        الحالة (الإغلاق يتم عبر إعادة الفحص فقط)
                      </label>
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as ViolationStatus)}
                        className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                      >
                        <option value="open">مفتوحة</option>
                        <option value="in_progress">قيد المعالجة</option>
                        <option value="pending_reinspection">بانتظار إعادة الفحص</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-[#4A200D] mb-1">ملاحظات التنفيذ والمتابعة</label>
                  <textarea
                    rows={3}
                    value={editFollowupNotes}
                    onChange={(e) => setEditFollowupNotes(e.target.value)}
                    placeholder="اكتب ما تم تنفيذه للمعالجة..."
                    className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2"
                  />
                </div>

                {isManagerOrAdmin && (
                  <div className="rounded-xl border border-[#E6DCC8] bg-[#FAF7F0] p-3 space-y-2">
                    <div className="font-bold text-[#3B1E10]">ربط إجراء تصحيحي</div>
                    <div className="flex flex-wrap gap-3">
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="radio"
                          checked={editCaMode === 'keep'}
                          onChange={() => setEditCaMode('keep')}
                        />
                        <span>الإبقاء على الربط الحالي</span>
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="radio"
                          checked={editCaMode === 'link_existing'}
                          onChange={() => setEditCaMode('link_existing')}
                        />
                        <span>ربط بإجراء قائم</span>
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="radio"
                          checked={editCaMode === 'create_new'}
                          onChange={() => setEditCaMode('create_new')}
                        />
                        <span>إنشاء إجراء جديد</span>
                      </label>
                    </div>

                    {editCaMode === 'link_existing' && (
                      <select
                        required
                        value={editCaId}
                        onChange={(e) => setEditCaId(e.target.value)}
                        className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                      >
                        <option value="">-- اختر إجراءً تصحيحياً --</option>
                        {availableActions
                          .filter((a) => a.departmentId === editingViolation.departmentId)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.actionCode} — {a.problemDescription.slice(0, 50)}
                            </option>
                          ))}
                      </select>
                    )}

                    {editCaMode === 'create_new' && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          required
                          value={editCaRequired}
                          onChange={(e) => setEditCaRequired(e.target.value)}
                          placeholder="الإجراء التصحيحي المطلوب..."
                          className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            required
                            value={editCaResponsible}
                            onChange={(e) => setEditCaResponsible(e.target.value)}
                            placeholder="المسؤول عن التنفيذ..."
                            className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                          />
                          <input
                            type="date"
                            required
                            value={editCaTargetDate}
                            onChange={(e) => setEditCaTargetDate(e.target.value)}
                            className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingViolation(null)}
                    className="rounded-lg border border-[#D8CBB3] px-4 py-2 font-semibold text-[#4A200D]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#9E1B2B] px-5 py-2 font-semibold text-white"
                  >
                    حفظ
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Re-inspection & Verified Closure Modal (Admin & Production Manager only) */}
          {reinspectingViolation && isManagerOrAdmin && (
            <div className="no-print fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
              <form
                onSubmit={handleSubmitReinspection}
                className="bg-white rounded-2xl border border-[#E6DCC8] max-w-md w-full p-5 space-y-4 shadow-xl text-xs"
              >
                <div>
                  <h3 className="text-sm font-bold text-[#3B1E10]">
                    توثيق إعادة الفحص والتحقق ({reinspectingViolation.violationCode})
                  </h3>
                  <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                    يُسجَّل اسمك بصفتك المخوّل الذي تحقق من النتيجة واعتمد الإغلاق.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">تاريخ إعادة الفحص</label>
                    <input
                      type="date"
                      required
                      value={reinspDate}
                      onChange={(e) => setReinspDate(e.target.value)}
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">نتيجة إعادة الفحص</label>
                    <select
                      value={reinspResult}
                      onChange={(e) => setReinspResult(e.target.value as ReinspectionResult)}
                      className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                    >
                      {Object.entries(REINSPECTION_RESULT_AR).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-[#4A200D] mb-1">
                    ملاحظات ونتيجة التحقق (إلزامي)
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={reinspNotes}
                    onChange={(e) => setReinspNotes(e.target.value)}
                    placeholder="وثّق تفاصيل التحقق الفعلي قبل الإغلاق..."
                    className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2"
                  />
                </div>

                {reinspResult === 'passed' && (
                  <label className="flex items-center gap-2 font-bold text-emerald-700">
                    <input
                      type="checkbox"
                      checked={reinspApproveClose}
                      onChange={(e) => setReinspApproveClose(e.target.checked)}
                    />
                    <span>اعتماد إغلاق المخالفة نهائياً بعد نجاح إعادة الفحص</span>
                  </label>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setReinspectingViolation(null)}
                    className="rounded-lg border border-[#D8CBB3] px-4 py-2 font-semibold text-[#4A200D]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#9E1B2B] px-5 py-2 font-semibold text-white"
                  >
                    حفظ وتوثيق التحقق
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
