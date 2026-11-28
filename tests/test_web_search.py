"""Web tools on both provider-native and local execution paths."""

from __future__ import annotations

import json

import httpx2
import pytest
from ddgs.exceptions import DDGSException
from openai import AsyncOpenAI
from pydantic_ai.common_tools import web_fetch
from pydantic_ai.messages import ModelRequest, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models import override_allow_model_requests
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.native_tools import WebFetchTool, WebSearchTool
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.ui.vercel_ai.response_types import SourceUrlChunk

from arno.agent import builder
from arno.agent.deps import AgentDeps
from arno.tools import search

pytestmark = pytest.mark.usefixtures("clean_database")

PAGE = "https://rbi.example/policy"


@pytest.mark.parametrize("search_available", [True, False])
async def test_local_web_tools_search_and_fetch_a_page(monkeypatch, search_available):
    def fake_search(self, query, *, max_results):
        assert query == "RBI repo rate"
        assert max_results == 5
        if not search_available:
            raise DDGSException("No results found.")
        return [{"title": "RBI policy", "href": PAGE, "body": "Repo rate unchanged."}]

    async def fake_download(url, *, allow_local, **kwargs):
        assert url == PAGE
        assert allow_local is False
        return httpx2.Response(
            200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            text="<title>RBI policy</title><main><p>Full policy text.</p></main>",
        )

    monkeypatch.setattr(search.DDGS, "text", fake_search)
    monkeypatch.setattr(web_fetch, "safe_download", fake_download)

    def script(messages, info: AgentInfo) -> ModelResponse:
        returns = [
            part
            for message in messages
            if isinstance(message, ModelRequest)
            for part in message.parts
            if isinstance(part, ToolReturnPart)
        ]
        if not returns:
            return ModelResponse(parts=[ToolCallPart("web_search", {"query": "RBI repo rate"})])
        if returns[-1].tool_name == "web_search":
            return ModelResponse(parts=[ToolCallPart("web_fetch", {"url": PAGE})])
        return ModelResponse(parts=[TextPart("Unchanged [1].")])

    agent = builder.build_agent(model=FunctionModel(script))
    deps = AgentDeps(conversation_id="cnv_search")
    result = await agent.run("Find and read the RBI policy", deps=deps)
    returns = {
        part.tool_name: part
        for message in result.all_messages()
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    }
    searched = returns["web_search"]
    if search_available:
        assert searched.content == [
            {"id": "1", "title": "RBI policy", "url": PAGE, "snippet": "Repo rate unchanged."}
        ]
        assert isinstance(searched.metadata[0], SourceUrlChunk)
        assert searched.metadata[0].url == PAGE
        assert deps.web_sources == 1
    else:
        assert searched.content == {
            "ok": False,
            "error": "Web search found no results. Try a shorter, broader query.",
        }
        assert deps.web_sources == 0
    fetched = returns["web_fetch"].content
    assert isinstance(fetched, dict)
    assert fetched.get("url") == PAGE
    content = fetched.get("content")
    assert isinstance(content, str) and "Full policy text." in content


async def test_local_fetch_returns_site_refusal_without_a_model_retry(monkeypatch):
    calls: list[str] = []

    async def refuse(url, *, allow_local, **kwargs):
        calls.append(url)
        assert allow_local is False
        response = httpx2.Response(401, request=httpx2.Request("GET", "https://192.0.2.1/policy"))
        response.raise_for_status()

    monkeypatch.setattr(web_fetch, "safe_download", refuse)

    def script(messages, info: AgentInfo) -> ModelResponse:
        if not calls:
            return ModelResponse(parts=[ToolCallPart("web_fetch", {"url": PAGE})])
        return ModelResponse(parts=[TextPart("This site refused access.")])

    agent = builder.build_agent(model=FunctionModel(script))
    result = await agent.run("Read the policy", deps=AgentDeps(conversation_id="cnv_fetch"))
    returns = [
        part.content
        for message in result.all_messages()
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart) and part.tool_name == "web_fetch"
    ]
    assert returns == [
        {
            "ok": False,
            "status_code": 401,
            "error": "The site refused access. Try a different public source.",
            "url": PAGE,
        }
    ]
    assert calls == [PAGE]


async def test_providers_with_native_web_tools_get_only_the_native_versions():
    def script(messages, info: AgentInfo) -> ModelResponse:
        assert {type(tool) for tool in info.model_request_parameters.native_tools} == {
            WebSearchTool,
            WebFetchTool,
        }
        assert {"web_search", "web_fetch"}.isdisjoint(tool.name for tool in info.function_tools)
        return ModelResponse(parts=[TextPart("ok")])

    model = FunctionModel(
        script, profile={"supported_native_tools": frozenset({WebSearchTool, WebFetchTool})}
    )
    agent = builder.build_agent(model=model)
    assert (await agent.run("hello", deps=AgentDeps(conversation_id="cnv_native"))).output == "ok"


async def test_chat_completions_model_is_offered_both_local_web_tools():
    bodies: list[dict] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        bodies.append(json.loads(request.content))
        return httpx2.Response(
            200,
            json={
                "id": "c1",
                "object": "chat.completion",
                "created": 0,
                "model": "hy4-flash-free",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": "hi"},
                    }
                ],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            },
        )

    client = AsyncOpenAI(
        base_url="http://127.0.0.1:9/v1",
        api_key="x",
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
    )
    model = OpenAIChatModel("hy4-flash-free", provider=OpenAIProvider(openai_client=client))
    agent = builder.build_agent(model=model)
    with override_allow_model_requests(True):  # the mock transport never leaves the process
        result = await agent.run("hello", deps=AgentDeps(conversation_id="cnv_chat_completions"))
    assert result.output == "hi"
    assert len(bodies) == 1 and "web_search_options" not in bodies[0]
    names = {tool["function"]["name"] for tool in bodies[0]["tools"]}
    assert {"web_search", "web_fetch"} <= names
