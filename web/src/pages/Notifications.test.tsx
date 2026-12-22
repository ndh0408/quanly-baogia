/** @vitest-environment jsdom */
// Bấm thông báo phải tới ĐÚNG trang cần xử lý: trang này từng bỏ qua `link` và luôn mở báo giá, nên người chỉ có quyền duyệt chi bấm
// "Lệnh chi chờ duyệt" là gặp trang không có quyền.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Notif } from "../lib/api";

const h = vi.hoisted(() => ({ ds: [] as unknown[] }));
vi.mock("../lib/api", async (goc) => {
  const that = await goc<typeof import("../lib/api")>();
  return { ...that, api: { ...that.api, listNotifications: async () => ({ data: h.ds }), markNotifRead: async () => ({ ok: true }) } };
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { NotificationsPage } from "./Notifications";

let khung: HTMLDivElement, root: Root;
beforeEach(() => { location.hash = "#/notifications"; khung = document.createElement("div"); document.body.appendChild(khung); root = createRoot(khung); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });
const tb = (id: number, o: Partial<Notif>): Notif => ({ id, title: `TB ${id}`, body: "", createdAt: "2026-12-22T00:00:00Z", readAt: null, ...o });

describe("Thông báo — đích khi bấm", () => {
  it("theo link của máy chủ; thông báo cũ không link thì mở báo giá; link lạ / ngoài app thì chỉ đánh dấu đã đọc", async () => {
    h.ds = [
      tb(1, { link: "#/duyet-chi", resource: "quote", resourceId: "5" }), tb(2, { link: "/#/quotes/7", resource: "quote", resourceId: "7" }),
      tb(3, { resource: "quote", resourceId: "9" }), tb(4, { link: "https://example.com/x", resource: "quote", resourceId: "5" }), tb(5, { link: "#/invoices-in", resource: "quote", resourceId: "5" }),
      tb(6, { link: "#/quotes/7abc" }), tb(7, { link: "#/duyet-chi-khac", resource: "quote", resourceId: "5" }),
    ];
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><NotificationsPage /></QueryClientProvider>); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const the = [...khung.querySelectorAll<HTMLElement>(".notif")];
    expect(the).toHaveLength(7);
    expect(the[0].textContent).toContain("Mở Duyệt chi");
    const toi = async (i: number) => { location.hash = "#/notifications"; await act(async () => { the[i].click(); await new Promise((r) => setTimeout(r, 10)); }); return location.hash; };
    expect([await toi(0), await toi(1), await toi(2), await toi(3), await toi(4), await toi(5), await toi(6)])
      .toEqual(["#/duyet-chi", "#/quotes/7", "#/quotes/9", "#/notifications", "#/invoices-in", "#/notifications", "#/notifications"]);
  });
});
