# Receipt data extractor

Turn receipt photos into checked, editable data, then download a spreadsheet.

![A made-up receipt beside its editable fields, with two checks showing that the amounts add up](screenshot.png)

*The values in this picture are test data, not a reply from Claude.*

- **Reads photos and PDFs.** Merchant, date, items, service charge, tax, rounding and total.
- **Checks the arithmetic.** Plain code adds up the printed amounts and flags a receipt that doesn't balance, which often reveals a misread number.
- **Easy to correct.** Edit any field beside the photo. The checks update as you type.

Built with Python, FastAPI, Next.js, TypeScript and the Claude API.

## How it works

1. FastAPI checks each file by its contents, turns the photo upright, shrinks it and removes metadata such as the GPS position. PDFs are sent as they are.
2. Claude reads the receipt into a fixed schema. It is told to use null for anything missing and never to calculate a value.
3. The page compares the numbers using whole thousandths, so there are no floating point errors. It handles discounts, service charge, SST and 5 sen rounding.

The checks can't catch everything. A wrong date, name or quantity won't upset the sums, so compare the result with the receipt.

## Run it

You need [uv](https://docs.astral.sh/uv/) (it installs Python for you), Node.js 22.18 or newer, and Claude API access.

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart

cd frontend
npm install
npm run build

cd ../backend
uv run uvicorn app.main:app
```

Open http://127.0.0.1:8000 and choose "Try a sample".

To work on the frontend, keep the backend running, use `npm run dev` in `frontend`, and open http://localhost:3000.

## Test it

```
cd backend
uv run pytest

cd ../frontend
npm test
```

The backend tests run the real Claude SDK against a simulated API, so they need no key and cost nothing. They don't measure how accurately real receipts are read.

## Limits

| | |
|---|---|
| Files | JPG, PNG, WebP or PDF, 10 MB each |
| PDF | 5 pages, one receipt per file |
| Photos | Very long receipts are shrunk to fit, which can make small print unreadable |
| Use | 30 receipts per hour per IP address |

## Privacy

The app stores nothing. A receipt is held in memory while it is read, then only in your browser until you reload. Files are sent to the Claude API, which has its own [data retention rules](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention).

## Before putting it online

- Set a spending limit in the Claude Console.
- Behind a proxy, start uvicorn with `--proxy-headers` and `--forwarded-allow-ips` set to the proxy's address. Otherwise all visitors share one hourly limit.
- Run one server process, because the hourly limit is kept in its memory.
- Limit the request body size at your host or proxy.

## How it was made

I built this with the help of AI coding assistants.
