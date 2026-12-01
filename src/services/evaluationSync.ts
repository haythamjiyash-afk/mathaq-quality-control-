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

export interface SupervisorEvaluationRecord {
  id: string;
  department: string;
  supervisorName: string;
  score: number | string;
  notes?: string;
  createdAtMs: number;
  isRead: boolean;
}

export interface NewEvaluationInput {
  department: string;
  supervisorName: string;
  score: number | string;
  notes?: string;
}

const EVALUATIONS_COLLECTION = 'evaluations';

/**
 * يرسل التقييم الذي يحفظه المشرف من جهازه إلى Firestore بشكل فوري.
 */
export async function publishEvaluationToCloud(
  payload: NewEvaluationInput
): Promise<string> {
  if (!db) {
    throw new Error('قاعدة بيانات Firestore غير مهيأة (db غير متوفر).');
  }

  const docRef = await addDoc(collection(db, EVALUATIONS_COLLECTION), {
    department: payload.department,
    supervisorName: payload.supervisorName,
    score: payload.score,
    notes: payload.notes ?? '',
    createdAt: serverTimestamp(),
    createdAtMs: Date.now(),
    isRead: false,
  });

  return docRef.id;
}

/**
 * يستمع لحظياً لأحدث التقييمات المرفوعة من جميع أجهزة المشرفين.
 */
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
        return {
          id: d.id,
          department: String(data.department ?? 'قسم غير محدد'),
          supervisorName: String(data.supervisorName ?? 'مشرف'),
          score: data.score ?? '-',
          notes: typeof data.notes === 'string' ? data.notes : '',
          createdAtMs:
            typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now(),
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

/**
 * يعلّم إشعاراً واحداً كمقروء.
 */
export async function markEvaluationAsRead(evaluationId: string): Promise<void> {
  if (!db || !evaluationId) return;
  await updateDoc(doc(db, EVALUATIONS_COLLECTION, evaluationId), {
    isRead: true,
  });
}

/**
 * يعلّم جميع الإشعارات غير المقروءة كمقروءة دفعة واحدة.
 */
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
