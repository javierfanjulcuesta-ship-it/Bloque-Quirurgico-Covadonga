import assert from "node:assert/strict";
import test from "node:test";

import { loadShadowTable, rejectShadowProposal, validateShadowProposal } from "../src/lib/lite/circuit";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";
import { proposeFromTable, simulatedMultipatientTable, shadowModeNotice } from "../src/lib/lite/shadowAi";

const admin = LITE_ACTORS[0]!;

test("shadow AI extracts demo rows and flags duplicates and errors without executing", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const proposals = proposeFromTable(simulatedMultipatientTable(now), state, now);
  assert.equal(proposals.length, 6);
  assert.equal(proposals.find((item) => item.rowIndex === 1)?.recommendation, "alta");
  assert.equal(proposals.find((item) => item.rowIndex === 2)?.recommendation, "duplicado");
  assert.equal(proposals.find((item) => item.rowIndex === 5)?.recommendation, "duplicado");
  assert.ok((proposals.find((item) => item.rowIndex === 6)?.issues.length ?? 0) >= 3);
  assert.match(shadowModeNotice(), /modo sombra/);
  assert.equal(state.cases.length, createLiteSeed(now).cases.length);
});

test("human validation is required before a shadow proposal becomes a case", () => {
  const now = new Date("2026-12-23T10:00:00");
  let state = loadShadowTable(createLiteSeed(now), admin, now);
  const clean = state.shadowProposals.find((item) => item.recommendation === "alta")!;
  const before = state.cases.length;
  const validated = validateShadowProposal(state, admin, clean.id, now);
  assert.equal(validated.error, undefined);
  assert.equal(validated.state.cases.length, before + 1);
  assert.equal(validated.state.cases.at(-1)?.status, "provisional");
  assert.equal(validated.state.audit.at(-1)?.action, "validacion_humana");

  const dirty = state.shadowProposals.find((item) => item.recommendation === "duplicado")!;
  const rejectedDirty = validateShadowProposal(state, admin, dirty.id, now);
  assert.ok(rejectedDirty.error);

  state = rejectShadowProposal(state, admin, dirty.id, "Duplicado demo", now).state;
  assert.equal(state.shadowProposals.find((item) => item.id === dirty.id)?.rejected, true);
});
