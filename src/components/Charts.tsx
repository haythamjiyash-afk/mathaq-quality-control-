import React, { useState } from 'react';

interface DeptBarItem {
  departmentId: number;
  departmentName: string;
  averageScore: number | null;
  ratingColor: string | null;
  evaluationsCount: number;
}

function barHexColor(color: string | null): string {
  switch (color) {
    case 'emerald':
      return '#15803D';
    case 'teal':
      return '#C88A1E';
    case 'blue':
      return '#6B2F12';
    case 'amber':
      return '#D97706';
    case 'red':
      return '#9E1B2B';
    default:
      return '#D6C8B0';
  }
}

export const DepartmentBarChart: React.FC<{ items: DeptBarItem[] }> = ({ items }) => {
  const evaluated = items.filter((i) => i.averageScore !== null);

  if (evaluated.length === 0) {
    return (
      <div className="h-64 flex flex-col items-center justify-center text-center px-4 border border-dashed border-[#E6DCC8] rounded-xl bg-[#FAF7F0]/60">
        <p className="text-sm font-semibold text-[#4A200D]">لا توجد تقييمات مرسلة لعرض مقارنة الأقسام</p>
        <p className="text-xs text-[#6B4B3A] mt-1">
          سيظهر الرسم البياني تلقائيًا فور إرسال أول تقييم فعلي لأحد الأقسام
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {evaluated.map((item) => {
        const pct = Math.min(100, Math.max(0, ((item.averageScore ?? 0) / 10) * 100));
        return (
          <div key={item.departmentId} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#2A150B] truncate max-w-[60%]">
                {item.departmentName}
              </span>
              <span className="font-mono-num text-[#4A200D] font-semibold">
                {item.averageScore?.toFixed(2)} / 10 ({pct.toFixed(0)}%) · {item.evaluationsCount} تقييم
              </span>
            </div>
            <div className="w-full h-2.5 bg-[#F2ECE0] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${pct}%`,
                  backgroundColor: barHexColor(item.ratingColor),
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface TrendPoint {
  date: string;
  averageScore: number;
  reportsCount: number;
}

export const PerformanceTrendChart: React.FC<{ points: TrendPoint[] }> = ({ points }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="h-64 flex flex-col items-center justify-center text-center px-4 border border-dashed border-[#E6DCC8] rounded-xl bg-[#FAF7F0]/60">
        <p className="text-sm font-semibold text-[#4A200D]">لا تتوفر بيانات زمنية بعد</p>
        <p className="text-xs text-[#6B4B3A] mt-1">
          يتتبع هذا الرسم تطور متوسط الأداء العام عبر الأيام عند توفر تقارير مرسلة
        </p>
      </div>
    );
  }

  const width = 560;
  const height = 220;
  const padLeft = 36;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? padLeft + chartW / 2
        : padLeft + (idx / (points.length - 1)) * chartW;
    const y = padTop + chartH - (Math.min(10, Math.max(0, p.averageScore)) / 10) * chartH;
    return { x, y, ...p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + chartH).toFixed(
          1
        )} L ${coords[0].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} Z`
      : '';

  const hovered = hoveredIdx !== null ? coords[hoveredIdx] : null;

  return (
    <div className="relative w-full" dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 overflow-visible">
        <defs>
          <linearGradient id="trendAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9E1B2B" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#C88A1E" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0, 2.5, 5, 7.5, 10].map((val) => {
          const y = padTop + chartH - (val / 10) * chartH;
          return (
            <g key={val}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#E6DCC8"
                strokeDasharray={val === 0 ? undefined : '3 3'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-[#6B4B3A] text-[10px] font-mono"
              >
                {val}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#trendAreaGrad)" />}
        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#9E1B2B"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {coords.map((c, idx) => (
          <g
            key={c.date}
            onMouseEnter={() => setHoveredIdx(idx)}
            onMouseLeave={() => setHoveredIdx(null)}
            className="cursor-pointer"
          >
            <circle cx={c.x} cy={c.y} r="12" fill="transparent" />
            <circle
              cx={c.x}
              cy={c.y}
              r={hoveredIdx === idx ? 5.5 : 4}
              fill="#FAF7F0"
              stroke="#C88A1E"
              strokeWidth="2.5"
            />
            {(points.length <= 7 || idx === 0 || idx === points.length - 1 || idx % 2 === 0) && (
              <text
                x={c.x}
                y={height - 10}
                textAnchor="middle"
                className="fill-[#6B4B3A] text-[10px] font-mono"
              >
                {c.date.slice(5)}
              </text>
            )}
          </g>
        ))}
      </svg>

      {hovered && (
        <div
          dir="rtl"
          className="mt-2 flex items-center justify-between rounded-lg bg-[#3B1E10] border border-[#C88A1E]/40 px-3 py-2 text-xs text-[#FAF7F0]"
        >
          <span className="font-mono-num text-[#E5A93B]">{hovered.date}</span>
          <span className="font-semibold">
            المتوسط: {hovered.averageScore.toFixed(2)} / 10 ({((hovered.averageScore / 10) * 100).toFixed(0)}%)
          </span>
          <span className="text-[#E6DCC8]">{hovered.reportsCount} تقرير</span>
        </div>
      )}
    </div>
  );
};
