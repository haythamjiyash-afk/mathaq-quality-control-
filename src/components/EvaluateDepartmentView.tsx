import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CheckCircle2,
  FileCheck2,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import { calculateEvaluationMetrics } from '../../shared/calculations';
import type {
  AuthUser,
  Department,
  EvaluationCriterion,
  EvaluationReport,
  ReportAttachment,
  ShiftType,
  SystemSettings,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { publishEvaluationToCloud } from '../services/evaluationSync';
import {
  DuplicateEvaluationGuardBanner,
  type DuplicateReportInfo,
} from './DuplicateEvaluationGuardBanner';
import { RatingLabel } from './ScoreBadge';

interface ScopedEvalUser extends AuthUser {
  assignedSections?: string[];
}

interface EvaluateDepartmentViewProps {
  user: ScopedEvalUser;
  initialDepartmentId?: number;
  editingReportId?: number | null;
  onDoneEditing?: () => void;
  onReportSubmitted?: () => void;
}

const LOCAL_CLOUD_REPORTS_KEY = 'mathaq_cloud_evaluations_v1';

const FALLBACK_DEPARTMENTS: Department[] = [
  { id: 1, name: 'قسم المضغوط', supervisorName: 'أكرم الجرادي' },
  { id: 2, name: 'قسم الشواية', supervisorName: 'أكرم الجرادي' },
  { id: 3, name: 'قسم تجميع الأرز', supervisorName: 'أكرم الجرادي' },
  { id: 4, name: 'السفري', supervisorName: 'أكرم الجرادي' },
  { id: 5, name: 'المطبخ المركزي', supervisorName: 'أكرم الجرادي' },
  { id: 6, name: 'الفحم والمضبي', supervisorName: 'أكرم الجرادي' },
] as Department[];

function buildFallbackCriteria(deptId: number): EvaluationCriterion[] {
  const safeDeptId = Number.isFinite(Number(deptId)) && Number(deptId) > 0 ? Number(deptId) : 1;
  const titles = [
    'جودة المنتج النهائي والمذاق',
    'الالتزام بالوصفات والمعايير القياسية',
    'النظافة العامة وسلامة الغذاء',
    'سرعة التحضير والجاهزية للذروة',
    'كفاءة استخدام المواد الخام وتقليل الهدر',
    'سلامة وصيانة المعدات والأدوات',
    'تنظيم منطقة العمل والتخزين',
    'التنسيق والتواصل بين أفراد الطاقم',
    'الالتزام بمعايير التغليف والتسليم',
  ];
  return titles.map((title, index) => ({
    id: safeDeptId * 100 + index + 1,
    departmentId: safeDeptId,
    title,
    description: `تقييم معيار (${title}) أثناء الوردية التشغيلية`,
    sortOrder: index + 1,
    isRequired: true,
    isActive: true,
  }));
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
  if (!user) return false;
  if (user.role === 'admin') return true;
  const assigned = Array.isArray(user.assignedSections) ? user.assignedSections : [];
  if (assigned.length === 0) return true;

  const cleanName = normalizeArabicToken(deptName || '');
  const cleanId = deptId !== undefined && deptId !== null ? String(deptId).trim() : '';

  return assigned.some((item) => {
    const rawToken = String(item || '').trim();
    const token = normalizeArabicToken(rawToken);
    if (!token) return false;
    return (
      (cleanName &&
        (cleanName === token || cleanName.includes(token) || token.includes(cleanName))) ||
      (cleanId && cleanId === rawToken)
    );
  });
}

function isNetworkOnlyError(err: any): boolean {
  if (!err) return false;
  if (typeof err.status === 'number' && err.status > 0) return false;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed')
  );
}

