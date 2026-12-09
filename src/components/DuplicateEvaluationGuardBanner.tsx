import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import type { ShiftType } from '../../shared/types';
import { apiRequest } from '../lib/api';

export interface DuplicateReportInfo {
  id: number;
  reportNumber: string;
  evaluationDate: string;
  shift: ShiftType;
  supervisorName?: string;
  evaluationTime?: string;
}

interface DuplicateEvaluationGuardBannerProps {
  departmentId?: number | null;
  evaluationDate: string;
  shift: ShiftType;
  editingReportId?: number | null;
  submitError?: string | null;
  submittedDuplicateInfo?: DuplicateReportInfo | null;
  suppressBanner?: boolean;
  onDuplicateStatusChange?: (isDuplicate: boolean, existingReport: DuplicateReportInfo | null) => void;
}

interface CheckDuplicateResponse {
  duplicate?: boolean;
  existingReport?: DuplicateReportInfo | null;
}

export const DuplicateEvaluationGuardBanner: React.FC<DuplicateEvaluationGuardBannerProps> = ({
  departmentId,
  evaluationDate,
  shift,
  editingReportId,
  submitError,
  submittedDuplicateInfo,
  suppressBanner = false,
  onDuplicateStatusChange,
}) => {
  const [detectedReport, setDetectedReport] = useState<DuplicateReportInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const statusCallbackRef = useRef(onDuplicateStatusChange);
  statusCallbackRef.current = onDuplicateStatusChange;

  useEffect(() => {
    let cancelled = false;

    if (!departmentId || !evaluationDate) {
      setDetectedReport(null);
      statusCallbackRef.current?.(false, null);
      return;
    }

    const checkDuplicate = async () => {
      setChecking(true);
      try {
        const params = new URLSearchParams({
          departmentId: String(departmentId),
          evaluationDate,
          shift,
        });
        if (editingReportId) {
          params.set('excludeReportId', String(editingReportId));
        }

        const res = await apiRequest<CheckDuplicateResponse>(
          `/api/reports/check-duplicate?${params.toString()}`
        );

        if (cancelled) return;

        const found = Boolean(res?.duplicate && res?.existingReport);
        const info = found ? (res.existingReport as DuplicateReportInfo) : null;
        setDetectedReport(info);
        statusCallbackRef.current?.(found, info);
      } catch {
        if (cancelled) return;
        // في حال عدم توفر نقطة الفحص أو العمل دون اتصال، لا نعطّل النموذج استباقياً
        setDetectedReport(null);
        statusCallbackRef.current?.(false, null);
      } finally {
        if (!cancelled) {
          setChecking(false);
        }
      }
    };

    checkDuplicate();

    return () => {
      cancelled = true;
    };
  }, [departmentId, evaluationDate, shift, editingReportId]);

  const activeDuplicate = submittedDuplicateInfo || detectedReport;
  const shouldShow = !suppressBanner && Boolean(submitError || activeDuplicate);

  if (!shouldShow) {
    return null;
  }

  const shiftLabel = 'وردية واحدة';

  return (
    <div
      role="alert"
      className="rounded-xl border border-[#9E1B2B]/40 bg-[#FDEEEF] p-4 text-[#9E1B2B] shadow-xs space-y-2"
    >
      <div className="flex items-start gap-2.5">
        {submittedDuplicateInfo || submitError ? (
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-[#9E1B2B]" />
        ) : (
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#9E1B2B]" />
        )}
        <div className="space-y-1 text-xs">
          <div className="font-bold text-sm">
            {submitError || 'لقد تم التقييم سابقاً'}
          </div>
          <p className="text-[#7F1422] leading-relaxed">
            تم تسجيل تقييم مرسل مسبقاً لهذا القسم في تاريخ{' '}
            <span className="font-mono-num font-bold">{activeDuplicate?.evaluationDate || evaluationDate}</span>{' '}
            (<span className="font-bold">{shiftLabel}</span>). لا يمكن إرسال أكثر من تقييم واحد لنفس القسم في نفس اليوم.
          </p>

          {activeDuplicate && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-[#5A0E18]">
              {activeDuplicate.reportNumber && (
                <span>
                  رقم التقرير السابق:{' '}
                  <strong className="font-mono-num">{activeDuplicate.reportNumber}</strong>
                </span>
              )}
              {activeDuplicate.supervisorName && (
                <span>
                  بواسطة: <strong>{activeDuplicate.supervisorName}</strong>
                </span>
              )}
              {activeDuplicate.evaluationTime && (
                <span>
                  الوقت: <strong className="font-mono-num">{activeDuplicate.evaluationTime}</strong>
                </span>
              )}
            </div>
          )}

          {checking && (
            <div className="text-[11px] text-[#7F1422]">جاري التحقق من سجل الوردية...</div>
          )}
        </div>
      </div>
    </div>
  );
};
