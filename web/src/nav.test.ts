import { afterEach, expect, it } from "vitest";
import { readRoute, upgradeLegacyLink } from "./nav";

afterEach(() => window.history.replaceState(null, "", "/"));

it("reads each page, tab, and id from the path", () => {
  expect(readRoute("/")).toMatchObject({ page: "ask", thread: null });
  expect(readRoute("/nowhere")).toMatchObject({ page: "ask" });
  expect(readRoute("/chats/cnv_a/msg_b")).toMatchObject({
    page: "chats",
    thread: "cnv_a",
    message: "msg_b",
  });
  expect(readRoute("/chats/not%20an%20id")).toMatchObject({ page: "chats", thread: null });
  expect(readRoute("/money/projection")).toMatchObject({ page: "money", money: "timeline" });
  expect(readRoute("/activity/imports/imp_1")).toMatchObject({
    page: "activity",
    activity: "imports",
    importId: "imp_1",
  });
  expect(readRoute("/settings/categories")).toMatchObject({ section: "categories" });
  expect(readRoute("/settings/nope")).toMatchObject({ page: "settings", section: "nope" });
});

it("moves links from before path routes to their path and leaves other fragments", () => {
  const upgraded = (address: string) => {
    window.history.replaceState(null, "", address);
    upgradeLegacyLink();
    return window.location.pathname + window.location.hash;
  };
  expect(upgraded("/#money/accounts")).toBe("/money/accounts");
  expect(upgraded("/#home")).toBe("/ask");
  expect(upgraded("/#home/cnv_a/msg_b")).toBe("/chats/cnv_a/msg_b");
  expect(upgraded("/#footnote-1")).toBe("/#footnote-1");
  expect(upgraded("/chats/cnv_a#money")).toBe("/chats/cnv_a#money");
});
