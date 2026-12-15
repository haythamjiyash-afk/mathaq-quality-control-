import type {
  EmployeeCriterionDefinition,
  EmployeeRatingThreshold,
  RatingThreshold,
} from './types.js';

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

export const SYSTEM_AUTO_APPROVAL_LABEL = 'اعتماد تلقائي بواسطة النظام';
export const DEFAULT_AUTO_APPROVAL_MIN_SCORE = 7.5;

const CRITICAL_FOOD_SAFETY_KEYWORDS = [
  'تسمم',
  'تلوث',
  'فساد',
  'فاسد',
  'فاسدة',
  'انتهاء صلاحية',
  'منتهي الصلاحية',
  'منتهية الصلاحية',
  'حشرات',
  'قوارض',
  'صراصير',
  'مخالفة حرجة',
  'سلامة الغذاء',
  'خطر صحي',
  'عطن',
  'تعفن',
];

const MANAGER_INTERVENTION_KEYWORDS = [
  'تدخل مسؤول الإنتاج',
  'تدخل مسؤول الانتاج',
  'يستوجب تدخل',
  'تستوجب تدخل',
  'رفع لمسؤول الإنتاج',
  'رفع للمسؤول',
  'تدخل الإدارة',
  'تدخل الادارة',
  'تصعيد',
  'إيقاف الخط',
  'ايقاف الخط',
  'عطل جسيم',
];

export interface AutoApprovalEvaluationInput {
  autoApprovalEnabled: boolean;
  autoApprovalMinScore: number;
  hasMissingOrInvalidData: boolean;
  missingOrInvalidReason?: string | null;
  overallScore: number | null;
  hasCriticalFoodSafetyViolation?: boolean;
  requiresManagerReview?: boolean;
  notes?: string;
  improvementSuggestions?: string;
}

export interface AutoApprovalDecision {
  approved: boolean;
  status: 'approved' | 'under_review';
  approvalMethod: 'auto' | null;
  approvedByName: string | null;
  reviewReason: string | null;
}

export function evaluateAutoApproval(input: AutoApprovalEvaluationInput): AutoApprovalDecision {
  const reasons: string[] = [];

  if (input.hasMissingOrInvalidData) {
    reasons.push(input.missingOrInvalidReason || 'وجود بيانات ناقصة أو غير صحيحة في التقرير');
  }

  const combinedText = `${input.notes || ''} ${input.improvementSuggestions || ''}`
    .trim()
    .toLowerCase();

  const hasFoodSafetyKeyword = CRITICAL_FOOD_SAFETY_KEYWORDS.some((kw) =>
    combinedText.includes(kw.toLowerCase())
  );
  if (input.hasCriticalFoodSafetyViolation || hasFoodSafetyKeyword) {
    reasons.push('وجود مخالفة حرجة تتعلق بسلامة الغذاء');
  }

  const hasManagerKeyword = MANAGER_INTERVENTION_KEYWORDS.some((kw) =>
    combinedText.includes(kw.toLowerCase())
  );
  if (input.requiresManagerReview || hasManagerKeyword) {
    reasons.push('وجود ملاحظة تستوجب تدخل مسؤول الإنتاج');
  }

  const minThreshold = Number.isFinite(input.autoApprovalMinScore)
    ? Math.max(0, Math.min(10, Number(input.autoApprovalMinScore)))
    : DEFAULT_AUTO_APPROVAL_MIN_SCORE;

  if (
    input.overallScore === null ||
    !Number.isFinite(input.overallScore) ||
    input.overallScore < minThreshold
  ) {
    const scoreTxt =
      input.overallScore !== null && Number.isFinite(input.overallScore)
        ? input.overallScore.toFixed(2)
        : 'غير محدد';
    reasons.push(
      `انخفاض الأداء العام (${scoreTxt}) عن حد الاعتماد المحدد في إعدادات النظام (${minThreshold.toFixed(2)})`
    );
  }

  if (reasons.length > 0) {
    return {
      approved: false,
      status: 'under_review',
      approvalMethod: null,
      approvedByName: null,
      reviewReason: reasons.join('؛ '),
    };
  }

  if (!input.autoApprovalEnabled) {
    return {
      approved: false,
      status: 'under_review',
      approvalMethod: null,
      approvedByName: null,
      reviewReason: 'الاعتماد التلقائي موقوف حالياً في إعدادات النظام؛ التقرير بانتظار المراجعة والاعتماد اليدوي',
    };
  }

  return {
    approved: true,
    status: 'approved',
    approvalMethod: 'auto',
    approvedByName: SYSTEM_AUTO_APPROVAL_LABEL,
    reviewReason: null,
  };
}

