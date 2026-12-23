"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { isLiteDemoEnabled } from "@/lib/lite/access";
import {
  LITE_ACTORS,
  LITE_CAPACITY_REASONS,
  LITE_FUNDERS,
  LITE_RESOURCES,
  LITE_SHIFTS,
  LITE_SURGEON_ACTORS,
  LITE_SURGEONS,
  LITE_WEEKDAYS,
  canManageCapacity,
  canOperateReservations,
  canViewAllSurgeons,
  capacityReasonLabel,
  funderLabel,
  liteRoleLabel,
  resourceLabel,
} from "@/lib/lite/constants";
import { projectCalendarForRole, projectedCasesInSlot } from "@/lib/lite/projection";
import { applyEfficiencyOverride, efficiencyToneClass, evaluateSlotEfficiency } from "@/lib/lite/efficiency";
import { approvePostCloseChange, closeLiteWeek, requestPostCloseChange, weekStartOf } from "@/lib/lite/postClose";
import { buildPrpEkonEvents, cancelSecondSession, createPrpSeries, markSessionCommunicated, moveFirstSession, projectPrpForRole, proposeAutomaticSeries, updateUccConfig } from "@/lib/lite/prp";
import { resolveExpiredLinkedReservation } from "@/lib/lite/expiry";
import { updateCaseCoreFields } from "@/lib/lite/circuit";
import { liteNextWeekStart as nextWeekStartDate } from "@/lib/lite/dates";
import { toISODate } from "@/lib/utils";
import {
  detectOverlaps,
  effectiveCaseStatus,
  findCapacityRule,
  slotVisualStatus,
  summarizeSlotMinutes,
} from "@/lib/lite/calendar";
import { applyCapacityRule, reopenCapacity } from "@/lib/lite/capacity";
import {
  cancelOrReleaseCase,
  confirmCase,
  createAvailabilityRequest,
  createProvisionalReservation,
  loadShadowTable,
  markIncident,
  rejectShadowProposal,
  setDelegationLevel,
  updateAuthorization,
  updateCallStatus,
  updatePreop,
  validateShadowProposal,
} from "@/lib/lite/circuit";
import { clockFromShiftOffset, formatLiteDate, liteNextWeekStart, liteWeekDates, liteWeekStart } from "@/lib/lite/dates";
import {
  buildEkonHandoffDocument,
  casesReadyForEkonDocument,
  confirmEkonCensus,
  isCensused,
  markEkonDocumentSent,
  renderEkonHandoffMarkdown,
} from "@/lib/lite/ekonBridge";
import { formatAuditAction } from "@/lib/lite/audit";
import { shadowModeNotice } from "@/lib/lite/shadowAi";
import { loadLiteState, resetLiteState, saveLiteState } from "@/lib/lite/store";
import { buildSurgeonEmailPreviews, buildThursdayChecklist } from "@/lib/lite/thursdayClose";
import { liteNow, madridIsoForDemo, operationalPhase, operationalPhaseLabel } from "@/lib/lite/clock";
import { listExpiryAlerts, releaseExpiredProvisionals, setExpiryPolicy, warnUpcomingExpirations } from "@/lib/lite/expiry";
import { applyEkonAck, reconcileUncertainAck, retryEkonOperation } from "@/lib/lite/ekonBridge";
import { revalidateCaseAfterClose } from "@/lib/lite/circuit";
import { runConcurrencyScenario, runOccupiedClosureScenario, runUncertainEkonScenario } from "@/lib/lite/scenarios";
import { LITE_DEMO_BANNER, type LiteActor, type LiteCapacityReason, type LiteEkonAckStatus, type LiteEfficiencyCandidate, type LiteFunder, type LiteResourceId, type LiteShift, type LiteSlotSelection, type LiteSlotVisualStatus, type LiteSpecialty, type LiteState } from "@/lib/lite/types";
import { InlineNotice } from "@/components/ui/InlineNotice";

type LiteTab = "calendario" | "capacidad" | "circuito" | "cierre" | "auditoria" | "ekon" | "prp" | "escenarios";

const TABS: Array<{ id: LiteTab; label: string }> = [
  { id: "calendario", label: "Calendario" },
  { id: "capacidad", label: "Capacidad" },
  { id: "circuito", label: "Circuito" },
  { id: "cierre", label: "Cierre jueves" },
  { id: "auditoria", label: "Auditoría" },
  { id: "ekon", label: "Puente EKON" },
  { id: "prp", label: "PRP · UCC" },
  { id: "escenarios", label: "Escenarios adversos" },
];

function statusLabel(status: ReturnType<typeof slotVisualStatus> | ReturnType<typeof effectiveCaseStatus>): string {
  if (status === "libre") return "Libre";
  if (status === "provisional") return "Reserva provisional";
  if (status === "confirmado") return "Confirmado";
  if (status === "incidencia") return "Incidencia bloqueante";
  if (status === "bloqueado") return "Cerrado";
  if (status === "limitado") return "Capacidad limitada";
  return status;
}

function statusClass(status: string): string {
  if (status === "libre") return "border-slate-200 bg-slate-50";
  if (status === "provisional") return "border-amber-300 bg-amber-50";
  if (status === "confirmado") return "border-emerald-300 bg-emerald-50";
  if (status === "incidencia") return "border-red-400 bg-red-50";
  if (status === "bloqueado") return "border-slate-400 bg-slate-200";
  if (status === "limitado") return "border-orange-300 bg-orange-50";
  return "border-slate-200 bg-white";
}

function funderClass(funder: LiteFunder): string {
  if (funder === "privado") return "border border-violet-300 bg-violet-100 text-violet-900";
  if (funder === "mutua") return "border border-sky-400 bg-sky-100 text-sky-950";
  return "border border-teal-400 bg-teal-100 text-teal-950";
}

