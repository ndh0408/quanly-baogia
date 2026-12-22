/** @vitest-environment jsdom */
// HĐNS chờ lập hồ sơ + bảng nghiệm thu ở trang Nhân sự (chị Lan Anh 2026-12-07).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { HangHdns, HangNghiemThu } from "../lib/api";

const h = vi.hoisted(() => ({ cho: { data: [] as unknown[], truncated: false } }));
vi.mock("../lib/api", async (goc) => { const that = await goc<typeof import("../lib/api")>(); return { ...that, api: { ...that.api, hdnsCho: async () => h.cho } }; });
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { HdnsCho } from "../components/HdnsCho";
import { BangNghiemThu } from "../components/BangNghiemThu";

let khung: HTMLDivElement, root: Root;
beforeEach(() => {
  h.cho = { data: [], truncated: false };
  khung = document.createElement("div"); document.body.appendChild(khung); root = createRoot(khung);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });
const cho = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
async function ve(el: ReactElement) { await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>); }); await cho(); }
const nut = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === t)!;
const bam = (el: HTMLElement) => act(async () => { el.click(); });
const o = (ten: string) => document.querySelector<HTMLInputElement>(`[name="${ten}"]`)!;
const go = (ten: string, v: string) => act(async () => { const el = o(ten); const P = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, "value")!.set!.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });

const hdns = (o: Partial<HangHdns> = {}): HangHdns => ({ key: "1", quoteId: 1, side: "sheet", rid: "a", daChot: true, projectCode: "GN26001", projectName: "Hội nghị", accountName: "Lan", company: "GN", sheetName: "", executionDate: null, name: "PG", detail: null, unit: null, ns: null, quantity: 1, unitPrice: 500, days: null, shifts: null, amount: 500, daDuyet: true, soHoSo: 0, conLai: 500, ...o });

describe("HĐNS chờ lập hồ sơ", () => {
  it("bấm Lập hồ sơ đưa đúng hàng; chưa chốt / thiếu mã thì khoá và nói lý do; không có quyền tạo thì không có nút", async () => {
    h.cho = { data: [hdns(), hdns({ key: "2", daChot: false, projectCode: "", name: "MC" }), hdns({ key: "3", rid: null, name: "Bốc xếp" })], truncated: false };
    const lap = vi.fn();
    await ve(<HdnsCho q="" onLap={lap} />);
    const n = [...khung.querySelectorAll<HTMLButtonElement>(".hdns-viec button")];
    expect(n.map((b) => b.disabled)).toEqual([false, true, true]);
    expect(khung.textContent).toContain("chưa chốt nên chưa có mã dự án");
    await bam(n[0]); expect(lap.mock.calls[0][0].key).toBe("1");
    await ve(<HdnsCho q="mc" />);
    expect(khung.querySelectorAll(".hdns-hang")).toHaveLength(1);
    expect(khung.querySelector(".hdns-viec")).toBeNull();
  });
  it("hàng có hồ sơ do người khác lập: không nêu số còn lại (suy ra lương của họ)", async () => {
    h.cho = { data: [hdns({ soHoSo: 1, amount: 9_000_000, conLai: 9_000_000, conLaiAn: true })], truncated: false };
    await ve(<HdnsCho q="" />);
    expect(khung.textContent).toContain("gồm hồ sơ do người khác lập");
    expect(khung.textContent).not.toContain("còn ");
  });
  it("danh sách bị cắt mà phần đọc được đã hết việc: vẫn báo, không im lặng biến mất", async () => {
    h.cho = { data: [], truncated: true };
    await ve(<HdnsCho q="" />);
    expect(khung.textContent).toContain("Danh sách quá dài");
  });
  it("hết hàng chờ thì cả khối biến mất", async () => { await ve(<HdnsCho q="" />); expect(khung.querySelector(".hdns-khoi")).toBeNull(); });
});

describe("Bảng nghiệm thu", () => {
  it("chọn Ca / Ngày, cộng tổng, báo lệch với Lương và lấy tổng làm Lương; chỉ xem thì khoá hết", async () => {
    const lay = vi.fn();
    const Thu = ({ khoa }: { khoa: boolean }) => { const [ds, setDs] = useState<HangNghiemThu[]>([{ name: "Trực", unit: "Ngày", quantity: 2, unitPrice: 300_000 }]); return <BangNghiemThu ds={ds} luong={500_000} readOnly={khoa} onDoi={setDs} onLayTong={lay} />; };
    await ve(<Thu khoa={false} />);
    expect(khung.textContent).toContain("600.000");
    await go("ntDvt-0", "Ca"); expect(khung.textContent).toContain("Số ca");
    await bam(nut("Lấy 600.000 làm Lương")); expect(lay).toHaveBeenCalledWith(600_000);
    await bam(nut("+ Thêm dòng")); expect(khung.querySelectorAll(".nt-hang")).toHaveLength(2);
    await go("ntSl-0", "0,"); await go("ntSl-0", "0,5");
    expect(o("ntSl-0").value).toBe("0,5"); expect(khung.querySelector(".nt-tong")!.textContent).toContain("150.000");
    await go("ntSl-0", "0,555"); expect(o("ntSl-0").value, "quá hai số lẻ thì không nhận").toBe("0,5");
    await go("ntSl-0", "0"); expect(khung.querySelector(".nt-tong")!.textContent).toContain("Tổng cộng");
    await ve(<Thu khoa />);
    expect([...khung.querySelectorAll<HTMLInputElement>("input,select")].every((x) => x.disabled)).toBe(true);
    expect(khung.querySelectorAll("button")).toHaveLength(0);
  });
});
