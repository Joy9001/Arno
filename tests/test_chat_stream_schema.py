"""Our hand-built data parts must match the installed AI SDK chunk schema."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
from pydantic_ai.messages import ModelRequest, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo
from pydantic_ai.ui.vercel_ai.response_types import DataChunk, SourceUrlChunk

from arno.agent.history import data_part, ui_messages, with_data
from arno.agent.turns import encode_saved_turn
from tests.agent_helpers import streaming_model

WEB = Path(__file__).resolve().parents[1] / "web"
VALIDATE_JS = """
import { parseJsonEventStream, uiMessageChunkSchema } from "ai";
let text = "";
for await (const piece of process.stdin) text += piece;
const bytes = new TextEncoder().encode(text);
const stream = new ReadableStream({
  start(controller) { controller.enqueue(bytes); controller.close(); }
});
for await (const part of parseJsonEventStream({ stream, schema: uiMessageChunkSchema })) {
  if (!part.success) {
    console.error(String(part.error));
    process.exit(1);
  }
}
"""

QUERY = {
    "card": "query",
    "sql": "select * from imports order by created_at desc limit 3",
    "row_count": 1,
    "truncated": False,
}
IMPORT = {
    "card": "import",
    "status": "review",
    "title": "Statement import",
    "import_id": "imp_test",
    "review_url": "/imports/imp_test",
}


def _chunks(sse: str) -> list[dict]:
    return [
        json.loads(line[6:])
        for line in sse.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def _assert_client_schema(sse: str) -> None:
    if shutil.which("node") is None or not (WEB / "node_modules" / "ai" / "package.json").exists():
        message = "Node and web dependencies are needed to validate the client schema"
        if os.environ.get("CI"):
            pytest.fail(message)
        pytest.skip(message)
    result = subprocess.run(
        ["node", "--input-type=module", "-e", VALIDATE_JS],
        input=sse,
        # Node reads UTF-8. Windows' default text encoding cannot write ₹ or emoji, and the failed
        # write leaves Node waiting on stdin forever.
        encoding="utf-8",
        cwd=WEB,
        capture_output=True,
    )
    assert result.returncode == 0, result.stderr


def _body(message_id: str) -> dict:
    return {
        "id": "thread-schema",
        "trigger": "submit-message",
        "messages": [
            {"id": message_id, "role": "user", "parts": [{"type": "text", "text": "look"}]}
        ],
    }


async def test_a_run_query_card_streams_a_valid_client_chunk(session_client, demo_ledger):
    def script(messages, info: AgentInfo) -> ModelResponse:
        if not any(
            getattr(part, "tool_name", None) == "run_query"
            for message in messages
            for part in getattr(message, "parts", [])
        ):
            args = {"sql": "SELECT name FROM v_accounts LIMIT 1"}
            return ModelResponse(parts=[ToolCallPart("run_query", args)])
        return ModelResponse(parts=[TextPart("I read one account.")])

    with session_client.app.state.agent.override(model=streaming_model(script)):
        response = session_client.post("/api/chat", json=_body("client-schema-query"))
    assert response.status_code == 200, response.text

    _assert_client_schema(response.text)
    card = next(chunk for chunk in _chunks(response.text) if chunk["type"] == "data-card")
    assert card["data"]["card"] == "query"
    assert "id" not in card and "transient" not in card


def test_saved_card_replay_drops_legacy_nulls_and_keeps_explicit_values():
    sse = "".join(
        encode_saved_turn(
            {
                "id": "msg_saved",
                "parts": [
                    {"type": "data-card", "id": None, "data": QUERY, "transient": None},
                    {
                        "type": "data-card",
                        "id": "card_import",
                        "data": IMPORT,
                        "transient": False,
                    },
                ],
            }
        )
    )

    cards = [chunk for chunk in _chunks(sse) if chunk["type"] == "data-card"]
    assert cards == [
        {"type": "data-card", "data": QUERY},
        {"type": "data-card", "id": "card_import", "data": IMPORT, "transient": False},
    ]
    _assert_client_schema(sse)


def test_data_part_omits_unset_optionals_and_keeps_boolean_false():
    assert data_part(DataChunk(type="data-card", data=QUERY)) == {
        "type": "data-card",
        "data": QUERY,
    }
    assert data_part(
        DataChunk(type="data-card", id="card_import", data=IMPORT, transient=False)
    ) == {
        "type": "data-card",
        "id": "card_import",
        "data": IMPORT,
        "transient": False,
    }

    message: dict = {}
    with_data(message, "data-card", IMPORT)
    with_data(message, "data-card", IMPORT, identifier="card_import")
    assert message["parts"] == [
        {"type": "data-card", "data": IMPORT},
        {"type": "data-card", "id": "card_import", "data": IMPORT},
    ]


def test_tool_results_and_web_source_snippets_survive_history():
    messages = [
        ModelResponse(
            parts=[ToolCallPart("web_search", {"query": "rates"}, tool_call_id="call_1")]
        ),
        ModelRequest(
            parts=[
                ToolReturnPart(
                    "web_search",
                    [{"id": "1", "snippet": "Published rate"}],
                    tool_call_id="call_1",
                    metadata=[
                        SourceUrlChunk(
                            source_id="1",
                            url="https://example.com",
                            title="Rates",
                            provider_metadata={"arno": {"snippet": "Published rate"}},
                        )
                    ],
                )
            ]
        ),
    ]
    parts = ui_messages(messages)[0]["parts"]
    assert parts[0]["output"][0]["snippet"] == "Published rate"
    assert parts[1]["providerMetadata"]["arno"]["snippet"] == "Published rate"
    replay = "".join(encode_saved_turn({"id": "msg", "parts": parts}))
    assert any(
        chunk.get("providerMetadata", {}).get("arno", {}).get("snippet") == "Published rate"
        for chunk in _chunks(replay)
    )
    _assert_client_schema(replay)


def test_replay_preserves_approval_and_result():
    parts = [
        {
            "type": "tool-update_setup",
            "toolCallId": "call_1",
            "state": "output-available",
            "input": {"action": "archive"},
            "approval": {"id": "call_1", "approved": True},
            "output": {"status": "saved"},
        }
    ]
    replay = "".join(encode_saved_turn({"id": "msg", "parts": parts}))
    chunks = _chunks(replay)
    assert [c["type"] for c in chunks] == [
        "start",
        "tool-input-available",
        "tool-approval-request",
        "tool-approval-response",
        "tool-output-available",
        "finish",
    ]
    assert chunks[-2]["output"] == {"status": "saved"}
    _assert_client_schema(replay)


def test_sanitized_run_input_strips_server_envelope_fields() -> None:
    from pydantic_ai.ui.vercel_ai import VercelAIAdapter

    from arno.api.chat import _sanitized_run_input_bytes

    payload = {
        "id": "cnv_1",
        "trigger": "submit-message",
        "messages": [
            {
                "id": "msg_1",
                "role": "assistant",
                "parts": [{"type": "text", "text": "Confirm?"}],
                "trace_id": "7796c891ad82f7b6adecea3935285f82",
                "server_id": "msg_01a21c88d6f77059914194b8eb8da199",
            }
        ],
    }
    parsed = VercelAIAdapter.build_run_input(_sanitized_run_input_bytes(payload))
    assert len(parsed.messages) == 1
    assert parsed.messages[0].id == "msg_1"


async def test_untitled_thread_gets_titled_on_first_message(session_client, demo_ledger):
    created = session_client.post("/api/threads", json={})
    assert created.status_code == 201, created.text
    thread_id = created.json()["id"]
    assert created.json()["title"] == "New chat"

    with session_client.app.state.agent.override(
        model=streaming_model(lambda _m, _i: ModelResponse(parts=[TextPart("All good.")]))
    ):
        response = session_client.post(
            "/api/chat",
            json={
                "id": thread_id,
                "trigger": "submit-message",
                "messages": [
                    {
                        "id": "client-title-msg",
                        "role": "user",
                        "parts": [{"type": "text", "text": "How much did I spend on food?"}],
                    }
                ],
            },
        )
    assert response.status_code == 200, response.text

    listed = session_client.get("/api/threads")
    assert listed.status_code == 200
    thread = next(item for item in listed.json()["threads"] if item["id"] == thread_id)
    assert thread["title"] == "How much did I spend on food?"


async def test_save_turn_serializes_datetime_in_tool_return(ledger):
    from datetime import UTC, date, datetime

    from pydantic_ai.messages import (
        ModelRequest,
        ModelResponse,
        TextPart,
        ToolCallPart,
        ToolReturnPart,
        UserPromptPart,
    )

    from arno.agent import history as history_mod
    from arno.db.conn import _encode_json

    now = datetime(2026, 11, 27, 17, 8, 47, tzinfo=UTC)
    assert '"2026-11-27T17:08:47+00:00"' in _encode_json({"at": now, "day": date(2026, 11, 27)})

    thread = await history_mod.create_thread(ledger, title="Setup")
    turn_messages = [
        ModelRequest(parts=[UserPromptPart("Save settings")]),
        ModelResponse(
            parts=[ToolCallPart("update_setup", {"entity": "settings"}, tool_call_id="c1")]
        ),
        ModelRequest(
            parts=[
                ToolReturnPart(
                    "update_setup",
                    {"status": "saved", "result": {"updated_at": now}},
                    tool_call_id="c1",
                )
            ]
        ),
        ModelResponse(parts=[TextPart("Saved.")]),
    ]
    saved = await history_mod.save_records(
        ledger,
        thread_id=thread["id"],
        history=[],
        turn_messages=turn_messages,
        ending="complete",
        run_id="run_dt",
    )
    assert len(saved["messages"]) == 1
    row = await ledger.fetchrow("SELECT content FROM messages WHERE id = $1", saved["messages"][0])
    assert row is not None
    assert "2026-11-27T17:08:47" in str(row["content"])


def test_a_models_own_search_citations_keep_their_place_through_save_and_replay():
    from pydantic_ai.messages import Citation, ContentCitationAnchor, WebCitationSource

    from arno.agent.history import _transcript_view

    def cited(text: str, url: str) -> TextPart:
        anchor = ContentCitationAnchor(start=0, end=len(text.rstrip()))
        return TextPart(
            text, citations=[Citation(sources=[WebCitationSource(url=url)], anchor=anchor)]
        )

    # Gemini can answer in several text parts, each with its own citations.
    first, second = "The repo rate is 5.25% 🙂.  ", "₹ loans cost more."
    reply = ModelResponse(
        parts=[cited(first, "https://a.example"), cited(second, "https://b.example")]
    )
    part = ui_messages(_transcript_view([reply]))[0]["parts"][0]
    text = part["text"]
    citations = part["providerMetadata"]["pydantic_ai"]["citations"]
    assert [text[c["anchor"]["start"] : c["anchor"]["end"]] for c in citations] == [
        first.rstrip(),
        second,
    ]

    replay = "".join(encode_saved_turn({"id": "msg", "parts": [part]}))
    ends = [chunk for chunk in _chunks(replay) if chunk["type"] == "text-end"]
    assert ends[0]["providerMetadata"]["pydantic_ai"]["citations"] == citations
    _assert_client_schema(replay)
