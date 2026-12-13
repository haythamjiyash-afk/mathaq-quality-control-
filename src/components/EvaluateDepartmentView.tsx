import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { calculateEvaluationMetrics } from '../../shared/calculations';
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
  { id: 'c1', label: 'النظافة العامة والتعقيم', weight: 11.1, score: 8 },
  { id: 'c2', label: 'الالتزام بمعايير سلامة الغذاء', weight: 11.1, score: 8 },
  { id: 'c3', label: 'جودة التحضير والمذاق والالتزام بالوصفة', weight: 11.1, score: 8 },
  { id: 'c4', label: 'الالتزام بدرجات الحرارة القياسية', weight: 11.1, score: 8 },
  { id: 'c5', label: 'سرعة الإنجاز وانسيابية التشغيل', weight: 11.1, score: 8 },
  { id: 'c6', label: 'التغليف والوزن والتقديم المطابق للمعايير', weight: 11.1, score: 8 },
  { id: 'c7', label: 'ترتيب موقع العمل وتنظيم المخزون', weight: 11.1, score: 8 },
  { id: 'c8', label: 'كفاءة استخدام المعدات والخامات', weight: 11.1, score: 8 },
  { id: 'c9', label: 'انضباط الطاقم والزي والمعدات', weight: 11.2, score: 8 },
];

