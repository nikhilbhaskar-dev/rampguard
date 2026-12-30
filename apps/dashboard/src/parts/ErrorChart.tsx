import type { Metrics, RollbackRecord } from '@rampguard/api/contracts';
import { useEffect, useRef, useState } from 'react';
import { formatRate, formatTime } from '../format.js';

interface Props {
  metrics: Metrics;
  minutes: number;
  rollbacks: RollbackRecord[];
}

const HEIGHT = 280;
const MARGIN = { top: 28, right: 16, bottom: 30, left: 48 };

const groups = [
  { name: 'With the feature', users: 'usersOn', errors: 'errorsOn', color: 'signal' },
  { name: 'Without it', users: 'usersOff', errors: 'errorsOff', color: 'without' },
] as const;
const strokes = { signal: 'stroke-signal', without: 'stroke-without' };
const fills = { signal: 'fill-signal', without: 'fill-without' };
const backgrounds = { signal: 'bg-signal', without: 'bg-without' };

const clock = (time: number): string =>
  new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Share of users with an error in each time slot, for the two groups. */
export function ErrorChart({ metrics, minutes, rollbacks }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [pointerX, setPointerX] = useState<number>();

  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(box.current);
    return () => {
      observer.disconnect();
    };
  }, []);

  const slotMs = metrics.bucketSeconds * 1000;
  const end = Date.parse(metrics.now);
  const start = end - minutes * 60_000;
  const slots = metrics.series
    .map((slot) => ({ ...slot, time: new Date(slot.at).getTime() }))
    // The newest slot is still filling up. Drawing it would show a jump that is not real.
    .filter((slot) => slot.time >= start && slot.time + slotMs <= end);

  const rateIn = (slot: (typeof slots)[number], group: (typeof groups)[number]) =>
    slot[group.users] > 0 ? slot[group.errors] / slot[group.users] : undefined;
  const highest = Math.max(0, ...slots.flatMap((slot) => groups.map((group) => rateIn(slot, group) ?? 0)));
  const top = [0.1, 0.25, 0.5, 1].find((limit) => highest <= limit) ?? 1;

  const x = (time: number): number =>
    MARGIN.left + ((time - start) / (end - start)) * (width - MARGIN.left - MARGIN.right);
  const y = (rate: number): number =>
    HEIGHT - MARGIN.bottom - (rate / top) * (HEIGHT - MARGIN.top - MARGIN.bottom);

  /** Lifts the pen across a gap, instead of drawing a line through time without any data. */
  const pathFor = (group: (typeof groups)[number]): string => {
    let previous: number | undefined;
    return slots
      .flatMap((slot) => {
        const rate = rateIn(slot, group);
        if (rate === undefined) return [];
        const command = previous !== undefined && slot.time - previous <= slotMs * 2 ? 'L' : 'M';
        previous = slot.time;
        return [`${command}${x(slot.time).toFixed(1)} ${y(rate).toFixed(1)}`];
      })
      .join(' ');
  };

  const shownRollbacks = rollbacks
    .map((rollback) => ({ id: rollback.id, time: new Date(rollback.createdAt).getTime() }))
    .filter((rollback) => rollback.time >= start && rollback.time <= end);

  const active =
    pointerX === undefined
      ? undefined
      : slots.reduce<(typeof slots)[number] | undefined>(
          (best, slot) =>
            !best || Math.abs(x(slot.time) - pointerX) < Math.abs(x(best.time) - pointerX) ? slot : best,
          undefined,
        );

  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map((share) => start + share * (end - start));

  return (
    <div>
      <ul className="flex flex-wrap gap-x-6 gap-y-1">
        {groups.map((group) => (
          <li key={group.name} className="flex items-center gap-2">
            <span aria-hidden="true" className={`h-1 w-5 rounded ${backgrounds[group.color]}`} />
            {group.name}
          </li>
        ))}
      </ul>

      <div ref={box} className="relative mt-2">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label="Share of users with errors over time, with and without the feature. The same numbers are in the table below."
          className="block max-w-full touch-pan-y"
          onPointerMove={(event) => {
            setPointerX(event.clientX - event.currentTarget.getBoundingClientRect().left);
          }}
          onPointerLeave={() => {
            setPointerX(undefined);
          }}
        >
          {[0, 0.5, 1].map((share) => (
            <g key={share}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(share * top)}
                y2={y(share * top)}
                className="stroke-line"
              />
              <text x={MARGIN.left - 8} y={y(share * top) + 5} textAnchor="end" className="fill-muted text-sm">
                {String(share * top * 100)}%
              </text>
            </g>
          ))}
          {timeTicks
            .filter((_, index) => width > 520 || index % 2 === 0)
            .map((time, index, all) => (
              <text
                key={index}
                x={x(time)}
                y={HEIGHT - 8}
                textAnchor={index === 0 ? 'start' : index === all.length - 1 ? 'end' : 'middle'}
                className="fill-muted text-sm tabular-nums"
              >
                {clock(time)}
              </text>
            ))}

          {shownRollbacks.map(({ id, time }) => {
            const isNearEnd = x(time) > width - 110;
            return (
              <g key={id}>
                <line
                  x1={x(time)}
                  x2={x(time)}
                  y1={MARGIN.top - 8}
                  y2={HEIGHT - MARGIN.bottom}
                  className="stroke-barrier"
                  strokeWidth={2}
                />
                <text
                  x={x(time) + (isNearEnd ? -6 : 6)}
                  y={MARGIN.top - 10}
                  textAnchor={isNearEnd ? 'end' : 'start'}
                  className="fill-ink text-sm font-bold"
                >
                  Rolled back
                </text>
              </g>
            );
          })}

          {[...groups].reverse().map((group) => (
            <path
              key={group.name}
              d={pathFor(group)}
              className={`fill-none ${strokes[group.color]}`}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}

          {active && (
            <g>
              <line
                x1={x(active.time)}
                x2={x(active.time)}
                y1={MARGIN.top}
                y2={HEIGHT - MARGIN.bottom}
                className="stroke-muted"
              />
              {groups.map((group) => {
                const rate = rateIn(active, group);
                return (
                  rate !== undefined && (
                    <circle
                      key={group.name}
                      cx={x(active.time)}
                      cy={y(rate)}
                      r={5}
                      strokeWidth={2}
                      className={`stroke-white ${fills[group.color]}`}
                    />
                  )
                );
              })}
            </g>
          )}
        </svg>

        {active && (
          <div
            className="bg-ink pointer-events-none absolute top-8 w-60 rounded-md p-3 text-sm text-white"
            style={
              x(active.time) > width / 2
                ? { right: width - x(active.time) + 12 }
                : { left: x(active.time) + 12 }
            }
          >
            <p className="font-bold tabular-nums">{clock(active.time)}</p>
            {groups.map((group) => {
              const rate = rateIn(active, group);
              return (
                <p key={group.name} className="mt-1 flex justify-between gap-3">
                  <span>{group.name}</span>
                  <span className="tabular-nums">
                    {rate === undefined
                      ? 'no results'
                      : `${formatRate(rate)} of ${String(active[group.users])}`}
                  </span>
                </p>
              );
            })}
          </div>
        )}
        {slots.length === 0 && (
          <p className="text-muted absolute inset-0 grid place-items-center px-16 text-center">
            <span className="bg-white px-2">
              No results in this period. They appear once your app reports successes and errors.
            </span>
          </p>
        )}
      </div>

      <details className="mt-2">
        <summary className="link w-fit cursor-pointer">Show as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <thead>
              <tr>
                <th className="py-1 pr-4">Time</th>
                {groups.map((group) => (
                  <th key={group.name} className="py-1 pr-4">
                    {group.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slots.toReversed().map((slot) => (
                <tr key={slot.time} className="border-line border-t">
                  <td className="py-1 pr-4">{formatTime(new Date(slot.time))}</td>
                  {groups.map((group) => {
                    const rate = rateIn(slot, group);
                    return (
                      <td key={group.name} className="py-1 pr-4">
                        {rate === undefined
                          ? 'No results'
                          : `${formatRate(rate)} (${String(slot[group.errors])} of ${String(slot[group.users])})`}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
