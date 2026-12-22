/** @vitest-environment jsdom */
//
// QUẢN LÝ DỰ ÁN + HÓA ĐƠN ĐẦU RA — các việc chị Lan Anh nhắn 2026-12-07:
//   · bấm dòng nào mở ĐÚNG sheet của dòng đó; · cột bên phải bốn cột khoá không mở báo giá (để copy số PO, số HĐ…);
//   · tiêu đề "Báo Giá (chưa VAT)"; · thẻ Tổng CP khách hàng; · lọc Mã KH bằng ô tích, chọn được nhiều.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ProjectQuote } from "../lib/api";

const sh = (id: number, codeNo: number, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, codeNo, name, subtotal: 1_000_000, khach: 0, invoiceNo: null, invoiceDate: null, paidAt: null, invoiceGroup: null, invoiceHold: null, signedAt: null, ...extra });
const DU_AN = [
  { id: 1, title: "Phim A", status: "converted", vatPercent: 8, projectCode: "FP_A", projectYear: 2026, customerCode: "GLX", customerName: "Khách A",
    sheets: [sh(11, 1, "Sân khấu", { khach: 200_000, poNumber: "PO-77" }), sh(12, 2, "Backdrop", { khach: 50_000 })] },
  { id: 2, title: "Phim B", status: "converted", vatPercent: 8, projectCode: "FP_B", projectYear: 2026, customerCode: "CGV", customerName: "Khách B", sheets: [sh(21, 1, "Standee", { khach: 1_000 })] },
  { id: 3, title: "Phim C", status: "converted", vatPercent: 8, projectCode: "FP_C", projectYear: 2026, customerCode: "BHD", customerName: "Khách C", sheets: [sh(31, 1, "Banner")] },
] as unknown as ProjectQuote[];

vi.mock("../lib/api", async (goc) => {
  const that = await goc<typeof import("../lib/api")>();
  return { ...that, api: { ...that.api, quoteProjects: vi.fn(async () => ({ data: DU_AN })) } };
});
vi.mock("../lib/ui", async (goc) => ({ ...(await goc<typeof import("../lib/ui")>()), toast: vi.fn() }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ProjectsPage } from "./Projects";
import { InvoicesPage } from "./Invoices";

const ME = { id: 1, username: "a", displayName: "A", role: "admin", permissions: ["user:manage"] };
let root: Root | null = null;
const cho = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
beforeEach(() => { localStorage.clear(); location.hash = "#/projects"; });
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; });
async function mo(el: React.ReactElement) {
  const hop = document.createElement("div"); document.body.appendChild(hop);
  root = createRoot(hop);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root!.render(<QueryClientProvider client={qc}>{el}</QueryClientProvider>); });
  await cho();
  return hop;
}
const bam = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await cho(); };
const dong = (hop: HTMLElement) => [...hop.querySelectorAll("table.proj-table tbody tr")] as HTMLTableRowElement[];
const the = (hop: HTMLElement, nhan: string) => [...hop.querySelectorAll(".stat-row > *")].find((e) => e.textContent?.includes(nhan))?.textContent ?? "";

describe("Quản lý dự án", () => {
  it("bấm một trong bốn cột đầu mở ĐÚNG sheet của dòng; các cột bên phải không đi đâu cả", async () => {
    const hop = await mo(<ProjectsPage me={ME} />);
    const tr = dong(hop).find((r) => r.textContent!.includes("Backdrop"))!;
    for (let c = 4; c < tr.cells.length; c++) {
      await bam(tr.cells[c]);
      expect(location.hash, `cột ${c + 1} vẫn mở báo giá`).toBe("#/projects");
    }
    for (let c = 0; c < 4; c++) {
      location.hash = "#/projects";
      await bam(tr.cells[c]);
      expect(location.hash, `cột ${c + 1}`).toBe("#/quotes/1?sheet=12");
    }
  });

  it("bàn phím: Enter trên dòng vẫn mở đúng sheet", async () => {
    const hop = await mo(<ProjectsPage me={ME} />);
    const tr = dong(hop).find((r) => r.textContent!.includes("Backdrop"))!;
    act(() => { tr.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(location.hash).toBe("#/quotes/1?sheet=12");
  });

  it("tiêu đề ghi rõ chưa VAT; thẻ Tổng CP khách hàng cộng đúng các dòng đang hiện", async () => {
    const hop = await mo(<ProjectsPage me={ME} />);
    expect([...hop.querySelectorAll("thead th")][3].textContent).toBe("Báo Giá (chưa VAT)");
    expect(the(hop, "Tổng CP khách hàng")).toContain("251.000");
  });

  it("lọc Mã KH bằng ô tích: chọn được nhiều khách cùng lúc, thẻ tiền theo bộ lọc, Xóa bộ lọc trả lại đủ", async () => {
    const hop = await mo(<ProjectsPage me={ME} />);
    expect(dong(hop)).toHaveLength(4);
    const nut = [...hop.querySelectorAll("button")].find((b) => b.textContent!.includes("Mã KH"))!;
    await bam(nut);
    const o = (ma: string) => [...document.querySelectorAll('input[type="checkbox"]')].find((i) => i.closest("label")?.textContent?.includes(ma))!;
    await bam(o("GLX"));
    expect(dong(hop)).toHaveLength(2);
    await bam(o("CGV"));
    expect(dong(hop)).toHaveLength(3);
    expect(the(hop, "Tổng CP khách hàng")).toContain("251.000");
    await bam(o("GLX"));
    expect(dong(hop).map((r) => r.textContent!.includes("Phim B"))).toEqual([true]);
    expect(the(hop, "Tổng CP khách hàng")).toContain("1.000");
    await bam([...hop.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Xóa bộ lọc"))!);
    expect(dong(hop)).toHaveLength(4);
  });
});

describe("Hóa đơn đầu ra", () => {
  it("bấm dòng nào mở đúng sheet của hóa đơn đó", async () => {
    const hop = await mo(<InvoicesPage me={{ ...ME, permissions: ["invoice:edit", "quote:read:all"] }} />);
    const tr = [...hop.querySelectorAll("table.inv-table tbody tr")].find((r) => r.textContent!.includes("Backdrop"))!;
    await bam(tr.querySelector("td:not(.cell-edit):not([data-edit])")!);
    expect(location.hash).toBe("#/quotes/1?sheet=12");
  });
});
