import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Plus, Save, UserCheck, Wrench } from 'lucide-react';
import type {
  AuthUser,
  CorrectiveAction,
  CorrectiveActionStatus,
  Department,
  EmployeeEvaluation,
  EvaluationReport,
} from '../../shared/types';
import type { EmployeeEvaluationActionPrefill } from '../App';
import { apiRequest } from '../lib/api';
import { ActionStatusLabel } from './ScoreBadge';

interface ScopedActionsUser extends AuthUser {
  assignedSections?: string[];
}

interface CorrectiveActionsViewProps {
  user: ScopedActionsUser;
  prefillFromReport?: EvaluationReport | null;
  prefillFromEmployeeEvaluation?: EmployeeEvaluationActionPrefill | null;
  onClearPrefill?: () => void;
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
  user: ScopedActionsUser,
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

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export const CorrectiveActionsView: React.FC<CorrectiveActionsViewProps> = ({
  user,
  prefillFromReport,
  prefillFromEmployeeEvaluation,
  onClearPrefill,
}) => {
  const [actions, setActions] = useState<CorrectiveAction[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [recentEmployeeEvaluations, setRecentEmployeeEvaluations] = useState<EmployeeEvaluation[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'overdue' | 'open' | 'completed'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canCreateOrClose = user.role === 'admin' || user.role === 'production_manager';

  // Create form (Admin / Production Manager Only)
  const [showCreate, setShowCreate] = useState(
    Boolean((prefillFromReport || prefillFromEmployeeEvaluation) && canCreateOrClose)
  );
  const [departmentId, setDepartmentId] = useState<string>(
    prefillFromEmployeeEvaluation
      ? String(prefillFromEmployeeEvaluation.departmentId)
      : prefillFromReport
        ? String(prefillFromReport.departmentId)
        : ''
  );
  const [reportId, setReportId] = useState<number | null>(prefillFromReport?.id ?? null);
  const [employeeEvaluationId, setEmployeeEvaluationId] = useState<number | null>(
    prefillFromEmployeeEvaluation?.employeeEvaluationId ?? null
  );
  const [problemDescription, setProblemDescription] = useState(
    prefillFromEmployeeEvaluation?.problemDescription || prefillFromReport?.notes || ''
  );
  const [rootCause, setRootCause] = useState('');
  const [requiredAction, setRequiredAction] = useState('');
  const [responsiblePerson, setResponsiblePerson] = useState(
    prefillFromEmployeeEvaluation?.supervisorName || prefillFromReport?.supervisorName || ''
  );
  const [targetDate, setTargetDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });

  // Edit drawer/modal state
  const [editingAction, setEditingAction] = useState<CorrectiveAction | null>(null);
  const [editStatus, setEditStatus] = useState<CorrectiveActionStatus>('new');
  const [editFollowup, setEditFollowup] = useState('');
  const [editVerification, setEditVerification] = useState('');
  const [saving, setSaving] = useState(false);

  const allowedDepartments = useMemo(() => {
    if (canCreateOrClose) return departments;
    return departments.filter((d) => isDepartmentAllowed(user, d.name, d.id));
  }, [departments, user, canCreateOrClose]);

  const scopedActions = useMemo(() => {
    if (canCreateOrClose) return actions;
    return actions.filter((a) => isDepartmentAllowed(user, a.departmentName, a.departmentId));
  }, [actions, user, canCreateOrClose]);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [actRes, deptRes] = await Promise.all([
        apiRequest<{ actions: CorrectiveAction[] }>('/api/corrective-actions'),
        apiRequest<{ departments: Department[] }>('/api/departments'),
      ]);
      setActions(Array.isArray(actRes?.actions) ? actRes.actions : []);
      setDepartments(Array.isArray(deptRes?.departments) ? deptRes.departments : []);

      if (canCreateOrClose) {
        try {
          const empRepRes = await apiRequest<{
            dailyRows?: Array<{ evaluation: EmployeeEvaluation | null }>;
          }>(`/api/employee-reports?date=${todayStr()}&departmentId=all&employeeId=all`);
          const evals = (empRepRes?.dailyRows || [])
            .map((r) => r.evaluation)
            .filter((ev): ev is EmployeeEvaluation => Boolean(ev));
          setRecentEmployeeEvaluations(evals);
        } catch {
          setRecentEmployeeEvaluations([]);
        }
      }
    } catch (err: any) {
      setError(err.message || 'تعذر تحميل الإجراءات التصحيحية');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (prefillFromEmployeeEvaluation && canCreateOrClose) {
      setShowCreate(true);
      setDepartmentId(String(prefillFromEmployeeEvaluation.departmentId));
      setEmployeeEvaluationId(prefillFromEmployeeEvaluation.employeeEvaluationId);
      setReportId(null);
      setProblemDescription(prefillFromEmployeeEvaluation.problemDescription || '');
      setResponsiblePerson(prefillFromEmployeeEvaluation.supervisorName || '');
      return;
    }

    if (prefillFromReport && canCreateOrClose) {
      setShowCreate(true);
      setDepartmentId(String(prefillFromReport.departmentId));
      setReportId(prefillFromReport.id);
      setEmployeeEvaluationId(null);
      setProblemDescription(
        prefillFromReport.notes || `ملاحظة من التقرير ${prefillFromReport.reportNumber}`
      );
      setResponsiblePerson(prefillFromReport.supervisorName || '');
    }
  }, [prefillFromEmployeeEvaluation, prefillFromReport, canCreateOrClose]);

