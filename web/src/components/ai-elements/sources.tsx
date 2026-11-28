import { useAuiState } from "@assistant-ui/react";
import { safeSourceUrl, type Citation } from "./inline-citation";
import { formatDate } from "../../format";
import { LedgerCitationPreview, citedLedgerCitations } from "./ledger-citation";

export function useSources(): Citation[] {
  const parts = useAuiState((state) => state.message.parts);
  return parts.flatMap((part) => {
    if (part.type !== "source" || part.sourceType !== "url" || !safeSourceUrl(part.url)) return [];
    const metadata = part.providerMetadata?.arno;
    const snippet = metadata && typeof metadata.snippet === "string" ? metadata.snippet : undefined;
    return [{ id: part.id, url: part.url, title: part.title || part.url, snippet }];
  });
}

export function Sources() {
  const sources = useSources();
  const ledger = citedLedgerCitations(useAuiState((state) => state.message.parts));
  const total = sources.length + ledger.length;
  if (!total) return null;
  return (
    <details className="mt-3 rounded-xl border border-white/10 bg-[var(--surface)] px-3 py-2 text-sm">
      <summary className="cursor-pointer select-none font-medium text-[var(--sub)] transition-colors hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lime)]">
        Sources ({total})
      </summary>
      {sources.length > 0 && (
        <ol className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2.5">
          {sources.map((source, index) => {
            let host = "";
            try {
              host = new URL(source.url).hostname.replace(/^www\./, "");
            } catch {
              host = "";
            }
            return (
              <li key={source.id} className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-white/[0.07] font-mono text-[10px] tabular-nums text-[var(--sub)]">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-[var(--lime)] underline underline-offset-2 hover:opacity-85"
                    >
                      {source.title}
                    </a>
                    {host && <span className="font-mono text-[11px] text-[var(--sub)]">{host}</span>}
                  </div>
                  {source.snippet && <p className="mt-0.5 text-xs leading-relaxed text-[var(--sub)]">{source.snippet}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {ledger.length > 0 && (
        <ul className="mt-2.5 space-y-1.5 border-t border-white/[0.06] pt-2.5">
          {ledger.map((source) => (
            <li key={source.id} className="flex min-w-0 items-baseline gap-1.5 text-xs">
              <LedgerCitationPreview source={source} />
              <span className="truncate text-[var(--sub)]" title={source.label}>
                {formatDate(source.date)} · {source.label}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
