import assert from "node:assert/strict";
import test from "node:test";

import {
  applyEkonAck,
  buildEkonHandoffDocument,
  buildIdempotencyKey,
  confirmEkonCensus,
  isCensused,
  markEkonDocumentSent,
  reconcileUncertainAck,
  renderEkonHandoffMarkdown,
  retryEkonOperation,
} from "../src/lib/lite/ekonBridge";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";
import { updateAuthorization } from "../src/lib/lite/circuit";

const admin = LITE_ACTORS[0]!;

test("EKON handoff v2 separates CENSAR, MODIFICAR and CITAR and never invents NHC", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const doc = buildEkonHandoffDocument(state, admin, "humano", undefined, now);
  assert.equal(doc.schema, "qxflow.ekon.handoff.v2");
  assert.equal(doc.demo, true);
  assert.equal(doc.shadowMode, true);
  assert.equal(doc.humanValidationRequired, true);
  assert.equal(doc.hospitalSystem, "EKON");
  assert.ok(doc.batchId);
  assert.equal(doc.approvedBy.userId, admin.id);
  assert.ok(doc.operations.length > 0);
  assert.ok(doc.operations.every((item) => item.demoCode.startsWith("HC-LITE-DEMO-")));
  assert.ok(doc.operations.every((item) => item.nhc === null && item.inventNhc === false));
  assert.ok(doc.operations.every((item) => item.operation === "CENSAR" || item.operation === "MODIFICAR" || item.operation === "CITAR"));
  assert.ok(doc.operations.some((item) => item.operation === "CENSAR"));
  assert.ok(doc.operations.some((item) => item.operation === "CITAR"));
  const sample = doc.operations[0]!;
  assert.equal(sample.idempotencyKey, buildIdempotencyKey(doc.batchId, sample.caseId, sample.operation, sample.version));
  const markdown = renderEkonHandoffMarkdown(doc);
  assert.match(markdown, /IA EKON/);
  assert.match(markdown, /CENSAR/);
  assert.match(markdown, /idempotencia/);
  assert.equal(markdown.includes("paciente real"), false);
});

test("census is marked only after verifiable CENSAR ack, never by generating or sending", () => {
  const now = new Date("2026-12-23T10:00:00");
  let state = createLiteSeed(now);
  const pending = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-008")!;
  assert.equal(pending.authorization, "aprobada");
  assert.equal(isCensused(pending), false);

  const generated = buildEkonHandoffDocument(state, admin, "humano", [pending.id], now);
  assert.ok(generated.operations.length > 0);
  assert.equal(isCensused(state.cases.find((item) => item.id === pending.id)!), false);

  const sent = markEkonDocumentSent(state, admin, [pending.id], "agente_ia", now);
  assert.equal(sent.error, undefined);
  state = sent.state;
  const afterSend = state.cases.find((item) => item.id === pending.id)!;
  assert.equal(afterSend.ekonStatus, "documento_enviado_ia_ekon");
  assert.equal(afterSend.censused, false);

  const bad = confirmEkonCensus(state, admin, pending.id, "sin-referencia", now);
  assert.ok(bad.error);

  const confirmed = confirmEkonCensus(state, admin, pending.id, "EKON-DEMO-008", now);
  assert.equal(confirmed.error, undefined);
  const afterConfirm = confirmed.state.cases.find((item) => item.id === pending.id)!;
  assert.equal(afterConfirm.ekonStatus, "confirmado_ekon");
  assert.equal(isCensused(afterConfirm), true);
});

test("retry with the same idempotency key does not duplicate census", () => {
  const now = new Date("2026-12-23T10:00:00");
  let state = createLiteSeed(now);
  const pending = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-008")!;
  state = markEkonDocumentSent(state, admin, [pending.id], "humano", now).state;
  state = confirmEkonCensus(state, admin, pending.id, "EKON-DEMO-008", now).state;
  const censar = state.ekonOperations.find((item) => item.caseId === pending.id && item.operation === "CENSAR")!;
  const before = state.ekonOperations.filter((item) => item.operation === "CENSAR" && item.caseId === pending.id).length;
  const retried = retryEkonOperation(state, admin, censar.idempotencyKey, now);
  assert.equal(retried.error, undefined);
  const after = retried.state.ekonOperations.filter((item) => item.operation === "CENSAR" && item.caseId === pending.id).length;
  assert.equal(after, before);
  assert.equal(retried.state.cases.find((item) => item.id === pending.id)?.censused, true);
});

test("resultado_incierto blocks blind retry until reconciliation", () => {
  const now = new Date("2026-12-23T10:00:00");
  let state = createLiteSeed(now);
  const pending = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-008")!;
  state = markEkonDocumentSent(state, admin, [pending.id], "humano", now).state;
  const censar = state.ekonOperations.find((item) => item.caseId === pending.id && item.operation === "CENSAR")!;
  state = applyEkonAck(state, admin, censar.idempotencyKey, "resultado_incierto", "EKON-DEMO-INCIERTO", now).state;
  assert.equal(state.cases.find((item) => item.id === pending.id)?.censused, false);
  const retry = retryEkonOperation(state, admin, censar.idempotencyKey, now);
  assert.ok(retry.error);
  const reconciled = reconcileUncertainAck(state, admin, censar.idempotencyKey, "existente_verificado", "EKON-DEMO-008", now);
  assert.equal(reconciled.error, undefined);
  assert.equal(reconciled.state.cases.find((item) => item.id === pending.id)?.censused, true);
});

test("approving financing does not census a case by itself", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const pending = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-001")!;
  const approved = updateAuthorization(state, admin, pending.id, "aprobada", now);
  const updated = approved.state.cases.find((item) => item.id === pending.id)!;
  assert.equal(updated.authorization, "aprobada");
  assert.equal(updated.preop, "citado");
  assert.equal(updated.censused, false);
  assert.equal(updated.ekonStatus, "pendiente_documento");
});
