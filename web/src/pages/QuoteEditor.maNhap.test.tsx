/** @vitest-environment jsdom */
//
// Màn soạn × mã dự án cấp lúc KHÁCH CHỐT (chủ repo 2026-11-25: "tạo mới chưa duyệt thì không có mã nào, duyệt khách chốt
// thì mới tạo mã dự án"). Báo giá chưa chốt có projectCode = null → tiêu đề "Báo giá NHÁP <số BG>" kèm dòng nhắc mã cấp
// khi chốt; không "null", không lùi im về số BG như thể đó là mã dự án. Đã chốt → mã dự án như cũ, không dòng nhắc.
// Cùng khuôn giàn dựng với QuoteEditor.phienBan.test.tsx.
// ĐỎ trên 7a6ce18: tiêu đề "Báo giá GN26011" (lùi về số BG), không có chữ NHÁP.
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const MAU = [{ id: 1, code: "gn", name: "GN", companyId: 7, layout: { hasDays: false } }];
const CTY = [{ id: 7, name: "Gia Nguyễn" }];
const h = vi.hoisted(() => ({ over: {} as Record<string, unknown> }));
const baoGia = () => ({
  id: 11, quoteNumber: "GN26011", projectCode: null, projectVersion: 1, title: "Sự kiện", status: "draft", companyId: 7, createdById: 1,
  toCompany: "Khách cũ", vatPercent: 0, discount: 0, showTotals: true, quoteDate: "2026-09-20",
  updatedAt: "2026-09-20T00:00:00.000Z", hnTables: [], members: [],
  sheets: [{ id: 101, templateId: 1, name: "Trang 1", groupSubtotal: false, items: [{ kind: "item", name: "Backdrop", unit: "cái", quantity: 1, unitPrice: 1000 }], extraTables: [] }],
  ...h.over,
});

