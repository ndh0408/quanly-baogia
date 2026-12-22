/** @vitest-environment jsdom */
//
// CHI PHÍ HCM / PHÍ KHÁCH HÀNG — chị Lan Anh 2026-12-07: "hiện dòng tổng tiền bên dưới", "CP đã duyệt hiện kế bên note bảng",
// "thêm 1 cột cp đã duyệt", "1 sheet hiện giờ ko thể hiện lên tổng cp", "thêm cột thành tiền có VAT".
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ExtraTables, tongMoiHang, extraTableSum, type ExtraTable } from "./ExtraTables";
import { nextK } from "../lib/gridShared";
import type { EditorTemplate } from "../lib/api";

vi.mock("../lib/venueCatalog", async (goc) => ({ ...(await goc<typeof import("../lib/venueCatalog")>()), loadCatalog: () => Promise.resolve({ entries: [], venues: [] }) }));
vi.mock("../lib/ui", async (goc) => ({ ...(await goc<typeof import("../lib/ui")>()), toast: () => {}, confirmModal: async () => true }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MAU = [{ id: 1, name: "Mẫu", companyId: 1, usesDays: true }] as unknown as EditorTemplate[];
const hang = (o: Record<string, unknown>) => ({ _k: nextK(), kind: "item", name: "Hàng", quantity: 1, days: null, unitPrice: 0, ...o });
const bangHcm = (ten: string) => ({ category: "hcm", templateId: 1, name: ten, items: [
  { _k: nextK(), kind: "section", name: "NHÓM", quantity: 1, unitPrice: 0 },
  hang({ quantity: 2, unitPrice: 500_000, chungTu: "VAT", approved: true }),
  hang({ unitPrice: 900_000, chungTu: "HDNS" }),
  hang({ unitPrice: 300_000 }),
] }) as unknown as ExtraTable;

let thung: HTMLDivElement, goc: Root;
beforeEach(() => { thung = document.createElement("div"); document.body.appendChild(thung); goc = createRoot(thung); });
afterEach(() => { act(() => goc.unmount()); thung.remove(); });
const dung = (tables: ExtraTable[], vatPercent?: number) => {
  act(() => { goc.render(<ExtraTables sheet={{ id: 1, templateId: 1, extraTables: tables }} templates={MAU} companyId={1} editable canApprove onMarkDirty={() => {}} vatPercent={vatPercent} />); });
};
const nutKhoi = () => thung.querySelectorAll(".khoi-sheet-nut")[0] as HTMLButtonElement;
const chu = (e: Element | null | undefined) => (e?.textContent || "").replace(/\s+/g, " ").trim();

describe("tổng tiền bảng nội bộ", () => {
  it("tongMoiHang cộng mọi hàng (kể cả chưa duyệt), bỏ hàng nhóm; có thuế theo chứng từ, chưa chọn thì cộng thành tiền", () => {
    const t = bangHcm("A");
    expect(tongMoiHang(t, true, false, 8)).toEqual({ tong: 2_200_000, coThue: 1_080_000 + 1_000_000 + 300_000 });
    expect(extraTableSum(t, true, false), "số đổ sang Quản lý dự án vẫn chỉ là hàng ĐÃ DUYỆT").toBe(1_000_000);
  });

  it("dòng TỔNG TIỀN dưới bảng: tổng mọi hàng + tổng có thuế, không lệch cột so với tiêu đề", () => {
    dung([bangHcm("A")], 8);
    act(() => nutKhoi().click());
    const tr = thung.querySelector("table.excel-table tfoot tr.dong-tong")!;
    expect(chu(tr.querySelector(".col-amount"))).toContain("2.200.000");
    expect(chu(tr.querySelector(".col-co-thue"))).toContain("2.380.000");
    const soCot = thung.querySelectorAll("table.excel-table thead tr:last-child th").length;
    const phu = [...tr.children].reduce((n, td) => n + (td as HTMLTableCellElement).colSpan, 0);
    expect(phu).toBe(soCot);
    const viTri = [...thung.querySelectorAll("table.excel-table thead tr:last-child th")].findIndex((th) => chu(th).startsWith("TT CÓ THUẾ"));
    let cot = 0; for (const td of tr.children) { if (td.classList.contains("col-co-thue")) break; cot += (td as HTMLTableCellElement).colSpan; }
    expect(cot, "ô tổng có thuế nằm đúng dưới cột của nó").toBe(viTri);
  });

  it("cột TT CÓ THUẾ từng hàng theo VAT của báo giá; hàng chưa chọn chứng từ là —", () => {
    dung([bangHcm("A")], 10);
    act(() => nutKhoi().click());
    const o = [...thung.querySelectorAll("table.excel-table tbody td.col-co-thue")].map(chu);
    expect(o).toEqual(["", "1.100.000", "1.000.000", "—"]);
  });

  it("tiêu đề khối luôn ghi CP đã duyệt — cả lúc đóng lẫn lúc mở", () => {
    dung([bangHcm("A")]);
    expect(chu(nutKhoi())).toMatch(/CP đã duyệt: 1\.000\.000/);
    act(() => nutKhoi().click());
    expect(chu(nutKhoi())).toMatch(/CP đã duyệt: 1\.000\.000/);
  });

  it("bảng Tổng Chi phí HCM hiện từ MỘT sheet, có cột CP đã duyệt; nhiều sheet thì cộng cả hai cột", () => {
    dung([bangHcm("A")]);
    act(() => nutKhoi().click());
    const bangTong = () => [...thung.querySelectorAll("table")].find((t) => !t.classList.contains("excel-table") && chu(t).includes("CP đã duyệt"))!;
    expect(bangTong(), "1 sheet chưa hiện bảng tổng").toBeTruthy();
    expect(chu([...bangTong().rows].at(-1))).toMatch(/2\.200\.000.*1\.000\.000/);
    dung([bangHcm("A"), bangHcm("B")]);
    expect(chu([...bangTong().rows].at(-1))).toMatch(/4\.400\.000.*2\.000\.000/);
  });
});
