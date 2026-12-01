import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  PlusCircle,
  Printer,
  TrendingDown,
} from 'lucide-react';
import type { AuthUser, DashboardData } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { exportDashboardToExcel } from '../lib/exportUtils';
import { DepartmentBarChart, PerformanceTrendChart } from './Charts';
import { ActionStatusLabel, RatingLabel } from './ScoreBadge';

interface ScopedDashboardUser extends AuthUser {
  assignedSections?: string[];
}

interface DashboardViewProps {
  user: ScopedDashboardUser;
  onStartEvaluation: (departmentId?: number) => void;
  onOpenCorrectiveActions: () => void;
  onOpenReports: () => void;
}

function normalizeDashboardData(raw: any): DashboardData {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawKpis = source.kpis && typeof source.kpis === 'object' ? source.kpis : {};

  return {
    kpis: {
      facilityAverageScore:
        typeof rawKpis.facilityAverageScore === 'number' ? rawKpis.facilityAverageScore : null,
      facilityAveragePercentage:
        typeof rawKpis.facilityAveragePercentage === 'number'
          ? rawKpis.facilityAveragePercentage
          : null,
      totalActiveDepartments:
        typeof rawKpis.totalActiveDepartments === 'number' ? rawKpis.totalActiveDepartments : 0,
      submittedReportsCount:
        typeof rawKpis.submittedReportsCount === 'number' ? rawKpis.submittedReportsCount : 0,
      approvedReportsCount:
        typeof rawKpis.approvedReportsCount === 'number' ? rawKpis.approvedReportsCount : 0,
      dailyReportsCount:
        typeof rawKpis.dailyReportsCount === 'number' ? rawKpis.dailyReportsCount : 0,
      weeklyReportsCount:
        typeof rawKpis.weeklyReportsCount === 'number' ? rawKpis.weeklyReportsCount : 0,
      monthlyReportsCount:
        typeof rawKpis.monthlyReportsCount === 'number' ? rawKpis.monthlyReportsCount : 0,
    },
    topDepartments: Array.isArray(source.topDepartments) ? source.topDepartments : [],
    needsImprovementDepartments: Array.isArray(source.needsImprovementDepartments)
      ? source.needsImprovementDepartments
      : [],
    departmentRows: Array.isArray(source.departmentRows) ? source.departmentRows : [],
    trendSeries: Array.isArray(source.trendSeries) ? source.trendSeries : [],
    overdueActions: Array.isArray(source.overdueActions) ? source.overdueActions : [],
  };
}

