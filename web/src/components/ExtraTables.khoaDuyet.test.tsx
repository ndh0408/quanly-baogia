/** @vitest-environment jsdom */
// KHOÁ HÀNG CHI PHÍ HCM / PHÍ KH ĐÃ DUYỆT ở giao diện. Người không có quyền duyệt: mọi ô tắt, không nút xoá. Người CÓ quyền
// duyệt (chị Lan Anh 2026-12-30: "cái nào duyệt rồi thì chỉ có chị Hồng được sửa"): sửa thẳng được, trừ hàng đã chi; xoá thì
// phải bỏ tích Duyệt trước. NS ·
// Chứng từ · Lưu kho mở khi nơi gọi cho (`moCotNoiBo`). Máy chủ chặn thật (409 'hang-hcm-da-khoa' — tests/hcm-khoa-…).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("../lib/venueCatalog", async (goc) => ({ ...(await goc<typeof import("../lib/venueCatalog")>()), loadCatalog: () => Promise.resolve({ entries: [], venues: [] }) }));
const toastGoi: string[] = [];
vi.mock("../lib/ui", async (goc) => ({ ...(await goc<typeof import("../lib/ui")>()), toast: (m: string) => { toastGoi.push(m); }, confirmModal: async () => true }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ExtraTables, type ExtraTable } from "./ExtraTables";
import type { EditorTemplate } from "../lib/api";

const MAU: EditorTemplate[] = [{ id: 1, code: "gn", name: "GN", companyId: 1, layout: { hasDetail: false, reserveDetail: false, hasDays: false, numberSubsections: false } } as EditorTemplate];
const hang = (o: Record<string, unknown>) => ({ kind: "item", name: "x", unit: "bộ", quantity: 1, unitPrice: 1000, notes: "", ...o });

let thung: HTMLDivElement, goc: Root;
beforeEach(() => { toastGoi.length = 0; thung = document.createElement("div"); document.body.appendChild(thung); goc = createRoot(thung); });
afterEach(() => { act(() => goc.unmount()); thung.remove(); document.body.innerHTML = ""; });

const dong = (i: number) => thung.querySelector(`table.excel-table tr[data-row="${i}"]`) as HTMLTableRowElement;
function dung(moCotNoiBo: boolean, canApprove = false, daCo: Record<string, unknown> = {}) {
  const sheet = { id: 1, templateId: 1, extraTables: [{ category: "hcm", templateId: 1, name: "HCM", items: [
    hang({ name: "Đã duyệt", rid: "d", approved: true, approvedAt: "2026-10-01T00:00:00.000Z", ...daCo }),
    hang({ name: "Chưa duyệt", rid: "c", approved: false }),
  ] }] as unknown as ExtraTable[] };
  act(() => { goc.render(<ExtraTables sheet={sheet} templates={MAU} companyId={1} editable canApprove={canApprove} moCotNoiBo={moCotNoiBo} onMarkDirty={() => {}} />); });
  act(() => { (thung.querySelector(".khoi-sheet-nut") as HTMLButtonElement).click(); });
  return sheet;
}

describe("ExtraTables — hàng đã duyệt bị khoá", () => {
  it("người CÓ quyền duyệt: sửa thẳng ô hàng đã duyệt, hàng vẫn duyệt, không bị hoàn; không có nút xoá", () => {
    const sheet = dung(false, true);
    const o = dong(0).querySelector<HTMLInputElement>('input[name="unitPrice"]')!;
    expect(o.disabled).toBe(false);
    expect(dong(0).querySelector(".rm-row")).toBeNull();
    act(() => { o.focus(); o.value = "2500"; o.dispatchEvent(new Event("input", { bubbles: true })); o.blur(); });
    const items = sheet.extraTables[0].items as unknown as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ unitPrice: 2500, approved: true });
    // xoá lọt (cắt / Ctrl+-): chèn lại đúng BẢN VỪA SỬA
    items.splice(0, 1);
    act(() => { const t = thung.querySelector<HTMLInputElement>('input[name="tenSheet"]')!; t.value = "HCM"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(items[0]).toMatchObject({ rid: "d", unitPrice: 2500, approved: true });
    expect(toastGoi).toHaveLength(1);
  });

  it("người CÓ quyền duyệt nhưng hàng ĐÃ CHI → vẫn khoá", () => {
    dung(false, true, { paid: true });
    expect(dong(0).querySelector<HTMLInputElement>('input[name="unitPrice"]')!.disabled).toBe(true);
  });

  it("người KHÔNG có quyền duyệt: ô hàng đã duyệt tắt, không nút xoá, không bấm được ô Duyệt; hàng chưa duyệt sửa được", () => {
    dung(false);
    expect(dong(0).querySelector<HTMLInputElement>('input[name="unitPrice"]')!.disabled).toBe(true);
    expect(dong(0).querySelector<HTMLTextAreaElement>('textarea[name="name"]')!.disabled).toBe(true);
    expect(dong(0).querySelector<HTMLTextAreaElement>('textarea[name="ns"]')!.disabled).toBe(true);
    expect(dong(0).querySelector(".rm-row")).toBeNull();
    expect(dong(0).querySelector<HTMLInputElement>('input[name="approved"]')!.disabled).toBe(true);
    expect(dong(1).querySelector<HTMLInputElement>('input[name="unitPrice"]')!.disabled).toBe(false);
    expect(dong(1).querySelector(".rm-row")).not.toBeNull();
  });

  it("bỏ tích Duyệt → hàng mở lại ngay, kể cả nút xoá", () => {
    dung(false, true);
    act(() => { dong(0).querySelector<HTMLInputElement>('input[name="approved"]')!.click(); });
    expect(dong(0).querySelector<HTMLInputElement>('input[name="unitPrice"]')!.disabled).toBe(false);
    expect(dong(0).querySelector(".rm-row")).not.toBeNull();
  });

  it("moCotNoiBo: NS · Chứng từ · Lưu kho của hàng đã duyệt mở, tiền vẫn khoá", () => {
    dung(true);
    expect(dong(0).querySelector<HTMLTextAreaElement>('textarea[name="ns"]')!.disabled).toBe(false);
    expect(dong(0).querySelector<HTMLSelectElement>('select[name="chungTu"]')!.disabled).toBe(false);
    expect(dong(0).querySelector<HTMLInputElement>('input[name="luuKho"]')!.disabled).toBe(false);
    expect(dong(0).querySelector<HTMLInputElement>('input[name="unitPrice"]')!.disabled).toBe(true);
  });
});

// Đường sửa NHIỀU Ô (dán, kéo điền, cắt, Ctrl+Z) không đi qua ô đã tắt mà ghi thẳng vào model rồi báo đổi. Hàng đã duyệt
// phải được HOÀN LẠI ngay ở lần báo đổi đó (cùng cơ chế với bảng HN — lib/giuHangKhoa), kèm toast; bỏ duyệt rồi thì thôi.
describe("ExtraTables — sửa lọt vào hàng đã duyệt bị hoàn lại ngay", () => {
  const baoDoi = () => act(() => { dong(1).querySelector<HTMLInputElement>('input[name="luuKho"]')!.click(); });
  it("ghi đè giá + xoá hàng đã duyệt → hoàn lại (chèn lại đúng chỗ) + toast", () => {
    const sheet = dung(false);
    const items = sheet.extraTables[0].items as unknown as Record<string, unknown>[];
    items[0].unitPrice = 999_999;          // như dán / kéo điền đè lên
    baoDoi();
    expect(items[0].unitPrice).toBe(1000);
    expect(toastGoi.some((m) => /đã duyệt bị khoá/.test(m))).toBe(true);
    items.splice(0, 1);                    // như cắt / Ctrl+Z làm mất hàng
    // Báo đổi qua ô tên sheet (DOM của lưới còn chỉ số hàng cũ — bấm ô trong lưới lúc này là chạm hàng không còn).
    act(() => { const o = thung.querySelector<HTMLInputElement>('input[name="tenSheet"]')!; o.value = "HCM"; o.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(items[0]).toMatchObject({ rid: "d", name: "Đã duyệt", unitPrice: 1000, approved: true });
    expect(dong(0).querySelector<HTMLInputElement>('input[name="unitPrice"]')!.disabled, "lưới vẽ lại từ model đã hoàn").toBe(true);
  });
  it("người duyệt BỎ tích trước → sửa / xoá sau đó KHÔNG bị hoàn", () => {
    const sheet = dung(false, true);
    const items = sheet.extraTables[0].items as unknown as Record<string, unknown>[];
    act(() => { dong(0).querySelector<HTMLInputElement>('input[name="approved"]')!.click(); });
    items[0].unitPrice = 5000;
    baoDoi();
    expect(items[0].unitPrice).toBe(5000);
    expect(toastGoi.some((m) => /bị khoá/.test(m))).toBe(false);
  });
});

// THÊM HÀNG SAU KHI DUYỆT (chị Lan Anh 2026-12-30: "khi chị Hồng check vào duyệt rồi thì vẫn thêm hàng và nội dung được", để
// gom mọi chi phí của phim vào một sheet). Máy chủ vốn cho; vướng ở màn soạn: thanh "+ Thêm hàng" chung ở đáy trang trỏ báo
// giá chính cho tới khi bấm vào một ô của bảng — mà ô hàng đã duyệt thì TẮT, Chrome không bắn mousedown trên ô tắt.
describe("ExtraTables — bảng đã có hàng duyệt vẫn thêm hàng được", () => {
  let dangLam: { id: string; nhan: string };
  function dungCoDay(items: Record<string, unknown>[], them: Record<string, unknown>[] = [], moKhoi = true) {
    const dock = document.createElement("div"); document.body.appendChild(dock);
    const sheet = { id: 1, templateId: 1, extraTables: [{ category: "hcm", templateId: 1, name: "", items }, ...them] as unknown as ExtraTable[] };
    dangLam = { id: "chinh", nhan: "Báo giá chính" };
    const ve = () => goc.render(<ExtraTables sheet={sheet} templates={MAU} companyId={1} editable canApprove={false} onMarkDirty={() => {}}
      thanhChung={{ dock, dangLam: dangLam.id, datDangLam: (id, nhan) => { dangLam = { id, nhan }; ve(); } }} />);
    act(() => ve());
    if (moKhoi) moKhoiThu(0);
    return { dock, items: sheet.extraTables[0].items as unknown as Record<string, unknown>[] };
  }
  const moKhoiThu = (i: number) => act(() => { thung.querySelectorAll<HTMLButtonElement>(".khoi-sheet-nut")[i].click(); });
  const nutThemHang = (dock: HTMLElement) => [...dock.querySelectorAll<HTMLButtonElement>(".grid-add-bar button")].find((b) => b.textContent === "+ Thêm hàng");
  const go = (i: number, ten: string, v: string) => act(() => {
    const o = dong(i).querySelector<HTMLInputElement>(`input[name="${ten}"]`)!;
    o.focus(); o.value = v; o.dispatchEvent(new Event("input", { bubbles: true })); o.blur();
  });

  it("MỌI hàng đã duyệt: mở khối là thanh đáy trỏ vào bảng này, + Thêm hàng thêm đúng bảng, hàng đã duyệt y nguyên", () => {
    const { dock, items } = dungCoDay([hang({ name: "TICKET PASS", rid: "a", approved: true }), hang({ name: "Qpole", rid: "b", approved: true })]);
    const truoc = JSON.stringify(items.map(({ _k, ...x }) => x));
    expect(dangLam).toEqual({ id: "extra:hcm", nhan: "Chi Phí HCM · Bảng 1" });
    act(() => nutThemHang(dock)!.click());
    expect(items).toHaveLength(3);
    expect(JSON.stringify(items.slice(0, 2).map(({ _k, ...x }) => x))).toBe(truoc);
    expect(items[2].approved).toBeFalsy();
    expect(dong(2).querySelector<HTMLTextAreaElement>('textarea[name="name"]')!.disabled, "hàng mới phải gõ được").toBe(false);
    expect(toastGoi).toEqual([]);
  });

  it("đang ở báo giá chính, bấm vào ô của hàng ĐÃ DUYỆT (chỉ có pointerdown, không mousedown) → thanh quay lại bảng chi phí", () => {
    const { dock } = dungCoDay([hang({ name: "TICKET PASS", rid: "a", approved: true })]);
    dangLam = { id: "chinh", nhan: "Báo giá chính" };
    act(() => { dong(0).querySelector('input[name="unitPrice"]')!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(dangLam.id).toBe("extra:hcm");
    expect(nutThemHang(dock)).toBeTruthy();
  });

  it("sang tab của loại khác, rồi đóng khối → thanh luôn trỏ vào một lưới đang có trên màn", () => {
    const { dock } = dungCoDay([hang({ rid: "a" })], [{ category: "khach", templateId: 1, name: "Phí A", items: [hang({ rid: "k" })] }]);
    moKhoiThu(1);
    act(() => { thung.querySelectorAll<HTMLElement>(".sheet-tab")[1].click(); });
    expect(dangLam).toEqual({ id: "extra:khach", nhan: "Phí Khách Hàng · Phí A" });
    expect(nutThemHang(dock)).toBeTruthy();
    moKhoiThu(1);
    expect(dangLam.id).toBe("chinh");
  });

  it("xoá hàng phía trên → công thức của hàng đã duyệt dịch theo, không bị hoàn, không báo khoá", () => {
    const { items } = dungCoDay([hang({ name: "Nháp", rid: "x" }), hang({ name: "Gốc", rid: "g" }),
      hang({ name: "Đã duyệt", rid: "d", approved: true, unitPrice: 2000, formulas: { unitPrice: "=F2*2" } })]);
    act(() => { dong(0).querySelector<HTMLButtonElement>(".rm-row")!.click(); });
    expect(items.map((x) => x.name)).toEqual(["Gốc", "Đã duyệt"]);
    expect(items[1]).toMatchObject({ unitPrice: 2000, formulas: { unitPrice: "=F1*2" } });
    expect(toastGoi.filter((m) => /bị khoá/.test(m))).toEqual([]);
  });

  it("đổi giá hàng CHƯA duyệt mà hàng đã duyệt tham chiếu tới → số đã duyệt đứng yên, không báo khoá", () => {
    const { items } = dungCoDay([hang({ name: "Gốc", rid: "g" }), hang({ name: "Đã duyệt", rid: "d", approved: true, unitPrice: 2000, formulas: { unitPrice: "=F1*2" } }),
      hang({ name: "Chưa duyệt", rid: "c", unitPrice: 2000, formulas: { unitPrice: "=F1*2" } })]);
    go(0, "unitPrice", "5000");
    expect(items.map((x) => x.unitPrice)).toEqual([5000, 2000, 10000]);
    expect(toastGoi).toEqual([]);
  });
});
