"""Plain-Python statement inspection, unlocking, and sandbox-backed submission."""

from __future__ import annotations

import asyncio
from typing import Any
from weakref import WeakKeyDictionary

from pydantic import ValidationError

from arno.db.conn import Connection
from arno.importers.extract import ExtractedStatement, assess, finalize_extracted, retryable_reason
from arno.importers.pipeline import _set_status, create_import, import_payload
from arno.importers.readers import (
    MAX_DOC_PAGES,
    DocError,
    image_media_type,
    in_pdf_worker,
    is_locked,
    pdf_pages,
    preview_text,
    render_pages,
    sniff,
    unlock,
    unwrap_zip,
)
from arno.tools import sandbox as sandbox_tools

MAX_SCANNED_PAGES = 12

_SCAN_READER = """\
from pathlib import Path

from liteparse import LiteParse

def read_scan(target_pages=None):
    source = next(path for path in Path.cwd().iterdir() if path.name != 'script.py')
    scan = source.rename('scan.{suffix}')
    return LiteParse(
        ocr_backend='ocria-nano',
        output_format='markdown',
        image_mode='off',
        keep_headers_footers=True,
        continue_on_page_error=False,
        ocr_failure_fatal=True,
        target_pages=target_pages,
    ).parse(scan).text
"""
# Serialize sandbox extraction runs per event loop so parallel imports do not starve on CPU.
_SANDBOX_GATES: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = (
    WeakKeyDictionary()
)


def _review_result(detail: dict[str, Any]) -> dict[str, Any]:
    result = {
        "ok": True,
        "import_id": detail["import_id"],
        "status": detail["status"],
        "account": detail["account"],
        "period": detail["period"],
        "counts": detail["counts"],
        "check": detail["check"],
        "opening_paise": detail["opening_paise"] if detail["opening_evidenced"] else None,
        "closing_paise": detail["closing_paise"],
        "opening_source": detail["opening_source"],
        "opening_evidenced": detail["opening_evidenced"],
        "opening_required": detail["opening_required"],
        "reason": detail["reason"],
    }
    if detail["status"] == "review" or detail["opening_required"]:
        result["card"] = {"card": "import", "import_id": detail["import_id"]}
    return result


def _has_staged_rows(row: Any) -> bool:
    return row["status"] == "review" or (
        row["status"] == "needs_input" and row["check_status"] is not None
    )


def _sandbox_gate() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    gate = _SANDBOX_GATES.get(loop)
    if gate is None:
        gate = asyncio.Semaphore(1)
        _SANDBOX_GATES[loop] = gate
    return gate


async def prepare_import(conn: Connection, import_id: str) -> str:
    """Check whether the stored file is locked and set the import's initial status."""
    data = await conn.fetchval(
        """
        SELECT a.data FROM imports i JOIN attachments a ON a.id = i.attachment_id
        WHERE i.id = $1 AND a.data IS NOT NULL AND a.purged_at IS NULL
        """,
        import_id,
    )
    if data is None:
        raise ValueError("The stored statement file is gone. Upload it again.")
    locked = await in_pdf_worker(lambda: is_locked(bytes(data)))
    status = "needs_password" if locked else "parsing"
    await _set_status(conn, import_id, status)
    return status


async def open_import(conn: Connection, attachment_id: str) -> dict[str, str]:
    """Open the import for a stored file, or return the one already importing it."""
    opened = await create_import(conn, attachment_id=attachment_id)
    # A new import starts in `parsing`. One that moved on (or the same file imported before,
    # under another attachment) keeps its state: re-preparing would reset a finished review.
    if opened["attachment_id"] != attachment_id or opened["status"] != "parsing":
        return {"import_id": opened["id"], "status": opened["status"]}
    return {"import_id": opened["id"], "status": await prepare_import(conn, opened["id"])}


async def unlock_import(conn: Connection, import_id: str, password: str) -> str:
    """Open a locked import's file with the card's password and store it unlocked."""
    row = await conn.fetchrow(
        """
        SELECT a.id AS attachment_id, a.data
        FROM imports i JOIN attachments a ON a.id = i.attachment_id
        WHERE i.id = $1 AND a.data IS NOT NULL AND a.purged_at IS NULL
        """,
        import_id,
    )
    if row is None:
        raise ValueError("The stored statement file is gone. Upload it again.")
    data = bytes(row["data"])
    unlocked = await in_pdf_worker(lambda: unlock(data, password))
    await conn.execute(
        "UPDATE attachments SET data = $1, unlocked_at = now() WHERE id = $2",
        unlocked,
        row["attachment_id"],
    )
    return await prepare_import(conn, import_id)