function isDepartmentAllowed(
  user: ScopedDashboardUser,
  deptName?: string,
  deptId?: number
): boolean {
  if (user.role === 'admin') return true;
  const assigned = Array.isArray(user.assignedSections) ? user.assignedSections : [];
  if (assigned.length === 0) return false;

  const cleanName = (deptName || '').trim();
  const cleanId = deptId !== undefined ? String(deptId) : '';

  return assigned.some((item) => {
    const token = item.trim();
    if (!token) return false;
    return (
      (cleanName && (cleanName === token || cleanName.includes(token) || token.includes(cleanName))) ||
      (cleanId && cleanId === token)
    );
  });
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  onStartEvaluation,
  onOpenCorrectiveActions,
  onOpenReports,
}) => {
  const isSupervisor = user.role === 'supervisor';
  const [scope, setScope] = useState<'all_submitted' | 'approved_only'>('all_submitted');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async (selectedScope: 'all_submitted' | 'approved_only') => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DashboardData>(`/api/dashboard?scope=${selectedScope}`);
      setData(normalizeDashboardData(res));
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات لوحة متابعة إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard(scope);
  }, [scope]);

  const scopedData = useMemo(() => {
    if (!data) return null;
    if (user.role === 'admin') return data;

    const filteredRows = data.departmentRows.filter((row) =>
      isDepartmentAllowed(user, row.departmentName, row.departmentId)
    );
    const filteredTop = data.topDepartments.filter((d) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const filteredNeeds = data.needsImprovementDepartments.filter((d) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const filteredOverdue = data.overdueActions.filter((a) =>
      isDepartmentAllowed(user, a.departmentName)
    );

    const totalEvals = filteredRows.reduce((acc, r) => acc + (r.evaluationsCount || 0), 0);
    const validScoredRows = filteredRows.filter((r) => typeof r.averageScore === 'number');
    const avgScore =
      validScoredRows.length > 0
        ? validScoredRows.reduce((acc, r) => acc + (r.averageScore as number), 0) /
          validScoredRows.length
        : null;
    const avgPct = avgScore !== null ? avgScore * 10 : null;

    return {
      ...data,
      departmentRows: filteredRows,
      topDepartments: filteredTop,
      needsImprovementDepartments: filteredNeeds,
      overdueActions: filteredOverdue,
      kpis: {
        ...data.kpis,
        totalActiveDepartments: filteredRows.length,
        submittedReportsCount: totalEvals,
        facilityAverageScore: avgScore,
        facilityAveragePercentage: avgPct,
      },
    };
  }, [data, user]);

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-[#E6DCC8]/50" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-[#E6DCC8]/50" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-6 text-center space-y-3">
        <p className="text-sm font-semibold text-[#9E1B2B]">{error}</p>
        <button
          type="button"
          onClick={() => loadDashboard(scope)}
          className="rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!scopedData) return null;

  const {
    kpis,
    topDepartments,
    needsImprovementDepartments,
    departmentRows,
    trendSeries,
    overdueActions,
  } = scopedData;

  const assignedListLabel =
    user.role !== 'admin' && Array.isArray(user.assignedSections) && user.assignedSections.length > 0
      ? user.assignedSections.join(' · ')
      : null;

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            لوحة متابعة إنتاج المذاق · فريق الإنتاج
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {user.role !== 'admin'
              ? `نطاق الصلاحية الخاص بحسابك (${user.fullName}): ${
                  assignedListLabel || 'لم يتم تحديد قسم بعد'
                }`
              : 'متابعة مؤشرات الأداء الفعلي لفريق الإنتاج في مطاعم المذاق اليمني عبر المضغوط، الشواية، تجميع الأرز، السفري، المطبخ المركزي، والفحم والمضبي'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-[#F2ECE0] rounded-lg border border-[#E6DCC8]">
            <button
              type="button"
              onClick={() => setScope('all_submitted')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition whitespace-nowrap ${
                scope === 'all_submitted'
                  ? 'bg-white text-[#3B1E10] shadow-sm font-semibold'
                  : 'text-[#6B4B3A] hover:text-[#3B1E10]'
              }`}
            >
              جميع التقارير المرسلة
            </button>
            <button
              type="button"
              onClick={() => setScope('approved_only')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition whitespace-nowrap ${
                scope === 'approved_only'
                  ? 'bg-white text-[#3B1E10] shadow-sm font-semibold'
                  : 'text-[#6B4B3A] hover:text-[#3B1E10]'
              }`}
            >
              المعتمدة فقط
            </button>
          </div>

          {!isSupervisor && (
            <>
              <button
                type="button"
                onClick={() => exportDashboardToExcel(departmentRows)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#C88A1E]" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-[#6B4B3A]" />
                <span>طباعة</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onStartEvaluation(departmentRows[0]?.departmentId)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] shadow-sm min-h-[40px] whitespace-nowrap"
          >
            <PlusCircle className="w-4 h-4 text-[#E5A93B]" />
            <span>تقييم جديد</span>
          </button>
        </div>
      </div>

      {/* Overdue Corrective Actions Banner */}
      {overdueActions.length > 0 && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#9E1B2B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[#7F1422]">
                تنبيه: توجد {overdueActions.length} إجراءات تصحيحية متأخرة عن الموعد المستهدف
              </h2>
              <p className="text-xs text-[#9E1B2B] mt-0.5">
                الأقسام المتأخرة:{' '}
                {Array.from(new Set(overdueActions.map((a) => a.departmentName))).join('، ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCorrectiveActions}
            className="no-print shrink-0 rounded-lg bg-[#9E1B2B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] min-h-[40px]"
          >
            متابعة الإجراءات المتأخرة
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">
            {user.role === 'admin' ? 'متوسط أداء إنتاج المذاق' : 'متوسط أداء القسم المخصص'}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#9E1B2B]">
              {kpis.facilityAverageScore !== null ? kpis.facilityAverageScore.toFixed(2) : '—'}
            </span>
            {kpis.facilityAverageScore !== null && (
              <span className="font-mono-num text-xs font-semibold text-[#6B4B3A]">
                / 10 ({kpis.facilityAveragePercentage?.toFixed(1)}%)
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            {kpis.facilityAverageScore === null
              ? 'بانتظار إرسال تقييمات فعلية'
              : 'محسوب من التقارير الفعلية للقسم فقط'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">
            {user.role === 'admin' ? 'إجمالي الأقسام النشطة' : 'الأقسام المتاحة لحسابك'}
          </div>
          <div className="mt-2 font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
            {kpis.totalActiveDepartments}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            {user.role === 'admin' ? 'أقسام إنتاج وتشغيل فعالة' : 'مقيدة بصلاحية حسابك'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">التقارير المرسلة / المعتمدة</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
              {kpis.submittedReportsCount}
            </span>
            {user.role === 'admin' && (
              <>
                <span className="text-xs text-[#8E6A52]">/</span>
                <span className="font-mono-num text-lg font-bold text-[#C88A1E]">
                  {kpis.approvedReportsCount} معتمد
                </span>
              </>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            تستثني المسودات غير المرسلة
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">التقارير حسب الفترة</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.dailyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">يومي</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.weeklyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">أسبوعي</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.monthlyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">شهري</div>
            </div>
          </div>
        </div>
      </div>

      {/* Top Performing & Needs Improvement (مخفية عن المشرفين) */}
      {!isSupervisor && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-[#C88A1E]" />
                <h3 className="text-sm font-bold text-[#3B1E10]">الأقسام الأعلى أداءً</h3>
              </div>
              <span className="text-xs text-[#8E6A52]">
                {user.role === 'admin' ? 'أعلى 5 أقسام مقيّمة' : 'ضمن نطاق قسمك'}
              </span>
            </div>
            {topDepartments.length === 0 ? (
              <p className="text-xs text-[#8E6A52] py-6 text-center">
                لا توجد أقسام مقيّمة بعد لعرض الترتيب.
              </p>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {topDepartments.map((d, idx) => (
                  <div key={d.departmentId} className="py-2.5 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-num w-5 h-5 rounded-md bg-[#FDF6E7] border border-[#C88A1E]/40 text-[#4A200D] font-bold flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-[#2A150B]">{d.departmentName}</span>
                    </div>
                    <div className="font-mono-num font-bold text-emerald-700">
                      {d.averageScore.toFixed(2)} / 10 ({d.averagePercentage.toFixed(0)}%)
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <TrendingDown className="w-4 h-4 text-[#9E1B2B]" />
                <h3 className="text-sm font-bold text-[#3B1E10]">الأقسام التي تحتاج إلى تحسين</h3>
              </div>
              <span className="text-xs text-[#8E6A52]">متوسط أقل من 7.0</span>
            </div>
            {needsImprovementDepartments.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6B4B3A] flex flex-col items-center gap-1.5">
                <CheckCircle2 className="w-5 h-5 text-[#C88A1E]" />
                <span>
                  {kpis.submittedReportsCount === 0
                    ? 'لا توجد تقييمات فعلية مسجلة بعد.'
                    : 'جميع الأقسام المقيّمة ضمن نطاقك حاليًا بمستوى جيد أو أعلى.'}
                </span>
              </div>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {needsImprovementDepartments.map((d) => (
                  <div key={d.departmentId} className="py-2.5 flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#2A150B]">{d.departmentName}</span>
                    <span className="font-mono-num font-bold text-[#9E1B2B]">
                      {d.averageScore.toFixed(2)} / 10 ({d.averagePercentage.toFixed(0)}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#3B1E10]">مقارنة أداء الأقسام</h3>
            <p className="text-xs text-[#6B4B3A]">متوسط الأداء العام لكل قسم ضمن نطاق صلاحيتك من 10</p>
          </div>
          <DepartmentBarChart items={departmentRows} />
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#3B1E10]">تطور الأداء عبر الزمن</h3>
            <p className="text-xs text-[#6B4B3A]">متوسط الأداء اليومي لآخر 14 يوم تقييم</p>
          </div>
          <PerformanceTrendChart points={trendSeries} />
        </div>
      </div>

      {/* Main 8-Column Department Table */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E6DCC8] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#3B1E10]">ملخص أداء أقسام إنتاج المذاق</h3>
            <p className="text-xs text-[#6B4B3A]">
              {user.role === 'admin'
                ? 'الجدول الموحد لمتابعة التقييمات والمشرفين والملاحظات والإجراءات التصحيحية لفريق الإنتاج'
                : 'الجدول المخصص لقسمك فقط لمتابعة التقييمات والملاحظات والإجراءات التصحيحية'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenReports}
            className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline self-start sm:self-auto"
          >
            استعراض سجل التقارير الكامل ←
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
              <tr>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">1. اسم القسم</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">2. المشرف المسؤول</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">3. عدد التقييمات</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">4. متوسط الأداء</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">5. مستوى الأداء</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">6. آخر تاريخ تقييم</th>
                <th className="py-3 px-4 font-semibold min-w-[200px]">7. أبرز الملاحظات</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">8. الإجراءات التصحيحية</th>
                <th className="no-print py-3 px-4 font-semibold whitespace-nowrap text-center">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE0]">
              {departmentRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 px-4 text-center text-[#8E6A52]">
                    {user.role === 'admin'
                      ? 'لا توجد أقسام متاحة حالياً.'
                      : 'لم يتم إسناد أي قسم لهذا الحساب بعد، يرجى مراجعة مدير النظام.'}
                  </td>
                </tr>
              ) : (
                departmentRows.map((row) => (
                  <tr key={row.departmentId} className="hover:bg-[#FAF7F0]/70 transition-colors">
                    <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                      {row.departmentName}
                    </td>
                    <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                      {row.supervisorName}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#3B1E10]">
                      {row.evaluationsCount}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                      {row.averageScore !== null
                        ? `${row.averageScore.toFixed(2)} / 10 (${row.averagePercentage?.toFixed(0)}%)`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <RatingLabel label={row.ratingLabel} color={row.ratingColor} />
                    </td>
                    <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                      {row.lastEvaluationDate || '—'}
                    </td>
                    <td className="py-3 px-4 text-[#6B4B3A] max-w-xs truncate">
                      {row.topHighlightNote || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {row.overdueCorrectiveActions > 0 ? (
                        <ActionStatusLabel status="needs_followup" isOverdue />
                      ) : row.openCorrectiveActions > 0 ? (
                        <span className="text-xs font-medium text-[#C88A1E]">
                          {row.openCorrectiveActions} إجراء مفتوح
                        </span>
                      ) : (
                        <span className="text-xs text-[#8E6A52]">لا توجد متطلبات مفتوحة</span>
                      )}
                    </td>
                    <td className="no-print py-3 px-4 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onStartEvaluation(row.departmentId)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#C88A1E]/40 bg-[#FDF6E7] px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#9E1B2B] hover:text-white hover:border-[#9E1B2B] transition"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        <span>تقييم</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Overdue Actions List if present */}
      {overdueActions.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <h3 className="text-sm font-bold text-[#3B1E10] mb-3">تفاصيل الإجراءات التصحيحية المتأخرة</h3>
          <div className="divide-y divide-[#F2ECE0]">
            {overdueActions.map((act) => (
              <div key={act.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-mono-num font-bold text-[#9E1B2B] ml-2">{act.actionCode}</span>
                  <span className="font-semibold text-[#2A150B]">{act.departmentName}</span>
                  <span className="mx-2 text-[#D8CBB3]">·</span>
                  <span className="text-[#6B4B3A]">{act.problemDescription}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[#6B4B3A]">المسؤول: {act.responsiblePerson}</span>
                  <span className="font-mono-num text-[#9E1B2B] font-semibold">
                    الموعد: {act.targetDate}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
