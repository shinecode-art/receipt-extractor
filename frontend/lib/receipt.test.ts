import assert from "node:assert/strict";
import { test } from "node:test";
import { cell, check, itemsCsv, parse, receiptsCsv, toForm, verdict, type Extracted } from "./receipt.ts";

const cafe: Extracted = {
  merchant: "Kedai Kopi Contoh",
  date: "2026-12-20",
  currency: "MYR",
  items: [
    { description: "Nasi Lemak Ayam", quantity: 2, amount: 25.8 },
    { description: "Teh Tarik", quantity: 3, amount: 10.5 },
    { description: "Roti Canai", quantity: 2, amount: 5 },
  ],
  subtotal: 41.3,
  discount: null,
  service_charge: 4.13,
  tax: 2.48,
  tax_included: false,
  rounding: -0.01,
  total: 47.9,
  hard_to_read: [],
};
const states = (change: Partial<Extracted>) => check(toForm({ ...cafe, ...change })).map((c) => c.state);

test("a correct receipt with service charge, SST and rounding passes", () => {
  assert.deepEqual(states({}), ["ok", "ok"]);
});

test("a misread amount is caught, with both numbers shown", () => {
  const checks = check(toForm({ ...cafe, total: 41.9 }));
  assert.equal(checks[1]!.state, "wrong");
  assert.match(checks[1]!.text, /47\.90.*41\.90/);
  assert.deepEqual(states({ items: cafe.items.slice(1) }), ["wrong", "wrong"]);
});

test("a one sen difference is caught", () => {
  assert.deepEqual(states({ rounding: null }), ["ok", "wrong"]);
});

test("tax already in the prices isn't added again", () => {
  assert.deepEqual(states({ service_charge: null, rounding: null, tax_included: true, total: 41.3 }), ["ok", "ok"]);
});

test("the subtotal may be printed before or after the discount", () => {
  const rest = { discount: 1.3, service_charge: null, tax: null, rounding: null, total: 40 };
  assert.deepEqual(states({ ...rest, subtotal: 41.3 }), ["ok", "ok"]);
  assert.deepEqual(states({ ...rest, subtotal: 40 }), ["ok", "ok"]);
});

test("missing numbers are reported, not guessed", () => {
  assert.deepEqual(states({ items: [] }), ["unknown", "ok"]);
  assert.deepEqual(states({ total: null }), ["ok", "unknown"]);
  assert.deepEqual(states({ items: [], subtotal: null }), ["unknown", "unknown"]);
  assert.equal(verdict([{ state: "unknown", text: "" }, { state: "wrong", text: "" }]), "wrong");
});

test("sums that go wrong in floating point stay exact", () => {
  const items = [0.1, 0.2].map((amount) => ({ description: "x", quantity: 1, amount }));
  assert.deepEqual(states({ items, subtotal: 0.3, service_charge: null, tax: null, rounding: null, total: 0.3 }), ["ok", "ok"]);
});

test("amounts are shown with two decimals, or three when the currency has them", () => {
  for (const [n, text] of [[4.13, "4.13"], [1.1, "1.10"], [2.675, "2.675"], [500, "500.00"]] as const) {
    assert.equal(toForm({ ...cafe, total: n }).total, text);
  }
});

test("a date in another format is left blank to fill in", () => {
  assert.equal(toForm({ ...cafe, date: "20/12/2026" }).date, "");
});

test("typed numbers", () => {
  assert.equal(parse("1,234.50"), 1234500);
  assert.equal(parse("-0.02"), -20);
  assert.equal(parse("12."), 12000);
  assert.equal(parse(" "), null);
  for (const bad of ["abc", "1.2.3", "1,5", "-"]) assert.equal(parse(bad), undefined, bad);
  assert.deepEqual(check({ ...toForm(cafe), tax: "2.4x" }).map((c) => c.state), ["wrong"]);
});

test("CSV is quoted and can't run formulas", () => {
  assert.equal(cell('Tea, "hot"'), '"Tea, ""hot"""');
  assert.equal(cell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  const lines = receiptsCsv([toForm(cafe)]).trim().split("\r\n");
  assert.equal(lines[1], "2026-12-20,Kedai Kopi Contoh,MYR,41.30,,4.13,2.48,-0.01,47.90,Yes");
  assert.equal(itemsCsv([toForm(cafe)]).trim().split("\r\n").length, 4);
});
