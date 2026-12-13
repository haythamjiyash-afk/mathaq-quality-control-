import React from 'react';
import { Printer, X } from 'lucide-react';
import type { EvaluationReport } from '../../shared/types';
import { SHIFT_AR, STATUS_AR } from '../lib/exportUtils';
import { BrandLogo } from './BrandLogo';
import { RatingLabel } from './ScoreBadge';

export const PrintReportModal: React.FC<{
  report: EvaluationReport;
  onClose: () => void;
}> = ({ report, onClose }) => {
  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm overflow-y-auto p-3 sm:p-6 print:static print:bg-white print:p-0">
      <div className="max-w-4xl mx-auto bg-white rounded-2xl border border-[#E6DCC8] shadow-2xl overflow-hidden print:shadow-none print:border-0 print:rounded-none">
        {/* Action Bar */}
        <div className="no-print flex items-center justify-between px-6 py-4 bg-[#FAF7F0] border-b border-[#E6DCC8]">
          <h3 className="text-base font-bold font-display text-[#3B1E10]">
            معاينة وطباعة تقرير التقييم ({report.reportNumber})
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-2 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] min-h-[40px]"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / حفظ كـ PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-[#6B4B3A] hover:bg-[#E6DCC8]/50 min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Document Body */}
        <div className="p-6 sm:p-8 space-y-6 text-[#2A150B]">
          {/* Header with Official Brand Logo */}
          <div className="flex items-start justify-between border-b-2 border-[#9E1B2B] pb-4">
            <BrandLogo size="md" variant="light" />
            <div className="text-left text-xs space-y-1">
              <div className="font-mono-num font-bold text-sm text-[#4A200D]">
                {report.reportNumber}
              </div>
              <div className="text-[#6B4B3A]">
                الحالة: <strong className="text-[#2A150B]">{STATUS_AR[report.status] || report.status}</strong>
              </div>
            </div>
          </div>

          {/* Metadata Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 bg-[#FAF7F0] p-4 rounded-xl border border-[#E6DCC8] text-xs">
            <div>
              <span className="text-[#6B4B3A] block">القسم التشغيلي</span>
              <span className="font-bold text-[#2A150B] text-sm">{report.departmentName}</span>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">المشرف المسؤول</span>
              <span className="font-semibold text-[#2A150B]">{report.supervisorName}</span>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">التاريخ والوقت</span>
              <span className="font-mono-num font-semibold text-[#2A150B]">
                {report.evaluationDate} · {report.evaluationTime}
              </span>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">الوردية</span>
              <span className="font-semibold text-[#2A150B]">
                {SHIFT_AR[report.shift] || report.shift}
              </span>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">مُعد التقرير</span>
              <span className="font-semibold text-[#2A150B]">{report.createdByName}</span>
            </div>
            <div>
              <span className="text-[#6B4B3A] block">المعتمد بواسطة</span>
              <span className="font-semibold text-[#2A150B]">
                {report.approvedByName || '—'}
                {report.approvalMethod === 'auto'
                  ? ' (تلقائي)'
                  : report.approvalMethod === 'manual'
                    ? ' (يدوي)'
                    : ''}
              </span>
              {report.approvedAt && (
                <span className="block font-mono-num text-[10px] text-[#6B4B3A] mt-0.5">
                  {String(report.approvedAt).replace('T', ' ').slice(0, 16)}
                </span>
              )}
            </div>
          </div>

          {report.reviewReason && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <strong>سبب المراجعة / الرفض:</strong> {report.reviewReason}
            </div>
          )}

          {/* Calculated Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="border border-[#E6DCC8] rounded-xl p-3.5">
              <span className="text-xs text-[#6B4B3A] block">متوسط المعايير (÷ 9)</span>
              <span className="font-mono-num text-xl font-bold text-[#2A150B]">
                {report.criteriaAverage !== null ? `${report.criteriaAverage.toFixed(2)} / 10` : '—'}
              </span>
            </div>
            <div className="border border-[#E6DCC8] rounded-xl p-3.5">
              <span className="text-xs text-[#6B4B3A] block">الانضباط وتحمل المسؤولية</span>
              <span className="font-mono-num text-xl font-bold text-[#2A150B]">
                {report.disciplineScore !== null ? `${report.disciplineScore.toFixed(2)} / 10` : '—'}
              </span>
            </div>
            <div className="border border-[#C88A1E]/50 rounded-xl p-3.5 bg-[#FDF6E7]">
              <span className="text-xs text-[#4A200D] block">متوسط الأداء العام</span>
              <span className="font-mono-num text-xl font-bold text-[#9E1B2B]">
                {report.overallScore !== null
                  ? `${report.overallScore.toFixed(2)} / 10 (${report.overallPercentage?.toFixed(1)}%)`
                  : '—'}
              </span>
            </div>
            <div className="border border-[#E6DCC8] rounded-xl p-3.5 flex flex-col justify-center">
              <span className="text-xs text-[#6B4B3A] block mb-1">التصنيف</span>
              <div>
                <RatingLabel label={report.ratingLabel} color={report.ratingColor} />
              </div>
            </div>
          </div>

          {/* Criteria Table */}
          <div className="border border-[#E6DCC8] rounded-xl overflow-hidden">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-2.5 px-3 w-10">#</th>
                  <th className="py-2.5 px-3">المعيار التشغيلي</th>
                  <th className="py-2.5 px-3 w-24 text-center">الدرجة (من 10)</th>
                  <th className="py-2.5 px-3">ملاحظة المعيار</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {(report.scores || []).map((s, idx) => (
                  <tr key={s.snapshotCriterionId} className="print-break-inside-avoid">
                    <td className="py-2.5 px-3 font-mono-num text-[#6B4B3A]">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[#2A150B]">{s.title}</div>
                      <div className="text-[11px] text-[#6B4B3A]">{s.description}</div>
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono-num font-bold text-sm text-[#9E1B2B]">
                      {s.score !== null ? s.score : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-[#4A200D]">{s.criterionNote || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Notes & Suggestions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 print-break-inside-avoid">
            <div className="border border-[#E6DCC8] rounded-xl p-4">
              <h4 className="text-xs font-bold text-[#4A200D] mb-1.5">الملاحظات والمشكلات</h4>
              <p className="text-xs text-[#2A150B] whitespace-pre-wrap leading-relaxed">
                {report.notes || 'لا توجد ملاحظات مسجلة.'}
              </p>
            </div>
            <div className="border border-[#E6DCC8] rounded-xl p-4">
              <h4 className="text-xs font-bold text-[#4A200D] mb-1.5">المقترحات التطويرية</h4>
              <p className="text-xs text-[#2A150B] whitespace-pre-wrap leading-relaxed">
                {report.improvementSuggestions || 'لا توجد مقترحات مسجلة.'}
              </p>
            </div>
          </div>

          {/* Attachments */}
          {report.attachments && report.attachments.length > 0 && (
            <div className="space-y-2 print-break-inside-avoid">
              <h4 className="text-xs font-bold text-[#4A200D]">الصور التوثيقية المرفقة</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {report.attachments.map((att, idx) => (
                  <div key={idx} className="border border-[#E6DCC8] rounded-lg overflow-hidden">
                    <img
                      src={att.fileDataUrl}
                      alt={att.fileName}
                      className="w-full h-36 object-cover"
                    />
                    <div className="px-2 py-1 text-[11px] text-[#4A200D] truncate bg-[#FAF7F0]">
                      {att.fileName}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Signatures */}
          <div className="grid grid-cols-3 gap-4 pt-6 border-t border-[#E6DCC8] text-xs text-center print-break-inside-avoid">
            <div>
              <div className="text-[#6B4B3A] mb-6">توقيع المشرف المُقيّم</div>
              <div className="font-semibold text-[#2A150B]">{report.createdByName}</div>
            </div>
            <div>
              <div className="text-[#6B4B3A] mb-6">مراجعة مسؤول الإنتاج</div>
              <div className="font-semibold text-[#2A150B]">{report.updatedByName}</div>
            </div>
            <div>
              <div className="text-[#6B4B3A] mb-6">اعتماد الإدارة</div>
              <div className="font-semibold text-[#2A150B]">{report.approvedByName || 'قيد الانتظار'}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
