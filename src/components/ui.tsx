"use client";

import type { ReactNode } from "react";

export function Slider({ label, value, onChange, min = 0, max = 1, step = 0.01, format }: {
  label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; format?: (v: number) => string;
}) {
  return (
    <label className="block py-1">
      <span className="flex justify-between text-xs text-slate-300">
        <span>{label}</span>
        <span className="tabular-nums text-slate-500">{format ? format(value) : Math.round(value * 100)}</span>
      </span>
      <input type="range" className="w-full accent-violet-400" min={min} max={max} step={step} value={value} aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(min < 0 ? 0 : value)} />
    </label>
  );
}

export function Section({ title, children, badge, open = true }: { title: string; children: ReactNode; badge?: string; open?: boolean }) {
  return (
    <details open={open} className="group border-b border-white/5 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-white">
        <span className="transition group-open:rotate-90">›</span>
        {badge && <span className="rounded bg-violet-500/20 px-1.5 text-violet-300">{badge}</span>}
        {title}
      </summary>
      <div className="pt-1">{children}</div>
    </details>
  );
}

export function Chips<T extends string>({ options, value, onChange, columns = 3 }: {
  options: [T, string][]; value: T | null; onChange: (v: T) => void; columns?: number;
}) {
  return (
    <div className="grid gap-1.5 py-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {options.map(([id, label]) => (
        <button key={id} type="button" onClick={() => onChange(id)} aria-pressed={value === id}
          className={`rounded-lg border px-2 py-1.5 text-xs leading-tight transition ${value === id ? "border-violet-400 bg-violet-500/25 text-white" : "border-white/10 bg-white/5 text-slate-300 hover:border-white/30"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between py-1 text-xs text-slate-300">
      {label}
      <input type="checkbox" className="h-4 w-4 accent-violet-400" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function ColorPick({ label, value, onChange, swatches }: { label: string; value: string; onChange: (v: string) => void; swatches?: string[] }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1 text-xs text-slate-300">
      <span>{label}</span>
      <span className="flex flex-wrap items-center justify-end gap-1">
        {swatches?.map((c) => (
          <button key={c} type="button" aria-label={`${label} ${c}`} onClick={() => onChange(c)}
            className={`h-5 w-5 rounded-full border ${value === c ? "border-white" : "border-white/20"}`} style={{ background: c }} />
        ))}
        <input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-6 w-8 cursor-pointer rounded bg-transparent" />
      </span>
    </div>
  );
}
