"use client";

import { useAuiState } from "@assistant-ui/react";
import { StreamdownTextPrimitive } from "@assistant-ui/react-streamdown";
import { code } from "@streamdown/code";
import { memo, useMemo, type ComponentProps, type FC } from "react";
import { InlineCitation } from "@/components/ai-elements/inline-citation";
import {
  LedgerCitationPreview,
  useLedgerCitations,
} from "@/components/ai-elements/ledger-citation";
import { useSources } from "@/components/ai-elements/sources";

import { cn } from "@/lib/utils";
import { markdownRemarkPlugins } from "@/chat/markdown-plugins";

type CitationNode = {
  type: string;
  value?: string;
  url?: string;
  children?: CitationNode[];
};

/**
 * Turns `[n]` and `[movement:<id>]` into links that `CitationLink` resolves when it renders.
 * Streamdown caches a parsed block by its text, so resolving here would freeze a marker whose
 * row or source reached the message after the text was first parsed, as happens while streaming.
 */
const citationPlugin = () => (tree: CitationNode) => {
  const visit = (node: CitationNode) => {
    if (!node.children || node.type === "link") return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value) {
        visit(child);
        return [child];
      }
      const pieces = child.value.split(/(\[\d+\]|\[movement:mov_[\w-]+\]|\[cite:\d+\])/g);
      return pieces.filter(Boolean).map((piece) => {
        const movement = /^\[movement:(mov_[\w-]+)\]$/.exec(piece)?.[1];
        const source = /^\[(\d+)\]$/.exec(piece)?.[1];
        const cited = /^\[cite:(\d+)\]$/.exec(piece)?.[1];
        const url = movement
          ? `https://arno.invalid/movement/${movement}`
          : source
            ? `https://arno.invalid/source/${encodeURIComponent(source)}`
            : cited
              ? `https://arno.invalid/cited/${cited}`
              : undefined;
        return url
          ? { type: "link", url, children: [{ type: "text", value: cited ? `[${cited}]` : piece }] }
          : { type: "text", value: piece };
      });
    });
  };
  visit(tree);
};

const plugins = [...markdownRemarkPlugins, citationPlugin];

/** A citation resolved against the message as it is now; an unknown one stays plain text. */
function CitationLink({ href, children, className }: ComponentProps<"a">) {
  const sources = useSources();
  const ledger = useLedgerCitations();
  const movement = ledger.find((item) => item.url === href);
  if (movement) return <LedgerCitationPreview source={movement} />;
  const cited = /^https:\/\/arno\.invalid\/cited\/(\d+)$/.exec(href ?? "")?.[1];
  const source = cited
    ? sources[Number(cited) - 1]
    : sources.find((item) => `https://arno.invalid/source/${encodeURIComponent(item.id)}` === href);
  return source ? (
    <InlineCitation source={source}>{children}</InlineCitation>
  ) : (
    <span className={className}>{children}</span>
  );
}

type Anchor = { kind?: unknown; start?: unknown; end?: unknown };
type ProviderCitation = { anchor?: Anchor | null; sources?: { url?: unknown }[] };

/**
 * Places a `[cite:n]` marker where the provider says a web source backs the text, n being the
 * source's place in the Sources list. A model's own search (Gemini's Google Search, for one) has no
 * numbered results to cite; PydanticAI sends where each source applies on the text part's metadata,
 * in characters, so the text is indexed by code point. A `marker` anchor is a marker the model
 * wrote itself, which is replaced rather than repeated.
 */
export function withCitationMarkers(
  text: string,
  citations: unknown,
  sourceIds: readonly string[],
): string {
  if (!Array.isArray(citations) || citations.length === 0) return text;
  const chars = Array.from(text);
  const edits: { start: number; end: number; numbers: number[] }[] = [];
  for (const citation of citations as ProviderCitation[]) {
    const anchor = citation?.anchor;
    const from = anchor?.start;
    const to = anchor?.end;
    if (
      typeof from !== "number" ||
      typeof to !== "number" ||
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) ||
      from < 0 ||
      from > to ||
      to > chars.length
    )
      continue;
    let start = from;
    let end = to;
    const numbers = [
      ...new Set(
        (Array.isArray(citation.sources) ? citation.sources : [])
          .map((source) => (typeof source?.url === "string" ? sourceIds.indexOf(source.url) + 1 : 0))
          .filter((number) => number > 0),
      ),
    ];
    if (numbers.length === 0) continue;
    if (anchor?.kind !== "marker") {
      // After the cited words, before any space or newline, so a marker never opens the next line.
      while (end > start && /\s/.test(chars[end - 1] ?? "")) end -= 1;
      start = end;
    }
    const same = edits.find((edit) => edit.start === start && edit.end === end);
    if (same) same.numbers = [...new Set([...same.numbers, ...numbers])];
    else edits.push({ start, end, numbers });
  }
  // From the end backwards, so earlier positions still hold; an edit overlapping a later one is dropped.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let floor = chars.length;
  for (const edit of edits) {
    if (edit.end > floor) continue;
    chars.splice(edit.start, edit.end - edit.start, edit.numbers.map((n) => `[cite:${n}]`).join(""));
    floor = edit.start;
  }
  return chars.join("");
}

