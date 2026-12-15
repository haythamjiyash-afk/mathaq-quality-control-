import * as XLSX from 'xlsx';
import type { DashboardData, EvaluationReport } from '../../shared/types';

export const STATUS_AR: Record<string, string> = {
  draft: 'مسودة',
  submitted: 'مرسل',
  under_review: 'يحتاج إلى مراجعة',
  approved: 'معتمد',
  needs_corrective_action: 'يحتاج إلى إجراء تصحيحي',
  rejected: 'مرفوض',
};

export const SHIFT_AR: Record<string, string> = {
  single: 'وردية واحدة',
  morning: 'وردية واحدة',
  evening: 'وردية واحدة',
};

export const ACTION_STATUS_AR: Record<string, string> = {
  new: 'جديد',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  not_resolved: 'لم تتم المعالجة',
  needs_followup: 'يحتاج إلى متابعة',
};

export function exportReportsToExcel(reports: EvaluationReport[], fileName = 'تقارير_التقييم_التشغيلي.xlsx'): void {
  const rows = reports.map((r) => ({
    'رقم التقرير': r.reportNumber,
    'تاريخ التقييم': r.evaluationDate,
    'وقت التقييم': r.evaluationTime,
    'الوردية': SHIFT_AR[r.shift] || r.shift,
    'القسم': r.departmentName,
    'المشرف': r.supervisorName,
    'متوسط المعايير (من 10)': r.criteriaAverage ?? '—',
    'درجة الانضباط (من 10)': r.disciplineScore ?? '—',
    'الأداء العام (من 10)': r.overallScore ?? '—',
    'النسبة المئوية (%)': r.overallPercentage !== null ? `${r.overallPercentage}%` : '—',
    'التصنيف': r.ratingLabel || '—',
    'الحالة': STATUS_AR[r.status] || r.status,
    'طريقة الاعتماد':
      r.approvalMethod === 'auto' ? 'تلقائي' : r.approvalMethod === 'manual' ? 'يدوي' : '—',
    'الملاحظات والمشكلات': r.notes || '',
    'المقترحات التطويرية': r.improvementSuggestions || '',
    'سبب المراجعة / الرفض': r.reviewReason || '—',
    'مُنشئ التقرير': r.createdByName,
    'المعتمد بواسطة': r.approvedByName || '—',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'تقارير التقييم');
  XLSX.writeFile(wb, fileName);
}

export function exportDashboardToExcel(
  departmentRows: DashboardData['departmentRows'],
  fileName = 'ملخص_أداء_الأقسام_المذاق_اليمني.xlsx'
): void {
  const rows = departmentRows.map((d) => ({
    'اسم القسم': d.departmentName,
    'المشرف المسؤول': d.supervisorName,
    'عدد التقييمات': d.evaluationsCount,
    'التقارير المعتمدة': d.approvedCount,
    'متوسط الأداء (من 10)': d.averageScore ?? '—',
    'النسبة المئوية (%)': d.averagePercentage !== null ? `${d.averagePercentage}%` : '—',
    'مستوى الأداء': d.ratingLabel || 'بدون تقييم',
    'آخر تاريخ تقييم': d.lastEvaluationDate || '—',
    'أبرز الملاحظات': d.topHighlightNote || '—',
    'الإجراءات المفتوحة': d.openCorrectiveActions,
    'الإجراءات المتأخرة': d.overdueCorrectiveActions,
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'ملخص الأقسام');
  XLSX.writeFile(wb, fileName);
}

export const TEMP_CATEGORY_AR: Record<string, string> = {
  chiller: 'ثلاجة تبريد',
  freezer: 'فريزر تجميد',
  hot_holding: 'حفظ ساخن / سخان',
  cooking: 'طهي / تسخين',
  prep_area: 'منطقة تحضير',
  other: 'أخرى',
};

export const HYGIENE_CATEGORY_AR: Record<string, string> = {
  surfaces_equipment: 'الأسطح ومعدات العمل',
  floors_utensils: 'الأرضيات والأدوات',
  staff_ppe: 'نظافة الموظفين والزي الوقائي',
  equipment_prep_area: 'حالة الأجهزة ومناطق التحضير',
};

export const HYGIENE_OVERALL_AR: Record<string, string> = {
  compliant: 'مطابق',
  needs_followup: 'يحتاج متابعة',
  non_compliant: 'غير مطابق',
};

export const QUALITY_ITEM_AR: Record<string, string> = {
  pass: 'مطابق',
  attention: 'يحتاج متابعة',
  fail: 'غير مطابق',
};

export const QUALITY_OVERALL_AR: Record<string, string> = {
  pass: 'مطابق للمواصفات',
  needs_action: 'يحتاج معالجة',
  fail: 'غير مطابق',
};

export const VIOLATION_SEVERITY_AR: Record<string, string> = {
  low: 'منخفضة',
  medium: 'متوسطة',
  high: 'عالية',
  critical: 'حرجة',
};

export const VIOLATION_STATUS_AR: Record<string, string> = {
  open: 'مفتوحة',
  in_progress: 'قيد المعالجة',
  pending_reinspection: 'بانتظار إعادة الفحص',
  closed: 'مغلقة ومعتمدة',
};

export const REINSPECTION_RESULT_AR: Record<string, string> = {
  passed: 'ناجح (مطابق)',
  partial: 'تحسن جزئي',
  failed: 'فشل (غير مطابق)',
};

export function exportFoodSafetyDashboardToExcel(
  rowsData: Array<{
    departmentName: string;
    expectedDailyTempChecks: number;
    completedTodayTempChecks: number;
    overdueTempChecks: number;
    tempLogsCount: number;
    outOfRangeTempCount: number;
    hygieneInspectionsCount: number;
    productQualityChecksCount: number;
    openViolationsCount: number;
    pendingReinspectionCount: number;
    closedViolationsCount: number;
    compliancePercentage: number | null;
    needsFollowup: boolean;
  }>,
  fileName = 'تقرير_سلامة_الغذاء_والجودة.xlsx'
): void {
  const rows = rowsData.map((d) => ({
    'القسم': d.departmentName,
    'فحوصات الحرارة المتوقعة اليوم': d.expectedDailyTempChecks,
    'فحوصات الحرارة المنجزة اليوم': d.completedTodayTempChecks,
    'فحوصات الحرارة المتأخرة': d.overdueTempChecks,
    'إجمالي قراءات الحرارة': d.tempLogsCount,
    'قراءات خارج النطاق': d.outOfRangeTempCount,
    'فحوصات النظافة': d.hygieneInspectionsCount,
    'فحوصات جودة المنتجات': d.productQualityChecksCount,
    'المخالفات المفتوحة': d.openViolationsCount,
    'بانتظار إعادة الفحص': d.pendingReinspectionCount,
    'المخالفات المغلقة': d.closedViolationsCount,
    'نسبة الالتزام (%)': d.compliancePercentage !== null ? `${d.compliancePercentage}%` : '—',
    'الحالة': d.needsFollowup ? 'يحتاج متابعة' : 'مستقر',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'ملخص سلامة الغذاء');
  XLSX.writeFile(wb, fileName);
}

export function exportTemperatureLogsToExcel(
  logs: Array<{
    inspectionDate: string;
    inspectionTime: string;
    departmentName: string;
    checkpointName: string;
    checkpointCategory: string;
    recordedValue: number;
    unit: string;
    minLimitSnapshot: number | null;
    maxLimitSnapshot: number | null;
    rangeStatus: string;
    responsiblePerson: string;
    notes: string;
  }>,
  fileName = 'سجل_درجات_الحرارة.xlsx'
): void {
  const rows = logs.map((l) => ({
    'التاريخ': l.inspectionDate,
    'الوقت': l.inspectionTime,
    'القسم': l.departmentName,
    'نقطة القياس': l.checkpointName,
    'التصنيف': TEMP_CATEGORY_AR[l.checkpointCategory] || l.checkpointCategory,
    'الدرجة المسجلة': `${l.recordedValue} ${l.unit}`,
    'الحد الأدنى وقت القياس': l.minLimitSnapshot !== null ? l.minLimitSnapshot : 'غير مضبوط بعد',
    'الحد الأقصى وقت القياس': l.maxLimitSnapshot !== null ? l.maxLimitSnapshot : 'غير مضبوط بعد',
    'حالة النطاق':
      l.rangeStatus === 'unconfigured'
        ? 'غير مضبوط بعد'
        : l.rangeStatus === 'out_of_range'
        ? 'خارج النطاق'
        : 'ضمن النطاق',
    'المسؤول': l.responsiblePerson,
    'الملاحظات': l.notes || '',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'درجات الحرارة');
  XLSX.writeFile(wb, fileName);
}

export function exportHygieneInspectionsToExcel(
  inspections: Array<{
    inspectionCode: string;
    inspectionDate: string;
    inspectionTime: string;
    departmentName: string;
    inspectorName: string;
    overallResult: string;
    failedCount?: number;
    attentionCount?: number;
    notes: string;
  }>,
  fileName = 'سجل_فحوصات_النظافة.xlsx'
): void {
  const rows = inspections.map((i) => ({
    'رمز الفحص': i.inspectionCode,
    'التاريخ': i.inspectionDate,
    'الوقت': i.inspectionTime,
    'القسم': i.departmentName,
    'المفتش': i.inspectorName,
    'النتيجة العامة': HYGIENE_OVERALL_AR[i.overallResult] || i.overallResult,
    'بنود غير مطابقة': i.failedCount ?? 0,
    'بنود تحتاج متابعة': i.attentionCount ?? 0,
    'الملاحظات': i.notes || '',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'فحوصات النظافة');
  XLSX.writeFile(wb, fileName);
}

export function exportProductQualityChecksToExcel(
  checks: Array<{
    checkCode: string;
    checkDate: string;
    checkTime: string;
    departmentName: string;
    productName: string;
    recipeAdherence: string;
    tasteConsistency: string;
    donenessPresentation: string;
    specCompliance: string;
    overallResult: string;
    requiredAction: string;
    checkedByName: string;
    notes: string;
  }>,
  fileName = 'سجل_جودة_المنتجات.xlsx'
): void {
  const rows = checks.map((c) => ({
    'رمز الفحص': c.checkCode,
    'التاريخ': c.checkDate,
    'الوقت': c.checkTime,
    'القسم': c.departmentName,
    'المنتج': c.productName,
    'الالتزام بالوصفة': QUALITY_ITEM_AR[c.recipeAdherence] || c.recipeAdherence,
    'ثبات الطعم والجودة': QUALITY_ITEM_AR[c.tasteConsistency] || c.tasteConsistency,
    'النضج والعرض': QUALITY_ITEM_AR[c.donenessPresentation] || c.donenessPresentation,
    'مطابقة المواصفات': QUALITY_ITEM_AR[c.specCompliance] || c.specCompliance,
    'النتيجة العامة': QUALITY_OVERALL_AR[c.overallResult] || c.overallResult,
    'الإجراء المطلوب': c.requiredAction || '',
    'المُفحِص': c.checkedByName,
    'الملاحظات': c.notes || '',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'جودة المنتجات');
  XLSX.writeFile(wb, fileName);
}

export function exportFoodSafetyViolationsToExcel(
  violations: Array<{
    violationCode: string;
    violationDate: string;
    departmentName: string;
    title: string;
    severity: string;
    status: string;
    correctiveActionCode: string | null;
    reinspectionDate: string | null;
    reinspectionResult: string | null;
    verifiedByName: string;
    description: string;
  }>,
  fileName = 'سجل_مخالفات_سلامة_الغذاء.xlsx'
): void {
  const rows = violations.map((v) => ({
    'رمز المخالفة': v.violationCode,
    'التاريخ': v.violationDate,
    'القسم': v.departmentName,
    'عنوان المخالفة': v.title,
    'درجة الخطورة': VIOLATION_SEVERITY_AR[v.severity] || v.severity,
    'الحالة': VIOLATION_STATUS_AR[v.status] || v.status,
    'الإجراء التصحيحي المرتبط': v.correctiveActionCode || '—',
    'تاريخ إعادة الفحص': v.reinspectionDate || '—',
    'نتيجة إعادة الفحص': v.reinspectionResult
      ? REINSPECTION_RESULT_AR[v.reinspectionResult] || v.reinspectionResult
      : '—',
    'مُعتمد الإغلاق / التحقق': v.verifiedByName || '—',
    'الوصف': v.description || '',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'مخالفات سلامة الغذاء');
  XLSX.writeFile(wb, fileName);
}

