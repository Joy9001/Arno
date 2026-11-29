import { createContext } from "react";
import type { ActivityTab } from "./pages/Activity";
import type { MoneyTab } from "./pages/Money";
import type { User } from "./types";

export const PAGE_IDS = ["ask", "chats", "money", "activity", "recaps", "settings"] as const;
export type PageId = (typeof PAGE_IDS)[number];

export const MONEY_TABS: MoneyTab[] = ["timeline", "accounts", "schedules", "goals", "people"];
export const ACTIVITY_TABS: ActivityTab[] = ["ledger", "imports", "inbox"];
export const THREAD_ID = /^[A-Za-z0-9_-]{1,120}$/;

export const NAVIGATE_EVENT = "arno:navigate";

export const isPage = (value: string | undefined): value is PageId =>
  PAGE_IDS.includes(value as PageId);

/**
 * Routes: / and /ask, /chats/<thread>/<message>, /money/<tab>, /activity/<tab>[/<import>],
 * /recaps[/<period>], /settings/<section>. /money/projection opens the timeline. The section
 * is returned as written; Settings owns the list of sections.
 */
export function readRoute(pathname: string): {
  page: PageId;
  money: MoneyTab;
  activity: ActivityTab;
  section: string;
  thread: string | null;
  message: string | null;
  importId: string | null;
} {
  const [rawPage, rawTab, rawMessage] = pathname.split("/").slice(1);
  const page: PageId = isPage(rawPage) ? rawPage : "ask";
  const money = rawTab === "projection"
    ? "timeline"
    : MONEY_TABS.includes(rawTab as MoneyTab)
      ? (rawTab as MoneyTab)
      : "timeline";
  const activity = ACTIVITY_TABS.includes(rawTab as ActivityTab)
    ? (rawTab as ActivityTab)
    : "ledger";
  const thread = page === "chats" && rawTab && THREAD_ID.test(rawTab) ? rawTab : null;
  const message =
    thread && rawMessage && THREAD_ID.test(rawMessage) ? rawMessage : null;
  const importId =
    page === "activity" &&
    activity === "imports" &&
    rawMessage &&
    THREAD_ID.test(rawMessage)
      ? rawMessage
      : null;
  return { page, money, activity, section: rawTab ?? "", thread, message, importId };
}

/**
 * Links from before path routes keep working: /#money/accounts moves to /money/accounts, #home to
 * /ask, and #home/<thread>/<message> to /chats/<thread>/<message>. Other fragments stay.
 */
export function upgradeLegacyLink(): void {
  const { pathname, hash } = window.location;
  const route = hash.slice(1);
  const [root, thread, message] = route.split("/");
  if (pathname !== "/" || !(root === "home" || isPage(root))) return;
  const path =
    root !== "home"
      ? route
      : thread && THREAD_ID.test(thread)
        ? `chats/${thread}${message && THREAD_ID.test(message) ? `/${message}` : ""}`
        : "ask";
  window.history.replaceState(null, "", `/${path}`);
}

/** A plain left click. Cmd, ctrl, shift, alt, and middle clicks keep the browser's link behavior. */
export function isPlainClick(
  event: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
): boolean {
  return (
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  );
}

/** Move to an area (and optional sub-route) from anywhere, without prop-drilling. */
export function goTo(page: PageId, sub?: string): void {
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: { page, sub } }));
}

/** The signed-in person, for greetings. */
export const UserContext = createContext<User | null>(null);
