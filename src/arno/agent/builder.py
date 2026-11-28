"""Build the one agent: plain PydanticAI with the read and write toolsets."""

from __future__ import annotations

from typing import Any

from ddgs.exceptions import DDGSException
from httpx2 import HTTPStatusError
from pydantic_ai import Agent, RunContext, Tool, ToolReturn
from pydantic_ai.capabilities import (
    AbstractCapability,
    Caching,
    ModelFallback,
    ProcessHistory,
    WebFetch,
    WebSearch,
)
from pydantic_ai.common_tools.web_fetch import web_fetch_tool
from pydantic_ai.exceptions import ModelRetry
from pydantic_ai.messages import DeferredToolRequests, ModelMessage
from pydantic_ai.models import Model
from pydantic_ai.models.test import TestModel
from pydantic_ai.native_tools import AbstractNativeTool, WebFetchTool, WebSearchTool
from pydantic_ai.ui.vercel_ai.response_types import SourceUrlChunk

from arno.agent.capabilities import (
    InferenceContext,
    RootSpanIO,
    StepTiming,
    ToolErrorsToModel,
    trim_old_tool_payloads,
)
from arno.agent.deps import AgentDeps
from arno.agent.images import ImageAttachments
from arno.agent.instructions import READ_ONLY_SUFFIX, render_instructions
from arno.agent.models import backup_model, primary_model
from arno.agent.toolset import build_read_toolset, build_write_toolset
from arno.agent.usage import usage_hooks
from arno.db.conn import connect
from arno.ledger.common import today as ledger_today
from arno.tools.search import local_web_search

DEFAULT_CATEGORIES = [
    "Food",
    "Groceries",
    "Transport",
    "Rent",
    "Utilities",
    "Shopping",
    "Health",
    "Entertainment",
    "Family Transfer",
    "Savings & Investments",
]


async def _categories() -> list[str]:
    categories: list[str] = []
    try:
        async with connect() as conn:
            rows = await conn.fetch("SELECT name FROM categories WHERE active ORDER BY name")
        categories = [str(row["name"]) for row in rows]
    except Exception:  # noqa: BLE001 - a missing database must not lose the prompt
        pass
    return categories or DEFAULT_CATEGORIES


async def today_and_categories(ctx: Any) -> str:
    """The date and the active categories, read fresh on every request."""
    return (
        f"Today is {ledger_today().isoformat()}.\n"
        f"Categories: {', '.join(sorted(await _categories()))}"
    )


def _native_web_tool[T: AbstractNativeTool](ctx: RunContext[AgentDeps], tool: T) -> T | None:
    """Select the provider tool only when the current model can run it."""
    model = ctx.model
    if isinstance(model, TestModel) or not isinstance(model, Model):
        return None
    supported = model.profile.get("supported_native_tools", frozenset())
    return tool if type(tool) in supported else None


async def web_search(ctx: RunContext[AgentDeps], query: str) -> ToolReturn:
    """Search the web for current public facts such as news, rates, rules, and prices.

    Cite claims with [n] matching the result id. Keep balances, account numbers, payees,
    and other personal details out of the query.
    """
    try:
        found = await local_web_search(query)
    except DDGSException:
        return ToolReturn(
            return_value={
                "ok": False,
                "error": "Web search found no results. Try a shorter, broader query.",
            }
        )
    results = [
        {"id": str(number), **item}
        for number, item in enumerate(found, start=ctx.deps.web_sources + 1)
    ]
    ctx.deps.web_sources += len(results)
    return ToolReturn(
        return_value=results,
        metadata=[
            SourceUrlChunk(
                source_id=item["id"],
                url=item["url"],
                title=item["title"],
                provider_metadata={"arno": {"snippet": item["snippet"]}},
            )
            for item in results
        ],
    )


_fetch_public_page = web_fetch_tool().function


async def web_fetch(url: str) -> Any:
    """Read a public web page at the given URL."""
    try:
        return await _fetch_public_page(url)
    except ModelRetry as error:
        cause = error.__cause__
        if not isinstance(cause, HTTPStatusError) or cause.response.status_code not in (401, 403):
            raise
        return {
            "ok": False,
            "status_code": cause.response.status_code,
            "error": "The site refused access. Try a different public source.",
            "url": url,
        }


def build_agent(
    *,
    model: Any = None,
    backup: Any = None,
    context_window: int | None = None,
    read_only: bool = False,
    name: str | None = None,
) -> Agent[AgentDeps, DeferredToolRequests | str]:
    """Build an agent. Tests pass a `TestModel` or `FunctionModel`; production reads env.

    `context_window` exists for eval trials: a smaller window so old tool payloads really trim.
    `read_only` builds the scheduled-question agent: the read tools only.
    `name` becomes the native `gen_ai.agent.name`; instrumentation is the process default.
    """
    primary = model or primary_model()
    if backup is None and model is None:
        backup = backup_model()
    toolsets = [build_read_toolset()]
    if not read_only:
        toolsets.append(build_write_toolset())

    def trim(ctx: RunContext[AgentDeps], messages: list[ModelMessage]) -> list[ModelMessage]:
        return trim_old_tool_payloads(ctx, messages, window=context_window)

    capabilities: list[AbstractCapability[Any]] = [
        InferenceContext(),
        RootSpanIO(),
        StepTiming(),
        Caching(),
        ToolErrorsToModel(),
        ProcessHistory(trim),
        ImageAttachments(),
        WebSearch(
            native=lambda ctx: _native_web_tool(ctx, WebSearchTool(optional=True)),
            local=Tool(web_search, takes_ctx=True),
        ),
        WebFetch(
            native=lambda ctx: _native_web_tool(ctx, WebFetchTool(optional=True)), local=web_fetch
        ),
    ]
    if backup is not None:
        capabilities.append(ModelFallback(backup, sticky=False))
    capabilities.append(usage_hooks("chat"))
    return Agent(
        primary,
        deps_type=AgentDeps,
        output_type=[str, DeferredToolRequests],
        instructions=[
            render_instructions() + (READ_ONLY_SUFFIX if read_only else ""),
            today_and_categories,
        ],
        toolsets=toolsets,
        name=name or ("arno-scheduled-question" if read_only else "arno"),
        capabilities=capabilities,
    )


__all__ = ["READ_ONLY_SUFFIX", "build_agent"]
