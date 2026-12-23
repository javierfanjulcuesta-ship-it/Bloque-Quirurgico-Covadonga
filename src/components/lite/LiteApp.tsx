"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { isLiteDemoEnabled } from "@/lib/lite/access";
import { bookLiteAppointment, cancelLiteAppointment, markLiteTableSent, toggleLiteShift, updateLiteAppointment } from "@/lib/lite/booking";
import { casesInSlot, findCapacityRule, nextFreeStartMinute, slotAvailableMinutes, slotVisualStatus } from "@/lib/lite/calendar";
import {
  LITE_ACTORS,
  LITE_RESOURCES,
  LITE_SHIFTS,
  LITE_SURGEON_ACTORS,
  LITE_SURGEONS,
  LITE_WEEKDAYS,
  canManageCapacity,
  canOperateReservations,
} from "@/lib/lite/constants";
import { clockFromShiftOffset, formatLiteDate, liteNextWeekStart, liteWeekDates, liteWeekStart, shiftOffsetFromClock } from "@/lib/lite/dates";
import { efficiencyToneClass, evaluateSlotEfficiency } from "@/lib/lite/efficiency";
import { projectCalendarForRole, projectedCasesInSlot } from "@/lib/lite/projection";
import { loadLiteState, resetLiteState, saveLiteState } from "@/lib/lite/store";
import type { LiteActor, LiteEfficiencyCandidate, LiteSlotSelection, LiteState } from "@/lib/lite/types";
import { InlineNotice } from "@/components/ui/InlineNotice";

function subscribeNoop() {
  return () => undefined;
}

function tableLabel(tableReceived?: boolean): string {
  return tableReceived ? "Tabla ya enviada" : "Pendiente de tabla";
}

