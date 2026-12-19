import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  Eye,
  FileBarChart2,
  Info,
  Minus,
  TrendingDown,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Department,
  Employee,
  EmployeeAttendanceRecord,
  EmployeeEvaluation,
  EmployeeEvaluationRevision,
} from '../../shared/types';
import type { EmployeeEvaluationActionPrefill } from '../App';
import { apiRequest } from '../lib/api';
import { exportEmployeeReportsToExcel } from '../lib/exportUtils';

interface EmployeeReportsViewProps {
  user: AuthUser;
  onCreateCorrectiveAction?: (prefill: EmployeeEvaluationActionPrefill) => void;
}

type ReportPeriodTab = 'daily' | 'weekly' | 'monthly';

interface EmployeeReportsResponse {
  targetDate: string;
  periods: {
    targetDate: string;
    weekly: {
      currentStart: string;
      currentEnd: string;
      previousStart: string;
      previousEnd: string;
    };
    monthly: {
      currentStart: string;
      currentEnd: string;
      previousStart: string;
      previousEnd: string;
    };
  };
  summary: {
    totalEmployees: number;
    dailyEvaluatedCount: number;
    dailyPresentCount: number;
    dailyAbsentOrLeaveCount: number;
    dailyPermissionCount?: number;
    dailyAveragePercentage: number | null;
  };
  dailyRows: Array<{
    employee: Employee;
    attendance: EmployeeAttendanceRecord | null;
    evaluation: EmployeeEvaluation | null;
  }>;
  weeklyRows: Array<{
    employee: Employee;
    evaluatedDaysCount: number;
    previousEvaluatedDaysCount: number;
    presentDaysCount: number;
    absentDaysCount: number;
    leaveDaysCount: number;
    permissionDaysCount?: number;
    totalCorrect: number;
    totalIncorrect: number;
    averagePoints: number | null;
    averagePercentage: number | null;
    previousAveragePercentage: number | null;
    deltaPercentage: number | null;
    trendStatus: 'improved' | 'declined' | 'stable' | 'no_data';
    trendLabel: string;
    ratingLabel: string | null;
    ratingColor: string | null;
    fairnessContext: string;
  }>;
  monthlyRows: Array<{
    employee: Employee;
    evaluatedDaysCount: number;
    previousEvaluatedDaysCount: number;
    presentDaysCount: number;
    absentDaysCount: number;
    leaveDaysCount: number;
    permissionDaysCount?: number;
    attendanceRegularityPct: number | null;
    averagePoints: number | null;
    averagePercentage: number | null;
    previousAveragePercentage: number | null;
    deltaPercentage: number | null;
    trendStatus: 'improved' | 'declined' | 'stable' | 'no_data';
    trendLabel: string;
    ratingLabel: string | null;
    ratingColor: string | null;
    strengths: Array<{ criterionId: number; title: string; passRate: number | null }>;
    improvementAreas: Array<{ criterionId: number; title: string; passRate: number | null }>;
    criteriaBreakdown: Array<{
      criterionId: number;
      title: string;
      total: number;
      passed: number;
      passRate: number | null;
    }>;
  }>;
}

const ATTENDANCE_LABELS: Record<string, string> = {
  present: 'حاضر وعمل',
  absent: 'غائب',
  on_leave: 'إجازة',
  excused_absence: 'غياب بعذر',
  unexcused_absence: 'غياب دون عذر',
  permission: 'استئذان',
};

function renderTrendBadge(
  status: 'improved' | 'declined' | 'stable' | 'no_data',
  deltaPercentage: number | null,
  label: string
) {
  if (status === 'improved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 font-mono-num">
        <TrendingUp className="w-3.5 h-3.5" />
        <span>
          {label} (+{deltaPercentage}%)
        </span>
      </span>
    );
  }
  if (status === 'declined') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2.5 py-0.5 text-[11px] font-bold text-red-800 font-mono-num">
        <TrendingDown className="w-3.5 h-3.5" />
        <span>
          {label} ({deltaPercentage}%)
        </span>
      </span>
    );
  }
  if (status === 'stable') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
        <Minus className="w-3.5 h-3.5" />
        <span>{label} (0%)</span>
      </span>
    );
  }
  return <span className="text-[11px] text-[#6B4B3A]">{label}</span>;
}

