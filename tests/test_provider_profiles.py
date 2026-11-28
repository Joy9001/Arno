"""Provider profiles: which native adapter a role's endpoint gets, and the SDK retry policy."""

from __future__ import annotations

from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.openai import OpenAIChatModel, OpenAIResponsesModel
from pydantic_ai.models.openrouter import OpenRouterModel

from arno.agent.models import (
    RoleConfig,
    backup_model,
    build_model,
    chat_config,
    native_host,
    primary_model,
    role_config,
)
from arno.api.ledger import get_runtime_info
from arno.ledger.deletion import retention_facts

CLOSED = "http://127.0.0.1:9/v1"


def test_role_config_keeps_the_four_positional_fields_and_defaults_the_provider():
    config = RoleConfig(CLOSED, "key", "model", 1000)

    assert config.context_window == 1000
    assert config.provider == "openai"


def test_env_parser_fills_the_explicit_provider(monkeypatch):
    monkeypatch.setenv("CHAT_BASE_URL", "https://example.test/v1")
    monkeypatch.setenv("CHAT_PROVIDER", "openai-responses")
    monkeypatch.setenv("CHAT_MODEL", "gpt-5")

    config = chat_config()

    assert config.provider == "openai-responses"
    assert config.model == "gpt-5"


def test_an_unset_role_is_unconfigured(monkeypatch):
    monkeypatch.delenv("STT_BASE_URL", raising=False)
    monkeypatch.delenv("STT_MODEL", raising=False)

    config = role_config("STT")

    assert config.provider == "openai"
    assert not config.configured


def test_openai_compatible_build_lets_the_sdk_retry():
    model = build_model(RoleConfig(CLOSED, "key", "gpt-5", 1000))

    assert isinstance(model, OpenAIChatModel)
    assert model.provider is not None
    assert model.provider.client.max_retries == 2


def test_anthropic_profile_selects_the_native_messages_adapter():
    model = build_model(RoleConfig(CLOSED, "key", "claude-sonnet-5", 1000, provider="anthropic"))

    assert isinstance(model, AnthropicModel)
    assert model.provider is not None
    assert model.provider.client.max_retries == 2


def test_openai_responses_profile_selects_the_native_responses_adapter():
    config = RoleConfig(
        "https://api.openai.com/v1", "key", "gpt-5", 1000, provider="openai-responses"
    )

    assert isinstance(build_model(config), OpenAIResponsesModel)


def test_openrouter_profile_selects_the_native_router_adapter():
    config = RoleConfig(CLOSED, "key", "openai/gpt-5", 1000, provider="openrouter")

    assert isinstance(build_model(config), OpenRouterModel)


def test_ollama_profile_keeps_the_local_wire():
    model = build_model(
        RoleConfig("http://127.0.0.1:11434/v1", "not-needed", "qwen3:4b", 1000, provider="ollama")
    )

    assert isinstance(model, OpenAIChatModel)
    assert model.provider is not None
    assert model.provider.name == "ollama"


def test_a_model_string_without_a_base_url_is_pydantic_ais_own(monkeypatch):
    for name in ("CHAT_BASE_URL", "CHAT_FALLBACK_BASE_URL", "GOOGLE_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    gemini = "google:gemini-3.8-flash"
    assert native_host(gemini) is None  # the provider cannot be built without its key
    monkeypatch.setenv("GOOGLE_API_KEY", "")  # a blank line in .env
    assert native_host(gemini) is None
    assert native_host("groq:llama-4") is None  # its SDK is not in the image

    monkeypatch.setenv("GOOGLE_API_KEY", "test-key")
    monkeypatch.setenv("CHAT_MODEL", gemini)
    monkeypatch.setenv("CHAT_FALLBACK_MODEL", gemini)
    assert isinstance(primary_model(), GoogleModel)
    assert isinstance(backup_model(), GoogleModel)
    assert native_host(gemini) == "generativelanguage.googleapis.com"
    assert native_host("qwen3:4b") is None
    assert native_host("deepseek-v4.1-flash") is None

    chat = next(role for role in get_runtime_info()["roles"] if role["role"] == "CHAT")
    assert chat == {
        "role": "CHAT",
        "configured": True,
        "host": "generativelanguage.googleapis.com",
        "model": gemini,
    }
    shown = next(
        item for item in retention_facts(native_host)["providers"] if item["role"] == "chat"
    )
    assert (shown["provider"], shown["host"]) == ("google", "generativelanguage.googleapis.com")

    # A bare model ID with no base URL still fails closed on the loopback port.
    monkeypatch.setenv("CHAT_MODEL", "chat-unconfigured")
    assert isinstance(primary_model(), OpenAIChatModel)


def test_backup_is_a_plain_model_and_absent_when_unset(monkeypatch):
    monkeypatch.delenv("CHAT_FALLBACK_BASE_URL", raising=False)
    monkeypatch.delenv("CHAT_FALLBACK_MODEL", raising=False)
    assert backup_model() is None

    monkeypatch.setenv("CHAT_FALLBACK_BASE_URL", "https://api.openai.com/v1")
    monkeypatch.setenv("CHAT_FALLBACK_MODEL", "gpt-5")
    monkeypatch.setenv("CHAT_FALLBACK_API_KEY", "key")

    assert isinstance(backup_model(), OpenAIChatModel)


def test_loopback_is_not_evidence_that_a_role_is_configured():
    assert not RoleConfig(CLOSED, "not-needed", "chat-unconfigured", 128000).configured
    assert RoleConfig(
        "http://127.0.0.1:11434/v1", "not-needed", "qwen3", 128000, provider="ollama"
    ).configured


def test_an_alternate_fallback_does_not_inherit_the_primary_provider(monkeypatch):
    monkeypatch.setenv("CHAT_PROVIDER", "anthropic")
    monkeypatch.setenv("CHAT_FALLBACK_BASE_URL", "https://api.cohere.ai/compatibility/v1")
    monkeypatch.delenv("CHAT_FALLBACK_PROVIDER", raising=False)

    assert chat_config(fallback=True).provider == "cohere"


async def test_opencode_endpoints_include_per_thread_session_header(monkeypatch):
    import httpx

    from arno.agent.models import opencode_session

    monkeypatch.setenv("OPENCODE_SESSION_ID", "ses-fixed")
    opencode = build_model(RoleConfig("https://opencode.ai/zen/v1", "key", "big-pickle", 1000))
    assert isinstance(opencode, OpenAIChatModel)
    assert opencode.provider is not None
    hooks = opencode.provider.client._client.event_hooks["request"]
    assert len(hooks) == 1

    req_default = httpx.Request("POST", "https://opencode.ai/zen/v1/chat/completions")
    await hooks[0](req_default)
    assert req_default.headers["x-opencode-session"] == "ses-fixed"

    req_a = httpx.Request("POST", "https://opencode.ai/zen/v1/chat/completions")
    with opencode_session("thread-a"):
        await hooks[0](req_a)

    req_b = httpx.Request("POST", "https://opencode.ai/zen/v1/chat/completions")
    with opencode_session("thread-b"):
        await hooks[0](req_b)

    assert req_a.headers["x-opencode-session"].startswith("arno-")
    assert req_b.headers["x-opencode-session"].startswith("arno-")
    assert req_a.headers["x-opencode-session"] != req_b.headers["x-opencode-session"]

    plain = build_model(RoleConfig("https://api.openai.com/v1", "key", "gpt-5", 1000))
    assert isinstance(plain, OpenAIChatModel)
    assert plain.provider is not None
    assert not plain.provider.client._client.event_hooks.get("request")