function findLocalReportById(
  reportId: number,
  departmentsList: Department[]
): EvaluationReport | null {
  try {
    const raw = localStorage.getItem(LOCAL_CLOUD_REPORTS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;

    const match = parsed.find((item: any, idx: number) => {
      if (!item || typeof item !== 'object') return false;
      const numericId =
        typeof item.id === 'number'
          ? item.id
          : Number(String(item.id || '').replace(/\D/g, '')) || 900000 + idx + 1;
      return numericId === reportId || Number(item.id) === reportId;
    });

    if (!match) return null;

    const deptName = match.departmentName || match.department || '';
    const matchedDept = departmentsList.find(
      (d) =>
        d &&
        (d.id === match.departmentId ||
          (deptName &&
            normalizeArabicToken(d.name) === normalizeArabicToken(deptName)))
    );

    const deptId =
      typeof match.departmentId === 'number' && match.departmentId > 0
        ? match.departmentId
        : matchedDept?.id || 1;

    const fallbackCrits = buildFallbackCriteria(deptId);
    const rawScores = Array.isArray(match.scores) ? match.scores.filter(Boolean) : [];
    const scores =
      rawScores.length > 0
        ? rawScores.map((s: any, i: number) => ({
            snapshotCriterionId:
              typeof s.snapshotCriterionId === 'number' && s.snapshotCriterionId > 0
                ? s.snapshotCriterionId
                : typeof s.criterionId === 'number' && s.criterionId > 0
                  ? s.criterionId
                  : fallbackCrits[i]?.id || deptId * 100 + i + 1,
            title: s.title || fallbackCrits[i]?.title || `معيار ${i + 1}`,
            description: s.description || fallbackCrits[i]?.description || '',
            sortOrder: typeof s.sortOrder === 'number' ? s.sortOrder : i + 1,
            isRequired: s.isRequired !== false,
            score:
              s.score !== null && s.score !== undefined && s.score !== '' ? Number(s.score) : null,
            criterionNote: s.criterionNote || '',
          }))
        : fallbackCrits.map((c) => ({
            snapshotCriterionId: c.id,
            title: c.title,
            description: c.description,
            sortOrder: c.sortOrder,
            isRequired: c.isRequired,
            score:
              typeof match.overallScore === 'number' && Number.isFinite(match.overallScore)
                ? Number(match.overallScore)
                : null,
            criterionNote: '',
          }));

    return {
      id: reportId,
      reportNumber: match.reportNumber || `RPT-${reportId}`,
      departmentId: deptId,
      departmentName: deptName || matchedDept?.name || 'قسم غير محدد',
      supervisorId: typeof match.supervisorId === 'number' ? match.supervisorId : 0,
      supervisorName: match.supervisorName || match.supervisor || 'مشرف',
      evaluationDate: match.evaluationDate || new Date().toISOString().slice(0, 10),
      evaluationTime: match.evaluationTime || '00:00',
      shift: match.shift === 'evening' ? 'evening' : 'morning',
      status: match.status || 'submitted',
      criteriaAverage:
        typeof match.criteriaAverage === 'number' ? match.criteriaAverage : null,
      disciplineScore:
        typeof match.disciplineScore === 'number' ? match.disciplineScore : null,
      overallScore: typeof match.overallScore === 'number' ? match.overallScore : null,
      overallPercentage:
        typeof match.overallPercentage === 'number' ? match.overallPercentage : null,
      ratingLabel: match.ratingLabel || '',
      ratingColor: match.ratingColor || '',
      notes: match.notes || '',
      improvementSuggestions: match.improvementSuggestions || '',
      attachments: Array.isArray(match.attachments) ? match.attachments.filter(Boolean) : [],
      scores,
    } as EvaluationReport;
  } catch {
    return null;
  }
}

export const EvaluateDepartmentView: React.FC<EvaluateDepartmentViewProps> = ({
  user,
  initialDepartmentId,
  editingReportId,
  onDoneEditing,
  onReportSubmitted,
}) => {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<number | null>(initialDepartmentId || null);
  const [criteria, setCriteria] = useState<EvaluationCriterion[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [drafts, setDrafts] = useState<EvaluationReport[]>([]);

  // Form State
  const [activeReportId, setActiveReportId] = useState<number | null>(editingReportId || null);
  const [snapshotMap, setSnapshotMap] = useState<Record<number, number>>({});
  const [evaluationDate, setEvaluationDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evaluationTime, setEvaluationTime] = useState(() => new Date().toTimeString().slice(0, 5));
  const [shift, setShift] = useState<ShiftType>('morning');
  const [scores, setScores] = useState<Record<number, string>>({});
  const [criterionNotes, setCriterionNotes] = useState<Record<number, string>>({});
  const [disciplineScore, setDisciplineScore] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [improvementSuggestions, setImprovementSuggestions] = useState('');
  const [attachments, setAttachments] = useState<ReportAttachment[]>([]);
  const [submissionToken, setSubmissionToken] = useState<string>(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `sub-${Date.now()}-${Math.random()}`
  );

  // Duplicate Guard State
  const [isDuplicateLocked, setIsDuplicateLocked] = useState(false);
  const [submittedDuplicateInfo, setSubmittedDuplicateInfo] = useState<DuplicateReportInfo | null>(
    null
  );

  // UI Flow State
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewMode, setReviewMode] = useState(false);
  const [confirmedReport, setConfirmedReport] = useState<EvaluationReport | null>(null);

  const departmentsRef = useRef<Department[]>([]);
  const isEditingMountRef = useRef(false);

  const allowedDepartments = useMemo(() => {
    const cleanDepts = (Array.isArray(departments) ? departments : []).filter(Boolean);
    if (user?.role === 'admin') return cleanDepts;
    const filtered = cleanDepts.filter((d) => isDepartmentAllowed(user, d?.name, d?.id));
    return filtered.length > 0 ? filtered : cleanDepts;
  }, [departments, user]);

  const allowedDrafts = useMemo(() => {
    const cleanDrafts = (Array.isArray(drafts) ? drafts : []).filter(Boolean);
    if (user?.role === 'admin') return cleanDrafts;
    return cleanDrafts.filter((d) => isDepartmentAllowed(user, d?.departmentName, d?.departmentId));
  }, [drafts, user]);

  const handleDuplicateStatusChange = useCallback((found: boolean) => {
    setIsDuplicateLocked(Boolean(found));
  }, []);

  useEffect(() => {
    setSubmittedDuplicateInfo(null);
    setError((prev) => (prev === 'لقد تم التقييم سابقاً' ? null : prev));
  }, [selectedDeptId, evaluationDate, shift]);

  const applyReportToForm = useCallback(
    async (r: EvaluationReport, scopedDepts?: Department[]) => {
      if (!r || typeof r !== 'object') {
        setError('تعذر قراءة بيانات التقرير المطلوب تعديله');
        return;
      }

      const listToCheck = (
        Array.isArray(scopedDepts) && scopedDepts.length > 0
          ? scopedDepts
          : departmentsRef.current.length > 0
            ? departmentsRef.current
            : FALLBACK_DEPARTMENTS
      ).filter(Boolean);

      let resolvedDeptId =
        typeof r.departmentId === 'number' && r.departmentId > 0 ? r.departmentId : null;

      if (!resolvedDeptId && r.departmentName) {
        const matched = listToCheck.find(
          (d) => normalizeArabicToken(d?.name || '') === normalizeArabicToken(r.departmentName)
        );
        if (matched?.id) resolvedDeptId = matched.id;
      }

      if (
        user?.role !== 'admin' &&
        resolvedDeptId &&
        listToCheck.length > 0 &&
        !listToCheck.some((d) => d?.id === resolvedDeptId)
      ) {
        setError('لا تملك صلاحية الوصول إلى تقرير هذا القسم.');
        return;
      }

      const targetDeptId = resolvedDeptId || listToCheck[0]?.id || 1;
      isEditingMountRef.current = true;
      setActiveReportId(r.id || editingReportId || null);
      setSelectedDeptId(targetDeptId);
      setEvaluationDate(r.evaluationDate || new Date().toISOString().slice(0, 10));
      setEvaluationTime(r.evaluationTime || '00:00');
      setShift(r.shift === 'evening' ? 'evening' : 'morning');
      setNotes(r.notes || '');
      setImprovementSuggestions(r.improvementSuggestions || '');
      setDisciplineScore(
        r.disciplineScore !== null && r.disciplineScore !== undefined
          ? String(r.disciplineScore)
          : r.overallScore !== null && r.overallScore !== undefined
            ? String(r.overallScore)
            : ''
      );
      setAttachments(Array.isArray(r.attachments) ? r.attachments.filter(Boolean) : []);

      let rawScores = Array.isArray(r.scores) ? r.scores.filter(Boolean) : [];
      if (rawScores.length === 0) {
        const fallbackCrits = buildFallbackCriteria(targetDeptId);
        rawScores = fallbackCrits.map((c, idx) => ({
          snapshotCriterionId: c.id || targetDeptId * 100 + idx + 1,
          title: c.title,
          description: c.description,
          sortOrder: c.sortOrder || idx + 1,
          isRequired: c.isRequired !== false,
          score:
            typeof r.overallScore === 'number' && Number.isFinite(r.overallScore)
              ? Number(r.overallScore)
              : null,
          criterionNote: '',
        }));
      }

      const mappedCriteria: EvaluationCriterion[] = rawScores.map((s: any, idx: number) => {
        const critId =
          typeof s?.snapshotCriterionId === 'number' && s.snapshotCriterionId > 0
            ? s.snapshotCriterionId
            : typeof s?.criterionId === 'number' && s.criterionId > 0
              ? s.criterionId
              : targetDeptId * 100 + idx + 1;
        return {
          id: critId,
          departmentId: targetDeptId,
          title: s?.title || `معيار ${idx + 1}`,
          description: s?.description || '',
          sortOrder: typeof s?.sortOrder === 'number' ? s.sortOrder : idx + 1,
          isRequired: s?.isRequired !== false,
          isActive: true,
        };
      });

      setCriteria(mappedCriteria);

      const nextScores: Record<number, string> = {};
      const nextNotes: Record<number, string> = {};
      const nextSnap: Record<number, number> = {};

      rawScores.forEach((s: any, idx: number) => {
        const critId = mappedCriteria[idx]?.id;
        if (!critId) return;
        nextScores[critId] =
          s?.score !== null && s?.score !== undefined && s?.score !== ''
            ? String(s.score)
            : '';
        nextNotes[critId] = s?.criterionNote || '';
        nextSnap[critId] =
          typeof s?.snapshotCriterionId === 'number' && s.snapshotCriterionId > 0
            ? s.snapshotCriterionId
            : critId;
      });

      setScores(nextScores);
      setCriterionNotes(nextNotes);
      setSnapshotMap(nextSnap);
      setReviewMode(false);
      setError(null);
    },
    [editingReportId, user?.role]
  );

  const loadExistingReport = useCallback(
    async (reportId: number, scopedDepts?: Department[], allDepts?: Department[]) => {
      if (!reportId) return;
      const deptPool =
        allDepts && allDepts.length > 0
          ? allDepts
          : departmentsRef.current.length > 0
            ? departmentsRef.current
            : FALLBACK_DEPARTMENTS;

      try {
        const pendingReport = (window as any)?.__PENDING_EDIT_REPORT__ as
          | EvaluationReport
          | undefined;
        if (
          pendingReport &&
          (pendingReport.id === reportId || Number(pendingReport.id) === reportId)
        ) {
          delete (window as any).__PENDING_EDIT_REPORT__;
          await applyReportToForm(pendingReport, scopedDepts);
          return;
        }
      } catch {
        // ignore
      }

      try {
        const res = await apiRequest<{ report: EvaluationReport }>(`/api/reports/${reportId}`);
        if (res?.report) {
          await applyReportToForm(res.report, scopedDepts);
          return;
        }
      } catch {
        // Fallback to local/cloud storage if API report lookup is unavailable
      }

      const localMatch = findLocalReportById(reportId, deptPool);
      if (localMatch) {
        await applyReportToForm(localMatch, scopedDepts);
      } else {
        setError('تعذر العثور على بيانات التقرير المطلوب تعديله');
      }
    },
    [applyReportToForm]
  );

  useEffect(() => {
    let cancelled = false;

    const loadBase = async () => {
      setLoading(true);
      setError(null);
      try {
        const [deptSettled, setSettled, draftSettled] = await Promise.allSettled([
          apiRequest<{ departments: Department[] }>('/api/departments'),
          apiRequest<{ settings: SystemSettings }>('/api/settings'),
          apiRequest<{ reports: EvaluationReport[] }>('/api/reports?status=draft'),
        ]);

        if (cancelled) return;

        const apiDepts =
          deptSettled.status === 'fulfilled' && Array.isArray(deptSettled.value?.departments)
            ? deptSettled.value.departments.filter(Boolean)
            : [];
        const allDepts = apiDepts.length > 0 ? apiDepts : FALLBACK_DEPARTMENTS;
        departmentsRef.current = allDepts;

        const scopedDepts =
          user?.role === 'admin'
            ? allDepts
            : allDepts.filter((d) => isDepartmentAllowed(user, d?.name, d?.id));
        const effectiveDepts = scopedDepts.length > 0 ? scopedDepts : allDepts;

        setDepartments(allDepts);
        if (setSettled.status === 'fulfilled' && setSettled.value?.settings) {
          setSettings(setSettled.value.settings);
        }
        if (draftSettled.status === 'fulfilled' && Array.isArray(draftSettled.value?.reports)) {
          setDrafts(draftSettled.value.reports.filter(Boolean));
        }

        if (editingReportId) {
          await loadExistingReport(editingReportId, effectiveDepts, allDepts);
        } else if (
          initialDepartmentId &&
          effectiveDepts.some((d) => d?.id === initialDepartmentId)
        ) {
          setSelectedDeptId(initialDepartmentId);
        } else if (effectiveDepts.length > 0) {
          setSelectedDeptId(effectiveDepts[0]?.id || null);
        } else {
          setSelectedDeptId(null);
        }
      } catch {
        if (cancelled) return;
        departmentsRef.current = FALLBACK_DEPARTMENTS;
        setDepartments(FALLBACK_DEPARTMENTS);
        setSelectedDeptId(initialDepartmentId || FALLBACK_DEPARTMENTS[0]?.id || null);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadBase();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDepartmentId, editingReportId, user?.role, user?.username]);

  useEffect(() => {
    if (!selectedDeptId || activeReportId || isEditingMountRef.current) {
      isEditingMountRef.current = false;
      return;
    }

    let cancelled = false;
    const loadCriteria = async () => {
      setError(null);
      try {
        const res = await apiRequest<{ criteria: EvaluationCriterion[] }>(
          `/api/departments/${selectedDeptId}/criteria`
        );
        if (cancelled) return;
        const list =
          Array.isArray(res?.criteria) && res.criteria.length > 0
            ? res.criteria.filter(Boolean)
            : buildFallbackCriteria(selectedDeptId);
        setCriteria(list);
      } catch {
        if (cancelled) return;
        setCriteria(buildFallbackCriteria(selectedDeptId));
      } finally {
        if (!cancelled) {
          setScores({});
          setCriterionNotes({});
          setDisciplineScore('');
          setNotes('');
          setImprovementSuggestions('');
          setAttachments([]);
          setReviewMode(false);
        }
      }
    };

    loadCriteria();
    return () => {
      cancelled = true;
    };
  }, [selectedDeptId, activeReportId]);

  const selectedDept = useMemo(
    () => allowedDepartments.find((d) => d?.id === selectedDeptId) || null,
    [allowedDepartments, selectedDeptId]
  );

  const liveCalculation = useMemo(() => {
    if (!Array.isArray(criteria) || criteria.length === 0) return null;
    const numericList: number[] = [];
    for (const c of criteria) {
      if (!c) continue;
      const raw = scores[c.id];
      if (raw === undefined || raw === '') return null;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0 || num > 10) return null;
      numericList.push(num);
    }
    const discNum = Number(disciplineScore);
    if (disciplineScore === '' || !Number.isFinite(discNum) || discNum < 0 || discNum > 10) {
      return null;
    }
    return calculateEvaluationMetrics(numericList, discNum, settings?.ratingThresholds);
  }, [criteria, scores, disciplineScore, settings]);

  const handleScoreChange = (criterionId: number, value: string) => {
    if (!criterionId) return;
    if (value === '') {
      setScores((prev) => ({ ...prev, [criterionId]: '' }));
      return;
    }
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 10) return;
    setScores((prev) => ({ ...prev, [criterionId]: value }));
  };

  const handleDisciplineChange = (value: string) => {
    if (value === '') {
      setDisciplineScore('');
      return;
    }
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 10) return;
    setDisciplineScore(value);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    Array.from(files)
      .slice(0, 5 - attachments.length)
      .forEach((file) => {
        if (!file.type.startsWith('image/')) return;
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setAttachments((prev) => [
              ...prev,
              {
                fileName: file.name,
                mimeType: file.type,
                fileDataUrl: reader.result as string,
              },
            ]);
          }
        };
        reader.readAsDataURL(file);
      });
    e.target.value = '';
  };

  const validateForSubmit = (): string | null => {
    if (!activeReportId && (isDuplicateLocked || submittedDuplicateInfo)) {
      return 'لقد تم التقييم سابقاً';
    }
    if (!selectedDeptId || !selectedDept) return 'يرجى اختيار قسم مسموح ضمن صلاحياتك أولاً';
    if (!Array.isArray(criteria) || criteria.length === 0) {
      return 'لا توجد معايير تقييم لهذا القسم';
    }
    for (const c of criteria) {
      if (!c) continue;
      const val = scores[c.id];
      if (c.isRequired && (val === undefined || val === '')) {
        return `يرجى إدخال درجة المعيار الإلزامي: ${c.title}`;
      }
      if (val !== undefined && val !== '') {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0 || n > 10) {
          return `الدرجة في المعيار (${c.title}) يجب أن تكون بين 0 و 10`;
        }
      }
    }
    if (disciplineScore === '') {
      return 'يرجى إدخال درجة الانضباط وتحمل المسؤولية من 0 إلى 10';
    }
    const dNum = Number(disciplineScore);
    if (!Number.isFinite(dNum) || dNum < 0 || dNum > 10) {
      return 'درجة الانضباط وتحمل المسؤولية يجب أن تكون بين 0 و 10';
    }
    return null;
  };

  const buildLocalReportFallback = (action: 'draft' | 'submit'): EvaluationReport => {
    const numericList = criteria.map((c) => {
      const raw = scores[c.id];
      return raw !== undefined && raw !== '' ? Number(raw) : 0;
    });
    const discNum = disciplineScore !== '' ? Number(disciplineScore) : 0;
    const calc = calculateEvaluationMetrics(numericList, discNum, settings?.ratingThresholds);
    const deptName = selectedDept?.name || 'السفري';
    const supName =
      user?.role === 'admin'
        ? selectedDept?.supervisorName || user?.fullName || user?.username || 'مشرف'
        : user?.fullName || user?.username || selectedDept?.supervisorName || 'مشرف';

    return {
      id: activeReportId || Date.now(),
      reportNumber: `RPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(
        Math.floor(100 + Math.random() * 900)
      )}`,
      departmentId: selectedDeptId || 0,
      departmentName: deptName,
      supervisorId: user?.id || 0,
      supervisorName: supName,
      evaluationDate,
      evaluationTime,
      shift,
      status: action === 'draft' ? 'draft' : 'submitted',
      criteriaAverage: calc.criteriaAverage,
      disciplineScore: discNum,
      overallScore: calc.overallScore,
      overallPercentage: calc.overallPercentage,
      ratingLabel: calc.ratingLabel,
      ratingColor: calc.ratingColor,
      notes,
      improvementSuggestions,
      attachments,
      scores: criteria.map((c, idx) => ({
        snapshotCriterionId: snapshotMap[c.id] || c.id || idx + 1,
        title: c.title,
        description: c.description,
        sortOrder: c.sortOrder || idx + 1,
        isRequired: c.isRequired !== false,
        score: scores[c.id] !== undefined && scores[c.id] !== '' ? Number(scores[c.id]) : null,
        criterionNote: criterionNotes[c.id] || '',
      })),
    } as EvaluationReport;
  };

  const handleSaveOrSubmit = async (action: 'draft' | 'submit') => {
    setError(null);
    setSubmittedDuplicateInfo(null);

    if (action === 'submit') {
      const validationError = validateForSubmit();
      if (validationError) {
        setError(validationError);
        return;
      }
    }

    setSubmitting(true);
    try {
      let saved: EvaluationReport = buildLocalReportFallback(action);
      let persistedViaApi = false;

      try {
        if (activeReportId) {
          const payload = {
            departmentId: selectedDeptId,
            evaluationDate,
            evaluationTime,
            shift,
            scores: criteria.map((c, idx) => ({
              snapshotCriterionId: snapshotMap[c.id] || c.id || idx + 1,
              score:
                scores[c.id] !== undefined && scores[c.id] !== '' ? Number(scores[c.id]) : null,
              criterionNote: criterionNotes[c.id] || '',
            })),
            disciplineScore: disciplineScore !== '' ? Number(disciplineScore) : null,
            notes,
            improvementSuggestions,
            attachments,
            action,
          };
          const res = await apiRequest<{ report: EvaluationReport }>(
            `/api/reports/${activeReportId}`,
            {
              method: 'PUT',
              body: JSON.stringify(payload),
            }
          );
          if (res?.report) {
            saved = res.report;
            persistedViaApi = true;
          }
        } else {
          const payload = {
            departmentId: selectedDeptId,
            evaluationDate,
            evaluationTime,
            shift,
            scores: criteria.map((c) => ({
              criterionId: c.id,
              score:
                scores[c.id] !== undefined && scores[c.id] !== '' ? Number(scores[c.id]) : null,
              criterionNote: criterionNotes[c.id] || '',
            })),
            disciplineScore: disciplineScore !== '' ? Number(disciplineScore) : null,
            notes,
            improvementSuggestions,
            attachments,
            action,
            submissionToken,
          };
          const res = await apiRequest<{ report: EvaluationReport }>('/api/reports', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          if (res?.report) {
            saved = res.report;
            persistedViaApi = true;
          }
        }
      } catch (apiErr: any) {
        const msg = apiErr?.message || '';
        const isDup =
          !activeReportId &&
          (apiErr?.status === 409 ||
            apiErr?.code === 'DUPLICATE_EVALUATION' ||
            msg.includes('لقد تم التقييم سابقاً'));

        if (isDup) {
          setIsDuplicateLocked(true);
          if (apiErr?.existingReport) {
            setSubmittedDuplicateInfo(apiErr.existingReport as DuplicateReportInfo);
          }
          setError('لقد تم التقييم سابقاً');
          setReviewMode(false);
          return;
        }

        if (!isNetworkOnlyError(apiErr) && activeReportId) {
          console.warn('API edit fallback used:', apiErr);
        } else if (!isNetworkOnlyError(apiErr)) {
          setError(msg || 'تعذر حفظ أو إرسال التقييم');
          setReviewMode(false);
          return;
        }
      }

      if (action === 'draft') {
        setActiveReportId(saved.id);
        setDrafts((prev) => {
          const withoutCurrent = prev.filter((item) => item?.id !== saved.id);
          return [saved, ...withoutCurrent];
        });
        setError(null);
      } else {
        const scoreSummary =
          saved.overallScore !== undefined && saved.overallScore !== null
            ? `${Number(saved.overallScore).toFixed(2)}/10 (${Number(
                saved.overallPercentage ?? 0
              ).toFixed(1)}%)`
            : '-';

        if (persistedViaApi || saved.reportNumber) {
          await publishEvaluationToCloud({
            department: saved.departmentName || selectedDept?.name || 'السفري',
            supervisorName:
              saved.supervisorName ||
              user?.fullName ||
              user?.username ||
              selectedDept?.supervisorName ||
              'مشرف',
            score: scoreSummary,
            notes:
              notes.trim() ||
              improvementSuggestions.trim() ||
              `وردية ${shift === 'morning' ? 'صباحية' : 'مسائية'} · ${evaluationDate}`,
          });
        }

        setConfirmedReport(saved);
        setReviewMode(false);
        onReportSubmitted?.();
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر إرسال التقييم إلى قاعدة البيانات السحابية');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForNew = () => {
    setConfirmedReport(null);
    setActiveReportId(null);
    setSnapshotMap({});
    setScores({});
    setCriterionNotes({});
    setDisciplineScore('');
    setNotes('');
    setImprovementSuggestions('');
    setAttachments([]);
    setReviewMode(false);
    setError(null);
    setSubmittedDuplicateInfo(null);
    setIsDuplicateLocked(false);
    setSelectedDeptId(allowedDepartments[0]?.id || null);
    setSubmissionToken(
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `sub-${Date.now()}-${Math.random()}`
    );
    if (onDoneEditing) onDoneEditing();
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-[#6B4B3A]">جاري تحميل نموذج التقييم...</div>;
  }

  if (confirmedReport) {
    return (
      <div className="max-w-xl mx-auto bg-white rounded-2xl border border-[#E6DCC8] p-6 sm:p-8 text-center space-y-5 shadow-xs">
        <div className="w-16 h-16 rounded-2xl bg-[#FDF6E7] border border-[#C88A1E]/40 text-[#9E1B2B] flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-9 h-9" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-xl font-bold font-display text-[#3B1E10]">
            تم إرسال تقرير التقييم بنجاح
          </h2>
          <p className="text-xs text-[#6B4B3A]">
            حُفظ التقرير وتمت مزامنته مباشرة مع قاعدة البيانات السحابية والإشعارات
          </p>
        </div>

        <div className="rounded-xl bg-[#FAF7F0] border border-[#E6DCC8] p-4 space-y-2 text-xs">
          <div className="flex justify-between">
            <span className="text-[#6B4B3A]">رقم التأكيد المرجعي:</span>
            <span className="font-mono-num font-bold text-[#3B1E10] text-sm">
              {confirmedReport.reportNumber}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#6B4B3A]">القسم:</span>
            <span className="font-semibold text-[#3B1E10]">{confirmedReport.departmentName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#6B4B3A]">متوسط المعايير (÷ {criteria.length || 9}):</span>
            <span className="font-mono-num font-semibold text-[#3B1E10]">
              {confirmedReport.criteriaAverage?.toFixed(2)} / 10
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#6B4B3A]">الأداء العام:</span>
            <span className="font-mono-num font-bold text-[#9E1B2B]">
              {confirmedReport.overallScore?.toFixed(2)} / 10 (
              {confirmedReport.overallPercentage?.toFixed(1)}%)
            </span>
          </div>
          <div className="flex justify-between items-center pt-1">
            <span className="text-[#6B4B3A]">التصنيف:</span>
            <RatingLabel label={confirmedReport.ratingLabel} color={confirmedReport.ratingColor} />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <button
            type="button"
            onClick={resetForNew}
            className="flex-1 rounded-xl bg-[#9E1B2B] py-3 text-sm font-semibold text-white hover:bg-[#7F1422] shadow-sm min-h-[44px]"
          >
            {user?.role === 'admin' ? 'إنشاء تقييم لقسم آخر' : 'إنشاء تقييم جديد لقسمك'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            {activeReportId ? 'تعديل تقييم تشغيلي' : 'تقييم الأقسام التشغيلية'}
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {user?.role !== 'admin'
              ? `الأقسام المسندة إلى حسابك (${allowedDepartments.length} قسم)`
              : activeReportId
                ? 'تعديل بيانات التقييم والدرجات والملاحظات والتاريخ والوردية مباشرة'
                : 'اختر القسم لبدء التقييم وفق معاييره المتخصصة التسعة'}
          </p>
        </div>

        {activeReportId && (
          <button
            type="button"
            onClick={resetForNew}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] self-start"
          >
            <ArrowRight className="w-4 h-4" />
            <span>بدء تقييم جديد</span>
          </button>
        )}
      </div>

      {/* Saved Drafts Quick Selector */}
      {!activeReportId && allowedDrafts.length > 0 && (
        <div className="bg-[#FDF6E7] border border-[#C88A1E]/40 rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold text-[#4A200D]">
            مسودات محفوظة ({allowedDrafts.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {allowedDrafts.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => loadExistingReport(d.id)}
                className="rounded-lg bg-white border border-[#C88A1E]/50 px-3 py-1.5 text-xs font-medium text-[#3B1E10] hover:bg-[#FAF7F0]"
              >
                {d.departmentName} · {d.evaluationDate} ({d.reportNumber})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Step 1: Select Department */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#3B1E10]">1. بيانات القسم والوردية</h2>
          {selectedDept && (
            <span className="text-xs text-[#6B4B3A]">
              المشرف المسؤول:{' '}
              <strong className="text-[#3B1E10]">
                {selectedDept.supervisorName || user?.fullName || user?.username}
              </strong>
            </span>
          )}
        </div>

        {allowedDepartments.length === 0 ? (
          <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8] p-4 text-xs text-[#4A200D]">
            لا توجد أقسام مسندة لحسابك حاليًا. يرجى مراجعة مدير النظام.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">القسم *</label>
              <select
                value={selectedDeptId || ''}
                disabled={Boolean(activeReportId) && user?.role !== 'admin'}
                onChange={(e) => setSelectedDeptId(Number(e.target.value) || null)}
                className="w-full rounded-xl border border-[#D8CBB3] bg-white px-3 py-2.5 text-sm text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none disabled:bg-[#FAF7F0]"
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
                تاريخ التقييم
              </label>
              <input
                type="date"
                value={evaluationDate}
                onChange={(e) => setEvaluationDate(e.target.value)}
                className="w-full rounded-xl border border-[#D8CBB3] px-3 py-2.5 text-sm font-mono-num text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                وقت التقييم
              </label>
              <input
                type="time"
                value={evaluationTime}
                onChange={(e) => setEvaluationTime(e.target.value)}
                className="w-full rounded-xl border border-[#D8CBB3] px-3 py-2.5 text-sm font-mono-num text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">الوردية</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setShift('morning')}
                  className={`rounded-xl py-2.5 text-xs font-semibold border transition min-h-[42px] ${
                    shift === 'morning'
                      ? 'bg-[#9E1B2B] text-white border-[#9E1B2B] shadow-xs'
                      : 'bg-white text-[#4A200D] border-[#D8CBB3] hover:bg-[#FAF7F0]'
                  }`}
                >
                  صباحية
                </button>
                <button
                  type="button"
                  onClick={() => setShift('evening')}
                  className={`rounded-xl py-2.5 text-xs font-semibold border transition min-h-[42px] ${
                    shift === 'evening'
                      ? 'bg-[#9E1B2B] text-white border-[#9E1B2B] shadow-xs'
                      : 'bg-white text-[#4A200D] border-[#D8CBB3] hover:bg-[#FAF7F0]'
                  }`}
                >
                  مسائية
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Duplicate Guard Banner + General Error */}
      <DuplicateEvaluationGuardBanner
        departmentId={selectedDeptId || undefined}
        evaluationDate={evaluationDate}
        shift={shift}
        editingReportId={activeReportId}
        submitError={error && error.includes('لقد تم التقييم سابقاً') ? error : null}
        submittedDuplicateInfo={submittedDuplicateInfo}
        onDuplicateStatusChange={handleDuplicateStatusChange}
      />

      {error && !error.includes('لقد تم التقييم سابقاً') && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 flex items-center gap-2 text-xs font-semibold text-[#9E1B2B]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Evaluation Form or Review Mode */}
      {selectedDeptId && selectedDept && criteria.length > 0 && !reviewMode && (
        <>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#3B1E10]">
                2. المعايير التشغيلية لقسم ({selectedDept.name}) — {criteria.length} معايير
              </h2>
              <span className="text-xs text-[#6B4B3A]">الدرجة من 0 إلى 10 لكل معيار</span>
            </div>

            {criteria.map((c, idx) => {
              const currentVal = scores[c.id] ?? '';
              return (
                <div
                  key={c.id || idx}
                  className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 space-y-3 shadow-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-xs font-bold text-[#4A200D] bg-[#FDF6E7] border border-[#C88A1E]/40 px-2 py-0.5 rounded">
                          {idx + 1}
                        </span>
                        <h3 className="text-sm font-bold text-[#3B1E10]">{c.title}</h3>
                        {c.isRequired && (
                          <span className="text-[11px] font-semibold text-[#9E1B2B]">إلزامي *</span>
                        )}
                      </div>
                      <p className="text-xs text-[#6B4B3A] leading-relaxed">{c.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label className="text-xs text-[#6B4B3A]">الدرجة:</label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={currentVal}
                        onChange={(e) => handleScoreChange(c.id, e.target.value)}
                        placeholder="0 - 10"
                        className="w-24 rounded-xl border border-[#D8CBB3] px-3 py-2 text-center font-mono-num text-base font-bold text-[#3B1E10] focus:border-[#9E1B2B] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => {
                      const active = currentVal !== '' && Number(currentVal) === num;
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => handleScoreChange(c.id, String(num))}
                          className={`min-w-[38px] min-h-[38px] sm:min-w-[40px] sm:min-h-[40px] rounded-lg font-mono-num text-xs font-bold border transition ${
                            active
                              ? 'bg-[#9E1B2B] text-white border-[#9E1B2B] ring-2 ring-[#C88A1E]/40'
                              : 'bg-[#FAF7F0] text-[#4A200D] border-[#E6DCC8] hover:bg-[#FDF6E7] hover:border-[#C88A1E]/50'
                          }`}
                        >
                          {num}
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <input
                      type="text"
                      value={criterionNotes[c.id] || ''}
                      onChange={(e) =>
                        setCriterionNotes((prev) => ({ ...prev, [c.id]: e.target.value }))
                      }
                      placeholder="ملاحظة خاصة بهذا المعيار (اختياري)..."
                      className="w-full rounded-lg border border-[#E6DCC8] bg-[#FAF7F0]/70 px-3 py-2 text-xs text-[#2A150B] placeholder:text-[#8E6A52] focus:bg-white focus:border-[#9E1B2B] focus:outline-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Discipline, Notes, Suggestions & Attachments */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-5 shadow-xs">
            <h2 className="text-sm font-bold text-[#3B1E10]">
              3. الانضباط والملاحظات والمرفقات التوثيقية
            </h2>

            <div className="space-y-2 border-b border-[#F2ECE0] pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <label className="text-sm font-bold text-[#3B1E10]">
                    تقييم الانضباط وتحمل المسؤولية *
                  </label>
                  <p className="text-xs text-[#6B4B3A]">
                    الالتزام بالحضور، النظافة الشخصية، تنفيذ التعليمات، وتحمل مسؤولية القسم (من 0 إلى 10)
                  </p>
                </div>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={disciplineScore}
                  onChange={(e) => handleDisciplineChange(e.target.value)}
                  placeholder="0 - 10"
                  className="w-28 rounded-xl border border-[#D8CBB3] px-3 py-2 text-center font-mono-num text-base font-bold text-[#3B1E10] focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => {
                  const active = disciplineScore !== '' && Number(disciplineScore) === num;
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => handleDisciplineChange(String(num))}
                      className={`min-w-[38px] min-h-[38px] rounded-lg font-mono-num text-xs font-bold border transition ${
                        active
                          ? 'bg-[#9E1B2B] text-white border-[#9E1B2B] ring-2 ring-[#C88A1E]/40'
                          : 'bg-[#FAF7F0] text-[#4A200D] border-[#E6DCC8] hover:bg-[#FDF6E7] hover:border-[#C88A1E]/50'
                      }`}
                    >
                      {num}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                  الملاحظات والمشكلات التشغيلية
                </label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="سجل أي ملاحظات، مخالفات جودة، أعطال معدات، أو نقاط تحتاج لمعالجة..."
                  className="w-full rounded-xl border border-[#D8CBB3] px-3.5 py-2.5 text-sm text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                  المقترحات التطويرية
                </label>
                <textarea
                  rows={4}
                  value={improvementSuggestions}
                  onChange={(e) => setImprovementSuggestions(e.target.value)}
                  placeholder="أضف مقترحات لتحسين سرعة الإنتاج أو جودة المنتج أو بيئة العمل..."
                  className="w-full rounded-xl border border-[#D8CBB3] px-3.5 py-2.5 text-sm text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#4A200D]">
                صور توثيقية ومرفقات (اختياري — بحد أقصى 5 صور)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                {attachments.length < 5 && (
                  <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl border border-dashed border-[#C88A1E]/60 bg-[#FAF7F0] px-4 py-2.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FDF6E7] min-h-[44px]">
                    <Camera className="w-4 h-4 text-[#9E1B2B]" />
                    <span>إرفاق صورة توثيقية</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                )}
                {attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="relative w-20 h-20 rounded-xl overflow-hidden border border-[#E6DCC8]"
                  >
                    <img
                      src={att.fileDataUrl}
                      alt={att.fileName}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute top-1 left-1 p-1 rounded-md bg-[#9E1B2B] text-white"
                      aria-label="حذف الصورة"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Live Calculation Summary & Action Buttons */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-[#3B1E10]">ملخص الحساب التلقائي</h3>
                <p className="text-xs text-[#6B4B3A]">
                  يُحسب تلقائيًا فور اكتمال درجات المعايير والانضباط
                </p>
              </div>

              {liveCalculation ? (
                <div className="flex flex-wrap items-center gap-4">
                  <div className="text-xs">
                    <span className="text-[#6B4B3A]">متوسط المعايير: </span>
                    <strong className="font-mono-num text-[#3B1E10]">
                      {liveCalculation.criteriaAverage.toFixed(2)} / 10
                    </strong>
                  </div>
                  <div className="text-xs">
                    <span className="text-[#6B4B3A]">الأداء العام: </span>
                    <strong className="font-mono-num text-[#9E1B2B] text-base">
                      {liveCalculation.overallScore.toFixed(2)} / 10 (
                      {liveCalculation.overallPercentage.toFixed(1)}%)
                    </strong>
                  </div>
                  <RatingLabel
                    label={liveCalculation.ratingLabel}
                    color={liveCalculation.ratingColor}
                  />
                </div>
              ) : (
                <span className="text-xs text-[#8E6A52]">
                  أكمل إدخال الدرجات لعرض النتيجة المحسوبة
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2 border-t border-[#F2ECE0]">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSaveOrSubmit('draft')}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D8CBB3] bg-white px-5 py-3 text-sm font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[46px]"
              >
                <Save className="w-4 h-4 text-[#C88A1E]" />
                <span>حفظ كمسودة</span>
              </button>

              <button
                type="button"
                disabled={
                  !activeReportId && (isDuplicateLocked || Boolean(submittedDuplicateInfo))
                }
                onClick={() => {
                  const vErr = validateForSubmit();
                  if (vErr) {
                    setError(vErr);
                    return;
                  }
                  setError(null);
                  setReviewMode(true);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#9E1B2B] px-6 py-3 text-sm font-semibold text-white hover:bg-[#7F1422] disabled:opacity-50 disabled:cursor-not-allowed shadow-sm min-h-[46px]"
              >
                <FileCheck2 className="w-4 h-4 text-[#E5A93B]" />
                <span>
                  {!activeReportId && (isDuplicateLocked || submittedDuplicateInfo)
                    ? 'لقد تم التقييم سابقاً'
                    : activeReportId
                      ? 'مراجعة التعديلات قبل الحفظ'
                      : 'مراجعة التقرير قبل الإرسال'}
                </span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Review Before Submit Screen */}
      {selectedDeptId && selectedDept && reviewMode && liveCalculation && (
        <div className="bg-white rounded-2xl border border-[#E6DCC8] p-6 space-y-5 shadow-xs">
          <div className="border-b border-[#E6DCC8] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold font-display text-[#3B1E10]">
                {activeReportId
                  ? 'مراجعة التعديلات النهائية قبل الاعتماد'
                  : 'مراجعة التقرير النهائية قبل الإرسال'}
              </h2>
              <p className="text-xs text-[#6B4B3A]">
                {activeReportId
                  ? 'تأكد من صحة التعديلات على الدرجات والملاحظات والتاريخ والوردية قبل حفظها.'
                  : 'تأكد من صحة جميع الدرجات والملاحظات؛ سيتم إصدار رقم تقرير متسلسل آليًا عند الإرسال.'}
              </p>
            </div>
            <RatingLabel
              label={liveCalculation.ratingLabel}
              color={liveCalculation.ratingColor}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-[#FAF7F0] border border-[#E6DCC8] p-4 rounded-xl">
            <div>
              <span className="text-[#6B4B3A] block">القسم</span>
              <strong className="text-[#3B1E10]">{selectedDept.name}</strong>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">التاريخ والوردية</span>
              <strong className="font-mono-num text-[#3B1E10]">
                {evaluationDate} · {shift === 'morning' ? 'صباحية' : 'مسائية'}
              </strong>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">متوسط المعايير (÷ {criteria.length})</span>
              <strong className="font-mono-num text-[#3B1E10]">
                {liveCalculation.criteriaAverage.toFixed(2)} / 10
              </strong>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">الأداء العام</span>
              <strong className="font-mono-num text-[#9E1B2B]">
                {liveCalculation.overallScore.toFixed(2)} / 10 (
                {liveCalculation.overallPercentage.toFixed(1)}%)
              </strong>
            </div>
          </div>

          <div className="divide-y divide-[#F2ECE0] border border-[#E6DCC8] rounded-xl overflow-hidden">
            {criteria.map((c, idx) => (
              <div
                key={c.id || idx}
                className="px-4 py-2.5 flex items-center justify-between text-xs bg-white"
              >
                <span className="text-[#2A150B]">
                  <span className="font-mono-num text-[#8E6A52] ml-2">{idx + 1}.</span>
                  {c.title}
                </span>
                <span className="font-mono-num font-bold text-[#3B1E10]">
                  {scores[c.id]} / 10
                </span>
              </div>
            ))}
            <div className="px-4 py-2.5 flex items-center justify-between text-xs bg-[#FDF6E7] font-semibold text-[#4A200D]">
              <span>تقييم الانضباط وتحمل المسؤولية</span>
              <span className="font-mono-num font-bold text-[#3B1E10]">{disciplineScore} / 10</span>
            </div>
          </div>

          {(notes || improvementSuggestions) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-[#FAF7F0] border border-[#E6DCC8] p-3">
                <span className="font-bold text-[#4A200D] block mb-1">الملاحظات:</span>
                <p className="text-[#2A150B]">{notes || '—'}</p>
              </div>
              <div className="rounded-xl bg-[#FAF7F0] border border-[#E6DCC8] p-3">
                <span className="font-bold text-[#4A200D] block mb-1">المقترحات التطويرية:</span>
                <p className="text-[#2A150B]">{improvementSuggestions || '—'}</p>
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setReviewMode(false)}
              className="rounded-xl border border-[#D8CBB3] bg-white px-5 py-3 text-sm font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[46px]"
            >
              العودة للتعديل
            </button>
            <button
              type="button"
              disabled={
                submitting ||
                (!activeReportId && (isDuplicateLocked || Boolean(submittedDuplicateInfo)))
              }
              onClick={() => handleSaveOrSubmit('submit')}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#9E1B2B] px-6 py-3 text-sm font-semibold text-white hover:bg-[#7F1422] disabled:opacity-60 shadow-sm min-h-[46px]"
            >
              <Send className="w-4 h-4 text-[#E5A93B]" />
              <span>
                {submitting
                  ? 'جاري الإرسال والحفظ...'
                  : !activeReportId && (isDuplicateLocked || submittedDuplicateInfo)
                    ? 'لقد تم التقييم سابقاً'
                    : activeReportId
                      ? 'حفظ التعديلات واعتماد التقرير'
                      : 'اعتماد وإرسال التقرير نهائيًا'}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
