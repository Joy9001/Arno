"""Statement extraction: inspect_import, submit_import, and main-agent import_statement tool."""

from __future__ import annotations

import io
import zipfile
from datetime import date
from pathlib import Path
from typing import cast

import pytest
from pydantic_ai import ModelRetry
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import FunctionModel

from arno.agent.builder import build_agent
from arno.agent.deps import AgentDeps
from arno.agent.toolset import import_statement
from arno.importers.checks import OPENING_MISSING
from arno.importers.extract import (
    ExtractedAccount,
    ExtractedRow,
    ExtractedStatement,
    finalize_extracted,
    names_account,
)
from arno.importers.pipeline import set_manual_opening
from arno.importers.statements import inspect_import, open_import, prepare_import, submit_import
from arno.ledger.accounts import create_account
from arno.tools import sandbox as sandbox_tools
from tests.fixtures import import_helpers as helpers
from tests.import_fixtures import sbi_csv, statement_from_csv

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


def _statement(*, closing: int = 55_000, **extra) -> ExtractedStatement:
    return ExtractedStatement(
        account=ExtractedAccount(name="SBI savings", institution="SBI"),
        closing=closing,
        period_start="2026-04-01",
        period_end="2026-04-30",
        rows=[
            ExtractedRow(
                date="2026-04-05", description="UPI/DR/5551/TEA STALL", debit=45_000, balance=55_000
            )
        ],
        **extra,
    )


def _sandbox(monkeypatch, handler) -> list[str]:
    """Route the sandbox client's HTTP through `handler`, which gets each submitted script."""
    import httpx

    seen: list[str] = []

    def respond(request: httpx.Request) -> httpx.Response:
        import json

        code = json.loads(request.content)["code"]
        seen.append(code)
        return httpx.Response(200, json=handler(code))

    real = sandbox_tools.run_python
    transport = httpx.MockTransport(respond)
    monkeypatch.setattr(
        sandbox_tools,
        "run_python",
        lambda conn, **kwargs: real(conn, **kwargs, transport=transport),
    )
    return seen


async def test_inspect_routes_images_to_ocr_and_csv_to_script(ledger, monkeypatch):
    seen = _sandbox(
        monkeypatch,
        lambda code: {
            "ok": True,
            "stdout": "",
            "stderr": "",
            "result_json": "# Statement\nBalance 550",
        },
    )
    att_img = await helpers.attachment(ledger, PNG, name="page.png", content_type="image/png")
    from arno.importers.pipeline import create_import

    imp_img = (await create_import(ledger, attachment_id=att_img))["id"]
    res_img = await inspect_import(ledger, imp_img, sandbox_url="http://sandbox:8001")
    assert res_img["ok"] is True
    assert res_img["status"] == "ready_script"
    assert "Balance 550" in res_img["preview"]
    assert res_img["reader_code"]
    assert "_images" not in res_img
    assert len(seen) == 1

    imp_csv = await helpers.upload(ledger, sbi_csv())
    res_csv = await inspect_import(ledger, imp_csv, sandbox_url="http://sandbox:8001")
    assert res_csv["ok"] is True
    assert res_csv["status"] == "ready_script"
    assert res_csv["attachment_id"].startswith("att_")
    assert "preview" in res_csv
    assert len(seen) == 1


@pytest.mark.parametrize(
    "result",
    [
        {"ok": False, "stdout": "", "stderr": "OCR failed", "result_json": None},
        {"ok": True, "stdout": "", "stderr": "", "result_json": None},
        {"ok": True, "stdout": "", "stderr": "", "result_json": "  \n"},
    ],
)
async def test_inspect_falls_back_to_vision_when_ocr_fails(ledger, monkeypatch, result):
    seen = _sandbox(monkeypatch, lambda code: result)
    att_id = await helpers.attachment(ledger, PNG, name="page.png", content_type="image/png")
    from arno.importers.pipeline import create_import

    import_id = (await create_import(ledger, attachment_id=att_id))["id"]
    res = await inspect_import(ledger, import_id, sandbox_url="http://sandbox:8001")
    assert res["status"] == "ready_vision"
    assert res["_images"] == [(PNG, "image/png")]
    assert len(seen) == 1


