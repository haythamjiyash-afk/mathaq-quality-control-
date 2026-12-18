import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  History,
  Info,
  ShieldCheck,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  calculateEmployeeEvaluationMetrics,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  EMPLOYEE_EVALUATION_CRITERIA,
} from '../../shared/calculations';
import type {
  AuthUser,
  EmployeeAttendanceStatus,
  EmployeeCriterionDefinition,
  EmployeeDailyBoardRow,
  EmployeeEvaluationRevision,
  EmployeeRatingThreshold,
  SystemSettings,
} from '../../shared/types';
import type { EmployeeEvaluationActionPrefill } from '../App';
import { apiRequest } from '../lib/api';

interface EmployeeEvaluationViewProps {
  user: AuthUser;
  initialDepartmentId?: number;
  onCreateCorrectiveAction?: (prefill: EmployeeEvaluationActionPrefill) => void;
}

interface DailyBoardResponse {
  workDate: string;
  supervisorName: string;
  criteria: EmployeeCriterionDefinition[];
  departments: Array<{
    id: number;
    name: string;
    code: string;
    supervisorId: number | null;
    supervisorName: string;
  }>;
  selectedDepartmentId: number | null;
  departmentContext: {
    departmentId: number;
    departmentName: string;
    supervisorName: string;
    hasDepartmentReport: boolean;
    departmentReportNumber: string | null;
    departmentReportStatus: string | null;
  } | null;
  rows: EmployeeDailyBoardRow[];
  summary: {
    totalEmployees: number;
    presentCount: number;
    absentOrLeaveCount: number;
    permissionCount?: number;
    evaluatedCount: number;
    pendingCount: number;
  };
}

