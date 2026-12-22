/** @vitest-environment jsdom */
// TRANG DUYỆT CHI: người duyệt thanh toán xem lệnh kế toán gửi (số này trên tổng, đã chi, còn lại) rồi duyệt / không duyệt.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InputInvoiceRow, LanChi } from "../lib/api";

const h = vi.hoisted(() => ({ rows: [] as unknown[], duyet: vi.fn(), toast: vi.fn(), lyDo: "Sai số tiền" as string | null, dongY: true, xemThu: false, hoi: vi.fn(), toi: { id: 99, role: "accountant" } }));
vi.mock("../lib/ui", async (goc) => ({ ...(await goc<typeof import("../lib/ui")>()), toast: (...a: unknown[]) => h.toast(...a), confirmModal: async (...a: unknown[]) => { h.hoi(...a); return h.dongY; }, promptModal: async () => h.lyDo }));
vi.mock("../lib/api", async (goc) => {
  const that = await goc<typeof import("../lib/api")>();
  return { ...that, isPreviewMode: () => h.xemThu, api: { ...that.api, inputInvoices: async () => ({ data: h.rows, meta: { quotes: 1, truncated: false } }), duyetChi: h.duyet } };
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { DuyetChiPage, chiaLuot, docLenh, vuotKhiDuyet } from "./DuyetChi";

const luc = (ngay: number) => `2026-12-${String(ngay).padStart(2, "0")}T03:00:00.000Z`;
const lan = (id: string, amount: number, o: Partial<LanChi> = {}): LanChi => ({
  id, date: null, amount, method: "chuyen-khoan", note: null, byId: 1, byName: "Kế toán A", at: luc(10), duyetLuc: null, duyetBoi: null,
  tuChoiLuc: null, tuChoiBoi: null, tuChoiLyDo: null, chiLuc: null, chiBoi: null, ...o,
});
const hang = (rid: string, paymentParts: LanChi[], o: Partial<InputInvoiceRow> = {}): InputInvoiceRow => ({
  key: `9:sheet:${rid}`, quoteId: 9, quoteCode: "GN26009", title: "Đại nhạc hội", status: "converted", vatPercent: 8, customerCode: null, customerName: "Sao Mai",
  companyName: "GN", createdByName: "Lan", sheetId: 1, sheetName: "Trang 1", sheetCode: "GN26009_01", side: "sheet", category: "hcm", tableName: null, rid,
  name: `Hạng mục ${rid}`, detail: null, unit: null, quantity: 1, unitPrice: 10_000_000, days: null, amount: 10_000_000, ns: null, chungTu: "TM", luuKho: false,
  approvedAt: luc(1), approvedByName: "Account B", trangThaiHang: "binh-thuong", coTheGhi: true, lyDoKhoa: null, version: 3, paid: false, paidAt: null, paidByName: null,
  hasPaidProof: false, proofs: [], paidAmount: null, tienDoi: false, invoiceDate: null, accountingNote: null, keToanCapNhatLuc: null, keToanCapNhatBoi: null, nguon: "bang",
  paymentParts, daChiLan: 0, ...o,
});

let khung: HTMLDivElement, root: Root | null = null;
beforeEach(() => { h.duyet.mockReset(); h.toast.mockReset(); h.hoi.mockReset(); h.toi = { id: 99, role: "accountant" }; h.lyDo = "Sai số tiền"; h.dongY = true; h.xemThu = false; });
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; });
async function mo(rows: InputInvoiceRow[]) {
  h.rows = rows; khung = document.createElement("div"); document.body.appendChild(khung); root = createRoot(khung);
  await act(async () => { root!.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DuyetChiPage me={h.toi} /></QueryClientProvider>); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const the = () => [...khung.querySelectorAll<HTMLElement>(".dc-the")];
const nut = (t: string, o: ParentNode = khung) => [...o.querySelectorAll("button")].find((b) => b.textContent === t);
const bam = (el: HTMLElement) => act(async () => { el.click(); });
const loc = (v: string) => act(() => { const s = khung.querySelector<HTMLSelectElement>('select[name="tinhTrangLenh"]')!; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(s, v); s.dispatchEvent(new Event("change", { bubbles: true })); });

describe("Trang Duyệt chi", () => {
  it("docLenh: chờ duyệt lâu nhất lên đầu, rồi các lệnh đã quyết mới trước; giữ đúng số thứ tự lần", () => {
    const ds = docLenh([hang("a", [lan("1", 1, { duyetLuc: luc(11), chiLuc: luc(12) }), lan("2", 2, { at: luc(14) })]), hang("b", [lan("3", 3, { at: luc(13) }), lan("4", 4, { tuChoiLuc: luc(15) })])]);
    expect(ds.map((l) => [l.d.id, l.lan, l.tt])).toEqual([["3", 1, "cho-duyet"], ["2", 2, "cho-duyet"], ["4", 2, "tu-choi"], ["1", 1, "da-chi"]]);
  });

  it("thẻ nêu số lần này TRÊN TỔNG, đã chi, còn lại, khách, account duyệt, ai gửi, ghi chú; chỉ hiện lệnh chờ duyệt", async () => {
    await mo([hang("a", [lan("1", 5_000_000, { duyetLuc: luc(11), chiLuc: luc(12) }), lan("2", 3_000_000, { note: "Đợt 2" })])]);
    expect(the()).toHaveLength(1);
    const chu = the()[0].textContent!;
    for (const x of ["Chi lần 2", "3.000.000", "trên tổng 10.000.000", "Đã chi 5.000.000", "còn lại sau lần này 2.000.000", "Khách: Sao Mai", "Account duyệt: Account B", "Kế toán A", "Đợt 2"]) expect(chu).toContain(x);
    loc("tat-ca");
    expect(the()).toHaveLength(2);
  });

  it("Duyệt chi gửi đúng lệnh + số tiền ĐANG XEM; kết quả vá vào danh sách", async () => {
    const r = hang("a", [lan("1", 5_000_000)]);
    await mo([r]);
    h.duyet.mockResolvedValue({ ok: [{ ...r, version: 4, paymentParts: [lan("1", 5_000_000, { duyetLuc: luc(20), duyetBoi: "Tôi" })] }], loi: [] });
    await bam(nut("Duyệt chi")!);
    expect(h.duyet).toHaveBeenCalledWith({ quyet: "duyet", khoan: [{ quoteId: 9, side: "sheet", rid: "a", baseVersion: 3, lanId: "1", amount: 5_000_000 }] });
    expect(khung.querySelector(".empty")!.textContent).toContain("Không có lệnh chi nào đang chờ duyệt");
    loc("da-duyet");
    expect(nut("Rút lại duyệt")).toBeDefined();
  });

  it("lệnh do CHÍNH MÌNH lập: không có nút Duyệt, không tích được; admin thì được", async () => {
    h.toi = { id: 1, role: "accountant" };
    await mo([hang("a", [lan("1", 5_000_000)])]);
    expect(nut("Duyệt chi")).toBeUndefined();
    expect(the()[0].textContent).toContain("cần người khác duyệt");
    expect(the()[0].querySelector("input[type=checkbox]")).toBeNull();
    act(() => root?.unmount()); h.toi = { id: 1, role: "admin" };
    await mo([hang("a", [lan("1", 5_000_000)])]);
    expect(nut("Duyệt chi")).toBeDefined();
  });

  it("hai lệnh cộng lại VƯỢT số phải trả: hỏi riêng, nêu số vượt; đồng ý mới gửi kèm choVuot, từ chối thì không gửi", async () => {
    const r = hang("a", [lan("1", 7_000_000), lan("2", 7_000_000)]);
    expect(vuotKhiDuyet(docLenh([r])).map((x) => x.vuot)).toEqual([4_000_000]);
    expect(vuotKhiDuyet(docLenh([r]).slice(0, 1))).toEqual([]);
    expect(vuotKhiDuyet(docLenh([hang("b", [lan("1", 7_000_000, { duyetLuc: luc(11) }), lan("2", 7_000_000)])]).filter((l) => l.tt === "cho-duyet")).map((x) => x.vuot), "lần đã duyệt trước cũng tính").toEqual([4_000_000]);
    await mo([r]);
    await bam(khung.querySelector<HTMLInputElement>('input[name="chonTatCa"]')!);
    h.dongY = false;
    await bam(nut("Duyệt chi 2 lệnh")!);
    expect(h.hoi.mock.calls[0][0]).toBe("Chi vượt số phải trả");
    expect(h.hoi.mock.calls[0][1]).toContain("vượt 4.000.000");
    expect(h.duyet).not.toHaveBeenCalled();
    h.dongY = true; h.duyet.mockResolvedValue({ ok: [], loi: [] });
    await bam(nut("Duyệt chi 2 lệnh")!);
    expect(h.duyet.mock.calls[0][0]).toMatchObject({ quyet: "duyet", choVuot: true });
  });

  it("chiaLuot: quá 200 lệnh thì chia lượt, không xé lệnh của một khoản", () => {
    const ds = docLenh(Array.from({ length: 101 }, (_, i) => hang(`k${i}`, [lan(`${i}a`, 1), lan(`${i}b`, 1), lan(`${i}c`, 1)])));
    const luot = chiaLuot(ds);
    expect(luot.flat()).toHaveLength(303);
    expect(luot.every((l) => l.length <= 200)).toBe(true);
    for (const l of luot) for (const x of l) expect(l.filter((y) => y.r.key === x.r.key)).toHaveLength(3);
  });

  it("Không duyệt hỏi lý do rồi gửi kèm; bấm Huỷ ở ô lý do thì không gửi", async () => {
    await mo([hang("a", [lan("1", 5_000_000)])]);
    h.lyDo = null;
    await bam(nut("Không duyệt")!);
    expect(h.duyet).not.toHaveBeenCalled();
    h.lyDo = "Thiếu hoá đơn"; h.duyet.mockResolvedValue({ ok: [], loi: [] });
    await bam(nut("Không duyệt")!);
    expect(h.duyet.mock.calls[0][0]).toMatchObject({ quyet: "tu-choi", lyDo: "Thiếu hoá đơn" });
  });

  it("chọn nhiều → thanh tổng tiền, duyệt một lượt; lệnh hỏng (kế toán vừa đổi số) báo riêng", async () => {
    await mo([hang("a", [lan("1", 5_000_000)]), hang("b", [lan("2", 2_000_000)])]);
    await bam(khung.querySelector<HTMLInputElement>('input[name="chonTatCa"]')!);
    expect(khung.querySelector(".dc-thanh")!.textContent).toContain("7.000.000");
    h.duyet.mockResolvedValue({ ok: [], loi: [{ key: "9:sheet:b", lanId: "2", message: "Số tiền vừa đổi" }] });
    await bam(nut("Duyệt chi 2 lệnh")!);
    expect(h.duyet.mock.calls[0][0].khoan).toHaveLength(2);
    expect(h.toast.mock.calls.map((c) => c[0])).toEqual(["Đã duyệt chi 1 lệnh — kế toán thanh toán được rồi", "1 lệnh chưa ghi được: Số tiền vừa đổi"]);
  });

  it("hàng bị account bỏ duyệt: không có nút Duyệt chi, không chọn được; lệnh đã thanh toán thì khoá quyết định", async () => {
    await mo([hang("a", [lan("1", 5_000_000)], { trangThaiHang: "chua-duyet" }), hang("b", [lan("2", 1, { duyetLuc: luc(11), chiLuc: luc(12) })])]);
    expect(nut("Duyệt chi")).toBeUndefined();
    expect(khung.querySelector('.dc-the input[type="checkbox"]')).toBeNull();
    loc("da-chi");
    expect(the()[0].querySelectorAll("button")).toHaveLength(0);
  });

  it("xem thử quyền: không vá danh sách, nói rõ là chưa ghi", async () => {
    h.xemThu = true; h.duyet.mockResolvedValue({ ok: true, _preview: true });
    await mo([hang("a", [lan("1", 5_000_000)])]);
    await bam(nut("Duyệt chi")!);
    expect(String(h.toast.mock.calls[0][0])).toMatch(/xem thử/i);
    expect(the()).toHaveLength(1);
  });
});