const FALLBACK_DEPARTMENTS: Department[] = [
  { id: 1, name: 'المضغوط والشواية', code: 'DEPT-01', isActive: true, supervisorId: 101, supervisorName: 'هيثم جياش', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 2, name: 'الفحم والمضبي', code: 'DEPT-02', isActive: true, supervisorId: 101, supervisorName: 'هيثم جياش', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 3, name: 'البروست والبيتزا', code: 'DEPT-03', isActive: true, supervisorId: 101, supervisorName: 'هيثم جياش', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 4, name: 'تجميع الأرز', code: 'DEPT-04', isActive: true, supervisorId: 101, supervisorName: 'هيثم جياش', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 5, name: 'السفري', code: 'DEPT-05', isActive: true, supervisorId: 102, supervisorName: 'أكرم الجرادي', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 6, name: 'المحروقات', code: 'DEPT-06', isActive: true, supervisorId: 102, supervisorName: 'أكرم الجرادي', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 7, name: 'العصائر', code: 'DEPT-07', isActive: true, supervisorId: 102, supervisorName: 'أكرم الجرادي', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 8, name: 'التجميع الحار المحلي', code: 'DEPT-08', isActive: true, supervisorId: 103, supervisorName: 'حسام المحيا', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 9, name: 'التجميع البارد المحلي', code: 'DEPT-09', isActive: true, supervisorId: 103, supervisorName: 'حسام المحيا', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 10, name: 'تجميع العوائل', code: 'DEPT-10', isActive: true, supervisorId: 103, supervisorName: 'حسام المحيا', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 11, name: 'الحلويات', code: 'DEPT-11', isActive: true, supervisorId: 103, supervisorName: 'حسام المحيا', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 12, name: 'الأرز والدجاج والسخان', code: 'DEPT-12', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 13, name: 'اللحوم', code: 'DEPT-13', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 14, name: 'فرن الخبز', code: 'DEPT-14', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 15, name: 'تقطيع الدجاج', code: 'DEPT-15', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 16, name: 'تقطيع الخضار', code: 'DEPT-16', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 17, name: 'الإدامات', code: 'DEPT-17', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 18, name: 'تغذية الموظفين', code: 'DEPT-18', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 19, name: 'المطبخ المركزي', code: 'DEPT-19', isActive: true, supervisorId: 104, supervisorName: 'هيثم عيسى', criteriaCount: 5, targetCriteriaCount: 9 },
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
  evalDate: string,
  excludeReportId?: number | null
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
      if (excludeReportId && Number(item.id) === Number(excludeReportId)) return false;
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
  editingReportId,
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
    return filtered.length > 0 || user.role === 'admin' || user.role === 'production_manager'
      ? filtered
      : [];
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

  const appliedInitialDeptRef = React.useRef<number | undefined>(undefined);

  useEffect(() => {
    if (allowedDepartments.length === 0) {
      setSelectedDeptId(0);
      return;
    }
    if (
      initialDepartmentId &&
      initialDepartmentId !== appliedInitialDeptRef.current &&
      allowedDepartments.some((d) => d.id === initialDepartmentId)
    ) {
      appliedInitialDeptRef.current = initialDepartmentId;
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
  const [disciplineScore, setDisciplineScore] = useState<number>(8);
  const [hasCriticalFoodSafetyViolation, setHasCriticalFoodSafetyViolation] = useState<boolean>(false);
  const [requiresManagerReview, setRequiresManagerReview] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');
  const [improvementSuggestions, setImprovementSuggestions] = useState<string>('');
  const [editingReport, setEditingReport] = useState<EvaluationReport | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [hasServerDuplicate, setHasServerDuplicate] = useState<boolean>(false);
  const [duplicateInfo, setDuplicateInfo] = useState<DuplicateReportInfo | null>(null);
  const [justSubmittedKey, setJustSubmittedKey] = useState<string | null>(null);

  const handleDuplicateStatusChange = useCallback(
    (isDup: boolean, existing: DuplicateReportInfo | null) => {
      setHasServerDuplicate(isDup);
      setDuplicateInfo(existing);
    },
    []
  );

  const currentSelectionKey = selectedDepartment
    ? `${selectedDepartment.id}|${evaluationDate}`
    : null;
  const isJustSubmittedCurrent = Boolean(
    currentSelectionKey && justSubmittedKey === currentSelectionKey
  );

  useEffect(() => {
    if (!editingReportId) {
      setEditingReport(null);
      return;
    }

    let cancelled = false;
    const applyReportForEdit = (report: EvaluationReport | null) => {
      if (!report || cancelled) return;
      setEditingReport(report);
      if (report.departmentId) {
        setSelectedDeptId(report.departmentId);
      } else if (report.departmentName) {
        const matchedDept = catalogDepartments.find(
          (d) => normalizeArabicToken(d.name) === normalizeArabicToken(report.departmentName)
        );
        if (matchedDept) setSelectedDeptId(matchedDept.id);
      }
      if (report.evaluationDate) setEvaluationDate(report.evaluationDate);
      if (report.evaluationTime) setEvaluationTime(report.evaluationTime);
      if (report.supervisorName) setSupervisorName(report.supervisorName);
      setNotes(report.notes || '');
      setImprovementSuggestions(report.improvementSuggestions || '');
      setDisciplineScore(
        typeof report.disciplineScore === 'number' && Number.isFinite(report.disciplineScore)
          ? report.disciplineScore
          : 8
      );
      setHasCriticalFoodSafetyViolation(Boolean(report.hasCriticalFoodSafetyViolation));
      setRequiresManagerReview(Boolean(report.requiresManagerReview));
      if (Array.isArray(report.scores) && report.scores.length > 0) {
        const weightPerItem = Number((100 / report.scores.length).toFixed(1));
        setCriteria(
          report.scores.map((s, idx) => ({
            id: String(s.originalCriterionId || s.snapshotCriterionId || idx + 1),
            label: s.title,
            weight: weightPerItem,
            score: typeof s.score === 'number' ? s.score : 8,
          }))
        );
      }
    };

    try {
      const pending = (window as any).__PENDING_EDIT_REPORT__ as EvaluationReport | undefined;
      if (pending && Number(pending.id) === Number(editingReportId)) {
        delete (window as any).__PENDING_EDIT_REPORT__;
        applyReportForEdit(pending);
        return;
      }
    } catch {
      // ignore
    }

    apiRequest<{ report?: EvaluationReport }>(`/api/reports/${editingReportId}`)
      .then((res) => {
        if (res?.report) {
          applyReportForEdit(res.report);
          return;
        }
        try {
          const raw = localStorage.getItem(LOCAL_CLOUD_REPORTS_KEY);
          const arr = raw ? JSON.parse(raw) : [];
          const found = Array.isArray(arr)
            ? arr.find((r: any) => Number(r?.id) === Number(editingReportId))
            : null;
          if (found) applyReportForEdit(found);
        } catch {
          // ignore
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [editingReportId, catalogDepartments]);

  useEffect(() => {
    if (editingReportId || !selectedDepartment?.id) return;
    let cancelled = false;
    apiRequest<{ criteria?: Array<{ id: number; title: string }>; isCustomized?: boolean }>(
      `/api/departments/${selectedDepartment.id}/criteria`
    )
      .then((res) => {
        if (cancelled) return;
        if (Array.isArray(res?.criteria) && res.criteria.length > 0) {
          const weightPerItem = Number((100 / res.criteria.length).toFixed(1));
          setCriteria(
            res.criteria.map((c) => ({
              id: String(c.id),
              label: c.title,
              weight: weightPerItem,
              score: 8,
            }))
          );
        } else {
          setCriteria(DEFAULT_CRITERIA);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedDepartment?.id, editingReportId]);

  const localDuplicateInfo = useMemo(() => {
    if (!selectedDepartment || !evaluationDate) return null;
    return findLocalDuplicateReport(
      selectedDepartment.name,
      selectedDepartment.id,
      evaluationDate,
      editingReport?.id ?? editingReportId
    );
  }, [selectedDepartment, evaluationDate, successMsg, editingReport?.id, editingReportId]);

  const activeDuplicateInfo = duplicateInfo || localDuplicateInfo;
  const isDuplicateBlocked = Boolean(hasServerDuplicate || activeDuplicateInfo);

  const computedMetrics = useMemo(() => {
    if (criteria.length === 0) {
      return {
        criteriaAverage: 0,
        overallScore: 0,
        overallPercentage: 0,
        ratingLabel: 'يحتاج إلى تحسين',
        ratingColor: 'red' as const,
      };
    }
    try {
      return calculateEvaluationMetrics(
        criteria.map((c) => Math.max(0, Math.min(10, Number(c.score) || 0))),
        Math.max(0, Math.min(10, Number(disciplineScore) || 0))
      );
    } catch {
      return {
        criteriaAverage: 0,
        overallScore: 0,
        overallPercentage: 0,
        ratingLabel: 'يحتاج إلى تحسين',
        ratingColor: 'red' as const,
      };
    }
  }, [criteria, disciplineScore]);

  const criteriaAverage = computedMetrics.criteriaAverage;
  const overallScore = computedMetrics.overallScore;
  const overallPercentage = computedMetrics.overallPercentage;
  const ratingMeta = useMemo(
    () => ({ label: computedMetrics.ratingLabel, color: computedMetrics.ratingColor }),
    [computedMetrics]
  );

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
    const activeExcludeId = editingReport?.id ?? editingReportId;
    if (
      targetStatus !== 'draft' &&
      (hasServerDuplicate ||
        findLocalDuplicateReport(
          selectedDepartment.name,
          selectedDepartment.id,
          effectiveDate,
          activeExcludeId
        ))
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
      const reportNumber =
        editingReport?.reportNumber || `CLD-${dateCompact}-${String(nowMs).slice(-4)}`;
      const numericId = editingReport?.id || Number(String(nowMs).slice(-7));

      const actorId = typeof user?.id === 'number' ? user.id : 0;
      const actorName = user?.fullName || user?.username || supervisorName.trim();
      const nowIso = new Date(nowMs).toISOString();

      const mappedScores = criteria.map((c, idx) => {
        const numericCriterionId = Number(c.id);
        return {
          criterionId: Number.isFinite(numericCriterionId) && numericCriterionId > 0 ? numericCriterionId : idx + 1,
          snapshotCriterionId: idx + 1,
          originalCriterionId:
            Number.isFinite(numericCriterionId) && numericCriterionId > 0 ? numericCriterionId : idx + 1,
          title: c.label,
          description: '',
          sortOrder: idx + 1,
          isRequired: true,
          score: c.score,
        };
      });

      const builtReport: EvaluationReport = {
        id: numericId,
        reportNumber,
        departmentId: selectedDepartment.id,
        departmentName: selectedDepartment.name,
        supervisorId: actorId,
        supervisorName: supervisorName.trim(),
        createdByUserId: editingReport?.createdByUserId ?? actorId,
        createdByName: editingReport?.createdByName ?? actorName,
        updatedByUserId: actorId,
        updatedByName: actorName,
        evaluationDate: effectiveDate,
        evaluationTime: evaluationTime || getCurrentTimeStr(),
        shift,
        status: targetStatus,
        criteriaAverage,
        disciplineScore,
        overallScore,
        overallPercentage,
        ratingLabel: ratingMeta.label,
        ratingColor: ratingMeta.color,
        notes: notes.trim(),
        improvementSuggestions: improvementSuggestions.trim(),
        hasCriticalFoodSafetyViolation,
        requiresManagerReview,
        createdAt: editingReport?.createdAt || nowIso,
        updatedAt: nowIso,
        attachments: editingReport?.attachments || [],
        scores: mappedScores,
      };

      let finalReport = builtReport;

      try {
        const endpoint = editingReport ? `/api/reports/${editingReport.id}` : '/api/reports';
        const method = editingReport ? 'PUT' : 'POST';
        const apiRes = await apiRequest<{ report?: EvaluationReport }>(endpoint, {
          method,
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
          setErrorMsg(
            apiErr?.message ||
              `لقد تم تقييم قسم ${selectedDepartment.name} مسبقاً في هذا اليوم.`
          );
          return;
        }
        setErrorMsg(apiErr?.message || 'تعذر حفظ التقييم، يرجى التحقق من البيانات والمحاولة مجدداً.');
        return;
      }

      saveReportToLocalStorage({
        ...finalReport,
        createdAtMs: editingReport?.createdAt
          ? Date.parse(editingReport.createdAt) || nowMs
          : nowMs,
      } as any);

      let cloudNotice = '';
      if (targetStatus !== 'draft') {
        try {
          const cloudPublish = publishEvaluationToCloud({
            reportNumber: finalReport.reportNumber,
            departmentId: selectedDepartment.id,
            department: selectedDepartment.name,
            supervisorName: supervisorName.trim(),
            createdByUserId: finalReport.createdByUserId,
            createdByName: finalReport.createdByName || actorName,
            evaluationDate: finalReport.evaluationDate,
            evaluationTime: finalReport.evaluationTime,
            score: `${(finalReport.overallScore ?? overallScore).toFixed(2)} / 10 (${(finalReport.overallPercentage ?? overallPercentage).toFixed(0)}%)`,
            overallScore: finalReport.overallScore,
            overallPercentage: finalReport.overallPercentage,
            criteriaAverage: finalReport.criteriaAverage,
            disciplineScore: finalReport.disciplineScore,
            ratingLabel: finalReport.ratingLabel || ratingMeta.label,
            ratingColor: finalReport.ratingColor || ratingMeta.color,
            notes: notes.trim(),
            improvementSuggestions: improvementSuggestions.trim(),
            scores: mappedScores,
            status: finalReport.status,
            approvalMethod: finalReport.approvalMethod ?? null,
            approvedByName: finalReport.approvedByName ?? null,
            approvedAt: finalReport.approvedAt ?? null,
            reviewReason: finalReport.reviewReason ?? null,
          });
          const timeoutPromise = new Promise<'timeout'>((resolve) =>
            window.setTimeout(() => resolve('timeout'), 5000)
          );
          const result = await Promise.race([cloudPublish.then(() => 'synced' as const), timeoutPromise]);
          if (result === 'timeout') {
            cloudNotice = ' (تم الحفظ في قاعدة البيانات وجاري المزامنة السحابية في الخلفية)';
          }
        } catch {
          cloudNotice = ' (تم الحفظ في قاعدة البيانات بنجاح)';
        }
      }

      if (targetStatus !== 'draft') {
        setJustSubmittedKey(`${selectedDepartment.id}|${effectiveDate}`);
      }

      const approvalOutcomeMsg =
        targetStatus === 'draft'
          ? `تم حفظ المسودة (${finalReport.reportNumber}) بنجاح.`
          : finalReport.status === 'approved'
            ? `تم إرسال التقييم (${finalReport.reportNumber}) لقسم ${selectedDepartment.name} واعتماده تلقائياً (${finalReport.approvedByName || 'اعتماد تلقائي بواسطة النظام'}).`
            : finalReport.status === 'under_review'
              ? `تم إرسال التقييم (${finalReport.reportNumber}) لقسم ${selectedDepartment.name} وتحويله إلى «يحتاج إلى مراجعة». السبب: ${finalReport.reviewReason || 'يستلزم مراجعة الإدارة'}.`
              : `تم إرسال التقييم (${finalReport.reportNumber}) لقسم ${selectedDepartment.name} بنجاح.`;

      setSuccessMsg(approvalOutcomeMsg + cloudNotice);

      if (onSaved) {
        onSaved(finalReport);
      }
      if (onReportSubmitted) {
        onReportSubmitted();
      }
      if (editingReport && onDoneEditing) {
        setEditingReport(null);
        onDoneEditing();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'حدث خطأ أثناء حفظ التقييم، يرجى المحاولة مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const nextUnevaluatedDepartment = useMemo(() => {
    const effectiveDate = evaluationDate || toLocalDateStr(new Date());
    return allowedDepartments.find(
      (d) =>
        d.id !== selectedDepartment?.id &&
        !findLocalDuplicateReport(d.name, d.id, effectiveDate)
    );
  }, [allowedDepartments, selectedDepartment?.id, evaluationDate, successMsg]);

  const handleMoveToNextDepartment = () => {
    if (!nextUnevaluatedDepartment) return;
    setSelectedDeptId(nextUnevaluatedDepartment.id);
    setNotes('');
    setImprovementSuggestions('');
    setDisciplineScore(8);
    setHasCriticalFoodSafetyViolation(false);
    setRequiresManagerReview(false);
    setErrorMsg(null);
    setSuccessMsg(null);
    setJustSubmittedKey(null);
    setEvaluationTime(getCurrentTimeStr());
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
        editingReportId={editingReport?.id ?? editingReportId}
        submittedDuplicateInfo={localDuplicateInfo}
        suppressBanner={isJustSubmittedCurrent}
        onDuplicateStatusChange={handleDuplicateStatusChange}
      />

      {errorMsg && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-4 flex items-center gap-2.5 text-xs font-semibold text-[#9E1B2B]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-600/30 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-semibold text-emerald-800">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{successMsg}</span>
          </div>
          {nextUnevaluatedDepartment && (
            <button
              type="button"
              onClick={handleMoveToNextDepartment}
              className="self-start sm:self-auto shrink-0 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 transition"
            >
              تقييم القسم التالي ({nextUnevaluatedDepartment.name})
            </button>
          )}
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
              onChange={(e) => {
                setSelectedDeptId(Number(e.target.value));
                setJustSubmittedKey(null);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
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
              onChange={(e) => {
                setEvaluationDate(e.target.value);
                setJustSubmittedKey(null);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#3B1E10]">
              معايير التقييم ({criteria.length} معايير من 0 إلى 10)
            </h2>
            <p className="text-[11px] text-[#6B4B3A] mt-0.5">
              متوسط المعايير:{' '}
              <strong className="font-mono-num text-[#3B1E10]">{criteriaAverage.toFixed(2)}</strong>
              {' · '}
              الانضباط:{' '}
              <strong className="font-mono-num text-[#3B1E10]">{disciplineScore.toFixed(2)}</strong>
            </p>
          </div>
          <span className="text-xs font-semibold text-[#6B4B3A]">
            التقدير: <span className="text-[#3B1E10]">{ratingMeta.label}</span>
          </span>
        </div>

        <div className="divide-y divide-[#F2ECE0]">
          {criteria.map((item, idx) => (
            <div
              key={item.id}
              className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#2A150B]">
                  <span className="font-mono-num text-[#9E1B2B] ml-1.5">{idx + 1}.</span>
                  {item.label}
                </div>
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

          {/* Discipline & Responsibility Score */}
          <div className="pt-4 mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FDF6E7]/70 -mx-2 px-3 py-3 rounded-xl border border-[#C88A1E]/35">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-[#3B1E10]">
                درجة الانضباط وتحمل المسؤولية (تُحسب بنسبة 50% مع متوسط المعايير)
              </div>
              <div className="text-[11px] text-[#6B4B3A]">
                الأداء العام = (متوسط المعايير + درجة الانضباط) ÷ 2
              </div>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={10}
                step={0.5}
                value={disciplineScore}
                onChange={(e) =>
                  setDisciplineScore(Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                }
                className="w-32 sm:w-40 accent-[#9E1B2B]"
              />
              <input
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={disciplineScore}
                onChange={(e) =>
                  setDisciplineScore(Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                }
                className="w-16 rounded-lg border border-[#C88A1E]/60 bg-white px-2 py-1.5 text-center font-mono-num text-xs font-bold text-[#9E1B2B] focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Notes & Recommendations & Review Escalation Flags */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs space-y-4 text-xs">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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

        <div className="pt-3 border-t border-[#F2ECE0] grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-center gap-2 rounded-lg border border-[#E6DCC8] bg-[#FAF7F0] px-3 py-2.5 cursor-pointer text-[#3B1E10] font-semibold">
            <input
              type="checkbox"
              checked={hasCriticalFoodSafetyViolation}
              onChange={(e) => setHasCriticalFoodSafetyViolation(e.target.checked)}
              className="accent-[#9E1B2B]"
            />
            <span>وجود مخالفة حرجة تتعلق بسلامة الغذاء (يُحال للمراجعة)</span>
          </label>

          <label className="flex items-center gap-2 rounded-lg border border-[#E6DCC8] bg-[#FAF7F0] px-3 py-2.5 cursor-pointer text-[#3B1E10] font-semibold">
            <input
              type="checkbox"
              checked={requiresManagerReview}
              onChange={(e) => setRequiresManagerReview(e.target.checked)}
              className="accent-[#9E1B2B]"
            />
            <span>ملاحظة تستوجب تدخل مسؤول الإنتاج (يُحال للمراجعة)</span>
          </label>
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
              : isJustSubmittedCurrent
                ? 'تم إرسال التقييم'
                : isDuplicateBlocked
                  ? 'تم التقييم مسبقاً اليوم'
                  : 'إرسال التقييم'}
          </span>
        </button>
      </div>
    </div>
  );
};
