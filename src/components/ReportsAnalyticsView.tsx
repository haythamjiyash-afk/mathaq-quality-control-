import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Filter,
  Printer,
  Search,
  Wrench,
  Edit3,
} from 'lucide-react';
import type {
  AuthUser,
  Department,
  EvaluationReport,
  ReportStatus,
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
  onEditReport: (reportId: number) => void;
  onCreateCorrectiveActionFromReport: (report: EvaluationReport) => void;
}

type AnalyticsTab = 'list' | 'daily' | 'weekly' | 'monthly' | 'supervisors';

function isDepartmentAllowed(
  user: ScopedReportsUser,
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
      (cleanName &&
        (cleanName === token || cleanName.includes(token) || token.includes(cleanName))) ||
      (cleanId && cleanId === token)
    );
  });
}

function normalizeAnalytics(raw: any, fallbackDate: string) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const dailySrc = src.daily && typeof src.daily === 'object' ? src.daily : {};
  const weeklySrc = src.weekly && typeof src.weekly === 'object' ? src.weekly : {};
  const monthlySrc = src.monthly && typeof src.monthly === 'object' ? src.monthly : {};

  return {
    targetDate: src.targetDate || fallbackDate,
    daily: {
      date: dailySrc.date || fallbackDate,
      averageScore:
        typeof dailySrc.averageScore === 'number' ? dailySrc.averageScore : null,
      reports: Array.isArray(dailySrc.reports) ? dailySrc.reports : [],
    },
    weekly: {
      startDate: weeklySrc.startDate || fallbackDate,
      totalEvaluations:
        typeof weeklySrc.totalEvaluations === 'number' ? weeklySrc.totalEvaluations : 0,
      departments: Array.isArray(weeklySrc.departments) ? weeklySrc.departments : [],
      recurringIssues: Array.isArray(weeklySrc.recurringIssues) ? weeklySrc.recurringIssues : [],
    },
    monthly: {
      startDate: monthlySrc.startDate || fallbackDate,
      totalEvaluations:
        typeof monthlySrc.totalEvaluations === 'number' ? monthlySrc.totalEvaluations : 0,
      departments: Array.isArray(monthlySrc.departments) ? monthlySrc.departments : [],
      recommendations: Array.isArray(monthlySrc.recommendations)
        ? monthlySrc.recommendations
        : [],
    },
    supervisors: Array.isArray(src.supervisors) ? src.supervisors : [],
  };
}

