import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { cancelOrReleaseCase, createProvisionalReservation } from "../src/lib/lite/circuit";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";

const admin = LITE_ACTORS[0]!;

test("lite audit records who, when, previous, next and reason", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const created = createProvisionalReservation(state, admin, {
    demoCode: "HC-LITE-DEMO-501",
    initials: "Y.Z.",
    procedure: "Alta demo",
    resourceId: "Q2",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 45,
    funder: "privado",
    surgeonInitials: "C.N.",
  }, now);
  assert.equal(created.error, undefined);
  const alta = created.state.audit.at(-1)!;
  assert.equal(alta.action, "alta");
  assert.equal(alta.actorName, admin.name);
  assert.equal(alta.actorRole, "gestion-citas");
  assert.equal(alta.previousValue, "");
  assert.match(alta.newValue, /HC-LITE-DEMO-501/);
  assert.ok(alta.timestamp);

  const cancelled = cancelOrReleaseCase(created.state, admin, created.caseId!, "cancelacion", "Cancelación demo", now);
  const last = cancelled.state.audit.at(-1)!;
  assert.equal(last.action, "cancelacion");
  assert.equal(last.reason, "Cancelación demo");
  assert.match(last.previousValue, /HC-LITE-DEMO-501/);
});

test("lite modules never import prisma or production APIs", () => {
  const files = [
    "src/lib/lite/store.ts",
    "src/lib/lite/circuit.ts",
    "src/lib/lite/ekonBridge.ts",
    "src/components/lite/LiteApp.tsx",
    "src/lib/lite/booking.ts",
    "src/app/lite/page.tsx",
    "src/lib/lite/access.ts",
  ];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.equal(source.includes("prisma"), false, file);
    assert.equal(source.includes("/api/reservations"), false, file);
    assert.equal(source.includes("DATABASE_URL"), false, file);
  }
});
