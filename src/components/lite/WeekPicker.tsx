"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  addWeeksIso,
  buildMonthWeekRows,
  formatMonthTitle,
  formatWeekRangeLabel,
  jumpToWeekFromDay,
  LITE_MONTH_WEEKDAYS,
  parseIsoDate,
  weekStartIso,
} from "@/lib/lite/weekPicker";

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

export function WeekPicker({
  weekStart,
  onChange,
}: {
  weekStart: string;
  onChange: (weekStart: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseIsoDate(weekStart);
  const [viewYear, setViewYear] = useState(selected.getFullYear());
  const [viewMonth, setViewMonth] = useState(selected.getMonth());
  const [hoverWeek, setHoverWeek] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => buildMonthWeekRows(viewYear, viewMonth), [viewYear, viewMonth]);
  const thisWeek = weekStartIso(new Date());

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  const openPicker = () => {
    const current = parseIsoDate(weekStart);
    setViewYear(current.getFullYear());
    setViewMonth(current.getMonth());
    setOpen(true);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div ref={rootRef} className="relative flex items-center gap-1">
      <button
        type="button"
        className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm"
        aria-label="Semana anterior"
        onClick={() => onChange(addWeeksIso(weekStart, -1))}
      >
        ‹
      </button>
      <button
        type="button"
        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-[var(--ribera-navy)]"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPicker())}
      >
        📅 {formatWeekRangeLabel(weekStart)} ▾
      </button>
      <button
        type="button"
        className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm"
        aria-label="Semana siguiente"
        onClick={() => onChange(addWeeksIso(weekStart, 1))}
      >
        ›
      </button>
      <button
        type="button"
        className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-600"
        onClick={() => onChange(thisWeek)}
      >
        Esta semana
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Calendario mensual"
          className="absolute right-0 top-full z-30 mt-2 w-[24.5rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <button type="button" className="rounded border px-2 py-1 text-sm" onClick={() => shiftMonth(-1)} aria-label="Mes anterior">‹</button>
            <div className="flex items-center gap-1">
              <select
                className="rounded border px-1 py-1 text-sm"
                value={viewMonth}
                onChange={(event) => setViewMonth(Number(event.target.value))}
              >
                {MONTHS.map((label, index) => <option key={label} value={index}>{label}</option>)}
              </select>
              <select
                className="rounded border px-1 py-1 text-sm"
                value={viewYear}
                onChange={(event) => setViewYear(Number(event.target.value))}
              >
                {Array.from({ length: 11 }, (_, index) => viewYear - 5 + index).map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>
            <button type="button" className="rounded border px-2 py-1 text-sm" onClick={() => shiftMonth(1)} aria-label="Mes siguiente">›</button>
          </div>
          <p className="mb-2 text-center text-sm font-semibold text-[var(--ribera-navy)]">{formatMonthTitle(viewYear, viewMonth)}</p>
          <div className="space-y-1 text-center text-xs">
            <div className="grid grid-cols-[2.4rem_repeat(7,minmax(0,1fr))]">
              <span />
              {LITE_MONTH_WEEKDAYS.map((label) => (
                <span key={label} className="font-semibold text-slate-500">{label}</span>
              ))}
            </div>
            {rows.map((row) => {
              const active = row.weekStart === weekStart;
              const hovered = hoverWeek === row.weekStart;
              return (
                <div
                  key={row.weekStart}
                  className={`grid grid-cols-[2.4rem_repeat(7,minmax(0,1fr))] rounded-md ${
                    active ? "border border-[var(--ribera-navy)] bg-sky-100" : hovered ? "bg-slate-100" : ""
                  }`}
                  onMouseEnter={() => setHoverWeek(row.weekStart)}
                  onMouseLeave={() => setHoverWeek(null)}
                >
                  <span className="py-1 text-[10px] font-semibold text-slate-400">{row.isoWeekLabel}</span>
                  {row.days.map((day) => (
                    <button
                      key={day.iso}
                      type="button"
                      className={`py-1 ${day.inMonth ? "text-slate-800" : "text-slate-400"}`}
                      onClick={() => {
                        onChange(jumpToWeekFromDay(day.iso));
                        setOpen(false);
                      }}
                    >
                      {day.day}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
