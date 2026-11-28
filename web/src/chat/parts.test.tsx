import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { Thread } from "@/components/thread.aui";
import { ChatDataRenderers, ChatToolFallback } from "./parts";
import { ChatSurfaceContext } from "./surface";

vi.mock("../api", () => ({
  api: vi.fn(),
  errorMessage: (caught: unknown) => String(caught),
}));

type Props = ComponentProps<typeof ChatToolFallback>;

function pending(respondToApproval: (answer: { approved: boolean }) => Promise<void>): Props {
  return {
    type: "tool-call",
    toolCallId: "call_1",
    toolName: "preference",
    args: { action: "remember", text: "Never show rent reminders" },
    argsText: "{}",
    status: { type: "complete", reason: "stop" },
    approval: { id: "call_1", prompt: "Remember this preference?" },
    respondToApproval,
  } as unknown as Props;
}

it("shows the latest import panel once while keeping a different statement accessible", async () => {
  const card = (importId: string) => ({
    type: "data" as const,
    name: "card",
    data: { card: "import", import_id: importId },
  });
  const messages: ThreadMessageLike[] = [
    { id: "older", role: "assistant", content: [card("savings")] },
    { id: "newer", role: "assistant", content: [card("savings"), card("savings"), card("current")] },
  ];
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/api/accounts"
      ? { accounts: [] }
      : { import_id: path.split("/").at(-1), status: "needs_password", lines: [] },
  );

  function Chat() {
    const runtime = useExternalStoreRuntime({
      messages,
      convertMessage: (message: ThreadMessageLike) => message,
      onNew: async () => {},
    });
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <ChatDataRenderers />
        <ThreadPrimitive.Messages>{() => <MessagePrimitive.Parts />}</ThreadPrimitive.Messages>
      </AssistantRuntimeProvider>
    );
  }

  render(<Chat />);
  expect(await screen.findAllByRole("article", { name: "Statement review" })).toHaveLength(2);
  const importReads = vi.mocked(api).mock.calls
    .map(([path]) => path)
    .filter((path) => path.startsWith("/api/imports/"));
  expect(importReads.sort()).toEqual(["/api/imports/current", "/api/imports/savings"]);
});

it("stacks distinct statement periods while keeping an in-flight opening save mounted", async ({ onTestFinished }) => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const reference = (importId: string) => ({
    type: "data" as const,
    name: "card",
    data: { card: "import", import_id: importId },
  });
  const initial = [reference("card-import")];
  const detail = {
    import_id: "card-import",
    account: { id: "card", kind: "card", name: "Test Card" },
    status: "needs_input",
    period: { start: "2026-10-25", end: "2026-11-24" },
    opening_required: true,
    lines: [],
  };
  let saved!: (next: typeof detail) => void;
  const saving = new Promise<typeof detail>((resolve) => { saved = resolve; });
  vi.mocked(api).mockReset().mockImplementation(async (path) => {
    if (path.endsWith("/opening")) return saving;
    if (path === "/api/accounts") return { accounts: [] };
    if (path === "/api/imports/card-import") return detail;
    return {
      ...detail,
      import_id: "other",
      status: "review",
      period: { start: "2026-05-25", end: "2026-06-24" },
      opening_required: false,
    };
  });
  function Chat({ content }: { content: ThreadMessageLike["content"] }) {
    const runtime = useExternalStoreRuntime({
      messages: [{ id: "reply", role: "assistant", content }],
      convertMessage: (message: ThreadMessageLike) => message,
      isRunning: true,
      onNew: async () => {},
    });
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <ChatDataRenderers />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    );
  }
  const view = render(<Chat content={initial} />);
  fireEvent.click(await screen.findByText("25 Oct 2026 – 24 Nov 2026"));
  const input = await screen.findByRole("textbox", { name: "Amount owed (₹)" });
  fireEvent.change(input, { target: { value: "12.30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save opening" }));

  const withActivity = [...initial, { type: "reasoning" as const, text: "Reading another statement" }];
  view.rerender(<Chat content={withActivity} />);
  expect(screen.getByRole("textbox", { name: "Amount owed (₹)" })).toBe(input);
  view.rerender(<Chat content={[...withActivity, reference("card-import"), reference("other")]} />);
  expect(screen.getByRole("textbox", { name: "Amount owed (₹)" })).toBe(input);
  expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  const stack = within(screen.getByRole("group", { name: "Statement reviews" }));
  const november = await stack.findByRole("article", { name: "25 Oct 2026 – 24 Nov 2026" });
  const june = await stack.findByRole("article", { name: "25 May 2026 – 24 Jun 2026" });
  expect(stack.getAllByRole("article")).toEqual([november, june]);
  expect(november.querySelector("details")?.open).toBe(true);
  expect(june.querySelector("details")?.open).toBe(false);
  expect(within(november).getByText("Needs input")).toBeTruthy();
  expect(within(june).getByText("Review", { exact: true })).toBeTruthy();

  expect(api).toHaveBeenCalledWith("/api/imports/card-import/opening", {
    method: "POST",
    body: JSON.stringify({ opening_paise: 1230 }),
  });
  saved({ ...detail, status: "review", opening_required: false });
  await within(november).findByRole("button", { name: "Commit import" });
});

