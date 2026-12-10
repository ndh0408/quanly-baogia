/** @vitest-environment jsdom */
/**
 * Ô tích "Ẩn số tiền ở hàng nhóm" (sheet.hideGroupAmounts — kế toán đề nghị 2026-12-10).
 *
 * Ẩn = tô chữ TRÙNG MÀU NỀN, không xoá số: ô Đơn Giá / Thành Tiền của hàng nhóm + nhóm con vẫn mang đúng con số (tổng,
 * công thức trỏ vào ô nhóm không đổi), chỉ thêm lớp `an-so-nhom` cho CSS làm chữ trong suốt. Hàng mục thường KHÔNG ẩn.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GridTable } from "./GridTable";
import { nextK, type ItemK } from "../lib/gridShared";

vi.mock("../lib/venueCatalog", async (g) => ({ ...(await g<typeof import("../lib/venueCatalog")>()), loadCatalog: () => Promise.resolve({ entries: [], venues: [] }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mk = (o: Partial<ItemK>): ItemK => ({ _k: nextK(), kind: "item", name: "", unit: "bộ", quantity: 1, days: null, unitPrice: 0, notes: "", ...o }) as ItemK;

let roots: Root[] = [];
afterEach(() => { roots.forEach((r) => act(() => r.unmount())); roots = []; document.body.innerHTML = ""; });

function moLuoi(items: ItemK[], o: { an?: boolean; coOTich?: boolean; editable?: boolean; groupSubtotal?: boolean } = {}) {
  const goi: boolean[] = [];
  function Vo() {
    const [, b] = useState(0);
    const [an, datAn] = useState(!!o.an);
    return <GridTable items={items} usesDays={false} showDetail={false} addrDetail={false} numberSubs={false}
      editable={o.editable ?? true} internalNote={false} groupSubtotal={!!o.groupSubtotal} onGroupSubtotal={() => {}} fxBar
      hideGroupAmounts={an} onHideGroupAmounts={o.coOTich === false ? undefined : (v) => { goi.push(v); datAn(v); }}
      onChange={() => b((v) => v + 1)} />;
  }
  const hop = document.createElement("div"); document.body.appendChild(hop);
  const root = createRoot(hop); roots.push(root);
  act(() => root.render(<Vo />));
  return { hop, goi };
}
const hangNhom = (hop: HTMLElement) => [...hop.querySelectorAll<HTMLTableRowElement>("tbody tr.section-row")];
const oTich = (hop: HTMLElement) => hop.querySelector<HTMLInputElement>('input[name="hideGroupAmounts"]');

const MAU = () => [
  mk({ kind: "section", name: "Vận chuyển / AcencyFee" }),
  mk({ name: "AcencyFee 10%", quantity: 1, unitPrice: 26_591_250 }),
  mk({ name: "Phí vận chuyển", quantity: 1, unitPrice: 29_974_525 }),
  mk({ kind: "subsection", name: "Phụ" }),
  mk({ name: "Bộ đàm", quantity: 2, unitPrice: 100_000 }),
];

describe("Ẩn số tiền ở hàng nhóm — lưới web", () => {
  it("ô tích nằm dưới lưới; tích vào → báo lên trang soạn true, hàng nhóm + nhóm con mang lớp an-so-nhom", () => {
    const { hop, goi } = moLuoi(MAU());
    const ot = oTich(hop)!;
    expect(ot, "thiếu ô tích Ẩn số tiền ở hàng nhóm").toBeTruthy();
    expect(ot.closest("label")!.textContent).toMatch(/Ẩn số tiền ở hàng nhóm/);
    expect(hangNhom(hop).every((tr) => !tr.classList.contains("an-so-nhom"))).toBe(true);
    act(() => { ot.click(); });
    expect(goi).toEqual([true]);
    const nhom = hangNhom(hop);
    expect(nhom).toHaveLength(2);
    expect(nhom.every((tr) => tr.classList.contains("an-so-nhom"))).toBe(true);
    // Hàng mục thường không bị ẩn gì.
    expect(hop.querySelectorAll("tr.an-so-nhom:not(.section-row)")).toHaveLength(0);
  });

  it("ẩn KHÔNG xoá số: ô Đơn Giá nhóm vẫn mang đúng tổng (để công thức trỏ vào vẫn đúng); rê chuột đọc được số", () => {
    const { hop } = moLuoi(MAU(), { an: true });
    const [nhomA] = hangNhom(hop);
    const gia = nhomA.querySelector("td.col-price")!;
    expect(gia.textContent).toBe("56.565.775");
    expect(gia.getAttribute("title")).toMatch(/Đã ẩn.*56\.565\.775/);
  });

  it("bỏ tích → hiện lại", () => {
    const { hop, goi } = moLuoi(MAU(), { an: true });
    act(() => { oTich(hop)!.click(); });
    expect(goi).toEqual([false]);
    expect(hangNhom(hop).some((tr) => tr.classList.contains("an-so-nhom"))).toBe(false);
  });

  it("chế độ chỉ xem: không có ô tích, nhưng số vẫn ẩn như tệp gửi khách", () => {
    const { hop } = moLuoi(MAU(), { an: true, editable: false });
    expect(oTich(hop)).toBeNull();
    expect(hangNhom(hop).every((tr) => tr.classList.contains("an-so-nhom"))).toBe(true);
  });

  it("lưới không khai onHideGroupAmounts (bảng nội bộ / Hà Nội): không có ô tích", () => {
    const { hop } = moLuoi(MAU(), { coOTich: false });
    expect(oTich(hop)).toBeNull();
  });
});
