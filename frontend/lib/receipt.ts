// What the API returns
export type Extracted = {
  merchant: string | null;
  date: string | null;
  currency: string | null;
  items: { description: string; quantity: number | null; amount: number | null }[];
  subtotal: number | null;
  discount: number | null;
  service_charge: number | null;
  tax: number | null;
  tax_included: boolean;
  rounding: number | null;
  total: number | null;
  hard_to_read: string[];
};

// What the form edits. Numbers stay as typed text, so "12." isn't changed while typing.
export type Item = { id: string; description: string; quantity: string; amount: string };
export const AMOUNTS = ["subtotal", "discount", "service_charge", "tax", "rounding", "total"] as const;
export type Amount = (typeof AMOUNTS)[number];
export type Receipt = Record<Amount, string> & {
  merchant: string;
  date: string;
  currency: string;
  items: Item[];
  tax_included: boolean;
  hard_to_read: string[];
};

export type Check = { state: "ok" | "wrong" | "unknown"; text: string };

let nextId = 0;
export const newItem = (description = "", quantity = "", amount = ""): Item => ({
  id: `item-${nextId++}`,
  description,
  quantity,
  amount,
});

const written = (n: number | null) => (n === null ? "" : String(n));
const money = (n: number | null) => (n === null ? "" : show(Math.round(n * 1000)));

export function toForm(data: Extracted): Receipt {
  const amounts = Object.fromEntries(AMOUNTS.map((k) => [k, money(data[k])])) as Record<Amount, string>;
  return {
    ...amounts,
    merchant: data.merchant ?? "",
    date: /^\d{4}-\d{2}-\d{2}$/.test(data.date ?? "") ? data.date! : "", // the date box can only show this format
    currency: data.currency ?? "",
    items: data.items.map((i) => newItem(i.description, written(i.quantity), money(i.amount))),
    tax_included: data.tax_included,
    hard_to_read: data.hard_to_read,
  };
}

/** Whole thousandths, so sums are exact. Returns null for empty text and undefined for text that isn't a number. */
export function parse(text: string): number | null | undefined {
  const clean = text.trim().replace(/,(?=\d{3}(\D|$))/g, "");
  if (!clean) return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(clean)) return undefined;
  return Math.round(Number(clean) * 1000);
}

const show = (n: number) => (n / 1000).toFixed(n % 10 ? 3 : 2);

/** Compares the printed numbers with each other. This is plain arithmetic, with no AI involved. */
export function check(receipt: Receipt): Check[] {
  const values = Object.fromEntries(AMOUNTS.map((k) => [k, parse(receipt[k])])) as Record<Amount, number | null | undefined>;
  const lines = receipt.items.map((i) => parse(i.amount));
  if (Object.values(values).includes(undefined) || lines.includes(undefined)) {
    return [{ state: "wrong", text: "One of the amounts isn't a number." }];
  }
  const { subtotal, discount, service_charge, tax, rounding, total } = values as Record<Amount, number | null>;
  const off = discount ?? 0;
  const itemSum = lines.length && !lines.includes(null) ? (lines as number[]).reduce((a, b) => a + b, 0) : null;
  const checks: Check[] = [];

  if (itemSum === null) {
    checks.push({ state: "unknown", text: "Some item amounts are missing, so the items can't be added up." });
  } else if (subtotal !== null) {
    // Shops print the subtotal either before or after the discount
    const matches = itemSum === subtotal || itemSum - off === subtotal;
    checks.push(
      matches
        ? { state: "ok", text: `The items add up to the subtotal of ${show(subtotal)}.` }
        : { state: "wrong", text: `The items add up to ${show(itemSum)}, but the subtotal is ${show(subtotal)}.` },
    );
  }

  const extras = (service_charge ?? 0) + (receipt.tax_included ? 0 : (tax ?? 0)) + (rounding ?? 0);
  const bases = itemSum !== null ? [itemSum - off] : subtotal !== null ? [subtotal - off, subtotal] : [];
  if (total === null) {
    checks.push({ state: "unknown", text: "The total is missing." });
  } else if (!bases.length) {
    checks.push({ state: "unknown", text: "There isn't enough information to check the total." });
  } else if (bases.some((base) => base + extras === total)) {
    checks.push({ state: "ok", text: `The amounts add up to the total of ${show(total)}.` });
  } else {
    checks.push({ state: "wrong", text: `The amounts add up to ${show(bases[0]! + extras)}, but the total is ${show(total)}.` });
  }
  return checks;
}

/** The overall state is the worst one: wrong, then unknown, then ok. */
export function verdict(checks: Check[]): Check["state"] {
  return checks.find((c) => c.state === "wrong")?.state ?? checks.find((c) => c.state === "unknown")?.state ?? "ok";
}

const plain = (text: string) => {
  const n = parse(text);
  return n === null ? "" : n === undefined ? cell(text) : show(n);
};

/** Quotes text, and stops a spreadsheet from running text that starts like a formula. */
export function cell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

// The first character tells Excel the file is UTF-8
const sheet = (rows: string[][]) => "\uFEFF" + rows.map((r) => r.join(",")).join("\r\n") + "\r\n";

export function receiptsCsv(receipts: Receipt[]): string {
  return sheet([
    ["Date", "Merchant", "Currency", "Subtotal", "Discount", "Service charge", "Tax", "Rounding", "Total", "Numbers add up"],
    ...receipts.map((r) => [
      cell(r.date),
      cell(r.merchant),
      cell(r.currency),
      ...AMOUNTS.map((k) => plain(r[k])),
      { ok: "Yes", wrong: "No", unknown: "Not checked" }[verdict(check(r))],
    ]),
  ]);
}

export function itemsCsv(receipts: Receipt[]): string {
  return sheet([
    ["Date", "Merchant", "Item", "Quantity", "Amount", "Currency"],
    ...receipts.flatMap((r) =>
      r.items.map((i) => [cell(r.date), cell(r.merchant), cell(i.description), cell(i.quantity), plain(i.amount), cell(r.currency)]),
    ),
  ]);
}
