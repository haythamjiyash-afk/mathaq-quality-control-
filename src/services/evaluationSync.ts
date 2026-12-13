import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';

export type CloudEvaluationStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'needs_corrective_action'
  | 'rejected';

export interface SupervisorEvaluationRecord {
  id: string;
  reportNumber?: string;
  departmentId?: number;
  department: string;
  supervisorName: string;
  evaluationDate?: string;
  evaluationTime?: string;
  score: number | string;
  notes?: string;
  status?: CloudEvaluationStatus;
  createdAtMs: number;
  isRead: boolean;
}

export interface CloudCriterionScore {
  snapshotCriterionId: number;
  originalCriterionId: number;
  title: string;
  description: string;
  sortOrder: number;
  isRequired: boolean;
  score: number;
}

export interface NewEvaluationInput {
  reportNumber?: string;
  departmentId?: number;
  department: string;
  supervisorName: string;
  createdByUserId?: number;
  createdByName?: string;
  evaluationDate?: string;
  evaluationTime?: string;
  score: number | string;
  overallScore?: number | null;
  overallPercentage?: number | null;
  criteriaAverage?: number | null;
  disciplineScore?: number | null;
  ratingLabel?: string;
  ratingColor?: string;
  notes?: string;
  improvementSuggestions?: string;
  scores?: CloudCriterionScore[];
  status?: CloudEvaluationStatus;
  approvalMethod?: 'auto' | 'manual' | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  reviewReason?: string | null;
}

const EVALUATIONS_COLLECTION = 'evaluations';