const ATTENDANCE_OPTIONS: Array<{
  value: EmployeeAttendanceStatus;
  label: string;
  shortLabel: string;
  tone: string;
}> = [
  {
    value: 'present',
    label: 'حاضر وعمل',
    shortLabel: 'حاضر',
    tone: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  {
    value: 'absent',
    label: 'غائب',
    shortLabel: 'غائب',
    tone: 'border-red-300 bg-red-50 text-red-900',
  },
  {
    value: 'on_leave',
    label: 'إجازة',
    shortLabel: 'إجازة',
    tone: 'border-blue-300 bg-blue-50 text-blue-900',
  },
  {
    value: 'excused_absence',
    label: 'غياب بعذر',
    shortLabel: 'بعذر',
    tone: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  {
    value: 'unexcused_absence',
    label: 'غياب دون عذر',
    shortLabel: 'دون عذر',
    tone: 'border-rose-300 bg-rose-50 text-rose-900',
  },
  {
    value: 'permission',
    label: 'استئذان',
    shortLabel: 'استئذان',
    tone: 'border-purple-300 bg-purple-50 text-purple-900',
  },
];

const RATING_BADGE_COLORS: Record<string, string> = {
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  teal: 'bg-teal-50 text-teal-800 border-teal-300',
  blue: 'bg-blue-50 text-blue-800 border-blue-300',
  amber: 'bg-amber-50 text-amber-800 border-amber-300',
  red: 'bg-red-50 text-red-800 border-red-300',
};

function getTodayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildEmptyAnswers(): Record<number, { passed: boolean | null; reason: string }> {
  const init: Record<number, { passed: boolean | null; reason: string }> = {};
  for (const c of EMPLOYEE_EVALUATION_CRITERIA) {
    init[c.id] = { passed: null, reason: '' };
  }
  return init;
}

export const EmployeeEvaluationView: React.FC<EmployeeEvaluationViewProps> = ({
  user,
  initialDepartmentId,
  onCreateCorrectiveAction,
}) => {
  const [workDate, setWorkDate] = useState<string>(getTodayStr);
  const [selectedDeptId, setSelectedDeptId] = useState<number | null>(
    initialDepartmentId ?? null
  );
  const [board, setBoard] = useState<DailyBoardResponse | null>(null);
  const [thresholds, setThresholds] = useState<EmployeeRatingThreshold[]>(
    DEFAULT_EMPLOYEE_RATING_THRESHOLDS
  );
  const [loading, setLoading] = useState(true);

  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [attendanceStatus, setAttendanceStatus] = useState<EmployeeAttendanceStatus>('present');
  const [absenceReason, setAbsenceReason] = useState('');

  // T/F answers for the 6 fixed criteria (null = unselected until user explicitly picks)
  const [answers, setAnswers] = useState<
    Record<number, { passed: boolean | null; reason: string }>
  >(buildEmptyAnswers);
  const [generalNotes, setGeneralNotes] = useState('');
  const [improvementSuggestion, setImprovementSuggestion] = useState('');

  // Correction / edit state
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [isCorrectingAttendance, setIsCorrectingAttendance] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [revisions, setRevisions] = useState<EmployeeEvaluationRevision[] | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isExecutive = user.role === 'admin' || user.role === 'production_manager';

  const loadSettings = async () => {
    try {
      const res = await apiRequest<{ settings?: SystemSettings }>('/api/settings');
      if (
        Array.isArray(res?.settings?.employeeRatingThresholds) &&
        res.settings.employeeRatingThresholds.length > 0
      ) {
        setThresholds(res.settings.employeeRatingThresholds);
      }
    } catch {
      // keep defaults
    }
  };

  const resetFormState = () => {
    setAttendanceStatus('present');
    setAbsenceReason('');
    setAnswers(buildEmptyAnswers());
    setGeneralNotes('');
    setImprovementSuggestion('');
    setIsEditingExisting(false);
    setIsCorrectingAttendance(false);
    setEditReason('');
  };

  const selectEmployeeRow = (row: EmployeeDailyBoardRow) => {
    setSelectedEmployeeId(row.employee.id);
    setError(null);
    setMessage(null);
    setIsEditingExisting(false);
    setIsCorrectingAttendance(false);
    setEditReason('');

    if (row.evaluation) {
      setAttendanceStatus('present');
      setAbsenceReason('');
      const populated: Record<number, { passed: boolean | null; reason: string }> = {};
      for (const c of EMPLOYEE_EVALUATION_CRITERIA) {
        const found = row.evaluation.scores.find((s) => s.criterionId === c.id);
        populated[c.id] = {
          passed: found && typeof found.passed === 'boolean' ? found.passed : null,
          reason: found?.reason || '',
        };
      }
      setAnswers(populated);
      setGeneralNotes(row.evaluation.generalNotes || '');
      setImprovementSuggestion(row.evaluation.improvementSuggestion || '');
    } else if (row.attendance) {
      setAttendanceStatus(row.attendance.attendanceStatus);
      setAbsenceReason(row.attendance.absenceReason || '');
      setAnswers(buildEmptyAnswers());
      setGeneralNotes('');
      setImprovementSuggestion('');
    } else {
      resetFormState();
    }
  };

  const loadBoard = async (deptIdParam?: number | null, dateParam?: string) => {
    setLoading(true);
    setError(null);
    try {
      const d = dateParam || workDate;
      const q = new URLSearchParams({ date: d });
      if (deptIdParam) q.set('departmentId', String(deptIdParam));
      const res = await apiRequest<DailyBoardResponse>(
        `/api/employee-evaluations/daily-board?${q.toString()}`
      );
      setBoard(res);
      if (res.selectedDepartmentId && res.selectedDepartmentId !== selectedDeptId) {
        setSelectedDeptId(res.selectedDepartmentId);
      }

      const rows = Array.isArray(res.rows) ? res.rows : [];
      if (rows.length > 0) {
        const stillExists = rows.find((r) => r.employee.id === selectedEmployeeId);
        const firstPending = rows.find((r) => !r.attendance && !r.evaluation);
        const target = stillExists || firstPending || rows[0];
        selectEmployeeRow(target);
      } else {
        setSelectedEmployeeId(null);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل لوحة التقييم اليومي للموظفين');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    if (initialDepartmentId !== undefined && initialDepartmentId !== selectedDeptId) {
      setSelectedDeptId(initialDepartmentId);
      loadBoard(initialDepartmentId, workDate);
      return;
    }
    loadBoard(selectedDeptId, workDate);
  }, [workDate, initialDepartmentId]);

  const rows = board?.rows || [];
  const currentRowIndex = rows.findIndex((r) => r.employee.id === selectedEmployeeId);
  const currentRow = currentRowIndex >= 0 ? rows[currentRowIndex] : null;

  const canCorrectExisting = useMemo(() => {
    if (!currentRow?.evaluation) return false;
    if (isExecutive) return true;
    if (user.role === 'supervisor') {
      return workDate === getTodayStr();
    }
    return false;
  }, [currentRow, isExecutive, user.role, workDate]);

  const canCorrectAttendance = useMemo(() => {
    if (!currentRow?.attendance) return false;
    if (isExecutive) return true;
    if (user.role === 'supervisor') {
      return currentRow.attendance.workDate === getTodayStr();
    }
    return false;
  }, [currentRow, isExecutive, user.role]);

  // Live metrics calculation as soon as all 6 criteria are explicitly answered
  const liveMetrics = useMemo(() => {
    if (attendanceStatus !== 'present') return null;
    const flags: boolean[] = [];
    let answeredCount = 0;
    for (const c of EMPLOYEE_EVALUATION_CRITERIA) {
      const val = answers[c.id]?.passed;
      if (typeof val === 'boolean') {
        answeredCount += 1;
        flags.push(val);
      }
    }
    if (answeredCount !== EMPLOYEE_EVALUATION_CRITERIA.length) {
      const tempCorrect = flags.filter(Boolean).length;
      return {
        complete: false,
        answeredCount,
        totalPoints: tempCorrect,
        correctCount: tempCorrect,
        incorrectCount: flags.length - tempCorrect,
        percentage: Math.round(((tempCorrect / 6) * 100 + Number.EPSILON) * 100) / 100,
        ratingLabel: 'بانتظار إكمال المعايير الستة',
        ratingColor: 'amber' as const,
      };
    }
    const calc = calculateEmployeeEvaluationMetrics(flags, thresholds);
    return { complete: true, answeredCount, ...calc };
  }, [answers, attendanceStatus, thresholds]);

  const handleSetAllPassed = () => {
    const next: Record<number, { passed: boolean | null; reason: string }> = {};
    for (const c of EMPLOYEE_EVALUATION_CRITERIA) {
      next[c.id] = { passed: true, reason: '' };
    }
    setAnswers(next);
  };

  const validatePresentCriteria = (): boolean => {
    for (const c of EMPLOYEE_EVALUATION_CRITERIA) {
      const entry = answers[c.id];
      if (typeof entry?.passed !== 'boolean') {
        setError(`يرجى اختيار «صح» أو «خطأ» لمعيار: ${c.title}`);
        return false;
      }
      if (entry.passed === false && !entry.reason.trim()) {
        setError(`يرجى كتابة سبب اختيار «خطأ» في معيار: ${c.title}`);
        return false;
      }
    }
    return true;
  };

  const validateAbsenceReason = (status: EmployeeAttendanceStatus): boolean => {
    if (
      (status === 'excused_absence' || status === 'on_leave' || status === 'permission') &&
      !absenceReason.trim()
    ) {
      setError('يرجى كتابة سبب الغياب بعذر أو الإجازة أو الاستئذان');
      return false;
    }
    return true;
  };

  const handleSubmitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRow) return;
    setError(null);
    setMessage(null);

    if (attendanceStatus === 'present') {
      if (!validatePresentCriteria()) return;
    } else if (!validateAbsenceReason(attendanceStatus)) {
      return;
    }

    setSubmitting(true);
    try {
      const scoresPayload =
        attendanceStatus === 'present'
          ? EMPLOYEE_EVALUATION_CRITERIA.map((c) => ({
              criterionId: c.id,
              passed: answers[c.id]?.passed as boolean,
              reason: answers[c.id]?.reason?.trim() || '',
            }))
          : undefined;

      const res = await apiRequest<{ mode: string }>('/api/employee-evaluations', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: currentRow.employee.id,
          workDate,
          attendanceStatus,
          absenceReason: absenceReason.trim(),
          scores: scoresPayload,
          generalNotes: generalNotes.trim(),
          improvementSuggestion: improvementSuggestion.trim(),
        }),
      });

      await loadBoard(selectedDeptId, workDate);
      setMessage(
        res.mode === 'attendance_only'
          ? `تم تسجيل حالة الحضور (${ATTENDANCE_OPTIONS.find((o) => o.value === attendanceStatus)?.label}) للموظف ${currentRow.employee.fullName} في سجل الحضور المستقل دون احتساب صفر.`
          : `تم حفظ تقييم الموظف ${currentRow.employee.fullName} بنجاح.`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ التقييم اليومي');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRow?.evaluation) return;
    setError(null);
    setMessage(null);

    if (!editReason.trim()) {
      setError('يرجى كتابة سبب تصحيح التقييم لتوثيقه في سجل المراجعة');
      return;
    }

    if (!validatePresentCriteria()) return;

    setSubmitting(true);
    try {
      await apiRequest(`/api/employee-evaluations/${currentRow.evaluation.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          scores: EMPLOYEE_EVALUATION_CRITERIA.map((c) => ({
            criterionId: c.id,
            passed: answers[c.id]?.passed as boolean,
            reason: answers[c.id]?.reason?.trim() || '',
          })),
          generalNotes: generalNotes.trim(),
          improvementSuggestion: improvementSuggestion.trim(),
          editReason: editReason.trim(),
        }),
      });

      setIsEditingExisting(false);
      setEditReason('');
      await loadBoard(selectedDeptId, workDate);
      setMessage('تم تصحيح التقييم وحفظ القيم القديمة والجديدة في سجل المراجعات');
    } catch (err: any) {
      setError(err?.message || 'تعذر تصحيح التقييم');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveAttendanceCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRow?.attendance) return;
    setError(null);
    setMessage(null);

    if (!editReason.trim()) {
      setError('يرجى كتابة سبب تصحيح سجل الحضور لتوثيقه في سجل التدقيق');
      return;
    }

    const prevStatus = currentRow.attendance.attendanceStatus;
    if (prevStatus === 'present' && attendanceStatus === 'present' && currentRow.evaluation) {
      setError('لتعديل درجات موظف حاضر، استخدم زر «تصحيح التقييم» وليس تصحيح الحضور.');
      return;
    }

    if (attendanceStatus === 'present') {
      if (!validatePresentCriteria()) return;
    } else if (!validateAbsenceReason(attendanceStatus)) {
      return;
    }

    setSubmitting(true);
    try {
      const payload: any = {
        attendanceStatus,
        absenceReason: absenceReason.trim(),
        editReason: editReason.trim(),
      };
      if (attendanceStatus === 'present') {
        payload.scores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => ({
          criterionId: c.id,
          passed: answers[c.id]?.passed as boolean,
          reason: answers[c.id]?.reason?.trim() || '',
        }));
        payload.generalNotes = generalNotes.trim();
        payload.improvementSuggestion = improvementSuggestion.trim();
      }

      const res = await apiRequest<{ mode: string }>(
        `/api/employee-attendance/${currentRow.attendance.id}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );

      setIsCorrectingAttendance(false);
      setEditReason('');
      await loadBoard(selectedDeptId, workDate);
      setMessage(
        res.mode === 'evaluated'
          ? `تم تصحيح الحضور إلى «حاضر وعمل» وحفظ تقييم الموظف ${currentRow.employee.fullName}.`
          : `تم تصحيح سجل الحضور للموظف ${currentRow.employee.fullName} وحفظ السبب في سجل التدقيق.`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر تصحيح سجل الحضور');
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewRevisions = async (evalId: number) => {
    try {
      const res = await apiRequest<{ revisions: EmployeeEvaluationRevision[] }>(
        `/api/employee-evaluations/${evalId}/revisions`
      );
      setRevisions(Array.isArray(res?.revisions) ? res.revisions : []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل سجل التعديلات');
    }
  };

  const isFormUnlocked =
    !currentRow?.attendance && !currentRow?.evaluation
      ? true
      : isEditingExisting || isCorrectingAttendance;
  const isLocked = !isFormUnlocked;

  return (
    <div className="space-y-5">
      {/* Top Supervisor & Date Header */}
      <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#8E1422]">
              <User className="w-4 h-4 text-[#C88A1E]" />
              <span>المشرف / المقيّم: {board?.supervisorName || user.fullName}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10] mt-1">
              تقييم الموظفين اليومي
            </h1>
            <p className="text-xs text-[#6B4B3A] mt-0.5">
              تحديد الحضور والغياب والاستئذان أولاً، ثم التقييم وفق 6 معايير ثابتة (صح / خطأ) لكل
              موظف بشكل مستقل
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 bg-[#FAF3E3] rounded-xl border border-[#E6C78B] px-3 py-2 text-xs">
              <Calendar className="w-4 h-4 text-[#8E1422]" />
              <span className="font-bold text-[#4A200D]">تاريخ العمل:</span>
              <input
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                className="bg-transparent font-mono-num font-bold text-[#3A1214] focus:outline-none"
              />
            </div>

            {board?.summary && (
              <div className="rounded-xl bg-[#3A1214] text-[#FAF3E3] px-3.5 py-2 text-xs font-bold flex flex-wrap items-center gap-2.5">
                <span>
                  المقيّمون:{' '}
                  <strong className="text-[#F7D070] font-mono-num">
                    {board.summary.evaluatedCount}
                  </strong>
                </span>
                <span className="text-[#D8A33E]/40">|</span>
                <span>
                  غائب/إجازة:{' '}
                  <strong className="text-amber-300 font-mono-num">
                    {board.summary.absentOrLeaveCount}
                  </strong>
                </span>
                <span className="text-[#D8A33E]/40">|</span>
                <span>
                  استئذان:{' '}
                  <strong className="text-purple-200 font-mono-num">
                    {board.summary.permissionCount ?? 0}
                  </strong>
                </span>
                <span className="text-[#D8A33E]/40">|</span>
                <span>
                  المتبقي:{' '}
                  <strong className="text-white font-mono-num">{board.summary.pendingCount}</strong>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Assigned Departments Picker */}
        <div className="space-y-2 border-t border-[#EFE0C0] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#4A200D]">
              {user.role === 'supervisor' ? 'الأقسام المسندة إليك:' : 'اختر القسم التشغيلي:'}
            </span>
            {board?.departmentContext && (
              <span className="text-[11px] font-semibold text-[#6B4B3A] inline-flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-[#C88A1E]" />
                <span>
                  تقييمات الموظفين اليومية تُحسب مباشرة ضمن مؤشرات القسم والمنشأة دون حاجة لاعتماد
                </span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {(board?.departments || []).map((d) => {
              const active = d.id === selectedDeptId;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDeptId(d.id);
                    loadBoard(d.id, workDate);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[#8E1422] text-white border-[#8E1422] shadow-sm'
                      : 'bg-white text-[#4A200D] border-[#D8CBB3] hover:bg-[#FAF3E3]'
                  }`}
                >
                  {d.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-10 text-center text-xs font-semibold text-[#6B4B3A]">
          جاري تحميل قائمة موظفي القسم...
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-10 text-center space-y-2">
          <AlertCircle className="w-8 h-8 text-[#C88A1E] mx-auto" />
          <div className="text-sm font-bold text-[#3A1214]">
            لا يوجد موظفون نشطون مسجلون في هذا القسم حاليًا
          </div>
          <p className="text-xs text-[#6B4B3A]">
            يمكن لمدير النظام إضافة الموظفين وربطهم بالأقسام من شاشة «إدارة الموظفين».
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Employee Roster Sidebar */}
          <div className="lg:col-span-4 bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] overflow-hidden shadow-xs">
            <div className="px-4 py-3 bg-[#FAF3E3] border-b border-[#E6C78B] flex items-center justify-between">
              <span className="text-xs font-extrabold text-[#3A1214]">
                موظفو القسم ({rows.length})
              </span>
              <span className="text-[11px] font-semibold text-[#6B4B3A]">
                اختر الموظف للتقييم
              </span>
            </div>

            <div className="divide-y divide-[#F2ECE0] max-h-[560px] overflow-y-auto">
              {rows.map((row) => {
                const isSelected = row.employee.id === selectedEmployeeId;
                const hasEval = Boolean(row.evaluation);
                const hasNonPresent = Boolean(
                  row.attendance && row.attendance.attendanceStatus !== 'present'
                );

                return (
                  <button
                    key={row.employee.id}
                    type="button"
                    onClick={() => selectEmployeeRow(row)}
                    className={`w-full text-right p-3.5 transition flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#FDF4DF] border-r-4 border-r-[#8E1422]'
                        : 'hover:bg-[#FAF7F0]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[#3A1214] truncate">
                        {row.employee.fullName}
                      </div>
                      <div className="text-[11px] text-[#6B4B3A] mt-0.5 flex items-center gap-2">
                        <span className="font-mono-num">{row.employee.employeeCode}</span>
                        <span>·</span>
                        <span>{row.employee.fixedShift}</span>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {hasEval ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-800 font-mono-num">
                          <CheckCircle2 className="w-3 h-3" />
                          {row.evaluation!.totalPoints}/6
                        </span>
                      ) : hasNonPresent ? (
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                            row.attendance!.attendanceStatus === 'permission'
                              ? 'bg-purple-50 border-purple-200 text-purple-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {
                            ATTENDANCE_OPTIONS.find(
                              (o) => o.value === row.attendance!.attendanceStatus
                            )?.shortLabel
                          }
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF3E3] border border-[#DFC086] px-2 py-0.5 text-[11px] font-semibold text-[#6B4B3A]">
                          <Clock className="w-3 h-3" />
                          بانتظار التقييم
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main Employee Evaluation Form */}
          <div className="lg:col-span-8">
            {currentRow && (
              <form
                onSubmit={
                  isCorrectingAttendance
                    ? handleSaveAttendanceCorrection
                    : isEditingExisting
                      ? handleSaveCorrection
                      : handleSubmitNew
                }
                className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] p-4 sm:p-6 space-y-5 shadow-xs"
              >
                {/* Selected Employee Strip & Quick Navigation */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFE0C0] pb-4">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-lg font-extrabold text-[#3A1214]">
                        {currentRow.employee.fullName}
                      </h2>
                      <span className="rounded-md bg-[#FAF3E3] border border-[#E6C78B] px-2 py-0.5 text-[11px] font-mono-num font-bold text-[#8E1422]">
                        {currentRow.employee.employeeCode}
                      </span>
                    </div>
                    <div className="text-xs text-[#6B4B3A] mt-1">
                      القسم: <strong>{currentRow.employee.departmentName}</strong> · الوردية:{' '}
                      <strong>{currentRow.employee.fixedShift}</strong> · المشرف:{' '}
                      <strong>{currentRow.employee.supervisorName}</strong>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentRowIndex <= 0}
                      onClick={() => selectEmployeeRow(rows[currentRowIndex - 1])}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-1.5 text-xs font-bold text-[#4A200D] disabled:opacity-40 hover:bg-[#FAF3E3]"
                    >
                      <ChevronRight className="w-4 h-4" />
                      <span>السابق</span>
                    </button>
                    <button
                      type="button"
                      disabled={currentRowIndex >= rows.length - 1}
                      onClick={() => selectEmployeeRow(rows[currentRowIndex + 1])}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-1.5 text-xs font-bold text-[#4A200D] disabled:opacity-40 hover:bg-[#FAF3E3]"
                    >
                      <span>التالي</span>
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Existing Evaluation Banner */}
                {currentRow.evaluation && (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs">
                      <div className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {currentRow.evaluation.isApproved === true
                            ? `تم اعتماد تقييم هذا الموظف ليوم ${workDate}`
                            : `تم تسجيل تقييم هذا الموظف ليوم ${workDate} (مسجل مباشرة — لا يتطلب اعتمادًا)`}{' '}
                          — رقم:{' '}
                          <span className="font-mono-num">
                            {currentRow.evaluation.evaluationNumber}
                          </span>
                        </span>
                      </div>
                      <div className="text-[11px] text-emerald-800">
                        بواسطة: {currentRow.evaluation.evaluatedByName} · عدد التعديلات السابقة:{' '}
                        <strong className="font-mono-num">
                          {currentRow.evaluation.revisionCount}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {currentRow.evaluation.revisionCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleViewRevisions(currentRow.evaluation!.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-white px-3 py-1.5 text-[11px] font-bold text-emerald-900 hover:bg-emerald-50"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>سجل التصحيحات</span>
                        </button>
                      )}
                      {canCorrectExisting && !isEditingExisting && !isCorrectingAttendance && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsCorrectingAttendance(false);
                            setIsEditingExisting(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#8E1422] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#6E0D18]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تصحيح التقييم</span>
                        </button>
                      )}
                      {canCorrectAttendance && !isEditingExisting && !isCorrectingAttendance && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditingExisting(false);
                            setIsCorrectingAttendance(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-50"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تصحيح حالة الحضور</span>
                        </button>
                      )}
                      {isExecutive && onCreateCorrectiveAction && (
                        <button
                          type="button"
                          onClick={() =>
                            onCreateCorrectiveAction({
                              employeeEvaluationId: currentRow.evaluation!.id,
                              evaluationNumber: currentRow.evaluation!.evaluationNumber,
                              employeeName: currentRow.employee.fullName,
                              employeeCode: currentRow.employee.employeeCode,
                              departmentId: currentRow.evaluation!.departmentId,
                              supervisorName: currentRow.evaluation!.supervisorName,
                              workDate: currentRow.evaluation!.workDate,
                              problemDescription:
                                currentRow.evaluation!.generalNotes ||
                                currentRow.evaluation!.improvementSuggestion ||
                                `إجراء تصحيحي لتقييم ${currentRow.employee.fullName} (${currentRow.evaluation!.evaluationNumber})`,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#C88A1E] bg-[#FDF6E7] px-3 py-1.5 text-[11px] font-bold text-[#4A200D] hover:bg-[#F9EBD0]"
                        >
                          <Wrench className="w-3.5 h-3.5 text-[#8E1422]" />
                          <span>إنشاء إجراء تصحيحي</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {currentRow.attendance && !currentRow.evaluation && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-extrabold">
                        تم تسجيل حالة الحضور ليوم {workDate}:{' '}
                        {
                          ATTENDANCE_OPTIONS.find(
                            (o) => o.value === currentRow.attendance!.attendanceStatus
                          )?.label
                        }
                      </div>
                      {currentRow.attendance.absenceReason && (
                        <div>السبب: {currentRow.attendance.absenceReason}</div>
                      )}
                      <div className="text-[11px] text-amber-800">
                        محفوظ في سجل الحضور المستقل — لا يُنشأ تقييم أداء ولا يُحتسب صفرًا في المتوسطات.
                      </div>
                    </div>

                    {canCorrectAttendance && !isCorrectingAttendance ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingExisting(false);
                          setIsCorrectingAttendance(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#8E1422] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#6E0D18]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تصحيح حالة الحضور</span>
                      </button>
                    ) : !canCorrectAttendance && user.role === 'supervisor' ? (
                      <span className="text-[11px] font-semibold text-amber-900">
                        تعديل سجل يوم سابق يتم عبر مدير النظام أو مسؤول الإنتاج.
                      </span>
                    ) : null}
                  </div>
                )}

                {isCorrectingAttendance && currentRow.attendance && (
                  <div className="rounded-xl border border-[#C88A1E] bg-[#FDF6E7] p-3 text-xs text-[#4A200D]">
                    <strong>وضع تصحيح سجل الحضور:</strong>{' '}
                    {currentRow.attendance.attendanceStatus === 'present' && currentRow.evaluation
                      ? 'عند تغيير الحالة من «حاضر وعمل» إلى غياب أو إجازة أو استئذان، سيتم حذف التقييم المرتبط تلقائيًا حتى لا يؤثر على المتوسطات.'
                      : 'يمكنك تعديل حالة الحضور أو تحويلها إلى «حاضر وعمل» مع استيفاء معايير التقييم الستة.'}
                  </div>
                )}

                {/* Step 1: Daily Attendance Status */}
                <div className="space-y-2.5">
                  <label className="block text-xs font-extrabold text-[#3A1214]">
                    أولاً: تحديد حالة الحضور والغياب والاستئذان اليومية
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {ATTENDANCE_OPTIONS.map((opt) => {
                      const active = attendanceStatus === opt.value;
                      const disableAttendanceBtn =
                        isEditingExisting || (isLocked && !isCorrectingAttendance);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={disableAttendanceBtn}
                          onClick={() => setAttendanceStatus(opt.value)}
                          className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition text-center ${
                            active
                              ? `${opt.tone} ring-2 ring-[#8E1422]/40 shadow-xs`
                              : 'bg-white border-[#D8CBB3] text-[#5E3A24] hover:bg-[#FAF3E3]'
                          } disabled:opacity-75`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Branch A: Absent / Leave / Permission Reason */}
                {attendanceStatus !== 'present' ? (
                  <div className="rounded-2xl border border-amber-200 bg-[#FAF7F0] p-4 space-y-3 text-xs">
                    <div className="font-bold text-[#4A200D] flex items-start gap-2">
                      <Info className="w-4 h-4 text-[#C88A1E] shrink-0 mt-0.5" />
                      <span>
                        عند اختيار الغياب أو الإجازة أو الاستئذان لا يتم إنشاء تقييم أداء للموظف ولا
                        يُحتسب صفرًا، بل يُوثّق اليوم في سجل الحضور المستقل فقط.
                      </span>
                    </div>

                    <div>
                      <label className="block font-bold text-[#4A200D] mb-1">
                        سبب الغياب أو الإجازة أو الاستئذان{' '}
                        {(attendanceStatus === 'excused_absence' ||
                          attendanceStatus === 'on_leave' ||
                          attendanceStatus === 'permission') &&
                          '*'}
                      </label>
                      <input
                        type="text"
                        disabled={isLocked}
                        value={absenceReason}
                        onChange={(e) => setAbsenceReason(e.target.value)}
                        placeholder="أدخل سبب الإجازة أو العذر أو الاستئذان..."
                        className="w-full rounded-xl border border-[#D8CBB3] bg-white px-3.5 py-2.5 focus:border-[#8E1422] focus:outline-none disabled:bg-[#FAF3E3]"
                      />
                    </div>
                  </div>
                ) : (
                  /* Branch B: 6 Fixed True/False Evaluation Criteria */
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#3A1214]">
                        ثانيًا: معايير التقييم الستة الثابتة (صح = 1 نقطة، خطأ = 0)
                      </span>
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={handleSetAllPassed}
                          className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 hover:bg-emerald-100 transition"
                        >
                          تحديد الكل «صح»
                        </button>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      {EMPLOYEE_EVALUATION_CRITERIA.map((crit) => {
                        const state = answers[crit.id] || { passed: null, reason: '' };
                        return (
                          <div
                            key={crit.id}
                            className={`rounded-xl border p-3.5 transition space-y-2.5 ${
                              state.passed === true
                                ? 'border-emerald-200 bg-emerald-50/35'
                                : state.passed === false
                                  ? 'border-red-200 bg-red-50/35'
                                  : 'border-[#E6DCC8] bg-white'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div>
                                <div className="text-xs font-extrabold text-[#3A1214]">
                                  <span className="font-mono-num text-[#8E1422] ml-1.5">
                                    {crit.sortOrder}.
                                  </span>
                                  {crit.title}
                                </div>
                                <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                                  {crit.description}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={isLocked}
                                  onClick={() =>
                                    setAnswers((prev) => ({
                                      ...prev,
                                      [crit.id]: { passed: true, reason: '' },
                                    }))
                                  }
                                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition ${
                                    state.passed === true
                                      ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                                      : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'
                                  } disabled:opacity-75`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>صح (1)</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isLocked}
                                  onClick={() =>
                                    setAnswers((prev) => ({
                                      ...prev,
                                      [crit.id]: {
                                        passed: false,
                                        reason: prev[crit.id]?.reason || '',
                                      },
                                    }))
                                  }
                                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition ${
                                    state.passed === false
                                      ? 'bg-[#9E1B2B] text-white border-[#9E1B2B] shadow-xs'
                                      : 'bg-white text-[#9E1B2B] border-red-300 hover:bg-red-50'
                                  } disabled:opacity-75`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>خطأ (0)</span>
                                </button>
                              </div>
                            </div>

                            {state.passed === false && (
                              <div>
                                <label className="block text-[11px] font-bold text-[#9E1B2B] mb-1">
                                  توضيح السبب (مطلوب عند اختيار «خطأ») *
                                </label>
                                <input
                                  type="text"
                                  required
                                  disabled={isLocked}
                                  value={state.reason}
                                  onChange={(e) =>
                                    setAnswers((prev) => ({
                                      ...prev,
                                      [crit.id]: { passed: false, reason: e.target.value },
                                    }))
                                  }
                                  placeholder="اذكر سبب الملاحظة بوضوح وموضوعية..."
                                  className="w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none disabled:bg-[#FAF7F0]"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Policy Assurance Banner */}
                    <div className="rounded-xl border border-[#E6C78B] bg-[#FAF3E3] px-3.5 py-2.5 text-[11px] font-semibold text-[#5E3A24] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#8E1422] shrink-0" />
                      <span>
                        سياسة التقييم: الإجابة بـ «خطأ» تُستخدم لمتابعة التطوير والتحسين الفني فقط ولا
                        تُعتبر وحدها مخالفة تستوجب العقوبة.
                      </span>
                    </div>

                    {/* Live Calculated Summary Card */}
                    {liveMetrics && (
                      <div className="rounded-2xl bg-[#3A1214] text-[#FAF3E3] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
                        <div>
                          <div className="text-[11px] text-[#E5B856]">مجموع النقاط</div>
                          <div className="text-xl font-extrabold font-mono-num text-white">
                            {liveMetrics.totalPoints} / 6
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#E5B856]">النسبة المئوية</div>
                          <div className="text-xl font-extrabold font-mono-num text-[#F7D070]">
                            {liveMetrics.percentage}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#E5B856]">الإجابات (صح / خطأ)</div>
                          <div className="text-sm font-extrabold font-mono-num">
                            <span className="text-emerald-300">{liveMetrics.correctCount} صح</span>
                            <span className="mx-1.5 text-[#D8A33E]">/</span>
                            <span className="text-rose-300">{liveMetrics.incorrectCount} خطأ</span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#E5B856]">التصنيف النهائي</div>
                          <span
                            className={`inline-block mt-1 px-2.5 py-0.5 rounded-full border text-xs font-extrabold ${
                              RATING_BADGE_COLORS[liveMetrics.ratingColor] || RATING_BADGE_COLORS.amber
                            }`}
                          >
                            {liveMetrics.ratingLabel}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Notes & Improvement Suggestion */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block font-bold text-[#4A200D] mb-1">
                          الملاحظات العامة
                        </label>
                        <textarea
                          rows={2}
                          disabled={isLocked}
                          value={generalNotes}
                          onChange={(e) => setGeneralNotes(e.target.value)}
                          placeholder="ملاحظات إضافية عن أداء الموظف اليوم..."
                          className="w-full rounded-xl border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none disabled:bg-[#FAF7F0]"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-[#4A200D] mb-1">
                          إجراء تحسين مقترح
                        </label>
                        <textarea
                          rows={2}
                          disabled={isLocked}
                          value={improvementSuggestion}
                          onChange={(e) => setImprovementSuggestion(e.target.value)}
                          placeholder="تدريب عملي، متابعة خطوة محددة، توجيه مباشر..."
                          className="w-full rounded-xl border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none disabled:bg-[#FAF7F0]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {(isEditingExisting || isCorrectingAttendance) && (
                  <div className="rounded-xl border-2 border-[#C88A1E] bg-[#FDF6E7] p-3.5 text-xs space-y-2">
                    <label className="block font-extrabold text-[#3A1214]">
                      {isCorrectingAttendance
                        ? 'سبب تصحيح حالة الحضور (مطلوب للتوثيق في سجل التدقيق) *'
                        : 'سبب تصحيح التقييم (مطلوب للتوثيق في سجل التدقيق) *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      placeholder="اذكر سبب التصحيح بوضوح..."
                      className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                    />
                  </div>
                )}

                {/* Action Buttons */}
                {!isLocked && (
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EFE0C0]">
                    {(isEditingExisting || isCorrectingAttendance) && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingExisting(false);
                          setIsCorrectingAttendance(false);
                          selectEmployeeRow(currentRow);
                        }}
                        className="rounded-xl border border-[#D8CBB3] px-4 py-2.5 text-xs font-bold text-[#4A200D]"
                      >
                        إلغاء التصحيح
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rounded-xl bg-gradient-to-b from-[#A31929] to-[#6E0D18] border border-[#E5B856]/60 px-6 py-2.5 text-xs font-extrabold text-white shadow hover:brightness-105 disabled:opacity-60 transition"
                    >
                      {submitting
                        ? 'جاري الحفظ...'
                        : isCorrectingAttendance
                          ? 'حفظ تصحيح الحضور وتوثيقه'
                          : isEditingExisting
                            ? 'حفظ التصحيح وتوثيق المراجعة'
                            : attendanceStatus === 'present'
                              ? 'حفظ التقييم اليومي للموظف'
                              : 'حفظ حالة الحضور في السجل المستقل'}
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      )}

      {/* Evaluation Revisions Audit Modal */}
      {revisions !== null && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] shadow-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3A1214] text-white flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#F7D070]">
                سجل تصحيحات وتعديلات التقييم ({revisions.length})
              </h3>
              <button
                type="button"
                onClick={() => setRevisions(null)}
                className="p-1 text-[#FAF3E3]/80 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              {revisions.length === 0 ? (
                <p className="text-[#6B4B3A] text-center py-6">لا توجد تعديلات سابقة.</p>
              ) : (
                revisions.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-xl border border-[#E6C78B] bg-white p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-[#3A1214]">
                        بواسطة: {rev.editedByName}
                      </span>
                      <span className="font-mono-num text-[11px] text-[#6B4B3A]">
                        {rev.createdAt}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#FAF3E3] px-3 py-2 text-[#4A200D]">
                      <strong>سبب التعديل:</strong> {rev.editReason}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono-num">
                      <span className="text-red-800">
                        القيمة السابقة: {rev.oldTotalPoints}/6 ({rev.oldPercentage}% —{' '}
                        {rev.oldRatingLabel})
                      </span>
                      <span className="text-[#C88A1E]">←</span>
                      <span className="text-emerald-800 font-bold">
                        القيمة الجديدة: {rev.newTotalPoints}/6 ({rev.newPercentage}% —{' '}
                        {rev.newRatingLabel})
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