async def test_inspect_vision_bypass_skips_ocr(ledger, monkeypatch):
    seen = _sandbox(monkeypatch, lambda code: {})
    att_id = await helpers.attachment(ledger, PNG, name="page.png", content_type="image/png")
    from arno.importers.pipeline import create_import

    import_id = (await create_import(ledger, attachment_id=att_id))["id"]
    res = await inspect_import(
        ledger, import_id, sandbox_url="http://sandbox:8001", use_vision=True
    )
    assert res["status"] == "ready_vision"
    assert res["_images"] == [(PNG, "image/png")]
    assert not seen


async def test_inspect_locked_pdf_sets_needs_password_and_returns_card(ledger):
    locked = (Path(__file__).parent / "fixtures" / "locked-1234.pdf").read_bytes()
    import_id = await helpers.upload(ledger, locked, name="locked.pdf")

    assert await prepare_import(ledger, import_id) == "needs_password"
    res = await inspect_import(ledger, import_id, sandbox_url="http://sandbox:8001")
    assert res["ok"] is True
    assert res["status"] == "needs_password"
    assert res["card"] == {"card": "import", "import_id": import_id}


async def test_a_zip_of_one_statement_is_unwrapped_and_several_are_refused(ledger):
    def archive(*names: str) -> bytes:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as bundle:
            for name in names:
                bundle.writestr(name, sbi_csv())
        return buffer.getvalue()

    many = await helpers.upload(ledger, archive("a.csv", "b.csv"), name="both.zip")
    res_many = await inspect_import(ledger, many, sandbox_url="http://sandbox:8001")
    assert res_many["ok"] is False
    assert "one statement at a time" in res_many["error"]
    assert await ledger.fetchval("SELECT status FROM imports WHERE id = $1", many) == "failed"

    one = await helpers.upload(ledger, archive("only.csv"), name="one.zip")
    res_one = await inspect_import(ledger, one, sandbox_url="http://sandbox:8001")
    assert res_one["ok"] is True
    assert res_one["status"] == "ready_script"
    stored = await ledger.fetchval(
        "SELECT a.data FROM imports i JOIN attachments a ON a.id = i.attachment_id WHERE i.id = $1",
        one,
    )
    assert bytes(stored) == sbi_csv()


async def test_submit_import_runs_script_and_returns_errors_to_agent(ledger, monkeypatch):
    account = await create_account(
        ledger,
        kind="bank",
        name="SBI savings",
        institution="SBI",
        last4="6789",
        opening_balance_paise=24567890,
        opening_balance_as_of=date(2026, 3, 31),
    )
    data = sbi_csv()
    good = statement_from_csv(data, **helpers.PROFILES["sbi"])
    bad = good.model_copy(update={"closing": 1})
    import_id = await helpers.upload(ledger, data, account_id=account["id"])
    seen = _sandbox(
        monkeypatch,
        lambda code: (
            {
                "ok": False,
                "stdout": "",
                "stderr": "Traceback: boom",
                "result_json": None,
            }
            if code == "ERR"
            else {
                "ok": True,
                "stdout": "",
                "stderr": "",
                "result_json": {"GOOD": good, "BAD": bad}[code].model_dump(mode="json"),
            }
        ),
    )

    err_res = await submit_import(
        ledger, import_id, script="ERR", sandbox_url="http://sandbox:8001"
    )
    assert err_res["ok"] is False
    assert "boom" in err_res["error"]

    bad_res = await submit_import(
        ledger, import_id, script="BAD", sandbox_url="http://sandbox:8001"
    )
    assert bad_res["ok"] is False
    assert "Balance check failed" in bad_res["error"]
    assert await ledger.fetchval("SELECT status FROM imports WHERE id = $1", import_id) == "parsing"

    ok_res = await submit_import(
        ledger, import_id, script="GOOD", sandbox_url="http://sandbox:8001"
    )
    assert ok_res["ok"] is True
    assert ok_res["status"] == "review"
    assert ok_res["card"] == {"card": "import", "import_id": import_id}
    assert seen == ["ERR", "BAD", "GOOD"]
    assert await ledger.fetchval("SELECT count(*) FROM statement_lines") == 3
    first = await ledger.fetchrow(
        "SELECT id FROM statement_lines WHERE import_id = $1 LIMIT 1", import_id
    )
    await ledger.execute(
        "UPDATE statement_lines SET match_state = 'ignored' WHERE id = $1", first["id"]
    )
    for result in (
        await inspect_import(ledger, import_id, sandbox_url="http://sandbox:8001"),
        await submit_import(ledger, import_id, script="GOOD", sandbox_url="http://sandbox:8001"),
    ):
        assert result["status"] == "review"
        assert result["card"] == {"card": "import", "import_id": import_id}
    await finalize_extracted(ledger, import_id, good)
    assert (
        await ledger.fetchval("SELECT match_state FROM statement_lines WHERE id = $1", first["id"])
        == "ignored"
    )
    assert seen == ["ERR", "BAD", "GOOD"]


