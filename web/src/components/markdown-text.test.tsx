import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { useChatRuntime } from "@assistant-ui/ai-sdk";
import { describe, expect, it } from "vitest";
import { MarkdownText, withCitationMarkers } from "./markdown-text";

const ID = "mov_01a21c7582427bd4ab11c8607147405e";
const ANSWER = `Food was **₹14.25** on 6 Oct [movement:${ID}], and [movement:mov_unknown] is not a row.`;

/** Positions as PydanticAI counts them: characters (code points), not UTF-16 units. */
const chars = (text: string) => Array.from(text).length;

/** A run as the server streams it, with the reply's text sent in small deltas. */
function stream(before: object[], text: string, textEnd: object, after: object[] = []) {
  const chunks = [
    { type: "start", messageId: "reply" },
    { type: "start-step" },
    ...before,
    { type: "text-start", id: "t1" },
    ...Array.from({ length: Math.ceil(text.length / 6) }, (_, i) => ({
      type: "text-delta",
      id: "t1",
      delta: text.slice(i * 6, i * 6 + 6),
    })),
    { type: "text-end", id: "t1", ...textEnd },
    ...after,
    { type: "finish-step" },
    { type: "finish" },
  ];
  return new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      controller.close();
    },
  });
}

async function renderReply(reply: () => ReadableStream) {
  const transport = { sendMessages: async () => reply(), reconnectToStream: async () => null };
  function Ask() {
    const aui = useAui();
    useEffect(() => {
      aui.thread().append({ role: "user", content: [{ type: "text", text: "question" }] });
    }, [aui]);
    return null;
  }
  function Chat() {
    const runtime = useChatRuntime({ transport: transport as never });
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <Ask />
        <ThreadPrimitive.Messages>
          {() => <MessagePrimitive.Parts components={{ Text: MarkdownText }} />}
        </ThreadPrimitive.Messages>
      </AssistantRuntimeProvider>
    );
  }
  render(<Chat />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });
}

it("turns a streamed ledger citation into its row's chip", async () => {
  const query = [
    { type: "tool-input-start", toolCallId: "q1", toolName: "run_query" },
    { type: "tool-input-available", toolCallId: "q1", toolName: "run_query", input: { sql: "select" } },
    {
      type: "tool-output-available",
      toolCallId: "q1",
      output: {
        columns: ["movement_id", "date", "description", "payee_name", "amount_paise"],
        rows: [[ID, "2026-10-06", "UPI/CAFE", null, 1425]],
      },
    },
    { type: "finish-step" },
    { type: "start-step" },
  ];
  await renderReply(() => stream(query, ANSWER, {}));
  expect(screen.getByRole("button", { name: "₹14.25" })).toBeTruthy();
  const text = document.body.textContent ?? "";
  expect(text).toContain("[movement:mov_unknown]");
  expect(text).not.toContain(`[movement:${ID}]`);
});

it("places a model's own search citations once its text ends", async () => {
  const rbi = "https://rbi.example/policy";
  const reply = "The repo rate is 5.25% 🙂 for ₹ loans.\n\nAsk me more.";
  const cited = "The repo rate is 5.25% 🙂 for ₹ loans.\n";
  const textEnd = {
    providerMetadata: {
      pydantic_ai: {
        citations: [{ sources: [{ url: rbi, title: "RBI policy" }], anchor: { kind: "content", start: 0, end: chars(cited) } }],
      },
    },
  };
  const source = { type: "source-url", sourceId: rbi, url: rbi, title: "RBI policy" };
  await renderReply(() => stream([], reply, textEnd, [source]));
  const pill = screen.getByRole("button", { name: "[1]" });
  // The pill sits after the cited words and resolves to the source (its hidden description).
  expect(pill.closest("p")?.textContent).toBe(
    "The repo rate is 5.25% 🙂 for ₹ loans.[1]RBI policy. Open Sources for the link.",
  );
  expect(document.body.textContent).not.toContain("[cite:");
});

it("places the citations of a reply that arrives whole, as a reloaded thread's does", async () => {
  const rbi = "https://rbi.example/policy";
  const message = {
    id: "saved",
    role: "assistant" as const,
    content: [
      {
        type: "text" as const,
        text: "Rates held.",
        providerMetadata: {
          pydantic_ai: { citations: [{ sources: [{ url: rbi }], anchor: { kind: "content", start: 0, end: 11 } }] },
        },
      },
      { type: "source" as const, sourceType: "url" as const, id: rbi, url: rbi, title: "RBI policy" },
    ],
  };
  function Chat() {
    const runtime = useExternalStoreRuntime({ messages: [message], convertMessage: (item) => item, onNew: async () => {} });
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Messages>
          {() => <MessagePrimitive.Parts components={{ Text: MarkdownText }} />}
        </ThreadPrimitive.Messages>
      </AssistantRuntimeProvider>
    );
  }
  render(<Chat />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  expect(screen.getByRole("button", { name: "[1]" }).closest("p")?.textContent).toContain("Rates held.[1]");
});

describe("withCitationMarkers", () => {
  const ids = ["https://a.example", "https://b.example"];
  const at = (start: number, end: number, kind = "content", urls = [ids[0]]) => ({
    anchor: { kind, start, end },
    sources: urls.map((url) => ({ url })),
  });

  it("counts positions in characters, so ₹ and emoji do not shift a marker", () => {
    const text = "₹5 🙂 fee. Next.";
    expect(withCitationMarkers(text, [at(0, chars("₹5 🙂 fee. "))], ids)).toBe("₹5 🙂 fee.[cite:1] Next.");
  });

  it("joins sources that back the same words, and skips a source not in the list", () => {
    const text = "Rates rose.";
    const both = [at(0, 11, "content", [ids[1], "https://unknown.example", ids[0]]), at(0, 11)];
    expect(withCitationMarkers(text, both, ids)).toBe("Rates rose.[cite:2][cite:1]");
    expect(withCitationMarkers(text, [at(0, 11, "content", ["https://unknown.example"])], ids)).toBe(text);
  });

  it("replaces a marker the model wrote instead of adding another", () => {
    const text = "Rates rose [1].";
    expect(withCitationMarkers(text, [at(11, 14, "marker", [ids[1]])], ids)).toBe("Rates rose [cite:2].");
  });

  it("ignores positions outside the text and anything that is not a citation list", () => {
    expect(withCitationMarkers("short", [at(0, 99)], ids)).toBe("short");
    expect(withCitationMarkers("short", { citations: [] }, ids)).toBe("short");
  });
});
