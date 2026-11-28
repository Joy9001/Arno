import {
  ComposerAttachments,
  UserMessageAttachments,
} from "@/components/attachment.aui";
import { ThreadFollowupSuggestions } from "@/components/follow-up-suggestions.aui";
import { Image } from "@/components/image";
import { MarkdownText } from "@/components/markdown-text";
import {
  RunActivity,
  type RunActivityEntry,
  type RunActivityStatus,
} from "@/components/assistant-ui/elements/run-activity";
import { formatElapsed, useTaskElapsed } from "@/components/assistant-ui/utils/task";
import { Reasoning } from "@/components/reasoning.aui";
import { ToolFallback } from "@/components/tool-fallback.aui";
import { Sources } from "@/components/ai-elements/sources";
import { ghostButton, inkButton, mono, paper } from "@/components/surfaces";
import { startOfLocalDay, useStartOfToday } from "@/components/thread-list.aui";
import { clockTime, dayLabel } from "@/format";
import { cn } from "@/lib/utils";
import { toolLabel } from "@/chat/tool-copy";
import { hasStandaloneWidget } from "@/chat/widgets/results";
import {
  ActionBarPrimitive,
  AuiIf,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  useScrollLock,
  type AssistantState,
  type FileMessagePartComponent,
  type MessageStatus,
  type PartState,
  type ToolCallMessagePartComponent,
} from "@assistant-ui/react";
import { ArrowUp, ChevronRight, Copy, Mic, Play, Square } from "lucide-react";
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FC,
  type ReactNode,
} from "react";

const isPendingApproval = (part: PartState): boolean =>
  part.type === "tool-call" &&
  part.approval !== undefined &&
  part.approval.approved === undefined &&
  part.approval.resolution === undefined &&
  part.approval.isAutomatic !== true;

/** Tool call IDs of unanswered pending approvals within the attention indices. */
export const pendingApprovalToolCallIds = (
  parts: readonly PartState[],
  indices: readonly number[],
): string[] => {
  const ids: string[] = [];
  for (const index of indices) {
    const part = parts[index];
    if (part && isPendingApproval(part) && part.type === "tool-call") {
      ids.push(part.toolCallId);
    }
  }
  return ids;
};