async def test_submit_vision_missing_opening_parks_and_non_statement_ends(ledger):
    card = await helpers.card(ledger)
    att_id = await helpers.attachment(ledger, PNG, name="page.png", content_type="image/png")
    from arno.importers.pipeline import create_import

    import_id = (await create_import(ledger, attachment_id=att_id, account_id=card["id"]))["id"]
    stmt = ExtractedStatement(
        account=ExtractedAccount(name="Slice card", institution="Slice"),
        closing=-142_800,
        period_start="2026-04-01",
        period_end="2026-04-30",
        rows=[ExtractedRow(date="2026-04-01", description="BLINKIT", debit=42_800)],
    )
    res = await submit_import(ledger, import_id, statement=stmt, sandbox_url="http://sandbox:8001")
    assert res["ok"] is True
    assert res["status"] == "needs_input"
    assert res["reason"] == OPENING_MISSING
    assert res["card"] == {"card": "import", "import_id": import_id}
    assert await ledger.fetchval("SELECT count(*) FROM statement_lines") == 1
    assert (await inspect_import(ledger, import_id, sandbox_url="http://sandbox:8001"))[
        "status"
    ] == "needs_input"
    assert (
        await submit_import(ledger, import_id, statement=stmt, sandbox_url="http://sandbox:8001")
    )["status"] == "needs_input"
    line_id = await ledger.fetchval(
        "SELECT id FROM statement_lines WHERE import_id = $1", import_id
    )
    await set_manual_opening(ledger, import_id=import_id, opening_paise=100_000)
    await finalize_extracted(ledger, import_id, stmt)
    assert (
        await ledger.fetchval("SELECT id FROM statement_lines WHERE import_id = $1", import_id)
        == line_id
    )
    assert (await ledger.fetchval("SELECT review FROM imports WHERE id = $1", import_id))[
        "manual_opening_paise"
    ] == -100_000

    att_other = await helpers.attachment(
        ledger, PNG + b"other", name="slip.png", content_type="image/png"
    )
    other_id = (await create_import(ledger, attachment_id=att_other))["id"]
    non_stmt = await submit_import(
        ledger,
        other_id,
        statement=ExtractedStatement(is_statement=False),
        sandbox_url="http://sandbox:8001",
    )
    assert non_stmt["ok"] is True
    assert non_stmt["status"] == "not_a_statement"
    assert "card" not in non_stmt


