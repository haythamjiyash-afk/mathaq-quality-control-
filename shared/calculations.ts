import type { RatingThreshold } from './types.js';

export const DEFAULT_RATING_THRESHOLDS: RatingThreshold[] = [
  { id: 'excellent', label: 'ممتاز', minScore: 9, color: 'emerald' },
  { id: 'very_good', label: 'جيد جدًا', minScore: 8, color: 'teal' },
  { id: 'good', label: 'جيد', minScore: 7, color: 'blue' },
  { id: 'acceptable', label: 'مقبول', minScore: 6, color: 'amber' },
  { id: 'needs_improvement', label: 'يحتاج إلى تحسين', minScore: 0, color: 'red' },
];

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface CalculatedEvaluationResult {
  criteriaAverage: number;
  overallScore: number;
  overallPercentage: number;
  ratingLabel: string;
  ratingColor: RatingThreshold['color'];
}

export function classifyScore(
  score: number,
  thresholds: RatingThreshold[] = DEFAULT_RATING_THRESHOLDS
): { label: string; color: RatingThreshold['color'] } {
  const sorted = [...thresholds].sort((a, b) => b.minScore - a.minScore);
  for (const t of sorted) {
    if (score >= t.minScore) {
      return { label: t.label, color: t.color };
    }
  }
  const fallback = sorted[sorted.length - 1];
  return fallback
    ? { label: fallback.label, color: fallback.color }
    : { label: 'يحتاج إلى تحسين', color: 'red' };
}

/**
 * Unified operational calculation formulas:
 * 1. criteriaAverage = sum(scores) / criteriaCount (9 by default)
 * 2. overallScore = (criteriaAverage + disciplineScore) / 2
 * 3. overallPercentage = (overallScore / 10) * 100
 */
export function calculateEvaluationMetrics(
  scores: number[],
  disciplineScore: number,
  thresholds: RatingThreshold[] = DEFAULT_RATING_THRESHOLDS
): CalculatedEvaluationResult {
  if (scores.length === 0) {
    throw new Error('لا يمكن حساب النتيجة بدون درجات المعايير');
  }

  for (const s of scores) {
    if (!Number.isFinite(s) || s < 0 || s > 10) {
      throw new Error('يجب أن تكون جميع الدرجات بين 0 و 10');
    }
  }

  if (!Number.isFinite(disciplineScore) || disciplineScore < 0 || disciplineScore > 10) {
    throw new Error('يجب أن تكون درجة الانضباط وتحمل المسؤولية بين 0 و 10');
  }

  const sum = scores.reduce((acc, val) => acc + val, 0);
  const criteriaAverage = round2(sum / scores.length);
  const overallScore = round2((criteriaAverage + disciplineScore) / 2);
  const overallPercentage = round2((overallScore / 10) * 100);
  const { label, color } = classifyScore(overallScore, thresholds);

  return {
    criteriaAverage,
    overallScore,
    overallPercentage,
    ratingLabel: label,
    ratingColor: color,
  };
}
