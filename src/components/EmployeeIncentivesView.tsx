import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Department,
  EmployeeIncentiveRecord,
  IncentiveWorkflowStatus,
} from '../../shared/types';
import { apiRequest } from '../lib/api';

interface EmployeeIncentivesViewProps {
  user: AuthUser;
}

const WORKFLOW_META: Record<
  IncentiveWorkflowStatus,
  { label: string; badgeClass: string }
> = {
  pending_nomination: {
    label: 'بانتظار الترشيح',
    badgeClass: 'bg-[#FAF3E3] text-[#6B4B3A] border-[#DFC086]',
  },
  nominated_by_production: {
    label: 'مرشح من مسؤول الإنتاج (بانتظار HR)',
    badgeClass: 'bg-blue-50 text-blue-900 border-blue-200',
  },
  hr_approved: {
    label: 'تمت مراجعة الموارد البشرية (بانتظار المدير)',
    badgeClass: 'bg-teal-50 text-teal-900 border-teal-200',
  },
  hr_returned: {
    label: 'معاد من الموارد البشرية للمراجعة',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  final_approved: {
    label: 'معتمد نهائيًا من مدير النظام',
    badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  },
  final_rejected: {
    label: 'مرفوض نهائيًا',
    badgeClass: 'bg-red-50 text-red-900 border-red-200',
  },
};

export const EmployeeIncentivesView: React.FC<EmployeeIncentivesViewProps> = ({ user }) => {
  const canNominate = user.role === 'production_manager' || user.role === 'admin';
  const canHrReview = user.role === 'hr' || user.role === 'admin';
  const canFinalApprove = user.role === 'admin';

  const [monthKey, setMonthKey] = useState(() => new Date().toISOString().slice(0, 7));
  const [departmentId, setDepartmentId] = useState('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [departments, setDepartments] = useState<Department[]>([]);
  const [records, setRecords] = useState<EmployeeIncentiveRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [nominatingRecord, setNominatingRecord] = useState<EmployeeIncentiveRecord | null>(null);
  const [nomRecommendation, setNomRecommendation] = useState('');
  const [nomAmount, setNomAmount] = useState('');

  const [hrRecord, setHrRecord] = useState<EmployeeIncentiveRecord | null>(null);
  const [hrDecision, setHrDecision] = useState<'verified' | 'returned'>('verified');
  const [hrNotes, setHrNotes] = useState('');

  const [finalRecord, setFinalRecord] = useState<EmployeeIncentiveRecord | null>(null);
  const [finalDecision, setFinalDecision] = useState<'approved' | 'rejected'>('approved');
  const [finalNotes, setFinalNotes] = useState('');
  const [finalAmount, setFinalAmount] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ month: monthKey, departmentId });
      const [incRes, deptRes] = await Promise.all([
        apiRequest<{ records: EmployeeIncentiveRecord[] }>(
          `/api/employee-incentives?${q.toString()}`
        ),
        apiRequest<{ departments: Department[] }>('/api/departments'),
      ]);
      setRecords(Array.isArray(incRes?.records) ? incRes.records : []);
      setDepartments(Array.isArray(deptRes?.departments) ? deptRes.departments : []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل كشف ترشيح الحوافز');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [monthKey, departmentId]);

  const notify = (msg: string) => {
    setError(null);
    setMessage(msg);
    setTimeout(() => setMessage(null), 4500);
  };

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (statusFilter !== 'all' && r.workflowStatus !== statusFilter) return false;
      return true;
    });
  }, [records, statusFilter]);

  const stats = useMemo(() => {
    return {
      total: records.length,
      nominated: records.filter((r) => r.workflowStatus === 'nominated_by_production').length,
      hrApproved: records.filter((r) => r.workflowStatus === 'hr_approved').length,
      finalApproved: records.filter((r) => r.workflowStatus === 'final_approved').length,
    };
  }, [records]);

  const handleNominateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nominatingRecord) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/api/employee-incentives/${nominatingRecord.employeeId}/nominate`, {
        method: 'POST',
        body: JSON.stringify({
          monthKey,
          productionRecommendation: nomRecommendation.trim(),
          suggestedAmount: nomAmount.trim() ? Number(nomAmount) : null,
        }),
      });
      setNominatingRecord(null);
      setNomRecommendation('');
      setNomAmount('');
      await loadData();
      notify(`تم ترشيح ${nominatingRecord.employeeName} وإرسال الملف لمراجعة الموارد البشرية`);
    } catch (err: any) {
      setError(err?.message || 'تعذر تسجيل الترشيح');
    } finally {
      setSubmitting(false);
    }
  };

  const handleHrReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hrRecord?.id) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/api/employee-incentives/${hrRecord.id}/hr-review`, {
        method: 'POST',
        body: JSON.stringify({
          decision: hrDecision,
          hrNotes: hrNotes.trim(),
        }),
      });
      setHrRecord(null);
      setHrNotes('');
      await loadData();
      notify('تم حفظ مراجعة الموارد البشرية وتحديث مسار الاعتماد');
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ قرار الموارد البشرية');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFinalDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!finalRecord?.id) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/api/employee-incentives/${finalRecord.id}/final-decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision: finalDecision,
          finalDecisionNotes: finalNotes.trim(),
          suggestedAmount: finalAmount.trim() ? Number(finalAmount) : null,
        }),
      });
      setFinalRecord(null);
      setFinalNotes('');
      setFinalAmount('');
      await loadData();
      notify(
        finalDecision === 'approved'
          ? `تم الاعتماد النهائي لحافز الموظف ${finalRecord.employeeName}`
          : `تم تسجيل قرار الرفض النهائي للموظف ${finalRecord.employeeName}`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ القرار النهائي');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10] flex items-center gap-2">
            <Award className="w-6 h-6 text-[#8E1422]" />
            <span>ترشيح الموظفين للحوافز</span>
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            مسار اعتماد متعدد المراحل: ترشيح مسؤول الإنتاج ← مراجعة الموارد البشرية ← الاعتماد
            النهائي لمدير النظام
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="rounded-xl border border-[#D8CBB3] bg-[#FFFDF7] px-3 py-2 font-mono-num font-bold text-[#3A1214]"
          />
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="rounded-xl border border-[#D8CBB3] bg-[#FFFDF7] px-3 py-2 font-semibold text-[#3A1214]"
          >
            <option value="all">جميع الأقسام</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-[#D8CBB3] bg-[#FFFDF7] px-3 py-2 font-semibold text-[#3A1214]"
          >
            <option value="all">جميع مراحل الاعتماد</option>
            <option value="pending_nomination">بانتظار الترشيح</option>
            <option value="nominated_by_production">بانتظار الموارد البشرية</option>
            <option value="hr_approved">بانتظار الاعتماد النهائي</option>
            <option value="final_approved">معتمد نهائيًا</option>
            <option value="final_rejected">مرفوض نهائيًا</option>
          </select>
        </div>
      </div>

      {/* Governance Notice */}
      <div className="rounded-xl border border-[#E2B24E] bg-[#FAF3E3] px-4 py-3 text-xs font-semibold text-[#4A200D] flex items-center gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#8E1422] shrink-0" />
        <span>
          لا يُصرف أي حافز تلقائيًا اعتمادًا على الدرجة وحدها؛ يلزم مراجعة انتظام الحضور وتوصية
          مسؤول الإنتاج وتدقيق الموارد البشرية قبل القرار النهائي من مدير النظام.
        </span>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-[#FFFDF7] rounded-xl border border-[#E6C78B] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">الموظفون في الكشف</div>
          <div className="text-2xl font-extrabold font-mono-num text-[#3A1214] mt-1">
            {stats.total}
          </div>
        </div>
        <div className="bg-[#FFFDF7] rounded-xl border border-blue-200 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-blue-800">بانتظار الموارد البشرية</div>
          <div className="text-2xl font-extrabold font-mono-num text-blue-900 mt-1">
            {stats.nominated}
          </div>
        </div>
        <div className="bg-[#FFFDF7] rounded-xl border border-teal-200 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-teal-800">بانتظار الاعتماد النهائي</div>
          <div className="text-2xl font-extrabold font-mono-num text-teal-900 mt-1">
            {stats.hrApproved}
          </div>
        </div>
        <div className="bg-[#FFFDF7] rounded-xl border border-emerald-200 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-emerald-800">المعتمدون نهائيًا</div>
          <div className="text-2xl font-extrabold font-mono-num text-emerald-900 mt-1">
            {stats.finalApproved}
          </div>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-800">
          {error}
        </div>
      )}

      {/* Incentives Table */}
      <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#FAF3E3] text-[#4A200D] border-b border-[#E6C78B]">
              <tr>
                <th className="py-3 px-3.5">الموظف</th>
                <th className="py-3 px-3.5">القسم والمشرف</th>
                <th className="py-3 px-3.5">أيام التقييم والحضور</th>
                <th className="py-3 px-3.5">متوسط الشهر</th>
                <th className="py-3 px-3.5">ملاحظات وتوصيات</th>
                <th className="py-3 px-3.5">حالة الاعتماد</th>
                <th className="py-3 px-3.5 text-center">إجراء المرحلة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE0]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#6B4B3A]">
                    جاري تحميل كشوف ترشيح الحوافز...
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#6B4B3A]">
                    لا توجد بيانات موظفين متاحة لهذا الشهر
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => {
                  const wf = WORKFLOW_META[rec.workflowStatus] || WORKFLOW_META.pending_nomination;
                  return (
                    <tr key={rec.employeeId} className="hover:bg-[#FAF7F0]/60">
                      <td className="py-3 px-3.5">
                        <div className="font-bold text-[#3A1214]">{rec.employeeName}</div>
                        <div className="text-[10px] font-mono-num text-[#6B4B3A]">
                          {rec.employeeCode} · {rec.fixedShift}
                        </div>
                      </td>

                      <td className="py-3 px-3.5">
                        <div className="font-semibold text-[#4A200D]">{rec.departmentName}</div>
                        <div className="text-[11px] text-[#6B4B3A]">{rec.supervisorName}</div>
                      </td>

                      <td className="py-3 px-3.5 font-mono-num text-[11px]">
                        <div className="font-bold text-[#3A1214]">
                          {rec.evaluatedDaysCount} يوم تقييم
                        </div>
                        <div className="text-[#6B4B3A]">
                          {rec.presentDaysCount} حضور · {rec.absentDaysCount} غياب ·{' '}
                          {rec.leaveDaysCount} إجازة
                        </div>
                      </td>

                      <td className="py-3 px-3.5 font-mono-num">
                        {rec.monthlyAveragePercentage !== null ? (
                          <div>
                            <span className="text-sm font-extrabold text-[#8E1422]">
                              {rec.monthlyAveragePercentage}%
                            </span>{' '}
                            <span className="text-[11px] text-[#6B4B3A]">
                              ({rec.monthlyAveragePoints}/6)
                            </span>
                            {rec.ratingLabel && (
                              <div className="text-[10px] font-bold text-[#4A200D]">
                                {rec.ratingLabel}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#6B4B3A]">بدون تقييمات</span>
                        )}
                      </td>

                      <td className="py-3 px-3.5 max-w-xs space-y-1 text-[11px]">
                        {rec.supervisorNotesSummary && (
                          <div className="text-[#5E3A24]">
                            <strong>المشرف:</strong> {rec.supervisorNotesSummary}
                          </div>
                        )}
                        {rec.productionRecommendation && (
                          <div className="text-blue-900">
                            <strong>توصية الإنتاج:</strong> {rec.productionRecommendation}
                            {rec.suggestedAmount ? ` (${rec.suggestedAmount})` : ''}
                          </div>
                        )}
                        {rec.hrNotes && (
                          <div className="text-teal-900">
                            <strong>ملاحظة HR:</strong> {rec.hrNotes}
                          </div>
                        )}
                        {rec.finalDecisionNotes && (
                          <div className="text-emerald-900">
                            <strong>قرار المدير:</strong> {rec.finalDecisionNotes}
                          </div>
                        )}
                        {!rec.supervisorNotesSummary &&
                          !rec.productionRecommendation &&
                          !rec.hrNotes &&
                          !rec.finalDecisionNotes && <span className="text-[#6B4B3A]">—</span>}
                      </td>

                      <td className="py-3 px-3.5">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${wf.badgeClass}`}
                        >
                          {wf.label}
                        </span>
                      </td>

                      <td className="py-3 px-3.5 text-center">
                        <div className="flex flex-col items-center gap-1.5">
                          {canNominate &&
                            (rec.workflowStatus === 'pending_nomination' ||
                              rec.workflowStatus === 'hr_returned') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNominatingRecord(rec);
                                  setNomRecommendation(rec.productionRecommendation || '');
                                  setNomAmount(
                                    rec.suggestedAmount !== null ? String(rec.suggestedAmount) : ''
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#8E1422] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#6E0D18]"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-[#F7D070]" />
                                <span>
                                  {rec.workflowStatus === 'hr_returned'
                                    ? 'إعادة الترشيح'
                                    : 'ترشيح للحافز'}
                                </span>
                              </button>
                            )}

                          {canHrReview &&
                            rec.id !== null &&
                            (rec.workflowStatus === 'nominated_by_production' ||
                              rec.workflowStatus === 'hr_returned') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setHrRecord(rec);
                                  setHrDecision('verified');
                                  setHrNotes(rec.hrNotes || '');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>مراجعة HR</span>
                              </button>
                            )}

                          {canFinalApprove &&
                            rec.id !== null &&
                            rec.workflowStatus === 'hr_approved' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFinalRecord(rec);
                                  setFinalDecision('approved');
                                  setFinalNotes('');
                                  setFinalAmount(
                                    rec.suggestedAmount !== null ? String(rec.suggestedAmount) : ''
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>الاعتماد النهائي</span>
                              </button>
                            )}

                          {(rec.workflowStatus === 'final_approved' ||
                            rec.workflowStatus === 'final_rejected') && (
                            <span className="text-[11px] font-semibold text-[#6B4B3A] inline-flex items-center gap-1">
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              <span>منتهي</span>
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stage 1 Modal: Production Manager Nomination */}
      {nominatingRecord && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleNominateSubmit}
            className="w-full max-w-md bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#EFE0C0] pb-3">
              <h3 className="text-sm font-extrabold text-[#3A1214]">
                ترشيح للحافز — {nominatingRecord.employeeName}
              </h3>
              <button
                type="button"
                onClick={() => setNominatingRecord(null)}
                className="p-1 text-[#6B4B3A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs space-y-3">
              <div className="rounded-xl bg-[#FAF3E3] border border-[#E6C78B] p-3">
                متوسط الشهر: <strong>{nominatingRecord.monthlyAveragePercentage ?? '—'}%</strong> ·
                أيام التقييم: <strong>{nominatingRecord.evaluatedDaysCount}</strong> · الحضور:{' '}
                <strong>{nominatingRecord.presentDaysCount}</strong>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">
                  توصية مسؤول الإنتاج ومبرر الترشيح *
                </label>
                <textarea
                  rows={3}
                  required
                  value={nomRecommendation}
                  onChange={(e) => setNomRecommendation(e.target.value)}
                  placeholder="التزام واضح، إنجاز متميز، انتظام بالوردية..."
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">
                  مقترح مبلغ الحافز (اختياري)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={nomAmount}
                  onChange={(e) => setNomAmount(e.target.value)}
                  placeholder="مثال: 15000"
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNominatingRecord(null)}
                className="rounded-xl border border-[#D8CBB3] px-4 py-2 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-[#8E1422] px-5 py-2 text-xs font-extrabold text-white disabled:opacity-60"
              >
                {submitting ? 'جاري الإرسال...' : 'إرسال للموارد البشرية'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stage 2 Modal: HR Review */}
      {hrRecord && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleHrReviewSubmit}
            className="w-full max-w-md bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#EFE0C0] pb-3">
              <h3 className="text-sm font-extrabold text-[#3A1214]">
                مراجعة الموارد البشرية — {hrRecord.employeeName}
              </h3>
              <button
                type="button"
                onClick={() => setHrRecord(null)}
                className="p-1 text-[#6B4B3A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs space-y-3">
              <div className="rounded-xl bg-[#FAF3E3] border border-[#E6C78B] p-3 space-y-1">
                <div>
                  الحضور: <strong>{hrRecord.presentDaysCount}</strong> · الغياب:{' '}
                  <strong>{hrRecord.absentDaysCount}</strong> · الإجازات:{' '}
                  <strong>{hrRecord.leaveDaysCount}</strong>
                </div>
                <div>توصية الإنتاج: {hrRecord.productionRecommendation}</div>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">قرار التدقيق</label>
                <select
                  value={hrDecision}
                  onChange={(e) => setHrDecision(e.target.value as 'verified' | 'returned')}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  <option value="verified">مطابق ومعتمد للرفع للاعتماد النهائي</option>
                  <option value="returned">إعادة الترشيح لمسؤول الإنتاج للمراجعة</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">
                  ملاحظات الموارد البشرية {hrDecision === 'returned' ? '*' : ''}
                </label>
                <textarea
                  rows={3}
                  required={hrDecision === 'returned'}
                  value={hrNotes}
                  onChange={(e) => setHrNotes(e.target.value)}
                  placeholder="التحقق من ملف الموظف وسجل الحضور والإجازات..."
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setHrRecord(null)}
                className="rounded-xl border border-[#D8CBB3] px-4 py-2 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-teal-700 px-5 py-2 text-xs font-extrabold text-white disabled:opacity-60"
              >
                {submitting ? 'جاري الحفظ...' : 'حفظ مراجعة الموارد البشرية'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stage 3 Modal: Admin Final Decision */}
      {finalRecord && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleFinalDecisionSubmit}
            className="w-full max-w-md bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#EFE0C0] pb-3">
              <h3 className="text-sm font-extrabold text-[#3A1214]">
                القرار النهائي للحافز — {finalRecord.employeeName}
              </h3>
              <button
                type="button"
                onClick={() => setFinalRecord(null)}
                className="p-1 text-[#6B4B3A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs space-y-3">
              <div className="rounded-xl bg-[#FAF3E3] border border-[#E6C78B] p-3 space-y-1">
                <div>توصية الإنتاج: {finalRecord.productionRecommendation}</div>
                {finalRecord.hrNotes && <div>ملاحظة HR: {finalRecord.hrNotes}</div>}
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">القرار النهائي</label>
                <select
                  value={finalDecision}
                  onChange={(e) => setFinalDecision(e.target.value as 'approved' | 'rejected')}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  <option value="approved">اعتماد صرف الحافز نهائيًا</option>
                  <option value="rejected">رفض الحافز</option>
                </select>
              </div>
              {finalDecision === 'approved' && (
                <div>
                  <label className="block font-bold text-[#4A200D] mb-1">المبلغ المعتمد</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={finalAmount}
                    onChange={(e) => setFinalAmount(e.target.value)}
                    className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num"
                  />
                </div>
              )}
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">
                  ملاحظات القرار النهائي {finalDecision === 'rejected' ? '*' : ''}
                </label>
                <textarea
                  rows={3}
                  required={finalDecision === 'rejected'}
                  value={finalNotes}
                  onChange={(e) => setFinalNotes(e.target.value)}
                  placeholder="توجيهات الاعتماد النهائي أو مبرر الرفض..."
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFinalRecord(null)}
                className="rounded-xl border border-[#D8CBB3] px-4 py-2 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-emerald-700 px-5 py-2 text-xs font-extrabold text-white disabled:opacity-60"
              >
                {submitting ? 'جاري التنفيذ...' : 'اعتماد القرار النهائي'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
