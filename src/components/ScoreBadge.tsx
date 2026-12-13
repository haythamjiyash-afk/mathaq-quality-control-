import React from 'react';
import { STATUS_AR, ACTION_STATUS_AR } from '../lib/exportUtils';

export function getRatingTextClass(color: string | null): string {
  switch (color) {
    case 'emerald':
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    case 'teal':
      return 'text-teal-700 bg-teal-50 border-teal-200';
    case 'blue':
      return 'text-blue-700 bg-blue-50 border-blue-200';
    case 'amber':
      return 'text-amber-800 bg-amber-50 border-amber-200';
    case 'red':
      return 'text-red-700 bg-red-50 border-red-200';
    default:
      return 'text-[#6B4B3A] bg-[#FAF7F0] border-[#E6DCC8]';
  }
}

export const RatingLabel: React.FC<{
  label: string | null;
  color: string | null;
}> = ({ label, color }) => {
  if (!label) {
    return <span className="text-xs text-[#8E6A52]">بدون تقييم</span>;
  }
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md border whitespace-nowrap ${getRatingTextClass(
        color
      )}`}
    >
      {label}
    </span>
  );
};

export const ReportStatusLabel: React.FC<{ status: string }> = ({ status }) => {
  const label = STATUS_AR[status] || status;
  let cls = 'text-[#4A200D] bg-[#FAF7F0] border-[#E6DCC8]';
  if (status === 'approved') cls = 'text-emerald-800 bg-emerald-50 border-emerald-200';
  else if (status === 'submitted') cls = 'text-[#4A200D] bg-[#FDF6E7] border-[#C88A1E]/40';
  else if (status === 'under_review') cls = 'text-amber-800 bg-amber-50 border-amber-200';
  else if (status === 'needs_corrective_action') cls = 'text-[#9E1B2B] bg-[#FDEEEF] border-[#9E1B2B]/30';
  else if (status === 'rejected') cls = 'text-red-800 bg-red-50 border-red-200';

  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
};

export const ActionStatusLabel: React.FC<{ status: string; isOverdue?: boolean }> = ({
  status,
  isOverdue,
}) => {
  const label = ACTION_STATUS_AR[status] || status;
  let cls = 'text-[#4A200D] bg-[#FAF7F0] border-[#E6DCC8]';
  if (status === 'completed') cls = 'text-emerald-800 bg-emerald-50 border-emerald-200';
  else if (isOverdue || status === 'not_resolved') cls = 'text-[#9E1B2B] bg-[#FDEEEF] border-[#9E1B2B]/30';
  else if (status === 'in_progress') cls = 'text-[#4A200D] bg-[#FDF6E7] border-[#C88A1E]/40';
  else if (status === 'needs_followup') cls = 'text-amber-800 bg-amber-50 border-amber-200';

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap ${cls}`}>
      {isOverdue && status !== 'completed' ? `${label} · متأخر` : label}
    </span>
  );
};
