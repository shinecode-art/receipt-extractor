import { check, newItem, type Amount, type Item, type Receipt } from "../lib/receipt.ts";

const AMOUNT_LABELS: [Amount, string][] = [
  ["subtotal", "Subtotal"],
  ["discount", "Discount"],
  ["service_charge", "Service charge"],
  ["tax", "Tax (SST or GST)"],
  ["rounding", "Rounding"],
  ["total", "Total"],
];

type Props = { receipt: Receipt; onChange: (receipt: Receipt) => void };

export default function Editor({ receipt, onChange }: Props) {
  const set = (update: Partial<Receipt>) => onChange({ ...receipt, ...update });
  const setItem = (id: string, update: Partial<Item>) =>
    set({ items: receipt.items.map((i) => (i.id === id ? { ...i, ...update } : i)) });

  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <ul className="checks">
        {check(receipt).map((c) => (
          <li key={c.text} className={c.state}>
            {c.text}
          </li>
        ))}
        {receipt.hard_to_read.map((note, i) => (
          <li key={i} className="unknown">
            Hard to read: {note}
          </li>
        ))}
      </ul>

      <div className="fields">
        <label className="wide">
          Merchant
          <input value={receipt.merchant} onChange={(e) => set({ merchant: e.target.value })} />
        </label>
        <label>
          Date
          <input type="date" value={receipt.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label>
          Currency
          <input value={receipt.currency} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
        </label>
      </div>

      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Amount</th>
            <th>
              <span className="sr">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {receipt.items.map((item, n) => (
            <tr key={item.id}>
              <td>
                <input aria-label={`Item ${n + 1}`} value={item.description} onChange={(e) => setItem(item.id, { description: e.target.value })} />
              </td>
              <td>
                <input aria-label={`Quantity ${n + 1}`} inputMode="decimal" value={item.quantity} onChange={(e) => setItem(item.id, { quantity: e.target.value })} />
              </td>
              <td>
                <input aria-label={`Amount ${n + 1}`} inputMode="decimal" value={item.amount} onChange={(e) => setItem(item.id, { amount: e.target.value })} />
              </td>
              <td>
                <button type="button" className="quiet" aria-label={`Remove item ${n + 1}`} onClick={() => set({ items: receipt.items.filter((i) => i.id !== item.id) })}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => set({ items: [...receipt.items, newItem()] })}>
        Add item
      </button>

      <div className="fields amounts">
        {AMOUNT_LABELS.map(([key, label]) => (
          <label key={key}>
            {label}
            {/* Text keyboard for rounding, because phone number pads have no minus sign */}
            <input inputMode={key === "rounding" ? "text" : "decimal"} value={receipt[key]} onChange={(e) => set({ [key]: e.target.value })} />
          </label>
        ))}
      </div>
      <label className="tick">
        <input type="checkbox" checked={receipt.tax_included} onChange={(e) => set({ tax_included: e.target.checked })} />
        Prices already include tax
      </label>
    </form>
  );
}
