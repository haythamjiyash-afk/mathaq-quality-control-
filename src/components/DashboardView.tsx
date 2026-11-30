import React, { useEffect, useState } from 'react';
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

interface DashboardViewProps {
  user: AuthUser;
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

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  onStartEvaluation,
  onOpenCorrectiveActions,
  onOpenReports,
}) => {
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

  if (!data) return null;

  const {
    kpis,
    topDepartments,
    needsImprovementDepartments,
    departmentRows,
    trendSeries,
    overdueActions,
  } = data;

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            لوحة متابعة إنتاج المذاق · فريق الإنتاج
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {user.role === 'supervisor'
              ? `الأقسام المسندة إلى المشرف في فريق الإنتاج: ${user.fullName}`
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

          <button
            type="button"
            onClick={() => onStartEvaluation()}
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
          <div className="text-xs font-medium text-[#6B4B3A]">متوسط أداء إنتاج المذاق</div>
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
              : 'محسوب من التقارير الفعلية فقط'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">إجمالي الأقسام النشطة</div>
          <div className="mt-2 font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
            {kpis.totalActiveDepartments}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            أقسام إنتاج وتشغيل فعالة
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">التقارير المرسلة / المعتمدة</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
              {kpis.submittedReportsCount}
            </span>
            <span className="text-xs text-[#8E6A52]">/</span>
            <span className="font-mono-num text-lg font-bold text-[#C88A1E]">
              {kpis.approvedReportsCount} معتمد
            </span>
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

      {/* Top Performing & Needs Improvement */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[#C88A1E]" />
              <h3 className="text-sm font-bold text-[#3B1E10]">الأقسام الأعلى أداءً</h3>
            </div>
            <span className="text-xs text-[#8E6A52]">أعلى 5 أقسام مقيّمة</span>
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
                    <span className="font-mono-num