async def inspect_import(
    conn: Connection, import_id: str, *, sandbox_url: str, use_vision: bool = False
) -> dict[str, Any]:
    """Inspect an import's file and return what the main agent needs next."""
    row = await conn.fetchrow(
        """
        SELECT i.status, i.check_status, a.id AS attachment_id, a.filename, a.data
        FROM imports i LEFT JOIN attachments a ON a.id = i.attachment_id
        WHERE i.id = $1
        """,
        import_id,
    )
    if row is None:
        raise ValueError(f"No such import {import_id!r}.")
    if _has_staged_rows(row):
        return _review_result(await import_payload(conn, import_id))
    if row["status"] in ("committed", "rejected"):
        return {
            "ok": True,
            "import_id": import_id,
            "status": row["status"],
            "message": f"Import is already {row['status']}.",
        }
    if row["data"] is None:
        return {
            "ok": False,
            "error": "The stored statement file is gone. Ask the user to upload it again.",
        }
    attachment_id = str(row["attachment_id"])
    filename = str(row["filename"] or "statement")
    data = bytes(row["data"])
    try:
        kind = sniff(data)
        if kind == "zip":
            data = unwrap_zip(data)
            kind = sniff(data)
            await conn.execute(
                "UPDATE attachments SET data = $1, unlocked_at = now() WHERE id = $2",
                data,
                attachment_id,
            )
    except DocError as exc:
        await _set_status(conn, import_id, "failed", reason=exc.message)
        return {"ok": False, "error": exc.message}

    if await in_pdf_worker(lambda: is_locked(data)):
        await _set_status(conn, import_id, "needs_password")
        return {
            "ok": True,
            "import_id": import_id,
            "status": "needs_password",
            "filename": filename,
            "card": {"card": "import", "import_id": import_id},
        }

    if kind in ("doc", "ole_other", "zip"):
        reason = "Arno can't read this kind of file. Upload a PDF, CSV, or spreadsheet."
        await _set_status(conn, import_id, "failed", reason=reason)
        return {"ok": False, "error": reason}

    pages = text_pages = 0
    if kind == "pdf":
        try:
            pages, text_pages = await in_pdf_worker(lambda: pdf_pages(data))
        except DocError as exc:
            await _set_status(conn, import_id, "failed", reason=exc.message)
            return {"ok": False, "error": exc.message}
        if pages > MAX_DOC_PAGES:
            reason = (
                f"This PDF has {pages} pages; the limit is {MAX_DOC_PAGES}. "
                "Download shorter date ranges."
            )
            await _set_status(conn, import_id, "failed", reason=reason)
            return {"ok": False, "error": reason}

    if kind == "image" or (kind == "pdf" and text_pages == 0):
        if kind == "pdf" and pages > MAX_SCANNED_PAGES:
            reason = (
                f"This scanned PDF has {pages} pages; the limit is {MAX_SCANNED_PAGES}. "
                "Upload the bank's text-based PDF or CSV, or split the scan."
            )
            await _set_status(conn, import_id, "failed", reason=reason)
            return {"ok": False, "error": reason}
        media_type = "application/pdf" if kind == "pdf" else image_media_type(data)
        if media_type is None:
            reason = "Use a PNG, JPEG, or WebP image of the statement."
            await _set_status(conn, import_id, "failed", reason=reason)
            return {"ok": False, "error": reason}
        if not use_vision:
            reader_code = _SCAN_READER.format(suffix=media_type.split("/")[1])
            async with _sandbox_gate():
                result = await sandbox_tools.run_python(
                    conn,
                    code=reader_code + "\nimport json\n"
                    "Path('result.json').write_text(json.dumps(read_scan('1')[:3000]))\n",
                    attachment_ids=[attachment_id],
                    sandbox_url=sandbox_url,
                )
            preview = result["result_json"]
            if result["ok"] and isinstance(preview, str) and preview.strip():
                return {
                    "ok": True,
                    "import_id": import_id,
                    "status": "ready_script",
                    "attachment_id": attachment_id,
                    "filename": filename,
                    "kind": kind,
                    "pages": pages or 1,
                    "preview": preview,
                    "reader_code": reader_code,
                }
        images = (
            [(page, "image/png") for page in await in_pdf_worker(lambda: render_pages(data))]
            if kind == "pdf"
            else [(data, media_type)]
        )
        return {
            "ok": True,
            "import_id": import_id,
            "status": "ready_vision",
            "attachment_id": attachment_id,
            "filename": filename,
            "kind": kind,
            "pages": len(images),
            "_images": images,
        }

    preview = await in_pdf_worker(lambda: preview_text(data, kind))
    return {
        "ok": True,
        "import_id": import_id,
        "status": "ready_script",
        "attachment_id": attachment_id,
        "filename": filename,
        "kind": kind,
        "pages": pages,
        "preview": preview[:3000],
    }