function toLocalDateStr(ms: number): string {
  const date = new Date(ms);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalTimeStr(ms: number): string {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function extractCreatedAtMs(data: Record<string, any>): number {
  if (typeof data.createdAtMs === 'number' && Number.isFinite(data.createdAtMs) && data.createdAtMs > 0) {
    return data.createdAtMs;
  }
  if (data.createdAt && typeof data.createdAt.toMillis === 'function') {
    const ms = data.createdAt.toMillis();
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (data.createdAt && typeof data.createdAt.seconds === 'number') {
    return data.createdAt.seconds * 1000;
  }
  if (typeof data.createdAt === 'string') {
    const parsed = Date.parse(data.createdAt);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function normalizeCloudStatus(raw: unknown): CloudEvaluationStatus {
  if (
    raw === 'draft' ||
    raw === 'submitted' ||
    raw === 'under_review' ||
    raw === 'approved' ||
    raw === 'needs_corrective_action' ||
    raw === 'rejected'
  ) {
    return raw;
  }
  return 'submitted';
}

export async function publishEvaluationToCloud(
  payload: NewEvaluationInput
): Promise<string> {
  if (!db) {
    throw new Error('قاعدة بيانات Firestore غير مهيأة (db غير متوفر).');
  }

  const nowMs = Date.now();
  const safeScores = Array.isArray(payload.scores)
    ? payload.scores.map((s, idx) => ({
        snapshotCriterionId: Number(s.snapshotCriterionId ?? idx + 1),
        originalCriterionId: Number(s.originalCriterionId ?? idx + 1),
        title: String(s.title ?? ''),
        description: String(s.description ?? ''),
        sortOrder: Number(s.sortOrder ?? idx + 1),
        isRequired: Boolean(s.isRequired ?? true),
        score: typeof s.score === 'number' && Number.isFinite(s.score) ? s.score : 0,
      }))
    : [];

  const normalizedData = {
    reportNumber: payload.reportNumber ?? '',
    departmentId: payload.departmentId ?? 0,
    department: payload.department,
    departmentName: payload.department,
    supervisorName: payload.supervisorName,
    createdByUserId: typeof payload.createdByUserId === 'number' ? payload.createdByUserId : 0,
    createdByName: payload.createdByName ?? payload.supervisorName,
    evaluationDate: payload.evaluationDate || toLocalDateStr(nowMs),
    evaluationTime: payload.evaluationTime || toLocalTimeStr(nowMs),
    score: payload.score,
    overallScore:
      typeof payload.overallScore === 'number' && Number.isFinite(payload.overallScore)
        ? payload.overallScore
        : null,
    overallPercentage:
      typeof payload.overallPercentage === 'number' && Number.isFinite(payload.overallPercentage)
        ? payload.overallPercentage
        : null,
    criteriaAverage:
      typeof payload.criteriaAverage === 'number' && Number.isFinite(payload.criteriaAverage)
        ? payload.criteriaAverage
        : null,
    disciplineScore:
      typeof payload.disciplineScore === 'number' && Number.isFinite(payload.disciplineScore)
        ? payload.disciplineScore
        : null,
    ratingLabel: payload.ratingLabel ?? '',
    ratingColor: payload.ratingColor ?? '',
    notes: payload.notes ?? '',
    improvementSuggestions: payload.improvementSuggestions ?? '',
    scores: safeScores,
    status: normalizeCloudStatus(payload.status),
    approvalMethod: payload.approvalMethod ?? null,
    approvedByName: payload.approvedByName ?? null,
    approvedAt: payload.approvedAt ?? null,
    reviewReason: payload.reviewReason ?? null,
  };

  if (payload.reportNumber) {
    try {
      const existingSnap = await getDocs(
        query(
          collection(db, EVALUATIONS_COLLECTION),
          where('reportNumber', '==', payload.reportNumber),
          limit(1)
        )
      );
      if (!existingSnap.empty) {
        const existingDoc = existingSnap.docs[0];
        await updateDoc(doc(db, EVALUATIONS_COLLECTION, existingDoc.id), {
          ...normalizedData,
          updatedAt: serverTimestamp(),
        });
        return existingDoc.id;
      }
    } catch {
      // المتابعة بالإنشاء إذا تعذر الاستعلام
    }
  }

  const docRef = await addDoc(collection(db, EVALUATIONS_COLLECTION), {
    ...normalizedData,
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
    isRead: false,
  });

  return docRef.id;
}

export async function updateEvaluationStatus(
  evaluationId: string,
  nextStatus: CloudEvaluationStatus
): Promise<void> {
  if (!db || !evaluationId) return;
  await updateDoc(doc(db, EVALUATIONS_COLLECTION, evaluationId), {
    status: normalizeCloudStatus(nextStatus),
    updatedAt: serverTimestamp(),
  });
}

export function subscribeToEvaluations(
  onData: (records: SupervisorEvaluationRecord[]) => void,
  onError?: (error: Error) => void,
  maxItems = 500
): () => void {
  if (!db) {
    return () => {};
  }

  const q = query(
    collection(db, EVALUATIONS_COLLECTION),
    orderBy('createdAtMs', 'desc'),
    limit(maxItems)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SupervisorEvaluationRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        const createdAtMs = extractCreatedAtMs(data);
        const evaluationDate =
          typeof data.evaluationDate === 'string' && data.evaluationDate
            ? data.evaluationDate
            : createdAtMs > 0
              ? toLocalDateStr(createdAtMs)
              : undefined;
        const evaluationTime =
          typeof data.evaluationTime === 'string' && data.evaluationTime
            ? data.evaluationTime
            : createdAtMs > 0
              ? toLocalTimeStr(createdAtMs)
              : undefined;

        return {
          id: d.id,
          reportNumber:
            typeof data.reportNumber === 'string' && data.reportNumber
              ? data.reportNumber
              : undefined,
          departmentId: typeof data.departmentId === 'number' ? data.departmentId : undefined,
          department: String(data.department ?? 'قسم غير محدد'),
          supervisorName: String(data.supervisorName ?? 'مشرف'),
          evaluationDate,
          evaluationTime,
          score: data.score ?? '-',
          overallScore: typeof data.overallScore === 'number' ? data.overallScore : undefined,
          overallPercentage:
            typeof data.overallPercentage === 'number' ? data.overallPercentage : undefined,
          criteriaAverage:
            typeof data.criteriaAverage === 'number' ? data.criteriaAverage : undefined,
          disciplineScore:
            typeof data.disciplineScore === 'number' ? data.disciplineScore : undefined,
          ratingLabel: typeof data.ratingLabel === 'string' ? data.ratingLabel : undefined,
          ratingColor: typeof data.ratingColor === 'string' ? data.ratingColor : undefined,
          improvementSuggestions:
            typeof data.improvementSuggestions === 'string' ? data.improvementSuggestions : undefined,
          approvalMethod: data.approvalMethod ?? undefined,
          approvedByName: data.approvedByName ?? undefined,
          approvedAt: data.approvedAt ?? undefined,
          reviewReason: data.reviewReason ?? undefined,
          notes: typeof data.notes === 'string' ? data.notes : '',
          status: normalizeCloudStatus(data.status),
          createdAtMs,
          isRead: Boolean(data.isRead),
        } as SupervisorEvaluationRecord;
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      }
    }
  );
}

export async function markEvaluationAsRead(evaluationId: string): Promise<void> {
  if (!db || !evaluationId) return;
  await updateDoc(doc(db, EVALUATIONS_COLLECTION, evaluationId), {
    isRead: true,
  });
}

export async function markAllEvaluationsAsRead(
  unreadIds: string[]
): Promise<void> {
  if (!db || unreadIds.length === 0) return;

  const batch = writeBatch(db);
  unreadIds.forEach((id) => {
    batch.update(doc(db, EVALUATIONS_COLLECTION, id), { isRead: true });
  });
  await batch.commit();
}