async def test_agent_can_recheck_an_unconfirmed_opening_without_reextracting(ledger):
    card = await helpers.card(ledger)
    import_id = await helpers.upload(ledger, PNG, account_id=card["id"])
    stmt = ExtractedStatement(
        opening=0,
        closing=-4_200,
        period_start="2026-04-01",
        period_end="2026-04-30",
        rows=[ExtractedRow(date="2026-04-03", description="Purchase", debit=4_200)],
    )
    sandbox_url = "http://sandbox:8001"
    for result in (
        await submit_import(ledger, import_id, statement=stmt, sandbox_url=sandbox_url),
        await inspect_import(ledger, import_id, sandbox_url=sandbox_url),
        await submit_import(ledger, import_id, statement=stmt, sandbox_url=sandbox_url),
    ):
        assert result["check"] == "VERIFIED"
        assert result["opening_paise"] is None
        assert result["opening_source"] == "parser-zero"
        assert result["opening_evidenced"] is False
        assert result["opening_required"] is True

    await set_manual_opening(ledger, import_id=import_id, opening_paise=0)
    result = await inspect_import(ledger, import_id, sandbox_url=sandbox_url)
    assert result["status"] == "review"
    assert result["opening_paise"] == 0
    assert result["opening_source"] == "manual"
    assert result["opening_evidenced"] is True
    assert result["opening_required"] is False


async def test_open_import_opens_once_and_never_resets_a_review(ledger):
    attachment_id = await helpers.attachment(ledger, sbi_csv())

    first = await open_import(ledger, attachment_id)
    assert first["status"] in {"parsing", "needs_password"}
    assert (await open_import(ledger, attachment_id))["import_id"] == first["import_id"]
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 1

    await ledger.execute("UPDATE imports SET status = 'review' WHERE id = $1", first["import_id"])
    again = await open_import(ledger, attachment_id)
    assert (again["import_id"], again["status"]) == (first["import_id"], "review")
    assert await ledger.fetchval("SELECT status FROM imports") == "review"


def test_check_statement_out_of_period_includes_offending_dates_and_emi_guidance():
    from arno.importers.checks import check_statement

    result = check_statement(
        [{"date": "2026-07-12", "debit": 280_497, "credit": 0}],
        opening=0,
        closing=-280_497,
        period=("2026-07-25", "2026-08-24"),
        manual_opening=0,
    )
    assert result["status"] == "DISCREPANCY"
    assert "2026-07-12" in result["reason"]
    assert "EMI" in result["reason"]


async def test_cycle_only_card_statement_verifies_after_unpaid_prior_cycle(ledger):
    from arno.importers.commit import commit_import
    from arno.importers.pipeline import import_payload
    from arno.ledger.movements import record_transfer

    bank = await helpers.bank(ledger, name="SBI Savings", institution="SBI", last4="8008")
    card = await helpers.card(ledger, last4="3753")

    # Cycle 1 (Jun): unpaid closing balance -202300 (-₹2,023.00).
    imp1 = await helpers.upload(ledger, b"slice-jun\n", account_id=card["id"])
    stmt1 = ExtractedStatement(
        account=ExtractedAccount(name=card["name"], institution="Slice", account_number="3753"),
        opening=0,
        closing=-202_300,
        period_start="2026-05-25",
        period_end="2026-06-24",
        rows=[ExtractedRow(date="2026-06-05", description="June spend", debit=202_300)],
    )
    res1 = await submit_import(ledger, imp1, statement=stmt1, sandbox_url="http://sandbox:8001")
    assert res1["status"] == "review"
    await set_manual_opening(ledger, import_id=imp1, opening_paise=0)
    await commit_import(ledger, imp1)

    # User paid the June bill from SBI before Cycle 2's end.
    await record_transfer(
        ledger,
        date=date(2026, 7, 7),
        description="Repayment",
        from_account_id=bank["id"],
        to_account_id=card["id"],
        amount_paise=202_300,
    )

    # Cycle 2 (Jul): cycle-only statement where 0 - 679892 == -679892 (omits prior -202300 & repay).
    imp2 = await helpers.upload(ledger, b"slice-jul\n", account_id=card["id"])
    stmt2 = ExtractedStatement(
        account=ExtractedAccount(name=card["name"], institution="Slice", account_number="3753"),
        opening=None,
        closing=-679_892,
        period_start="2026-06-25",
        period_end="2026-07-24",
        rows=[ExtractedRow(date="2026-07-10", description="July spend", debit=679_892)],
    )
    res2 = await submit_import(ledger, imp2, statement=stmt2, sandbox_url="http://sandbox:8001")
    assert res2["status"] == "review"
    assert res2["check"] == "VERIFIED"
    assert res2["opening_source"] == "cycle-only"

    payload2 = await import_payload(ledger, imp2)
    assert payload2["opening_adjustment_paise"] == 0
    assert payload2["closing_adjustment_paise"] == 0
    committed = await commit_import(ledger, imp2)
    assert committed["adjustment_paise"] == 0

    # If a cycle row (e.g. EMI) is missing, cycle_check also fails total_ok and rejects the import.
    imp3 = await helpers.upload(ledger, b"slice-aug\n", account_id=card["id"])
    stmt3 = ExtractedStatement(
        account=ExtractedAccount(name=card["name"], institution="Slice", account_number="3753"),
        opening=None,
        closing=-500_000,
        period_start="2026-07-25",
        period_end="2026-08-24",
        rows=[ExtractedRow(date="2026-08-05", description="Aug spend", debit=219_503)],
    )
    res3 = await submit_import(ledger, imp3, statement=stmt3, sandbox_url="http://sandbox:8001")
    assert res3["ok"] is False