export const EmployeeReportsView: React.FC<EmployeeReportsViewProps> = ({
  user,
  onCreateCorrectiveAction,
}) => {
  const isExecutive = user.role === 'admin' || user.role === 'production_manager';
  const [periodTab, setPeriodTab] = useState<ReportPeriodTab>('daily');
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [departmentId, setDepartmentId] = useState('all');
  const [employeeId, setEmployeeId] = useState('all');

  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [data, setData] = useState<EmployeeReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detailEval, setDetailEval] = useState<EmployeeEvaluation | null>(null);
  const [detailRevisions, setDetailRevisions] = useState<EmployeeEvaluationRevision[]>([]);

  useEffect(() => {
    Promise.all([
      apiRequest<{ departments: Department[] }>('/api/departments'),
      apiRequest<{ employees: Employee[] }>('/api/employees'),
    ])
      .then(([dRes, eRes]) => {
        setDepartments(Array.isArray(dRes?.departments) ? dRes.departments : []);
        setEmployees(Array.isArray(eRes?.employees) ? eRes.employees : []);
      })
      .catch(() => {
        // ignore filter load error
      });
  }, []);

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({
        date: targetDate,
        departmentId,
        employeeId,
      });
      const res = await apiRequest<EmployeeReportsResponse>(`/api/employee-reports?${q.toString()}`);
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل تقارير الموظفين');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, [targetDate, departmentId, employeeId]);

  const filteredEmployeeOptions = useMemo(() => {
    if (departmentId === 'all') return employees;
    return employees.filter((e) => e.departmentId === Number(departmentId));
  }, [employees, departmentId]);

  const openEvaluationDetails = async (ev: EmployeeEvaluation) => {
    setDetailEval(ev);
    try {
      const res = await apiRequest<{ revisions: EmployeeEvaluationRevision[] }>(
        `/api/employee-evaluations/${ev.id}/revisions`
      );
      setDetailRevisions(Array.isArray(res?.revisions) ? res.revisions : []);
    } catch {
      setDetailRevisions([]);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            تقارير وتحليلات الموظفين
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            متابعة الأداء اليومي والأسبوعي والشهري، الانتظام في الحضور، ومقارنة التطور دون احتساب
            أيام الغياب والإجازات والاستئذان كصفر
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 bg-[#FFFDF7] rounded-xl border border-[#D8CBB3] px-3 py-2">
            <Calendar className="w-4 h-4 text-[#8E1422]" />
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="bg-transparent font-mono-num font-bold text-[#3A1214] focus:outline-none"
            />
          </div>

          <select
            value={departmentId}
            onChange={(e) => {
              setDepartmentId(e.target.value);
              setEmployeeId('all');
            }}
            className="rounded-xl border border-[#D8CBB3] bg-[#FFFDF7] px-3 py-2 font-semibold text-[#3A1214]"
          >
            <option value="all">
              {user.role === 'supervisor' ? 'جميع أقسامي' : 'جميع الأقسام'}
            </option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className="rounded-xl border border-[#D8CBB3] bg-[#FFFDF7] px-3 py-2 font-semibold text-[#3A1214]"
          >
            <option value="all">جميع الموظفين</option>
            {filteredEmployeeOptions.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} ({emp.employeeCode})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!data || (data.monthlyRows.length === 0 && data.dailyRows.length === 0)}
            onClick={() => {
              if (!data) return;
              exportEmployeeReportsToExcel({
                targetDate: data.targetDate,
                monthlyStart: data.periods?.monthly?.currentStart,
                monthlyEnd: data.periods?.monthly?.currentEnd,
                monthlyRows: data.monthlyRows,
                dailyRows: data.dailyRows,
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2E6A42] hover:bg-[#245435] disabled:opacity-50 disabled:cursor-not-allowed px-3.5 py-2 font-bold text-white shadow-xs transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>تصدير Excel</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      {data?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-[#FFFDF7] rounded-xl border border-[#E6C78B] p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-[#6B4B3A]">الموظفون ضمن النطاق</div>
            <div className="text-2xl font-extrabold font-mono-num text-[#3A1214] mt-1">
              {data.summary.totalEmployees}
            </div>
          </div>
          <div className="bg-[#FFFDF7] rounded-xl border border-emerald-200 p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-emerald-700">تقييمات اليوم المنجزة</div>
            <div className="text-2xl font-extrabold font-mono-num text-emerald-800 mt-1">
              {data.summary.dailyEvaluatedCount}
            </div>
          </div>
          <div className="bg-[#FFFDF7] rounded-xl border border-amber-200 p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-amber-700">غائب / إجازة اليوم</div>
            <div className="text-2xl font-extrabold font-mono-num text-amber-800 mt-1">
              {data.summary.dailyAbsentOrLeaveCount}
            </div>
          </div>
          <div className="bg-[#FFFDF7] rounded-xl border border-purple-200 p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-purple-700">استئذان اليوم</div>
            <div className="text-2xl font-extrabold font-mono-num text-purple-800 mt-1">
              {data.summary.dailyPermissionCount ?? 0}
            </div>
          </div>
          <div className="bg-[#FFFDF7] rounded-xl border border-[#E6C78B] p-3.5 shadow-xs col-span-2 sm:col-span-1">
            <div className="text-[11px] font-semibold text-[#6B4B3A]">متوسط أداء اليوم</div>
            <div className="text-2xl font-extrabold font-mono-num text-[#8E1422] mt-1">
              {data.summary.dailyAveragePercentage !== null &&
              data.summary.dailyAveragePercentage !== undefined
                ? `${data.summary.dailyAveragePercentage}%`
                : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Period Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1.5 p-1.5 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8] w-fit">
          {(
            [
              { id: 'daily', label: 'التقرير اليومي' },
              { id: 'weekly', label: 'التقرير الأسبوعي' },
              { id: 'monthly', label: 'التقرير الشهري ونقاط القوة' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setPeriodTab(t.id)}
              className={`px-4 py-2 text-xs font-bold rounded-lg transition ${
                periodTab === t.id
                  ? 'bg-white text-[#8E1422] shadow-xs border border-[#E6DCC8]'
                  : 'text-[#6B4B3A] hover:text-[#3A1214]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="text-[11px] font-semibold text-[#5E3A24] flex items-center gap-1.5 bg-[#FAF3E3] border border-[#E6C78B] rounded-xl px-3 py-1.5">
          <Info className="w-3.5 h-3.5 text-[#8E1422] shrink-0" />
          <span>تنبيه العدالة: لا تقارن موظفًا بآخر دون مراعاة عدد أيام العمل والتقييمات المتاحة</span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-10 text-center text-xs text-[#6B4B3A]">
          جاري إعداد تقارير الموظفين...
        </div>
      ) : (
        <>
          {/* DAILY TAB */}
          {periodTab === 'daily' && (
            <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-[#FAF3E3] border-b border-[#E6C78B] flex items-center justify-between text-xs">
                <span className="font-extrabold text-[#3A1214] flex items-center gap-2">
                  <FileBarChart2 className="w-4 h-4 text-[#8E1422]" />
                  <span>التقرير اليومي للموظفين — تاريخ {data?.targetDate}</span>
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-3.5">الموظف</th>
                      <th className="py-3 px-3.5">القسم</th>
                      <th className="py-3 px-3.5">المشرف</th>
                      <th className="py-3 px-3.5">حالة الحضور</th>
                      <th className="py-3 px-3.5">النقاط</th>
                      <th className="py-3 px-3.5">النسبة والتصنيف</th>
                      <th className="py-3 px-3.5">الملاحظات / السبب</th>
                      <th className="py-3 px-3.5 text-center">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {(data?.dailyRows || []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-[#6B4B3A]">
                          لا توجد بيانات لهذا اليوم ضمن الفلاتر المختارة
                        </td>
                      </tr>
                    ) : (
                      (data?.dailyRows || []).map((row) => (
                        <tr key={row.employee.id} className="hover:bg-[#FAF7F0]/60">
                          <td className="py-3 px-3.5">
                            <div className="font-bold text-[#3A1214]">{row.employee.fullName}</div>
                            <div className="text-[10px] font-mono-num text-[#6B4B3A]">
                              {row.employee.employeeCode} · {row.employee.fixedShift}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 font-semibold text-[#4A200D]">
                            {row.evaluation?.departmentName || row.employee.departmentName}
                          </td>
                          <td className="py-3 px-3.5 text-[#5E3A24]">
                            {row.evaluation?.supervisorName || row.employee.supervisorName}
                          </td>
                          <td className="py-3 px-3.5">
                            {row.attendance ? (
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                                  row.attendance.attendanceStatus === 'present'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : row.attendance.attendanceStatus === 'permission'
                                      ? 'bg-purple-50 text-purple-800 border-purple-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {ATTENDANCE_LABELS[row.attendance.attendanceStatus] ||
                                  row.attendance.attendanceStatus}
                              </span>
                            ) : (
                              <span className="text-[11px] text-[#6B4B3A]">لم يُسجل بعد</span>
                            )}
                          </td>
                          <td className="py-3 px-3.5 font-mono-num font-extrabold text-[#3A1214]">
                            {row.evaluation ? `${row.evaluation.totalPoints} / 6` : '—'}
                          </td>
                          <td className="py-3 px-3.5">
                            {row.evaluation ? (
                              <div>
                                <span className="font-mono-num font-extrabold text-[#8E1422]">
                                  {row.evaluation.percentage}%
                                </span>
                                <span className="mx-1.5 text-[#D8CBB3]">·</span>
                                <span className="font-bold text-[#4A200D]">
                                  {row.evaluation.ratingLabel}
                                </span>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#6B4B3A]">مستبعد من التقييم</span>
                            )}
                          </td>
                          <td className="py-3 px-3.5 text-[#5E3A24] max-w-xs">
                            {row.evaluation ? (
                              <div className="space-y-0.5">
                                {row.evaluation.generalNotes && <div>{row.evaluation.generalNotes}</div>}
                                {row.evaluation.improvementSuggestion && (
                                  <div className="text-[11px] text-[#8E1422]">
                                    تحسين مقترح: {row.evaluation.improvementSuggestion}
                                  </div>
                                )}
                                {!row.evaluation.generalNotes &&
                                  !row.evaluation.improvementSuggestion &&
                                  '—'}
                              </div>
                            ) : row.attendance?.absenceReason ? (
                              <span>السبب: {row.attendance.absenceReason}</span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-3.5 text-center">
                            {row.evaluation ? (
                              <button
                                type="button"
                                onClick={() => openEvaluationDetails(row.evaluation!)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-1 text-[11px] font-bold text-[#4A200D] hover:bg-[#FAF3E3]"
                              >
                                <Eye className="w-3.5 h-3.5 text-[#8E1422]" />
                                <span>عرض</span>
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* WEEKLY TAB */}
          {periodTab === 'weekly' && (
            <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-[#FAF3E3] border-b border-[#E6C78B] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold text-[#3A1214]">
                  التقرير الأسبوعي ({data?.periods.weekly.currentStart} إلى{' '}
                  {data?.periods.weekly.currentEnd})
                </span>
                <span className="text-[11px] text-[#6B4B3A] font-mono-num">
                  مقارنة بالأسبوع السابق ({data?.periods.weekly.previousStart} إلى{' '}
                  {data?.periods.weekly.previousEnd})
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-3.5">الموظف والقسم</th>
                      <th className="py-3 px-3.5">أيام التقييم</th>
                      <th className="py-3 px-3.5">حضور / غياب / إجازة / استئذان</th>
                      <th className="py-3 px-3.5">إجمالي (صح / خطأ)</th>
                      <th className="py-3 px-3.5">متوسط الأسبوع الحالي</th>
                      <th className="py-3 px-3.5">الأسبوع السابق</th>
                      <th className="py-3 px-3.5">المقارنة</th>
                      <th className="py-3 px-3.5">ملاحظة العدالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {(data?.weeklyRows || []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-[#6B4B3A]">
                          لا توجد بيانات أسبوعية للموظفين ضمن النطاق الحالي
                        </td>
                      </tr>
                    ) : (
                      (data?.weeklyRows || []).map((row) => (
                        <tr key={row.employee.id} className="hover:bg-[#FAF7F0]/60">
                          <td className="py-3 px-3.5">
                            <div className="font-bold text-[#3A1214]">{row.employee.fullName}</div>
                            <div className="text-[11px] text-[#6B4B3A]">
                              {row.employee.departmentName} · {row.employee.employeeCode}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 font-mono-num font-bold text-[#3A1214]">
                            {row.evaluatedDaysCount} يوم
                          </td>
                          <td className="py-3 px-3.5 font-mono-num text-[11px]">
                            <span className="text-emerald-800 font-bold">
                              {row.presentDaysCount} حضور
                            </span>
                            {' / '}
                            <span className="text-red-800">{row.absentDaysCount} غياب</span>
                            {' / '}
                            <span className="text-blue-800">{row.leaveDaysCount} إجازة</span>
                            {' / '}
                            <span className="text-purple-800">
                              {row.permissionDaysCount ?? 0} استئذان
                            </span>
                          </td>
                          <td className="py-3 px-3.5 font-mono-num text-[11px]">
                            <span className="text-emerald-800 font-bold">{row.totalCorrect} صح</span>
                            {' · '}
                            <span className="text-rose-800">{row.totalIncorrect} خطأ</span>
                          </td>
                          <td className="py-3 px-3.5 font-mono-num">
                            {row.averagePercentage !== null &&
                            row.averagePercentage !== undefined ? (
                              <div>
                                <span className="font-extrabold text-[#8E1422]">
                                  {row.averagePercentage}%
                                </span>{' '}
                                <span className="text-[11px] text-[#6B4B3A]">
                                  ({row.averagePoints}/6)
                                </span>
                                {row.ratingLabel && (
                                  <div className="text-[10px] font-bold text-[#4A200D]">
                                    {row.ratingLabel}
                                  </div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-3.5 font-mono-num text-[#6B4B3A]">
                            {row.previousAveragePercentage !== null &&
                            row.previousAveragePercentage !== undefined
                              ? `${row.previousAveragePercentage}% (${row.previousEvaluatedDaysCount} يوم)`
                              : '—'}
                          </td>
                          <td className="py-3 px-3.5">
                            {renderTrendBadge(
                              row.trendStatus,
                              row.deltaPercentage,
                              row.trendLabel
                            )}
                          </td>
                          <td className="py-3 px-3.5 text-[11px] text-[#5E3A24]">
                            {row.fairnessContext}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* MONTHLY TAB */}
          {periodTab === 'monthly' && (
            <div className="space-y-3">
              <div className="bg-[#FAF3E3] rounded-xl border border-[#E6C78B] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold text-[#3A1214]">
                  التقرير الشهري — 30 يومًا ({data?.periods.monthly.currentStart} إلى{' '}
                  {data?.periods.monthly.currentEnd})
                </span>
                <span className="text-[11px] text-[#6B4B3A] font-mono-num">
                  مقارنة بـ 30 يومًا سابقة ({data?.periods.monthly.previousStart} إلى{' '}
                  {data?.periods.monthly.previousEnd})
                </span>
              </div>

              {(data?.monthlyRows || []).length === 0 ? (
                <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-10 text-center text-xs text-[#6B4B3A]">
                  لا توجد بيانات شهرية ضمن الفلاتر المختارة
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {(data?.monthlyRows || []).map((row) => (
                    <div
                      key={row.employee.id}
                      className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-4 space-y-3 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2 border-b border-[#EFE0C0] pb-2.5">
                        <div>
                          <div className="text-sm font-extrabold text-[#3A1214]">
                            {row.employee.fullName}
                          </div>
                          <div className="text-[11px] text-[#6B4B3A]">
                            {row.employee.departmentName} ·{' '}
                            <span className="font-mono-num">{row.employee.employeeCode}</span> ·{' '}
                            {row.employee.fixedShift}
                          </div>
                        </div>

                        <div className="text-left">
                          <div className="text-lg font-extrabold font-mono-num text-[#8E1422]">
                            {row.averagePercentage !== null &&
                            row.averagePercentage !== undefined
                              ? `${row.averagePercentage}%`
                              : '—'}
                          </div>
                          {row.ratingLabel && (
                            <div className="text-[11px] font-bold text-[#4A200D]">
                              {row.ratingLabel}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
                        <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] p-2">
                          <div className="text-[#6B4B3A]">أيام التقييم</div>
                          <div className="font-mono-num font-extrabold text-[#3A1214] mt-0.5">
                            {row.evaluatedDaysCount} يوم
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] p-2">
                          <div className="text-[#6B4B3A]">الانتظام</div>
                          <div className="font-mono-num font-extrabold text-emerald-800 mt-0.5">
                            {row.attendanceRegularityPct !== null &&
                            row.attendanceRegularityPct !== undefined
                              ? `${row.attendanceRegularityPct}%`
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] p-2">
                          <div className="text-[#6B4B3A]">استئذان</div>
                          <div className="font-mono-num font-extrabold text-purple-800 mt-0.5">
                            {row.permissionDaysCount ?? 0} يوم
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] p-2">
                          <div className="text-[#6B4B3A]">الشهر السابق</div>
                          <div className="font-mono-num font-extrabold text-[#3A1214] mt-0.5">
                            {row.previousAveragePercentage !== null &&
                            row.previousAveragePercentage !== undefined
                              ? `${row.previousAveragePercentage}%`
                              : '—'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs pt-0.5">
                        <span className="text-[#6B4B3A]">التحسن مقارنة بالشهر السابق:</span>
                        {renderTrendBadge(row.trendStatus, row.deltaPercentage, row.trendLabel)}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] pt-1">
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-1">
                          <div className="font-extrabold text-emerald-900">أبرز نقاط القوة</div>
                          {row.strengths.length === 0 ? (
                            <div className="text-[#6B4B3A]">لا توجد بيانات كافية</div>
                          ) : (
                            row.strengths.map((s) => (
                              <div
                                key={s.criterionId}
                                className="flex items-center justify-between gap-1 text-emerald-800"
                              >
                                <span className="truncate">{s.title}</span>
                                <span className="font-mono-num font-bold shrink-0">
                                  {s.passRate}%
                                </span>
                              </div>
                            ))
                          )}
                        </div>

                        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 space-y-1">
                          <div className="font-extrabold text-amber-900">جوانب تحتاج إلى تطوير</div>
                          {row.improvementAreas.length === 0 ? (
                            <div className="text-emerald-800 font-semibold">
                              جميع المعايير بمستوى مرتفع
                            </div>
                          ) : (
                            row.improvementAreas.map((w) => (
                              <div
                                key={w.criterionId}
                                className="flex items-center justify-between gap-1 text-amber-900"
                              >
                                <span className="truncate">{w.title}</span>
                                <span className="font-mono-num font-bold shrink-0">
                                  {w.passRate}%
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Single Evaluation Breakdown Modal */}
      {detailEval && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3A1214] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-[#F7D070]">
                  تفاصيل التقييم اليومي — {detailEval.employeeName}
                </h3>
                <p className="text-[11px] text-[#FAF0DC]/85 font-mono-num">
                  {detailEval.evaluationNumber} · {detailEval.workDate} · {detailEval.departmentName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailEval(null)}
                className="p-1 text-[#FAF3E3]/80 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="rounded-lg border border-[#E6C78B] bg-[#FAF3E3] px-3 py-2 text-[11px] font-semibold text-[#4A200D]">
                حالة السجل: تقييم موظف مسجل مباشرة في النظام — لا يتطلب مسار اعتماد منفصل.
              </div>

              <div className="rounded-xl bg-[#FAF3E3] border border-[#E6C78B] p-3 grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-[11px] text-[#6B4B3A]">النقاط</div>
                  <div className="font-mono-num font-extrabold text-base text-[#3A1214]">
                    {detailEval.totalPoints} / 6
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#6B4B3A]">النسبة المئوية</div>
                  <div className="font-mono-num font-extrabold text-base text-[#8E1422]">
                    {detailEval.percentage}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#6B4B3A]">التصنيف</div>
                  <div className="font-extrabold text-sm text-[#3A1214] mt-0.5">
                    {detailEval.ratingLabel}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-[#EFE0C0] border border-[#E6DCC8] rounded-xl overflow-hidden">
                {detailEval.scores.map((s) => (
                  <div key={s.criterionId} className="p-3 bg-white space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#3A1214]">
                        {s.sortOrder}. {s.criterionTitle}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          s.passed
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-red-50 text-red-800 border border-red-200'
                        }`}
                      >
                        {s.passed ? 'صح (1)' : 'خطأ (0)'}
                      </span>
                    </div>
                    {!s.passed && s.reason && (
                      <div className="text-[11px] text-red-800">السبب: {s.reason}</div>
                    )}
                  </div>
                ))}
              </div>

              {(detailEval.generalNotes || detailEval.improvementSuggestion) && (
                <div className="rounded-xl border border-[#E6DCC8] bg-white p-3 space-y-1.5">
                  {detailEval.generalNotes && (
                    <div>
                      <strong>ملاحظات عامة:</strong> {detailEval.generalNotes}
                    </div>
                  )}
                  {detailEval.improvementSuggestion && (
                    <div>
                      <strong>إجراء تحسين مقترح:</strong> {detailEval.improvementSuggestion}
                    </div>
                  )}
                </div>
              )}

              {isExecutive && onCreateCorrectiveAction && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const ev = detailEval;
                      setDetailEval(null);
                      onCreateCorrectiveAction({
                        employeeEvaluationId: ev.id,
                        evaluationNumber: ev.evaluationNumber,
                        employeeName: ev.employeeName,
                        employeeCode: ev.employeeCode,
                        departmentId: ev.departmentId,
                        supervisorName: ev.supervisorName,
                        workDate: ev.workDate,
                        problemDescription:
                          ev.generalNotes ||
                          ev.improvementSuggestion ||
                          `إجراء تصحيحي لتقييم ${ev.employeeName} (${ev.evaluationNumber})`,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#C88A1E] bg-[#FDF6E7] px-3.5 py-2 text-xs font-bold text-[#4A200D] hover:bg-[#F9EBD0]"
                  >
                    <Wrench className="w-4 h-4 text-[#8E1422]" />
                    <span>إنشاء إجراء تصحيحي مرتبط بهذا التقييم</span>
                  </button>
                </div>
              )}

              {detailRevisions.length > 0 && (
                <div className="space-y-2">
                  <h4 className="font-extrabold text-[#3A1214]">
                    سجل التعديلات ({detailRevisions.length})
                  </h4>
                  {detailRevisions.map((rev) => (
                    <div
                      key={rev.id}
                      className="rounded-xl border border-[#E6C78B] bg-[#FAF7F0] p-3 space-y-1"
                    >
                      <div className="flex justify-between font-bold text-[#3A1214]">
                        <span>المعدّل: {rev.editedByName}</span>
                        <span className="font-mono-num text-[11px] text-[#6B4B3A]">
                          {rev.createdAt}
                        </span>
                      </div>
                      <div className="text-[11px]">السبب: {rev.editReason}</div>
                      <div className="text-[11px] font-mono-num text-[#8E1422]">
                        من {rev.oldTotalPoints}/6 ({rev.oldPercentage}%) إلى {rev.newTotalPoints}/6 (
                        {rev.newPercentage}%)
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