export type ComparisonTrendStatus = 'improved' | 'declined' | 'stable' | 'no_data';

export interface PeriodComparisonMetrics {
  currentAverage: number | null;
  previousAverage: number | null;
  delta: number | null;
  deltaPercentage: number | null;
  trendStatus: ComparisonTrendStatus;
  trendLabel: string;
}

export interface ComparisonWindow {
  currentStart: string;
  currentEnd: string;
  previousStart: string;
  previousEnd: string;
}

export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const clean = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const now = new Date();
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + deltaDays));
    return dt.toISOString().slice(0, 10);
  }
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getComparisonPeriods(targetDate: string): {
  targetDate: string;
  weekly: ComparisonWindow;
  monthly: ComparisonWindow;
} {
  const normalizedTarget = /^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || '').slice(0, 10))
    ? String(targetDate).slice(0, 10)
    : addDaysToIsoDate('', 0);

  const wCurStart = addDaysToIsoDate(normalizedTarget, -6);
  const wPrevEnd = addDaysToIsoDate(wCurStart, -1);
  const wPrevStart = addDaysToIsoDate(wPrevEnd, -6);

  const mCurStart = addDaysToIsoDate(normalizedTarget, -29);
  const mPrevEnd = addDaysToIsoDate(mCurStart, -1);
  const mPrevStart = addDaysToIsoDate(mPrevEnd, -29);

  return {
    targetDate: normalizedTarget,
    weekly: {
      currentStart: wCurStart,
      currentEnd: normalizedTarget,
      previousStart: wPrevStart,
      previousEnd: wPrevEnd,
    },
    monthly: {
      currentStart: mCurStart,
      currentEnd: normalizedTarget,
      previousStart: mPrevStart,
      previousEnd: mPrevEnd,
    },
  };
}

export function computePeriodComparison(
  currentScores: number[],
  previousScores: number[]
): PeriodComparisonMetrics {
  const validCurrent = currentScores.filter((s) => typeof s === 'number' && Number.isFinite(s));
  const validPrevious = previousScores.filter((s) => typeof s === 'number' && Number.isFinite(s));

  const currentAverage =
    validCurrent.length > 0
      ? round2(validCurrent.reduce((sum, v) => sum + v, 0) / validCurrent.length)
      : null;

  const previousAverage =
    validPrevious.length > 0
      ? round2(validPrevious.reduce((sum, v) => sum + v, 0) / validPrevious.length)
      : null;

  if (currentAverage === null || previousAverage === null) {
    return {
      currentAverage,
      previousAverage,
      delta: null,
      deltaPercentage: null,
      trendStatus: 'no_data',
      trendLabel: 'لا توجد بيانات مقارنة',
    };
  }

  const delta = round2(currentAverage - previousAverage);
  const deltaPercentage = round2(delta * 10);

  if (delta > 0) {
    return {
      currentAverage,
      previousAverage,
      delta,
      deltaPercentage,
      trendStatus: 'improved',
      trendLabel: 'تحسن',
    };
  }

  if (delta < 0) {
    return {
      currentAverage,
      previousAverage,
      delta,
      deltaPercentage,
      trendStatus: 'declined',
      trendLabel: 'تراجع',
    };
  }

  return {
    currentAverage,
    previousAverage,
    delta: 0,
    deltaPercentage: 0,
    trendStatus: 'stable',
    trendLabel: 'ثابت',
  };
}

