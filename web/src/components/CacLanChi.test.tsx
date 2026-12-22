/** @vitest-environment jsdom */
// CHI NHIỀU LẦN trong hộp Khoản chi (chủ repo 2026-12-22): "10tr chi lần 1 5tr thì lần sau nhấn vào có thêm ô để nhập thêm xong
// qua trang kia đợi lệnh duyệt… về trang người nhập số tiền thanh toán mới bấm thanh toán cho cái đó — lúc đó mới là trả tiền thật".
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const h = vi.hoisted(() => ({ ghi: vi.fn(), toast: vi.fn(), hoi: vi.fn(), dongY: true }));
vi.mock("../lib/ui", async (goc) => ({ ...(await goc<typeof import("../lib/ui")>()), toast: (...a: unknown[]) => h.toast(...a), confirmModal: async (...a: unknown[]) => { h.hoi(...a); return h.dongY; } }));
vi.mock("../lib/api", async (goc) => {
  const that = await goc<typeof import("../lib/api")>();
  return { ...that, isPreviewMode: () => false, api: { ...that.api, ghiKhoanChi: h.ghi } };
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { HopKhoanChi } from "./HopKhoanChi";
import type { InputInvoiceRow, LanChi } from "../lib/api";

const LUC = "2026-12-20T03:00:00.000Z";
const lan = (o: Partial<LanChi> = {}): LanChi => ({
  id: "a", date: null, amount: 5_000_000, method: "chuyen-khoan", note: null, byId: 1, byName: "KT", at: LUC, duyetLuc: null, duyetBoi: null,
  tuChoiLuc: null, tuChoiBoi: null, tuChoiLyDo: null, chiLuc: null, chiBoi: null, ...o,
});
const hang = (o: Partial<InputInvoiceRow> = {}): InputInvoiceRow => ({
  key: "9:sheet:r1", quoteId: 9, quoteCode: "GN26009", title: "Đại nhạc hội", status: "converted", vatPercent: 8,
  customerCode: null, customerName: "Khách", companyName: "GN", createdByName: null, sheetId: 1, sheetName: "Trang 1", sheetCode: "GN26009",
  side: "sheet", category: "hcm", tableName: null, rid: "r1", name: "Sân khấu", detail: null, unit: null, quantity: 1, unitPrice: 10_000_000, days: null,
  amount: 10_000_000, ns: null, chungTu: "TM", luuKho: false, approvedAt: LUC, approvedByName: "Account", trangThaiHang: "binh-thuong", coTheGhi: true, lyDoKhoa: null,
  version: 2, paid: false, paidAt: null, paidByName: null, hasPaidProof: false, proofs: [], paidAmount: null, tienDoi: false, invoiceDate: null,
  accountingNote: null, keToanCapNhatLuc: null, keToanCapNhatBoi: null, nguon: "bang", paymentParts: [], daChiLan: 0, ...o,
});

let thung: HTMLDivElement, goc: Root;
beforeEach(() => { thung = document.createElement("div"); document.body.appendChild(thung); goc = createRoot(thung); h.ghi.mockReset(); h.toast.mockReset(); h.hoi.mockReset(); h.dongY = true; });
afterEach(() => { act(() => goc.unmount()); document.body.innerHTML = ""; });
const mo = (r: InputInvoiceRow) => act(() => { goc.render(<HopKhoanChi row={r} canPay canEdit onDong={() => {}} onDaLuu={() => {}} onNapLai={() => {}} />); });
const $ = <T extends Element>(s: string) => document.querySelector<T>(s);
const chu = () => document.querySelector(".inv-in-hop")!.textContent!;
const nut = (t: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>(".inv-in-hop button")].find((b) => (typeof t === "string" ? b.textContent === t : t.test(b.textContent ?? "")));
const bam = (b: HTMLElement) => act(async () => { b.click(); });
const oTienMoi = () => $<HTMLInputElement>('input[name^="lanTien-moi-"]')!;
function go(el: HTMLInputElement | HTMLSelectElement, v: string) {
  act(() => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, v); el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
}

describe("nhập lệnh chi", () => {
  it("mở hộp có SẴN ô trống cho lần 1; ô trống không tính là thay đổi; gõ số → chấm hàng nghìn, nút thành 'Lưu & gửi duyệt'", async () => {
    mo(hang());
    expect($("[data-lan='1']")!.textContent).toContain("Chi lần 1");
    expect(nut("Lưu")!.disabled).toBe(true);
    go(oTienMoi(), "5000000");
    expect(oTienMoi().value).toBe("5.000.000");
    expect(chu()).toContain("còn lại 5.000.000");
    h.ghi.mockResolvedValue({ row: hang() });
    await bam(nut("Lưu & gửi duyệt")!);
    expect(h.ghi).toHaveBeenCalledWith(9, "sheet", "r1", { baseVersion: 2, paymentParts: [{ date: null, amount: 5_000_000, method: "tien-mat", note: null }] });
  });

  it("đã chi lần 1 5tr / 10tr → mở lại có sẵn ô LẦN 2; 'Điền số còn lại' điền 5tr; gửi kèm lần 1 nguyên vẹn", async () => {
    mo(hang({ paymentParts: [lan({ duyetLuc: LUC, chiLuc: LUC, date: "2026-12-20" })], daChiLan: 5_000_000 }));
    expect($("[data-lan='2']")).not.toBeNull();
    expect($<HTMLInputElement>('input[name="lanTien-a"]')!.disabled, "tiền đã ra thì không sửa số").toBe(true);
    await bam(nut(/^Điền số còn lại/)!);
    expect(oTienMoi().value).toBe("5.000.000");
    h.ghi.mockResolvedValue({ row: hang() });
    await bam(nut("Lưu & gửi duyệt")!);
    expect((h.ghi.mock.calls[0][3] as { paymentParts: unknown[] }).paymentParts).toEqual([
      { id: "a", date: "2026-12-20", amount: 5_000_000, method: "chuyen-khoan", note: null, chi: true },
      { date: null, amount: 5_000_000, method: "tien-mat", note: null },
    ]);
  });

  it("thêm được nhiều lần tuỳ ý; các lệnh đã đủ tổng thì không còn ô trống sẵn; vượt tổng thì cảnh báo", async () => {
    mo(hang());
    await bam(nut("+ Thêm lần chi")!); await bam(nut("+ Thêm lần chi")!);
    expect(document.querySelectorAll(".lan-chi-moi")).toHaveLength(3);
    mo(hang({ key: "x", paymentParts: [lan({ amount: 11_000_000 })] }));
    expect(chu()).toContain("vượt số phải trả 1.000.000");
  });

  it("hàng chứng từ VAT: tổng phải trả gồm VAT của báo giá", () => {
    mo(hang({ chungTu: "VAT" }));
    expect(chu()).toContain("/ 10.800.000");
  });

  it("gõ ngày mà chưa có số tiền → chặn Lưu, nói rõ", () => {
    mo(hang());
    go($<HTMLInputElement>('input[name^="lanNgay-"]')!, "2026-12-24");
    expect(chu()).toContain("Có lần chi chưa nhập số tiền");
    expect(nut("Lưu")!.disabled).toBe(true);
  });
});

describe("duyệt xong mới trả tiền", () => {
  it("lệnh CHỜ DUYỆT không có nút Thanh toán; bị từ chối thì hiện lý do", () => {
    mo(hang({ paymentParts: [lan(), lan({ id: "b", tuChoiLuc: LUC, tuChoiBoi: "Người duyệt", tuChoiLyDo: "Thiếu hoá đơn" })] }));
    expect(nut(/^Thanh toán/)).toBeUndefined();
    expect(chu()).toContain("Lý do không duyệt: Thiếu hoá đơn");
  });

  it("lệnh ĐÃ DUYỆT → bấm Thanh toán, xác nhận → ghi chi:true cho ĐÚNG lần đó; Huỷ thì không ghi gì", async () => {
    mo(hang({ paymentParts: [lan({ duyetLuc: LUC, duyetBoi: "Người duyệt" }), lan({ id: "b", amount: 1_000_000 })] }));
    h.dongY = false;
    await bam(nut("Thanh toán 5.000.000")!);
    expect(h.ghi).not.toHaveBeenCalled();
    h.dongY = true; h.ghi.mockResolvedValue({ row: hang() });
    await bam(nut("Thanh toán 5.000.000")!);
    expect(String(h.hoi.mock.calls[1][1])).toContain("5.000.000 đ");
    expect((h.ghi.mock.calls[0][3] as { paymentParts: { id: string; chi: boolean }[] }).paymentParts.map((d) => [d.id, d.chi])).toEqual([["a", true], ["b", false]]);
    expect($(".inv-in-hop"), "hộp ở lại để đính ảnh ủy nhiệm chi").not.toBeNull();
  });

  it("đổi số tiền của lệnh đã duyệt → mất nút Thanh toán, báo phải duyệt lại", () => {
    mo(hang({ paymentParts: [lan({ duyetLuc: LUC })] }));
    go($<HTMLInputElement>('input[name="lanTien-a"]')!, "6000000");
    expect(nut(/^Thanh toán/)).toBeUndefined();
    expect(chu()).toContain("Đổi số tiền thì phải duyệt lại");
  });

  it("hàng bị account bỏ duyệt → không thêm lệnh, không Thanh toán (máy chủ 409)", () => {
    mo(hang({ trangThaiHang: "chua-duyet", paymentParts: [lan({ duyetLuc: LUC })] }));
    expect(nut(/^Thanh toán/)).toBeUndefined();
    expect(nut("+ Thêm lần chi")).toBeUndefined();
  });
});
