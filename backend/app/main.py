"""HTTP API for the receipt extractor. Also serves the built frontend when it exists.

Nothing is stored: a receipt lives in memory while it is being read, then only in the visitor's browser.
"""

import logging
import time
from collections import defaultdict, deque
from functools import lru_cache
from pathlib import Path
from typing import Annotated

import anthropic
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles

from .extract import ExtractionProblem, Receipt, read_receipt
from .files import MAX_FILE_BYTES, FileProblem, prepare

log = logging.getLogger(__name__)
app = FastAPI(title="Receipt data extractor")


class HourlyLimit:
    def __init__(self, count: int) -> None:
        self.count = count
        self.used: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, visitor: str) -> bool:
        now = time.monotonic()
        for key in [k for k, times in self.used.items() if times[-1] < now - 3600]:
            del self.used[key]
        times = self.used[visitor]
        while times and times[0] < now - 3600:
            times.popleft()
        if len(times) >= self.count:
            return False
        times.append(now)
        return True


limit = HourlyLimit(30)


@lru_cache
def shared_client() -> anthropic.AsyncAnthropic:
    """Finds credentials in the environment, or in an `ant auth login` profile."""
    return anthropic.AsyncAnthropic()


def get_client() -> anthropic.AsyncAnthropic:
    try:
        return shared_client()
    except anthropic.AnthropicError as problem:
        log.error("No usable Claude API credentials: %s", problem)
        raise HTTPException(503, "The server has no Claude API credentials yet. See the README.") from problem


@app.post("/api/extract")
async def extract(
    request: Request,
    client: Annotated[anthropic.AsyncAnthropic, Depends(get_client)],
    file: Annotated[UploadFile, File()],
) -> Receipt:
    data = await file.read(MAX_FILE_BYTES + 1)
    try:
        block = await run_in_threadpool(prepare, data)
    except FileProblem as problem:
        raise HTTPException(422, str(problem)) from problem
    if not limit.allow(request.client.host if request.client else "unknown"):
        raise HTTPException(429, "You've reached the limit of 30 receipts an hour. Please come back later.")
    try:
        return await read_receipt(client, block)
    except ExtractionProblem as problem:
        raise HTTPException(problem.status, str(problem)) from problem


FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "out"
if FRONTEND.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