describe("a pending confirm card", () => {
  beforeEach(() => {
    vi.mocked(api).mockReset();
  });

  it.each([
    { toolName: "correct_movement", args: { changes: { category: "Food" } }, label: "Category", unchanged: " Food ", changed: "Travel", edit: { category: "Travel" } },
    { toolName: "update_setup", args: { entity: "settings", data: { floor_rupees: 100 } }, label: "Floor (₹)", unchanged: "100.00", changed: "200.50", edit: { floor_rupees: 200.5 } },
  ])("sends only a changed $label", ({ toolName, args, label, unchanged, changed, edit }) => {
    const onApprovalEdit = vi.fn();
    const respond = vi.fn(async () => {});
    const props = { ...pending(respond), toolName, args: args as Props["args"] };
    const view = render(<ChatSurfaceContext.Provider value={{ capture: null, onApprovalEdit }}><ChatToolFallback {...props} /></ChatSurfaceContext.Provider>);
    fireEvent.change(screen.getByLabelText(label), { target: { value: unchanged } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onApprovalEdit).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith({ approved: true });
    view.unmount();
    render(<ChatSurfaceContext.Provider value={{ capture: null, onApprovalEdit }}><ChatToolFallback {...props} /></ChatSurfaceContext.Provider>);
    fireEvent.change(screen.getByLabelText(label), { target: { value: changed } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onApprovalEdit).toHaveBeenCalledWith("call_1", edit);
  });
  it("sends a denial without running the tool", async () => {
    const respond = vi.fn(async () => {});
    render(<ChatToolFallback {...pending(respond)} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith({ approved: false });
  });

  it("sends one continuation when the confirm button is clicked twice", () => {
    const respond = vi.fn(() => new Promise<void>(() => {}));
    render(<ChatToolFallback {...pending(respond)} />);

    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith({ approved: true });
  });

  it("shows human-readable movement details for correct_movement approvals", async () => {
    vi.mocked(api).mockResolvedValueOnce({
      id: "mov_123",
      date: "2026-11-12",
      kind: "expense",
      description: "Swiggy order",
      one_off: false,
      amount_paise: 45000,
      category_name: "Food & Dining",
      payee_name: "Swiggy",
      transfers: [],
      evidence: [],
      undo_id: null,
    });
    const respond = vi.fn(async () => {});
    const props = {
      ...pending(respond),
      toolName: "correct_movement",
      args: {
        movement_id: "mov_123",
        changes: { category: "Other" },
        scope: "all",
      } as Props["args"],
    };
    render(<ChatToolFallback {...props} />);

    expect(await screen.findByText(/Swiggy · ₹450/)).toBeTruthy();
    expect(screen.getByText("Food & Dining")).toBeTruthy();
    expect(screen.getByText("New category")).toBeTruthy();
    expect(screen.getByText("All past & future for this payee")).toBeTruthy();
    expect(screen.queryByText('{"category":"Other"}')).toBeNull();
  });

  it("falls back to movement_id if the movement lookup fails", async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error("Not found"));
    const respond = vi.fn(async () => {});
    const props = {
      ...pending(respond),
      toolName: "correct_movement",
      args: {
        movement_id: "mov_456",
        changes: { category: "Transport" },
        scope: "all",
      } as Props["args"],
    };
    render(<ChatToolFallback {...props} />);

    expect(screen.getByText("mov_456")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(respond).toHaveBeenCalledWith({ approved: true });
  });
});
