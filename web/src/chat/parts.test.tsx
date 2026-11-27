import { fireEvent, render, screen } from "@testing-library/react";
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
  expect(await screen.findAllByPlaceholderText("Statement password")).toHaveLength(2);
  const importReads = vi.mocked(api).mock.calls
    .map(([path]) => path)
    .filter((path) => path.startsWith("/api/imports/"));
  expect(importReads.sort()).toEqual(["/api/imports/current", "/api/imports/savings"]);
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
