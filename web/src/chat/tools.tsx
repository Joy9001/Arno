import { useState } from "react";
import {
  defineToolkit,
  type ToolCallMessagePartComponent,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { ToolFallback } from "@/components/tool-fallback.aui";
import { ChatToolFallback } from "./parts";
import { TOOL_COPY, toolLabel, type ToolCopy } from "./tool-copy";
import { ToolWidgets } from "./widgets";
import { hasStandaloneWidget } from "./widgets/results";

function summary(copy: ToolCopy, props: ToolCallMessagePartProps): string {
  if (props.status?.type === "running") return copy.running;
  if (props.status?.type === "incomplete") {
    return props.status.reason === "cancelled"
      ? "This step was cancelled."
      : "This step failed. Open for the details.";
  }
  return copy.done;
}

function KnownToolBody({
  copy,
  ...props
}: ToolCallMessagePartProps & { copy: ToolCopy }) {
  const [open, setOpen] = useState(false);
  return (
    <ToolFallback.Root open={open} onOpenChange={setOpen}>
      <ToolFallback.Trigger
        toolName={copy.label}
        status={props.status}
      />
      <ToolFallback.Content>
        <p className="aui-tool-summary">{summary(copy, props)}</p>
        <ToolFallback.Error status={props.status} />
        <ToolFallback.Args argsText={props.argsText} />
        <ToolFallback.Result result={props.result} />
      </ToolFallback.Content>
    </ToolFallback.Root>
  );
}

const Tool: ToolCallMessagePartComponent = (props) => {
  if (props.approval || props.status.type === "requires-action")
    return <ChatToolFallback {...props} />;
  if (hasStandaloneWidget(props.toolName, props.result)) {
    return (
      <ToolWidgets
        toolName={props.toolName}
        args={props.args}
        result={props.result}
      />
    );
  }
  const fallbackLabel = toolLabel(props.toolName);
  const copy = TOOL_COPY[props.toolName] ?? {
    label: fallbackLabel,
    running: `${fallbackLabel}…`,
    done: `${fallbackLabel}.`,
  };
  return <KnownToolBody copy={copy} {...props} />;
};

export const CHAT_TOOLKIT = defineToolkit({
  run_query: { type: "backend", render: Tool },
  project: { type: "backend", render: Tool },
  record_movements: { type: "backend", render: Tool },
  correct_movement: { type: "backend", render: Tool },
  update_setup: { type: "backend", render: Tool },
  undo: { type: "backend", render: Tool },
  run_python: { type: "backend", render: Tool },
  web_search: { type: "backend", render: Tool },
});
