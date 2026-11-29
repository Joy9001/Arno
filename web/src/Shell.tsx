import { Fragment, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import {
  AlertCircle,
  CirclePlay,
  List,
  MessageSquare,
  Settings,
  Sparkle,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { api, errorMessage } from "./api";
import { ASK_EVENT, ATTACH_EVENT, type AskDetail, type AttachDetail } from "./ask";
import { logout, type User } from "./auth";
import { Assistant } from "./chat/Chat";
import {
  ACTIVITY_TABS,
  isPage,
  isPlainClick,
  MONEY_TABS,
  NAVIGATE_EVENT,
  readRoute,
  THREAD_ID,
  upgradeLegacyLink,
  UserContext,
  type PageId,
} from "./nav";
import { Orb } from "./Orb";
import { ActivityPage, type ActivityTab } from "./pages/Activity";
import { MoneyPage, type MoneyTab } from "./pages/Money";
import { RecapsPage } from "./pages/Recaps";
import { SETTINGS_SECTIONS, SettingsPanel } from "./panels/Settings";
import type { NotificationList, RecapList } from "./types";

const NAV: Array<{ id: PageId; label: string; title: string; Icon: LucideIcon }> = [
  { id: "ask", label: "Ask", title: "Ask", Icon: Sparkle },
  { id: "chats", label: "Chats", title: "Chats", Icon: MessageSquare },
  { id: "money", label: "Money", title: "Money", Icon: Wallet },
  { id: "activity", label: "Activity", title: "Activity", Icon: List },
  { id: "recaps", label: "Recaps", title: "Recaps", Icon: CirclePlay },
];
const SETTINGS = { id: "settings" as const, label: "Settings", title: "Settings", Icon: Settings };
const PAGES = [...NAV, SETTINGS];
// Phones keep four areas and More; Chats lives in the conversation's own History.
const TABBAR: PageId[] = ["ask", "money", "activity", "recaps", "settings"];

/** The 1180px edge is where the canvas leaves the side of the conversation for a sheet. */
function useCompactViewport(): boolean {
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 1180px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1180px)");
    const handler = () => setCompact(query.matches);
    query.addEventListener("change", handler);
    return () => query.removeEventListener("change", handler);
  }, []);
  return compact;
}

type OpenThreadDetail =
  | string
  | { threadId?: unknown; messageId?: unknown }
  | null;

const sectionOf = (raw: string) =>
  SETTINGS_SECTIONS.some((item) => item.id === raw) ? raw : "profile";

function openThreadDetail(detail: OpenThreadDetail): {
  thread: string;
  message: string | null;
} {
  if (typeof detail === "string") return { thread: detail.trim(), message: null };
  const thread = String(detail?.threadId ?? "").trim();
  const message = String(detail?.messageId ?? "").trim();
  return { thread, message: message || null };
}

async function threadExists(threadId: string): Promise<boolean> {
  try {
    await api<unknown>(`/api/threads/${encodeURIComponent(threadId)}/messages`);
    return true;
  } catch {
    return false;
  }
}

