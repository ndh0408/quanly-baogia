// ============================================================================
// Hai yêu cầu của kế toán 2026-12-10 cho tệp gửi khách:
//
//  1. Ô tích "Ẩn số tiền ở hàng nhóm" (QuoteSheet.hideGroupAmounts). Ẩn = tô chữ TRÙNG MÀU NỀN — KHÔNG xoá số:
//     "ẩn này là tô màu chữ trùng vào hàng màu đó nhé chứ không in ra lại sai công thức". Ô Đơn Giá / Thành Tiền
//     của hàng nhóm + nhóm con giữ nguyên giá trị (và công thức), chỉ có màu chữ = màu nền của chính hàng đó.
//  2. Dòng THÔNG TIN (kind "info") trong Excel phải giống lưới web: nền xám nhạt cả hàng (#F6F7F9), chữ nghiêng
//     xám (#5B6575), không đậm. Trước đây tệp chỉ thêm nghiêng, chữ thừa hưởng style hạng mục (xanh đậm), không nền.
//
// Cộng đường lưu: validator không cắt khoá, buildSheetsCreate ghi cột, sheetKhongDoi không coi hai trang khác cờ
// là "không đổi" (nếu coi thì bỏ tích xong bấm Lưu mà cờ cũ vẫn nằm trong CSDL).
// ============================================================================
import { describe, it, expect, afterEach, vi } from "vitest";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { buildQuoteBuffer } from "../src/excel.js";
import { renderQuotePdf } from "../src/pdf.js";
import { getConfig } from "../src/templateConfigs.js";
import { buildSheetsCreate } from "../src/quoteUtils.js";
import { sheetKhongDoi, KHOA_SHEET } from "../src/quoteSheetDiff.js";
import { QuoteUpdateSchema } from "../src/validators.js";
import { parseQuoteWorkbook } from "../src/excelImport.js";
import { trangBaoGia } from "./helpers/trangBaoGia.js";

const chu = (v) => (v && typeof v === "object" && Array.isArray(v.richText)) ? v.richText.map((x) => x.text).join("")
  : (v && typeof v === "object" && (v.formula || v.sharedFormula)) ? `=${v.formula || v.sharedFormula}` : String(v ?? "");
const hang = (o) => ({ kind: "item", unit: "bộ", quantity: 1, unitPrice: 0, days: null, ...o });
const sheetMau = (code, extra = {}) => ({
  id: 1, name: "Trang 1", order: 1, templateCode: code, template: { code }, groupSubtotal: true, discount: 0, extraTables: [],
  items: [
    hang({ name: "Thiết kế", unitPrice: 3_500_000 }),
    { kind: "info", name: "BACKDROP 4M" },
    hang({ name: "Vách hoa sứ", quantity: 12.3, unitPrice: 550_000 }),
    { kind: "section", name: "Vận chuyển / AcencyFee", quantity: 1 },
    hang({ name: "AcencyFee 10%", unitPrice: 26_591_250 }),
    hang({ name: "Phí vận chuyển", unitPrice: 29_974_525 }),
    { kind: "subsection", name: "Phụ", quantity: 1 },
    hang({ name: "Bộ đàm", quantity: 2, unitPrice: 100_000 }),
  ],
  ...extra,
});
const baoGia = (sheets) => ({
  id: 1, quoteNumber: "GN26999", title: "Thử", toCompany: "Khách", toContact: "A", fromContact: "B", fromTitle: "Account",
  fromPhone: "0900000000", fromAddress: "HCM", city: "TP. Hồ Chí Minh", quoteDate: new Date("2026-12-10T00:00:00Z"), vatPercent: 8,
  hnTables: [], company: { name: "Cty" }, sheets,
});
async function xuat(code, extra) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildQuoteBuffer(baoGia([sheetMau(code, extra)])));
  return trangBaoGia(wb);
}
const hangTen = (ws, cot, ten) => { let r = null; ws.eachRow((row, i) => { if (!r && chu(row.getCell(cot).value).trim() === ten) r = i; }); return r; };
const nen = (cell) => cell.fill?.fgColor?.argb;
const mauChu = (cell) => cell.font?.color?.argb;

