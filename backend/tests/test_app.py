"""These run the real Claude SDK against a simulated API, so they need no key and cost nothing."""

import base64
import io
import json

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfWriter

from app import main
from app.files import LONG_EDGE, MAX_FILE_BYTES, MAX_PDF_PAGES

RECEIPT = {
    "is_receipt": True, "merchant": "Kedai Kopi Contoh", "date": "2026-12-20", "currency": "MYR",
    "items": [{"description": "Teh Tarik", "quantity": 3, "amount": 10.5}],
    "subtotal": 10.5, "discount": None, "service_charge": None, "tax": 0.63, "tax_included": False,
    "rounding": 0.02, "total": 11.15, "hard_to_read": [],
}


def photo(size=(300, 500), kind="JPEG", mode="RGB", color="white", **options) -> bytes:
    out = io.BytesIO()
    Image.new(mode, size, color).save(out, kind, **options)
    return out.getvalue()


def pdf(pages=1, password=None) -> bytes:
    writer, out = PdfWriter(), io.BytesIO()
    for _ in range(pages):
        writer.add_blank_page(200, 400)
    if password:
        writer.encrypt(password, algorithm="RC4-128")
    writer.write(out)
    return out.getvalue()


def reply(data=RECEIPT, stop_reason="end_turn") -> dict:
    text = data if isinstance(data, str) else json.dumps(data)
    return {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-6",
        "content": [{"type": "text", "text": text}] if text else [],
        "stop_reason": stop_reason, "stop_sequence": None, "usage": {"input_tokens": 9, "output_tokens": 9},
    }


@pytest.fixture
def api(monkeypatch):
    """A browser, plus the simulated Claude API. The last queued reply repeats."""
    monkeypatch.setattr(main, "limit", main.HourlyLimit(30))
    state = {"requests": [], "status": 200, "replies": [reply()]}

    def handle(request: httpx2.Request) -> httpx2.Response:
        state["requests"].append(json.loads(request.content))
        queue = state["replies"]
        return httpx2.Response(state["status"], json=queue.pop(0) if len(queue) > 1 else queue[0])

    def client() -> anthropic.AsyncAnthropic:
        transport = httpx2.MockTransport(handle)
        return anthropic.AsyncAnthropic(
            api_key="test", max_retries=0, http_client=anthropic.DefaultAsyncHttpxClient(transport=transport)
        )

    main.app.dependency_overrides[main.get_client] = client
    yield TestClient(main.app), state
    main.app.dependency_overrides.clear()


def send(browser, data: bytes, name="receipt.jpg"):
    return browser.post("/api/extract", files={"file": (name, data)})


def sent_image(state) -> Image.Image:
    source = state["requests"][-1]["messages"][0]["content"][0]["source"]
    assert source["media_type"] == "image/jpeg"
    return Image.open(io.BytesIO(base64.b64decode(source["data"])))


def test_photo_becomes_data(api):
    browser, state = api
    response = send(browser, photo())
    assert response.status_code == 200, response.text
    assert response.json() == RECEIPT
    request = state["requests"][0]
    schema = request["output_config"]["format"]["schema"]
    assert set(schema["required"]) == set(RECEIPT)
    assert schema["additionalProperties"] is False


def test_sideways_photo_is_turned_and_loses_its_metadata(api):
    browser, state = api
    exif = Image.Exif()
    exif[0x0112] = 6  # stored sideways, as phones do
    exif[0x010F] = "PhoneMaker"
    send(browser, photo((500, 300), exif=exif))
    image = sent_image(state)
    assert image.size == (300, 500)
    assert not image.getexif()


def test_large_photo_is_shrunk(api):
    browser, state = api
    send(browser, photo((3000, 4000)))
    assert max(sent_image(state).size) == LONG_EDGE


def test_transparent_png_gets_a_white_background(api):
    browser, state = api
    send(browser, photo(kind="PNG", mode="RGBA", color=(0, 0, 0, 0)))
    assert min(sent_image(state).getpixel((10, 10))) > 250


def test_16_bit_scan_keeps_its_print(api):
    browser, state = api
    send(browser, photo(kind="PNG", mode="I;16", color=20_000))
    assert all(abs(c - 78) < 5 for c in sent_image(state).getpixel((10, 10)))


def test_pdf_is_sent_as_a_document(api):
    browser, state = api
    assert send(browser, pdf(), "bill.pdf").status_code == 200
    assert state["requests"][0]["messages"][0]["content"][0]["type"] == "document"


@pytest.mark.parametrize(
    ("data", "words"),
    [
        (b"", "empty"),
        (b"hello", "isn't a readable"),
        (photo()[:200], "isn't a readable"),
        (photo(kind="GIF", mode="P", color=0), "isn't a readable"),
        (b"%PDF-1.4 broken", "could not be read"),
        (pdf(password="x"), "password"),
        (pdf(MAX_PDF_PAGES + 1), "6 pages"),
        (b"x" * (MAX_FILE_BYTES + 1), "10 MB"),
        (photo((10_000, 7_000), mode="L"), "too many pixels"),
    ],
    ids=["empty", "text", "cut", "gif", "bad-pdf", "locked", "long-pdf", "big", "pixels"],
)
def test_bad_files_are_refused_before_any_cost(api, data, words):
    browser, state = api
    response = send(browser, data)
    assert response.status_code == 422
    assert words in response.json()["detail"]
    assert not state["requests"]


@pytest.mark.parametrize(
    ("answer", "status", "words"),
    [
        (reply("", "refusal"), 422, "declined"),
        (reply('{"is_receipt": tr', "max_tokens"), 422, "too long"),
        (reply("", "end_turn"), 502, "could not be read"),
        (reply({"is_receipt": True}), 502, "could not be read"),
        (reply(RECEIPT | {"is_receipt": False}), 422, "doesn't look like"),
        (reply("", "schema_enforcement_failed"), 502, "could not be read"),
    ],
    ids=["refusal", "cut-off", "no-text", "wrong-shape", "not-a-receipt", "schema"],
)
def test_unusable_answers_are_explained(api, answer, status, words):
    browser, state = api
    state["replies"] = [answer]
    response = send(browser, photo())
    assert response.status_code == status
    assert words in response.json()["detail"]


def test_schema_failure_is_retried_once(api):
    browser, state = api
    state["replies"] = [reply("", "schema_enforcement_failed"), reply()]
    assert send(browser, photo()).status_code == 200
    assert len(state["requests"]) == 2


@pytest.mark.parametrize(("status", "ours"), [(400, 502), (401, 503), (429, 503), (500, 502)])
def test_api_errors_are_explained(api, status, ours):
    browser, state = api
    state["status"] = status
    state["replies"] = [{"type": "error", "error": {"type": "x", "message": "secret detail"}}]
    response = send(browser, photo())
    assert response.status_code == ours
    assert "secret" not in response.text


def test_hourly_limit(api, monkeypatch):
    browser, state = api
    monkeypatch.setattr(main, "limit", main.HourlyLimit(2))
    assert [send(browser, photo()).status_code for _ in range(3)] == [200, 200, 429]
    assert len(state["requests"]) == 2


def test_missing_credentials(monkeypatch):
    def fail():
        raise anthropic.AnthropicError("none")

    monkeypatch.setattr(main, "shared_client", fail)
    response = send(TestClient(main.app), photo())
    assert response.status_code == 503
    assert "credentials" in response.json()["detail"]
