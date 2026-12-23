import assert from "node:assert/strict";
import test from "node:test";

import { canMarkConfirmed, preopUnlocksThursday } from "../src/lib/lite/calendar";
import { updateAuthorization, updateCaseCoreFields, updatePreop } from "../src/lib/lite/circuit";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { evaluateSlotEfficiency } from "../src/lib/lite/efficiency";
import { applyEkonAck, markEkonDocumentSent, retryEkonOperation } from "../src/lib/lite/ekonBridge";
import { listExpiryAlerts, releaseExpiredProvisionals, warnUpcomingExpirations } from "../src/lib/lite/expiry";
import { approvePostCloseChange, closeLiteWeek, requestPostCloseChange, weekStartOf } from "../src/lib/lite/postClose";
import { createLiteSeed } from "../src/lib/lite/seed";
import { buildThursdayChecklist } from "../src/lib/lite/thursdayClose";

const admin = LITE_ACTORS[0]!;
const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;

test("expired provisional with linked patients is never auto-released", () => {
  const reservedAt = new Date("2026-12-21T10:00:00");
  const now = new Date("2026-12-23T14:00:00");
  let state = createLiteSeed(now);
  state = {
    ...state,
    cases: state.cases.map((item) =>
      item.demoCode === "HC-LITE-DEMO-003"
        ? { ...item, reservedAt: reservedAt.toISOString(), tableReceived: true, patientsLinked: true, expiryWarned: false, status: "provisional", circuitStep: "reserva_provisional" }
        : item,
    ),
  };
  const alerts = listExpiryAlerts(state, now);
  assert.ok(alerts.some((item) => item.demoCode === "HC-LITE-DEMO-003" && item.phase === "caducada"));
  state = warnUpcomingExpirations(state, admin, now);
  const released = releaseExpiredProvisionals(state, admin, now);
  const reviewed = released.state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-003")!;
  assert.equal(reviewed.cancelled, false);
  assert.equal(reviewed.expiryReview, "caducada_revision_gestor");
  assert.match(reviewed.incidentReason ?? "", /Caducada · Revisión Gestor/);
});

test("changing date, procedure or funder requires revalidation before Thursday close", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const item = state.cases.find((entry) => entry.demoCode === "HC-LITE-DEMO-002")!;
  assert.ok(item.authorizationRef);
  assert.ok(item.authorizationValidUntil);
  assert.equal(item.authorizedSessions, 1);
  const changed = updateCaseCoreFields(state, admin, item.id, { procedure: "Colecistectomía demo revisada" }, now);
  const updated = changed.state.cases.find((entry) => entry.id === item.id)!;
  assert.equal(updated.requiresRevalidation, true);
  assert.equal(canMarkConfirmed(updated).ok, false);
  const checklist = buildThursdayChecklist(changed.state, now);
  const row = checklist.find((entry) => entry.caseId === item.id);
  if (row) assert.equal(row.financingOk, false);
});

test("only apto or exento_documentado unlock Thursday preop check", () => {
  assert.equal(preopUnlocksThursday("apto"), true);
  assert.equal(preopUnlocksThursday("exento_documentado"), true);
  assert.equal(preopUnlocksThursday("sin_citar"), false);
  assert.equal(preopUnlocksThursday("citado"), false);
  assert.equal(preopUnlocksThursday("pendiente_pruebas"), false);
  assert.equal(preopUnlocksThursday("no_apto"), false);

  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const pending = state.cases.find((item) => item.preop === "citado")!;
  const cited = updatePreop(state, admin, pending.id, "citado", now);
  assert.equal(canMarkConfirmed(cited.state.cases.find((item) => item.id === pending.id)!).ok, false);
});

test("closed week blocks silent edits and versions the schedule after gestor approval", () => {
  const now = new Date("2026-12-23T10:00:00");
  let state = createLiteSeed(now);
  const item = state.cases.find((entry) => entry.demoCode === "HC-LITE-DEMO-007") ?? state.cases.find((entry) => entry.date > "2026-12-27")!;
  const weekStart = weekStartOf(item.date);
  const closed = closeLiteWeek(state, admin, weekStart, now);
  assert.equal(closed.error, undefined);
  state = closed.state;
  const silent = updateAuthorization(state, admin, item.id, "aprobada", now);
  assert.match(silent.error ?? "", /post-cierre/);
  const requested = requestPostCloseChange(state, admin, {
    caseId: item.id,
    reason: "Cambio por WhatsApp tras el cierre",
    impact: "Avisar al cirujano y reconfirmar llegada",
    patch: { procedure: `${item.procedure} · postcierre` },
  }, now);
  assert.equal(requested.error, undefined);
  const approved = approvePostCloseChange(requested.state, gestor, requested.state.postCloseRequests[0]!.id, now);
  assert.equal(approved.error, undefined);
  assert.ok(approved.state.scheduleVersions.some((entry) => entry.weekStart === weekStart && entry.version >= 2));
  assert.ok(approved.state.affectedNotices.length >= 1);
  assert.equal(approved.state.cases.find((entry) => entry.id === item.id)?.requiresRevalidation, true);
});

test("uncertain EKON result blocks blind retry and keeps a stable case id", () => {
  const now = new Date("2026-12-23T10:00:00");
  let state = createLiteSeed(now);
  const pending = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-008") ?? state.cases.find((item) => item.authorization === "aprobada")!;
  const sent = markEkonDocumentSent(state, admin, [pending.id], "humano", now);
  state = sent.state;
  const censar = state.ekonOperations.find((item) => item.caseId === pending.id && item.operation === "CENSAR")!;
  state = applyEkonAck(state, admin, censar.idempotencyKey, "resultado_incierto", "EKON-DEMO-INCIERTO", now).state;
  const retry = retryEkonOperation(state, admin, censar.idempotencyKey, now);
  assert.ok(retry.error);
  assert.equal(state.cases.find((item) => item.id === pending.id)?.id, pending.id);
  assert.equal(state.cases.filter((item) => item.demoCode === pending.demoCode).length, 1);
});

test("nearly empty threshold is explicit and ophthalmology nursing does not staff Q1/Q3", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const date = state.cases.find((item) => item.resourceId === "Q2")!.date;
  const ophthalmology = evaluateSlotEfficiency({
    date,
    resourceId: "Q2",
    shift: "morning",
    cases: state.cases.map((item) => (item.date === date && item.shift === "morning" ? { ...item, specialty: "oftalmologia", resourceId: item.resourceId === "Endoscopias" ? "Q2" : item.resourceId } : item)),
    capacity: state.capacity,
    overrides: [],
  });
  assert.match(ophthalmology.reason, /2 TCAE, 0 enfermeras Qx/);
  assert.match(ophthalmology.reason, /no cuenta como dotación de enfermería para Q1\/Q3/);

  const empty = evaluateSlotEfficiency({
    date: "2026-12-24",
    resourceId: "Q1",
    shift: "afternoon",
    cases: [],
    capacity: [],
    overrides: [],
    candidate: { durationMinutes: 60, funder: "aseguradora", specialty: "general" },
  });
  assert.equal(empty.level, "evitar");
  assert.match(empty.reason, /<90 min ocupados o <25 %/);
});
