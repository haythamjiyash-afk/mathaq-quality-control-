import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Eye,
  FileSpreadsheet,
  Filter,
  Info,
  Printer,
  Search,
  Wrench,
} from 'lucide-react';
import { round2 } from '../../shared/calculations';
import type {
  ApprovalLogEntry,
  AuthUser,
  Department,
  Employee,
  EmployeeAttendanceRecord,
  EmployeeAttendanceSummary,
  EmployeeEvaluation,
  EvaluationReport,
  SupervisorSummary,
  SystemSettings,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { exportReportsToExcel, SHIFT_AR } from '../lib/exportUtils';
import { PrintReportModal } from './PrintReportModal';
import { RatingLabel, ReportStatusLabel } from './ScoreBadge';

interface ScopedReportsUser extends AuthUser {
  assignedSections?: string[];
}

interface ReportsAnalyticsViewProps {
  user: ScopedReportsUser;
  onEditReport?: (reportId: number) => void;
  onCreateCorrectiveActionFromReport?: (report: EvaluationReport) => void;
}

type AnalyticsTab = 'daily' | 'weekly' | 'monthly' | 'supervisors' | 'list' | 'approvals';

interface AnalyticsSummaryPayload {
  targetDate: string;
  daily: {
    date: string;
    reports: Array<
      EvaluationReport & {
        evaluatedEmployeesCount?: number;
        evaluationsCount?: number;
        averagePoints?: number | null;
        attendance?: EmployeeAttendanceSummary;
      }
    >;
    averageScore: number | null;
    averagePercentage?: number | null;
    attendance?: EmployeeAttendanceSummary;
  };
  weekly: {
    startDate: string;
    endDate: string;
    previousStartDate: string;
    previousEndDate: string;
    totalEvaluations: number;
    previousTotalEvaluations: number;
    attendance?: EmployeeAttendanceSummary;
    departments: Array<{
      departmentId: number;
      departmentName: string;
      currentAverage: number | null;
      previousAverage: number | null;
      currentAveragePercentage?: number | null;
      previousAveragePercentage?: number | null;
      delta: number | null;
      deltaPercentage: number | null;
      trendStatus: 'improved' | 'declined' | 'stable' | 'no_data';
      trendLabel: string;
      evaluationsCount: number;
      evaluatedEmployeesCount?: number;
      previousEvaluationsCount: number;
      attendance?: EmployeeAttendanceSummary;
    }>;
    recurringIssues: Array<{
      departmentId?: number;
      departmentName: string;
      employeeName?: string;
      note: string;
      reportNumber: string;
      date: string;
    }>;
  };
  monthly: {
    startDate: string;
    endDate: string;
    previousStartDate: string;
    previousEndDate: string;
    totalEvaluations: number;
    approvedTotalEvaluations?: number;
    previousTotalEvaluations: number;
    attendance?: EmployeeAttendanceSummary;
    departments: Array<{
      departmentId: number;
      departmentName: string;
      evaluationsCount: number;
      evaluatedEmployeesCount?: number;
      approvedCount?: number;
      previousEvaluationsCount: number;
      averageScore: number | null;
      averagePercentage: number | null;
      averagePoints?: number | null;
      disciplineAverage?: number | null;
      currentAverage: number | null;
      previousAverage: number | null;
      delta: number | null;
      deltaPercentage: number | null;
      trendStatus: 'improved' | 'declined' | 'stable' | 'no_data';
      trendLabel: string;
      attendance?: EmployeeAttendanceSummary;
    }>;
    recommendations: Array<{
      departmentId?: number;
      departmentName: string;
      employeeName?: string;
      suggestion: string;
      reportNumber?: string;
      date: string;
    }>;
  };
  supervisors: Array<{
    supervisorId: number;
    supervisorName: string;
    assignedDepartmentsCount?: number;
    assignedDepartmentNames: string[];
    evaluationsSubmittedCount: number;
    evaluatedEmployeesCount?: number;
    activeMonitoringDaysCount: number;
    approvedReportsCount: number;
    departmentsAverageScore: number | null;
    departmentsAveragePercentage: number | null;
    attendance?: EmployeeAttendanceSummary;
    lastSubmissionDate: string | null;
  }>;
}

interface EmployeeReportsSnapshot {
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
    averagePoints: number | null;
    averagePercentage: number | null;
    previousAveragePercentage: number | null;
    deltaPercentage: number | null;
    trendStatus: 'improved' | 'declined' | 'stable' | 'no_data';
    trendLabel: string;
    ratingLabel: string | null;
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

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  user: ScopedReportsUser,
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

function hasNumeric(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function AttendanceSummaryBar({
  title,
  att,
}: {
  title: string;
  att?: EmployeeAttendanceSummary | null;
}) {
  if (!att) return null;
  return (
    <div className="bg-[#FAF7F0] rounded-xl border border-[#E6DCC8] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
      <div className="font-bold text-[#3B1E10]">{title}</div>
      <div className="flex flex-wrap items-center gap-3 font-mono-num">
        <span className="text-emerald-800 font-semibold">حضور: {att.presentDaysCount}</span>
        <span className="text-[#9E1B2B] font-semibold">غياب: {att.absentDaysCount}</span>
        <span className="text-blue-800 font-semibold">إجازة: {att.leaveDaysCount}</span>
        <span className="text-amber-800 font-semibold">استئذان: {att.permissionDaysCount}</span>
        <span className="rounded-md bg-white border border-[#E6DCC8] px-2.5 py-0.5 font-bold text-[#3B1E10]">
          انتظام:{' '}
          {hasNumeric(att.attendanceRegularityPercentage)
            ? `${att.attendanceRegularityPercentage.toFixed(1)}%`
            : '—'}
        </span>
      </div>
    </div>
  );
}

export const ReportsAnalyticsView: React.FC<ReportsAnalyticsViewProps> = ({
  user,
  onCreateCorrectiveActionFromReport,
}) => {
  const isExecutive = user.role === 'admin' || user.role === 'production_manager';

  const [activeTab, setActiveTab] = useState<AnalyticsTab>('daily');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorSummary[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);

  const [analyticsDate, setAnalyticsDate] = useState(() => toLocalDateStr(new Date()));
  const [analyticsFilterDeptId, setAnalyticsFilterDeptId] = useState<string>('');
  const [analytics, setAnalytics] = useState<AnalyticsSummaryPayload | null>(null);
  const [empSnapshot, setEmpSnapshot] = useState<EmployeeReportsSnapshot | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);

  // Legacy Read-Only Historical Archive state (/api/reports & /api/approval-logs)
  const [archiveReports, setArchiveReports] = useState<EvaluationReport[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [status, setStatus] = useState('');
  const [ratingLabel, setRatingLabel] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [selectedArchiveReport, setSelectedArchiveReport] = useState<EvaluationReport | null>(null);
  const [printReport, setPrintReport] = useState<EvaluationReport | null>(null);

  const [approvalLogs, setApprovalLogs] = useState<ApprovalLogEntry[]>([]);
  const [approvalMethodFilter, setApprovalMethodFilter] = useState('');
  const [approvalStatusFilter, setApprovalStatusFilter] = useState('');
  const [approvalSearch, setApprovalSearch] = useState('');
  const [approvalLogsLoading, setApprovalLogsLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const loadMetadata = async () => {
    try {
      const [deptRes, supRes, setRes] = await Promise.allSettled([
        apiRequest<{ departments?: Department[] }>('/api/departments'),
        apiRequest<{ supervisors?: SupervisorSummary[] }>('/api/supervisors'),
        apiRequest<{ settings?: SystemSettings | null }>('/api/settings'),
      ]);
      if (deptRes.status === 'fulfilled') {
        setDepartments(
          Array.isArray(deptRes.value?.departments) ? deptRes.value.departments : []
        );
      }
      if (supRes.status === 'fulfilled') {
        setSupervisors(
          Array.isArray(supRes.value?.supervisors) ? supRes.value.supervisors : []
        );
      }
      if (setRes.status === 'fulfilled') {
        setSettings(setRes.value?.settings ?? null);
      }
    } catch {
      // handled gracefully
    }
  };

  const loadAnalytics = async () => {
    setAnalyticsLoading(true);
    setError(null);
    try {
      const summaryQs = new URLSearchParams({ date: analyticsDate });
      if (analyticsFilterDeptId) summaryQs.set('departmentId', analyticsFilterDeptId);

      const empQs = new URLSearchParams({
        date: analyticsDate,
        departmentId: analyticsFilterDeptId || 'all',
        employeeId: 'all',
      });

      const [summaryRes, empRes] = await Promise.allSettled([
        apiRequest<AnalyticsSummaryPayload>(`/api/analytics/summary?${summaryQs.toString()}`),
        apiRequest<EmployeeReportsSnapshot>(`/api/employee-reports?${empQs.toString()}`),
      ]);

      if (summaryRes.status === 'fulfilled') {
        setAnalytics(summaryRes.value);
      } else {
        setAnalytics(null);
        setError(summaryRes.reason?.message || 'تعذر تحميل ملخص التحليلات التشغيلية');
      }

      if (empRes.status === 'fulfilled') {
        setEmpSnapshot(empRes.value);
      } else {
        setEmpSnapshot(null);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل التقارير والتحليلات');
    } finally {
      setAnalyticsLoading(false);
    }
  };

  const loadArchiveReports = async () => {
    setArchiveLoading(true);
    try {
      const qs = new URLSearchParams();
      if (departmentId) qs.set('departmentId', departmentId);
      if (isExecutive && supervisorId) qs.set('supervisorId', supervisorId);
      if (status) qs.set('status', status);
      if (ratingLabel) qs.set('ratingLabel', ratingLabel);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiRequest<{ reports?: EvaluationReport[] }>(
        `/api/reports?${qs.toString()}`
      );
      setArchiveReports(Array.isArray(res?.reports) ? res.reports : []);
    } catch {
      setArchiveReports([]);
    } finally {
      setArchiveLoading(false);
    }
  };

  const loadApprovalLogs = async () => {
    setApprovalLogsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (approvalMethodFilter) qs.set('method', approvalMethodFilter);
      if (approvalStatusFilter) qs.set('status', approvalStatusFilter);
      if (approvalSearch.trim()) qs.set('search', approvalSearch.trim());
      const res = await apiRequest<{ logs?: ApprovalLogEntry[] }>(
        `/api/approval-logs?${qs.toString()}`
      );
      const rawLogs = Array.isArray(res?.logs) ? res.logs : [];
      setApprovalLogs(
        isExecutive
          ? rawLogs
          : rawLogs.filter((l) => isDepartmentAllowed(user, l.departmentName, l.departmentId))
      );
    } catch {
      setApprovalLogs([]);
    } finally {
      setApprovalLogsLoading(false);
    }
  };

  useEffect(() => {
    loadMetadata();
  }, []);

  useEffect(() => {
    if (!isExecutive && activeTab === 'supervisors') {
      setActiveTab('daily');
    }
  }, [isExecutive, activeTab]);

  useEffect(() => {
    loadAnalytics();
  }, [analyticsDate, analyticsFilterDeptId]);

  useEffect(() => {
    if (activeTab === 'list') {
      loadArchiveReports();
    }
  }, [activeTab, departmentId, supervisorId, status, ratingLabel, fromDate, toDate, isExecutive]);

  useEffect(() => {
    if (activeTab === 'approvals') {
      loadApprovalLogs();
    }
  }, [activeTab, approvalMethodFilter, approvalStatusFilter]);

  const allowedDepartments = useMemo(() => {
    if (isExecutive) return departments;
    return departments.filter((d) => isDepartmentAllowed(user, d.name, d.id));
  }, [departments, user, isExecutive]);

  const scopedArchiveReports = useMemo(() => {
    const baseList = isExecutive
      ? archiveReports
      : archiveReports.filter((r) =>
          isDepartmentAllowed(user, r.departmentName, r.departmentId)
        );
    if (!search.trim()) return baseList;
    const q = search.trim().toLowerCase();
    return baseList.filter(
      (r) =>
        (r.reportNumber || '').toLowerCase().includes(q) ||
        (r.departmentName || '').toLowerCase().includes(q) ||
        (r.supervisorName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
    );
  }, [archiveReports, user, search, isExecutive]);

  const scopedAnalytics = useMemo<AnalyticsSummaryPayload | null>(() => {
    if (!analytics) return null;
    if (isExecutive) return analytics;

    const dailyReports = (analytics.daily.reports || []).filter((r) =>
      isDepartmentAllowed(user, r.departmentName, r.departmentId)
    );
    const weeklyDepts = (analytics.weekly.departments || []).filter((d) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const monthlyDepts = (analytics.monthly.departments || []).filter((d) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );

    return {
      ...analytics,
      daily: {
        ...analytics.daily,
        reports: dailyReports,
      },
      weekly: {
        ...analytics.weekly,
        departments: weeklyDepts,
        recurringIssues: (analytics.weekly.recurringIssues || []).filter((issue) =>
          isDepartmentAllowed(user, issue.departmentName, issue.departmentId)
        ),
      },
      monthly: {
        ...analytics.monthly,
        departments: monthlyDepts,
        recommendations: (analytics.monthly.recommendations || []).filter((rec) =>
          isDepartmentAllowed(user, rec.departmentName, rec.departmentId)
        ),
      },
      supervisors: [],
    };
  }, [analytics, user, isExecutive]);

  const openArchiveDetails = async (id: number) => {
    const localMatch = scopedArchiveReports.find((r) => r.id === id) || null;
    try {
      const res = await apiRequest<{ report?: EvaluationReport }>(`/api/reports/${id}`);
      if (res?.report) {
        setSelectedArchiveReport(res.report);
      } else if (localMatch) {
        setSelectedArchiveReport(localMatch);
      }
    } catch {
      if (localMatch) {
        setSelectedArchiveReport(localMatch);
      } else {
        setError('تعذر فتح تفاصيل السجل الأرشيفي');
      }
    }
  };

  const availableTabs: Array<{ id: AnalyticsTab; label: string }> = [
    { id: 'daily', label: 'التقرير اليومي' },
    { id: 'weekly', label: 'التقرير الأسبوعي' },
    { id: 'monthly', label: 'التقرير الشهري' },
  ];
  if (isExecutive) {
    availableTabs.push({ id: 'supervisors', label: 'تقرير أداء المشرفين' });
  }
  availableTabs.push(
    { id: 'list', label: 'أرشيف تقييمات الأقسام (قديم)' },
    { id: 'approvals', label: 'أرشيف الاعتماد التاريخي' }
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            التقارير والتحليلات التشغيلية
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {isExecutive
              ? 'تقارير الأداء اليومية والأسبوعية والشهرية المحتسبة تلقائياً من تقييمات الموظفين، مع أرشيف تقييمات الأقسام السابقة للقراءة فقط'
              : 'استعراض التقارير والتحليلات الخاصة بالأقسام المسندة إلى حسابك فقط'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          {activeTab === 'list' && (
            <button
              type="button"
              onClick={() => exportReportsToExcel(scopedArchiveReports)}
              disabled={scopedArchiveReports.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-[#C88A1E]" />
              <span>تصدير الأرشيف Excel</span>
            </button>
          )}

          {isExecutive && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-[#6B4B3A]" />
              <span>طباعة / PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print flex flex-wrap gap-1.5 p-1.5 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8]">
        {availableTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white text-[#9E1B2B] shadow-sm border border-[#E6DCC8]'
                : 'text-[#6B4B3A] hover:text-[#3B1E10]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Shared Date & Department Picker for Analytics Tabs */}
      {(activeTab === 'daily' ||
        activeTab === 'weekly' ||
        activeTab === 'monthly' ||
        activeTab === 'supervisors') && (
        <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-2">
              <label className="font-semibold text-[#4A200D]">تاريخ المرجع:</label>
              <input
                type="date"
                value={analyticsDate}
                onChange={(e) => setAnalyticsDate(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            {activeTab !== 'supervisors' && (
              <div className="flex items-center gap-2">
                <label className="font-semibold text-[#4A200D]">تصفية القسم:</label>
                <select
                  value={analyticsFilterDeptId}
                  onChange={(e) => setAnalyticsFilterDeptId(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
                >
                  <option value="">
                    {isExecutive ? 'جميع الأقسام' : 'أقسامي المخصصة'}
                  </option>
                  {allowedDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="text-[11px] font-semibold text-[#5E3A24] flex items-center gap-1.5 bg-[#FAF3E3] border border-[#E6C78B] rounded-lg px-3 py-1.5">
            <Info className="w-3.5 h-3.5 text-[#8E1422] shrink-0" />
            <span>
              المصدر: تقييمات الموظفين اليومية المعتمدة في السجل الفعلي — الغياب والإجازة والاستئذان
              مستبعدة من المتوسطات
            </span>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B]">
          {error}
        </div>
      )}

      {/* TAB: Daily Report */}
      {activeTab === 'daily' && (
        <div className="space-y-4">
          {analyticsLoading && !scopedAnalytics ? (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-8 text-center text-xs text-[#6B4B3A]">
              جاري تحميل التقرير اليومي...
            </div>
          ) : (
            <>
              <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#3B1E10]">
                      التقرير اليومي للتشغيل ({scopedAnalytics?.daily.date || analyticsDate})
                    </h2>
                    <p className="text-xs text-[#6B4B3A]">
                      متوسط أداء اليوم:{' '}
                      <strong className="font-mono-num text-[#9E1B2B]">
                        {hasNumeric(scopedAnalytics?.daily.averageScore)
                          ? `${scopedAnalytics!.daily.averageScore!.toFixed(2)} / 10 (${Number(
                              scopedAnalytics?.daily.averagePercentage ?? 0
                            ).toFixed(1)}%)`
                          : '—'}
                      </strong>{' '}
                      · الأقسام المقيّمة:{' '}
                      <strong className="font-mono-num text-[#3B1E10]">
                        {scopedAnalytics?.daily.reports.length ?? 0}
                      </strong>
                    </p>
                  </div>
                </div>
                <AttendanceSummaryBar
                  title="ملخص الحضور اليومي للموظفين"
                  att={scopedAnalytics?.daily.attendance}
                />
              </div>

              {/* Department breakdown aggregated from employees */}
              <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
                <div className="px-4 py-3 bg-[#FAF7F0] border-b border-[#E6DCC8] text-xs font-bold text-[#3B1E10]">
                  ملخص الأقسام اليومي (محتسب من تقييمات الموظفين)
                </div>
                {!scopedAnalytics || scopedAnalytics.daily.reports.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#6B4B3A]">
                    لا توجد تقييمات موظفين فعلية بتاريخ {analyticsDate}.
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2ECE0]">
                    {scopedAnalytics.daily.reports.map((r) => (
                      <div
                        key={`${r.reportNumber}-${r.departmentId}`}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-bold text-[#3B1E10]">
                              {r.reportNumber}
                            </span>
                            <span className="font-bold text-[#9E1B2B]">{r.departmentName}</span>
                            <span className="text-[#D8CBB3]">·</span>
                            <span className="text-[#6B4B3A]">
                              المشرف: {r.supervisorName} ·{' '}
                              <span className="font-mono-num">
                                {r.evaluatedEmployeesCount ?? r.evaluationsCount ?? 0} موظف مقيّم
                              </span>
                            </span>
                          </div>
                          {r.notes && <p className="text-[#4A200D]">{r.notes}</p>}
                          {r.attendance && (
                            <div className="text-[11px] text-[#6B4B3A] font-mono-num">
                              حضور: {r.attendance.presentDaysCount} · غياب:{' '}
                              {r.attendance.absentDaysCount} · إجازة: {r.attendance.leaveDaysCount}{' '}
                              · استئذان: {r.attendance.permissionDaysCount}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono-num font-bold text-sm text-[#3B1E10] whitespace-nowrap">
                            {hasNumeric(r.overallScore)
                              ? `${r.overallScore.toFixed(2)} / 10 (${Number(
                                  r.overallPercentage ?? 0
                                ).toFixed(0)}%)`
                              : '—'}
                          </span>
                          <RatingLabel label={r.ratingLabel} color={r.ratingColor} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Employee-level Daily Details */}
              {empSnapshot && (
                <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
                  <div className="px-4 py-3 bg-[#FAF7F0] border-b border-[#E6DCC8] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#3B1E10]">
                      تفاصيل تقييمات وحضور الموظفين اليومية ({empSnapshot.dailyRows.length})
                    </span>
                    <span className="text-[11px] text-[#6B4B3A] font-mono-num">
                      تقييمات منجزة: {empSnapshot.summary.dailyEvaluatedCount} · غائب/إجازة:{' '}
                      {empSnapshot.summary.dailyAbsentOrLeaveCount} · استئذان:{' '}
                      {empSnapshot.summary.dailyPermissionCount ?? 0}
                    </span>
                  </div>
                  {empSnapshot.dailyRows.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#6B4B3A]">
                      لا يوجد موظفون ضمن النطاق المحدد.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                          <tr>
                            <th className="py-2.5 px-3.5">الموظف</th>
                            <th className="py-2.5 px-3.5">القسم (وقت التقييم)</th>
                            <th className="py-2.5 px-3.5">الحضور</th>
                            <th className="py-2.5 px-3.5 text-center">النقاط</th>
                            <th className="py-2.5 px-3.5 text-center">النسبة والتصنيف</th>
                            <th className="py-2.5 px-3.5">الملاحظات</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F2ECE0]">
                          {empSnapshot.dailyRows.map((row) => (
                            <tr key={row.employee.id} className="hover:bg-[#FAF7F0]/60">
                              <td className="py-2.5 px-3.5">
                                <div className="font-bold text-[#3B1E10]">
                                  {row.employee.fullName}
                                </div>
                                <div className="text-[10px] font-mono-num text-[#6B4B3A]">
                                  {row.employee.employeeCode}
                                </div>
                              </td>
                              <td className="py-2.5 px-3.5 text-[#4A200D]">
                                {row.evaluation?.departmentName || row.employee.departmentName}
                              </td>
                              <td className="py-2.5 px-3.5">
                                {row.attendance ? (
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold border ${
                                      row.attendance.attendanceStatus === 'present'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    {ATTENDANCE_LABELS[row.attendance.attendanceStatus] ||
                                      row.attendance.attendanceStatus}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[#8E6A52]">لم يُسجل</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3.5 text-center font-mono-num font-bold text-[#3B1E10]">
                                {row.evaluation ? `${row.evaluation.totalPoints} / 6` : '—'}
                              </td>
                              <td className="py-2.5 px-3.5 text-center font-mono-num">
                                {row.evaluation ? (
                                  <span className="font-bold text-[#9E1B2B]">
                                    {row.evaluation.percentage}% · {row.evaluation.ratingLabel}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[#8E6A52]">مستبعد</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3.5 text-[#6B4B3A] max-w-xs truncate">
                                {row.evaluation?.generalNotes ||
                                  row.attendance?.absenceReason ||
                                  '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB: Weekly Report */}
      {activeTab === 'weekly' && (
        <div className="space-y-4">
          {analyticsLoading && !scopedAnalytics ? (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-8 text-center text-xs text-[#6B4B3A]">
              جاري تحميل التقرير الأسبوعي...
            </div>
          ) : (
            <>
              <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
                <div>
                  <h2 className="text-sm font-bold text-[#3B1E10]">
                    التقرير الأسبوعي ({scopedAnalytics?.weekly.startDate} إلى{' '}
                    {scopedAnalytics?.targetDate})
                  </h2>
                  <p className="text-xs text-[#6B4B3A] mt-0.5">
                    مقارنة أداء الأقسام من تقييمات الموظفين خلال الأسبوع الحالي (
                    {scopedAnalytics?.weekly.totalEvaluations ?? 0} تقييم فعلي) مقارنة بالأسبوع
                    السابق ({scopedAnalytics?.weekly.previousStartDate} إلى{' '}
                    {scopedAnalytics?.weekly.previousEndDate} ·{' '}
                    {scopedAnalytics?.weekly.previousTotalEvaluations ?? 0} تقييم)
                  </p>
                </div>
                <AttendanceSummaryBar
                  title="ملخص الحضور الأسبوعي"
                  att={scopedAnalytics?.weekly.attendance}
                />
              </div>

              <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">القسم</th>
                      <th className="py-3 px-4 font-semibold text-center">الموظفون / التقييمات</th>
                      <th className="py-3 px-4 font-semibold text-center">انتظام الحضور</th>
                      <th className="py-3 px-4 font-semibold text-center">متوسط الأسبوع الحالي</th>
                      <th className="py-3 px-4 font-semibold text-center">متوسط الأسبوع السابق</th>
                      <th className="py-3 px-4 font-semibold text-center">التغير (التحسن/التراجع)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {(scopedAnalytics?.weekly.departments || []).map((d) => {
                      const hasCur = hasNumeric(d.currentAverage);
                      const hasPrev = hasNumeric(d.previousAverage);
                      const hasCmp = hasCur && hasPrev && hasNumeric(d.delta);
                      const deltaNum = hasCmp ? Number(d.delta) : 0;
                      const deltaPct = hasCmp
                        ? Number(
                            hasNumeric(d.deltaPercentage)
                              ? d.deltaPercentage
                              : round2(deltaNum * 10)
                          )
                        : 0;
                      return (
                        <tr
                          key={d.departmentId || d.departmentName}
                          className="hover:bg-[#FAF7F0]/60"
                        >
                          <td className="py-3 px-4 font-semibold text-[#2A150B]">
                            {d.departmentName}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                            {d.evaluatedEmployeesCount ?? 0} موظف · {d.evaluationsCount} تقييم
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                            {hasNumeric(d.attendance?.attendanceRegularityPercentage)
                              ? `${d.attendance!.attendanceRegularityPercentage!.toFixed(1)}%`
                              : '—'}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                            {hasCur ? (
                              `${Number(d.currentAverage).toFixed(2)} / 10 (${Number(
                                d.currentAveragePercentage ?? Number(d.currentAverage) * 10
                              ).toFixed(1)}%)`
                            ) : (
                              <span className="text-[#8E6A52] font-normal">
                                لا توجد تقييمات فعلية
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num text-[#6B4B3A] whitespace-nowrap">
                            {hasPrev ? (
                              `${Number(d.previousAverage).toFixed(2)} / 10`
                            ) : (
                              <span className="text-[#8E6A52] font-normal">
                                لا توجد بيانات مقارنة
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {hasCmp ? (
                              deltaNum > 0 ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold font-mono-num">
                                  <span>تحسن</span>
                                  <span>
                                    +{deltaNum.toFixed(2)} / 10 (+{deltaPct.toFixed(1)}%)
                                  </span>
                                </span>
                              ) : deltaNum < 0 ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#9E1B2B]/10 border border-[#9E1B2B]/25 text-[#9E1B2B] font-semibold font-mono-num">
                                  <span>تراجع</span>
                                  <span>
                                    {deltaNum.toFixed(2)} / 10 ({deltaPct.toFixed(1)}%)
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FAF7F0] border border-[#E6DCC8] text-[#6B4B3A] font-semibold font-mono-num">
                                  <span>ثابت</span>
                                  <span>0.00 / 10 (0.0%)</span>
                                </span>
                              )
                            ) : (
                              <span className="text-[#8E6A52] font-normal">
                                لا توجد بيانات مقارنة
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Employee-level Weekly Comparison */}
              {empSnapshot && empSnapshot.weeklyRows.length > 0 && (
                <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
                  <div className="px-4 py-3 bg-[#FAF7F0] border-b border-[#E6DCC8] text-xs font-bold text-[#3B1E10]">
                    مقارنة أداء الموظفين الأسبوعية (مع مراعاة أيام الحضور الفعلية)
                  </div>
                  <table className="w-full text-right text-xs">
                    <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                      <tr>
                        <th className="py-2.5 px-3.5">الموظف والقسم</th>
                        <th className="py-2.5 px-3.5 text-center">أيام التقييم</th>
                        <th className="py-2.5 px-3.5 text-center">
                          حضور / غياب / إجازة / استئذان
                        </th>
                        <th className="py-2.5 px-3.5 text-center">الأسبوع الحالي</th>
                        <th className="py-2.5 px-3.5 text-center">الأسبوع السابق</th>
                        <th className="py-2.5 px-3.5">سياق العدالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2ECE0]">
                      {empSnapshot.weeklyRows.map((r) => (
                        <tr key={r.employee.id} className="hover:bg-[#FAF7F0]/60">
                          <td className="py-2.5 px-3.5">
                            <div className="font-bold text-[#3B1E10]">{r.employee.fullName}</div>
                            <div className="text-[11px] text-[#6B4B3A]">
                              {r.employee.departmentName}
                            </div>
                          </td>
                          <td className="py-2.5 px-3.5 text-center font-mono-num">
                            {r.evaluatedDaysCount} يوم
                          </td>
                          <td className="py-2.5 px-3.5 text-center font-mono-num text-[11px]">
                            {r.presentDaysCount} / {r.absentDaysCount} / {r.leaveDaysCount} /{' '}
                            {r.permissionDaysCount ?? 0}
                          </td>
                          <td className="py-2.5 px-3.5 text-center font-mono-num font-bold text-[#9E1B2B]">
                            {hasNumeric(r.averagePercentage) ? `${r.averagePercentage}%` : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-center font-mono-num text-[#6B4B3A]">
                            {hasNumeric(r.previousAveragePercentage)
                              ? `${r.previousAveragePercentage}%`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-[11px] text-[#5E3A24]">
                            {r.fairnessContext}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {(scopedAnalytics?.weekly.recurringIssues || []).length > 0 && (
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-2 shadow-xs">
                  <h3 className="text-sm font-bold text-[#3B1E10]">
                    المشكلات والملاحظات المسجلة خلال الأسبوع
                  </h3>
                  <div className="divide-y divide-[#F2ECE0] text-xs">
                    {scopedAnalytics!.weekly.recurringIssues.map((issue, idx) => (
                      <div
                        key={idx}
                        className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <div>
                          <strong className="text-[#3B1E10] ml-2">{issue.departmentName}</strong>
                          {issue.employeeName && (
                            <span className="text-[#9E1B2B] font-semibold ml-1.5">
                              ({issue.employeeName})
                            </span>
                          )}
                          <span className="text-[#4A200D]">: {issue.note}</span>
                        </div>
                        <span className="font-mono-num text-[#8E6A52] shrink-0">
                          {issue.reportNumber} · {issue.date}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB: Monthly Report */}
      {activeTab === 'monthly' && (
        <div className="space-y-4">
          {analyticsLoading && !scopedAnalytics ? (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-8 text-center text-xs text-[#6B4B3A]">
              جاري تحميل التقرير الشهري...
            </div>
          ) : (
            <>
              <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
                <div>
                  <h2 className="text-sm font-bold text-[#3B1E10]">
                    التقرير الشهري الشامل ({scopedAnalytics?.monthly.startDate} إلى{' '}
                    {scopedAnalytics?.targetDate})
                  </h2>
                  <p className="text-xs text-[#6B4B3A] mt-0.5">
                    إجمالي تقييمات الموظفين خلال 30 يومًا:{' '}
                    <strong className="font-mono-num text-[#3B1E10]">
                      {scopedAnalytics?.monthly.totalEvaluations ?? 0}
                    </strong>{' '}
                    · مقارنة بـ 30 يومًا سابقة ({scopedAnalytics?.monthly.previousStartDate} إلى{' '}
                    {scopedAnalytics?.monthly.previousEndDate} ·{' '}
                    <strong className="font-mono-num text-[#3B1E10]">
                      {scopedAnalytics?.monthly.previousTotalEvaluations ?? 0}
                    </strong>{' '}
                    تقييم)
                  </p>
                </div>
                <AttendanceSummaryBar
                  title="ملخص الحضور الشهري"
                  att={scopedAnalytics?.monthly.attendance}
                />
              </div>

              <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">القسم</th>
                      <th className="py-3 px-4 font-semibold text-center">الموظفون / التقييمات</th>
                      <th className="py-3 px-4 font-semibold text-center">انتظام الحضور</th>
                      <th className="py-3 px-4 font-semibold text-center">متوسط الأداء العام</th>
                      <th className="py-3 px-4 font-semibold text-center">النسبة المئوية</th>
                      <th className="py-3 px-4 font-semibold text-center">متوسط الشهر السابق</th>
                      <th className="py-3 px-4 font-semibold text-center">التغير (التحسن/التراجع)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {(scopedAnalytics?.monthly.departments || []).map((d) => {
                      const hasCur = hasNumeric(d.averageScore);
                      const hasPrev = hasNumeric(d.previousAverage);
                      const hasCmp = hasCur && hasPrev && hasNumeric(d.delta);
                      const deltaNum = hasCmp ? Number(d.delta) : 0;
                      const deltaPct = hasCmp
                        ? Number(
                            hasNumeric(d.deltaPercentage)
                              ? d.deltaPercentage
                              : round2(deltaNum * 10)
                          )
                        : 0;
                      return (
                        <tr
                          key={d.departmentId || d.departmentName}
                          className="hover:bg-[#FAF7F0]/60"
                        >
                          <td className="py-3 px-4 font-semibold text-[#2A150B]">
                            {d.departmentName}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                            {d.evaluatedEmployeesCount ?? 0} موظف · {d.evaluationsCount} تقييم
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                            {hasNumeric(d.attendance?.attendanceRegularityPercentage)
                              ? `${d.attendance!.attendanceRegularityPercentage!.toFixed(1)}%`
                              : '—'}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                            {hasCur ? (
                              `${Number(d.averageScore).toFixed(2)} / 10`
                            ) : (
                              <span className="text-[#8E6A52] font-normal">
                                لا توجد تقييمات فعلية
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                            {hasNumeric(d.averagePercentage)
                              ? `${Number(d.averagePercentage).toFixed(1)}%`
                              : '—'}
                          </td>
                          <td className="py-3 px-4 text-center font-mono-num text-[#6B4B3A] whitespace-nowrap">
                            {hasPrev ? (
                              `${Number(d.previousAverage).toFixed(2)} / 10`
                            ) : (
                              <span className="text-[#8E6A52] font-normal">
                                لا توجد بيانات مقارنة
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {hasCmp ? (
                              deltaNum > 0 ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold font-mono-num">
                                  <span>تحسن</span>
                                  <span>
                                    +{deltaNum.toFixed(2)} / 10 (+{deltaPct.toFixed(1)}%)
                                  </span>
                                </span>
                              ) : deltaNum < 0 ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#9E1B2B]/10 border border-[#9E1B2B]/25 text-[#9E1B2B] font-semibold font-mono-num">
                                  <span>تراجع</span>
                                  <span>
                                    {deltaNum.toFixed(2)} / 10 ({deltaPct.toFixed(1)}%)
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FAF7F0] border border-[#E6DCC8] text-[#6B4B3A] font-semibold font-mono-num">
                                  <span>ثابت</span>
                                  <span>0.00 / 10 (0.0%)</span>
                                </span>
                              )
                            ) : (
                              <span className="text-[#8E6A52] font-normal">
                                لا توجد بيانات مقارنة
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(scopedAnalytics?.monthly.recommendations || []).length > 0 && (
                <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-2 shadow-xs">
                  <h3 className="text-sm font-bold text-[#3B1E10]">
                    التوصيات والمقترحات التطويرية الشهرية
                  </h3>
                  <div className="divide-y divide-[#F2ECE0] text-xs">
                    {scopedAnalytics!.monthly.recommendations.map((rec, idx) => (
                      <div
                        key={idx}
                        className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <div>
                          <strong className="text-[#3B1E10] ml-2">{rec.departmentName}</strong>
                          {rec.employeeName && (
                            <span className="text-[#9E1B2B] font-semibold ml-1.5">
                              ({rec.employeeName})
                            </span>
                          )}
                          <span className="text-[#4A200D]">: {rec.suggestion}</span>
                        </div>
                        <span className="font-mono-num text-[#8E6A52] shrink-0">{rec.date}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB: Supervisor Performance Report (Executive Only) */}
      {activeTab === 'supervisors' && isExecutive && (
        <div className="space-y-4">
          <div className="bg-[#FDF6E7] border border-[#C88A1E]/40 rounded-xl p-4 text-xs text-[#4A200D]">
            <strong className="text-[#9E1B2B]">ملاحظة منهجية:</strong> يُحتسب أداء المشرف هنا من
            تقييمات الموظفين المسجلة في الأقسام المسندة إليه (30 يوماً)، مع فصل مؤشرات المتابعة
            والالتزام بالحضور عن درجات جودة الأداء.
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">اسم المشرف</th>
                  <th className="py-3 px-4 font-semibold">الأقسام المسندة</th>
                  <th className="py-3 px-4 font-semibold text-center">الموظفون المقيّمون</th>
                  <th className="py-3 px-4 font-semibold text-center">تقييمات منفذة</th>
                  <th className="py-3 px-4 font-semibold text-center">أيام نشطة</th>
                  <th className="py-3 px-4 font-semibold text-center">انتظام الحضور</th>
                  <th className="py-3 px-4 font-semibold text-center">
                    متوسط أداء الأقسام التابعة
                  </th>
                  <th className="py-3 px-4 font-semibold">آخر تقييم</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {(scopedAnalytics?.supervisors || []).map((s) => (
                  <tr key={s.supervisorId} className="hover:bg-[#FAF7F0]/60">
                    <td className="py-3 px-4 font-bold text-[#3B1E10] whitespace-nowrap">
                      {s.supervisorName}
                    </td>
                    <td className="py-3 px-4 text-[#6B4B3A] max-w-xs">
                      {(Array.isArray(s.assignedDepartmentNames)
                        ? s.assignedDepartmentNames
                        : []
                      ).join('، ') || '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-semibold text-[#3B1E10] whitespace-nowrap">
                      {s.evaluatedEmployeesCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#9E1B2B] whitespace-nowrap">
                      {s.evaluationsSubmittedCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#4A200D] whitespace-nowrap">
                      {s.activeMonitoringDaysCount ?? 0} يوم
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#4A200D] whitespace-nowrap">
                      {hasNumeric(s.attendance?.attendanceRegularityPercentage)
                        ? `${s.attendance!.attendanceRegularityPercentage!.toFixed(1)}%`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                      {hasNumeric(s.departmentsAverageScore)
                        ? `${Number(s.departmentsAverageScore).toFixed(2)} / 10 (${Number(
                            s.departmentsAveragePercentage ?? 0
                          ).toFixed(0)}%)`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                      {s.lastSubmissionDate || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: Legacy Department Reports Archive (Read-Only) */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#C88A1E]/45 bg-[#FDF6E7] px-4 py-3 flex items-start gap-2.5 text-xs text-[#4A200D]">
            <Archive className="w-4 h-4 text-[#8E1422] shrink-0 mt-0.5" />
            <div>
              <strong className="text-[#8E1422]">أرشيف تاريخي للقراءة فقط:</strong> يضم هذا السجل
              تقارير تقييم الأقسام القديمة لأغراض المرجع والطباعة والتصدير التاريخي فقط، ولا يُحتسب
              ضمن مؤشرات الأداء أو التحليلات الحالية المعتمدة على تقييمات الموظفين.
            </div>
          </div>

          <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-bold text-[#4A200D]">
              <Filter className="w-4 h-4 text-[#9E1B2B]" />
              <span>تصفية الأرشيف والبحث</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadArchiveReports()}
                  placeholder="بحث برقم التقرير أو القسم أو الملاحظات..."
                  className="w-full rounded-lg border border-[#D8CBB3] pr-9 pl-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
                <Search className="w-4 h-4 text-[#8E6A52] absolute right-3 top-1/2 -translate-y-1/2" />
              </div>

              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">{isExecutive ? 'جميع الأقسام' : 'أقسامي المخصصة'}</option>
                {allowedDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              {isExecutive && (
                <select
                  value={supervisorId}
                  onChange={(e) => setSupervisorId(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                >
                  <option value="">جميع المشرفين</option>
                  {supervisors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الحالات</option>
                <option value="submitted">مرسل</option>
                <option value="under_review">يحتاج إلى مراجعة</option>
                <option value="approved">معتمد</option>
                <option value="rejected">مرفوض</option>
                <option value="needs_corrective_action">يحتاج إلى إجراء تصحيحي</option>
                <option value="draft">مسودة</option>
              </select>

              <select
                value={ratingLabel}
                onChange={(e) => setRatingLabel(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع مستويات الأداء</option>
                {(Array.isArray(settings?.ratingThresholds) ? settings.ratingThresholds : []).map(
                  (t) => (
                    <option key={t.id} value={t.label}>
                      {t.label}
                    </option>
                  )
                )}
              </select>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#6B4B3A] shrink-0">من:</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-2.5 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#6B4B3A] shrink-0">إلى:</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-2.5 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setDepartmentId('');
                  setSupervisorId('');
                  setStatus('');
                  setRatingLabel('');
                  setFromDate('');
                  setToDate('');
                }}
                className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs text-[#6B4B3A] hover:bg-[#FAF7F0]"
              >
                إعادة ضبط الفلاتر
              </button>
              <button
                type="button"
                onClick={loadArchiveReports}
                className="rounded-lg bg-[#9E1B2B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                تطبيق البحث
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {archiveLoading && scopedArchiveReports.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">جاري تحميل الأرشيف...</div>
            ) : scopedArchiveReports.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-semibold text-[#3B1E10]">لا توجد سجلات أرشيفية مطابقة</p>
                <p className="text-xs text-[#8E6A52]">
                  هذا الأرشيف مخصص لسجلات تقييم الأقسام التاريخية للقراءة فقط.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">رقم التقرير</th>
                      <th className="py-3 px-4 font-semibold">التاريخ والوقت</th>
                      <th className="py-3 px-4 font-semibold">الوردية</th>
                      <th className="py-3 px-4 font-semibold">القسم</th>
                      <th className="py-3 px-4 font-semibold">المشرف</th>
                      <th className="py-3 px-4 font-semibold text-center">الأداء العام</th>
                      <th className="py-3 px-4 font-semibold">التصنيف</th>
                      <th className="py-3 px-4 font-semibold">الحالة</th>
                      <th className="no-print py-3 px-4 font-semibold text-center">عرض</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {scopedArchiveReports.map((r) => (
                      <tr
                        key={`${r.reportNumber}-${r.id}`}
                        className="hover:bg-[#FAF7F0]/70 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                          {r.reportNumber}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {r.evaluationDate} · {r.evaluationTime}
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                          {SHIFT_AR[r.shift] || r.shift}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                          {r.departmentName}
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                          {r.supervisorName}
                        </td>
                        <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                          {hasNumeric(r.overallScore)
                            ? `${Number(r.overallScore).toFixed(2)} / 10 (${Number(
                                r.overallPercentage ?? 0
                              ).toFixed(0)}%)`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <RatingLabel label={r.ratingLabel} color={r.ratingColor} />
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <ReportStatusLabel status={r.status} />
                        </td>
                        <td className="no-print py-3 px-4 text-center whitespace-nowrap">
                          {isExecutive ? (
                            <button
                              type="button"
                              onClick={() => openArchiveDetails(r.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#D8CBB3] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>عرض</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#8E6A52]">قراءة فقط</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: Historical Approval Logs (Read-Only) */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#C88A1E]/45 bg-[#FDF6E7] px-4 py-3 flex items-start gap-2.5 text-xs text-[#4A200D]">
            <Archive className="w-4 h-4 text-[#8E1422] shrink-0 mt-0.5" />
            <div>
              <strong className="text-[#8E1422]">سجل تاريخي للقراءة فقط:</strong> يوثق قرارات
              الاعتماد الخاصة بتقارير الأقسام القديمة، ولا يرتبط بمسار تقييم الموظفين الحالي.
            </div>
          </div>

          <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#3B1E10]">سجل الاعتماد التاريخي</h2>
              <button
                type="button"
                onClick={loadApprovalLogs}
                className="rounded-lg bg-[#9E1B2B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1422] self-start"
              >
                تحديث السجل
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <input
                  type="text"
                  value={approvalSearch}
                  onChange={(e) => setApprovalSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadApprovalLogs()}
                  placeholder="بحث برقم التقرير أو القسم أو المشرف..."
                  className="w-full rounded-lg border border-[#D8CBB3] pr-9 pl-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
                <Search className="w-4 h-4 text-[#8E6A52] absolute right-3 top-1/2 -translate-y-1/2" />
              </div>

              <select
                value={approvalMethodFilter}
                onChange={(e) => setApprovalMethodFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع طرق الاعتماد</option>
                <option value="auto">اعتماد تلقائي</option>
                <option value="manual">يدوي</option>
              </select>

              <select
                value={approvalStatusFilter}
                onChange={(e) => setApprovalStatusFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الحالات</option>
                <option value="approved">معتمد</option>
                <option value="under_review">يحتاج إلى مراجعة</option>
                <option value="rejected">مرفوض</option>
                <option value="needs_corrective_action">يحتاج إلى إجراء تصحيحي</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {approvalLogsLoading && approvalLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">جاري تحميل السجل...</div>
            ) : approvalLogs.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <p className="text-sm font-semibold text-[#3B1E10]">
                  لا توجد سجلات اعتماد تاريخية
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">رقم التقرير</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">اسم القسم</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">اسم المشرف</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">تاريخ الإرسال</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">تاريخ الاعتماد</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">الطريقة</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">الحالة</th>
                      <th className="py-3 px-4 font-semibold min-w-[200px]">السبب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {approvalLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#FAF7F0]/60">
                        <td className="py-3 px-4 font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                          {log.reportNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                          {log.departmentName}
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                          {log.supervisorName}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {log.submittedAt ? String(log.submittedAt).replace('T', ' ').slice(0, 16) : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {log.approvedAt ? String(log.approvedAt).replace('T', ' ').slice(0, 16) : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-[#FDF6E7] text-[#4A200D] border-[#C88A1E]/40">
                            {log.approvalMethod === 'auto' ? 'تلقائي' : 'يدوي'}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <ReportStatusLabel status={log.decisionStatus} />
                        </td>
                        <td className="py-3 px-4 text-[#4A200D]">{log.reviewReason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Selected Archive Report Read-Only Modal (Executive Only) */}
      {isExecutive && selectedArchiveReport && (
        <div className="no-print fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm overflow-y-auto p-3 sm:p-6">
          <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-[#E6DCC8] shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#FAF7F0] border-b border-[#E6DCC8] flex items-center justify-between gap-3">
              <div>
                <span className="font-mono-num text-xs font-bold text-[#9E1B2B]">
                  {selectedArchiveReport.reportNumber} · أرشيف قديم
                </span>
                <h3 className="text-base font-bold font-display text-[#3B1E10]">
                  تفاصيل تقييم قسم {selectedArchiveReport.departmentName}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPrintReport(selectedArchiveReport)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FDF6E7]"
                >
                  <Printer className="w-4 h-4 text-[#9E1B2B]" />
                  <span>طباعة / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedArchiveReport(null)}
                  className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-semibold text-[#6B4B3A] hover:bg-white"
                >
                  إغلاق
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAF7F0] border border-[#E6DCC8] rounded-xl p-4 text-xs">
                <div>
                  <span className="text-[#6B4B3A]">المشرف: </span>
                  <strong className="text-[#3B1E10]">{selectedArchiveReport.supervisorName}</strong>
                  <span className="mx-2 text-[#D8CBB3]">·</span>
                  <span dir="ltr" className="font-mono-num text-[#6B4B3A] inline-block">
                    {selectedArchiveReport.evaluationDate} {selectedArchiveReport.evaluationTime}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <ReportStatusLabel status={selectedArchiveReport.status} />
                  <RatingLabel
                    label={selectedArchiveReport.ratingLabel}
                    color={selectedArchiveReport.ratingColor}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="border border-[#E6DCC8] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B4B3A]">متوسط المعايير</div>
                  <div dir="ltr" className="font-mono-num text-lg font-bold text-[#3B1E10] whitespace-nowrap">
                    {hasNumeric(selectedArchiveReport.criteriaAverage)
                      ? `${Number(selectedArchiveReport.criteriaAverage).toFixed(2)} / 10`
                      : '—'}
                  </div>
                </div>
                <div className="border border-[#E6DCC8] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B4B3A]">درجة الانضباط</div>
                  <div dir="ltr" className="font-mono-num text-lg font-bold text-[#3B1E10] whitespace-nowrap">
                    {hasNumeric(selectedArchiveReport.disciplineScore)
                      ? `${Number(selectedArchiveReport.disciplineScore).toFixed(2)} / 10`
                      : '—'}
                  </div>
                </div>
                <div className="border border-[#C88A1E]/50 bg-[#FDF6E7] rounded-xl p-3">
                  <div className="text-[11px] text-[#4A200D]">الأداء العام</div>
                  <div dir="ltr" className="font-mono-num text-lg font-bold text-[#9E1B2B] whitespace-nowrap">
                    {hasNumeric(selectedArchiveReport.overallScore)
                      ? `${Number(selectedArchiveReport.overallScore).toFixed(2)} (${Number(
                          selectedArchiveReport.overallPercentage ?? 0
                        ).toFixed(1)}%)`
                      : '—'}
                  </div>
                </div>
              </div>

              {Array.isArray(selectedArchiveReport.scores) &&
                selectedArchiveReport.scores.length > 0 && (
                  <div className="divide-y divide-[#F2ECE0] border border-[#E6DCC8] rounded-xl overflow-hidden text-xs">
                    {selectedArchiveReport.scores.map((s, idx) => (
                      <div
                        key={s.snapshotCriterionId || idx}
                        className="px-4 py-2.5 flex items-start justify-between gap-4"
                      >
                        <div>
                          <div className="font-semibold text-[#2A150B]">
                            <span className="font-mono-num text-[#8E6A52] ml-1.5">{idx + 1}.</span>
                            {s.title}
                          </div>
                          {s.criterionNote && (
                            <div className="text-[11px] text-[#6B4B3A] mt-0.5">
                              ملاحظة: {s.criterionNote}
                            </div>
                          )}
                        </div>
                        <span dir="ltr" className="font-mono-num font-bold text-[#3B1E10] shrink-0 whitespace-nowrap">
                          {hasNumeric(s.score) ? `${s.score} / 10` : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

              {(selectedArchiveReport.notes || selectedArchiveReport.improvementSuggestions) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="border border-[#E6DCC8] rounded-xl p-3 bg-[#FAF7F0]/50">
                    <span className="font-bold text-[#4A200D] block mb-1">
                      الملاحظات والمشكلات
                    </span>
                    <p className="text-[#2A150B]">{selectedArchiveReport.notes || '—'}</p>
                  </div>
                  <div className="border border-[#E6DCC8] rounded-xl p-3 bg-[#FAF7F0]/50">
                    <span className="font-bold text-[#4A200D] block mb-1">
                      المقترحات التطويرية
                    </span>
                    <p className="text-[#2A150B]">
                      {selectedArchiveReport.improvementSuggestions || '—'}
                    </p>
                  </div>
                </div>
              )}

              {onCreateCorrectiveActionFromReport && (
                <div className="pt-3 border-t border-[#E6DCC8] flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedArchiveReport;
                      setSelectedArchiveReport(null);
                      onCreateCorrectiveActionFromReport(target);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                  >
                    <Wrench className="w-4 h-4 text-[#C88A1E]" />
                    <span>تسجيل إجراء تصحيحي مرتبط بالأرشيف</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {isExecutive && printReport && (
        <PrintReportModal report={printReport} onClose={() => setPrintReport(null)} />
      )}
    </div>
  );
};