async def test_import_statement_opens_an_import_from_an_attachment_id(ledger):
    attachment_id = await helpers.attachment(ledger, sbi_csv())

    result = await import_statement(None, attachment_id=attachment_id)  # pyrefly: ignore

    opened = await ledger.fetchval("SELECT id FROM imports WHERE attachment_id = $1", attachment_id)
    assert cast(dict, result.return_value)["import_id"] == opened

    with pytest.raises(ModelRetry):
        await import_statement(None)  # pyrefly: ignore


async def test_empty_statement_in_review_is_not_extracted_again(ledger, monkeypatch):
    account = await helpers.bank(ledger)
    import_id = await helpers.upload(ledger, sbi_csv(), account_id=account["id"])
    stmt = ExtractedStatement(
        opening=100_000,
        closing=100_000,
        period_start="2026-04-01",
        period_end="2026-04-30",
        empty_statement=True,
    )
    result = await submit_import(
        ledger, import_id, statement=stmt, sandbox_url="http://sandbox:8001"
    )
    assert result["status"] == "review"
    seen = _sandbox(monkeypatch, lambda code: {})
    result = await submit_import(
        ledger, import_id, script="again", sandbox_url="http://sandbox:8001"
    )
    assert result["status"] == "review"
    assert result["card"] == {"card": "import", "import_id": import_id}
    assert not seen


async def test_submit_import_missing_account_returns_error_then_accepts_account_id(ledger):
    att_id = await helpers.attachment(ledger, PNG, name="sbi.png", content_type="image/png")
    from arno.importers.pipeline import create_import

    import_id = (await create_import(ledger, attachment_id=att_id))["id"]
    stmt = ExtractedStatement(
        account=ExtractedAccount(name="SBI Savings", institution="SBI"),
        opening=100_000,
        closing=120_000,
        period_start="2026-04-01",
        period_end="2026-04-30",
        rows=[ExtractedRow(date="2026-04-05", description="SALARY", credit=20_000)],
    )
    missing = await submit_import(
        ledger, import_id, statement=stmt, sandbox_url="http://sandbox:8001"
    )
    assert missing["ok"] is False
    assert "account_id" in missing["error"]
    assert "card" not in missing
    assert await ledger.fetchval("SELECT status FROM imports WHERE id = $1", import_id) == "parsing"

    account = await create_account(
        ledger, kind="bank", name="SBI Savings", institution="SBI", last4="1234"
    )
    ok = await submit_import(
        ledger,
        import_id,
        statement=stmt,
        account_id=account["id"],
        sandbox_url="http://sandbox:8001",
    )
    assert ok["ok"] is True
    assert ok["status"] == "review"
    assert ok["card"] == {"card": "import", "import_id": import_id}


