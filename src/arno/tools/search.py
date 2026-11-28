"""Keyless search for models without provider-native search."""

from __future__ import annotations

import asyncio

from ddgs.ddgs import DDGS


async def local_web_search(query: str) -> list[dict[str, str]]:
    results = await asyncio.to_thread(DDGS(timeout=15).text, query, max_results=5)
    return [
        {"title": item["title"], "url": item["href"], "snippet": item["body"]} for item in results
    ]


__all__ = ["local_web_search"]
