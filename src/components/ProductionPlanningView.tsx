import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  History,
  Plus,
  Save,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import {
  calculateProductionItemMetrics,
  calculateProductionPlanTotals,
} from '../../shared/calculations';
import type {
  AuthUser,
  Department,
  Product,
  ProductionHallSummary,
  ProductionPlan,
  ProductionPlanStatus,
} from '../../shared/types';
import { apiRequest } from '../lib/api';

type PlanningTab = 'hall' | 'editor' | 'history';

interface PlanDraftItemRow {
  productId: number;
  productName: string;
  unit: string;
  targetQuantity: string;
  actualQuantity: string;
  varianceReason: string;
  notes: string;
}

const PLAN_STATUS_META: Record<
  ProductionPlanStatus,
  { label: string; className: string }
> = {
  not_started: {
    label: 'لم تبدأ',
    className: 'bg-[#FAF3E3] text-[#6B4B3A] border border-[#D8CBB3]',
  },
  in_progress: {
    label: 'قيد التنفيذ',
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
  },
  completed: {
    label: 'مكتملة',
    className: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  },
  needs_review: {
    label: 'تحتاج مراجعة',
    className: 'bg-red-50 text-red-800 border border-red-200',
  },
};

const ROLE_AR: Record<string, string> = {
  admin: 'مدير النظام',
  production_manager: 'مسؤول الإنتاج',
  supervisor: 'مشرف قسم',
  hr: 'الموارد البشرية',
};

