import type { ComponentProps, CSSProperties } from "react";
import { Icon, type IconName } from "./Icon";

export function IconButton({ icon, label, className = "", ...rest }: { icon: IconName; label: string } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label={label} title={label} className={`grid size-10 shrink-0 place-items-center rounded-ui hover:enabled:bg-text/10 disabled:opacity-45 aria-pressed:text-primary ${className}`} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

export function Button({ primary, className = "", ...rest }: { primary?: boolean } & ComponentProps<"button">) {
  const look = primary ? "bg-primary text-on-primary font-semibold" : "border border-muted hover:enabled:bg-text/10";
  return <button type="button" className={`min-h-10 rounded-ui px-4 disabled:opacity-45 ${look} ${className}`} {...rest} />;
}

/** A range input whose track is filled up to its value. */
export function Range({ value, min = 0, max = 100, style, ...rest }: { value: number; min?: number; max?: number } & ComponentProps<"input">) {
  const filled = max > min ? Math.min(100, ((value - min) / (max - min)) * 100) : 0;
  return <input type="range" value={value} min={min} max={max} style={{ ...style, "--filled": `${filled}%` } as CSSProperties} {...rest} />;
}

export function Slider({ label, unit, value, min, max, onChange }: { label: string; unit: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center gap-3">
      <span className="w-36 shrink-0">{label}</span>
      <Range value={value} min={min} max={max} onChange={(e) => onChange(e.currentTarget.valueAsNumber)} className="min-w-0 max-w-64 flex-1" />
      <span className="w-14 text-muted tabular-nums">{value} {unit}</span>
    </label>
  );
}

export function TextField({ label, hint, className = "", ...rest }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <label className={`grid gap-1 ${className}`}>
      <span className="font-semibold">{label}</span>
      {hint && <span className="text-muted">{hint}</span>}
      <input className="h-10 w-full rounded-ui border border-muted bg-bg px-3 placeholder:text-muted" {...rest} />
    </label>
  );
}
