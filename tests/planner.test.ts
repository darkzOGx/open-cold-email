import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as planner from "../src/lib/sending-window";

const monday = new Date("2026-12-14T07:00:00Z");

test("the 28-day plan follows the original table, honors lower caps and freezes while paused", () => {
  assert.equal(typeof planner.ramp, "function");
  const source = readFileSync("tests/fixtures/schedule_table.py", "utf8");
  const reference = source
    .split("RAMP: list[int] = [")[1]
    .split("]")[0]
    .replace(/#.*$/gm, "")
    .split(",")
    .map(Number)
    .filter(Boolean);
  assert.equal(reference.length, 28);
  assert.deepEqual(
    reference.map((_, i) => planner.ramp(i + 1, 35)),
    reference,
  );
  assert.equal(planner.ramp(0, 35), 0);
  assert.equal(planner.ramp(29, 35), 35);
  assert.equal(planner.ramp(90, 18), 18);
  assert.equal(planner.ramp(2, 0), 0);
  assert.equal(planner.warmupDay(3, new Date("2026-12-11T23:30Z"), monday), 6);
  assert.equal(planner.warmupDay(3, null, monday), 3);
});

test("warmup slots use weekdays in UTC and never compress a missed window into a burst", () => {
  assert.equal(typeof planner.slotFor, "function");
  assert.deepEqual(planner.slotFor(5, monday), { current: 1, remaining: 5 });
  assert.deepEqual(planner.slotFor(5, new Date("2026-12-14T06:59Z")), { current: 0, remaining: 5 });
  assert.deepEqual(planner.slotFor(5, new Date("2026-12-14T18:59Z")), { current: 5, remaining: 1 });
  for (const date of ["2026-12-14T19:00Z", "2026-12-13T12:00Z", "2026-12-12T10:50Z"])
    assert.deepEqual(planner.slotFor(5, new Date(date)), { current: 0, remaining: 0 });
});

test("forecast deduplicates shared SMTP capacity and keeps follow-ups with their assigned mailbox", () => {
  assert.equal(typeof planner.forecast, "function");
  const a = { id: "a", pool: "shared", available: 14, outreachEnabled: true };
  const b = { id: "b", pool: "b", available: 18, outreachEnabled: true };
  const mailboxes = [a, b, { ...a, id: "alias" }, { ...b, id: "blocked", outreachEnabled: false }];
  const work = { newContacts: 41, followups: { a: 4, b: 21 } };
  assert.deepEqual(planner.forecast(mailboxes, ["a", "alias", "blocked"], work), {
    capacity: 14,
    followups: 4,
    starts: 10,
    waiting: 52,
  });
  assert.deepEqual(planner.forecast(mailboxes, ["a", "b"], work), {
    capacity: 32,
    followups: 22,
    starts: 10,
    waiting: 34,
  });
  assert.equal(planner.forecast(mailboxes, [], work).waiting, 66);
});