function LiteInfo({ children }: { children: string }) {
  return (
    <div role="status" className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm leading-snug text-slate-800">
      {children}
    </div>
  );
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function subscribeNoop() {
  return () => undefined;
}

export function LiteApp({ liteEnabled = isLiteDemoEnabled() }: { liteEnabled?: boolean }) {
  const isClient = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const [state, setState] = useState<LiteState | null>(null);
  const [actor, setActor] = useState<LiteActor>(LITE_ACTORS[0]!);
  const [tab, setTab] = useState<LiteTab>("calendario");
  const [weekMode, setWeekMode] = useState<"current" | "next">("current");
  const [selected, setSelected] = useState<LiteSlotSelection | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [ekonPreview, setEkonPreview] = useState<{ json: string; markdown: string } | null>(null);
  const [confirmRef, setConfirmRef] = useState("EKON-DEMO-");
  const [candidate, setCandidate] = useState<LiteEfficiencyCandidate | null>(null);
  const [overrideReason, setOverrideReason] = useState("Criterio de gestión demo");

  if (isClient && state === null) {
    setState(loadLiteState());
  }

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
  const visibleTabs = surgeonMode
    ? TABS.filter((item) => item.id === "calendario" || item.id === "prp")
    : TABS;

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
    return <div className="p-6 text-sm text-slate-600">Cargando QxFlow Reservas Lite…</div>;
  }

  const overlaps = detectOverlaps(state.cases);
  const selectedCases = selected && projection ? projectedCasesInSlot(projection, selected.date, selected.resourceId, selected.shift) : [];
  const selectedRule = selected ? findCapacityRule(state.capacity, selected.date, selected.resourceId, selected.shift) : undefined;
  const selectedMinutes = selected
    ? summarizeSlotMinutes(state.cases, state.capacity, selected.date, selected.resourceId, selected.shift)
    : null;
  const blocked = selectedRule?.mode === "closed";
  const now = liteNow(state);
  const phase = operationalPhase(now);
  const expiryAlerts = listExpiryAlerts(state, now);

  const run = (result: { state: LiteState; error?: string }, okMessage: string) => {
    if (result.error) {
      persist(result.state);
      setError(result.error);
      setNotice("");
      return;
    }
    persist(result.state);
    setError("");
    setNotice(okMessage);
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ribera-red)]">QxFlow Reservas Lite</p>
            <h1 className="text-2xl font-bold text-[var(--ribera-navy)]">Circuito de reservas para demostración</h1>
            <p className="mt-1 text-sm text-slate-600">{LITE_DEMO_BANNER}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm text-slate-700 sm:flex-row sm:items-center">
              Perfil demo
              <select
                className="w-full max-w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm sm:ml-2 sm:w-auto"
                value={actor.role === "cirujano" ? "cirujano-fase-futura" : actor.id}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "cirujano-fase-futura") {
                    setActor(LITE_SURGEON_ACTORS[0]!);
                    setTab("calendario");
                    setSelected(null);
                    return;
                  }
                  setActor(LITE_ACTORS.find((item) => item.id === value) ?? LITE_ACTORS[0]!);
                }}
              >
                {LITE_ACTORS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {liteRoleLabel(item.role)}
                  </option>
                ))}
                <option value="cirujano-fase-futura">Cirujano (fase futura · consulta)</option>
              </select>
            </label>
            {surgeonMode && (
              <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm text-slate-700 sm:flex-row sm:items-center">
                Cirujano autenticado
                <select
                  className="w-full max-w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm sm:ml-2 sm:w-auto"
                  value={actor.surgeonId}
                  onChange={(event) => setActor(LITE_SURGEON_ACTORS.find((item) => item.surgeonId === event.target.value) ?? LITE_SURGEON_ACTORS[0]!)}
                >
                  {LITE_SURGEON_ACTORS.map((item) => (
                    <option key={item.id} value={item.surgeonId}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900"
              onClick={() => {
                persist(resetLiteState());
                setSelected(null);
                setEkonPreview(null);
                setNotice("Demo Lite restablecida con datos ficticios.");
              }}
            >
              Restablecer Lite
            </button>
            <button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => persist({ ...state, demoNowIso: madridIsoForDemo("miercoles", 13, 0, now) })}>
              Simular miércoles 13:00
            </button>
            <button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => persist({ ...state, demoNowIso: madridIsoForDemo("jueves", 9, 0, now) })}>
              Simular jueves cierre
            </button>
            <Link href="/" className="rounded border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
              Volver al acceso
            </Link>
          </div>
        </div>
        <nav className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 pb-3" aria-label="Secciones Lite">
          {visibleTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setError("");
                setNotice("");
              }}
              className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab === item.id ? "bg-[var(--ribera-navy)] text-white" : "bg-slate-100 text-slate-700"}`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-4">
        {overlaps.length > 0 && (
          <InlineNotice variant="error">Se han detectado solapamientos en el estado demo. Restablezca Lite.</InlineNotice>
        )}
        {phase === "abierto" ? (
          <LiteInfo>
            {`Reloj demo: ${now.toLocaleString("es-ES", { timeZone: "Europe/Madrid" })} · ${operationalPhaseLabel(phase)}. Corte de recepción: miércoles 13:00. Cierre operativo: jueves. Una reserva provisional nunca equivale a paciente confirmado.`}
          </LiteInfo>
        ) : (
          <InlineNotice variant="warning">
            Reloj demo: {now.toLocaleString("es-ES", { timeZone: "Europe/Madrid" })} · {operationalPhaseLabel(phase)}.
            Corte de recepción: miércoles 13:00. Cierre operativo: jueves. Una reserva provisional nunca equivale a paciente confirmado.
          </InlineNotice>
        )}
        {surgeonMode && (
          <LiteInfo>
            Modo Cirujano · fase futura de consulta de disponibilidad. Solo ve sus casos ficticios. Los huecos de otros profesionales aparecen como Ocupado, sin nombre, paciente, procedimiento ni financiador. Puede solicitar un hueco a Administración; no opera el circuito administrativo.
          </LiteInfo>
        )}
        {expiryAlerts.length > 0 && !surgeonMode && (
          <InlineNotice variant="warning">
            Caducidad provisional: {expiryAlerts.map((item) => `${item.demoCode} (${item.phase === "aviso_caducidad" ? "aviso de expiración próxima" : "caducada"})`).join(" · ")}.
            Si ya hay pacientes vinculados, no se libera sola: pasa a Caducada · Revisión Gestor.
          </InlineNotice>
        )}
        {error && <InlineNotice variant="error">{error}</InlineNotice>}
        {notice && <InlineNotice variant="success">{notice}</InlineNotice>}

        {tab === "calendario" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                <button type="button" onClick={() => setWeekMode("current")} className={`rounded-lg px-3 py-2 text-sm ${weekMode === "current" ? "bg-[var(--ribera-navy)] text-white" : "bg-white border"}`}>
                  Semana actual
                </button>
                <button type="button" onClick={() => setWeekMode("next")} className={`rounded-lg px-3 py-2 text-sm ${weekMode === "next" ? "bg-[var(--ribera-navy)] text-white" : "bg-white border"}`}>
                  Semana siguiente
                </button>
              </div>
              <p className="text-sm text-slate-600">
                {surgeonMode
                  ? "Pulse un hueco para consultar disponibilidad. Los casos ajenos se muestran solo como ocupación anónima."
                  : "Pulse un hueco para ver disponibilidad, reservar o revisar incidencias."}
              </p>
            </div>

            {!surgeonMode && (
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="text-sm font-semibold text-[var(--ribera-navy)]">Caso a valorar · semáforo de eficiencia</p>
                <p className="mt-1 text-xs text-slate-600">El color se pinta solo en la cabecera del turno. Sin caso en curso se muestra la recomendación base.</p>
                <div className="mt-2 grid gap-2 md:grid-cols-4">
                  <label className="text-xs text-slate-600">Duración (min)
                    <input type="number" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={candidate?.durationMinutes ?? ""} placeholder="Sin caso" onChange={(event) => {
                      const durationMinutes = Number(event.target.value);
                      setCandidate(durationMinutes > 0 ? { durationMinutes, funder: candidate?.funder ?? "mutua", specialty: candidate?.specialty ?? "general" } : null);
                    }} />
                  </label>
                  <label className="text-xs text-slate-600">Financiador
                    <select className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={candidate?.funder ?? "mutua"} onChange={(event) => setCandidate({ durationMinutes: candidate?.durationMinutes ?? 60, funder: event.target.value as LiteFunder, specialty: candidate?.specialty ?? "general" })}>
                      {LITE_FUNDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-slate-600">Especialidad
                    <select className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={candidate?.specialty ?? "general"} onChange={(event) => setCandidate({ durationMinutes: candidate?.durationMinutes ?? 60, funder: candidate?.funder ?? "mutua", specialty: event.target.value as LiteSpecialty })}>
                      <option value="general">General</option>
                      <option value="oftalmologia">Oftalmología</option>
                      <option value="digestivo">Digestivo</option>
                      <option value="traumatologia">Traumatología</option>
                    </select>
                  </label>
                  <button type="button" className="self-end rounded border px-3 py-2 text-sm" onClick={() => setCandidate(null)}>Ver recomendación base</button>
                </div>
              </div>
            )}

            <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs md:grid-cols-2">
              <div>
                <p className="font-semibold uppercase tracking-wide text-slate-500">Estado del caso</p>
                <p className="mt-1 text-slate-700">Libre · Reserva provisional · Confirmado · Incidencia bloqueante · Cerrado/limitado</p>
              </div>
              <div>
                <p className="font-semibold uppercase tracking-wide text-slate-500">Tipo de financiador</p>
                <p className="mt-1 text-slate-700">Privado · Mutua · Aseguradora. Un privado o una mutua pendiente de autorización permanece en provisional.</p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full min-w-[960px] border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left">
                    <th className="border-b px-3 py-2">Recurso</th>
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
                            const minutes = summarizeSlotMinutes(state.cases, state.capacity, date, resource.id, shift.id);
                            const slotCases = projection ? projectedCasesInSlot(projection, date, resource.id, shift.id) : [];
                            const occupiedMinutes = minutes.provisionalMinutes + minutes.confirmedMinutes + minutes.incidentMinutes;
                            const ownStatus = slotCases.find((item) => item.own)?.statusLabel;
                            const surgeonVisual: LiteSlotVisualStatus = visual === "bloqueado" || visual === "limitado" || visual === "libre"
                              ? visual
                              : slotCases.some((item) => item.own && item.statusLabel === "incidencia")
                                ? "incidencia"
                                : ownStatus === "confirmado" || ownStatus === "provisional" || ownStatus === "incidencia"
                                  ? ownStatus
                                  : "provisional";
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
                              <button
                                key={shift.id}
                                type="button"
                                onClick={() => setSelected({ date, resourceId: resource.id, shift: shift.id })}
                                className={`mb-2 w-full rounded-lg border p-2 text-left ${statusClass(surgeonMode ? surgeonVisual : visual)}`}
                              >
                                <div
                                  className={`mb-1 flex items-center justify-between gap-2 rounded border px-1.5 py-1 ${efficiencyToneClass(efficiency.level)}`}
                                  title={`¿Por qué este color? ${efficiency.reason}`}
                                >
                                  <span className="text-[10px] font-semibold uppercase tracking-wide">{efficiency.shortLabel}</span>
                                  <span className="text-[10px]">{efficiency.label}</span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold">{shift.label}</span>
                                  <span className="text-[11px]">{surgeonMode ? (slotCases.some((item) => item.own) || surgeonVisual === "libre" || surgeonVisual === "bloqueado" || surgeonVisual === "limitado" ? statusLabel(surgeonVisual) : "Ocupado") : statusLabel(visual)}</span>
                                </div>
                                <p className="mt-1 text-[11px] text-slate-600">
                                  {surgeonMode
                                    ? `Libre ${minutes.freeMinutes} · Ocupado ${occupiedMinutes}${minutes.blockedMinutes > 0 ? ` · Bloq. ${minutes.blockedMinutes}` : ""} min`
                                    : `Libre ${minutes.freeMinutes} · Prov. ${minutes.provisionalMinutes} · Conf. ${minutes.confirmedMinutes}${minutes.blockedMinutes > 0 ? ` · Bloq. ${minutes.blockedMinutes}` : ""} min`}
                                </p>
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {slotCases.map((item) => (
                                    item.anonymous ? (
                                      <span key={item.id} className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                        Ocupado · {item.durationMinutes} min
                                      </span>
                                    ) : (
                                      <span key={item.id} className="flex flex-wrap gap-1">
                                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusClass(item.statusLabel ?? "provisional")}`}>
                                          {item.initials} · {statusLabel((item.statusLabel ?? "provisional") as "provisional")}
                                        </span>
                                        {item.funder && (
                                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${funderClass(item.funder)}`}>
                                            {funderLabel(item.funder)}
                                          </span>
                                        )}
                                        {canViewAllSurgeons(actor.role) && item.surgeonInitials && (
                                          <span className="rounded bg-white/70 px-1.5 py-0.5 text-[10px] text-slate-600">{item.surgeonInitials}</span>
                                        )}
                                      </span>
                                    )
                                  ))}
                                </div>
                              </button>
                            );
                          })}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected && selectedMinutes && (
              <aside className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold text-[var(--ribera-navy)]">
                      {resourceLabel(selected.resourceId)} · {formatLiteDate(selected.date)} · {selected.shift === "morning" ? "Mañana" : "Tarde"}
                    </h2>
                    <p className="text-sm text-slate-600">
                      {surgeonMode
                        ? `Libre ${selectedMinutes.freeMinutes} min · Ocupado ${selectedMinutes.provisionalMinutes + selectedMinutes.confirmedMinutes + selectedMinutes.incidentMinutes} min`
                        : `Libre ${selectedMinutes.freeMinutes} min · Provisional ${selectedMinutes.provisionalMinutes} min · Confirmado ${selectedMinutes.confirmedMinutes} min`}
                    </p>
                  </div>
                  <button type="button" className="text-sm text-slate-500" onClick={() => setSelected(null)}>Cerrar</button>
                </div>

                {selectedRule && (
                  <InlineNotice variant="warning" className="mt-3">
                    {selectedRule.mode === "closed" ? "Turno cerrado" : "Turno limitado"} · {capacityReasonLabel(selectedRule.reasonCategory)} · {selectedRule.reason}
                  </InlineNotice>
                )}
                {(() => {
                  const efficiency = evaluateSlotEfficiency({
                    date: selected.date,
                    resourceId: selected.resourceId,
                    shift: selected.shift,
                    cases: state.cases,
                    capacity: state.capacity,
                    overrides: state.efficiencyOverrides,
                    candidate: surgeonMode ? null : candidate,
                  });
                  return (
                    <div className={`mt-3 rounded border px-3 py-2 text-sm ${efficiencyToneClass(efficiency.level)}`} title={`¿Por qué este color? ${efficiency.reason}`}>
                      <p className="font-semibold">{efficiency.label}</p>
                      <p className="text-xs">¿Por qué este color? {efficiency.reason}</p>
                      {canManageCapacity(actor.role) && efficiency.level !== "bloqueado" && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <input value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} className="rounded border px-2 py-1 text-xs" />
                          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(applyEfficiencyOverride(state, actor, { date: selected.date, resourceId: selected.resourceId, shift: selected.shift, level: "recomendado", reason: overrideReason }), "Override de eficiencia registrado.")}>Forzar Recomendado</button>
                          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(applyEfficiencyOverride(state, actor, { date: selected.date, resourceId: selected.resourceId, shift: selected.shift, level: "evitar", reason: overrideReason }), "Override de eficiencia registrado.")}>Forzar Evitar</button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="mt-3 space-y-2">
                  {selectedCases.length === 0 && <p className="text-sm text-slate-500">No hay casos en este hueco.</p>}
                  {selectedCases.map((item) => (
                    item.anonymous ? (
                      <article key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <p className="text-sm font-semibold text-slate-800">Ocupado</p>
                        <p className="text-xs text-slate-600">{item.durationMinutes} min · ocupación del turno para valorar disponibilidad</p>
                      </article>
                    ) : (
                    <article key={item.id} className="rounded-lg border border-slate-200 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong>{item.initials}</strong>
                        <span className="text-xs text-slate-500">{item.demoCode}</span>
                        <span className={`rounded px-2 py-0.5 text-xs ${statusClass(item.statusLabel ?? "provisional")}`}>{statusLabel((item.statusLabel ?? "provisional") as "provisional")}</span>
                        {item.funder && <span className={`rounded px-2 py-0.5 text-xs ${funderClass(item.funder)}`}>{funderLabel(item.funder)}</span>}
                      </div>
                      <p className="mt-1 text-sm text-slate-700">
                        {item.procedure} · {clockFromShiftOffset(item.shift, item.startMinute)} · {item.durationMinutes} min · {item.surgeonInitials}
                      </p>
                      <p className="text-xs text-slate-500">
                        Autorización {item.authorization} · Preoperatorio {item.preop} · EKON {item.ekonStatus}
                      </p>
                      {item.incidentReason && <p className="mt-1 text-xs text-red-700">{item.incidentReason}</p>}
                      {canOperateReservations(actor.role) && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(confirmCase(state, actor, item.id), "Caso confirmado.")}>Confirmar</button>
                          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(markIncident(state, actor, item.id, "Incidencia demo revisada en calendario"), "Incidencia registrada.")}>Marcar incidencia</button>
                          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(cancelOrReleaseCase(state, actor, item.id, "liberacion", "Liberación desde calendario Lite"), "Hueco liberado.")}>Liberar</button>
                          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(cancelOrReleaseCase(state, actor, item.id, "cancelacion", "Cancelación desde calendario Lite"), "Caso cancelado.")}>Cancelar</button>
                        </div>
                      )}
                    </article>
                    )
                  ))}
                </div>

                {canOperateReservations(actor.role) && !blocked && (
                  <form
                    className="mt-4 grid gap-2 rounded-lg border border-dashed border-slate-300 p-3 md:grid-cols-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      run(
                        createProvisionalReservation(state, actor, {
                          demoCode: String(form.get("demoCode") ?? ""),
                          initials: String(form.get("initials") ?? ""),
                          procedure: String(form.get("procedure") ?? ""),
                          resourceId: selected.resourceId,
                          date: selected.date,
                          shift: selected.shift,
                          durationMinutes: Number(form.get("durationMinutes") ?? 60),
                          funder: String(form.get("funder") ?? "mutua") as LiteFunder,
                          surgeonInitials: String(form.get("surgeonInitials") ?? "C.N."),
                        }),
                        "Reserva provisional creada.",
                      );
                    }}
                  >
                    <p className="md:col-span-3 text-sm font-semibold">Crear reserva provisional (datos demo)</p>
                    <label className="text-xs text-slate-600">Código demo<input name="demoCode" defaultValue="HC-LITE-DEMO-200" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Iniciales<input name="initials" defaultValue="U.V." className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Procedimiento<input name="procedure" defaultValue="Procedimiento demo" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Duración (min)<input name="durationMinutes" type="number" defaultValue={60} className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Financiador
                      <select name="funder" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" defaultValue="mutua">
                        {LITE_FUNDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                    <label className="text-xs text-slate-600">Cirujano
                      <select name="surgeonInitials" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" defaultValue="C.N.">
                        <option value="C.N.">C.N.</option>
                        <option value="C.S.">C.S.</option>
                        <option value="E.D.">E.D.</option>
                      </select>
                    </label>
                    <button type="submit" className="btn-ribera-primary md:col-span-3">Reservar provisionalmente</button>
                  </form>
                )}
                {surgeonMode && !blocked && (
                  <form
                    className="mt-4 grid gap-2 rounded-lg border border-dashed border-slate-300 p-3 md:grid-cols-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const surgeon = LITE_SURGEONS.find((item) => item.id === actor.surgeonId) ?? LITE_SURGEONS[0]!;
                      run(
                        createAvailabilityRequest(state, actor, {
                          surgeonInitials: surgeon.initials,
                          procedure: String(form.get("procedure") ?? "Consulta de disponibilidad demo"),
                          preferredDate: selected.date,
                          preferredShift: selected.shift,
                          durationMinutes: Number(form.get("durationMinutes") ?? 60),
                          funder: String(form.get("funder") ?? "mutua") as LiteFunder,
                        }),
                        "Solicitud enviada a Administración. El cirujano no reserva ni pisa la operación humana.",
                      );
                    }}
                  >
                    <p className="md:col-span-2 text-sm font-semibold">Solicitar hueco a Administración</p>
                    <label className="text-xs text-slate-600">Procedimiento demo<input name="procedure" defaultValue="Consulta de disponibilidad demo" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Duración (min)<input name="durationMinutes" type="number" defaultValue={60} className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs text-slate-600">Financiador
                      <select name="funder" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" defaultValue="mutua">
                        {LITE_FUNDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                    <button type="submit" className="btn-ribera-primary md:col-span-2">Enviar solicitud</button>
                  </form>
                )}
                {surgeonMode && (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-sm font-semibold">Mi resumen ficticio</p>
                    <ul className="mt-2 space-y-1 text-xs text-slate-700">
                      {(projection?.cases.filter((item) => item.own) ?? []).map((item) => (
                        <li key={item.id}>{item.initials} · {item.demoCode} · {item.procedure} · {item.date} · {item.durationMinutes} min</li>
                      ))}
                    </ul>
                  </div>
                )}
                {blocked && <p className="mt-3 text-sm text-slate-600">Este hueco está cerrado: no se puede ofertar ni reservar.</p>}
              </aside>
            )}
          </section>
        )}

        {tab === "capacidad" && !surgeonMode && (
          <CapacityPanel
            state={state}
            actor={actor}
            weekDates={weekDates}
            onApply={(input) => run(applyCapacityRule(state, actor, input), "Capacidad actualizada.")}
            onReopen={(target) => run(reopenCapacity(state, actor, target, "Reapertura desde cuadro de mandos Lite"), "Turno reabierto.")}
          />
        )}

        {tab === "circuito" && !surgeonMode && (
          <CircuitPanel
            state={state}
            actor={actor}
            onChange={persist}
            onError={setError}
            onNotice={setNotice}
          />
        )}

        {tab === "cierre" && !surgeonMode && (
          <ThursdayPanel
            state={state}
            actor={actor}
            onChange={persist}
            onCall={(caseId, status, arrival) => run(updateCallStatus(state, actor, caseId, status, arrival), "Llamada registrada.")}
          />
        )}

        {tab === "auditoria" && !surgeonMode && (
          <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th className="px-3 py-2">Fecha/hora</th>
                  <th className="px-3 py-2">Quién</th>
                  <th className="px-3 py-2">Acción</th>
                  <th className="px-3 py-2">Anterior</th>
                  <th className="px-3 py-2">Nuevo</th>
                  <th className="px-3 py-2">Motivo</th>
                </tr>
              </thead>
              <tbody>
                {[...state.audit].reverse().map((event) => (
                  <tr key={event.id} className="border-t">
                    <td className="px-3 py-2 text-slate-600">{new Date(event.timestamp).toLocaleString("es-ES")}</td>
                    <td className="px-3 py-2">{event.actorName} · {liteRoleLabel(event.actorRole)}</td>
                    <td className="px-3 py-2 font-medium">{formatAuditAction(event.action)}</td>
                    <td className="px-3 py-2 text-xs">{event.previousValue || "—"}</td>
                    <td className="px-3 py-2 text-xs">{event.newValue}</td>
                    <td className="px-3 py-2 text-xs">{event.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {tab === "prp" && (
          <PrpPanel state={state} actor={actor} onChange={persist} onError={setError} onNotice={setNotice} />
        )}

        {tab === "ekon" && !surgeonMode && (
          <section className="space-y-4">
            <LiteInfo>
              El puente genera un documento estructurado para la IA de EKON. El censado solo se marca cuando hay confirmación comprobable EKON-DEMO-….
            </LiteInfo>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-ribera-primary"
                onClick={() => {
                  const doc = buildEkonHandoffDocument(state, actor, "humano");
                  setEkonPreview({ json: JSON.stringify(doc, null, 2), markdown: renderEkonHandoffMarkdown(doc) });
                }}
              >
                Generar documento (clic administrativo)
              </button>
              <button
                type="button"
                className="btn-ribera-outline"
                onClick={() => {
                  const doc = buildEkonHandoffDocument(state, actor, "agente_ia");
                  setEkonPreview({ json: JSON.stringify(doc, null, 2), markdown: renderEkonHandoffMarkdown(doc) });
                }}
              >
                Generar documento (agente IA)
              </button>
              {ekonPreview && (
                <>
                  <button type="button" className="btn-ribera-secondary" onClick={() => downloadText("qxflow-lite-puente-ekon.json", ekonPreview.json, "application/json")}>
                    Descargar JSON
                  </button>
                  <button type="button" className="btn-ribera-secondary" onClick={() => downloadText("qxflow-lite-puente-ekon.md", ekonPreview.markdown, "text/markdown")}>
                    Descargar Markdown
                  </button>
                  <button
                    type="button"
                    className="rounded bg-[var(--ribera-navy)] px-3 py-2 text-sm font-semibold text-white"
                    onClick={() => {
                      const ids = casesReadyForEkonDocument(state).map((item) => item.id);
                      const fallback = state.cases.filter((item) => item.authorization === "aprobada" && item.ekonStatus !== "confirmado_ekon").map((item) => item.id);
                      run(markEkonDocumentSent(state, actor, ids.length ? ids : fallback, "humano"), "Documento marcado como enviado a la IA de EKON (simulado). El envío no marca censado.");
                    }}
                  >
                    Marcar enviado a IA EKON
                  </button>
                </>
              )}
            </div>
            {ekonPreview && (
              <div className="grid gap-3 lg:grid-cols-2">
                <pre className="max-h-96 overflow-auto rounded-xl border bg-white p-3 text-xs">{ekonPreview.markdown}</pre>
                <pre className="max-h-96 overflow-auto rounded-xl border bg-slate-900 p-3 text-xs text-slate-100">{ekonPreview.json}</pre>
              </div>
            )}
            <div className="space-y-2">
              {state.cases.filter((item) => !item.cancelled).map((item) => (
                <article key={item.id} className="rounded-lg border bg-white p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p><strong>{item.initials}</strong> · {item.demoCode} · {item.ekonStatus} · {isCensused(item) ? "censado" : "no censado"}</p>
                    {item.ekonStatus === "documento_enviado_ia_ekon" && (
                      <div className="flex gap-2">
                        <input value={confirmRef} onChange={(event) => setConfirmRef(event.target.value)} className="rounded border px-2 py-1 text-xs" />
                        <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(confirmEkonCensus(state, actor, item.id, confirmRef === "EKON-DEMO-" ? `EKON-DEMO-${item.demoCode.slice(-3)}` : confirmRef), "Acuse CENSAR registrado.")}>
                          Acuse creado
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold">Series PRP · eventos EKON por sesión</h3>
              {state.prpSeries.length === 0 && <p className="text-sm text-slate-500">No hay series PRP. Cree una en la pestaña PRP · UCC.</p>}
              {state.prpSeries.map((series) => (
                <article key={series.serieId} className="rounded-lg border bg-white p-3 text-sm">
                  <p><strong>{series.serieId}</strong> · {series.initials} · {series.demoCode}</p>
                  <ul className="mt-1 text-xs text-slate-600">
                    {buildPrpEkonEvents(state, series.serieId).map((event) => (
                      <li key={event.idempotencyKey}>{event.operation} · {event.idempotencyKey} · no crea otra historia</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold">Operaciones EKON (CENSAR / MODIFICAR / CITAR)</h3>
              {state.ekonOperations.length === 0 && <p className="text-sm text-slate-500">Todavía no hay operaciones enviadas.</p>}
              {state.ekonOperations.map((op) => (
                <article key={op.idempotencyKey} className="rounded-lg border bg-white p-3 text-sm">
                  <p><strong>{op.operation}</strong> · {op.demoCode} · {op.ackStatus} · clave {op.idempotencyKey}</p>
                  <p className="text-xs text-slate-500">Aprobador: {op.approverName} · NHC no inventado</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(["creado", "existente_verificado", "duplicado_ambiguo", "rechazado", "pendiente", "resultado_incierto"] as LiteEkonAckStatus[]).map((ack) => (
                      <button key={ack} type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(applyEkonAck(state, actor, op.idempotencyKey, ack, ack === "creado" || ack === "existente_verificado" ? `EKON-DEMO-${op.demoCode.slice(-3)}` : `EKON-DEMO-${ack}`), `Acuse ${ack} registrado.`)}>
                        {ack}
                      </button>
                    ))}
                    <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(retryEkonOperation(state, actor, op.idempotencyKey), "Reintento idempotente procesado.")}>Reintentar</button>
                    {op.reconciliationRequired && (
                      <>
                        <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(reconcileUncertainAck(state, actor, op.idempotencyKey, "existente_verificado", `EKON-DEMO-${op.demoCode.slice(-3)}`), "Conciliación: existente verificado.")}>Conciliar existente</button>
                        <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => run(reconcileUncertainAck(state, actor, op.idempotencyKey, "rechazado", "EKON-DEMO-RECHAZO"), "Conciliación: rechazado.")}>Conciliar rechazo</button>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === "escenarios" && !surgeonMode && (
          <section className="space-y-3 rounded-xl border bg-white p-4">
            <h2 className="text-lg font-semibold text-[var(--ribera-navy)]">Escenarios adversos ejecutables</h2>
            <p className="text-sm text-slate-600">Tres pruebas para Desarrollo Informático, siempre con datos ficticios.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-ribera-primary" onClick={() => { const result = runConcurrencyScenario(state); persist(result.state); setNotice(result.notice); setError(result.error ?? ""); }}>
                1. Dos administrativos, mismo hueco
              </button>
              <button type="button" className="btn-ribera-primary" onClick={() => { const result = runOccupiedClosureScenario(state); persist(result.state); setNotice(result.notice); setError(result.error ?? ""); }}>
                2. Cierre de quirófano ocupado
              </button>
              <button type="button" className="btn-ribera-primary" onClick={() => { const result = runUncertainEkonScenario(state); persist(result.state); setNotice(result.notice); setError(result.error ?? ""); }}>
                3. EKON resultado_incierto
              </button>
            </div>
            {state.lastScenarioNotice && <InlineNotice variant="success">{state.lastScenarioNotice}</InlineNotice>}
          </section>
        )}
      </main>
    </div>
  );
}

function CapacityPanel({
  state,
  actor,
  weekDates,
  onApply,
  onReopen,
}: {
  state: LiteState;
  actor: LiteActor;
  weekDates: string[];
  onApply: (input: {
    date: string;
    resourceId: LiteResourceId;
    shift: LiteShift;
    mode: "closed" | "limited";
    availableMinutes?: number;
    reasonCategory: LiteCapacityReason;
    reason: string;
  }) => void;
  onReopen: (target: { date: string; resourceId: LiteResourceId; shift: LiteShift }) => void;
}) {
  const [date, setDate] = useState(weekDates[0] ?? "");
  const [resourceId, setResourceId] = useState<LiteResourceId>("Q1");
  const [shift, setShift] = useState<LiteShift>("morning");
  const [mode, setMode] = useState<"closed" | "limited">("closed");
  const [availableMinutes, setAvailableMinutes] = useState(120);
  const [reasonCategory, setReasonCategory] = useState<LiteCapacityReason>("falta_anestesista");
  const [reason, setReason] = useState("Falta de personal (demo)");

  if (!canManageCapacity(actor.role)) {
    return <InlineNotice variant="warning">Cambie al perfil Gestor o Gestor Anestesista para limitar o cerrar quirófanos y turnos.</InlineNotice>;
  }

  return (
    <section className="space-y-4">
      <div className="rounded-xl border bg-white p-4">
        <h2 className="text-lg font-semibold text-[var(--ribera-navy)]">Cuadro de mandos · control de capacidad</h2>
        <p className="mt-1 text-sm text-slate-600">Cierre o limite un quirófano/turno por vacaciones, bajas o falta de anestesista, enfermería o TCAE. El calendario del administrativo bloqueará esos huecos.</p>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          <select value={date} onChange={(event) => setDate(event.target.value)} className="rounded border px-2 py-1.5 text-sm">
            {weekDates.map((item) => <option key={item} value={item}>{formatLiteDate(item)}</option>)}
          </select>
          <select value={resourceId} onChange={(event) => setResourceId(event.target.value as LiteResourceId)} className="rounded border px-2 py-1.5 text-sm">
            {LITE_RESOURCES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <select value={shift} onChange={(event) => setShift(event.target.value as LiteShift)} className="rounded border px-2 py-1.5 text-sm">
            {LITE_SHIFTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <select value={mode} onChange={(event) => setMode(event.target.value as "closed" | "limited")} className="rounded border px-2 py-1.5 text-sm">
            <option value="closed">Cerrar turno</option>
            <option value="limited">Limitar minutos</option>
          </select>
          {mode === "limited" && (
            <input type="number" value={availableMinutes} onChange={(event) => setAvailableMinutes(Number(event.target.value))} className="rounded border px-2 py-1.5 text-sm" />
          )}
          <select value={reasonCategory} onChange={(event) => setReasonCategory(event.target.value as LiteCapacityReason)} className="rounded border px-2 py-1.5 text-sm">
            {LITE_CAPACITY_REASONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <input value={reason} onChange={(event) => setReason(event.target.value)} className="rounded border px-2 py-1.5 text-sm md:col-span-2" />
          <button
            type="button"
            className="btn-ribera-primary"
            onClick={() => onApply({ date, resourceId, shift, mode, availableMinutes, reasonCategory, reason })}
          >
            Aplicar control de capacidad
          </button>
        </div>
      </div>
      <div className="space-y-2">
        {state.capacity.map((rule) => (
          <article key={rule.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3 text-sm">
            <p>
              {formatLiteDate(rule.date)} · {rule.resourceId} · {rule.shift === "morning" ? "Mañana" : "Tarde"} · {rule.mode === "closed" ? "Cerrado" : `Limitado a ${rule.availableMinutes} min`} · {rule.reason}
            </p>
            <button type="button" className="text-[var(--ribera-red)]" onClick={() => onReopen(rule)}>Reabrir</button>
          </article>
        ))}
      </div>
    </section>
  );
}

function CircuitPanel({
  state,
  actor,
  onChange,
  onError,
  onNotice,
}: {
  state: LiteState;
  actor: LiteActor;
  onChange: (state: LiteState) => void;
  onError: (value: string) => void;
  onNotice: (value: string) => void;
}) {
  const apply = (result: { state: LiteState; error?: string }, ok: string) => {
    if (result.error) {
      onError(result.error);
      onNotice("");
      return;
    }
    onChange(result.state);
    onError("");
    onNotice(ok);
  };

  return (
    <section className="space-y-4">
      <LiteInfo>{shadowModeNotice()}</LiteInfo>
      <div className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">Caducidad de reserva provisional</h2>
        <p className="text-sm text-slate-600">Plazo actual: {state.provisionalTtlHours} h · aviso {state.expiryWarningHours} h antes. Si no llega la tabla, se avisa y solo después se libera. Si ya hay pacientes vinculados, la caducidad queda en «Caducada · Revisión Gestor» y no se libera sola.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn-ribera-secondary" onClick={() => apply(setExpiryPolicy(state, 48, 12), "Plazo de caducidad actualizado.")}>Plazo 48 h / aviso 12 h</button>
          <button type="button" className="btn-ribera-secondary" onClick={() => { onChange(warnUpcomingExpirations(state, actor)); onNotice("Aviso de expiración próxima mostrado."); }}>Mostrar aviso de caducidad</button>
          <button type="button" className="btn-ribera-secondary" onClick={() => apply(releaseExpiredProvisionals(state, actor), "Reservas caducadas liberadas tras el aviso.")}>Liberar caducadas</button>
        </div>
        <div className="mt-3 space-y-1 text-sm">
          {state.cases.filter((item) => item.expiryReview === "caducada_revision_gestor" && !item.cancelled).map((item) => (
            <div key={`exp-${item.id}`} className="flex flex-wrap items-center gap-2">
              <span>{item.demoCode} · Caducada · Revisión Gestor</span>
              {canManageCapacity(actor.role) && (
                <>
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(resolveExpiredLinkedReservation(state, actor, item.id, "mantener", "Gestor mantiene la reserva vinculada"), "Reserva mantenida tras revisión.")}>Mantener</button>
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(resolveExpiredLinkedReservation(state, actor, item.id, "liberar", "Gestor libera la reserva vinculada"), "Reserva liberada tras revisión.")}>Liberar</button>
                </>
              )}
            </div>
          ))}
          {state.cases.filter((item) => item.requiresRevalidation && !item.cancelled).map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-2">
              <span>{item.demoCode} exige revalidación de preoperatorio/financiación.</span>
              <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(revalidateCaseAfterClose(state, actor, item.id, "Revalidación coordinador demo"), "Caso revalidado.")}>Revalidar</button>
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold text-[var(--ribera-navy)]">Delegación progresiva</h2>
        <p className="text-sm text-slate-600">Nivel actual: {state.delegationLevel === 0 ? "solo humanos" : state.delegationLevel === 1 ? "IA propone, humano valida" : "IA prepara también el documento EKON; humano confirma"}.</p>
        <div className="mt-2 flex gap-2">
          {[0, 1, 2].map((level) => (
            <button key={level} type="button" className={`rounded px-3 py-1.5 text-sm ${state.delegationLevel === level ? "bg-[var(--ribera-navy)] text-white" : "border"}`} onClick={() => onChange(setDelegationLevel(state, level as 0 | 1 | 2))}>
              Nivel {level}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">1. Solicitud de disponibilidad</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {state.requests.map((item) => (
            <li key={item.id}>{item.surgeonInitials} · {item.procedure} · {formatLiteDate(item.preferredDate)} · {item.status}</li>
          ))}
        </ul>
        <button
          type="button"
          className="btn-ribera-secondary mt-3"
          onClick={() => apply(createAvailabilityRequest(state, actor, {
            surgeonInitials: "C.S.",
            procedure: "Nueva solicitud demo",
            preferredDate: liteWeekDates(liteNextWeekStart())[1]!,
            preferredShift: "morning",
            durationMinutes: 60,
            funder: "aseguradora",
          }), "Solicitud registrada.")}
        >
          Registrar solicitud demo
        </button>
      </div>

      <div className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">2 y 3. Tabla multipaciente · IA en modo sombra</h2>
        <button type="button" className="btn-ribera-primary mt-2" onClick={() => { onChange(loadShadowTable(state, actor)); onNotice("Tabla demo cargada. La IA propone; usted valida."); }}>
          Cargar tabla simulada
        </button>
        <div className="mt-3 space-y-2">
          {state.shadowProposals.map((proposal) => (
            <article key={proposal.id} className="rounded-lg border p-3 text-sm">
              <p><strong>Fila {proposal.rowIndex}</strong> · {proposal.demoCode || "sin código"} · {proposal.initials || "sin iniciales"} · {proposal.recommendation}</p>
              {proposal.issues.length > 0 && <p className="text-xs text-amber-800">{proposal.issues.join(" · ")}</p>}
              <div className="mt-2 flex gap-2">
                <button type="button" className="rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40" disabled={proposal.validated || proposal.rejected || proposal.recommendation !== "alta"} onClick={() => apply(validateShadowProposal(state, actor, proposal.id), "Alta validada por una persona.")}>Validar alta</button>
                {proposal.recommendation !== "alta" && !proposal.validated && !proposal.rejected && (
                  <span className="text-xs text-amber-800">Requiere revisión humana: no es un alta limpia.</span>
                )}
                <button type="button" className="rounded border px-2 py-1 text-xs" disabled={proposal.validated || proposal.rejected} onClick={() => apply(rejectShadowProposal(state, actor, proposal.id, "Revisión humana"), "Propuesta rechazada.")}>Rechazar</button>
                {proposal.validated && <span className="text-xs text-emerald-700">Validada</span>}
                {proposal.rejected && <span className="text-xs text-slate-500">Rechazada</span>}
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">4. Financiación, EKON y preoperatorio</h2>
        <div className="mt-3 space-y-2">
          {state.cases.filter((item) => !item.cancelled).map((item) => (
            <article key={item.id} className="rounded-lg border p-3 text-sm">
              <p><strong>{item.initials}</strong> · {item.demoCode} · {funderLabel(item.funder)} · {item.circuitStep}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(updateAuthorization(state, actor, item.id, "aprobada"), "Financiación aprobada. Si faltaba, se propone cita de preoperatorio.")}>Aprobar financiación</button>
                <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(updateAuthorization(state, actor, item.id, "denegada"), "Financiación denegada.")}>Denegar</button>
                <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(updatePreop(state, actor, item.id, "apto"), "Preoperatorio apto.")}>Marcar preop apto</button>
                <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(updatePreop(state, actor, item.id, "exento_documentado"), "Preoperatorio exento documentado.")}>Exento documentado</button>
                <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(updatePreop(state, actor, item.id, "pendiente_pruebas"), "Preoperatorio pendiente de pruebas.")}>Pendiente pruebas</button>
                <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(updateCaseCoreFields(state, actor, item.id, { procedure: `${item.procedure} · rev` }), "Procedimiento modificado: requiere revalidación.")}>Cambiar procedimiento</button>
                <span className="text-xs text-slate-500">{item.preop} · {item.authorizationRef || "sin ref."} · vigencia {item.authorizationValidUntil} · sesiones {item.authorizedSessions}{item.requiresRevalidation ? " · requiere revalidación" : ""}{item.expiryReview ? " · Caducada · Revisión Gestor" : ""}</span>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function ThursdayPanel({
  state,
  actor,
  onChange,
  onCall,
}: {
  state: LiteState;
  actor: LiteActor;
  onChange: (state: LiteState) => void;
  onCall: (caseId: string, status: "confirmada" | "no_localizado", arrival?: string) => void;
}) {
  const checklist = buildThursdayChecklist(state);
  const emails = buildSurgeonEmailPreviews(state);
  void actor;
  return (
    <section className="space-y-4">
      <div className="rounded-xl border bg-white p-4">
        <h2 className="text-lg font-semibold text-[var(--ribera-navy)]">Cierre semanal del jueves · semana siguiente</h2>
        <p className="text-sm text-slate-600">Solo `apto` o `exento_documentado` desbloquean el check de cierre. Si cambia fecha, procedimiento o financiador, hay que revalidar antes del jueves.</p>
        <button
          type="button"
          className="btn-ribera-secondary mt-2"
          onClick={() => {
            const weekStart = toISODate(nextWeekStartDate());
            const result = closeLiteWeek(state, actor, weekStart);
            if (!result.error) onChange(result.state);
          }}
        >
          Marcar semana siguiente como cerrada
        </button>
        <div className="mt-3 space-y-2">
          {checklist.map((item) => (
            <article key={item.caseId} className="rounded-lg border p-3 text-sm">
              <p><strong>{item.initials}</strong> · {item.demoCode} · {formatLiteDate(item.date)} · {item.resource} · {item.surgeonInitials}</p>
              <p className="text-xs text-slate-600">Preop {item.preopOk ? "correcto" : "pendiente"} · Financiación {item.financingOk ? "correcta" : "pendiente"} · Llegada {item.arrivalTime}</p>
              {item.blockers.length > 0 && <p className="text-xs text-amber-800">{item.blockers.join(" · ")}</p>}
              {item.callPending && (
                <div className="mt-2 flex gap-2">
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => onCall(item.caseId, "confirmada", item.arrivalTime)}>Confirmar llamada</button>
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => onCall(item.caseId, "no_localizado")}>No localizado</button>
                </div>
              )}
              {state.closedWeeks.includes(weekStartOf(item.date)) && (
                <button
                  type="button"
                  className="mt-2 rounded border px-2 py-1 text-xs"
                  onClick={() => {
                    const result = requestPostCloseChange(state, actor, {
                      caseId: item.caseId,
                      reason: "Cambio comunicado por WhatsApp/correo tras el cierre",
                      impact: "Reprogramar fecha o avisar al paciente ficticio",
                      patch: { procedure: `${item.procedure} · postcierre` },
                    });
                    if (!result.error) onChange(result.state);
                  }}
                >
                  Registrar solicitud de cambio post-cierre
                </button>
              )}
            </article>
          ))}
        </div>
      </div>
      {state.postCloseRequests.filter((item) => item.status === "pendiente_gestor").map((request) => (
        <article key={request.id} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          <p>Solicitud post-cierre {request.id} · v{request.previousVersion} · {request.reason}</p>
          {canManageCapacity(actor.role) && (
            <button type="button" className="mt-2 rounded border px-2 py-1 text-xs" onClick={() => {
              const result = approvePostCloseChange(state, actor, request.id);
              if (!result.error) onChange(result.state);
            }}>Aprobar cambio post-cierre</button>
          )}
        </article>
      ))}
      {state.affectedNotices.length > 0 && (
        <div className="rounded-lg border bg-white p-3 text-sm">
          <p className="font-semibold">Avisos a afectados</p>
          {state.affectedNotices.map((notice) => <p key={notice.id} className="text-xs">{notice.audience}: {notice.message}</p>)}
        </div>
      )}
      <div className="space-y-3">
        <h3 className="font-semibold">Vista previa de correo por cirujano (iniciales)</h3>
        {emails.map((email) => (
          <article key={email.surgeonId} className="rounded-xl border bg-white p-4">
            <p className="text-sm font-semibold">{email.subject}</p>
            <pre className="mt-2 whitespace-pre-wrap text-xs text-slate-700">{email.body}</pre>
          </article>
        ))}
      </div>
    </section>
  );
}

function PrpPanel({
  state,
  actor,
  onChange,
  onError,
  onNotice,
}: {
  state: LiteState;
  actor: LiteActor;
  onChange: (state: LiteState) => void;
  onError: (value: string) => void;
  onNotice: (value: string) => void;
}) {
  const projection = projectPrpForRole(state, actor);
  const surgeonMode = actor.role === "cirujano";
  const defaultPrescriber = actor.surgeonId ?? LITE_SURGEONS[0]!.id;
  const [prescriberId, setPrescriberId] = useState(defaultPrescriber);
  const [numSesiones, setNumSesiones] = useState(3);
  const [intervaloDias, setIntervaloDias] = useState(14);
  const [funder, setFunder] = useState<LiteFunder>("mutua");
  const [funding, setFunding] = useState<"bono_completo" | "autorizacion_por_sesion">("bono_completo");
  const [sedation, setSedation] = useState(false);
  const firstDate = state.cases.find((item) => item.date)?.date ?? toISODate(nextWeekStartDate());

  const apply = (result: { state: LiteState; error?: string }, ok: string) => {
    if (result.error) {
      onError(result.error);
      onNotice("");
      return;
    }
    onChange(result.state);
    onError("");
    onNotice(ok);
  };

  return (
    <section className="space-y-4">
      <LiteInfo>
        UCC es un recurso independiente de Q1–Q3. La cadencia y el número de sesiones siguen la pauta del cirujano (el valor visual 3 sesiones / 14 días es solo el punto de partida). Mutua y aseguradora autorizan el bono completo por defecto.
      </LiteInfo>
      {!surgeonMode && (
        <div className="rounded-xl border bg-white p-4">
          <h2 className="font-semibold">Configuración UCC</h2>
          <div className="mt-2 grid gap-2 md:grid-cols-3">
            <label className="text-xs text-slate-600">Puestos simultáneos
              <input type="number" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={state.uccConfig.simultaneousSlots} onChange={(event) => onChange(updateUccConfig(state, { simultaneousSlots: Number(event.target.value) }))} />
            </label>
            <label className="text-xs text-slate-600">Minutos por sesión
              <input type="number" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={state.uccConfig.sessionMinutes} onChange={(event) => onChange(updateUccConfig(state, { sessionMinutes: Number(event.target.value) }))} />
            </label>
            <p className="text-xs text-slate-600">L–V mañana {state.uccConfig.morningStart}–{state.uccConfig.morningEnd} · tarde {state.uccConfig.afternoonStart}–{state.uccConfig.afternoonEnd}</p>
          </div>
        </div>
      )}
      {!surgeonMode && (
        <form
          className="rounded-xl border bg-white p-4 grid gap-2 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const surgeon = LITE_SURGEONS.find((item) => item.id === prescriberId) ?? LITE_SURGEONS[0]!;
            const created = createPrpSeries(state, actor, {
              demoCode: String(form.get("demoCode") ?? "HC-LITE-DEMO-PRP1"),
              initials: String(form.get("initials") ?? "P.R."),
              prescriberId: surgeon.id,
              prescriberName: surgeon.name,
              indication: String(form.get("indication") ?? "PRP demo"),
              numSesiones,
              intervaloDias,
              funder,
              funding,
              requiresSedation: sedation,
            });
            if (created.error || !created.serieId) {
              onError(created.error ?? "No se pudo crear la serie.");
              return;
            }
            apply(proposeAutomaticSeries(created.state, actor, created.serieId, firstDate), "Serie PRP propuesta según pauta del cirujano.");
          }}
        >
          <h2 className="font-semibold md:col-span-2">Nueva serie PRP</h2>
          <label className="text-xs text-slate-600">Código ficticio<input name="demoCode" defaultValue="HC-LITE-DEMO-PRP1" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
          <label className="text-xs text-slate-600">Iniciales<input name="initials" defaultValue="P.R." className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
          <label className="text-xs text-slate-600">Prescriptor
            <select className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={prescriberId} onChange={(event) => setPrescriberId(event.target.value)}>
              {LITE_SURGEONS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600">Indicación<input name="indication" defaultValue="PRP ambulatorio demo" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" /></label>
          <label className="text-xs text-slate-600">Nº sesiones (según pauta del cirujano)
            <input type="number" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={numSesiones} onChange={(event) => setNumSesiones(Number(event.target.value))} />
          </label>
          <label className="text-xs text-slate-600">Intervalo días (según pauta del cirujano)
            <input type="number" className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={intervaloDias} onChange={(event) => setIntervaloDias(Number(event.target.value))} />
          </label>
          <label className="text-xs text-slate-600">Financiador
            <select className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={funder} onChange={(event) => {
              const next = event.target.value as LiteFunder;
              setFunder(next);
              if (next === "mutua" || next === "aseguradora") setFunding("bono_completo");
            }}>
              {LITE_FUNDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600">Financiación
            <select className="mt-1 w-full rounded border px-2 py-1.5 text-sm" value={funding} onChange={(event) => setFunding(event.target.value as "bono_completo" | "autorizacion_por_sesion")}>
              <option value="bono_completo">Bono completo de N sesiones</option>
              <option value="autorizacion_por_sesion">Autorización por sesión (secundaria)</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600 md:col-span-2">
            <input type="checkbox" checked={sedation} onChange={(event) => setSedation(event.target.checked)} />
            Requiere sedación/anestesia (si no, local sin anestesista · exento de preanestesia)
          </label>
          <button type="submit" className="btn-ribera-primary md:col-span-2">Proponer serie automática</button>
        </form>
      )}
      <div className="space-y-3">
        {projection.series.length === 0 && <p className="text-sm text-slate-500">No hay series PRP visibles para este perfil.</p>}
        {projection.series.map((series) => {
          const sessions = projection.sessions.filter((item) => !item.anonymous && "serieId" in item && item.serieId === series.serieId);
          return (
            <article key={series.serieId} className="rounded-xl border bg-white p-4 text-sm">
              <p><strong>{series.initials}</strong> · {series.demoCode} · {series.prescriberName}</p>
              <p className="text-xs text-slate-600">{series.numSesiones} sesiones / {series.intervaloDias} días · {series.cadenceNote} · {series.funding} · preop {series.preop}{series.preopExemptionReason ? ` · ${series.preopExemptionReason}` : ""}</p>
              {series.incident && <p className="text-xs text-amber-800">Pendiente decisión del prescriptor (recuperar / adaptar / suspender). El bono no se devuelve solo.</p>}
              <ul className="mt-2 space-y-1">
                {sessions.map((session) => (
                  <li key={session.id} className="text-xs">
                    {"sessionNum" in session ? `Sesión ${session.sessionNum}/${session.sessionTotal}` : "Sesión"} · {session.date} · {session.shift} · {session.location} · {session.status}
                    {"overflowNotice" in session && session.overflowNotice ? ` · ${session.overflowNotice}` : ""}
                    {"communicated" in session && session.communicated ? " · comunicada" : ""}
                  </li>
                ))}
              </ul>
              {!surgeonMode && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(proposeAutomaticSeries(state, actor, series.serieId, firstDate), "Serie repropuesta.")}>Proponer serie automática</button>
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => {
                    const first = state.prpSessions.find((item) => item.serieId === series.serieId && item.sessionNum === 1);
                    if (first) onChange(markSessionCommunicated(state, first.id));
                  }}>Marcar S1 comunicada</button>
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(moveFirstSession(state, actor, series.serieId, firstDate), "Sesión 1 movida. Revise sesiones ya comunicadas.")}>Retrasar sesión 1</button>
                  <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => apply(cancelSecondSession(state, actor, series.serieId), "Sesión 2 anulada. Pendiente decisión del prescriptor.")}>Anular sesión 2</button>
                </div>
              )}
            </article>
          );
        })}
        {surgeonMode && projection.sessions.filter((item) => item.anonymous).map((session) => (
          <article key={session.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <p className="font-semibold">Ocupado</p>
            <p className="text-xs text-slate-600">{session.date} · {session.shift} · {session.durationMinutes} min · {session.location}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