describe("Excel — Ẩn số tiền ở hàng nhóm = chữ trùng màu nền, số vẫn còn", () => {
  for (const code of ["marico_decor", "unibenfood", "clofull_conngay"]) {
    it(`${code}: ô Đơn Giá + Thành Tiền của nhóm và nhóm con có màu chữ = màu nền; giá trị không đổi; hàng mục không bị ẩn`, async () => {
      const cot = getConfig(code).items.columns;
      const [an, hien] = [await xuat(code, { hideGroupAmounts: true }), await xuat(code, {})];
      for (const ten of ["Vận chuyển / AcencyFee", "Phụ"]) {
        const rA = hangTen(an, cot.name, ten), rH = hangTen(hien, cot.name, ten);
        expect(rA && rH, `${code}: không thấy hàng nhóm "${ten}"`).toBeTruthy();
        for (const k of ["unitPrice", "amount"]) {
          const oA = an.getCell(`${cot[k]}${rA}`), oH = hien.getCell(`${cot[k]}${rH}`);
          expect(nen(oA), `${code} ${ten} ${k}: phải có nền đặc`).toMatch(/^FF[0-9A-F]{6}$/i);
          expect(mauChu(oA), `${code} ${ten} ${k}: chữ phải TRÙNG màu nền`).toBe(nen(oA));
          // Không xoá số: cùng giá trị / cùng công thức như khi không ẩn.
          expect(chu(oA.value), `${code} ${ten} ${k}: ẩn mà đổi giá trị là công thức trỏ vào ô nhóm ra sai`).toBe(chu(oH.value));
          expect(chu(oA.value), `${code} ${ten} ${k}: ô phải còn số`).not.toBe("");
          // Không ẩn thì chữ KHÁC nền (đọc được) — như trước.
          expect(JSON.stringify(oH.font?.color)).not.toBe(JSON.stringify({ argb: nen(oH) }));
        }
        // Tên nhóm KHÔNG bị ẩn.
        expect(mauChu(an.getCell(`${cot.name}${rA}`))).not.toBe(nen(an.getCell(`${cot.name}${rA}`)));
      }
      const rMuc = hangTen(an, cot.name, "AcencyFee 10%");
      for (const k of ["unitPrice", "amount"]) {
        const o = an.getCell(`${cot[k]}${rMuc}`);
        expect(mauChu(o) != null && mauChu(o) === nen(o), `${code}: hàng mục KHÔNG được ẩn`).toBe(false);
      }
    });
  }
});

describe("Excel — dòng thông tin giống lưới web", () => {
  it("GN: nền #F6F7F9 cả hàng (STT → Ghi Chú), chữ nghiêng xám #5B6575, không đậm; hàng mục kế tiếp không bị lây", async () => {
    const code = "marico_decor";
    const cot = getConfig(code).items.columns;
    const ws = await xuat(code, {});
    const r = hangTen(ws, cot.name, "BACKDROP 4M");
    expect(r, "không thấy dòng thông tin").toBeTruthy();
    for (const col of Object.values(cot)) expect(nen(ws.getCell(`${col}${r}`)), `ô ${col}${r}`).toBe("FFF6F7F9");
    const ten = ws.getCell(`${cot.name}${r}`);
    expect(ten.font.italic).toBe(true);
    expect(!!ten.font.bold).toBe(false);
    expect(mauChu(ten)).toBe("FF5B6575");
    // Không có số nào trên dòng thông tin.
    for (const k of ["quantity", "unitPrice", "amount"]) expect(ws.getCell(`${cot[k]}${r}`).value ?? null).toBeNull();
    // Style không lan sang hàng mục ngay dưới (XLSX-04: style chung giữa các hàng nhân bản).
    const rSau = hangTen(ws, cot.name, "Vách hoa sứ");
    expect(!!ws.getCell(`${cot.name}${rSau}`).font?.italic).toBe(false);
    expect(nen(ws.getCell(`${cot.name}${rSau}`))).not.toBe("FFF6F7F9");
  });
});

