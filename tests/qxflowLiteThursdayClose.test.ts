import assert from "node:assert/strict";
import test from "node:test";

import { createLiteSeed } from "../src/lib/lite/seed";
import { buildSurgeonEmailPreviews, buildThursdayChecklist, nextWeekCases } from "../src/lib/lite/thursdayClose";
import { liteNextWeekStart, liteWeekDates } from "../src/lib/lite/dates";

test("thursday checklist only includes next week fictitious patients", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const nextDates = new Set(liteWeekDates(liteNextWeekStart(now)));
  const cases = nextWeekCases(state, now);
  assert.ok(cases.length >= 4);
  assert.ok(cases.every((item) => nextDates.has(item.date)));
  const checklist = buildThursdayChecklist(state, now);
  assert.equal(checklist.length, cases.length);
  assert.ok(checklist.some((item) => item.callPending));
  assert.ok(checklist.some((item) => !item.financingOk));
});

test("surgeon email previews contain only that surgeon's patients and initials", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const emails = buildSurgeonEmailPreviews(state, now);
  assert.ok(emails.length >= 2);
  for (const email of emails) {
    assert.match(email.body, /DEMOSTRACIÓN/);
    assert.match(email.body, /iniciales/);
    assert.equal(email.body.includes("Paciente Real"), false);
    const otherInitials = state.cases
      .filter((item) => item.surgeonId !== email.surgeonId)
      .map((item) => item.initials);
    const next = nextWeekCases(state, now).filter((item) => item.surgeonId === email.surgeonId);
    assert.equal(email.patientCount, next.length);
    for (const item of next) {
      assert.match(email.body, new RegExp(item.initials.replace(".", "\\.")));
    }
    for (const initials of otherInitials) {
      const belongsToThisSurgeonNextWeek = next.some((item) => item.initials === initials);
      if (!belongsToThisSurgeonNextWeek) {
        assert.equal(email.body.includes(`- ${initials} ·`), false);
      }
    }
  }
});