vi.mock("../lib/api", async (goc) => {
  const that = await goc<typeof import("../lib/api")>();
  const fns: Record<string, ReturnType<typeof vi.fn>> = {
    metaCompanies: vi.fn(async () => CTY),
    metaTemplates: vi.fn(async () => MAU),
    getQuote: vi.fn(async () => baoGia()),
    presence: vi.fn(async () => ({ editing: [] })),
    hnAccounts: vi.fn(async () => ({ data: [] })),
  };
  const api = new Proxy(fns, { get: (t, k: string) => t[k] ?? (t[k] = vi.fn(async () => ({}))) });
  return { ...that, api };
});
vi.mock("../lib/ui", async (goc) => ({ ...(await goc<typeof import("../lib/ui")>()), toast: vi.fn(), confirmModal: vi.fn(async () => true) }));
vi.mock("../lib/venueCatalog", async (goc) => ({ ...(await goc<typeof import("../lib/venueCatalog")>()), loadCatalog: () => Promise.resolve({ entries: [], venues: [] }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QuoteEditorPage } from "./QuoteEditor";

const ME = { id: 1, username: "a", displayName: "A", role: "admin", permissions: ["quote:send", "quote:update:all", "quote:read:all", "quote:create"] };

let root: Root | null = null;
let hop: HTMLDivElement | null = null;
const cho = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function mo() {
  hop = document.createElement("div");
  document.body.appendChild(hop);
  root = createRoot(hop);
  await act(async () => { root!.render(<QuoteEditorPage me={ME} quoteId={11} isNew={false} />); });
  await cho(20);
  return hop.querySelector("h1")!.textContent || "";
}
afterEach(() => { if (root) act(() => root!.unmount()); root = null; hop?.remove(); hop = null; h.over = {}; localStorage.clear(); });

describe("màn soạn — mã dự án / NHÁP", () => {
  it("chưa chốt, chưa có mã → 'Báo giá NHÁP GN26011' + nhắc mã cấp khi khách chốt", async () => {
    const t = await mo();
    expect(t).toContain("Báo giá NHÁP GN26011");
    expect(t).toContain("mã dự án cấp khi khách chốt");
    expect(t).not.toContain("null");
  });
  it("đã chốt → mã dự án như cũ, không nhắc", async () => {
    h.over = { status: "converted", projectCode: "FP_A26_003", projectVersion: 2 };
    const t = await mo();
    expect(t).toContain("Báo giá FP_A26_003_v2");
    expect(t).not.toContain("NHÁP");
    expect(t).not.toContain("cấp khi khách chốt");
  });
});

// Chủ repo 2026-12-23: thành viên phụ trách được giao quyền chốt thì chốt được để ra mã dự án (mã theo người tạo).
describe("quyền chốt của thành viên", () => {
  const CHAU = { id: 14, username: "c", displayName: "Châu", role: "manager", permissions: ["quote:send", "quote:update:own", "quote:read:own"] };
  const voi = (scopes: string[]) => { h.over = { members: [{ id: 14, displayName: "Châu", role: "manager", scopes }] }; };
  const nut = (chu: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(chu));
  const moVoi = async (me: unknown) => {
    hop = document.createElement("div"); document.body.appendChild(hop); root = createRoot(hop);
    await act(async () => { root!.render(<QuoteEditorPage me={me as never} quoteId={11} isNew={false} />); });
    await cho(20);
  };

  it("thành viên chỉ có vùng sửa → không thấy nút chốt; được tick 'chot' → thấy nút chốt, vẫn không thấy nút không chốt", async () => {
    voi(["main", "hcm", "hanoi", "khach"]); await moVoi(CHAU);
    expect([nut("Khách chốt cả báo giá"), nut("Khách không chốt")]).toEqual([undefined, undefined]);
    act(() => root!.unmount()); hop!.remove();
    voi(["main", "chot"]); await moVoi(CHAU);
    expect(nut("Khách chốt cả báo giá")).toBeTruthy();
    expect(nut("Khách không chốt")).toBeUndefined();
  });

  it("hộp Thành viên phụ trách: người đang phụ trách tách khỏi ô thêm người; tìm không dấu; bật / tắt quyền rồi Lưu", async () => {
    const { api } = await import("../lib/api") as unknown as { api: Record<string, ReturnType<typeof vi.fn>> };
    const dong = Array.from({ length: 60 }, (_, i) => ({ id: 100 + i, displayName: `Người ${i}`, role: "manager", coTheLamPhu: true, coTheChot: true }));
    api.assignableUsers.mockImplementation(async () => ({ data: [{ id: 1, displayName: "A", role: "admin" }, { id: 14, displayName: "Minh Châu", role: "manager", coTheLamPhu: true, coTheChot: true }, { id: 15, displayName: "Vân", role: "manager", coTheLamPhu: true, coTheChot: false }, { id: 16, displayName: "Kế toán Hồng", role: "accountant", coTheLamPhu: false, coTheChot: false }, ...dong] }));
    api.setMembers.mockImplementation(async () => ({ members: [] }));
    h.over = { members: [{ id: 15, displayName: "Vân", role: "manager", scopes: ["hanoi"] }, { id: 77, displayName: "Đã nghỉ", role: "manager", scopes: [] }] };
    await moVoi(ME);
    await act(async () => { document.querySelector<HTMLButtonElement>(".kebab-btn")!.click(); });
    await act(async () => { nut("Thành viên phụ trách")!.click(); }); await cho(20);
    const the = (ten: string) => [...document.querySelectorAll<HTMLElement>(".tv-the")].find((x) => x.textContent!.includes(ten))!;
    const q = (ten: string, chu: string) => [...the(ten).querySelectorAll<HTMLButtonElement>(".tv-q")].find((x) => x.textContent!.includes(chu))!;
    const bat = (ten: string) => [...the(ten).querySelectorAll('.tv-q[aria-pressed="true"]')].map((x) => x.textContent!.trim());
    const bam = async (x: HTMLElement) => { await act(async () => { x.click(); }); };
    expect([...document.querySelectorAll(".tv-the strong")].map((x) => x.textContent), "chỉ người đang phụ trách, không phải cả công ty").toEqual(["Vân", "Đã nghỉ", "A"]);
    expect(the("Đã nghỉ").textContent, "tài khoản khoá vẫn hiện để gỡ được").toContain("đã khoá");
    expect(the("Đã nghỉ").textContent).toContain("Chỉ xem");
    expect(q("Vân", "Được chốt").disabled, "không có quyền gửi báo giá thì không giao chốt được").toBe(true);
    const tim = async (v: string) => { const o = document.querySelector<HTMLInputElement>('input[name="timThanhVien"]')!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(o, v); o.dispatchEvent(new Event("input", { bubbles: true })); }); };
    await tim("ke toan"); expect(document.querySelector(".tv-chon")!.textContent).toContain("Chưa có quyền xem báo giá");
    expect(document.querySelectorAll(".tv-chon button").length).toBe(0);
    await tim("da nghi"); expect(document.querySelector(".tv-chon")!.textContent, "đã có bên kia thì nói vậy, không báo không tìm thấy").toContain("Đã nghỉ đang phụ trách rồi");
    await tim("chau"); expect([...document.querySelectorAll(".tv-chon strong")].map((x) => x.textContent)).toEqual(["Minh Châu"]);
    await bam(document.querySelector<HTMLButtonElement>(".tv-chon button")!);
    expect(bat("Minh Châu"), "người mới: đủ 4 phần sửa, CHƯA có quyền chốt").toEqual(["Báo giá chính", "Chi phí HCM", "Giá Hà Nội", "Phí khách hàng"]);
    await bam(q("Minh Châu", "Báo giá chính")); await bam(q("Minh Châu", "Phí khách")); await bam(q("Minh Châu", "Được chốt"));
    expect(bat("Minh Châu"), "bật chốt kéo theo Báo giá chính").toEqual(["Báo giá chính", "Chi phí HCM", "Giá Hà Nội", "Được chốt báo giá để ra mã"]);
    await bam(q("Minh Châu", "Báo giá chính")); expect(bat("Minh Châu"), "tắt Báo giá chính thì mất quyền chốt").toEqual(["Chi phí HCM", "Giá Hà Nội"]);
    await bam(q("Minh Châu", "Được chốt"));
    await bam(the("Đã nghỉ").querySelector<HTMLButtonElement>(".tv-go")!);
    await bam([...document.querySelectorAll<HTMLButtonElement>(".tv-hop .modal-foot button")].find((b) => b.textContent === "Lưu")!);
    expect(api.setMembers).toHaveBeenCalledWith(11, [{ userId: 14, scopes: ["main", "hcm", "hanoi", "chot"] }, { userId: 15, scopes: ["hanoi"] }]);
  });
});