async def test_main_agent_drives_import_statement_tool(ledger, monkeypatch):
    account = await create_account(
        ledger,
        kind="bank",
        name="SBI savings",
        institution="SBI",
        last4="6789",
        opening_balance_paise=24567890,
        opening_balance_as_of=date(2026, 3, 31),
    )
    data = sbi_csv()
    good = statement_from_csv(data, **helpers.PROFILES["sbi"])
    att_id = await helpers.attachment(ledger, PNG, name="page.png", content_type="image/png")
    from arno.importers.pipeline import create_import

    import_id = (await create_import(ledger, attachment_id=att_id, account_id=account["id"]))["id"]
    seen = _sandbox(
        monkeypatch,
        lambda code: {
            "ok": True,
            "stdout": "",
            "stderr": "",
            "result_json": good.model_dump(mode="json") if code == "GOOD" else "# Statement",
        },
    )

    def script(messages, info) -> ModelResponse:
        del info
        returns = [
            part
            for msg in messages
            for part in getattr(msg, "parts", [])
            if isinstance(part, ToolReturnPart) and part.tool_name == "import_statement"
        ]
        if not returns:
            return ModelResponse(parts=[ToolCallPart("import_statement", {"import_id": import_id})])
        if len(returns) == 1:
            assert "# Statement" in str(returns[0].content)
            if not any(
                isinstance(part, ToolReturnPart) and part.tool_name == "run_python"
                for message in messages
                for part in message.parts
            ):
                return ModelResponse(
                    parts=[ToolCallPart("run_python", {"import_id": import_id, "code": "EXPLORE"})]
                )
            return ModelResponse(
                parts=[ToolCallPart("import_statement", {"import_id": import_id, "script": "GOOD"})]
            )
        return ModelResponse(parts=[TextPart("Ready for review.")])

    agent = build_agent(model=FunctionModel(script))
    await agent.run(
        f"Import statement {import_id}.",
        deps=AgentDeps(conversation_id="cnv_imp"),
    )

    assert await ledger.fetchval("SELECT status FROM imports WHERE id = $1", import_id) == "review"
    assert "EXPLORE" in seen


def test_a_line_names_an_account_by_its_name_or_last_four_but_not_a_bank_code_alone():
    hdfc = {"kind": "bank", "name": "HDFC Savings", "institution": "HDFC Bank", "last4": "4821"}
    assert names_account("TRANSFER TO SAVINGS 4821", hdfc, only_card=False)
    assert not names_account("UPI/DR/123/SWIGGY/HDFC", hdfc, only_card=False)
    card = {"kind": "card", "name": "Slice card", "institution": "Slice", "last4": "4242"}
    assert names_account("CC PAYMENT", card, only_card=True)
    assert not names_account("CC PAYMENT", card, only_card=False)


async def test_a_statement_line_naming_one_other_account_is_suggested_as_a_transfer(ledger):
    here = await helpers.bank(ledger, name="SBI Salary", institution="SBI", last4="7710")
    other = await helpers.bank(ledger, name="HDFC Savings", institution="HDFC", last4="4821")
    import_id = await helpers.upload(ledger, sbi_csv(), account_id=here["id"])
    await helpers.finalize(
        ledger,
        import_id,
        [helpers.row("TRANSFER TO SAVINGS 4821", debit=125_000)],
        opening=100_000,
        closing=-25_000,
    )

    detail = await ledger.fetchrow(
        "SELECT match_detail FROM statement_lines WHERE import_id = $1", import_id
    )
    assert detail["match_detail"]["suggested_transfer_account_id"] == other["id"]
