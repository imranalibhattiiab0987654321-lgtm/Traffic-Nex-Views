import React from 'react';

interface SeriesPoint {
  label: string;
  valid: number;
  suspicious: number;
}

export const TrafficSeriesChart: React.FC<{ data: SeriesPoint[] }> = ({ data }) => {
  const width = 640;
  const height = 220;
  const padX = 36;
  const padY = 24;
  const maxVal = Math.max(1, ...data.flatMap((d) => [d.valid, d.suspicious]));
  const totalValid = data.reduce((a, b) => a + b.valid, 0);
  const totalSuspicious = data.reduce((a, b) => a + b.suspicious, 0);

  const toX = (i: number) =>
    data.length <= 1 ? padX : padX + (i / (data.length - 1)) * (width - padX * 2);
  const toY = (v: number) => height - padY - (v / maxVal) * (height - padY * 2);

  const validPoints = data.map((d, i) => `${toX(i)},${toY(d.valid)}`).join(' ');
  const suspPoints = data.map((d, i) => `${toX(i)},${toY(d.suspicious)}`).join(' ');

  return (
    <div className="relative overflow-hidden rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--tn-text)]">Traffic Quality Trend</h3>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5 tabular-nums">
            Summary: {totalValid} valid events and {totalSuspicious} flagged events across {data.length} hourly buckets.
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-[var(--tn-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-[var(--tn-primary)] inline-block" aria-hidden="true" />
            Valid
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-[var(--tn-warning)] inline-block" aria-hidden="true" />
            Flagged / Bot
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-52 overflow-visible"
        role="img"
        aria-label={`Traffic trend chart showing ${totalValid} valid and ${totalSuspicious} flagged events`}
      >
        {[0, 0.5, 1].map((step) => {
          const y = toY(maxVal * step);
          return (
            <g key={step}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="var(--tn-border)"
                strokeWidth="1"
              />
              <text
                x={padX - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-[var(--tn-muted)] text-[10px] font-mono tabular-nums"
              >
                {Math.round(maxVal * step)}
              </text>
            </g>
          );
        })}

        {data.length > 0 && (
          <>
            <polyline
              fill="none"
              stroke="var(--tn-primary)"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={validPoints}
            />
            <polyline
              fill="none"
              stroke="var(--tn-warning)"
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={suspPoints}
            />
            {data.map((d, i) => (
              <g key={d.label}>
                <circle cx={toX(i)} cy={toY(d.valid)} r="3.5" fill="var(--tn-primary)" />
                {(i === 0 || i === data.length - 1 || i % 3 === 0) && (
                  <text
                    x={toX(i)}
                    y={height - 4}
                    textAnchor="middle"
                    className="fill-[var(--tn-muted)] text-[10px] font-mono tabular-nums"
                  >
                    {d.label}
                  </text>
                )}
              </g>
            ))}
          </>
        )}
      </svg>

      {/* Accessible hidden data table */}
      <table className="sr-only">
        <caption>Hourly Traffic Quality Breakdown</caption>
        <thead>
          <tr>
            <th>Hour Bucket</th>
            <th>Valid Events</th>
            <th>Suspicious / Bot Events</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.label}>
              <td>{row.label}</td>
              <td>{row.valid}</td>
              <td>{row.suspicious}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