describe("nạp lại tệp vừa xuất (ẩn số + dòng thông tin) ra y nguyên", () => {
  for (const code of ["marico_decor", "unibenfood"]) {
    it(`${code}: dòng thông tin vẫn là info, nhóm vẫn là nhóm, không cảnh báo`, async () => {
      const kq = await parseQuoteWorkbook(Buffer.from(await buildQuoteBuffer(baoGia([sheetMau(code, { hideGroupAmounts: true })]))));
      const t = kq.sheets.find((x) => !x.skipped);
      const loai = (n) => t.items.find((i) => i.name === n)?.kind;
      expect(loai("BACKDROP 4M"), "đổi màu dòng thông tin làm bộ nạp nhận nhầm").toBe("info");
      expect(loai("Vận chuyển / AcencyFee")).toBe("section");
      expect(loai("Phụ")).toBe("subsection");
      expect(loai("Bộ đàm")).toBe("item");
      expect(t.items.flatMap((i) => i.warn || [])).toEqual([]);
    });
  }
});

describe("PDF — cùng hai luật", () => {
  let ve = [];
  afterEach(() => vi.restoreAllMocks());
  const ghi = () => {
    vi.restoreAllMocks();   // gài lại trong cùng một bài: spy chồng spy là đệ quy vô tận
    ve = [];
    let mau = "black";
    const gocMau = PDFDocument.prototype.fillColor, gocChu = PDFDocument.prototype.text;
    vi.spyOn(PDFDocument.prototype, "fillColor").mockImplementation(function (c, ...r) { mau = String(c); return gocMau.call(this, c, ...r); });
    vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (t, ...r) { ve.push({ t: String(t), mau }); return gocChu.call(this, t, ...r); });
  };
  it("ẩn: Đơn giá + Thành tiền hàng nhóm vẽ bằng màu nền; không ẩn: màu đen", async () => {
    ghi();
    await renderQuotePdf(baoGia([sheetMau("marico_decor", { hideGroupAmounts: true })]));
    const soNhom = ve.filter((x) => x.t === "56.565.775");
    expect(soNhom.length, "hàng nhóm phải in Đơn giá + Thành tiền").toBe(2);
    expect(soNhom.every((x) => x.mau === "#FDEBD8")).toBe(true);
    // Hàng mục vẫn đen.
    expect(ve.find((x) => x.t === "26.591.250").mau).toBe("black");
    ghi();
    await renderQuotePdf(baoGia([sheetMau("marico_decor", {})]));
    expect(ve.filter((x) => x.t === "56.565.775").every((x) => x.mau === "black")).toBe(true);
  });
  it("dòng thông tin: chữ xám #5B6575, hàng sau trở lại đen", async () => {
    ghi();
    await renderQuotePdf(baoGia([sheetMau("marico_decor", {})]));
    expect(ve.find((x) => x.t === "BACKDROP 4M").mau).toBe("#5B6575");
    expect(ve.find((x) => x.t === "Vách hoa sứ").mau).toBe("black");
  });
});

describe("đường lưu giữ cờ hideGroupAmounts", () => {
  it("validator không cắt khoá", () => {
    const p = QuoteUpdateSchema.parse({ sheets: [{ templateId: 1, hideGroupAmounts: true, items: [] }] });
    expect(p.sheets[0].hideGroupAmounts).toBe(true);
  });
  it("buildSheetsCreate ghi cột; vắng = false (sheet cũ / client cũ hiện số như trước)", () => {
    const [a, b] = buildSheetsCreate([{ templateId: 1, hideGroupAmounts: true, items: [] }, { templateId: 1, items: [] }]);
    expect(a.hideGroupAmounts).toBe(true);
    expect(b.hideGroupAmounts).toBe(false);
  });
  it("sheetKhongDoi: chỉ khác cờ ẩn số thì KHÔNG phải \"không đổi\" (nếu không, bỏ tích rồi Lưu mà CSDL vẫn giữ cờ cũ)", () => {
    expect(KHOA_SHEET).toContain("hideGroupAmounts");
    const [m] = buildSheetsCreate([{ templateId: 1, hideGroupAmounts: false, items: [] }]);
    const cu = { ...m, id: 9, hideGroupAmounts: true, items: [] };
    expect(sheetKhongDoi(m, cu)).toBe(false);
    expect(sheetKhongDoi(m, { ...cu, hideGroupAmounts: false })).toBe(true);
  });
});