async def submit_import(
    conn: Connection,
    import_id: str,
    *,
    script: str | None = None,
    statement: ExtractedStatement | None = None,
    account_id: str | None = None,
    sandbox_url: str,
) -> dict[str, Any]:
    """Run an extraction script (or validate a vision-read statement) and move to review."""
    if (script is None) == (statement is None):
        raise ValueError("Pass either `script` or `statement`, not both.")
    row = await conn.fetchrow(
        """
        SELECT i.status, i.check_status, a.id AS attachment_id, a.data
        FROM imports i LEFT JOIN attachments a ON a.id = i.attachment_id
        WHERE i.id = $1
        """,
        import_id,
    )
    if row is None:
        raise ValueError(f"No such import {import_id!r}.")
    if _has_staged_rows(row):
        return _review_result(await import_payload(conn, import_id))
    if row["status"] in ("committed", "rejected"):
        return {
            "ok": True,
            "import_id": import_id,
            "status": row["status"],
            "message": f"Import is already {row['status']}.",
        }
    if row["data"] is None:
        return {
            "ok": False,
            "error": "The stored statement file is gone. Ask the user to upload it again.",
        }
    attachment_id = str(row["attachment_id"])
    data = bytes(row["data"])
    if await in_pdf_worker(lambda: is_locked(data)):
        await _set_status(conn, import_id, "needs_password")
        return {
            "ok": True,
            "import_id": import_id,
            "status": "needs_password",
            "card": {"card": "import", "import_id": import_id},
        }
    if account_id is not None:
        valid_account = await conn.fetchval(
            "SELECT id FROM v_accounts "
            "WHERE id = $1 AND active AND kind IN ('bank', 'card', 'wallet', 'cash')",
            account_id,
        )
        if valid_account is None:
            raise ValueError(f"No active bank, card, wallet, or cash account {account_id!r}.")
        await conn.execute(
            "UPDATE imports SET account_id = $1, updated_at = now() WHERE id = $2 "
            "AND status NOT IN ('review', 'committed', 'rejected') "
            "AND NOT (status = 'needs_input' AND check_status IS NOT NULL)",
            account_id,
            import_id,
        )

    if script is not None:
        async with _sandbox_gate():
            result = await sandbox_tools.run_python(
                conn,
                code=script,
                attachment_ids=[attachment_id],
                sandbox_url=sandbox_url,
            )
        if not result["ok"]:
            detail = (result["stderr"] or result["stdout"])[-1500:]
            return {"ok": False, "error": f"The script failed: {detail}"}
        try:
            extracted = ExtractedStatement.model_validate(result["result_json"])
        except ValidationError as exc:
            return {
                "ok": False,
                "error": f"result.json is missing or invalid: {str(exc)[:1200]}",
            }
    else:
        assert statement is not None
        extracted = statement

    text = await in_pdf_worker(lambda: preview_text(data, sniff(data)))
    if extracted.is_statement:
        found = await assess(conn, import_id, extracted, text=text)
        if found.account is None:
            return {
                "ok": False,
                "error": (
                    "No matching account exists in the ledger yet for this statement. Check "
                    "accounts with run_query, create the account with update_setup (or ask the "
                    "user which account it belongs to), and call import_statement again with "
                    "account_id."
                ),
            }
    reason = await retryable_reason(conn, import_id, extracted, text=text)
    if reason is not None:
        return {
            "ok": False,
            "error": (
                f"Balance check failed: {reason}. Fix the script or extracted statement and call "
                "import_statement again."
            ),
        }
    await finalize_extracted(conn, import_id, extracted, text=text)
    return _review_result(await import_payload(conn, import_id))


__all__ = [
    "MAX_SCANNED_PAGES",
    "inspect_import",
    "prepare_import",
    "submit_import",
    "unlock_import",
]
