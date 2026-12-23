"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { isLiteDemoEnabled } from "@/lib/lite/access";
import { bookLiteAppointment, cancelLiteAppointment, toggleLiteShift, updateLiteAppointment } from "@/lib/lite/booking";
import { findCapacityRule, slotVisualStatus } from "@/lib/lite/calendar";
import {
  LITE_ACTORS,
  LITE_FUNDERS,
  LITE_RESOURCES,
  LITE_SHIFTS,
  LITE_SURGEON_ACTORS,
  LITE_SURGEONS,
  LITE_WEEKDAYS,
  canManageCapacity,
  canOperateReservations,
  funderLabel,
} from "@/lib/lite/constants";
import { formatLiteDate, liteNextWeekStart, liteWeekDates, liteWeekStart } from "@/lib/lite/dates";
import { efficiencyToneClass, evaluateSlotEfficiency } from "@/lib/lite/efficiency";
import { projectCalendarForRole, projectedCasesInSlot } from "@/lib/lite/projection";
import { loadLiteState, resetLiteState, saveLiteState } from "@/lib/lite/store";
import type {
  LiteActor,
  LiteAuthorization,
  LiteEfficiencyCandidate,
  LiteFunder,
  LitePreopStatus,
  LiteResourceId,
  LiteShift,
  LiteSlotSelection,
  LiteState,
} from "@/lib/lite/types";
import { InlineNotice } from "@/components/ui/InlineNotice";

const PREOP_OPTIONS: Array<{ id: LitePreopStatus; label: string }> = [
  { id: "sin_citar", label: "Sin citar" },
  { id: "citado", label: "Citado" },
  { id: "pendiente_pruebas", label: "Pendiente de pruebas" },
  { id: "apto", label: "Apto" },
  { id: "no_apto", label: "No apto" },
  { id: "exento_documentado", label: "Exento documentado" },
];

function subscribeNoop() {
  return () => undefined;
}

function funderClass(funder: LiteFunder): string {
  if (funder === "privado") return "border border-violet-300 bg-violet-100 text-violet-900";
  if (funder === "mutua") return "border border-sky-400 bg-sky-100 text-sky-950";
  return "border border-teal-400 bg-teal-100 text-teal-950";
}

