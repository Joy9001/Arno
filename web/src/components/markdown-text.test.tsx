import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { AssistantRuntimeProvider, MessagePrimitive, ThreadPrimitive, useAui } from "@assistant-ui/react";
import { useChatRuntime } from "@assistant-ui/ai-sdk";
import { expect, it } from "vitest";
import { MarkdownText } from "./markdown-text";

const ID = "mov_01a21c7582427bd4ab11c8607147405e";
const ANSWER = `Food was **₹14.25** on 6 Oct [movement:${ID}], and [movement:mov_unknown] is not a row.`;

/** A run as the server streams it: a query that returns the row, then a reply citing it. */
function stream() {
  const chunks = [
    { type: "start", messageId: "reply" },
    { type: "start-step" },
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
    { type: "text-start", id: "t1" },
    ...Array.from({ length: Math.ceil(ANSWER.length / 6) }, (_, i) => ({
      type: "text-delta",
      id: "t1",
      delta: ANSWER.slice(i * 6, i * 6 + 6),
    })),
    { type: "text-end", id: "t1" },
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

it("turns a streamed ledger citation into its row's chip", async () => {
  const transport = { sendMessages: async () => stream(), reconnectToStream: async () => null };
  function Ask() {
    const aui = useAui();
    useEffect(() => {
      aui.thread().append({ role: "user", content: [{ type: "text", text: "food?" }] });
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
  expect(screen.getByRole("button", { name: "UPI/CAFE · ₹14.25" })).toBeTruthy();
  const text = document.body.textContent ?? "";
  expect(text).toContain("[movement:mov_unknown]");
  expect(text).not.toContain(`[movement:${ID}]`);
});
