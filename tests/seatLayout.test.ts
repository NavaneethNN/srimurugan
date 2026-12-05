import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SEAT_LAYOUT, listSeats, matchSeat, parseRowSpec, pickerLines, seatKey, validateLayout, type SeatLayout } from "../src/lib/seatLayout";

test("default layout matches the Sri Murugan auditorium (441 seats)", () => {
  assert.deepEqual(validateLayout(DEFAULT_SEAT_LAYOUT), []);
  const seats = listSeats(DEFAULT_SEAT_LAYOUT);
  assert.equal(seats.length, 441);
  const count = (section: string, row?: string) => seats.filter((s) => s.sectionId === section && (!row || s.rowLabel === row)).length;
  assert.equal(count("box-a"), 12);
  assert.equal(count("box-b"), 12);
  assert.equal(count("first-class", "A"), 26);
  for (const row of "BCDEFGHIKLMNOPQRS") assert.equal(count("first-class", row), 21, `row ${row}`);
  assert.equal(count("first-class", "J"), 17);
  assert.equal(count("first-class", "T"), 17);
});

test("row specs: ranges, aisles and empty slots", () => {
  assert.deepEqual(parseRowSpec(". . 1-2 | 3-4"), [[null, null, 1, 2], [3, 4]]);
  assert.throws(() => parseRowSpec("1-4 | x"), /Can't read "x"/);
  assert.throws(() => parseRowSpec("5-2"), /Invalid seat range/);
});

test("customers' seat text is matched to the real seat code", () => {
  assert.deepEqual(matchSeat(DEFAULT_SEAT_LAYOUT, "E12"), { ok: true, code: "E12" });
  assert.deepEqual(matchSeat(DEFAULT_SEAT_LAYOUT, "Row e, seat 12"), { ok: true, code: "E12" });
  assert.deepEqual(matchSeat(DEFAULT_SEAT_LAYOUT, "box a 7"), { ok: true, code: "Box A 7" });
  assert.deepEqual(matchSeat(DEFAULT_SEAT_LAYOUT, "A26"), { ok: true, code: "A26" });
  for (const bad of ["A27", "B22", "J18", "T18", "U1", "Box A 13", "Screen 1 - N15"]) {
    assert.equal(matchSeat(DEFAULT_SEAT_LAYOUT, bad).ok, false, bad);
  }
});

test("blocked seats exist but cannot be chosen", () => {
  const layout: SeatLayout = { ...DEFAULT_SEAT_LAYOUT, blocked: ["H5", "Box B 1"] };
  assert.match((matchSeat(layout, "h5") as { error: string }).error, /not available/);
  assert.equal(matchSeat(layout, "Box B 1").ok, false);
  assert.equal(matchSeat(layout, "H6").ok, true);
  const boxB = pickerLines(layout).find((line) => line.key === "box-b")!;
  assert.equal(boxB.seats.length, 12);
  assert.equal(boxB.seats.find((seat) => seat.number === 1)!.blocked, true);
});

test("picker offers one line per row, and one per box", () => {
  const lines = pickerLines(DEFAULT_SEAT_LAYOUT);
  assert.deepEqual(lines.slice(0, 3).map((line) => line.label), ["Box A", "Box B", "Row A"]);
  assert.equal(lines.length, 2 + 20);
  assert.deepEqual(lines.find((line) => line.label === "Row J")!.seats.map((seat) => seat.number), Array.from({ length: 17 }, (_, i) => i + 1));
});

test("layout validation catches duplicates and bad rows", () => {
  const dup: SeatLayout = { version: 1, blocked: [], sections: [{ id: "x", name: "X", rows: [{ label: "A", spec: "1-3" }, { label: "A", spec: "3-4" }] }] };
  assert.ok(validateLayout(dup).some((problem) => /A3 appears twice/.test(problem)));
  const bad: SeatLayout = { version: 1, blocked: [], sections: [{ id: "x", name: "X", rows: [{ label: "A", spec: "1-4 | ?" }] }] };
  assert.ok(validateLayout(bad).length > 0);
  assert.deepEqual(validateLayout(null), ["Layout is malformed."]);
  assert.equal(seatKey("Box A 7"), "BOXA7");
});