export function Shell({ user, onSignedOut }: { user: User | null; onSignedOut: () => void }) {
  const initial = readRoute(window.location.pathname);
  const [page, setPage] = useState<PageId>(initial.page);
  const [moneyTab, setMoneyTab] = useState<MoneyTab>(initial.money);
  const [activityTab, setActivityTab] = useState<ActivityTab>(initial.activity);
  const [settingsSection, setSettingsSection] = useState(() => sectionOf(initial.section));
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [recapsNew, setRecapsNew] = useState(0);
  const [focusThreadId, setFocusThreadId] = useState<string | null>(null);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [focusImportId, setFocusImportId] = useState<string | null>(initial.importId);
  const [newChatSignal, setNewChatSignal] = useState(initial.page === "ask" ? 1 : 0);
  const [seed, setSeed] = useState<{ id: number; text: string; send?: boolean } | null>(null);
  const seedSeqRef = useRef(0);
  const [attachments, setAttachments] = useState<{
    id: number;
    files: File[];
    send?: boolean;
  } | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const compact = useCompactViewport();
  const talking = page === "ask" || page === "chats";
  const threadRef = useRef<string | undefined>(undefined);
  const [thread, setThread] = useState<{ id?: string; title?: string }>({});

  const go = useCallback((next: PageId, sub?: string) => {
    setPage(next);
    if (!(next === "activity" && sub?.startsWith("imports/"))) {
      setFocusImportId(null);
    }
    const tail = sub ?? (next === "chats" ? threadRef.current : undefined);
    const path = tail ? `/${next}/${tail}` : `/${next}`;
    if (window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
  }, []);

  // The open conversation is part of the Chats address, so Back, a reload, or a copied link
  // reopens it.
  const onThreadChange = useCallback((threadId: string | undefined, title: string | undefined) => {
    const previous = threadRef.current;
    threadRef.current = threadId;
    setThread({ id: threadId, title });
    const [, root, shown] = window.location.pathname.split("/");
    if (root !== "chats" || shown === threadId) return;
    // The address names a conversation that is still opening, so it stays.
    if (shown && shown !== previous) return;
    const path = threadId ? `/chats/${threadId}` : "/chats";
    // Moving between saved conversations is a step Back undoes; bare /chats only learns which
    // one opened.
    if (shown && threadId) window.history.pushState(null, "", path);
    else window.history.replaceState(null, "", path);
  }, []);

  // A link opens its conversation only when the thread exists; otherwise the address shows the
  // one already open.
  const focusLinkedThread = useCallback((path: string, thread: string, message: string | null) => {
    void threadExists(thread).then((exists) => {
      setFocusThreadId(exists ? thread : null);
      setFocusMessageId(exists ? message : null);
      if (!exists && window.location.pathname === path) {
        const open = threadRef.current;
        window.history.replaceState(null, "", open ? `/chats/${open}` : "/chats");
      }
    });
  }, []);

  // Back, Forward, and in-app links all land here, so the view follows the address.
  const syncFromUrl = useCallback(() => {
    upgradeLegacyLink();
    const path = window.location.pathname;
    const next = readRoute(path);
    setPage(next.page);
    if (next.page === "money") setMoneyTab(next.money);
    if (next.page === "activity") setActivityTab(next.activity);
    if (next.page === "settings") setSettingsSection(sectionOf(next.section));
    setFocusImportId(next.importId);
    if (next.thread) {
      focusLinkedThread(path, next.thread, next.message);
    } else {
      setFocusThreadId(null);
      setFocusMessageId(null);
    }
  }, [focusLinkedThread]);

  useEffect(() => {
    const first = readRoute(window.location.pathname);
    if (first.thread) focusLinkedThread(window.location.pathname, first.thread, first.message);
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, [focusLinkedThread, syncFromUrl]);

  // In-app links change the view without a page load. The rail's links handle their own clicks.
  useEffect(() => {
    const onClick = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || !isPlainClick(event)) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download")) {
        return;
      }
      const { origin, pathname } = window.location;
      if (link.origin !== origin || !isPage(link.pathname.split("/")[1])) return;
      if (link.hash && link.pathname === pathname) return;
      event.preventDefault();
      if (link.pathname !== pathname) window.history.pushState(null, "", link.pathname);
      syncFromUrl();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [syncFromUrl]);

  useEffect(() => {
    const onOpenThread = (event: Event) => {
      const { thread, message } = openThreadDetail(
        (event as CustomEvent<OpenThreadDetail>).detail,
      );
      if (!THREAD_ID.test(thread) || (message && !THREAD_ID.test(message))) return;
      void threadExists(thread).then((exists) => {
        if (!exists) return;
        setFocusThreadId(thread);
        setFocusMessageId(message);
        go("chats", message ? `${thread}/${message}` : thread);
      });
    };
    window.addEventListener("arno:open-thread", onOpenThread);
    return () => window.removeEventListener("arno:open-thread", onOpenThread);
  }, [go]);

  useEffect(() => {
    const onNavigate = (event: Event) => {
      const { page: next, sub } = (event as CustomEvent<{ page: PageId; sub?: string }>).detail;
      if (!PAGES.some((item) => item.id === next)) return;
      if (next === "money" && MONEY_TABS.includes(sub as MoneyTab)) setMoneyTab(sub as MoneyTab);
      if (next === "activity" && ACTIVITY_TABS.includes(sub as ActivityTab)) {
        setActivityTab(sub as ActivityTab);
      }
      if (next === "settings" && SETTINGS_SECTIONS.some((item) => item.id === sub)) {
        setSettingsSection(sub as string);
      }
      go(next, sub);
    };
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => window.removeEventListener(NAVIGATE_EVENT, onNavigate);
  }, [go]);

  const refreshUnread = useCallback(async () => {
    try {
      const inbox = await api<NotificationList>("/api/notifications?limit=1");
      setUnread(inbox.unread_count);
    } catch {
      // The badge is best effort; the inbox shows its own error.
    }
  }, []);

  const refreshRecaps = useCallback(async () => {
    try {
      const recaps = await api<Pick<RecapList, "unseen">>("/api/recaps/unseen");
      setRecapsNew(recaps.unseen);
    } catch {
      // The badge is best effort; the page shows its own error.
    }
  }, []);

  // Asking from a data page carries the question into the conversation.
  useEffect(() => {
    const onAsk = (event: Event) => {
      const detail = (event as CustomEvent<AskDetail | string>).detail ?? "";
      const ask = typeof detail === "string" ? { text: detail, send: false } : detail;
      const nextId = ++seedSeqRef.current;
      setSeed((prev) => {
        if (!ask.text) return null;
        if (prev?.send && ask.send) {
          return { id: nextId, text: `${prev.text}\n${ask.text}`, send: true };
        }
        return { id: nextId, ...ask };
      });
      setFocusSignal((value) => value + 1);
      if (page !== "ask" && page !== "chats") go("chats");
    };
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, [page, go]);

  useEffect(() => {
    const onAttach = (event: Event) => {
      const detail = (event as CustomEvent<AttachDetail | File[]>).detail;
      const attach = Array.isArray(detail) ? { files: detail, send: false } : detail;
      if (!attach?.files?.length) return;
      setAttachments({ id: Date.now(), files: attach.files, send: Boolean(attach.send) });
      setFocusSignal((value) => value + 1);
      if (page !== "ask" && page !== "chats") go("chats");
    };
    window.addEventListener(ATTACH_EVENT, onAttach);
    return () => window.removeEventListener(ATTACH_EVENT, onAttach);
  }, [page, go]);

  // The inbox and recap badges refresh on a slow timer.
  useEffect(() => {
    const poll = () => {
      void refreshUnread();
      void refreshRecaps();
    };
    const first = window.setTimeout(poll, 0);
    const timer = window.setInterval(poll, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [refreshUnread, refreshRecaps]);

  // Opening a recap clears its New mark on the page; the rail follows at once.
  useEffect(() => {
    const onSeen = () => void refreshRecaps();
    window.addEventListener("arno:recaps-seen", onSeen);
    return () => window.removeEventListener("arno:recaps-seen", onSeen);
  }, [refreshRecaps]);

  async function signOut() {
    try {
      await logout();
      onSignedOut();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  // Money, Activity, Settings, and Chats reopen where you left them.
  const railSub = (id: PageId) =>
    id === "money"
      ? moneyTab
      : id === "activity"
        ? activityTab
        : id === "settings"
          ? settingsSection
          : undefined;
  function hrefFor(id: PageId): string {
    const sub = railSub(id) ?? (id === "chats" ? thread.id : undefined);
    return sub ? `/${id}/${sub}` : `/${id}`;
  }

  function navigate(event: MouseEvent, id: PageId) {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    if (id === "ask") setNewChatSignal((value) => value + 1);
    go(id, railSub(id));
    void refreshUnread();
    void refreshRecaps();
  }

  const current = PAGES.find((item) => item.id === page) ?? NAV[0];
  const tab = page === "money" ? moneyTab : page === "activity" ? activityTab : "";
  const viewTitle =
    page === "chats"
      ? thread.title
      : page === "settings"
        ? SETTINGS_SECTIONS.find((item) => item.id === settingsSection)?.label
        : tab && tab[0].toUpperCase() + tab.slice(1);
  // Each view's own title tells history entries and browser tabs apart.
  useEffect(() => {
    document.title = [viewTitle, current.title, "Arno"].filter(Boolean).join(" · ");
  }, [viewTitle, current.title]);

  return (
    <UserContext.Provider value={user}>
      <div className="app" data-page={page}>
        <nav className="rail" aria-label="Primary" data-testid="primary-nav">
          <a
            href="/ask"
            className="rail-brand"
            aria-label="Arno, ask"
            onClick={(event) => navigate(event, "ask")}
          >
            <Orb size={38} />
          </a>
          {NAV.map(({ id, label, Icon }) => (
            <a
              key={id}
              href={hrefFor(id)}
              className={page === id ? "rail-item on" : "rail-item"}
              aria-current={page === id ? "page" : undefined}
              aria-label={
                id === "activity" && unread > 0
                  ? `${label}, ${unread} unread`
                  : id === "recaps" && recapsNew > 0
                    ? `${label}, ${recapsNew} new`
                    : label
              }
              onClick={(event) => navigate(event, id)}
            >
              {id === "activity" && unread > 0 && (
                <span className="rail-badge" aria-hidden="true">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
              {id === "recaps" && recapsNew > 0 && (
                <span className="rail-badge" aria-hidden="true">
                  {recapsNew > 99 ? "99+" : recapsNew}
                </span>
              )}
              <Icon size={21} strokeWidth={1.9} aria-hidden="true" />
              <span>{label}</span>
            </a>
          ))}
          <a
            href={hrefFor("settings")}
            className={page === "settings" ? "rail-item rail-foot on" : "rail-item rail-foot"}
            aria-current={page === "settings" ? "page" : undefined}
            onClick={(event) => navigate(event, "settings")}
          >
            <Settings size={21} strokeWidth={1.9} aria-hidden="true" />
            <span>Settings</span>
          </a>
        </nav>

        <div className="stage">
          <h1 className="sr-only">{current.title}</h1>
          {error && (
            <p className="topbar-error" role="alert">
              <AlertCircle size={15} strokeWidth={1.8} aria-hidden="true" />
              {error}
            </p>
          )}

          {/* One conversation, always mounted, so a reply keeps streaming while you look
              at your money. Ask shows it as the agent's home; Chats adds the list. */}
          <div
            className={talking ? "talk" : "talk talk-hidden"}
            data-mode={page === "chats" ? "chats" : "ask"}
            hidden={!talking}
          >
            <Assistant
              seed={seed}
              focusSignal={focusSignal}
              onSeedConsumed={() => setSeed(null)}
              attachments={attachments}
              onAttachmentsConsumed={() => setAttachments(null)}
              focusThreadId={focusThreadId}
              focusMessageId={focusMessageId}
              onFocusHandled={() => {
                setFocusThreadId(null);
                setFocusMessageId(null);
              }}
              newChatSignal={newChatSignal}
              listInline={page === "chats" && !compact}
              onConversationStarted={() => {
                if (page === "ask") go("chats");
              }}
              onThreadChange={onThreadChange}
              onActivity={() => void refreshUnread()}
            />
          </div>

          {page === "money" && (
            <MoneyPage
              tab={moneyTab}
              onTab={(tab) => {
                setMoneyTab(tab);
                go("money", tab);
              }}
            />
          )}
          {page === "activity" && (
            <ActivityPage
              tab={activityTab}
              importId={focusImportId}
              unread={unread}
              onInboxChanged={() => void refreshUnread()}
              onTab={(tab) => {
                setActivityTab(tab);
                setFocusImportId(null);
                go("activity", tab);
              }}
              onImportId={(importId) => {
                setFocusImportId(importId);
                go("activity", `imports/${importId}`);
              }}
            />
          )}
          {page === "recaps" && <RecapsPage />}
          {page === "settings" && (
            <SettingsPanel
              section={settingsSection}
              onSection={(next) => {
                setSettingsSection(next);
                go("settings", next);
              }}
              onSignOut={() => void signOut()}
            />
          )}
        </div>

        <nav className="tabbar" aria-label="Primary" data-testid="mobile-nav">
          {TABBAR.map((id) => {
            const item = PAGES.find((entry) => entry.id === id) ?? NAV[0];
            const on = page === id || (id === "ask" && page === "chats");
            const label = id === "settings" ? "More" : item.label;
            return (
              <Fragment key={id}>
                <a
                  href={hrefFor(id)}
                  className={on ? "tabbar-item on" : "tabbar-item"}
                  aria-current={on ? "page" : undefined}
                  aria-label={
                    id === "activity" && unread > 0
                      ? `Activity, ${unread} unread`
                      : id === "recaps" && recapsNew > 0
                        ? `Recaps, ${recapsNew} new`
                        : label
                  }
                  onClick={(event) => navigate(event, id)}
                >
                  {id === "ask" ? (
                    <Orb size={24} />
                  ) : (
                    <item.Icon size={22} strokeWidth={1.9} aria-hidden="true" />
                  )}
                  <span>{label}</span>
                  {id === "activity" && unread > 0 && <span className="tabbar-badge">{unread}</span>}
                  {id === "recaps" && recapsNew > 0 && <span className="tabbar-badge">{recapsNew}</span>}
                </a>
              </Fragment>
            );
          })}
        </nav>

      </div>
    </UserContext.Provider>
  );
}