const ACTION_TYPE_AR: Record<string, string> = {
  CREATE_PLAN: 'إنشاء الخطة',
  UPDATE_PLAN: 'تعديل الخطة والمستهدفات',
  RECORD_EXECUTION: 'تسجيل التنفيذ الفعلي',
};

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatQty(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

function formatVariance(val: number): string {
  if (val > 0) return `+${formatQty(val)}`;
  return formatQty(val);
}

export const ProductionPlanningView: React.FC<{
  user: AuthUser;
  onOpenProductSettings?: () => void;
}> = ({ user, onOpenProductSettings }) => {
  const canManagePlans = user.role === 'admin' || user.role === 'production_manager';
  const [tab, setTab] = useState<PlanningTab>('hall');
  const [selectedDate, setSelectedDate] = useState<string>(todayIsoDate());

  const [departments, setDepartments] = useState<Department[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<ProductionHallSummary | null>(null);
  const [historyPlans, setHistoryPlans] = useState<ProductionPlan[]>([]);

  // Hall filters
  const [hallSearch, setHallSearch] = useState('');
  const [hallStatusFilter, setHallStatusFilter] = useState<string>('all');

  // History filters
  const [historyDeptId, setHistoryDeptId] = useState<string>('');
  const [historyStatus, setHistoryStatus] = useState<string>('');
  const [historyFrom, setHistoryFrom] = useState<string>('');
  const [historyTo, setHistoryTo] = useState<string>('');
  const [historySearch, setHistorySearch] = useState<string>('');

  // Editor state
  const [activePlan, setActivePlan] = useState<ProductionPlan | null>(null);
  const [editorDeptId, setEditorDeptId] = useState<number | ''>('');
  const [editorDate, setEditorDate] = useState<string>(todayIsoDate());
  const [editorStatus, setEditorStatus] = useState<ProductionPlanStatus>('not_started');
  const [editorNotes, setEditorNotes] = useState('');
  const [editorReason, setEditorReason] = useState('');
  const [editorItems, setEditorItems] = useState<PlanDraftItemRow[]>([]);
  const [productToAddId, setProductToAddId] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBaseData = async (dateVal: string) => {
    setLoading(true);
    try {
      const [deptRes, prodRes, sumRes] = await Promise.all([
        apiRequest<{ departments?: Department[] }>('/api/departments'),
        apiRequest<{ products?: Product[] }>('/api/products'),
        apiRequest<{ summary?: ProductionHallSummary }>(
          `/api/production-plans/summary?date=${encodeURIComponent(dateVal)}`
        ),
      ]);
      const safeDepts = Array.isArray(deptRes?.departments) ? deptRes.departments : [];
      const safeProds = Array.isArray(prodRes?.products) ? prodRes.products : [];
      setDepartments(safeDepts);
      setProducts(safeProds);
      setSummary(sumRes?.summary ?? null);

      if (!editorDeptId && safeDepts.length > 0) {
        setEditorDeptId(safeDepts[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات تخطيط الإنتاج');
    } finally {
      setLoading(false);
    }
  };

  const loadHistoryPlans = async () => {
    try {
      const params = new URLSearchParams();
      if (historyFrom) params.set('dateFrom', historyFrom);
      if (historyTo) params.set('dateTo', historyTo);
      if (historyDeptId) params.set('departmentId', historyDeptId);
      if (historyStatus) params.set('status', historyStatus);
      if (historySearch.trim()) params.set('search', historySearch.trim());

      const res = await apiRequest<{ plans?: ProductionPlan[] }>(
        `/api/production-plans?${params.toString()}`
      );
      setHistoryPlans(Array.isArray(res?.plans) ? res.plans : []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل أرشيف خطط الإنتاج');
    }
  };

  useEffect(() => {
    loadBaseData(selectedDate);
  }, [selectedDate]);

  useEffect(() => {
    if (tab === 'history') {
      loadHistoryPlans();
    }
  }, [tab, historyDeptId, historyStatus, historyFrom, historyTo, historySearch]);

  const notifySuccess = (msg: string) => {
    setError(null);
    setMessage(msg);
    setTimeout(() => setMessage(null), 4500);
  };

  const openNewPlanForDepartment = async (deptId: number, dateVal: string) => {
    setError(null);
    setMessage(null);
    try {
      const checkRes = await apiRequest<{ plans?: ProductionPlan[] }>(
        `/api/production-plans?date=${encodeURIComponent(dateVal)}&departmentId=${deptId}`
      );
      if (Array.isArray(checkRes?.plans) && checkRes.plans.length > 0) {
        await openExistingPlan(checkRes.plans[0].id);
        return;
      }
    } catch {
      // ignore precheck and open create mode
    }

    setActivePlan(null);
    setEditorDeptId(deptId);
    setEditorDate(dateVal);
    setEditorStatus('not_started');
    setEditorNotes('');
    setEditorReason('');
    setEditorItems([]);
    setProductToAddId('');
    setTab('editor');
  };

  const openExistingPlan = async (planId: number) => {
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ plan?: ProductionPlan }>(`/api/production-plans/${planId}`);
      const plan = res?.plan;
      if (!plan) {
        setError('تعذر العثور على تفاصيل الخطة');
        return;
      }
      setActivePlan(plan);
      setEditorDeptId(plan.departmentId);
      setEditorDate(plan.planDate);
      setEditorStatus(plan.status);
      setEditorNotes(plan.notes || '');
      setEditorReason('');
      setEditorItems(
        (plan.items || []).map((item) => ({
          productId: item.productId,
          productName: item.productName,
          unit: item.unit || '',
          targetQuantity: String(item.targetQuantity),
          actualQuantity: String(item.actualQuantity),
          varianceReason: item.varianceReason || '',
          notes: item.notes || '',
        }))
      );
      setProductToAddId('');
      setTab('editor');
    } catch (err: any) {
      setError(err?.message || 'تعذر فتح خطة الإنتاج');
    }
  };

  const departmentProducts = useMemo(() => {
    if (!editorDeptId) return [];
    return products.filter((p) => p.departmentId === Number(editorDeptId) && p.isActive);
  }, [products, editorDeptId]);

  const availableProductsToAdd = useMemo(() => {
    const usedIds = new Set(editorItems.map((i) => i.productId));
    return departmentProducts.filter((p) => !usedIds.has(p.id));
  }, [departmentProducts, editorItems]);

  const handleAddProductRow = () => {
    const prodId = Number(productToAddId);
    if (!prodId) return;
    const prod = departmentProducts.find((p) => p.id === prodId);
    if (!prod) return;
    setEditorItems((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit || '',
        targetQuantity: '0',
        actualQuantity: '0',
        varianceReason: '',
        notes: '',
      },
    ]);
    setProductToAddId('');
  };

  const handleAddAllDepartmentProducts = () => {
    if (availableProductsToAdd.length === 0) return;
    setEditorItems((prev) => [
      ...prev,
      ...availableProductsToAdd.map((prod) => ({
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit || '',
        targetQuantity: '0',
        actualQuantity: '0',
        varianceReason: '',
        notes: '',
      })),
    ]);
    setProductToAddId('');
  };

  const handleRemoveItemRow = (productId: number) => {
    setEditorItems((prev) => prev.filter((i) => i.productId !== productId));
  };

  const liveEditorMetrics = useMemo(() => {
    const rowMetrics = editorItems.map((row) => {
      const target = Number(row.targetQuantity);
      const actual = Number(row.actualQuantity);
      if (!Number.isFinite(target) || target < 0 || !Number.isFinite(actual) || actual < 0) {
        return {
          valid: false,
          targetQuantity: 0,
          actualQuantity: 0,
          remainingQuantity: 0,
          varianceQuantity: 0,
        };
      }
      const calc = calculateProductionItemMetrics(target, actual);
      return { valid: true, ...calc };
    });

    const allValid = rowMetrics.every((m) => m.valid);
    const totals = allValid
      ? calculateProductionPlanTotals(
          rowMetrics.map((m) => ({
            targetQuantity: m.targetQuantity,
            actualQuantity: m.actualQuantity,
          }))
        )
      : {
          totalTarget: 0,
          totalActual: 0,
          totalRemaining: 0,
          totalVariance: 0,
          completionPercentage: 0,
        };

    return { rowMetrics, totals, allValid };
  }, [editorItems]);

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!editorDeptId) {
      setError('يرجى اختيار القسم التشغيلي');
      return;
    }
    if (editorItems.length === 0) {
      setError('يجب إضافة منتج واحد على الأقل إلى خطة الإنتاج');
      return;
    }
    if (!liveEditorMetrics.allValid) {
      setError('يرجى التأكد من أن جميع الكميات أرقام صالحة أكبر من أو تساوي صفر');
      return;
    }

    setSaving(true);
    try {
      const payloadItems = editorItems.map((row) => ({
        productId: row.productId,
        targetQuantity: Number(row.targetQuantity),
        actualQuantity: Number(row.actualQuantity),
        varianceReason: row.varianceReason.trim(),
        notes: row.notes.trim(),
      }));

      if (!activePlan) {
        const res = await apiRequest<{ plan?: ProductionPlan }>('/api/production-plans', {
          method: 'POST',
          body: JSON.stringify({
            planDate: editorDate,
            departmentId: Number(editorDeptId),
            status: editorStatus,
            notes: editorNotes.trim(),
            items: payloadItems,
          }),
        });
        if (res?.plan) {
          setActivePlan(res.plan);
          setSelectedDate(res.plan.planDate);
          await loadBaseData(res.plan.planDate);
          notifySuccess(`تم حفظ خطة الإنتاج اليومية (${res.plan.planNumber}) بنجاح`);
        }
      } else {
        const res = await apiRequest<{ plan?: ProductionPlan }>(
          `/api/production-plans/${activePlan.id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              status: editorStatus,
              notes: editorNotes.trim(),
              editReason: editorReason.trim(),
              items: payloadItems,
            }),
          }
        );
        if (res?.plan) {
          setActivePlan(res.plan);
          setEditorReason('');
          await loadBaseData(selectedDate);
          notifySuccess(`تم تحديث خطة الإنتاج (${res.plan.planNumber}) وتسجيل التعديل في السجل`);
        }
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ خطة الإنتاج');
    } finally {
      setSaving(false);
    }
  };

  const filteredHallDepartments = useMemo(() => {
    const list = summary?.departments || [];
    return list.filter((d) => {
      if (hallSearch.trim() && !d.departmentName.includes(hallSearch.trim())) {
        return false;
      }
      if (hallStatusFilter === 'unplanned') return d.planId === null;
      if (hallStatusFilter !== 'all') return d.status === hallStatusFilter;
      return true;
    });
  }, [summary, hallSearch, hallStatusFilter]);

  const isSupervisor = user.role === 'supervisor';

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            تخطيط الإنتاج اليومي ومتابعة التنفيذ
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            إعداد خطط الإنتاج اليومية حسب القسم والمنتج، مقارنة المستهدف بالفعلي، وحساب المتبقي والانحرافات
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2 bg-white border border-[#D8CBB3] rounded-xl px-3 py-1.5">
            <Calendar className="w-4 h-4 text-[#8E1422]" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-xs font-mono-num font-semibold text-[#3B1E10] bg-transparent focus:outline-none"
            />
          </div>

          {canManagePlans && (
            <button
              type="button"
              onClick={() => {
                const firstUnplanned =
                  summary?.departments.find((d) => d.planId === null)?.departmentId ??
                  departments[0]?.id;
                if (firstUnplanned) {
                  openNewPlanForDepartment(firstUnplanned, selectedDate);
                } else {
                  setTab('editor');
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#9E1B2B] px-4 py-2 text-xs font-bold text-white hover:bg-[#7F1422] transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <span>إعداد خطة قسم</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-3.5">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">الأقسام المخططة</div>
          <div className="mt-1 text-lg font-extrabold font-mono-num text-[#3B1E10]">
            {summary ? `${summary.plannedDepartmentsCount} / ${summary.totalDepartments}` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-3.5">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">إجمالي المستهدف</div>
          <div className="mt-1 text-lg font-extrabold font-mono-num text-[#3B1E10]">
            {summary ? formatQty(summary.totalTarget) : '—'}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-3.5">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">المنتج فعليًا</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-lg font-extrabold font-mono-num text-[#8E1422]">
              {summary ? formatQty(summary.totalActual) : '—'}
            </span>
            {summary && summary.totalTarget > 0 && (
              <span className="text-[11px] font-mono-num font-bold text-[#6B4B3A]">
                ({summary.completionPercentage}%)
              </span>
            )}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-3.5">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">إجمالي المتبقي</div>
          <div className="mt-1 text-lg font-extrabold font-mono-num text-amber-700">
            {summary ? formatQty(summary.totalRemaining) : '—'}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-3.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">صافي الانحراف</div>
          <div
            className={`mt-1 text-lg font-extrabold font-mono-num ${
              !summary || summary.totalVariance === 0
                ? 'text-[#3B1E10]'
                : summary.totalVariance > 0
                  ? 'text-emerald-700'
                  : 'text-[#9E1B2B]'
            }`}
          >
            {summary ? formatVariance(summary.totalVariance) : '—'}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8] w-fit">
        {(
          [
            { id: 'hall', label: 'متابعة الصالة اليومية', icon: <ClipboardList className="w-3.5 h-3.5" /> },
            { id: 'editor', label: activePlan ? `تفاصيل الخطة (${activePlan.planNumber})` : 'إعداد الخطة والتنفيذ', icon: <FileText className="w-3.5 h-3.5" /> },
            { id: 'history', label: 'الأرشيف التاريخي للخطط', icon: <History className="w-3.5 h-3.5" /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
              tab === t.id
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
        <div className="rounded-xl border border-[#C88A1E]/50 bg-[#FDF6E7] px-4 py-3 text-xs font-semibold text-[#4A200D] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* TAB 1: Hall Daily Overview */}
      {tab === 'hall' && (
        <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-bold text-[#3B1E10]">
              موقف الأقسام التشغيلية ليوم <span className="font-mono-num">{selectedDate}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B4B3A] absolute right-2.5 top-2.5" />
                <input
                  type="text"
                  value={hallSearch}
                  onChange={(e) => setHallSearch(e.target.value)}
                  placeholder="بحث باسم القسم..."
                  className="rounded-lg border border-[#D8CBB3] bg-white pr-8 pl-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
              <select
                value={hallStatusFilter}
                onChange={(e) => setHallStatusFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="all">جميع الحالات</option>
                <option value="not_started">لم تبدأ</option>
                <option value="in_progress">قيد التنفيذ</option>
                <option value="completed">مكتملة</option>
                <option value="needs_review">تحتاج مراجعة</option>
                <option value="unplanned">أقسام بدون خطة</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">القسم</th>
                  <th className="py-3 px-4 font-semibold">رقم الخطة</th>
                  <th className="py-3 px-4 font-semibold">الحالة</th>
                  <th className="py-3 px-4 font-semibold text-center">الأصناف</th>
                  <th className="py-3 px-4 font-semibold">المستهدف</th>
                  <th className="py-3 px-4 font-semibold">الفعلي</th>
                  <th className="py-3 px-4 font-semibold">المتبقي</th>
                  <th className="py-3 px-4 font-semibold">الانحراف</th>
                  <th className="py-3 px-4 font-semibold">الإنجاز</th>
                  <th className="py-3 px-4 font-semibold text-center">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-xs text-[#6B4B3A]">
                      جاري تحميل خطط الإنتاج...
                    </td>
                  </tr>
                ) : filteredHallDepartments.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-xs text-[#6B4B3A]">
                      لا توجد أقسام مطابقة لعوامل التصفية المحددة
                    </td>
                  </tr>
                ) : (
                  filteredHallDepartments.map((dept) => {
                    const statusBadge = dept.status ? PLAN_STATUS_META[dept.status] : null;
                    return (
                      <tr key={dept.departmentId} className="hover:bg-[#FAF7F0]/70">
                        <td className="py-3 px-4 font-bold text-[#3B1E10]">{dept.departmentName}</td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A]">
                          {dept.planNumber || '—'}
                        </td>
                        <td className="py-3 px-4">
                          {statusBadge ? (
                            <span
                              className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}
                            >
                              {statusBadge.label}
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#8C6D58]">لا توجد خطة بعد</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-center text-[#4A200D]">
                          {dept.planId ? dept.itemsCount : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono-num font-bold text-[#3B1E10]">
                          {dept.planId ? formatQty(dept.totalTarget) : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono-num font-bold text-[#8E1422]">
                          {dept.planId ? formatQty(dept.totalActual) : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-amber-700 font-semibold">
                          {dept.planId ? formatQty(dept.totalRemaining) : '—'}
                        </td>
                        <td
                          className={`py-3 px-4 font-mono-num font-bold ${
                            !dept.planId || dept.totalVariance === 0
                              ? 'text-[#3B1E10]'
                              : dept.totalVariance > 0
                                ? 'text-emerald-700'
                                : 'text-[#9E1B2B]'
                          }`}
                        >
                          {dept.planId ? formatVariance(dept.totalVariance) : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#4A200D]">
                          {dept.planId ? `${dept.completionPercentage}%` : '—'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          {dept.planId ? (
                            <button
                              type="button"
                              onClick={() => openExistingPlan(dept.planId!)}
                              className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-[11px] font-bold text-[#4A200D] hover:bg-[#FAF7F0] whitespace-nowrap"
                            >
                              متابعة / تحديث
                            </button>
                          ) : canManagePlans ? (
                            <button
                              type="button"
                              onClick={() =>
                                openNewPlanForDepartment(dept.departmentId, selectedDate)
                              }
                              className="rounded-lg bg-[#9E1B2B] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#7F1422] whitespace-nowrap"
                            >
                              + إعداد خطة
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#8C6D58]">بانتظار الخطة</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Plan Editor & Execution Tracking */}
      {tab === 'editor' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSavePlan}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2ECE0] pb-4">
              <div>
                <h2 className="text-base font-bold font-display text-[#3B1E10]">
                  {activePlan
                    ? `خطة الإنتاج ${activePlan.planNumber} — ${activePlan.departmentName}`
                    : 'إعداد خطة إنتاج يومية جديدة'}
                </h2>
                <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                  {activePlan
                    ? `أنشئت بواسطة ${activePlan.createdByName} · آخر تحديث: ${activePlan.updatedByName} (${activePlan.updatedAt})`
                    : 'خطة واحدة لكل قسم في اليوم (نظام الوردية الواحدة). يتم حساب المتبقي والانحراف تلقائيًا.'}
                </p>
              </div>
              {activePlan && (
                <span
                  className={`rounded-md px-3 py-1 text-xs font-bold ${
                    PLAN_STATUS_META[activePlan.status].className
                  }`}
                >
                  {PLAN_STATUS_META[activePlan.status].label}
                </span>
              )}
            </div>

            {/* Plan Header Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                  القسم التشغيلي
                </label>
                {activePlan ? (
                  <div className="rounded-lg border border-[#E6DCC8] bg-[#FAF7F0] px-3 py-2 text-xs font-bold text-[#3B1E10]">
                    {activePlan.departmentName}
                  </div>
                ) : (
                  <select
                    required
                    disabled={!canManagePlans}
                    value={editorDeptId}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      openNewPlanForDepartment(nextId, editorDate);
                    }}
                    className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                  >
                    <option value="">-- اختر القسم --</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                  تاريخ الخطة
                </label>
                {activePlan ? (
                  <div className="rounded-lg border border-[#E6DCC8] bg-[#FAF7F0] px-3 py-2 text-xs font-mono-num font-bold text-[#3B1E10]">
                    {activePlan.planDate}
                  </div>
                ) : (
                  <input
                    type="date"
                    required
                    disabled={!canManagePlans}
                    value={editorDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setEditorDate(nextDate);
                      if (editorDeptId) {
                        openNewPlanForDepartment(Number(editorDeptId), nextDate);
                      }
                    }}
                    className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                  حالة الخطة
                </label>
                <select
                  value={editorStatus}
                  onChange={(e) => setEditorStatus(e.target.value as ProductionPlanStatus)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold focus:border-[#9E1B2B] focus:outline-none"
                >
                  <option value="not_started">لم تبدأ</option>
                  <option value="in_progress">قيد التنفيذ</option>
                  <option value="completed">مكتملة</option>
                  <option value="needs_review">تحتاج مراجعة</option>
                </select>
              </div>
            </div>

            {/* Add Products Toolbar (Admin / Production Manager only) */}
            {canManagePlans && (
              <div className="rounded-xl bg-[#FAF7F0] border border-[#E6DCC8] p-3.5 space-y-3">
                {departmentProducts.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B4B3A]">
                    <span>
                      لا توجد منتجات نشطة مسجلة لهذا القسم في الإعدادات بعد. أضف منتجات القسم أولاً لتتمكن من إضافتها إلى الخطة.
                    </span>
                    {user.role === 'admin' && onOpenProductSettings && (
                      <button
                        type="button"
                        onClick={onOpenProductSettings}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1422]"
                      >
                        <Settings className="w-3.5 h-3.5 text-[#E5A93B]" />
                        <span>إضافة منتجات من الإعدادات</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={productToAddId}
                      onChange={(e) => setProductToAddId(e.target.value)}
                      className="flex-1 min-w-[200px] rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                    >
                      <option value="">
                        {availableProductsToAdd.length > 0
                          ? '-- اختر منتجًا لإضافته إلى الخطة --'
                          : 'تمت إضافة جميع منتجات هذا القسم'}
                      </option>
                      {availableProductsToAdd.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.unit ? ` (${p.unit})` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!productToAddId}
                      onClick={handleAddProductRow}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] disabled:opacity-45"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E5A93B]" />
                      <span>إضافة للخطة</span>
                    </button>
                    {availableProductsToAdd.length > 1 && (
                      <button
                        type="button"
                        onClick={handleAddAllDepartmentProducts}
                        className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#F2ECE0]"
                      >
                        إضافة كافة منتجات القسم ({availableProductsToAdd.length})
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Items Table */}
            <div className="border border-[#E6DCC8] rounded-xl overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">المنتج</th>
                    <th className="py-2.5 px-3 font-semibold">الوحدة</th>
                    <th className="py-2.5 px-3 font-semibold w-28">المستهدف</th>
                    <th className="py-2.5 px-3 font-semibold w-28">الفعلي</th>
                    <th className="py-2.5 px-3 font-semibold">المتبقي</th>
                    <th className="py-2.5 px-3 font-semibold">الانحراف</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[180px]">سبب العجز / الفائض</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[140px]">ملاحظات البند</th>
                    {canManagePlans && <th className="py-2.5 px-3 font-semibold text-center">حذف</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {editorItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canManagePlans ? 9 : 8}
                        className="py-8 text-center text-xs text-[#6B4B3A]"
                      >
                        {canManagePlans
                          ? 'اختر المنتجات من القائمة أعلاه لإدراجها في خطة القسم اليومية.'
                          : 'لا توجد بنود مسجلة في هذه الخطة.'}
                      </td>
                    </tr>
                  ) : (
                    editorItems.map((row, idx) => {
                      const metrics = liveEditorMetrics.rowMetrics[idx];
                      return (
                        <tr key={row.productId} className="hover:bg-[#FAF7F0]/50">
                          <td className="py-2.5 px-3 font-bold text-[#3B1E10] whitespace-nowrap">
                            {row.productName}
                          </td>
                          <td className="py-2.5 px-3 text-[#6B4B3A] whitespace-nowrap">
                            {row.unit || '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            {isSupervisor ? (
                              <span className="font-mono-num font-bold text-[#3B1E10]">
                                {row.targetQuantity}
                              </span>
                            ) : (
                              <input
                                type="number"
                                step="any"
                                min={0}
                                required
                                value={row.targetQuantity}
                                onChange={(e) => {
                                  const next = [...editorItems];
                                  next[idx] = { ...row, targetQuantity: e.target.value };
                                  setEditorItems(next);
                                }}
                                className="w-24 rounded-lg border border-[#D8CBB3] px-2.5 py-1.5 text-xs font-mono-num text-center focus:border-[#9E1B2B] focus:outline-none"
                              />
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              step="any"
                              min={0}
                              required
                              value={row.actualQuantity}
                              onChange={(e) => {
                                const next = [...editorItems];
                                next[idx] = { ...row, actualQuantity: e.target.value };
                                setEditorItems(next);
                              }}
                              className="w-24 rounded-lg border border-[#D8CBB3] px-2.5 py-1.5 text-xs font-mono-num text-center font-bold text-[#8E1422] focus:border-[#9E1B2B] focus:outline-none"
                            />
                          </td>
                          <td className="py-2.5 px-3 font-mono-num font-semibold text-amber-700 whitespace-nowrap">
                            {metrics?.valid ? formatQty(metrics.remainingQuantity) : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-mono-num font-bold whitespace-nowrap ${
                              !metrics?.valid || metrics.varianceQuantity === 0
                                ? 'text-[#3B1E10]'
                                : metrics.varianceQuantity > 0
                                  ? 'text-emerald-700'
                                  : 'text-[#9E1B2B]'
                            }`}
                          >
                            {metrics?.valid ? formatVariance(metrics.varianceQuantity) : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              value={row.varianceReason}
                              onChange={(e) => {
                                const next = [...editorItems];
                                next[idx] = { ...row, varianceReason: e.target.value };
                                setEditorItems(next);
                              }}
                              placeholder={
                                metrics?.valid && metrics.varianceQuantity !== 0
                                  ? 'اكتب سبب العجز أو الفائض...'
                                  : 'اختياري...'
                              }
                              className={`w-full rounded-lg border px-2.5 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none ${
                                metrics?.valid &&
                                metrics.varianceQuantity !== 0 &&
                                !row.varianceReason.trim()
                                  ? 'border-amber-400 bg-amber-50/40'
                                  : 'border-[#D8CBB3] bg-white'
                              }`}
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              value={row.notes}
                              onChange={(e) => {
                                const next = [...editorItems];
                                next[idx] = { ...row, notes: e.target.value };
                                setEditorItems(next);
                              }}
                              placeholder="ملاحظة..."
                              className="w-full rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
                            />
                          </td>
                          {canManagePlans && (
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveItemRow(row.productId)}
                                title="إزالة المنتج"
                                className="p-1.5 rounded-lg text-[#9E1B2B] hover:bg-[#FDEEEF]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {editorItems.length > 0 && (
                  <tfoot className="bg-[#FAF7F0] border-t border-[#E6DCC8] font-bold text-[#3B1E10]">
                    <tr>
                      <td colSpan={2} className="py-2.5 px-3">
                        الإجمالي المحسوب تلقائيًا
                      </td>
                      <td className="py-2.5 px-3 font-mono-num">
                        {formatQty(liveEditorMetrics.totals.totalTarget)}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-[#8E1422]">
                        {formatQty(liveEditorMetrics.totals.totalActual)}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-amber-700">
                        {formatQty(liveEditorMetrics.totals.totalRemaining)}
                      </td>
                      <td
                        className={`py-2.5 px-3 font-mono-num ${
                          liveEditorMetrics.totals.totalVariance === 0
                            ? 'text-[#3B1E10]'
                            : liveEditorMetrics.totals.totalVariance > 0
                              ? 'text-emerald-700'
                              : 'text-[#9E1B2B]'
                        }`}
                      >
                        {formatVariance(liveEditorMetrics.totals.totalVariance)}
                      </td>
                      <td colSpan={canManagePlans ? 3 : 2} className="py-2.5 px-3 font-mono-num">
                        نسبة الإنجاز: {liveEditorMetrics.totals.completionPercentage}%
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Notes & Save Footer */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                  ملاحظات عامة على الخطة
                </label>
                <textarea
                  rows={2}
                  value={editorNotes}
                  onChange={(e) => setEditorNotes(e.target.value)}
                  placeholder="ملاحظات التشغيل أو أولويات التحضير..."
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>

              {activePlan && (
                <div>
                  <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                    سبب التعديل / التحديث (يوثق في السجل)
                  </label>
                  <textarea
                    rows={2}
                    value={editorReason}
                    onChange={(e) => setEditorReason(e.target.value)}
                    placeholder="مثال: تحديث الكمية المنتجة منتصف الوردية / تعديل المستهدف..."
                    className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F2ECE0]">
              <button
                type="button"
                onClick={() => setTab('hall')}
                className="rounded-xl border border-[#D8CBB3] px-4 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
              >
                العودة لمتابعة الصالة
              </button>

              {(canManagePlans || activePlan) && (
                <button
                  type="submit"
                  disabled={saving || (!activePlan && !canManagePlans)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#9E1B2B] px-6 py-2.5 text-xs font-bold text-white hover:bg-[#7F1422] disabled:opacity-50"
                >
                  <Save className="w-4 h-4 text-[#E5A93B]" />
                  <span>
                    {saving
                      ? 'جاري الحفظ...'
                      : activePlan
                        ? 'حفظ التحديثات والتنفيذ'
                        : 'اعتماد وحفظ الخطة اليومية'}
                  </span>
                </button>
              )}
            </div>
          </form>

          {/* Edit History Log (Who & When) */}
          {activePlan && (
            <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden">
              <div className="px-5 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#8E1422]" />
                <h3 className="text-sm font-bold text-[#3B1E10]">
                  سجل تعديلات الخطة ({activePlan.revisions?.length || 0})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">التاريخ والوقت</th>
                      <th className="py-2.5 px-4 font-semibold">المستخدم</th>
                      <th className="py-2.5 px-4 font-semibold">الدور</th>
                      <th className="py-2.5 px-4 font-semibold">الإجراء</th>
                      <th className="py-2.5 px-4 font-semibold">ملخص التعديل</th>
                      <th className="py-2.5 px-4 font-semibold">السبب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {!activePlan.revisions || activePlan.revisions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-xs text-[#6B4B3A]">
                          لا توجد تعديلات مسجلة بعد
                        </td>
                      </tr>
                    ) : (
                      activePlan.revisions.map((rev) => (
                        <tr key={rev.id} className="hover:bg-[#FAF7F0]/50">
                          <td className="py-2.5 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                            {rev.createdAt}
                          </td>
                          <td className="py-2.5 px-4 font-bold text-[#3B1E10] whitespace-nowrap">
                            {rev.editedByName}
                          </td>
                          <td className="py-2.5 px-4 text-[#6B4B3A] whitespace-nowrap">
                            {ROLE_AR[rev.editedByRole] || rev.editedByRole}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-[#9E1B2B] whitespace-nowrap">
                            {ACTION_TYPE_AR[rev.actionType] || rev.actionType}
                          </td>
                          <td className="py-2.5 px-4 text-[#3B1E10]">{rev.summary}</td>
                          <td className="py-2.5 px-4 text-[#6B4B3A]">{rev.editReason || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Historical Plans Archive */}
      {tab === 'history' && (
        <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden">
          <div className="p-4 border-b border-[#E6DCC8] bg-[#FAF7F0] grid grid-cols-1 sm:grid-cols-5 gap-3">
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="بحث برقم الخطة أو القسم أو المنتج..."
              className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
            />
            <select
              value={historyDeptId}
              onChange={(e) => setHistoryDeptId(e.target.value)}
              className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
            >
              <option value="">جميع الأقسام</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={historyStatus}
              onChange={(e) => setHistoryStatus(e.target.value)}
              className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
            >
              <option value="">جميع الحالات</option>
              <option value="not_started">لم تبدأ</option>
              <option value="in_progress">قيد التنفيذ</option>
              <option value="completed">مكتملة</option>
              <option value="needs_review">تحتاج مراجعة</option>
            </select>
            <input
              type="date"
              value={historyFrom}
              onChange={(e) => setHistoryFrom(e.target.value)}
              title="من تاريخ"
              className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
            />
            <input
              type="date"
              value={historyTo}
              onChange={(e) => setHistoryTo(e.target.value)}
              title="إلى تاريخ"
              className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">رقم الخطة</th>
                  <th className="py-3 px-4 font-semibold">التاريخ</th>
                  <th className="py-3 px-4 font-semibold">القسم</th>
                  <th className="py-3 px-4 font-semibold">الحالة</th>
                  <th className="py-3 px-4 font-semibold">المستهدف</th>
                  <th className="py-3 px-4 font-semibold">الفعلي</th>
                  <th className="py-3 px-4 font-semibold">المتبقي</th>
                  <th className="py-3 px-4 font-semibold">الانحراف</th>
                  <th className="py-3 px-4 font-semibold">آخر تحديث بواسطة</th>
                  <th className="py-3 px-4 font-semibold text-center">عرض</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {historyPlans.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-xs text-[#6B4B3A]">
                      لا توجد خطط إنتاج تاريخية مسجلة مطابقة لعوامل البحث
                    </td>
                  </tr>
                ) : (
                  historyPlans.map((plan) => {
                    const statusBadge = PLAN_STATUS_META[plan.status];
                    return (
                      <tr key={plan.id} className="hover:bg-[#FAF7F0]/60">
                        <td className="py-3 px-4 font-mono-num font-bold text-[#3B1E10]">
                          {plan.planNumber}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A]">{plan.planDate}</td>
                        <td className="py-3 px-4 font-bold text-[#4A200D]">{plan.departmentName}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}
                          >
                            {statusBadge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-num">{formatQty(plan.totalTarget)}</td>
                        <td className="py-3 px-4 font-mono-num font-bold text-[#8E1422]">
                          {formatQty(plan.totalActual)}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-amber-700">
                          {formatQty(plan.totalRemaining)}
                        </td>
                        <td
                          className={`py-3 px-4 font-mono-num font-bold ${
                            plan.totalVariance === 0
                              ? 'text-[#3B1E10]'
                              : plan.totalVariance > 0
                                ? 'text-emerald-700'
                                : 'text-[#9E1B2B]'
                          }`}
                        >
                          {formatVariance(plan.totalVariance)}
                        </td>
                        <td className="py-3 px-4 text-[#6B4B3A]">{plan.updatedByName}</td>
                        <td className="py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => openExistingPlan(plan.id)}
                            className="rounded-lg border border-[#D8CBB3] px-3 py-1 text-[11px] font-bold text-[#4A200D] hover:bg-[#FAF7F0]"
                          >
                            فتح
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
