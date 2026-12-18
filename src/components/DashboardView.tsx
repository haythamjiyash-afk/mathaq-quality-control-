import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  PlusCircle,
  Printer,
  RefreshCw,
  TrendingDown,
  Users,
} from 'lucide-react';
import type { AuthUser, DashboardData, EmployeeAttendanceSummary } from '../../shared/types';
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

function normalizeArabicToken(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ');
}

function isDepartmentAllowed(
  user: ScopedDashboardUser,
  deptName?: string,
  deptId?: number
): boolean {
  if (user.role === 'admin' || user.role === 'production_manager') return true;
  const assigned = Array.isArray(user.assignedSections) ? user.assignedSections : [];
  if (assigned.length === 0) return false;

  const stripPrefix = (v: string) => (v.startsWith('قسم ') ? v.slice(4).trim() : v);
  const cleanName = stripPrefix(normalizeArabicToken(deptName || ''));
  const cleanId = deptId !== undefined ? String(deptId).trim() : '';

  return assigned.some((item) => {
    const rawToken = (item || '').trim();
    const token = stripPrefix(normalizeArabicToken(rawToken));
    if (!token) return false;
    return (cleanName && cleanName === token) || (cleanId && cleanId === rawToken);
  });
}

function hasNumericValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const EMPTY_ATTENDANCE: EmployeeAttendanceSummary = {
  presentDaysCount: 0,
  absentDaysCount: 0,
  excusedAbsenceDaysCount: 0,
  unexcusedAbsenceDaysCount: 0,
  leaveDaysCount: 0,
  permissionDaysCount: 0,
  totalRecordedAttendanceDays: 0,
  attendanceRegularityPercentage: null,
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  onStartEvaluation,
  onOpenCorrectiveActions,
  onOpenReports,
}) => {
  const isSupervisor = user.role === 'supervisor';
  const isExecutive = user.role === 'admin' || user.role === 'production_manager';
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<DashboardData>('/api/dashboard');
      setDashboard(data);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات لوحة متابعة إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const scopedData = useMemo<DashboardData | null>(() => {
    if (!dashboard) return null;
    if (isExecutive) return dashboard;

    const allowedDeptRows = (dashboard.departmentRows || []).filter((row) =>
      isDepartmentAllowed(user, row.departmentName, row.departmentId)
    );
    const allowedTop = (dashboard.topDepartments || []).filter((row) =>
      isDepartmentAllowed(user, row.departmentName, row.departmentId)
    );
    const allowedNeeds = (dashboard.needsImprovementDepartments || []).filter((row) =>
      isDepartmentAllowed(user, row.departmentName, row.departmentId)
    );
    const allowedRecent = (dashboard.recentApprovedReports || []).filter((rep) =>
      isDepartmentAllowed(user, rep.departmentName, rep.departmentId)
    );
    const allowedOverdue = (dashboard.overdueActions || []).filter((act) =>
      isDepartmentAllowed(user, act.departmentName, act.departmentId)
    );

    return {
      ...dashboard,
      kpis: {
        ...dashboard.kpis,
        totalActiveDepartments:
          allowedDeptRows.length > 0
            ? allowedDeptRows.length
            : dashboard.kpis.totalActiveDepartments,
      },
      topDepartments: allowedTop,
      needsImprovementDepartments: allowedNeeds,
      recentApprovedReports: allowedRecent,
      departmentRows: allowedDeptRows,
      overdueActions: allowedOverdue,
    };
  }, [dashboard, user, isExecutive]);

  if (loading && !scopedData) {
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

  if (error && !scopedData) {
    return (
      <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-6 text-center space-y-3">
        <p className="text-sm font-semibold text-[#9E1B2B]">{error}</p>
        <button
          type="button"
          onClick={loadDashboard}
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
    recentApprovedReports = [],
    departmentRows,
    trendSeries,
    overdueActions,
  } = scopedData;

  const attendance = kpis.attendance || EMPTY_ATTENDANCE;
  const evaluatedEmployeesCount = kpis.evaluatedEmployeesCount ?? 0;
  const evaluatedDepartmentsCount =
    kpis.evaluatedDepartmentsCount ??
    departmentRows.filter((row) => (row.evaluationsCount || 0) > 0).length;

  const hasFacilityScore = hasNumericValue(kpis.facilityAverageScore);
  const hasFacilityPct = hasNumericValue(kpis.facilityAveragePercentage);

  const assignedListLabel =
    !isExecutive && Array.isArray(user.assignedSections) && user.assignedSections.length > 0
      ? user.assignedSections.join(' · ')
      : null;

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            لوحة متابعة إنتاج المذاق · أداء الموظفين والأقسام
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {!isExecutive
              ? `نطاق الصلاحية الخاص بحسابك (${user.fullName}): ${
                  assignedListLabel || 'لم يتم تحديد قسم بعد'
                }`
              : 'مؤشرات الأداء الفعلي المحتسبة مباشرة من تقييمات الموظفين اليومية في الأقسام التشغيلية، مع فصل سجل الحضور والغياب والاستئذان'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadDashboard}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 text-[#8E1422] ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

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
            <span>تقييم الموظفين</span>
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
            {isExecutive ? 'متوسط أداء المنشأة الفعلي' : 'متوسط أداء أقسامك الفعلي'}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#9E1B2B]">
              {hasFacilityScore ? kpis.facilityAverageScore!.toFixed(2) : '—'}
            </span>
            {hasFacilityScore && (
              <span className="font-mono-num text-xs font-semibold text-[#6B4B3A] whitespace-nowrap">
                / 10 ({hasFacilityPct ? kpis.facilityAveragePercentage!.toFixed(1) : '—'}%)
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            {!hasFacilityScore
              ? 'بانتظار تسجيل تقييمات موظفين فعلية'
              : 'محتسب من تقييمات الحضور الفعلي فقط (دون الغياب والإجازة والاستئذان)'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">الموظفون المقيّمون</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
              {evaluatedEmployeesCount}
            </span>
            <span className="text-xs font-semibold text-[#8E6A52] flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-[#C88A1E]" />
              <span>موظف</span>
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            عبر {evaluatedDepartmentsCount} قسم بتقييم فعلي من أصل {kpis.totalActiveDepartments} قسم
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">الأقسام بتقييمات فعلية</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
              {evaluatedDepartmentsCount}
            </span>
            <span className="text-xs text-[#8E6A52] font-mono-num">
              / {kpis.totalActiveDepartments} نشط
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            إجمالي التقييمات المسجلة: <strong className="font-mono-num">{kpis.submittedReportsCount}</strong>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">التقييمات حسب الفترة</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.dailyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">اليوم</div>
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

      {/* Independent Attendance, Absence, Leave & Permission Strip */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#3B1E10]">
              مؤشرات الحضور والغياب والاستئذان (مؤشر مستقل)
            </h2>
            <p className="text-[11px] text-[#6B4B3A]">
              مفصولة بالكامل عن متوسط درجات الأداء بحيث لا تُحسب أيام الغياب أو الإجازات أو الاستئذان كصفر
            </p>
          </div>
          <span className="text-xs font-bold text-[#4A200D] bg-[#FAF3E3] border border-[#E6C78B] rounded-lg px-3 py-1 font-mono-num self-start sm:self-auto">
            نسبة انتظام الحضور:{' '}
            {hasNumericValue(attendance.attendanceRegularityPercentage)
              ? `${attendance.attendanceRegularityPercentage.toFixed(1)}%`
              : '—'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-emerald-900">أيام الحضور</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-emerald-700">
                {attendance.presentDaysCount}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-[10px] font-bold text-emerald-800">
              حاضر
            </span>
          </div>

          <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-red-900">الغياب</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-[#9E1B2B]">
                {attendance.absentDaysCount}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-white border border-red-200 text-[10px] font-bold text-[#9E1B2B]">
              غائب
            </span>
          </div>

          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-blue-900">الإجازات</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-blue-800">
                {attendance.leaveDaysCount}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-[10px] font-bold text-blue-800">
              إجازة
            </span>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-amber-900">الاستئذان</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-amber-800">
                {attendance.permissionDaysCount}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-white border border-amber-200 text-[10px] font-bold text-amber-800">
              استئذان
            </span>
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
                {isExecutive ? 'أعلى 5 أقسام مقيّمة' : 'ضمن نطاقك'}
              </span>
            </div>
            {topDepartments.length === 0 ? (
              <p className="text-xs text-[#8E6A52] py-6 text-center">
                لا توجد أقسام مقيّمة بعد لعرض الترتيب.
              </p>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {topDepartments.map((d, idx) => (
                  <div
                    key={`${normalizeArabicToken(d.departmentName)}-${d.departmentId}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-num w-5 h-5 rounded-md bg-[#FDF6E7] border border-[#C88A1E]/40 text-[#4A200D] font-bold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-[#2A150B]">{d.departmentName}</span>
                    </div>
                    <div className="font-mono-num font-bold text-emerald-700 whitespace-nowrap">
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
                {needsImprovementDepartments.map((d, idx) => (
                  <div
                    key={`${normalizeArabicToken(d.departmentName)}-${d.departmentId}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-[#2A150B]">{d.departmentName}</span>
                    <span className="font-mono-num font-bold text-[#9E1B2B] whitespace-nowrap">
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
            <p className="text-xs text-[#6B4B3A]">
              متوسط الأداء الفعلي لكل قسم محتسبًا من تقييمات الموظفين من 10
            </p>
          </div>
          <DepartmentBarChart items={departmentRows} />
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#3B1E10]">الاتجاه اليومي لتطور الأداء</h3>
            <p className="text-xs text-[#6B4B3A]">
              متوسط الأداء اليومي لآخر 14 يوم تقييم من سجل تقييمات الموظفين
            </p>
          </div>
          <PerformanceTrendChart points={trendSeries} />
        </div>
      </div>

      {/* Latest Recorded Employee Evaluations */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E6DCC8] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#3B1E10]">أحدث تقييمات الموظفين المسجلة</h3>
            <p className="text-xs text-[#6B4B3A]">
              عرض آخر التقييمات اليومية المسجلة مباشرة للموظفين مع القسم والنتيجة والتاريخ
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenReports}
            className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline shrink-0"
          >
            استعراض التقارير والتحليلات ←
          </button>
        </div>
        {recentApprovedReports.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E6A52]">
            لا توجد تقييمات موظفين مسجلة حتى الآن.
          </div>
        ) : (
          <div className="divide-y divide-[#F2ECE0]">
            {recentApprovedReports.map((rep) => (
              <div
                key={`${rep.reportNumber}-${rep.id}`}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-[#FAF7F0]/60"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-bold text-[#3B1E10]">
                      {rep.reportNumber}
                    </span>
                    <span className="font-bold text-[#9E1B2B]">{rep.departmentName}</span>
                    {(rep as any).employeeName && (
                      <>
                        <span className="text-[#D8CBB3]">·</span>
                        <span className="font-semibold text-[#3B1E10]">
                          {(rep as any).employeeName}
                        </span>
                      </>
                    )}
                    <span className="text-[#D8CBB3]">·</span>
                    <span className="text-[#4A200D]">{rep.supervisorName}</span>
                    {rep.approvalMethod !== null ? (
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                          rep.approvalMethod === 'auto'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-[#FDF6E7] text-[#4A200D] border-[#C88A1E]/40'
                        }`}
                      >
                        {rep.approvalMethod === 'auto' ? 'تلقائي' : 'يدوي'}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md border bg-[#FAF7F0] text-[#4A200D] border-[#E6DCC8] text-[11px] font-semibold">
                        مسجل
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#6B4B3A]">
                    {rep.approvedByName || rep.supervisorName}
                    {rep.approvedAt
                      ? ` · ${String(rep.approvedAt).replace('T', ' ').slice(0, 16)}`
                      : ` · ${rep.evaluationDate}`}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span dir="ltr" className="font-mono-num font-bold text-[#3B1E10]">
                    {hasNumericValue(rep.overallScore)
                      ? `${rep.overallScore.toFixed(2)} / 10 (${Number(
                          rep.overallPercentage ?? 0
                        ).toFixed(0)}%)`
                      : '—'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main Department Summary Table */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E6DCC8] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#3B1E10]">ملخص أداء أقسام إنتاج المذاق</h3>
            <p className="text-xs text-[#6B4B3A]">
              {isExecutive
                ? 'التجميع التلقائي لأداء الأقسام من تقييمات الموظفين اليومية وانتظام حضورهم'
                : 'الجدول المخصص لقسمك فقط لمتابعة تقييمات الموظفين والإجراءات التصحيحية'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenReports}
            className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline self-start sm:self-auto"
          >
            استعراض التقارير والتحليلات ←
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
              <tr>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">1. اسم القسم</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">2. المشرف المسؤول</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">
                  3. الموظفون / التقييمات
                </th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">4. انتظام الحضور</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">5. متوسط الأداء</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">6. مستوى الأداء</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">7. آخر تاريخ تقييم</th>
                <th className="py-3 px-4 font-semibold min-w-[180px]">8. أبرز الملاحظات</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">9. الإجراءات التصحيحية</th>
                <th className="no-print py-3 px-4 font-semibold whitespace-nowrap text-center">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE0]">
              {departmentRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 px-4 text-center text-[#8E6A52]">
                    {isExecutive
                      ? 'لا توجد أقسام متاحة حالياً.'
                      : 'لم يتم إسناد أي قسم لهذا الحساب بعد، يرجى مراجعة مدير النظام.'}
                  </td>
                </tr>
              ) : (
                departmentRows.map((row) => {
                  const deptAttendance = row.attendance;
                  const deptRegPct = deptAttendance?.attendanceRegularityPercentage;
                  return (
                    <tr key={row.departmentId} className="hover:bg-[#FAF7F0]/70 transition-colors">
                      <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                        {row.departmentName}
                      </td>
                      <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                        {row.supervisorName}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num text-[#3B1E10] whitespace-nowrap">
                        {row.evaluatedEmployeesCount ?? 0} موظف · {row.evaluationsCount} تقييم
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num text-[#4A200D] whitespace-nowrap">
                        {hasNumericValue(deptRegPct) ? `${deptRegPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                        {hasNumericValue(row.averageScore)
                          ? `${row.averageScore.toFixed(2)} / 10 (${Number(
                              row.averagePercentage ?? 0
                            ).toFixed(0)}%)`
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
                          <span>تقييم الموظفين</span>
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

      {/* Overdue Actions List if present */}
      {overdueActions.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <h3 className="text-sm font-bold text-[#3B1E10] mb-3">
            تفاصيل الإجراءات التصحيحية المتأخرة
          </h3>
          <div className="divide-y divide-[#F2ECE0]">
            {overdueActions.map((act) => (
              <div
                key={act.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-mono-num font-bold text-[#9E1B2B] ml-2">
                    {act.actionCode}
                  </span>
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
