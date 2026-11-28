"""A statement attached in chat is imported by its upload, never by the chat turn."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from pydantic_ai import UsageLimits
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo

from arno.agent import capabilities
from tests.agent_helpers import streaming_model, streaming_steps
from tests.import_fixtures import sbi_csv


def _upload(client) -> dict:
    response = client.post(
        "/api/attachments",
        files={"file": ("sbi.csv", sbi_csv(), "text/csv")},
        data={"purpose": "statement"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _body(
    message_id: str, attachment_id: str, text: str | None = None, import_id: str | None = None
) -> dict:
    parts: list[dict] = []
    if text is not None:
        parts.append({"type": "text", "text": text})
    parts.append(
        {
            "type": "data-statement",
            "data": {
                "attachment_id": attachment_id,
                "filename": "sbi.csv",
                "detected_kind": "text",
                "password": "never-send-this",
                **({"import_id": import_id} if import_id else {}),
            },
        }
    )
    return {
        "id": "thread_statement",
        "trigger": "submit-message",
        "messageId": message_id,
        "messages": [{"id": message_id, "role": "user", "parts": parts}],
    }


def _model(seen: list[Any]):
    def script(messages, info: AgentInfo) -> ModelResponse:
        del info
        seen.extend(messages)
        return ModelResponse(parts=[TextPart("Noted.")])

    return streaming_model(script)


def _events(response) -> list[dict]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in response.text.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def test_request_limit_keeps_statement_cards_and_explains_how_to_continue(
    session_client, monkeypatch
):
    monkeypatch.setattr(capabilities, "TURN_LIMITS", UsageLimits(request_limit=1))
    locked_pdf = (Path(__file__).parent / "fixtures" / "locked-1234.pdf").read_bytes()
    upload = session_client.post(
        "/api/attachments",
        files={"file": ("locked.pdf", locked_pdf, "application/pdf")},
        data={"purpose": "statement"},
    )
    assert upload.status_code == 201
    locked = upload.json()
    pending = _upload(session_client)
    body = _body("client_statement_limit", locked["id"], "Review these statements")
    body["messages"][0]["parts"].extend(_body("unused", pending["id"])["messages"][0]["parts"])
    model = streaming_model(
        lambda messages, info: ModelResponse(
            parts=[ToolCallPart("import_statement", {"import_id": locked["import_id"]})]
        )
    )
    with session_client.app.state.agent.override(model=model):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 200
    events = _events(response)
    kinds = [event["type"] for event in events]
    assert "error" not in kinds
    assert kinds.index("data-card") < kinds.index("data-ending") < kinds.index("finish")
    note = events[kinds.index("data-ending")]["data"]["note"]
    assert "request limit" in note
    assert "Continue in chat" in note
    thread = session_client.get("/api/threads/thread_statement/messages").json()
    assert not thread["running"]
    reply = next(message for message in thread["messages"] if message["role"] == "assistant")
    assert any(
        part["type"] == "data-ending" and part["data"]["note"] == note for part in reply["parts"]
    )
    assert any(
        part["type"] == "data-card" and part["data"]["import_id"] == locked["import_id"]
        for part in reply["parts"]
    )
    assert session_client.get(f"/api/imports/{pending['import_id']}").json()["status"] == "parsing"
    monkeypatch.setattr(capabilities, "TURN_LIMITS", UsageLimits(request_limit=2))
    resume = {
        "id": body["id"],
        "trigger": "submit-message",
        "messages": [
            {
                "id": "client_statement_continue",
                "role": "user",
                "parts": [
                    {
                        "type": "text",
                        "text": f"Please import statement {pending['import_id']} (sbi.csv).",
                    }
                ],
            }
        ],
    }
    model = streaming_steps(
        ModelResponse(
            parts=[ToolCallPart("import_statement", {"import_id": pending["import_id"]})]
        ),
        ModelResponse(parts=[TextPart("Ready to read.")]),
    )
    with session_client.app.state.agent.override(model=model):
        continued = _events(session_client.post("/api/chat", json=resume))
    result = next(
        event["output"] for event in continued if event["type"] == "tool-output-available"
    )
    assert (result["import_id"], result["status"]) == (pending["import_id"], "ready_script")


async def test_the_model_sees_the_statement_marker_and_never_the_password(session_client, ledger):
    attachment = _upload(session_client)
    body = _body(
        "client_statement_text",
        attachment["id"],
        "Review this statement",
        attachment["import_id"],
    )
    seen: list[Any] = []

    with session_client.app.state.agent.override(model=_model(seen)):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 200, response.text
    events = _events(response)
    assert sum(event["type"] == "start" for event in events) == 1
    assert sum(event["type"] == "finish" for event in events) == 1
    assert sum(event["type"] == "data-card" for event in events) == 0
    assert "".join(event["delta"] for event in events if event["type"] == "text-delta") == (
        "Noted."
    )
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 1
    assert attachment["id"] in str(seen)
    assert attachment["import_id"] in str(seen)
    assert "never-send-this" not in str(seen)

    thread = session_client.get("/api/threads/thread_statement/messages").json()
    assert "never-send-this" not in str(thread)
    user = next(message for message in thread["messages"] if message["role"] == "user")
    assert any(part["type"] == "data-statement" for part in user["parts"])


async def test_the_statement_part_carries_the_import_the_upload_opened(session_client, ledger):
    attachment = _upload(session_client)
    assert attachment["import_id"] == await ledger.fetchval("SELECT id FROM imports")
    body = _body("client_statement_card", attachment["id"], "Here", attachment["import_id"])

    with session_client.app.state.agent.override(model=_model([])):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 200, response.text
    thread = session_client.get("/api/threads/thread_statement/messages").json()
    user = next(message for message in thread["messages"] if message["role"] == "user")
    part = next(part for part in user["parts"] if part["type"] == "data-statement")
    assert part["data"]["import_id"] == attachment["import_id"]


async def test_a_file_with_no_import_reaches_the_model_unopened(session_client, ledger):
    upload = session_client.post(
        "/api/attachments",
        files={"file": ("June.csv", sbi_csv(), "text/csv")},
        data={"purpose": "document"},
    )
    attachment = upload.json()
    body = _body("client_statement_document", attachment["id"], "What is this?")
    seen: list[Any] = []

    with session_client.app.state.agent.override(model=_model(seen)):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 200, response.text
    assert f"[Attached file: {attachment['id']}" in str(seen)
    marker = str(seen).split(f"[Attached file: {attachment['id']}", 1)[1].split("]", 1)[0]
    assert "imp_" not in marker
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 0


async def test_a_forged_import_id_is_dropped(session_client):
    attachment = _upload(session_client)
    body = _body("client_statement_forged", attachment["id"], "Here", "imp_not_real")

    with session_client.app.state.agent.override(model=_model([])):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 200, response.text
    thread = session_client.get("/api/threads/thread_statement/messages").json()
    user = next(message for message in thread["messages"] if message["role"] == "user")
    part = next(part for part in user["parts"] if part["type"] == "data-statement")
    assert "import_id" not in part["data"]


async def test_file_only_sends_a_prompt_and_starts_no_second_import(session_client, ledger):
    attachment = _upload(session_client)
    body = _body("client_statement_only", attachment["id"])

    with session_client.app.state.agent.override(model=_model([])):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 200, response.text
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 1


async def test_replay_and_resend_start_no_second_import(session_client, ledger):
    attachment = _upload(session_client)
    body = _body("client_statement_replay", attachment["id"], "Review this statement")

    with session_client.app.state.agent.override(model=_model([])):
        first = session_client.post("/api/chat", json=body)
        replay = session_client.post("/api/chat", json=body)

    assert first.status_code == 200
    assert replay.status_code == 200
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 1

    resent = _body("client_statement_resent", attachment["id"], "Try this again")
    with session_client.app.state.agent.override(model=_model([])):
        again = session_client.post("/api/chat", json=resent)

    assert again.status_code == 200
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 1


async def test_an_unsupported_chat_statement_is_refused(session_client):
    response = session_client.post(
        "/api/attachments",
        files={"file": ("page.html", b"<html><body>hello</body></html>", "text/html")},
        data={"purpose": "statement"},
    )
    assert response.status_code == 422
    assert "PDF, image, CSV" in response.json()["detail"]


async def test_a_stale_attachment_ref_is_refused_without_selecting_another(session_client, ledger):
    body = _body("client_statement_stale", "att_missing", "Review this statement")
    with session_client.app.state.agent.override(model=_model([])):
        response = session_client.post("/api/chat", json=body)

    assert response.status_code == 422
    assert "no longer available" in response.json()["detail"]
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 0


async def test_a_busy_chat_starts_no_second_import(session_client, ledger):
    attachment = _upload(session_client)
    active = SimpleNamespace(done=SimpleNamespace(is_set=lambda: False))
    previous = session_client.app.state.turns.get
    session_client.app.state.turns.get = lambda _thread: active
    try:
        response = session_client.post(
            "/api/chat", json=_body("client_statement_busy", attachment["id"], "Review this")
        )
    finally:
        session_client.app.state.turns.get = previous
    assert response.status_code == 409
    assert await ledger.fetchval("SELECT count(*) FROM imports") == 1
