"use client";

import { useRef, useState, type DragEvent } from "react";
import { check, itemsCsv, receiptsCsv, toForm, verdict, type Extracted, type Receipt } from "../lib/receipt.ts";
import Editor from "./editor";

type Entry = {
  id: number;
  name: string;
  url: string;
  isPdf: boolean;
  file: File;
  state: "waiting" | "reading" | "done" | "failed";
  problem?: string;
  receipt?: Receipt;
};

const LABEL = { ok: "Adds up", wrong: "Check numbers", unknown: "Partly checked" };

async function extract(file: File): Promise<Receipt> {
  const body = new FormData();
  body.append("file", file);
  let response: Response;
  try {
    response = await fetch("/api/extract", { method: "POST", body });
  } catch {
    throw Error("The server could not be reached. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(typeof data?.detail === "string" ? data.detail : "Something went wrong. Please try again.");
  return toForm(data as Extracted);
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Page() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const removed = useRef(new Set<number>());

  const change = (id: number, update: Partial<Entry>) =>
    setEntries((all) => all.map((e) => (e.id === id ? { ...e, ...update } : e)));

  // One at a time, so a big batch doesn't hit the AI service all at once
  function read(entry: Entry) {
    change(entry.id, { state: "waiting", problem: undefined });
    queue.current = queue.current.then(async () => {
      if (removed.current.has(entry.id)) return;
      change(entry.id, { state: "reading" });
      try {
        change(entry.id, { state: "done", receipt: await extract(entry.file) });
      } catch (problem) {
        change(entry.id, { state: "failed", problem: (problem as Error).message });
      }
    });
  }

  function add(files: File[]) {
    if (!files.length) return;
    const added = files.map(
      (file): Entry => ({
        id: nextId.current++,
        name: file.name,
        url: URL.createObjectURL(file),
        isPdf: file.type === "application/pdf",
        file,
        state: "waiting",
      }),
    );
    setNotice("");
    setEntries((all) => [...all, ...added]);
    setSelected(added[0]!.id);
    added.forEach(read);
  }

  async function addSample() {
    try {
      const response = await fetch("/sample-receipt.png");
      if (!response.ok) throw Error();
      add([new File([await response.blob()], "sample-receipt.png", { type: "image/png" })]);
    } catch {
      setNotice("The sample could not be loaded.");
    }
  }

  function remove(entry: Entry) {
    removed.current.add(entry.id);
    URL.revokeObjectURL(entry.url);
    const rest = entries.filter((e) => e.id !== entry.id);
    setEntries((all) => all.filter((e) => e.id !== entry.id));
    if (selected === entry.id) setSelected(rest.at(-1)?.id ?? null);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    add([...event.dataTransfer.files]);
  }

  const current = entries.find((e) => e.id === selected);
  const done = entries.flatMap((e) => (e.receipt ? [e.receipt] : []));

  return (
    <main>
      <header>
        <h1>Receipt data extractor</h1>
        <p>Add receipt photos, check what was read, and download a spreadsheet.</p>
      </header>

      <section
        className={dragging ? "drop over" : "drop"}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        <button className="primary" onClick={() => picker.current?.click()}>
          Add receipts
        </button>
        <button onClick={addSample}>Try a sample</button>
        <p>Drop files here too. JPG, PNG, WebP or PDF, up to 10 MB each.</p>
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          aria-label="Receipt files"
          onChange={(e) => {
            add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        {notice && <p role="alert">{notice}</p>}
      </section>

      {entries.length > 0 && (
        <div className="work">
          <nav aria-label="Receipts">
            <ul>
              {entries.map((e) => {
                const state = e.receipt && verdict(check(e.receipt));
                return (
                  <li key={e.id}>
                    <button aria-current={e.id === selected} onClick={() => setSelected(e.id)}>
                      <strong>{e.receipt?.merchant || e.name}</strong>
                      <span className={`state ${state ?? e.state}`}>
                        {state ? LABEL[state] : { waiting: "Waiting", reading: "Reading…", failed: "Not read", done: "" }[e.state]}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="exports">
              <button disabled={!done.length} onClick={() => download("receipts.csv", receiptsCsv(done))}>
                Download receipts
              </button>
              <button disabled={!done.length} onClick={() => download("receipt-items.csv", itemsCsv(done))}>
                Download items
              </button>
            </div>
          </nav>

          {current && (
            <section className="detail" key={current.id} aria-label={current.name}>
              <div className="paper">
                {current.isPdf ? (
                  <a href={current.url} target="_blank" rel="noopener">
                    Open {current.name}
                  </a>
                ) : (
                  <a href={current.url} target="_blank" rel="noopener">
                    <img src={current.url} alt={`Your receipt, ${current.name}. Opens full size.`} />
                  </a>
                )}
                <button className="quiet" onClick={() => remove(current)}>
                  Remove this receipt
                </button>
              </div>
              <div aria-live="polite">
                {current.receipt ? (
                  <Editor receipt={current.receipt} onChange={(receipt) => change(current.id, { receipt })} />
                ) : current.state === "failed" ? (
                  <div className="message">
                    <p>{current.problem}</p>
                    <button onClick={() => read(current)}>Try again</button>
                  </div>
                ) : (
                  <p className="message">Reading the receipt. This can take a little while.</p>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      <footer>
        <p>
          Files are sent to an AI service to be read. This app doesn’t save them, and your list is cleared when you close
          or reload the page. AI can misread numbers, so compare the result with your receipt.
        </p>
      </footer>
    </main>
  );
}
