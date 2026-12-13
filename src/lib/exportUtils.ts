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
