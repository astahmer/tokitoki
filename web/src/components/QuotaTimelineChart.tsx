import { useMemo } from "react";

import type { QuotaTimelinePayload } from "../lib/api";
import { humanCount, SERIES_COLORS } from "../lib/fmt";
import { EmptyState } from "../ui";

const BUCKET_MS = 15 * 60_000;
const WIDTH = 1000;
const LEFT = 54;
const RIGHT = 986;
const QUOTA_TOP = 18;
const QUOTA_BOTTOM = 154;
const ACTIVITY_TOP = 170;
const ACTIVITY_BOTTOM = 208;

function localLabel(iso: string, withTime = false): string {
  return new Date(iso).toLocaleString(undefined, withTime
    ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
    : { month: "short", day: "numeric" });
}

export function QuotaTimelineChart({
  data,
}: {
  data: QuotaTimelinePayload;
}) {
  const timeline = data.timeline;
  const chart = useMemo(() => {
    if (timeline === null) return null;

    const from = Date.parse(timeline.cycleStart);
    const to = Math.min(Date.now(), Date.parse(timeline.resetsAt));
    const x = (iso: string): number => LEFT + ((Date.parse(iso) - from) / (to - from)) * (RIGHT - LEFT);
    const y = (remaining: number): number =>
      QUOTA_BOTTOM - (Math.max(0, Math.min(100, remaining)) / 100) * (QUOTA_BOTTOM - QUOTA_TOP);

    const quota = timeline.quota.map((point) => ({ x: x(point.at), y: y(point.remainingPct), ...point }));
    const path = quota.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");

    const totalsByModel = new Map<string, number>();
    for (const row of timeline.activity) {
      totalsByModel.set(row.model, (totalsByModel.get(row.model) ?? 0) + row.requests);
    }
    const ranked = [...totalsByModel.entries()].sort((a, b) => b[1] - a[1]);
    const models = ranked.length > 6
      ? [...ranked.slice(0, 5).map(([model]) => model), "other"]
      : ranked.map(([model]) => model);

    const buckets = new Map<number, Map<string, number>>();
    const details = new Map<number, Array<{ model: string; requests: number; tokens: number }>>();
    for (const row of timeline.activity) {
      const epoch = Math.floor(Date.parse(row.at) / BUCKET_MS) * BUCKET_MS;
      const model = models.includes(row.model) ? row.model : "other";
      const counts = buckets.get(epoch) ?? new Map<string, number>();
      counts.set(model, (counts.get(model) ?? 0) + row.requests);
      buckets.set(epoch, counts);
      const bucketRows = details.get(epoch) ?? [];
      bucketRows.push(row);
      details.set(epoch, bucketRows);
    }
    const maxRequests = Math.max(1, ...[...buckets.values()].map((counts) =>
      [...counts.values()].reduce((sum, count) => sum + count, 0),
    ));
    const barWidth = Math.max(1, ((RIGHT - LEFT) * BUCKET_MS) / (to - from) - 1);
    const bars = [...buckets.entries()].map(([epoch, counts]) => {
      let bottom = ACTIVITY_BOTTOM;
      const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
      const bucketX = LEFT + ((Math.max(epoch, from) - from) / (to - from)) * (RIGHT - LEFT);
      const rects = models.flatMap((model, index) => {
        const count = counts.get(model) ?? 0;
        if (count === 0) return [];
        const height = (count / maxRequests) * (ACTIVITY_BOTTOM - ACTIVITY_TOP);
        bottom -= height;
        return [{ model, count, x: bucketX, y: bottom, height, color: SERIES_COLORS[index % SERIES_COLORS.length]! }];
      });
      const remaining = quota.reduce((best, point) =>
        Math.abs(point.x - bucketX) < Math.abs(best.x - bucketX) ? point : best,
      quota[0] ?? { x: bucketX, remainingPct: 0, at: "" });
      const modelSummary = (details.get(epoch) ?? [])
        .sort((a, b) => b.requests - a.requests)
        .map((row) => `${row.model}: ${row.requests} requests, ${humanCount(row.tokens)} tokens`)
        .join(" · ");
      return { epoch, x: bucketX, width: barWidth, total, rects, remainingPct: remaining.remainingPct, modelSummary };
    });

    const tickTimes = Array.from({ length: 5 }, (_, index) => from + ((to - from) * index) / 4);
    const current = quota.at(-1) ?? null;
    return {
      path,
      quota,
      bars,
      models,
      tickTimes,
      tickWithTime: to - from < 24 * 60 * 60_000,
      x,
      y,
      current,
      maxRequests,
    };
  }, [timeline]);

  if (timeline === null) {
    return <EmptyState message="no Codex weekly quota history yet — refresh quota data to start a timeline" />;
  }
  if (chart === null) return null;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-kumo-subtle">
        <span>
          {chart.current === null
            ? "waiting for quota snapshots"
            : `${chart.current.remainingPct.toFixed(0)}% remaining · updated ${localLabel(timeline.updatedAt, true)}`}
        </span>
        <span>15-minute request activity · current weekly reset cycle</span>
      </div>
      <svg
        viewBox={`0 0 ${WIDTH} 244`}
        className="w-full overflow-visible"
        role="img"
        aria-label="Codex weekly quota remaining over time with model requests by 15-minute interval"
      >
        {[0, 25, 50, 75, 100].map((pct) => {
          const yy = chart.y(pct);
          return (
            <g key={pct}>
              <line x1={LEFT} x2={RIGHT} y1={yy} y2={yy} stroke="currentColor" opacity="0.12" />
              <text x={LEFT - 9} y={yy + 3} textAnchor="end" fill="currentColor" opacity="0.62" fontSize="10">
                {pct}%
              </text>
            </g>
          );
        })}
        <text x={LEFT} y={ACTIVITY_TOP - 5} fill="currentColor" opacity="0.62" fontSize="10">
          model requests
        </text>
        {chart.bars.flatMap((bucket) => bucket.rects.map((rect) => (
          <rect
            key={`${bucket.epoch}:${rect.model}`}
            x={rect.x}
            y={rect.y}
            width={Math.max(1, bucket.width)}
            height={Math.max(0.7, rect.height)}
            fill={rect.color}
            opacity="0.82"
          >
            <title>{`${localLabel(new Date(bucket.epoch).toISOString(), true)} · ${rect.model}: ${rect.count} requests · ${bucket.remainingPct.toFixed(0)}% quota remaining · ${bucket.modelSummary}`}</title>
          </rect>
        )))}
        {chart.path.length > 0 && (
          <path d={chart.path} fill="none" stroke="#a78bfa" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        )}
        {chart.quota.map((point, index) => (
          index === chart.quota.length - 1 || index === 0 ? (
            <circle key={point.at} cx={point.x} cy={point.y} r="3.5" fill="#a78bfa">
              <title>{`${localLabel(point.at, true)} · ${point.remainingPct.toFixed(1)}% remaining`}</title>
            </circle>
          ) : null
        ))}
        {chart.tickTimes.map((time) => {
          const at = new Date(time).toISOString();
          return (
            <text key={time} x={chart.x(at)} y="232" textAnchor="middle" fill="currentColor" opacity="0.62" fontSize="10">
              {localLabel(at, chart.tickWithTime)}
            </text>
          );
        })}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-kumo-subtle">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3 bg-violet-400" /> remaining quota
        </span>
        {chart.models.map((model, index) => (
          <span key={model} className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-sm" style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} />
            {model}
          </span>
        ))}
      </div>
      {timeline.quota.length < 2 && (
        <p className="mt-2 text-[10px] text-kumo-subtle">
          Only one quota snapshot is available in this reset cycle, so there is no trend yet.
        </p>
      )}
    </div>
  );
}
