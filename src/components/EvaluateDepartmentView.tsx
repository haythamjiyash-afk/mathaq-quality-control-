import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Save,
  Send,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Department,
  EvaluationReport,
  ReportStatus,
  ShiftType,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { publishEvaluationToCloud } from '../services/evaluationSync';
import {
  DuplicateEvaluationGuardBanner,
  type DuplicateReportInfo,
} from './DuplicateEvaluationGuardBanner';

interface ScopedEvalUser extends AuthUser {
  assignedSections?: string[];
}

interface EvaluateDepartmentViewProps {
  user: ScopedEvalUser;
  initialDepartmentId?: number;
  editingReportId?: number | null;
  departments?: Department[];
  onSaved?: (report?: EvaluationReport) => void;
  onReportSubmitted?: () => void;
  onDoneEditing?: () => void;
  onCancel?: () => void;
}

interface CriterionItem {
  id: string;
  label: string;
  weight: number;
  score: number;
}

const LOCAL_CLOUD_REPORTS_KEY = 'mathaq_cloud_evaluations_v1';

const DEFAULT_CRITERIA: CriterionItem[] = [
  { id: 'hygiene', label: 'النظافة العامة والسلامة الغذائية', weight: 25, score: 8 },
  { id: 'quality', label: 'جودة التحضير والمذاق والالتزام بالوصفة', weight: 25, score: 8 },
  { id: 'speed', label: 'سرعة الإنجاز وانسيابية التشغيل', weight: 20, score: 8 },
  { id: 'packaging', label: 'التغليف والوزن والتقديم المطابق للمعايير', weight: 15, score: 8 },
  { id: 'discipline', label: 'انضباط الطاقم والزي والمعدات', weight: 15, score: 8 },
];