  const employeeEvaluationOptions = useMemo(() => {
    const map = new Map<
      number,
      {
        id: number;
        evaluationNumber: string;
        employeeName: string;
        departmentId: number;
        supervisorName: string;
        workDate: string;
        summaryNote: string;
      }
    >();

    for (const ev of recentEmployeeEvaluations) {
      map.set(ev.id, {
        id: ev.id,
        evaluationNumber: ev.evaluationNumber,
        employeeName: ev.employeeName,
        departmentId: ev.departmentId,
        supervisorName: ev.supervisorName,
        workDate: ev.workDate,
        summaryNote:
          ev.generalNotes ||
          ev.improvementSuggestion ||
          `متابعة أداء الموظف ${ev.employeeName} (${ev.evaluationNumber})`,
      });
    }

    if (
      prefillFromEmployeeEvaluation &&
      !map.has(prefillFromEmployeeEvaluation.employeeEvaluationId)
    ) {
      map.set(prefillFromEmployeeEvaluation.employeeEvaluationId, {
        id: prefillFromEmployeeEvaluation.employeeEvaluationId,
        evaluationNumber: prefillFromEmployeeEvaluation.evaluationNumber,
        employeeName: prefillFromEmployeeEvaluation.employeeName,
        departmentId: prefillFromEmployeeEvaluation.departmentId,
        supervisorName: prefillFromEmployeeEvaluation.supervisorName,
        workDate: prefillFromEmployeeEvaluation.workDate,
        summaryNote: prefillFromEmployeeEvaluation.problemDescription,
      });
    }

    return Array.from(map.values());
  }, [recentEmployeeEvaluations, prefillFromEmployeeEvaluation]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateOrClose) return;
    setError(null);
    setSaving(true);
    try {
      await apiRequest('/api/corrective-actions', {
        method: 'POST',
        body: JSON.stringify({
          reportId: reportId ?? null,
          employeeEvaluationId: employeeEvaluationId ?? null,
          departmentId: Number(departmentId),
          problemDescription,
          rootCause,
          requiredAction,
          responsiblePerson,
          targetDate,
        }),
      });
      setShowCreate(false);
      setProblemDescription('');
      setRootCause('');
      setRequiredAction('');
      setReportId(null);
      setEmployeeEvaluationId(null);
      onClearPrefill?.();
      await loadData();
    } catch (err: any) {
      setError(err.message || 'تعذر تسجيل الإجراء التصحيحي');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAction) return;
    if (
      !canCreateOrClose &&
      !isDepartmentAllowed(user, editingAction.departmentName, editingAction.departmentId)
    ) {
      setError('لا تملك صلاحية تعديل إجراء خارج نطاق قسمك.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/corrective-actions/${editingAction.id}`, {
        method: 'PUT',
        body: JSON.stringify(
          !canCreateOrClose
            ? { followupNotes: editFollowup }
            : {
                status: editStatus,
                followupNotes: editFollowup,
                verificationResult: editVerification,
              }
        ),
      });
      setEditingAction(null);
      await loadData();
    } catch (err: any) {
      setError(err.message || 'تعذر تحديث الإجراء التصحيحي');
    } finally {
      setSaving(false);
    }
  };

  const filtered = scopedActions.filter((a) => {
    if (filterMode === 'overdue') return a.isOverdue;
    if (filterMode === 'open') return a.status !== 'completed';
    if (filterMode === 'completed') return a.status === 'completed';
    return true;
  });

  const overdueCount = scopedActions.filter((a) => a.isOverdue).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            إدارة الملاحظات والإجراءات التصحيحية
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {canCreateOrClose
              ? 'توثيق المشكلات التشغيلية، ربطها بتقييمات الموظفين أو السجلات السابقة، ومتابعة التنفيذ والتحقق'
              : 'متابعة الإجراءات التصحيحية الخاصة بالأقسام المسندة إلى حسابك فقط'}
          </p>
        </div>

        {canCreateOrClose && (
          <button
            type="button"
            onClick={() => setShowCreate(!showCreate)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#9E1B2B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1422] shadow-sm min-h-[42px] whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-[#E5A93B]" />
            <span>تسجيل إجراء تصحيحي جديد</span>
          </button>
        )}
      </div>

      {overdueCount > 0 && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 flex items-center gap-2.5 text-xs font-semibold text-[#7F1422]">
          <AlertTriangle className="w-4 h-4 text-[#9E1B2B] shrink-0" />
          <span>يوجد {overdueCount} إجراء تصحيحي متأخر تجاوز الموعد المستهدف للإنجاز.</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B]">
          {error}
        </div>
      )}

      {/* Create Corrective Action Form (Admin / Production Manager) */}
      {showCreate && canCreateOrClose && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between border-b border-[#F2ECE0] pb-3">
            <h2 className="text-sm font-bold text-[#3B1E10]">تسجيل إجراء تصحيحي جديد</h2>
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                setReportId(null);
                setEmployeeEvaluationId(null);
                onClearPrefill?.();
              }}
              className="text-xs text-[#6B4B3A] hover:text-[#3B1E10]"
            >
              إلغاء
            </button>
          </div>

          {prefillFromEmployeeEvaluation && employeeEvaluationId === prefillFromEmployeeEvaluation.employeeEvaluationId && (
            <div className="rounded-xl border border-[#C88A1E]/45 bg-[#FDF6E7] px-3.5 py-2.5 text-xs text-[#4A200D] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#8E1422]" />
                <span>
                  مرتبط بتقييم الموظف:{' '}
                  <strong>{prefillFromEmployeeEvaluation.employeeName}</strong> (
                  <span className="font-mono-num">
                    {prefillFromEmployeeEvaluation.evaluationNumber}
                  </span>
                  ) · بتاريخ{' '}
                  <span className="font-mono-num">{prefillFromEmployeeEvaluation.workDate}</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEmployeeEvaluationId(null);
                  onClearPrefill?.();
                }}
                className="text-[11px] font-bold text-[#9E1B2B] hover:underline"
              >
                فك الارتباط
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">القسم المعني *</label>
              <select
                required
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">-- اختر القسم --</option>
                {allowedDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                ربط بتقييم موظف (اختياري)
              </label>
              <select
                value={employeeEvaluationId ? String(employeeEvaluationId) : ''}
                onChange={(e) => {
                  const val = e.target.value ? Number(e.target.value) : null;
                  setEmployeeEvaluationId(val);
                  if (val) {
                    setReportId(null);
                    const picked = employeeEvaluationOptions.find((o) => o.id === val);
                    if (picked) {
                      setDepartmentId(String(picked.departmentId));
                      if (!responsiblePerson.trim()) {
                        setResponsiblePerson(picked.supervisorName);
                      }
                      if (!problemDescription.trim()) {
                        setProblemDescription(picked.summaryNote);
                      }
                    }
                  }
                }}
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">-- بدون ربط بتقييم موظف --</option>
                {employeeEvaluationOptions.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.employeeName} ({ev.evaluationNumber} · {ev.workDate})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                الشخص المسؤول عن التنفيذ *
              </label>
              <input
                type="text"
                required
                value={responsiblePerson}
                onChange={(e) => setResponsiblePerson(e.target.value)}
                placeholder="اسم المشرف أو الفني المسؤول"
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                الموعد المستهدف للإنجاز *
              </label>
              <input
                type="date"
                required
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">وصف المشكلة *</label>
              <textarea
                rows={3}
                required
                value={problemDescription}
                onChange={(e) => setProblemDescription(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                سبب المشكلة (السبب الجذري)
              </label>
              <textarea
                rows={3}
                value={rootCause}
                onChange={(e) => setRootCause(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                الإجراء المطلوب *
              </label>
              <textarea
                rows={3}
                required
                value={requiredAction}
                onChange={(e) => setRequiredAction(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#9E1B2B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1422] min-h-[42px]"
            >
              <Save className="w-4 h-4 text-[#E5A93B]" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ الإجراء التصحيحي'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8] w-fit">
        {(
          [
            { id: 'all', label: `الكل (${scopedActions.length})` },
            { id: 'overdue', label: `المتأخرة (${overdueCount})` },
            { id: 'open', label: 'قيد المعالجة' },
            { id: 'completed', label: 'مكتملة' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilterMode(t.id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
              filterMode === t.id
                ? 'bg-white text-[#9E1B2B] shadow-sm border border-[#E6DCC8]'
                : 'text-[#6B4B3A] hover:text-[#3B1E10]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="space-y-3">
        {loading ? (
          <div className="p-8 text-center text-xs text-[#6B4B3A]">جاري التحميل...</div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-10 text-center space-y-2 shadow-xs">
            <Wrench className="w-7 h-7 text-[#C88A1E]/60 mx-auto" />
            <p className="text-sm font-semibold text-[#3B1E10]">لا توجد إجراءات تصحيحية مسجلة</p>
            <p className="text-xs text-[#6B4B3A]">
              {canCreateOrClose
                ? 'يمكن لمدير النظام أو مسؤول الإنتاج تسجيل إجراء تصحيحي وربطه بتقييم موظف عند الحاجة'
                : 'لا توجد إجراءات تصحيحية مسجلة لقسمك حالياً'}
            </p>
          </div>
        ) : (
          filtered.map((act) => (
            <div
              key={act.id}
              className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 space-y-3 shadow-xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono-num font-bold text-[#9E1B2B]">{act.actionCode}</span>
                  <span className="font-bold text-[#3B1E10]">{act.departmentName}</span>
                  {act.employeeEvaluationNumber && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#FAF3E3] border border-[#E6C78B] px-2 py-0.5 text-[11px] font-semibold font-mono-num text-[#4A200D]">
                      <UserCheck className="w-3 h-3 text-[#8E1422]" />
                      تقييم موظف {act.employeeEvaluationNumber}
                    </span>
                  )}
                  {act.reportNumber && (
                    <span className="font-mono-num text-[#6B4B3A]">
                      · تقرير أرشيف {act.reportNumber}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <ActionStatusLabel status={act.status} isOverdue={act.isOverdue} />
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAction(act);
                      setEditStatus(act.status);
                      setEditFollowup(act.followupNotes || '');
                      setEditVerification(act.verificationResult || '');
                    }}
                    className="rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-3 py-1.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FDF6E7]"
                  >
                    {canCreateOrClose ? 'متابعة وتحديث' : 'إضافة ملاحظة متابعة'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="text-[#8E6A52] block">وصف المشكلة</span>
                  <p className="text-[#2A150B] font-medium mt-0.5">{act.problemDescription}</p>
                </div>
                <div>
                  <span className="text-[#8E6A52] block">السبب الجذري</span>
                  <p className="text-[#4A200D] mt-0.5">{act.rootCause || '—'}</p>
                </div>
                <div>
                  <span className="text-[#8E6A52] block">الإجراء المطلوب</span>
                  <p className="text-[#2A150B] font-medium mt-0.5">{act.requiredAction}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-[#F2ECE0] text-[11px] text-[#6B4B3A]">
                <span>
                  المسؤول: <strong className="text-[#3B1E10]">{act.responsiblePerson}</strong>
                </span>
                <span className="font-mono-num">تاريخ التسجيل: {act.recordedDate}</span>
                <span
                  className={`font-mono-num ${act.isOverdue ? 'text-[#9E1B2B] font-bold' : ''}`}
                >
                  الموعد المستهدف: {act.targetDate}
                </span>
                {act.verificationResult && (
                  <span>
                    التحقق: <strong className="text-emerald-800">{act.verificationResult}</strong>
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Edit Modal */}
      {editingAction && (
        <div className="fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateAction}
            className="w-full max-w-lg bg-white rounded-2xl border border-[#E6DCC8] p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-bold font-display text-[#3B1E10]">
              متابعة الإجراء التصحيحي ({editingAction.actionCode})
            </h3>

            {canCreateOrClose && (
              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                  حالة التنفيذ
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as CorrectiveActionStatus)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                >
                  <option value="new">جديد</option>
                  <option value="in_progress">قيد التنفيذ</option>
                  <option value="completed">مكتمل</option>
                  <option value="not_resolved">لم تتم المعالجة</option>
                  <option value="needs_followup">يحتاج إلى متابعة</option>
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                ملاحظات المتابعة
              </label>
              <textarea
                rows={3}
                value={editFollowup}
                onChange={(e) => setEditFollowup(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            {canCreateOrClose && (
              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                  نتيجة التحقق من المعالجة
                </label>
                <textarea
                  rows={2}
                  value={editVerification}
                  onChange={(e) => setEditVerification(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingAction(null)}
                className="rounded-lg border border-[#D8CBB3] px-4 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ التحديث'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