const MarkdownTextImpl: FC = () => {
  const components = useMemo(() => ({ ...defaultComponents, a: CitationLink }), []);
  const citations = useAuiState((state) =>
    state.part.type === "text"
      ? (state.part.providerMetadata?.pydantic_ai as { citations?: unknown } | undefined)?.citations
      : undefined,
  );
  const sourceIds = useSources()
    .map((source) => source.id)
    .join("\n");
  const preprocess = useMemo(
    () => (text: string) => withCitationMarkers(text, citations, sourceIds.split("\n")),
    [citations, sourceIds],
  );
  return (
    <StreamdownTextPrimitive
      containerClassName="aui-md"
      components={components}
      preprocess={preprocess}
      plugins={{ code }}
      remarkPlugins={plugins}
      controls={{ code: true, table: false }}
      codeBlockMaxHeight={320}
      // Finance replies may quote untrusted text. The custom link and image
      // renderers below never create a live link or load a remote image, and
      // this hardening keeps raw HTML and non-web protocols out of the tree.
      security={{
        allowedProtocols: ["https", "http", "mailto"],
        allowDataImages: false,
      }}
      remarkRehypeOptions={{ allowDangerousHtml: false }}
      defer
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

const defaultComponents = {
  h1: ({ className, ...props }: ComponentProps<"h1">) => (
    <h1
      className={cn(
        "aui-md-h1 mt-5 mb-2 scroll-m-20 text-xl font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }: ComponentProps<"h2">) => (
    <h2
      className={cn(
        "aui-md-h2 mt-5 mb-2 scroll-m-20 text-lg font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }: ComponentProps<"h3">) => (
    <h3
      className={cn(
        "aui-md-h3 mt-4 mb-1.5 scroll-m-20 text-base font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }: ComponentProps<"h4">) => (
    <h4
      className={cn(
        "aui-md-h4 mt-3.5 mb-1 scroll-m-20 text-base font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }: ComponentProps<"h5">) => (
    <h5
      className={cn(
        "aui-md-h5 mt-3 mb-1 text-sm font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }: ComponentProps<"h6">) => (
    <h6
      className={cn(
        "aui-md-h6 mt-3 mb-1 text-sm font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }: ComponentProps<"p">) => (
    <p
      className={cn(
        "aui-md-p my-3 leading-relaxed first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  // Finance replies may quote untrusted text. Never turn it into a live link,
  // and never let a remote image load by itself.
  a: ({ className, children }: ComponentProps<"a">) => (
    <span className={cn("aui-md-a text-foreground/90", className)}>
      {children}
    </span>
  ),
  img: () => null,
  blockquote: ({ className, ...props }: ComponentProps<"blockquote">) => (
    <blockquote
      className={cn(
        "aui-md-blockquote border-muted-foreground/30 text-muted-foreground my-3 border-s-2 ps-4",
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }: ComponentProps<"ul">) => (
    <ul
      className={cn(
        "aui-md-ul marker:text-muted-foreground my-3 ms-5 list-disc [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }: ComponentProps<"ol">) => (
    <ol
      className={cn(
        "aui-md-ol marker:text-muted-foreground my-3 ms-5 list-decimal [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }: ComponentProps<"hr">) => (
    <hr
      className={cn("aui-md-hr border-muted-foreground/20 my-3", className)}
      {...props}
    />
  ),
  table: ({ className, ...props }: ComponentProps<"table">) => (
    <div className="aui-md-table-wrapper answer-md-table my-3 overflow-x-auto">
      <table
        className={cn(
          "aui-md-table w-full border-collapse text-[13px]",
          className,
        )}
        {...props}
      />
    </div>
  ),
  thead: ({ className, ...props }: ComponentProps<"thead">) => (
    <thead
      className={cn("aui-md-thead bg-transparent", className)}
      {...props}
    />
  ),
  th: ({ className, ...props }: ComponentProps<"th">) => (
    <th
      className={cn(
        "aui-md-th border-muted-foreground/20 border-b px-0 py-2 pe-3 text-start text-[11px] font-medium text-muted-foreground last:pe-0 [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }: ComponentProps<"td">) => (
    <td
      className={cn(
        "aui-md-td border-muted-foreground/20 border-b px-0 py-2 pe-3 text-start align-top last:pe-0 [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }: ComponentProps<"tr">) => (
    <tr
      className={cn(
        "aui-md-tr m-0 p-0 [&:last-child>td]:border-b-0",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }: ComponentProps<"li">) => (
    <li className={cn("aui-md-li leading-relaxed", className)} {...props} />
  ),
  strong: ({ className, ...props }: ComponentProps<"strong">) => (
    <strong
      className={cn("aui-md-strong font-semibold", className)}
      {...props}
    />
  ),
  sup: ({ className, ...props }: ComponentProps<"sup">) => (
    <sup
      className={cn("aui-md-sup [&>a]:text-xs [&>a]:no-underline", className)}
      {...props}
    />
  ),
  inlineCode: ({ className, ...props }: ComponentProps<"code">) => (
    <code
      className={cn(
        "aui-md-inline-code bg-muted rounded-md px-1.5 py-0.5 font-mono text-[0.85em]",
        className,
      )}
      {...props}
    />
  ),
};