export function LiteApp({ liteEnabled = isLiteDemoEnabled() }: { liteEnabled?: boolean }) {
  const isClient = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const [state, setState] = useState<LiteState | null>(null);
  const [actor, setActor] = useState<LiteActor>(LITE_ACTORS[0]!);
  const [weekMode, setWeekMode] = useState<"current" | "next">("current");
  const [selected, setSelected] = useState<LiteSlotSelection | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [candidate, setCandidate] = useState<LiteEfficiencyCandidate | null>(null);

  if (isClient && state === null) setState(loadLiteState());

  const persist = (next: LiteState) => {
    saveLiteState(next);
    setState(next);
  };

  const weekDates = useMemo(() => {
    const start = weekMode === "current" ? liteWeekStart(new Date()) : liteNextWeekStart(new Date());
    return liteWeekDates(start);
  }, [weekMode]);

  const projection = useMemo(() => (state ? projectCalendarForRole(state, actor) : null), [state, actor]);
  const surgeonMode = actor.role === "cirujano";
  const gestorMode = canManageCapacity(actor.role);
  const canBook = canOperateReservations(actor.role);

  if (!liteEnabled) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <InlineNotice variant="warning">
          QxFlow Reservas Lite solo está disponible en demostración aislada. No utiliza la base de datos de producción.
        </InlineNotice>
      </main>
    );
  }

  if (!isClient || !state) {
    return <div className="p-6 text-sm text-slate-600">Cargando citación…</div>;
  }

  const selectedCases = selected && projection ? projectedCasesInSlot(projection, selected.date, selected.resourceId, selected.shift) : [];
  const selectedClosed = selected ? findCapacityRule(state.capacity, selected.date, selected.resourceId, selected.shift)?.mode === "closed" : false;
  const editing = editingId ? state.cases.find((item) => item.id === editingId) : undefined;

  const run = (result: { state: LiteState; error?: string }) => {
    persist(result.state);
    setError(result.error ?? "");
    if (!result.error) {
      setShowForm(false);
      setEditingId(null);
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between">
          <h1 className="text-xl font-bold text-[var(--ribera-navy)]">QxFlow · Citación Quirúrgica</h1>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              Perfil
              <select
                className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm"
                value={actor.role === "cirujano" ? "cirujano" : actor.role === "gestor" ? "gestor" : "admin"}
                onChange={(event) => {
                  const value = event.target.value;
                  setSelected(null);
                  setShowForm(false);
                  setEditingId(null);
                  if (value === "cirujano") setActor(LITE_SURGEON_ACTORS[0]!);
                  else if (value === "gestor") setActor(LITE_ACTORS.find((item) => item.role === "gestor") ?? LITE_ACTORS[0]!);
                  else setActor(LITE_ACTORS[0]!);
                }}
              >
                <option value="admin">Administrativa</option>
                <option value="cirujano">Cirujano (consulta)</option>
                <option value="gestor">Gestor</option>
              </select>
            </label>
            {surgeonMode && (
              <select
                className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm"
                value={actor.surgeonId}
                onChange={(event) => setActor(LITE_SURGEON_ACTORS.find((item) => item.surgeonId === event.target.value) ?? LITE_SURGEON_ACTORS[0]!)}
              >
                {LITE_SURGEON_ACTORS.map((item) => (
                  <option key={item.id} value={item.surgeonId}>{item.name}</option>
                ))}
              </select>
            )}
            <div className="flex gap-1">
              <button type="button" onClick={() => setWeekMode("current")} className={`rounded px-2 py-1.5 text-sm ${weekMode === "current" ? "bg-[var(--ribera-navy)] text-white" : "border bg-white"}`}>Semana actual</button>
              <button type="button" onClick={() => setWeekMode("next")} className={`rounded px-2 py-1.5 text-sm ${weekMode === "next" ? "bg-[var(--ribera-navy)] text-white" : "border bg-white"}`}>Semana siguiente</button>
            </div>
            <button
              type="button"
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-600"
              onClick={() => {
                persist(resetLiteState());
                setSelected(null);
                setShowForm(false);
                setEditingId(null);
                setError("");
              }}
            >
              Restablecer demo
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-3 px-4 py-4">
        {error && <InlineNotice variant="error">{error}</InlineNotice>}

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                <span className="rounded border border-teal-500 bg-teal-50 px-2 py-1 text-teal-950">Verde · Recomendado</span>
                <span className="rounded border border-slate-400 bg-slate-100 px-2 py-1 text-slate-800">Neutro · Disponible</span>
                <span className="rounded border border-amber-500 bg-amber-50 px-2 py-1 text-amber-950">Ámbar · Evitar</span>
                <span className="rounded border border-slate-700 bg-slate-700 px-2 py-1 text-white">Gris · Cerrado</span>
              </div>
              {canBook && (
                <button
                  type="button"
                  className="btn-ribera-primary"
                  onClick={() => {
                    setShowForm(true);
                    setEditingId(null);
                    if (!selected) setSelected({ date: weekDates[0]!, resourceId: "Q1", shift: "morning" });
                  }}
                >
                  + Nueva cita
                </button>
              )}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full min-w-[960px] border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left">
                    <th className="border-b px-3 py-2">Sala</th>
                    {weekDates.map((date, index) => (
                      <th key={date} className="border-b px-3 py-2">
                        {LITE_WEEKDAYS[index]?.label}
                        <div className="text-xs font-normal text-slate-500">{formatLiteDate(date)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {LITE_RESOURCES.map((resource) => (
                    <tr key={resource.id}>
                      <td className="border-b px-3 py-2 font-semibold text-[var(--ribera-navy)]">{resource.label}</td>
                      {weekDates.map((date) => (
                        <td key={`${resource.id}-${date}`} className="border-b px-2 py-2 align-top">
                          {LITE_SHIFTS.map((shift) => {
                            const visual = slotVisualStatus(state.cases, state.capacity, date, resource.id, shift.id);
                            const slotCases = projection ? projectedCasesInSlot(projection, date, resource.id, shift.id) : [];
                            const closed = visual === "bloqueado";
                            const efficiency = evaluateSlotEfficiency({
                              date,
                              resourceId: resource.id,
                              shift: shift.id,
                              cases: state.cases,
                              capacity: state.capacity,
                              overrides: state.efficiencyOverrides,
                              candidate: surgeonMode ? null : candidate,
                            });
                            return (
                              <div key={shift.id} className="mb-2 rounded-lg border border-slate-200 p-2">
                                <button
                                  type="button"
                                  className="w-full text-left"
                                  onClick={() => {
                                    setSelected({ date, resourceId: resource.id, shift: shift.id });
                                    setShowForm(false);
                                    setEditingId(null);
                                  }}
                                >
                                  <div className={`mb-1 rounded border px-1.5 py-1 text-[10px] font-semibold ${efficiencyToneClass(efficiency.level)}`} title={efficiency.reason}>
                                    {efficiency.label}
                                  </div>
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold">{shift.label}</span>
                                    <span>{closed ? "Cerrado" : slotCases.length === 0 ? "Libre" : `${slotCases.length} cita${slotCases.length === 1 ? "" : "s"}`}</span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {slotCases.map((item) => (
                                      item.anonymous ? (
                                        <span key={item.id} className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">Ocupado</span>
                                      ) : (
                                        <span key={item.id} className="flex flex-wrap gap-1">
                                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">{item.initials}</span>
                                          {item.funder && <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${funderClass(item.funder)}`}>{funderLabel(item.funder)}</span>}
                                        </span>
                                      )
                                    ))}
                                  </div>
                                </button>
                                {gestorMode && (
                                  <button
                                    type="button"
                                    className="mt-1 text-[11px] text-slate-600 underline"
                                    onClick={() => run(toggleLiteShift(state, actor, { date, resourceId: resource.id, shift: shift.id }))}
                                  >
                                    {closed ? "Abrir turno" : "Cerrar turno"}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected && (
              <aside className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-[var(--ribera-navy)]">
                    {selected.resourceId} · {formatLiteDate(selected.date)} · {selected.shift === "morning" ? "Mañana" : "Tarde"}
                  </h2>
                  <button type="button" className="text-sm text-slate-500" onClick={() => { setSelected(null); setShowForm(false); setEditingId(null); }}>Cerrar</button>
                </div>
                {selectedClosed && <p className="mt-2 text-sm text-slate-600">Turno cerrado.</p>}
                <div className="mt-3 space-y-2">
                  {selectedCases.map((item) => (
                    item.anonymous ? (
                      <article key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm font-semibold">Ocupado · {item.durationMinutes} min</article>
                    ) : (
                      <article key={item.id} className="rounded-lg border border-slate-200 p-3">
                        <p className="text-sm"><strong>{item.initials}</strong> · {item.demoCode} · {item.procedure} · {item.durationMinutes} min</p>
                        <p className="text-xs text-slate-500">{item.surgeonInitials} · {item.statusLabel === "confirmado" ? "Definitiva" : "Provisional"} · Auth. {item.authorization} · Preop {item.preop}</p>
                        {canBook && (
                          <div className="mt-2 flex gap-2">
                            <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => { setEditingId(item.id); setShowForm(true); }}>Editar</button>
                            <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(cancelLiteAppointment(state, actor, item.id))}>Cancelar</button>
                          </div>
                        )}
                      </article>
                    )
                  ))}
                </div>

                {canBook && !selectedClosed && (showForm || selectedCases.length === 0) && (
                  <AppointmentForm
                    selected={selected}
                    weekDates={weekDates}
                    editing={editing}
                    onCandidate={setCandidate}
                    onSubmit={(input) => {
                      if (editing) run(updateLiteAppointment(state, actor, editing.id, input));
                      else run(bookLiteAppointment(state, actor, input));
                    }}
                  />
                )}
              </aside>
            )}
          </section>
      </main>
    </div>
  );
}

function AppointmentForm({
  selected,
  weekDates,
  editing,
  onCandidate,
  onSubmit,
}: {
  selected: LiteSlotSelection;
  weekDates: string[];
  editing?: LiteState["cases"][number];
  onCandidate: (candidate: LiteEfficiencyCandidate | null) => void;
  onSubmit: (input: {
    demoCode: string;
    initials: string;
    procedure: string;
    resourceId: LiteResourceId;
    date: string;
    shift: LiteShift;
    durationMinutes: number;
    funder: LiteFunder;
    surgeonId: string;
    authorization: LiteAuthorization;
    preop: LitePreopStatus;
    definitive: boolean;
  }) => void;
}) {
  const [durationMinutes, setDurationMinutes] = useState(editing?.durationMinutes ?? 60);
  const [funder, setFunder] = useState<LiteFunder>(editing?.funder ?? "mutua");

  return (
    <form
      className="mt-4 grid gap-2 rounded-lg border border-dashed border-slate-300 p-3 md:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onSubmit({
          demoCode: String(form.get("demoCode") ?? ""),
          initials: String(form.get("initials") ?? ""),
          procedure: String(form.get("procedure") ?? ""),
          resourceId: String(form.get("resourceId") ?? selected.resourceId) as LiteResourceId,
          date: String(form.get("date") ?? selected.date),
          shift: String(form.get("shift") ?? selected.shift) as LiteShift,
          durationMinutes,
          funder,
          surgeonId: String(form.get("surgeonId") ?? LITE_SURGEONS[0]!.id),
          authorization: String(form.get("authorization") ?? "pendiente") as LiteAuthorization,
          preop: String(form.get("preop") ?? "sin_citar") as LitePreopStatus,
          definitive: String(form.get("status") ?? "provisional") === "definitiva",
        });
      }}
    >
      <p className="md:col-span-3 text-sm font-semibold">{editing ? "Editar cita" : "Nueva cita"}</p>
      <label className="text-xs text-slate-600">Cirujano
        <select name="surgeonId" defaultValue={editing?.surgeonId ?? LITE_SURGEONS[0]!.id} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
          {LITE_SURGEONS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="text-xs text-slate-600">Paciente ficticio
        <input name="initials" defaultValue={editing?.initials ?? "U.V."} className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
      </label>
      <label className="text-xs text-slate-600">Código ficticio
        <input name="demoCode" defaultValue={editing?.demoCode ?? "HC-LITE-DEMO-200"} className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
      </label>
      <label className="text-xs text-slate-600">Procedimiento
        <input name="procedure" defaultValue={editing?.procedure ?? "Procedimiento demo"} className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
      </label>
      <label className="text-xs text-slate-600">Duración (min)
        <input
          type="number"
          className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          value={durationMinutes}
          onChange={(event) => {
            const next = Number(event.target.value);
            setDurationMinutes(next);
            onCandidate(next > 0 ? { durationMinutes: next, funder, specialty: selected.resourceId === "Q2" ? "oftalmologia" : "general" } : null);
          }}
        />
      </label>
      <label className="text-xs text-slate-600">Financiador
        <select
          className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          value={funder}
          onChange={(event) => {
            const next = event.target.value as LiteFunder;
            setFunder(next);
            onCandidate({ durationMinutes, funder: next, specialty: selected.resourceId === "Q2" ? "oftalmologia" : "general" });
          }}
        >
          {LITE_FUNDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="text-xs text-slate-600">Estado
        <select name="status" defaultValue={editing?.status === "confirmado" ? "definitiva" : "provisional"} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
          <option value="provisional">Provisional</option>
          <option value="definitiva">Definitiva</option>
        </select>
      </label>
      <label className="text-xs text-slate-600">Autorización
        <select name="authorization" defaultValue={editing?.authorization ?? "pendiente"} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
          <option value="pendiente">Pendiente</option>
          <option value="aprobada">Aprobada</option>
          <option value="denegada">Denegada</option>
        </select>
      </label>
      <label className="text-xs text-slate-600">Preoperatorio
        <select name="preop" defaultValue={editing?.preop ?? "sin_citar"} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
          {PREOP_OPTIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      {editing && (
        <>
          <label className="text-xs text-slate-600">Fecha
            <select name="date" defaultValue={editing.date} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
              {weekDates.map((date) => <option key={date} value={date}>{formatLiteDate(date)}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600">Sala
            <select name="resourceId" defaultValue={editing.resourceId} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
              {LITE_RESOURCES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600">Turno
            <select name="shift" defaultValue={editing.shift} className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
              {LITE_SHIFTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        </>
      )}
      <button type="submit" className="btn-ribera-primary md:col-span-3">{editing ? "Guardar cambios" : "Dar cita"}</button>
    </form>
  );
}