export const EMPLOYEE_EVALUATION_CRITERIA: EmployeeCriterionDefinition[] = [
  {
    id: 1,
    sortOrder: 1,
    title: 'جودة العمل وإتقان المهام',
    description: 'دقة التنفيذ ومطابقة العمل لمواصفات الجودة المطلوبة في القسم',
  },
  {
    id: 2,
    sortOrder: 2,
    title: 'الالتزام والانضباط',
    description: 'الالتزام بالحضور والزي الرسمي والتعليمات التشغيلية وضوابط السلامة',
  },
  {
    id: 3,
    sortOrder: 3,
    title: 'تحمل المسؤولية',
    description: 'الحرص على إتمام المهام الموكلة وتفادي الأخطاء ومتابعة التفاصيل',
  },
  {
    id: 4,
    sortOrder: 4,
    title: 'سرعة الإنجاز',
    description: 'إنجاز المهام في الوقت المحدد بكفاءة دون تعطيل لسير العمل',
  },
  {
    id: 5,
    sortOrder: 5,
    title: 'التعاون والعمل الجماعي',
    description: 'التعاون مع الزملاء والمشرف وروح الفريق الإيجابية داخل القسم',
  },
  {
    id: 6,
    sortOrder: 6,
    title: 'المبادرة والتميز',
    description: 'تقديم الإضافة الإيجابية والمبادرة لحل العقبات وتحسين بيئة العمل',
  },
];

export const DEFAULT_EMPLOYEE_RATING_THRESHOLDS: EmployeeRatingThreshold[] = [
  { id: 'excellent', label: 'متميز', minPercentage: 100, color: 'emerald' },
  { id: 'very_good', label: 'جيد جدًا', minPercentage: 83.33, color: 'teal' },
  { id: 'good', label: 'جيد', minPercentage: 66.67, color: 'blue' },
  { id: 'needs_improvement', label: 'يحتاج إلى تحسين', minPercentage: 50, color: 'amber' },
  { id: 'needs_followup', label: 'يحتاج إلى متابعة', minPercentage: 0, color: 'red' },
];

export function classifyEmployeePercentage(
  percentage: number,
  thresholds: EmployeeRatingThreshold[] = DEFAULT_EMPLOYEE_RATING_THRESHOLDS
): { label: string; color: EmployeeRatingThreshold['color'] } {
  const sorted = [...thresholds].sort((a, b) => b.minPercentage - a.minPercentage);
  for (const t of sorted) {
    if (percentage >= t.minPercentage) {
      return { label: t.label, color: t.color };
    }
  }
  const fallback = sorted[sorted.length - 1];
  return fallback
    ? { label: fallback.label, color: fallback.color }
    : { label: 'يحتاج إلى متابعة', color: 'red' };
}

export interface CalculatedEmployeeEvaluation {
  totalPoints: number;
  maxPoints: number;
  correctCount: number;
  incorrectCount: number;
  percentage: number;
  ratingLabel: string;
  ratingColor: EmployeeRatingThreshold['color'];
}

export function calculateEmployeeEvaluationMetrics(
  passedFlags: boolean[],
  thresholds: EmployeeRatingThreshold[] = DEFAULT_EMPLOYEE_RATING_THRESHOLDS
): CalculatedEmployeeEvaluation {
  const expectedCount = EMPLOYEE_EVALUATION_CRITERIA.length;
  if (passedFlags.length !== expectedCount) {
    throw new Error(`يجب تقييم جميع المعايير الستة (${expectedCount} معايير)`);
  }
  const correctCount = passedFlags.filter(Boolean).length;
  const incorrectCount = expectedCount - correctCount;
  const totalPoints = correctCount;
  const percentage = round2((correctCount / expectedCount) * 100);
  const { label, color } = classifyEmployeePercentage(percentage, thresholds);

  return {
    totalPoints,
    maxPoints: expectedCount,
    correctCount,
    incorrectCount,
    percentage,
    ratingLabel: label,
    ratingColor: color,
  };
}