function BatchApprovalBar({ toolCallIds }: { toolCallIds: readonly string[] }) {
  const aui = useAui();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  if (toolCallIds.length < 2) return null;

  const respondAll = async (approved: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      for (const toolCallId of toolCallIds) {
        await aui.message().part({ toolCallId }).respondToToolApproval({ approved });
      }
    } catch (caught) {
      busyRef.current = false;
      setBusy(false);
      setError(
        caught instanceof Error ? caught.message : "Could not answer all confirmations.",
      );
    }
  };

  return (
    <div
      role="group"
      aria-label="Batch confirmation actions"
      className={cn(
        paper,
        "flex w-full max-w-sm flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5",
      )}
    >
      <span className="text-xs text-muted-foreground">
        {toolCallIds.length} confirmations needed
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={cn(ghostButton, "px-3 py-1.5 text-xs font-medium")}
          disabled={busy}
          onClick={() => void respondAll(false)}
        >
          Cancel all
        </button>
        <button
          type="button"
          className={cn(inkButton, "rounded-full px-3.5 py-1.5 text-xs font-medium")}
          disabled={busy}
          onClick={() => void respondAll(true)}
        >
          {busy ? "Confirming…" : "Confirm all"}
        </button>
      </div>
      {error && (
        <p role="alert" className="w-full text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** A decision or interruption stays visible outside the disclosure instead of folding into the run row. */
const isAttentionTool = (part: PartState): boolean =>
  part.type === "tool-call" &&
  (part.status.type === "requires-action" ||
    isPendingApproval(part) ||
    part.interrupt !== undefined);

/**
 * The answer is the text after the run's last tool call: a run ends only on a model reply with no
 * tool calls, so that text is the final reply. Reasoning in the same reply folds into the run row;
 * it never moves the boundary.
 */
export const runActivityStartsAt = (parts: readonly PartState[]): number =>
  parts.reduce(
    (last, part, index) => (part.type === "tool-call" ? index : last),
    -1,
  );

const RECEIPT_LABELS = {
  correction: ["correction result", "correction results"],
  setup: ["setup change", "setup changes"],
  preference: ["memory", "memories"],
} as const;
type CardGroup = keyof typeof RECEIPT_LABELS | "import";

/**
 * Where each part of a run goes: commentary, reasoning, and routine tools fold into the one
 * disclosure; a decision or broken step stays in `attention`; and the answer, grounded widgets,
 * and data cards stay visible below. Imports stack together and receipts share a disclosure.
 */
export const classifyParts = (
  parts: readonly PartState[],
  answerFrom: number,
) => {
  const activity: number[] = [];
  const attention: number[] = [];
  const visible: (number | CardGroup)[] = [];
  const cardGroups: Record<CardGroup, number[]> = {
    correction: [], setup: [], preference: [], import: [],
  };
  parts.forEach((part, index) => {
    if (isStepTime(part)) return;
    const data: unknown = part.type === "data" && part.name === "card" ? part.data : null;
    if (part.type === "tool-call") {
      if (isAttentionTool(part)) attention.push(index);
      else if (hasStandaloneWidget(part.toolName, part.result))
        visible.push(index);
      else activity.push(index);
    } else if (part.type === "reasoning") {
      activity.push(index);
    } else if (part.type === "text" && index < answerFrom) {
      activity.push(index);
    } else if (
      data !== null &&
      typeof data === "object" &&
      "card" in data &&
      (data.card === "correction" || data.card === "setup" ||
        data.card === "preference" || data.card === "import")
    ) {
      const kind = data.card;
      if (cardGroups[kind].length === 0) visible.push(kind);
      cardGroups[kind].push(index);
    } else {
      visible.push(index);
    }
  });
  return { activity, attention, visible, cardGroups };
};

type RunTiming = { startedAt: number; completedAt?: number };

const activityStatus = (status: MessageStatus): RunActivityStatus => {
  if (status.type !== "incomplete") return status.type;
  if (status.reason === "cancelled" || status.reason === "error") {
    return status.reason;
  }
  return "incomplete";
};

const STATUS_LABELS: Record<RunActivityStatus, string> = {
  running: "Working",
  "requires-action": "Needs your input",
  complete: "Completed",
  cancelled: "Stopped",
  incomplete: "Incomplete",
  error: "Failed",
};

const TIMED_LABELS: Partial<Record<RunActivityStatus, string>> = {
  complete: "Worked for",
  cancelled: "Stopped after",
  error: "Failed after",
};

const firstLine = (text: string): string => {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 77)}…` : line;
};

/** The server ends each model step with this marker, live and saved alike. */
const isStepTime = (part: PartState): boolean => part.type === "data" && part.name === "step-time";

/** Each step's model time, keyed by the step's first reasoning or text part. */
export const stepTimes = (parts: readonly PartState[]): Readonly<Record<number, number>> => {
  const times: Record<number, number> = {};
  let first: number | undefined;
  parts.forEach((part, index) => {
    if ((part.type === "text" || part.type === "reasoning") && first === undefined) {
      first = index;
    } else if (part.type === "data" && isStepTime(part)) {
      const ms: unknown = (part.data as { ms?: unknown } | undefined)?.ms;
      if (first !== undefined && typeof ms === "number") times[first] = ms;
      first = undefined;
    }
  });
  return times;
};

/**
 * A one-line note shows as is; a longer one folds behind "Thought for Ns", like the assistant-ui
 * Reasoning element.
 */
export const Commentary: FC<{
  text: string;
  ms?: number | undefined;
  streaming?: boolean;
  children: ReactNode;
}> = ({ text, ms, streaming = false, children }) => {
  if (firstLine(text) === text.trim()) return children;
  const label = streaming
    ? "Thinking…"
    : ms !== undefined && ms >= 1000
      ? `Thought for ${Math.round(ms / 1000)}s`
      : "Thought";
  return (
    <Reasoning.Root variant="ghost" streaming={streaming} className="my-0">
      <Reasoning.Trigger active={streaming} label={label} className="py-0.5" />
      <Reasoning.Content aria-busy={streaming}>
        <Reasoning.Text>{children}</Reasoning.Text>
      </Reasoning.Content>
    </Reasoning.Root>
  );
};

const RunDuration: FC<{ timing: RunTiming | undefined; running: boolean }> = ({
  timing,
  running,
}) => {
  const elapsed = useTaskElapsed(timing, running);
  return elapsed === undefined ? null : <>{formatElapsed(elapsed)}</>;
};

const RunActivityGroup: FC<{
  indices: readonly number[];
  parts: readonly PartState[];
  components: MessagePrimitive.Parts.Props["components"];
  status: RunActivityStatus;
  timing: RunTiming | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}> = ({
  indices,
  parts,
  components,
  status,
  timing,
  open,
  onOpenChange,
}) => {
  const timed = status === "running" || timing?.completedAt !== undefined;
  const times = stepTimes(parts);
  const entries = indices.flatMap((index): RunActivityEntry[] => {
    const part = parts[index];
    if (part === undefined) return [];
    const content = (
      <MessagePrimitive.PartByIndex index={index} components={components} />
    );
    const ms = times[index];
    const streaming = status === "running" && part.status.type === "running";
    if (part.type === "tool-call") {
      return [
        {
          id: `tool-${part.toolCallId}`,
          kind: "tool",
          label: toolLabel(part.toolName),
          content,
        },
      ];
    }
    if (part.type === "reasoning") {
      return [
        {
          id: `part-${index}`,
          kind: "commentary",
          label: "Thinking…",
          content: (
            <Commentary text={part.text} ms={ms} streaming={streaming}>
              <div className="text-xs leading-relaxed text-[var(--sub)]">{content}</div>
            </Commentary>
          ),
        },
      ];
    }
    if (part.type === "text") {
      return [
        {
          id: `part-${index}`,
          kind: "commentary",
          label: firstLine(part.text),
          content: (
            <Commentary text={part.text} ms={ms} streaming={streaming}>
              {content}
            </Commentary>
          ),
        },
      ];
    }
    return [];
  });

  return (
    <RunActivity
      status={status}
      statusLabel={
        timed
          ? (TIMED_LABELS[status] ?? STATUS_LABELS[status])
          : STATUS_LABELS[status]
      }
      durationLabel={
        timed ? (
          <RunDuration timing={timing} running={status === "running"} />
        ) : undefined
      }
      entries={entries}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
};

export type ThreadComponents = {
  AssistantMessage?: ComponentType;
  Welcome?: ComponentType;
  WelcomeAfter?: ComponentType;
  ToolFallback?: ToolCallMessagePartComponent;
  ComposerExtra?: ComponentType;
  ComposerCancel?: ComponentType;
  ComposerStatus?: ComponentType;
  AssistantActions?: ComponentType;
};
export type ThreadProps = {
  components?: ThreadComponents;
  autoFocus?: boolean;
};
const Components = createContext<ThreadComponents>({});
const isEmpty = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  (!s.thread.isLoading || s.threads.isLoading);
const canResume = (s: AssistantState) =>
  !!s.thread.canResume && s.composer.type === "thread" && s.composer.isEmpty;

export function Thread({ components = {}, autoFocus = true }: ThreadProps) {
  const empty = useAuiState(isEmpty);
  const Welcome = components.Welcome;
  const WelcomeAfter = components.WelcomeAfter;
  return (
    <Components.Provider value={components}>
      <ThreadPrimitive.Root
        className="aui-root aui-thread-root bg-background flex h-full flex-col"
        style={{
          ["--thread-max-width" as string]: "44rem",
        }}
      >
        <ThreadPrimitive.Viewport
          turnAnchor="top"
          data-slot="aui_thread-viewport"
          className="aui-thread-viewport relative min-h-0 flex-1 overflow-y-auto"
        >
          <div
            className={`mx-auto flex min-h-full w-full max-w-(--thread-max-width) flex-col px-4 pt-4 ${empty ? "justify-center" : ""}`}
          >
            {Welcome && (
              <AuiIf condition={isEmpty}>
                <Welcome />
              </AuiIf>
            )}
            <AuiIf
              condition={(s) =>
                s.thread.messages.length === 0 &&
                s.thread.isLoading &&
                !s.threads.isLoading
              }
            >
              <p role="status">Loading conversation…</p>
            </AuiIf>
            <AuiIf
              condition={(s) =>
                s.thread.hasEarlier || s.thread.isLoadingEarlier
              }
            >
              <ThreadPrimitive.LoadEarlier asChild>
                <button type="button">Load earlier messages</button>
              </ThreadPrimitive.LoadEarlier>
            </AuiIf>
            <div
              data-slot="aui_message-group"
              className="mb-14 flex flex-col gap-y-6 empty:hidden"
            >
              <ThreadPrimitive.Messages>
                {() => <ThreadMessage />}
              </ThreadPrimitive.Messages>
            </div>
            <ThreadPrimitive.ViewportFooter className={`aui-thread-viewport-footer flex flex-col gap-4 bg-background pb-4 ${empty ? "" : "sticky bottom-0 mt-auto"}`}>
              <ThreadFollowupSuggestions />
              <ThreadComposer autoFocus={autoFocus} components={components} />
              {WelcomeAfter && (
                <AuiIf condition={isEmpty}>
                  <WelcomeAfter />
                </AuiIf>
              )}
            </ThreadPrimitive.ViewportFooter>
          </div>
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </Components.Provider>
  );
}

function ThreadMessage() {
  const role = useAuiState((s) => s.message.role);
  const { AssistantMessage: Override } = useContext(Components);
  return role === "user" ? (
    <UserMessage />
  ) : Override ? (
    <Override />
  ) : (
    <AssistantMessage />
  );
}

const UserFile: FileMessagePartComponent = ({
  filename,
  mimeType,
  data,
  sourceType,
  status,
}) => {
  if (mimeType.toLowerCase().startsWith("image/") && sourceType !== "id") {
    const unsafe =
      /^[a-z][a-z\d+.-]*:/i.test(data) &&
      !/^(data:|https?:\/\/|blob:)/i.test(data);
    const image = /^(data:|https?:\/\/|blob:)/i.test(data)
      ? data
      : sourceType === "url"
        ? ""
        : `data:${mimeType};base64,${data}`;
    if (!unsafe && image)
      return (
        <Image type="image" image={image} filename={filename} status={status} />
      );
  }
  return <span>{filename || "Attachment"}</span>;
};
type Dated = {
  readonly role: string;
  readonly createdAt?: Date;
  readonly metadata?: {
    readonly custom?: Record<string, unknown>;
    readonly timing?: { readonly streamStartTime?: number };
  };
};

/**
 * When a message was sent. The runtime stamps a loaded message with the load time, so a loaded one
 * uses its saved time; a reply counts from its run's start, the same moment live and reloaded.
 */
export const sentAt = (message: Dated): Date | undefined => {
  const start = message.role === "assistant" ? message.metadata?.timing?.streamStartTime : undefined;
  if (start !== undefined && Number.isFinite(start)) return new Date(start);
  const saved = message.metadata?.custom?.["created_at"];
  return typeof saved === "string" ? new Date(saved) : message.createdAt;
};

/** The start of the day a message opens, or null when the message before it shares that day. */
export const newDay = (message: Dated, previous: Dated | undefined): number | null => {
  const at = sentAt(message);
  if (at === undefined) return null;
  const day = startOfLocalDay(at);
  const before = previous === undefined ? undefined : sentAt(previous);
  return before !== undefined && startOfLocalDay(before) === day ? null : day;
};

/** A rule with the day's name where the conversation crosses into a new day. */
function DaySeparator() {
  const day = useAuiState((s) => newDay(s.message, s.thread.messages[s.message.index - 1]));
  const today = useStartOfToday();
  if (day === null || today === undefined) return null;
  const label = dayLabel(new Date(day), new Date(today));
  return (
    <div
      role="separator"
      aria-label={label}
      className={cn(mono, "text-muted-foreground flex items-center gap-3 px-2 py-1")}
    >
      <span aria-hidden="true" className="bg-border h-px flex-1" />
      <span aria-hidden="true">{label}</span>
      <span aria-hidden="true" className="bg-border h-px flex-1" />
    </div>
  );
}

/** The message's time, shown while the pointer or keyboard focus is on the message. */
function SentTime() {
  const ms = useAuiState((s) => sentAt(s.message)?.getTime());
  if (ms === undefined) return null;
  const at = new Date(ms);
  return (
    <time
      dateTime={at.toISOString()}
      className={cn(
        mono,
        "text-muted-foreground shrink-0 opacity-0 transition-opacity motion-reduce:transition-none",
        "group-hover/message:opacity-100 group-focus-within/message:opacity-100",
      )}
    >
      {clockTime(at)}
    </time>
  );
}

function UserMessage() {
  const id = useAuiState(
    (s) => s.message.metadata.custom?.server_id as string | undefined,
  );
  return (
    <MessagePrimitive.Root
      id={id ? `message-${id}` : undefined}
      tabIndex={id ? -1 : undefined}
      data-role="user"
      className="group/message scroll-mt-24 px-2"
    >
      <DaySeparator />
      <UserMessageAttachments />
      <div className="flex items-center justify-end gap-2">
        <SentTime />
        <div className="aui-user-message-content w-fit min-w-0 rounded-2xl bg-muted px-4 py-2">
          <MessagePrimitive.Parts components={{ Image, File: UserFile }} />
        </div>
      </div>
    </MessagePrimitive.Root>
  );
}

function AssistantMessage() {
  const { ToolFallback: Tool = ToolFallback, AssistantActions } =
    useContext(Components);
  const id = useAuiState(
    (s) => s.message.metadata.custom?.server_id as string | undefined,
  );
  const messageParts = useAuiState((s) => s.message.parts);
  const messageStatus = useAuiState((s) => s.message.status);
  const messageTiming = useAuiState((s) => s.message.metadata.timing);
  const recordedStatus = useAuiState(
    (s) => s.message.metadata.custom?.runStatus as RunActivityStatus | undefined,
  );
  const createdAt = useAuiState((s) => s.message.createdAt);
  const [runOpen, setRunOpen] = useState(false);
  const runRef = useRef<HTMLDivElement>(null);
  const lockScroll = useScrollLock(runRef, 200);

  const answerFrom = useMemo(
    () => runActivityStartsAt(messageParts),
    [messageParts],
  );
  const { activity, attention, visible, cardGroups } = useMemo(
    () => classifyParts(messageParts, answerFrom),
    [messageParts, answerFrom],
  );
  const pendingIds = useMemo(
    () => pendingApprovalToolCallIds(messageParts, attention),
    [messageParts, attention],
  );
  const savedTiming = useMemo<RunTiming | undefined>(() => {
    if (
      messageTiming === undefined ||
      !Number.isFinite(messageTiming.streamStartTime)
    ) {
      return undefined;
    }
    return {
      startedAt: messageTiming.streamStartTime,
      ...(messageTiming.totalStreamTime !== undefined && {
        completedAt:
          messageTiming.streamStartTime + messageTiming.totalStreamTime,
      }),
    };
  }, [messageTiming]);
  const createdTiming = useMemo<RunTiming | undefined>(() => {
    const startedAt = createdAt instanceof Date ? createdAt.getTime() : Number.NaN;
    return Number.isFinite(startedAt) ? { startedAt } : undefined;
  }, [createdAt]);
  const liveStatus = messageStatus ? activityStatus(messageStatus) : undefined;
  // A live decision or a running clock outranks the saved ending; a saved
  // cancellation or failure outranks the runtime's generic "complete".
  const status =
    liveStatus === "running" || liveStatus === "requires-action"
      ? liveStatus
      : (recordedStatus ?? liveStatus ?? "complete");
  const components = useMemo<MessagePrimitive.Parts.Props["components"]>(
    () => ({
      Text: MarkdownText,
      Reasoning,
      tools: { Fallback: Tool },
    }),
    [Tool],
  );

  return (
    <MessagePrimitive.Root
      id={id ? `message-${id}` : undefined}
      tabIndex={id ? -1 : undefined}
      data-role="assistant"
      className="group/message scroll-mt-24 px-2"
    >
      <DaySeparator />
      <div ref={runRef} className="aui-assistant-message-content">
        {(() => {
          const renderPart = (index: number) => (
            <MessagePrimitive.PartByIndex
              key={index}
              index={index}
              components={components}
            />
          );
          const shown = visible.map((part) => {
            if (typeof part === "number") return renderPart(part);
            const indices = cardGroups[part];
            if (part === "import") {
              return (
                <div key={part} role="group" aria-label="Statement reviews" className="flex flex-col gap-3 empty:hidden">
                  {indices.map(renderPart)}
                </div>
              );
            }
            const [singular, plural] = RECEIPT_LABELS[part];
            return (
              <details key={part} className="action-receipts">
                <summary>
                  <ChevronRight size={15} aria-hidden="true" />
                  {indices.length} {indices.length === 1 ? singular : plural}
                </summary>
                {indices.map(renderPart)}
              </details>
            );
          });
          const waiting =
            attention.length > 0 ? (
              <div className="flex flex-col gap-2.5">
                {pendingIds.length >= 2 && <BatchApprovalBar toolCallIds={pendingIds} />}
                {attention.map(renderPart)}
              </div>
            ) : undefined;
          return (
            <>
              {activity.length > 0 && (
                <RunActivityGroup
                  indices={activity}
                  parts={messageParts}
                  components={components}
                  status={status}
                  timing={savedTiming ?? createdTiming}
                  open={runOpen}
                  onOpenChange={(nextOpen) => {
                    lockScroll();
                    setRunOpen(nextOpen);
                  }}
                />
              )}
              {waiting}
              {shown.length > 0 ? (
                <div className="flex flex-col gap-3">{shown}</div>
              ) : null}
            </>
          );
        })()}
        <Sources />
        <MessagePrimitive.Error>
          <ErrorPrimitive.Root role="alert">
            <ErrorPrimitive.Message />
          </ErrorPrimitive.Root>
        </MessagePrimitive.Error>
      </div>
      <div className="flex items-center gap-2">
        <ActionBarPrimitive.Root hideWhenRunning>
          <ActionBarPrimitive.Copy aria-label="Copy answer">
            <Copy size={14} />
          </ActionBarPrimitive.Copy>
        </ActionBarPrimitive.Root>
        {AssistantActions && <AssistantActions />}
        <SentTime />
      </div>
    </MessagePrimitive.Root>
  );
}

/** One size and a centered icon, so the composer's buttons line up. */
const composerButton = "inline-flex size-7 shrink-0 items-center justify-center rounded-full";

export function ThreadComposer({ autoFocus = false, components = {} }: {
  autoFocus?: boolean;
  components?: Pick<ThreadComponents, "ComposerExtra" | "ComposerCancel" | "ComposerStatus">;
}) {
  const { ComposerExtra, ComposerCancel, ComposerStatus } = components;
  return (
    <ComposerPrimitive.Root
      className="aui-composer-root relative flex w-full flex-col"
      style={{
        ["--composer-bg" as string]: "var(--surface-2)",
        ["--composer-radius" as string]: "22px",
        ["--composer-padding" as string]: "8px",
      }}
    >
      <ComposerPrimitive.AttachmentDropzone asChild>
        <div
          data-slot="aui_composer-shell"
          className="aui_composer-shell flex flex-col gap-2 rounded-(--composer-radius) border border-white/10 bg-(--composer-bg) p-2 focus-within:border-white/25"
        >
          <ComposerAttachments />
          <ComposerPrimitive.Input
            placeholder="Message Arno…"
            aria-label="Message Arno"
            rows={1}
            autoFocus={autoFocus}
            enterKeyHint="send"
            className="aui-composer-input max-h-48 min-h-10 w-full resize-none bg-transparent px-2.5 py-1 text-base outline-none"
          />
          <div className="flex items-center justify-between">
            <div>{ComposerExtra && <ComposerExtra />}</div>
            <div className="flex items-center gap-2">
              <AuiIf
                condition={(s) =>
                  s.thread.capabilities.dictation &&
                  s.composer.dictation == null
                }
              >
                <ComposerPrimitive.Dictate aria-label="Start voice input" className={cn(composerButton, "aui-composer-dictate text-muted-foreground hover:text-foreground")}>
                  <Mic size={16} />
                </ComposerPrimitive.Dictate>
              </AuiIf>
              <AuiIf
                condition={(s) =>
                  s.thread.capabilities.dictation &&
                  s.composer.dictation != null
                }
              >
                <ComposerPrimitive.StopDictation aria-label="Stop voice input" className={cn(composerButton, "aui-composer-stop-dictation text-destructive")}>
                  <Square size={14} />
                </ComposerPrimitive.StopDictation>
              </AuiIf>
              <AuiIf condition={(s) => !s.composer.canCancel && !canResume(s)}>
                <ComposerPrimitive.Send aria-label="Send message" className={cn(composerButton, "aui-composer-send bg-[var(--lime)] text-[var(--lime-ink)] disabled:opacity-50")}>
                  <ArrowUp size={16} />
                </ComposerPrimitive.Send>
              </AuiIf>
              <AuiIf condition={canResume}>
                <ComposerPrimitive.Resume aria-label="Resume generating" className={composerButton}>
                  <Play size={16} />
                </ComposerPrimitive.Resume>
              </AuiIf>
              <AuiIf condition={(s) => s.composer.canCancel}>
                {ComposerCancel ? (
                  <ComposerCancel />
                ) : (
                  <ComposerPrimitive.Cancel aria-label="Stop generating" className={composerButton}>
                    <Square size={14} />
                  </ComposerPrimitive.Cancel>
                )}
              </AuiIf>
            </div>
          </div>
          {ComposerStatus && <ComposerStatus />}
        </div>
      </ComposerPrimitive.AttachmentDropzone>
    </ComposerPrimitive.Root>
  );
}
