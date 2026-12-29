"""Checks an uploaded receipt and prepares it for the model."""

import base64
import io
from typing import Any

from PIL import Image, ImageOps
from pypdf import PdfReader

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 60_000_000
MAX_PDF_PAGES = 5
LONG_EDGE = 2576  # The model shrinks anything larger, so sending more only costs time
FORMATS = ("JPEG", "PNG", "WEBP")


class FileProblem(ValueError):
    """The message is shown to the visitor."""


def prepare(data: bytes) -> dict[str, Any]:
    """Returns the content block for the API. The type comes from the bytes, not the file name."""
    if not data:
        raise FileProblem("That file is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise FileProblem("That file is larger than 10 MB.")
    if data.startswith(b"%PDF-"):
        check_pdf(data)
        return block("document", "application/pdf", data)
    return block("image", "image/jpeg", clean_image(data))


def block(kind: str, media_type: str, data: bytes) -> dict[str, Any]:
    encoded = base64.standard_b64encode(data).decode("ascii")
    return {"type": kind, "source": {"type": "base64", "media_type": media_type, "data": encoded}}


def check_pdf(data: bytes) -> None:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise FileProblem("That PDF is password protected.")
        pages = len(reader.pages)
    except FileProblem:
        raise
    except Exception as problem:  # pypdf raises many kinds of error on damaged files
        raise FileProblem("That PDF could not be read.") from problem
    if not pages:
        raise FileProblem("That PDF has no pages.")
    if pages > MAX_PDF_PAGES:
        raise FileProblem(f"That PDF has {pages} pages. The limit is {MAX_PDF_PAGES}.")


def clean_image(data: bytes) -> bytes:
    """Turns the photo upright, shrinks it, and drops metadata such as the GPS position."""
    try:
        with Image.open(io.BytesIO(data), formats=FORMATS) as image:
            if image.width * image.height > MAX_PIXELS:
                raise FileProblem("That photo has too many pixels. Please use a smaller one.")
            upright = ImageOps.exif_transpose(image)
            if upright.mode.startswith("I"):
                # 16-bit grey, as some scanners make. A plain convert would turn nearly all of it white.
                upright = upright.convert("I").point(lambda v: v / 257).convert("L")
            upright = upright.convert("RGBA")
    except FileProblem:
        raise
    except Exception as problem:  # damaged files fail in many ways while decoding
        raise FileProblem("That file isn't a readable JPG, PNG, WebP or PDF.") from problem
    page = Image.new("RGB", upright.size, "white")  # so transparent areas don't turn black
    page.paste(upright, mask=upright.getchannel("A"))
    page.thumbnail((LONG_EDGE, LONG_EDGE), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    page.save(out, "JPEG", quality=92)
    return out.getvalue()