export function computeEmployeePercentageComparison(
  currentPercentages: number[],
  previousPercentages: number[]
): {
  currentAverage: number | null;
  previousAverage: number | null;
  deltaPercentage: number | null;
  trendStatus: ComparisonTrendStatus;
  trendLabel: string;
} {
  const validCur = currentPercentages.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const validPrev = previousPercentages.filter((v) => typeof v === 'number' && Number.isFinite(v));

  const currentAverage =
    validCur.length > 0 ? round2(validCur.reduce((s, v) => s + v, 0) / validCur.length) : null;
  const previousAverage =
    validPrev.length > 0 ? round2(validPrev.reduce((s, v) => s + v, 0) / validPrev.length) : null;

  if (currentAverage === null || previousAverage === null) {
    return {
      currentAverage,
      previousAverage,
      deltaPercentage: null,
      trendStatus: 'no_data',
      trendLabel: 'لا توجد بيانات مقارنة',
    };
  }

  const deltaPercentage = round2(currentAverage - previousAverage);
  if (deltaPercentage > 0) {
    return {
      currentAverage,
      previousAverage,
      deltaPercentage,
      trendStatus: 'improved',
      trendLabel: 'تحسن',
    };
  }
  if (deltaPercentage < 0) {
    return {
      currentAverage,
      previousAverage,
      deltaPercentage,
      trendStatus: 'declined',
      trendLabel: 'تراجع',
    };
  }
  return {
    currentAverage,
    previousAverage,
    deltaPercentage: 0,
    trendStatus: 'stable',
    trendLabel: 'ثابت',
  };
}

export interface CalculatedProductionItemMetrics {
  targetQuantity: number;
  actualQuantity: number;
  remainingQuantity: number;
  varianceQuantity: number;
}

export function calculateProductionItemMetrics(
  targetQuantity: number,
  actualQuantity: number
): CalculatedProductionItemMetrics {
  if (!Number.isFinite(targetQuantity) || targetQuantity < 0) {
    throw new Error('الكمية المستهدفة يجب أن تكون رقمًا أكبر من أو يساوي صفر');
  }
  if (!Number.isFinite(actualQuantity) || actualQuantity < 0) {
    throw new Error('الكمية المنتجة فعليًا يجب أن تكون رقمًا أكبر من أو يساوي صفر');
  }

  const target = round2(targetQuantity);
  const actual = round2(actualQuantity);
  const remainingQuantity = round2(Math.max(0, target - actual));
  const varianceQuantity = round2(actual - target);

  return {
    targetQuantity: target,
    actualQuantity: actual,
    remainingQuantity,
    varianceQuantity,
  };
}

export interface CalculatedProductionPlanTotals {
  totalTarget: number;
  totalActual: number;
  totalRemaining: number;
  totalVariance: number;
  completionPercentage: number;
}

export function calculateProductionPlanTotals(
  items: Array<{ targetQuantity: number; actualQuantity: number }>
): CalculatedProductionPlanTotals {
  let totalTarget = 0;
  let totalActual = 0;
  let totalRemaining = 0;

  for (const item of items) {
    const metrics = calculateProductionItemMetrics(item.targetQuantity, item.actualQuantity);
    totalTarget += metrics.targetQuantity;
    totalActual += metrics.actualQuantity;
    totalRemaining += metrics.remainingQuantity;
  }

  totalTarget = round2(totalTarget);
  totalActual = round2(totalActual);
  totalRemaining = round2(totalRemaining);
  const totalVariance = round2(totalActual - totalTarget);
  const completionPercentage =
    totalTarget > 0 ? round2((totalActual / totalTarget) * 100) : 0;

  return {
    totalTarget,
    totalActual,
    totalRemaining,
    totalVariance,
    completionPercentage,
  };
}



