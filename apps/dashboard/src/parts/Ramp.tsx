interface Props {
  /** 0 to 100. */
  percent: number;
  /** Where the live release is now, if that differs from the handle. */
  livePercent: number;
  isLive: boolean;
  disabled: boolean;
  onChange: (percent: number) => void;
}

const WIDTH = 1000;
const TOP = 34;
const BOTTOM = 128;
const heightAt = (percent: number): number => BOTTOM - 6 - ((BOTTOM - TOP - 6) * percent) / 100;

/** The part of the ramp from 0 to the given percentage. */
const rampTo = (percent: number): string =>
  `M0 ${String(BOTTOM)} V${String(heightAt(0))} L${String((percent / 100) * WIDTH)} ${String(heightAt(percent))} V${String(BOTTOM)} Z`;

/**
 * The rollout as a ramp. White is live now, and the handle is where you are about to go.
 * An ordinary slider lies on top, so keyboards, touch and screen readers work as usual.
 */
export function Ramp({ percent, livePercent, isLive, disabled, onChange }: Props) {
  return (
    <div className="relative h-36">
      {/* 16 px at each side matches half the slider's handle, so both line up exactly. */}
      <div className="absolute inset-y-0 right-4 left-4" aria-hidden="true">
        <svg viewBox={`0 0 ${String(WIDTH)} 144`} preserveAspectRatio="none" className="h-full w-full">
          <path d={rampTo(100)} className="fill-white/25" />
          <path d={rampTo(percent)} className="fill-white/35" />
          {isLive && <path d={rampTo(livePercent)} className="fill-white" />}
        </svg>
        <div
          className="absolute top-0 bottom-3 w-1 -translate-x-1/2 rounded bg-white outline-2 outline-black/30"
          style={{ left: `${String(percent)}%` }}
        />
        <div
          className="text-ink absolute top-0 -translate-x-1/2 rounded-md bg-white px-2 pt-1 text-lg leading-tight font-bold whitespace-nowrap tabular-nums"
          style={{ left: `clamp(1.25rem, ${String(percent)}%, calc(100% - 1.25rem))` }}
        >
          {percent}%
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={percent}
        disabled={disabled}
        aria-label="Percentage of users who get this feature"
        aria-valuetext={`${String(percent)}% of users`}
        onChange={(event) => {
          onChange(event.target.valueAsNumber);
        }}
        className="ramp-input absolute inset-0 h-full w-full rounded-md focus-visible:outline-white"
      />
    </div>
  );
}
