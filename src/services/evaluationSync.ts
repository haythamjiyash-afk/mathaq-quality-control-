import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';

export type CloudEvaluationStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'needs_corrective_action';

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

export interface NewEvaluationInput {
  reportNumber?: string;
  departmentId?: number;
  department: string;
  supervisorName: string;
  evaluationDate?: string;
  evaluationTime?: string;
  score: number | string;
  notes?: string;
  status?: CloudEvaluationStatus;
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
    raw === 'needs_corrective_action'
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
  const docRef = await addDoc(collection(db, EVALUATIONS_COLLECTION), {
    reportNumber: payload.reportNumber ?? '',
    departmentId: payload.departmentId ?? 0,
    department: payload.department,
    supervisorName: payload.supervisorName,
    evaluationDate: payload.evaluationDate || toLocalDateStr(nowMs),
    evaluationTime: payload.evaluationTime || toLocalTimeStr(nowMs),
    score: payload.score,
    notes: payload.notes ?? '',
    status: normalizeCloudStatus(payload.status),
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
  maxItems = 50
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
          notes: typeof data.notes === 'string' ? data.notes : '',
          status: normalizeCloudStatus(data.status),
          createdAtMs,
          isRead: Boolean(data.isRead),
        };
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