export function LiteApp({ liteEnabled = isLiteDemoEnabled() }: { liteEnabled?: boolean }) {
  const isClient = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const [state, setState] = useState<LiteState | null>(null);
  const [actor, setActor] = useState<LiteActor>(LITE_ACTORS[0]!);
  const [weekMode, setWeekMode] = useState<"current" | "next">("current");
  const [selected, setSelected] = useState<LiteSlotSelection | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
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
  const defaultStart = selected
    ? nextFreeStartMinute(
        casesInSlot(state.cases, selected.date, selected.resourceId, selected.shift),
        60,
        slotAvailableMinutes(state.capacity, selected.date, selected.resourceId, selected.shift),
      ) ?? 0
    : 0;

  const run = (result: { state: LiteState; error?: string }) => {
    persist(result.state);
    setError(result.error ?? "");
    if (!result.error) {
      setModalOpen(false);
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
                  setModalOpen(false);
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
                setModalOpen(false);
                setEditingId(null);
                setError("");
                setCandidate(null);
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
                  const slot = selected ?? { date: weekDates[0]!, resourceId: "Q1" as const, shift: "morning" as const };
                  setSelected(slot);
                  setEditingId(null);
                  setModalOpen(true);
                  setCandidate({ durationMinutes: 60, funder: "mutua", specialty: slot.resourceId === "Q2" ? "oftalmologia" : "general" });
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
                                  setEditingId(null);
                                  if (canBook && !closed) {
                                    setModalOpen(true);
                                    setCandidate({ durationMinutes: 60, funder: "mutua", specialty: resource.id === "Q2" ? "oftalmologia" : "general" });
                                  } else {
                                    setModalOpen(false);
                                  }
                                }}
                              >
                                <div className={`mb-1 rounded border px-1.5 py-1 text-[10px] font-semibold ${efficiencyToneClass(efficiency.level)}`} title={efficiency.reason}>
                                  {efficiency.label}
                                </div>
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-semibold">{shift.label}</span>
                                  <span>{closed ? "Cerrado" : slotCases.length === 0 ? "Libre" : `${slotCases.length} reserva${slotCases.length === 1 ? "" : "s"}`}</span>
                                </div>
                              </button>
                              <div className="mt-1 flex flex-col gap-1">
                                {slotCases.map((item) => (
                                  item.anonymous ? (
                                    <span key={item.id} className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                      Ocupado · {item.durationMinutes} min
                                    </span>
                                  ) : (
                                    <button
                                      key={item.id}
                                      type="button"
                                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-left text-[10px]"
                                      onClick={() => {
                                        setSelected({ date, resourceId: resource.id, shift: shift.id });
                                        setEditingId(item.id);
                                        setModalOpen(canBook);
                                      }}
                                    >
                                      <span className="font-semibold">{item.surgeonName}</span>
                                      <span className="block text-slate-600">{clockFromShiftOffset(item.shift, item.startMinute)} · {item.durationMinutes} min</span>
                                      <span className={`mt-0.5 inline-block rounded px-1 py-0.5 font-semibold ${item.tableReceived ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}`}>
                                        {tableLabel(item.tableReceived)}
                                      </span>
                                    </button>
                                  )
                                ))}
                              </div>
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
        </section>
      </main>

      {modalOpen && selected && canBook && !selectedClosed && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold text-[var(--ribera-navy)]">{editing ? "Editar reserva" : "Nueva reserva"}</h2>
                <p className="text-xs text-slate-500">{selected.resourceId} · {formatLiteDate(selected.date)} · {selected.shift === "morning" ? "Mañana" : "Tarde"}</p>
              </div>
              <button type="button" className="text-sm text-slate-500" onClick={() => { setModalOpen(false); setEditingId(null); setCandidate(null); }}>Cerrar</button>
            </div>
            {editing && !editing.tableReceived && (
              <button
                type="button"
                className="mb-3 w-full rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900"
                onClick={() => run(markLiteTableSent(state, actor, editing.id))}
              >
                Marcar tabla ya enviada
              </button>
            )}
            <ReservationForm
              selected={selected}
              editing={editing}
              defaultStart={editing?.startMinute ?? defaultStart}
              onCandidate={setCandidate}
              onSubmit={(input) => {
                if (editing) run(updateLiteAppointment(state, actor, editing.id, input));
                else run(bookLiteAppointment(state, actor, { ...input, date: selected.date, resourceId: selected.resourceId, shift: selected.shift }));
              }}
              onDelete={editing ? () => run(cancelLiteAppointment(state, actor, editing.id)) : undefined}
            />
            {selectedCases.length > 0 && !editing && (
              <p className="mt-3 text-xs text-slate-500">Este turno ya tiene reservas. Ajuste la hora de inicio si hace falta.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ReservationForm({
  selected,
  editing,
  defaultStart,
  onCandidate,
  onSubmit,
  onDelete,
}: {
  selected: LiteSlotSelection;
  editing?: LiteState["cases"][number];
  defaultStart: number;
  onCandidate: (candidate: LiteEfficiencyCandidate | null) => void;
  onSubmit: (input: {
    surgeonName: string;
    startMinute: number;
    durationMinutes: number;
    tableReceived: boolean;
    privatePatient: boolean;
  }) => void;
  onDelete?: () => void;
}) {
  const [durationMinutes, setDurationMinutes] = useState(editing?.durationMinutes ?? 60);
  const [privatePatient, setPrivatePatient] = useState(editing?.funder === "privado");
  const [startClock, setStartClock] = useState(clockFromShiftOffset(selected.shift, defaultStart));

  const refreshCandidate = (duration: number, isPrivate: boolean) => {
    onCandidate(duration > 0 ? { durationMinutes: duration, funder: isPrivate ? "privado" : "mutua", specialty: selected.resourceId === "Q2" ? "oftalmologia" : "general" } : null);
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const startMinute = shiftOffsetFromClock(selected.shift, startClock);
        if (startMinute === null) return;
        onSubmit({
          surgeonName: String(form.get("surgeonName") ?? ""),
          startMinute,
          durationMinutes,
          tableReceived: String(form.get("tableStatus") ?? "pendiente") === "enviada",
          privatePatient,
        });
      }}
    >
      <label className="block text-xs text-slate-600">Nombre del cirujano
        <input
          name="surgeonName"
          list="lite-surgeons"
          defaultValue={editing?.surgeonName ?? ""}
          placeholder="Empiece a escribir el cirujano"
          className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
          required
        />
        <datalist id="lite-surgeons">
          {LITE_SURGEONS.map((item) => <option key={item.id} value={item.name} />)}
        </datalist>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-slate-600">Hora inicio
          <input type="time" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={startClock} onChange={(event) => setStartClock(event.target.value)} />
        </label>
        <label className="text-xs text-slate-600">Duración (min)
          <input
            type="number"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={durationMinutes}
            onChange={(event) => {
              const next = Number(event.target.value);
              setDurationMinutes(next);
              refreshCandidate(next, privatePatient);
            }}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        {[30, 60, 90, 120].map((minutes) => (
          <button
            key={minutes}
            type="button"
            className={`rounded border px-2 py-1 text-xs ${durationMinutes === minutes ? "bg-[var(--ribera-navy)] text-white" : "bg-white"}`}
            onClick={() => {
              setDurationMinutes(minutes);
              refreshCandidate(minutes, privatePatient);
            }}
          >
            {minutes} min
          </button>
        ))}
      </div>
      <fieldset className="space-y-1">
        <legend className="text-xs text-slate-600">Estado de la reserva</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="tableStatus" value="pendiente" defaultChecked={!editing?.tableReceived} />
          Reserva pendiente de tabla
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="tableStatus" value="enviada" defaultChecked={Boolean(editing?.tableReceived)} />
          Tabla ya enviada
        </label>
      </fieldset>
      <label className="flex items-center gap-2 text-xs text-slate-600">
        <input
          type="checkbox"
          checked={privatePatient}
          onChange={(event) => {
            setPrivatePatient(event.target.checked);
            refreshCandidate(durationMinutes, event.target.checked);
          }}
        />
        Paciente privado
      </label>
      <button type="submit" className="btn-ribera-primary w-full">{editing ? "Guardar cambios" : "Reservar"}</button>
      {onDelete && (
        <button type="button" className="w-full rounded border border-slate-300 px-3 py-2 text-sm" onClick={onDelete}>Eliminar reserva</button>
      )}
    </form>
  );
}