const FALLBACK_DEPARTMENTS: Department[] = [
  { id: 1, name: 'قسم المضغوط', code: 'D01', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 2, name: 'قسم الشواية', code: 'D02', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 3, name: 'قسم تجميع الأرز (خط المحلي)', code: 'D03', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 4, name: 'قسم تجميع الأرز (خط السفري)', code: 'D04', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 5, name: 'قسم السفري', code: 'D05', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 6, name: 'المطبخ المركزي', code: 'D06', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 7, name: 'قسم الفحم والمضبي', code: 'D07', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 8, name: 'البروست والبيتزا', code: 'D08', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 9, name: 'تجميع العوائل', code: 'D09', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 10, name: 'التجميع البارد المحلي', code: 'D10', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
  { id: 11, name: 'الحلويات', code: 'D11', isActive: true, supervisorId: null, supervisorName: null, criteriaCount: 5, targetCriteriaCount: 5 },
];

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentTimeStr(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function getDefaultShift(): ShiftType {
  return 'single';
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
  user: ScopedEvalUser,
  deptName?: string,
  deptId?: number
): boolean {
  if (user.role === 'admin') return true;
  const assigned = Array.isArray(user.assignedSections) ? user.assignedSections : [];
  if (assigned.length === 0) return false;

  const cleanName = normalizeArabicToken(deptName || '');
  const cleanId = deptId !== undefined ? String(deptId).trim() : '';

  return assigned.some((item) => {
    const rawToken = (item || '').trim();
    const token = normalizeArabicToken(rawToken);
    if (!token) return false;
    return (
      (cleanName &&
        (cleanName === token || cleanName.includes(token) || token.includes(cleanName))) ||
      (cleanId && cleanId === rawToken)
    );
  });
}

function getRatingMeta(score: number): { label: string; color: string } {
  if (score >= 9) return { label: 'ممتاز', color: 'emerald' };
  if (score >= 7.5) return { label: 'جيد جداً', color: 'blue' };
  if (score >= 6) return { label: 'جيد', color: 'amber' };
  return { label: 'يحتاج متابعة', color: 'red' };
}

function normalizeDeptDedupeKey(deptName?: string, deptId?: number): string {
  let clean = normalizeArabicToken(deptName || '');
  if (clean.startsWith('قسم ') && clean !== 'قسم غير محدد') {
    clean = clean.slice(4).trim();
  }
  return clean || String(deptId || 'unknown');
}

function findLocalDuplicateReport(
  deptName: string,
  deptId: number,
  evalDate: string
): DuplicateReportInfo | null {
  try {
    const raw = localStorage.getItem(LOCAL_CLOUD_REPORTS_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return null;

    // Scrub synthetic 3-digit Firestore cache echoes from older builds
    const cleaned = arr.filter((item: any) => {
      if (!item || typeof item !== 'object') return false;
      const num = String(item.reportNumber || '');
      return !/^CLD-\d{8}-\d{3}$/.test(num);
    });
    if (cleaned.length !== arr.length) {
      localStorage.setItem(LOCAL_CLOUD_REPORTS_KEY, JSON.stringify(cleaned));
    }

    const targetKey = normalizeDeptDedupeKey(deptName, deptId);
    const match = cleaned.find((item: any) => {
      if (!item || item.status === 'draft') return false;
      const ms =
        typeof item.createdAtMs === 'number' && item.createdAtMs > 0
          ? item.createdAtMs
          : typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
            ? Date.parse(item.createdAt)
            : 0;
      const itemDate =
        ms > 0
          ? toLocalDateStr(new Date(ms))
          : item.evaluationDate || item.date || '';
      if (itemDate !== evalDate) return false;
      const itemKey = normalizeDeptDedupeKey(
        item.departmentName || item.department,
        item.departmentId
      );
      return itemKey === targetKey;
    });
    if (!match) return null;
    return {
      id: Number(match.id) || 0,
      reportNumber: String(match.reportNumber || ''),
      evaluationDate: evalDate,
      shift: 'single',
      supervisorName: match.supervisorName || '',
      evaluationTime: match.evaluationTime || '',
    };
  } catch {
    return null;
  }
}

function saveReportToLocalStorage(report: EvaluationReport): void {
  try {
    const raw = localStorage.getItem(LOCAL_CLOUD_REPORTS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const arr = Array.isArray(list) ? list : [];
    const targetDeptKey = normalizeDeptDedupeKey(report.departmentName, report.departmentId);
    const filtered = arr.filter((item: any) => {
      if (item?.reportNumber === report.reportNumber || item?.id === report.id) return false;
      if (report.status !== 'draft' && item?.status !== 'draft') {
        const itemDate = item?.evaluationDate || item?.date || '';
        const itemDeptKey = normalizeDeptDedupeKey(
          item?.departmentName || item?.department,
          item?.departmentId
        );
        if (itemDate === report.evaluationDate && itemDeptKey === targetDeptKey) {
          return false;
        }
      }
      return true;
    });
    filtered.unshift(report);
    localStorage.setItem(LOCAL_CLOUD_REPORTS_KEY, JSON.stringify(filtered));
  } catch {
    // ignore localStorage errors
  }
}

export const EvaluateDepartmentView: React.FC<EvaluateDepartmentViewProps> = ({
  user,
  initialDepartmentId,
  departments: propDepartments,
  onSaved,
  onReportSubmitted,
  onDoneEditing,
  onCancel,
}) => {
  const [catalogDepartments, setCatalogDepartments] = useState<Department[]>(
    propDepartments && propDepartments.length > 0 ? propDepartments : FALLBACK_DEPARTMENTS
  );

  useEffect(() => {
    if (propDepartments && propDepartments.length > 0) {
      setCatalogDepartments(propDepartments);
      return;
    }
    apiRequest<{ departments?: Department[] }>('/api/departments')
      .then((res) => {
        if (Array.isArray(res?.departments) && res.departments.length > 0) {
          setCatalogDepartments(res.departments);
        }
      })
      .catch(() => {});
  }, [propDepartments]);

  const allowedDepartments = useMemo(() => {
    const filtered = catalogDepartments.filter((d) =>
      isDepartmentAllowed(user, d.name, d.id)
    );
    return filtered.length > 0 || user.role === 'admin' ? filtered : [];
  }, [catalogDepartments, user]);

  const [selectedDeptId, setSelectedDeptId] = useState<number>(() => {
    if (
      initialDepartmentId &&
      allowedDepartments.some((d) => d.id === initialDepartmentId)
    ) {
      return initialDepartmentId;
    }
    return allowedDepartments[0]?.id ?? 0;
  });

  useEffect(() => {
    if (allowedDepartments.length === 0) {
      setSelectedDeptId(0);
      return;
    }
    if (
      initialDepartmentId &&
      allowedDepartments.some((d) => d.id === initialDepartmentId)
    ) {
      setSelectedDeptId(initialDepartmentId);
      return;
    }
    if (!allowedDepartments.some((d) => d.id === selectedDeptId)) {
      setSelectedDeptId(allowedDepartments[0].id);
    }
  }, [allowedDepartments, initialDepartmentId, selectedDeptId]);

  const selectedDepartment = useMemo(
    () => allowedDepartments.find((d) => d.id === selectedDeptId) || null,
    [allowedDepartments, selectedDeptId]
  );

  const initialTime = useMemo(() => getCurrentTimeStr(), []);
  const [evaluationDate, setEvaluationDate] = useState<string>(() => toLocalDateStr(new Date()));
  const [evaluationTime, setEvaluationTime] = useState<string>(initialTime);
  const shift: ShiftType = useMemo(() => getDefaultShift(), []);
  const [supervisorName, setSupervisorName] = useState<string>(
    user?.fullName || user?.username || 'مشرف الإنتاج'
  );
  const [criteria, setCriteria] = useState<CriterionItem[]>(DEFAULT_CRITERIA);
  const [notes, setNotes] = useState<string>('');
  const [improvementSuggestions, setImprovementSuggestions] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [hasServerDuplicate, setHasServerDuplicate] = useState<boolean>(false);
  const [duplicateInfo, setDuplicateInfo] = useState<DuplicateReportInfo | null>(null);

  const localDuplicateInfo = useMemo(() => {
    if (!selectedDepartment || !evaluationDate) return null;
    return findLocalDuplicateReport(
      selectedDepartment.name,
      selectedDepartment.id,
      evaluationDate
    );
  }, [selectedDepartment, evaluationDate, successMsg]);

  const activeDuplicateInfo = duplicateInfo || localDuplicateInfo;
  const isDuplicateBlocked = Boolean(hasServerDuplicate || activeDuplicateInfo);

  const totalWeight = useMemo(
    () => criteria.reduce((acc, c) => acc + (Number(c.weight) || 0), 0),
    [criteria]
  );

  const overallScore = useMemo(() => {
    if (criteria.length === 0) return 0;
    if (totalWeight > 0) {
      const weightedSum = criteria.reduce(
        (acc, c) => acc + (Number(c.score) || 0) * (Number(c.weight) || 0),
        0
      );
      return Number((weightedSum / totalWeight).toFixed(2));
    }
    const sum = criteria.reduce((acc, c) => acc + (Number(c.score) || 0), 0);
    return Number((sum / criteria.length).toFixed(2));
  }, [criteria, totalWeight]);

  const overallPercentage = useMemo(
    () => Number((overallScore * 10).toFixed(1)),
    [overallScore]
  );

  const ratingMeta = useMemo(() => getRatingMeta(overallScore), [overallScore]);

  const handleScoreChange = (id: string, nextScore: number) => {
    const clamped = Math.max(0, Math.min(10, Number(nextScore) || 0));
    setCriteria((prev) =>
      prev.map((item) => (item.id === id ? { ...item, score: clamped } : item))
    );
  };

  const handleSubmit = async (targetStatus: ReportStatus) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!selectedDepartment) {
      setErrorMsg('يرجى اختيار قسم متاح ضمن صلاحيتك قبل حفظ التقييم.');
      return;
    }

    if (!supervisorName.trim()) {
      setErrorMsg('يرجى إدخال اسم المشرف المسؤول.');
      return;
    }

    const effectiveDate = evaluationDate || toLocalDateStr(new Date());
    if (
      targetStatus !== 'draft' &&
      (hasServerDuplicate ||
        findLocalDuplicateReport(selectedDepartment.name, selectedDepartment.id, effectiveDate))
    ) {
      setErrorMsg(
        `لقد تم تقييم قسم ${selectedDepartment.name} مسبقاً بتاريخ ${effectiveDate}. لا يمكن إرسال أكثر من تقييم واحد للقسم في نفس اليوم.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const nowMs = Date.now();
      const dateCompact = (evaluationDate || toLocalDateStr(new Date())).replace(/-/g, '');
      const reportNumber = `CLD-${dateCompact}-${String(nowMs).slice(-4)}`;
      const numericId = Number(String(nowMs).slice(-7));

      const actorId = typeof user?.id === 'number' ? user.id : 0;
      const actorName = user?.fullName || user?.username || supervisorName.trim();
      const nowIso = new Date(nowMs).toISOString();

      const builtReport: EvaluationReport = {
        id: numericId,
        reportNumber,
        departmentId: selectedDepartment.id,
        departmentName: selectedDepartment.name,
        supervisorId: actorId,
        supervisorName: supervisorName.trim(),
        createdByUserId: actorId,
        createdByName: actorName,
        updatedByUserId: actorId,
        updatedByName: actorName,
        evaluationDate: evaluationDate || toLocalDateStr(new Date()),
        evaluationTime: evaluationTime || getCurrentTimeStr(),
        shift,
        status: targetStatus,
        criteriaAverage: overallScore,
        disciplineScore:
          criteria.find((c) => c.id === 'discipline')?.score ?? overallScore,
        overallScore,
        overallPercentage,
        ratingLabel: ratingMeta.label,
        ratingColor: ratingMeta.color,
        notes: notes.trim(),
        improvementSuggestions: improvementSuggestions.trim(),
        createdAt: nowIso,
        updatedAt: nowIso,
        attachments: [],
        scores: criteria.map((c, idx) => ({
          snapshotCriterionId: idx + 1,
          originalCriterionId: idx + 1,
          title: c.label,
          description: '',
          sortOrder: idx + 1,
          isRequired: true,
          score: c.score,
        })),
      };

      let finalReport = builtReport;
      let duplicateBlockedByServer = false;

      try {
        const apiRes = await apiRequest<{ report?: EvaluationReport }>('/api/reports', {
          method: 'POST',
          body: JSON.stringify({
            ...builtReport,
            action: targetStatus === 'draft' ? 'draft' : 'submit',
          }),
        });
        if (apiRes?.report) {
          finalReport = { ...builtReport, ...apiRes.report };
        }
      } catch (apiErr: any) {
        if (apiErr?.status === 409) {
          duplicateBlockedByServer = true;
          setErrorMsg(
            apiErr?.message ||
              `لقد تم تقييم قسم ${selectedDepartment.name} مسبقاً في هذا اليوم.`
          );
        }
      }

      if (duplicateBlockedByServer) {
        setSubmitting(false);
        return;
      }

      if (targetStatus !== 'draft') {
        try {
          await publishEvaluationToCloud({
            reportNumber: finalReport.reportNumber,
            departmentId: selectedDepartment.id,
            department: selectedDepartment.name,
            supervisorName: supervisorName.trim(),
            evaluationDate: finalReport.evaluationDate,
            evaluationTime: finalReport.evaluationTime,
            score: `${overallScore.toFixed(2)} / 10 (${overallPercentage.toFixed(0)}%)`,
            notes: notes.trim(),
            status: targetStatus,
          });
        } catch {
          // عدم إيقاف الحفظ المحلي في حال تعذر الاتصال بالشبكة
        }
      }

      saveReportToLocalStorage({
        ...finalReport,
        createdAtMs: nowMs,
      } as any);

      setSuccessMsg(
        targetStatus === 'draft'
          ? `تم حفظ المسودة (${finalReport.reportNumber}) بنجاح.`
          : `تم إرسال التقييم (${finalReport.reportNumber}) لقسم ${selectedDepartment.name} بنجاح.`
      );

      if (onSaved) {
        onSaved(finalReport);
      }
      if (onReportSubmitted) {
        onReportSubmitted();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'حدث خطأ أثناء حفظ التقييم، يرجى المحاولة مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#FDF6E7] border border-[#C88A1E]/40 flex items-center justify-center shrink-0">
            <ClipboardCheck className="w-5 h-5 text-[#9E1B2B]" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold font-display text-[#3B1E10]">
              تقييم أداء قسم · إنتاج المذاق
            </h1>
            <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
              إدخال تقييم تشغيلي وميداني للقسم المحدد وحساب المؤشر العام من 10 بدقة
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] px-3.5 py-2 text-center">
            <div className="text-[10px] text-[#6B4B3A]">النتيجة التقديرية</div>
            <div
              dir="ltr"
              className="font-mono-num text-base font-bold text-[#9E1B2B]"
            >
              {overallScore.toFixed(2)} / 10 ({overallPercentage.toFixed(0)}%)
            </div>
          </div>
          {(onCancel || onDoneEditing) && (
            <button
              type="button"
              onClick={() => {
                onCancel?.();
                onDoneEditing?.();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
            >
              <X className="w-4 h-4" />
              <span>إلغاء</span>
            </button>
          )}
        </div>
      </div>

      {/* Alerts */}
      <DuplicateEvaluationGuardBanner
        departmentId={selectedDepartment?.id}
        evaluationDate={evaluationDate}
        shift={shift}
        submittedDuplicateInfo={localDuplicateInfo}
        onDuplicateStatusChange={(isDup, existing) => {
          setHasServerDuplicate(isDup);
          setDuplicateInfo(existing);
        }}
      />

      {errorMsg && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-4 flex items-center gap-2.5 text-xs font-semibold text-[#9E1B2B]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-600/30 bg-emerald-50 p-4 flex items-center gap-2.5 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Basic Evaluation Metadata */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-bold text-[#3B1E10]">بيانات التقييم الأساسية</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-[#4A200D] mb-1.5">القسم</label>
            <select
              value={selectedDeptId}
              onChange={(e) => setSelectedDeptId(Number(e.target.value))}
              className="w-full rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-3 py-2.5 text-xs font-semibold text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
            >
              {allowedDepartments.length === 0 ? (
                <option value={0}>لا توجد أقسام متاحة لصلاحيتك</option>
              ) : (
                allowedDepartments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-[#4A200D] mb-1.5">المشرف المقيّم</label>
            <input
              type="text"
              value={supervisorName}
              onChange={(e) => setSupervisorName(e.target.value)}
              placeholder="اسم المشرف"
              className="w-full rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-3 py-2 text-xs text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-[#4A200D] mb-1.5">تاريخ التقييم</label>
            <input
              type="date"
              value={evaluationDate}
              onChange={(e) => setEvaluationDate(e.target.value)}
              className="w-full rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-3 py-2 font-mono-num text-xs text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-[#4A200D] mb-1.5">الوردية والوقت</label>
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-2.5 py-2 text-xs font-semibold text-[#4A200D] whitespace-nowrap">
                وردية واحدة
              </div>
              <input
                type="time"
                value={evaluationTime}
                onChange={(e) => setEvaluationTime(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-2 py-2 font-mono-num text-xs text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Criteria Scores */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#3B1E10]">معايير التقييم (من 0 إلى 10)</h2>
          <span className="text-xs font-semibold text-[#6B4B3A]">
            التقدير: <span className="text-[#3B1E10]">{ratingMeta.label}</span>
          </span>
        </div>

        <div className="divide-y divide-[#F2ECE0]">
          {criteria.map((item) => (
            <div
              key={item.id}
              className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#2A150B]">{item.label}</div>
                <div className="text-[11px] text-[#8E6A52]">الوزن النسبي: {item.weight}%</div>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={item.score}
                  onChange={(e) => handleScoreChange(item.id, Number(e.target.value))}
                  className="w-32 sm:w-40 accent-[#9E1B2B]"
                />
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={item.score}
                  onChange={(e) => handleScoreChange(item.id, Number(e.target.value))}
                  className="w-16 rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-2 py-1.5 text-center font-mono-num text-xs font-bold text-[#3B1E10] focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Notes & Recommendations */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div>
          <label className="block font-bold text-[#3B1E10] mb-1.5">أبرز الملاحظات الميدانية</label>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="اكتب أهم الملاحظات حول النظافة، التجهيز، أو الانضباط..."
            className="w-full rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] p-3 text-xs text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
          />
        </div>

        <div>
          <label className="block font-bold text-[#3B1E10] mb-1.5">
            مقترحات التحسين / الإجراءات المطلوبة
          </label>
          <textarea
            rows={3}
            value={improvementSuggestions}
            onChange={(e) => setImprovementSuggestions(e.target.value)}
            placeholder="اكتب الإجراء التصحيحي أو التوصية المطلوبة للمتابعة..."
            className="w-full rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] p-3 text-xs text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
          />
        </div>
      </div>

      {/* Actions Footer */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          disabled={submitting || allowedDepartments.length === 0}
          onClick={() => handleSubmit('draft')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-4 py-2.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] disabled:opacity-50"
        >
          <Save className="w-4 h-4 text-[#6B4B3A]" />
          <span>حفظ كمسودة</span>
        </button>

        <button
          type="button"
          disabled={submitting || allowedDepartments.length === 0 || isDuplicateBlocked}
          onClick={() => handleSubmit('submitted')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1422] shadow-sm disabled:opacity-50"
        >
          <Send className="w-4 h-4 text-[#E5A93B]" />
          <span>
            {submitting
              ? 'جاري الإرسال...'
              : isDuplicateBlocked
                ? 'تم التقييم مسبقاً اليوم'
                : 'إرسال التقييم'}
          </span>
        </button>
      </div>
    </div>
  );
};