export const ReportsAnalyticsView: React.FC<ReportsAnalyticsViewProps> = ({
  user,
  onEditReport,
  onCreateCorrectiveActionFromReport,
}) => {
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('list');
  const [reports, setReports] = useState<EvaluationReport[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorSummary[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [analytics, setAnalytics] = useState<any>(() =>
    normalizeAnalytics(null, new Date().toISOString().slice(0, 10))
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [shift, setShift] = useState('');
  const [status, setStatus] = useState('');
  const [ratingLabel, setRatingLabel] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [analyticsDate, setAnalyticsDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Detail & Print modal
  const [selectedReport, setSelectedReport] = useState<EvaluationReport | null>(null);
  const [printReport, setPrintReport] = useState<EvaluationReport | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  const allowedDepartments = useMemo(() => {
    if (user.role === 'admin') return departments;
    return departments.filter((d) => isDepartmentAllowed(user, d.name, d.id));
  }, [departments, user]);

  const scopedReports = useMemo(() => {
    const baseList =
      user.role === 'admin'
        ? reports
        : reports.filter((r) => isDepartmentAllowed(user, r.departmentName, r.departmentId));

    if (!search.trim()) return baseList;
    const q = search.trim().toLowerCase();
    return baseList.filter(
      (r) =>
        (r.reportNumber || '').toLowerCase().includes(q) ||
        (r.departmentName || '').toLowerCase().includes(q) ||
        (r.supervisorName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
    );
  }, [reports, user, search]);

  const loadMetadata = async () => {
    try {
      const [deptRes, supRes, setRes] = await Promise.all([
        apiRequest<{ departments?: Department[] }>('/api/departments'),
        apiRequest<{ supervisors?: SupervisorSummary[] }>('/api/supervisors'),
        apiRequest<{ settings?: SystemSettings | null }>('/api/settings'),
      ]);
      setDepartments(Array.isArray(deptRes?.departments) ? deptRes.departments : []);
      setSupervisors(Array.isArray(supRes?.supervisors) ? supRes.supervisors : []);
      setSettings(setRes?.settings ?? null);
    } catch {
      // handled on main queries
    }
  };

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (departmentId) qs.set('departmentId', departmentId);
      if (user.role === 'admin' && supervisorId) qs.set('supervisorId', supervisorId);
      if (shift) qs.set('shift', shift);
      if (status) qs.set('status', status);
      if (ratingLabel) qs.set('ratingLabel', ratingLabel);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiRequest<{ reports?: EvaluationReport[] }>(
        `/api/reports?${qs.toString()}`
      );
      setReports(Array.isArray(res?.reports) ? res.reports : []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل التقارير');
    } finally {
      setLoading(false);
    }
  };

  const loadAnalytics = async () => {
    try {
      const res = await apiRequest<any>(`/api/analytics/summary?date=${analyticsDate}`);
      setAnalytics(normalizeAnalytics(res, analyticsDate));
    } catch (err: any) {
      setAnalytics(normalizeAnalytics(null, analyticsDate));
      setError(err?.message || 'تعذر تحميل التحليلات');
    }
  };

  useEffect(() => {
    loadMetadata();
  }, []);

  useEffect(() => {
    if (user.role !== 'admin' && activeTab === 'supervisors') {
      setActiveTab('list');
    }
  }, [user.role, activeTab]);

  useEffect(() => {
    loadReports();
  }, [departmentId, supervisorId, shift, status, ratingLabel, fromDate, toDate, user.role]);

  useEffect(() => {
    loadAnalytics();
  }, [analyticsDate]);

  const openReportDetails = async (id: number) => {
    try {
      const res = await apiRequest<{ report?: EvaluationReport }>(`/api/reports/${id}`);
      if (res?.report) {
        if (
          user.role !== 'admin' &&
          !isDepartmentAllowed(user, res.report.departmentName, res.report.departmentId)
        ) {
          setError('لا تملك صلاحية الاطلاع على تقرير هذا القسم.');
          return;
        }
        setSelectedReport(res.report);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر فتح تفاصيل التقرير');
    }
  };

  const handleStatusChange = async (reportId: number, nextStatus: ReportStatus) => {
    if (user.role !== 'admin') return;
    setStatusUpdating(true);
    try {
      await apiRequest(`/api/reports/${reportId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await openReportDetails(reportId);
      await loadReports();
      await loadAnalytics();
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة التقرير');
    } finally {
      setStatusUpdating(false);
    }
  };

  const canManageStatus = user.role === 'admin';

  const canSupervisorEdit = (r: EvaluationReport) => {
    if (user.role === 'admin') return true;
    if (!isDepartmentAllowed(user, r.departmentName, r.departmentId)) return false;
    if (r.createdByUserId === user.id) {
      if (r.status === 'draft') return true;
      if (r.status === 'needs_corrective_action' && settings?.allowSupervisorEditReturned) {
        return true;
      }
      if (r.status === 'approved' && settings?.allowSupervisorEditApproved) return true;
    }
    return false;
  };

  const safeAnalytics = useMemo(() => {
    const norm = normalizeAnalytics(analytics, analyticsDate);
    if (user.role === 'admin') return norm;

    const dailyReports = norm.daily.reports.filter((r: EvaluationReport) =>
      isDepartmentAllowed(user, r.departmentName, r.departmentId)
    );
    const validDailyScores = dailyReports
      .map((r: EvaluationReport) => r.overallScore)
      .filter((s: any): s is number => typeof s === 'number');
    const dailyAvg =
      validDailyScores.length > 0
        ? validDailyScores.reduce((a: number, b: number) => a + b, 0) / validDailyScores.length
        : null;

    const weeklyDepts = norm.weekly.departments.filter((d: any) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const weeklyIssues = norm.weekly.recurringIssues.filter((issue: any) =>
      isDepartmentAllowed(user, issue.departmentName, issue.departmentId)
    );
    const weeklyTotalEvals = weeklyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.evaluationsCount) || 0),
      0
    );

    const monthlyDepts = norm.monthly.departments.filter((d: any) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const monthlyRecs = norm.monthly.recommendations.filter((rec: any) =>
      isDepartmentAllowed(user, rec.departmentName, rec.departmentId)
    );
    const monthlyTotalEvals = monthlyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.evaluationsCount) || 0),
      0
    );

    return {
      ...norm,
      daily: {
        ...norm.daily,
        reports: dailyReports,
        averageScore: dailyAvg,
      },
      weekly: {
        ...norm.weekly,
        departments: weeklyDepts,
        recurringIssues: weeklyIssues,
        totalEvaluations: weeklyTotalEvals,
      },
      monthly: {
        ...norm.monthly,
        departments: monthlyDepts,
        recommendations: monthlyRecs,
        totalEvaluations: monthlyTotalEvals,
      },
      supervisors: [],
    };
  }, [analytics, analyticsDate, user]);

  const availableTabs: Array<{ id: AnalyticsTab; label: string }> = [
    { id: 'list', label: 'سجل التقارير التفصيلي' },
    { id: 'daily', label: 'التقرير اليومي' },
    { id: 'weekly', label: 'التقرير الأسبوعي' },
    { id: 'monthly', label: 'التقرير الشهري' },
  ];
  if (user.role === 'admin') {
    availableTabs.push({ id: 'supervisors', label: 'تقرير أداء المشرفين' });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            التقارير والتحليلات التشغيلية
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {user.role === 'admin'
              ? 'البحث والتصفية، اعتماد التقارير، التقارير الدورية، ومؤشر متابعة المشرفين'
              : 'استعراض التقارير والتحليلات الخاصة بالأقسام المسندة إلى حسابك فقط'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportReportsToExcel(scopedReports)}
            disabled={scopedReports.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] disabled:opacity-50 min-h-[40px] whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#C88A1E]" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
          >
            <Printer className="w-4 h-4 text-[#6B4B3A]" />
            <span>طباعة / PDF</span>
          </button>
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

      {error && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B]">
          {error}
        </div>
      )}

      {/* TAB 1: Full Filterable Reports List */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          {/* Filter Panel */}
          <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-bold text-[#4A200D]">
              <Filter className="w-4 h-4 text-[#9E1B2B]" />
              <span>تصفية التقارير والبحث</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadReports()}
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
                <option value="">
                  {user.role === 'admin' ? 'جميع الأقسام' : 'أقسامي المخصصة'}
                </option>
                {allowedDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              {user.role === 'admin' && (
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
                value={shift}
                onChange={(e) => setShift(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الورديات</option>
                <option value="morning">صباحية</option>
                <option value="evening">مسائية</option>
              </select>

              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الحالات</option>
                <option value="submitted">مرسل</option>
                <option value="under_review">قيد المراجعة</option>
                <option value="approved">معتمد</option>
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
                  setShift('');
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
                onClick={loadReports}
                className="rounded-lg bg-[#9E1B2B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                تطبيق البحث
              </button>
            </div>
          </div>

          {/* Reports Table */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {loading ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">جاري تحميل التقارير...</div>
            ) : scopedReports.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-semibold text-[#3B1E10]">لا توجد تقارير مطابقة للبحث</p>
                <p className="text-xs text-[#8E6A52]">
                  جرّب تعديل معايير التصفية أو إنشاء تقييم تشغيلي جديد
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
                      <th className="no-print py-3 px-4 font-semibold text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {scopedReports.map((r) => (
                      <tr key={r.id} className="hover:bg-[#FAF7F0]/70 transition-colors">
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
                          {r.overallScore !== null && r.overallScore !== undefined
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
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openReportDetails(r.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#D8CBB3] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>عرض</span>
                            </button>
                            {canSupervisorEdit(r) && (
                              <button
                                type="button"
                                onClick={() => onEditReport(r.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#C88A1E]/50 bg-[#FDF6E7] px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#9E1B2B] hover:text-white transition"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>تعديل</span>
                              </button>
                            )}
                          </div>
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

      {/* TAB 2: Daily Report */}
      {activeTab === 'daily' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">التقرير اليومي للتشغيل</h2>
              <p className="text-xs text-[#6B4B3A]">
                متوسط اليوم:{' '}
                <strong className="font-mono-num text-[#9E1B2B]">
                  {safeAnalytics.daily.averageScore !== null
                    ? `${safeAnalytics.daily.averageScore.toFixed(2)} / 10`
                    : '—'}
                </strong>{' '}
                · عدد التقييمات:{' '}
                <strong className="font-mono-num text-[#3B1E10]">
                  {safeAnalytics.daily.reports.length}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-[#4A200D]">تاريخ التقرير:</label>
              <input
                type="date"
                value={analyticsDate}
                onChange={(e) => setAnalyticsDate(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {safeAnalytics.daily.reports.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">
                لا توجد تقييمات مرسلة بتاريخ {safeAnalytics.daily.date}.
              </div>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.daily.reports.map((r: EvaluationReport) => (
                  <div
                    key={r.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num font-bold text-[#3B1E10]">
                          {r.reportNumber}
                        </span>
                        <span className="font-bold text-[#9E1B2B]">{r.departmentName}</span>
                        <span className="text-[#D8CBB3]">·</span>
                        <span className="text-[#6B4B3A]">
                          {r.supervisorName} ({SHIFT_AR[r.shift] || r.shift})
                        </span>
                      </div>
                      {r.notes && <p className="text-[#4A200D]">{r.notes}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-num font-bold text-sm text-[#3B1E10]">
                        {r.overallScore !== null && r.overallScore !== undefined
                          ? `${Number(r.overallScore).toFixed(2)} / 10 (${Number(
                              r.overallPercentage ?? 0
                            ).toFixed(0)}%)`
                          : '—'}
                      </span>
                      <RatingLabel label={r.ratingLabel} color={r.ratingColor} />
                      <button
                        type="button"
                        onClick={() => openReportDetails(r.id)}
                        className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline"
                      >
                        التفاصيل
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Weekly Report */}
      {activeTab === 'weekly' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs">
            <h2 className="text-sm font-bold text-[#3B1E10]">
              التقرير الأسبوعي ({safeAnalytics.weekly.startDate} إلى {safeAnalytics.targetDate})
            </h2>
            <p className="text-xs text-[#6B4B3A] mt-0.5">
              مقارنة أداء الأقسام خلال الأسبوع الحالي مقارنة بالأسبوع السابق (
              {safeAnalytics.weekly.totalEvaluations} تقييم)
            </p>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">القسم</th>
                  <th className="py-3 px-4 font-semibold text-center">عدد التقييمات</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الأسبوع الحالي</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الأسبوع السابق</th>
                  <th className="py-3 px-4 font-semibold text-center">التغير (التحسن/التراجع)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.weekly.departments.map((d: any) => (
                  <tr key={d.departmentId} className="hover:bg-[#FAF7F0]/60">
                    <td className="py-3 px-4 font-semibold text-[#2A150B]">{d.departmentName}</td>
                    <td className="py-3 px-4 text-center font-mono-num">{d.evaluationsCount}</td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10]">
                      {d.currentAverage !== null && d.currentAverage !== undefined
                        ? `${Number(d.currentAverage).toFixed(2)} / 10`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#6B4B3A]">
                      {d.previousAverage !== null && d.previousAverage !== undefined
                        ? `${Number(d.previousAverage).toFixed(2)} / 10`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold">
                      {d.delta !== null && d.delta !== undefined ? (
                        <span className={d.delta >= 0 ? 'text-emerald-700' : 'text-[#9E1B2B]'}>
                          {d.delta >= 0
                            ? `+${Number(d.delta).toFixed(2)}`
                            : Number(d.delta).toFixed(2)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {safeAnalytics.weekly.recurringIssues.length > 0 && (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-2 shadow-xs">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                المشكلات والملاحظات المسجلة خلال الأسبوع
              </h3>
              <div className="divide-y divide-[#F2ECE0] text-xs">
                {safeAnalytics.weekly.recurringIssues.map((issue: any, idx: number) => (
                  <div
                    key={idx}
                    className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                  >
                    <div>
                      <strong className="text-[#3B1E10] ml-2">{issue.departmentName}:</strong>
                      <span className="text-[#4A200D]">{issue.note}</span>
                    </div>
                    <span className="font-mono-num text-[#8E6A52] shrink-0">
                      {issue.reportNumber} · {issue.date}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Monthly Report */}
      {activeTab === 'monthly' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs">
            <h2 className="text-sm font-bold text-[#3B1E10]">
              التقرير الشهري الشامل ({safeAnalytics.monthly.startDate} إلى{' '}
              {safeAnalytics.targetDate})
            </h2>
            <p className="text-xs text-[#6B4B3A] mt-0.5">
              إجمالي التقييمات خلال 30 يومًا:{' '}
              <strong className="font-mono-num text-[#3B1E10]">
                {safeAnalytics.monthly.totalEvaluations}
              </strong>
            </p>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">القسم</th>
                  <th className="py-3 px-4 font-semibold text-center">إجمالي التقييمات</th>
                  <th className="py-3 px-4 font-semibold text-center">المعتمد</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الأداء العام</th>
                  <th className="py-3 px-4 font-semibold text-center">النسبة المئوية</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الالتزام والانضباط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.monthly.departments.map((d: any) => (
                  <tr key={d.departmentId} className="hover:bg-[#FAF7F0]/60">
                    <td className="py-3 px-4 font-semibold text-[#2A150B]">{d.departmentName}</td>
                    <td className="py-3 px-4 text-center font-mono-num">{d.evaluationsCount}</td>
                    <td className="py-3 px-4 text-center font-mono-num text-emerald-700 font-semibold">
                      {d.approvedCount}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10]">
                      {d.averageScore !== null && d.averageScore !== undefined
                        ? `${Number(d.averageScore).toFixed(2)} / 10`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num">
                      {d.averagePercentage !== null && d.averagePercentage !== undefined
                        ? `${Number(d.averagePercentage).toFixed(1)}%`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num">
                      {d.disciplineAverage !== null && d.disciplineAverage !== undefined
                        ? `${Number(d.disciplineAverage).toFixed(2)} / 10`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {safeAnalytics.monthly.recommendations.length > 0 && (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-2 shadow-xs">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                التوصيات والمقترحات التطويرية الشهرية
              </h3>
              <div className="divide-y divide-[#F2ECE0] text-xs">
                {safeAnalytics.monthly.recommendations.map((rec: any, idx: number) => (
                  <div
                    key={idx}
                    className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                  >
                    <div>
                      <strong className="text-[#3B1E10] ml-2">{rec.departmentName}:</strong>
                      <span className="text-[#4A200D]">{rec.suggestion}</span>
                    </div>
                    <span className="font-mono-num text-[#8E6A52] shrink-0">{rec.date}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: Supervisor Performance Report (Admin Only) */}
      {activeTab === 'supervisors' && user.role === 'admin' && (
        <div className="space-y-4">
          <div className="bg-[#FDF6E7] border border-[#C88A1E]/40 rounded-xl p-4 text-xs text-[#4A200D]">
            <strong className="text-[#9E1B2B]">ملاحظة منهجية:</strong> يُعرض عدد التقييمات المنفذة
            وأيام المتابعة كمؤشر التزام ومتُابعة مستقل للمشرف، ولا يُدمج مع متوسط نتائج جودة الأقسام
            التابعة له.
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">اسم المشرف</th>
                  <th className="py-3 px-4 font-semibold">الأقسام المسندة</th>
                  <th className="py-3 px-4 font-semibold text-center">
                    مؤشر المتابعة (عدد التقييمات)
                  </th>
                  <th className="py-3 px-4 font-semibold text-center">
                    انتظام المتابعة (أيام نشطة)
                  </th>
                  <th className="py-3 px-4 font-semibold text-center">التقارير المعتمدة</th>
                  <th className="py-3 px-4 font-semibold text-center">
                    نتيجة جودة الأقسام التابعة
                  </th>
                  <th className="py-3 px-4 font-semibold">آخر إرسال</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.supervisors.map((s: any) => (
                  <tr key={s.supervisorId || s.id} className="hover:bg-[#FAF7F0]/60">
                    <td className="py-3 px-4 font-bold text-[#3B1E10] whitespace-nowrap">
                      {s.supervisorName || s.displayName}
                    </td>
                    <td className="py-3 px-4 text-[#6B4B3A] max-w-xs">
                      {(Array.isArray(s.assignedDepartmentNames)
                        ? s.assignedDepartmentNames
                        : []
                      ).join('، ') || '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#9E1B2B]">
                      {s.evaluationsSubmittedCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#4A200D]">
                      {s.activeMonitoringDaysCount ?? 0} يوم
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-emerald-700 font-semibold">
                      {s.approvedReportsCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10]">
                      {s.departmentsAverageScore !== null &&
                      s.departmentsAverageScore !== undefined
                        ? `${Number(s.departmentsAverageScore).toFixed(2)} / 10 (${Number(
                            s.departmentsAveragePercentage ?? 0
                          ).toFixed(0)}%)`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-[#6B4B3A]">
                      {s.lastSubmissionDate || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Selected Report Detail Modal */}
      {selectedReport && (
        <div className="no-print fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm overflow-y-auto p-3 sm:p-6">
          <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-[#E6DCC8] shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#FAF7F0] border-b border-[#E6DCC8] flex items-center justify-between gap-3">
              <div>
                <span className="font-mono-num text-xs font-bold text-[#9E1B2B]">
                  {selectedReport.reportNumber}
                </span>
                <h3 className="text-base font-bold font-display text-[#3B1E10]">
                  تفاصيل تقييم قسم {selectedReport.departmentName}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPrintReport(selectedReport)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FDF6E7]"
                >
                  <Printer className="w-4 h-4 text-[#9E1B2B]" />
                  <span>طباعة / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedReport(null)}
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
                  <strong className="text-[#3B1E10]">{selectedReport.supervisorName}</strong>
                  <span className="mx-2 text-[#D8CBB3]">·</span>
                  <span className="font-mono-num text-[#6B4B3A]">
                    {selectedReport.evaluationDate} {selectedReport.evaluationTime}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <ReportStatusLabel status={selectedReport.status} />
                  <RatingLabel
                    label={selectedReport.ratingLabel}
                    color={selectedReport.ratingColor}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="border border-[#E6DCC8] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B4B3A]">متوسط المعايير</div>
                  <div className="font-mono-num text-lg font-bold text-[#3B1E10]">
                    {selectedReport.criteriaAverage !== null &&
                    selectedReport.criteriaAverage !== undefined
                      ? `${Number(selectedReport.criteriaAverage).toFixed(2)} / 10`
                      : '—'}
                  </div>
                </div>
                <div className="border border-[#E6DCC8] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B4B3A]">درجة الانضباط</div>
                  <div className="font-mono-num text-lg font-bold text-[#3B1E10]">
                    {selectedReport.disciplineScore !== null &&
                    selectedReport.disciplineScore !== undefined
                      ? `${Number(selectedReport.disciplineScore).toFixed(2)} / 10`
                      : '—'}
                  </div>
                </div>
                <div className="border border-[#C88A1E]/50 bg-[#FDF6E7] rounded-xl p-3">
                  <div className="text-[11px] text-[#4A200D]">الأداء العام</div>
                  <div className="font-mono-num text-lg font-bold text-[#9E1B2B]">
                    {selectedReport.overallScore !== null && selectedReport.overallScore !== undefined
                      ? `${Number(selectedReport.overallScore).toFixed(2)} (${Number(
                          selectedReport.overallPercentage ?? 0
                        ).toFixed(1)}%)`
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-[#F2ECE0] border border-[#E6DCC8] rounded-xl overflow-hidden text-xs">
                {(Array.isArray(selectedReport.scores) ? selectedReport.scores : []).map(
                  (s, idx) => (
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
                      <span className="font-mono-num font-bold text-[#3B1E10] shrink-0">
                        {s.score !== null && s.score !== undefined ? `${s.score} / 10` : '—'}
                      </span>
                    </div>
                  )
                )}
              </div>

              {(selectedReport.notes || selectedReport.improvementSuggestions) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="border border-[#E6DCC8] rounded-xl p-3 bg-[#FAF7F0]/50">
                    <span className="font-bold text-[#4A200D] block mb-1">
                      الملاحظات والمشكلات
                    </span>
                    <p className="text-[#2A150B]">{selectedReport.notes || '—'}</p>
                  </div>
                  <div className="border border-[#E6DCC8] rounded-xl p-3 bg-[#FAF7F0]/50">
                    <span className="font-bold text-[#4A200D] block mb-1">
                      المقترحات التطويرية
                    </span>
                    <p className="text-[#2A150B]">{selectedReport.improvementSuggestions || '—'}</p>
                  </div>
                </div>
              )}

              {Array.isArray(selectedReport.attachments) &&
                selectedReport.attachments.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {selectedReport.attachments.map((att, idx) => (
                      <img
                        key={idx}
                        src={att.fileDataUrl}
                        alt={att.fileName}
                        className="w-full h-24 object-cover rounded-lg border border-[#E6DCC8]"
                      />
                    ))}
                  </div>
                )}

              {/* Workflow Actions for Admin Only */}
              {canManageStatus && selectedReport.status !== 'draft' && (
                <div className="pt-4 border-t border-[#E6DCC8] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={statusUpdating}
                      onClick={() => handleStatusChange(selectedReport.id, 'under_review')}
                      className="rounded-lg border border-[#C88A1E]/50 bg-[#FDF6E7] px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#F9EBD0]"
                    >
                      قيد المراجعة
                    </button>
                    <button
                      type="button"
                      disabled={statusUpdating}
                      onClick={() => handleStatusChange(selectedReport.id, 'approved')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#E5A93B]" />
                      <span>اعتماد التقرير</span>
                    </button>
                    <button
                      type="button"
                      disabled={statusUpdating}
                      onClick={() =>
                        handleStatusChange(selectedReport.id, 'needs_corrective_action')
                      }
                      className="rounded-lg border border-[#9E1B2B]/40 bg-[#FDEEEF] px-3 py-2 text-xs font-semibold text-[#9E1B2B] hover:bg-[#FADADD]"
                    >
                      يحتاج إلى إجراء تصحيحي
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedReport;
                      setSelectedReport(null);
                      onCreateCorrectiveActionFromReport(target);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                  >
                    <Wrench className="w-4 h-4 text-[#C88A1E]" />
                    <span>تسجيل إجراء تصحيحي</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {printReport && (
        <PrintReportModal report={printReport} onClose={() => setPrintReport(null)} />
      )}
    </div>
  );
};
