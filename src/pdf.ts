import { codeLabelXuat, sheetCodeXuat, soMa } from "./quoteCode.js";
import PDFDocument from "pdfkit";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { logger } from "./logger.js";
import { congTheoHeSoNhom, nhanLamTronDong } from "./tienDong.js";
import { ngayThangNamVN } from "./vnTime.js";
import { getConfig } from "./templateConfigs.js";

// Toán tiền GIỐNG HỆT lưới web + file Excel (shared/quote-math.ts, src/excel.ts). Khai cục bộ chứ
// KHÔNG import shared/: runtime chạy tsx trên src/ nên "../shared/quote-math.js" không resolve được
// trong container (excel.ts/excelImport.ts cũng khai cục bộ vì lý do này).
// qtyRound: SL khác 0 mà làm tròn 1 số lẻ ra 0 (0 < |SL| < 0,05) → ±0,1 (chủ repo 2026-11-09, báo giá #101: SL
// dương nhỏ hơn 0,05 làm tròn thành 0 làm mất tiền hạng mục). BẢN SAO của shared/quote-math.ts — sửa thì sửa CẢ.
function qtyRound(x: unknown) {
  const n = Number(x) || 0;
  let t = Math.round(Math.abs(n) * 10 + 1e-6) / 10;
  if (t === 0 && n !== 0) t = 0.1;
  return n < 0 ? -t : t;
}
function qtyExact(x: unknown) {
  const n = Number(x) || 0;
  const t = Math.round(Math.abs(n) * 10_000 + 1e-8) / 10_000;
  return n < 0 ? -t : t;
}
const qtyForAmount = (it: any) => (it?.quantityExact ? qtyExact(it.quantity) : qtyRound(it?.quantity));
const lineAmount = (it: any, usesDays: boolean, usesShifts = false) => {
  const q = qtyForAmount(it), d = Number(it?.days) || 1, pr = Number(it?.unitPrice) || 0;
  // Nhân CHÍNH XÁC (không qua double) — khớp src/money.ts từng đồng (XLSX-06). Số Ca trống = 1 như Số Ngày.
  if (usesShifts) { const s = Number(it?.shifts) || 1; return usesDays ? nhanLamTronDong(q, d, s, pr) : nhanLamTronDong(q, s, pr); }
  return usesDays ? nhanLamTronDong(q, d, pr) : nhanLamTronDong(q, pr);
};
/** Sheet có nhân Số Ngày / Số Ca không — suy từ DỮ LIỆU (dòng có số > 0), y phép của src/money.ts: máy chủ ép
 *  days / shifts = null ở mẫu không có cột đó (chuanHoaSoNgayTheoMau — cả Số Ca) nên suy từ dòng là ra đúng
 *  mẫu; và ô trống tính như 1 nên mẫu CÓ cột mà chưa ai điền cũng ra cùng số. */
const coNhan = (items: any[], f: "days" | "shifts") => (items || []).some((it: any) => it && it[f] != null && Number(it[f]) > 0);
/** IN cột Số Ca / Số Ngày ở bảng PDF: mẫu của sheet có cột đó (CINETOUR), hoặc dòng đang mang số. */
function sheetCoCot(sh: any, f: "days" | "shifts"): boolean {
  const code = sh?.template?.code || sh?.templateCode;
  if (code) { try { if (getConfig(code)?.items?.columns?.[f]) return true; } catch { /* mẫu chưa có config */ } }
  return coNhan(sh?.items || [], f);
}
// Hệ số nhóm: SL trống / 0 / âm → ×1, SL dương nhỏ hơn 1 nhân THẬT (chủ repo 2026-11-25, báo giá #108 "Cổng Aeon
// BT" SL 0,5 "Chia 2" bị tính ×1). BẢN SAO của groupMult ở shared/quote-math.ts — sửa thì sửa CẢ.
const groupMult = (it: any) => { const q = qtyForAmount(it); return q > 0 ? q : 1; };
function groupLetter(n: number) {
  let s = "", x = n + 1;
  while (x > 0) { const m = (x - 1) % 26; s = String.fromCharCode(65 + m) + s; x = Math.floor((x - 1) / 26); }
  return s;
}
// Tổng 1 sheet (chưa trừ Discount) — cùng luật với sheetSubtotalGrouped ở shared/quote-math.ts (BẢN SAO — sửa thì sửa CẢ).
// Cộng Thành Tiền dòng theo TỪNG nhóm rồi nhân hệ số CHÍNH XÁC, làm tròn một lần: `Math.round(Σ amt × mult)` bằng double
// từng in 7.040.806 cho nhóm SL 0,7 mà số lưu (Decimal) là 7.040.807 — lý do ở congTheoHeSoNhom (src/tienDong.ts).
export function sheetGross(items: any[], usesDays: boolean, groupSubtotal: boolean, usesShifts = false) {
  const phan: [number, number][] = [];
  let mult = 1, tong = 0;
  for (const it of items || []) {
    if (it?.kind === "section" || it?.kind === "subsection") { phan.push([tong, mult]); tong = 0; mult = groupSubtotal ? groupMult(it) : 1; continue; }
    if (it?.kind === "info") continue;
    tong += lineAmount(it, usesDays, usesShifts);
  }
  phan.push([tong, mult]);
  return congTheoHeSoNhom(phan);
}
/**
 * Khối tổng của PDF — MỘT nguồn cho cả phần in ra lẫn bài kiểm.
 *
 * Discount ở MỨC SHEET và trừ TRƯỚC khi tính VAT (giống src/money.ts + shared/quote-math.ts):
 *   mỗi sheet: Cộng → Discount → Tổng Cộng · cả báo giá: Σ Tổng Cộng → VAT → Thành Tiền.
 * CỐ Ý không đọc `quote.subtotal/vat/total` đã lưu: PDF phải khớp với các dòng nó VỪA VẼ, còn cột
 * đã lưu có thể là của lần lưu trước (báo giá cũ chưa lưu lại sau khi đổi chính sách).
 */
export function pdfTotals(quote: any) {
  const vatPct = Number(quote?.vatPercent) || 0;
  const sheets = (quote?.sheets || []).map((sh: any) => {
    // CÙNG phép suy với drawItemsTable (dòng có days / shifts > 0) — lệch là tiền lệch.
    const gross = sheetGross(sh?.items || [], coNhan(sh?.items, "days"), !!sh?.groupSubtotal, coNhan(sh?.items, "shifts"));
    const dRaw = Math.round(Number(sh?.discount) || 0);
    const discount = dRaw > 0 ? Math.min(dRaw, Math.max(0, gross)) : 0;
    return { gross, discount, net: gross - discount };
  });
  const gross = sheets.reduce((a: number, x: any) => a + x.gross, 0);
  const discount = sheets.reduce((a: number, x: any) => a + x.discount, 0);
  const subtotal = gross - discount;
  const vat = Math.round(subtotal * vatPct / 100);
  return { vatPct, sheets, gross, discount, subtotal, vat, total: subtotal + vat };
}

const fmtNumCell = (v?: number | string, exact = false) => {
  const t = exact ? qtyExact(v) : qtyRound(v);
  if (!t || isNaN(t)) return "";
  return t.toLocaleString("vi-VN", { maximumFractionDigits: exact ? 4 : 1 });
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(__dirname, "..", "fonts");

const FONT_PATHS = {
  regular: path.join(FONT_DIR, "Times.ttf"),
  bold: path.join(FONT_DIR, "Times-Bold.ttf"),
  italic: path.join(FONT_DIR, "Times-Italic.ttf"),
};

let hasUnicodeFont: boolean | null = null;
function checkFontsOnce() {
  if (hasUnicodeFont !== null) return hasUnicodeFont;
  hasUnicodeFont = existsSync(FONT_PATHS.regular) && existsSync(FONT_PATHS.bold);
  if (!hasUnicodeFont) {
    logger.warn({ fontDir: FONT_DIR }, "PDF Unicode fonts missing — Vietnamese diacritics will not render. See fonts/README.md");
  }
  return hasUnicodeFont;
}

const fmt = (n: number) => Number(n).toLocaleString("vi-VN");

function registerFonts(doc: PDFKit.PDFDocument) {
  if (checkFontsOnce()) {
    doc.registerFont("body", FONT_PATHS.regular);
    doc.registerFont("bold", FONT_PATHS.bold);
    if (existsSync(FONT_PATHS.italic)) doc.registerFont("italic", FONT_PATHS.italic);
    else doc.registerFont("italic", FONT_PATHS.regular);
  } else {
    // Built-in PDF Times — ASCII only
    doc.registerFont("body", "Times-Roman");
    doc.registerFont("bold", "Times-Bold");
    doc.registerFont("italic", "Times-Italic");
  }
}

export async function renderQuotePdf(quote: any) {
  return new Promise((resolve, reject) => {
    const buffers: Buffer[] = [];
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    registerFonts(doc);
    doc.on("data", (b) => buffers.push(b));
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);

    doc.font("bold").fontSize(16).text("BẢNG BÁO GIÁ", { align: "center" });
    doc.moveDown(0.2);
    doc.font("italic").fontSize(11).text(quote.title || "", { align: "center" });
    doc.moveDown(0.5);

    doc.font("body").fontSize(10);
    // Mã dự án là thứ khách đối chiếu; số GN đi kèm vì nó mới là khoá tra cứu nội bộ.
    // Bản XUẤT của mã: chưa chốt in "BG GN26045", không "NHÁP …" — PDF tới tay khách (src/quoteCode.ts `codeLabelXuat`).
    const maBaoGia = codeLabelXuat(quote) || quote.quoteNumber || "";
    // Báo giá chưa chốt đã mang số BG trong nhãn ("BG GN26045") — không in số đó lần thứ hai.
    const soGN = quote.quoteNumber && !maBaoGia.includes(quote.quoteNumber) ? ` · ${quote.quoteNumber}` : "";
    doc.text(`Số: ${maBaoGia}${soGN}`, { continued: true });
    // Theo lịch VN, không theo múi giờ tiến trình/ICU (XLSX-11) — cùng quy tắc với vnDateText của Excel.
    const nd = ngayThangNamVN(quote.quoteDate);
    doc.text(`     Ngày: ${nd.ngay}/${nd.thang}/${nd.nam}`, { align: "right" });
    doc.moveDown(0.5);

    const startY = doc.y;
    doc.font("bold").text("Bên gửi:", 40, startY);
    doc.font("body");
    doc.text(quote.company?.name || "");
    doc.text(quote.fromAddress || "");
    if (quote.fromContact) {
      doc.text(`Liên hệ: ${quote.fromContact}${quote.fromPhone ? " — " + quote.fromPhone : ""}`);
    }

    const rightY = doc.y;
    doc.font("bold").text("Bên nhận:", 320, startY);
    doc.font("body");
    doc.text(quote.toCompany || "", 320);
    if (quote.toContact) doc.text(`Người liên hệ: ${quote.toContact}`, 320);
    doc.y = Math.max(doc.y, rightY) + 6;

    if (quote.greeting) {
      doc.font("italic").fontSize(10).text(quote.greeting, { align: "justify" });
      doc.moveDown(0.5);
    }

    const vatPct = Number(quote.vatPercent ?? 0);
    doc.fontSize(11);
    const r = (label: string, val: number, bold = false) => {
      doc.font(bold ? "bold" : "body");
      doc.text(`${label}: ${fmt(val)} VND`, { align: "right" });
    };

    // Discount ở MỨC SHEET (xem pdfTotals): mỗi sheet in khối "Cộng / Discount / Tổng Cộng"
    // của riêng nó ngay dưới bảng, y như file Excel — nhìn là biết trừ ở trang nào.
    const tt = pdfTotals(quote);
    let runningIdx = 0;
    (quote.sheets || []).forEach((sh: any, i: number) => {
      // Mỗi sheet mang MÃ RIÊNG (chỉ khi báo giá có >1 sheet) — đúng chuỗi bên trang Hoá đơn.
      const maSheet = sheetCodeXuat(quote, soMa(sh, i), (quote.sheets || []).length);
      const nhan = [sh.name, maSheet && maSheet !== maBaoGia ? maSheet : ""].filter(Boolean).join(" — ");
      if (nhan) {
        doc.moveDown(0.3);
        doc.font("bold").fontSize(11).text(nhan);
      }
      drawItemsTable(doc, sh.items || [], runningIdx, !!sh.groupSubtotal, { quoteNumber: quote.quoteNumber, sheetName: sh.name }, { ca: sheetCoCot(sh, "shifts"), ngay: sheetCoCot(sh, "days"), anSoNhom: !!sh.hideGroupAmounts });
      runningIdx += (sh.items || []).filter((it: any) => it?.kind !== "section" && it?.kind !== "subsection" && it?.kind !== "info").length;
      const st = tt.sheets[i];
      if (st && quote.showTotals === false) {
        // Tắt bảng tổng (soát chéo money#3): Excel CHỈ bỏ sheet "Tổng Báo Giá", còn trong từng sheet
        // fillSheetData vẫn ghi đủ Tổng Cộng → VAT → Thành Tiền, màn hình cũng vẫn hiện khối đó. Chỉ
        // in Cộng/Discount/Tổng cộng như trước thì PDF gửi khách mất hẳn VAT, và có Discount thì dòng
        // đậm cuối cùng là số CHƯA VAT — khách đọc nó thành số phải trả.
        doc.fontSize(11);
        if (st.discount > 0) {
          r("Cộng", st.gross);
          r("Discount", -st.discount);
        }
        r("Tổng cộng", st.net);
        // CÙNG phép tính với excel.ts (vatAmt = ROUND(Tổng Cộng × %)) — VAT theo TỪNG sheet.
        const vatSheet = Math.round(st.net * tt.vatPct / 100);
        r(`VAT (${tt.vatPct}%)`, vatSheet);
        r("Thành tiền", st.net + vatSheet, true);
      } else if (st && st.discount > 0) {
        doc.fontSize(11);
        r("Cộng", st.gross);
        r("Discount", -st.discount);
        r("Tổng cộng", st.net, true);
      }
    });

    doc.moveDown(0.5);

    // Tổng báo giá: VAT tính TRÊN số đã trừ Discount. Không sheet nào giảm giá → khối y như cũ.
    // `showTotals === false` → BỎ khối tổng báo giá (XLSX-03), đúng như Excel bỏ sheet "Tổng Báo
    // Giá" và UI hứa "ẩn cả màn hình lẫn Excel/PDF". Khi đó khối tổng ĐẦY ĐỦ của từng sheet (có VAT,
    // Thành tiền) đã in ở trên — Excel cũng vẫn in khối tổng trong từng sheet.
    if (quote.showTotals !== false) {
      doc.fontSize(11);
      if (tt.discount > 0) {
        r("Cộng", tt.gross);
        r("Discount", -tt.discount);
        r("Tổng cộng", tt.subtotal);
      } else {
        r("Tổng phụ", tt.subtotal);
      }
      r(`VAT (${vatPct}%)`, tt.vat);
      r("Thành tiền", tt.total, true);
    }

    if (quote.notes) {
      doc.moveDown(0.6);
      doc.font("italic").fontSize(9).text("Ghi chú: " + quote.notes);
    }

    doc.moveDown(1);
    doc.font("body").fontSize(10);
    doc.text(`Trân trọng,`, { align: "right" });
    doc.text(quote.fromContact || "", { align: "right" });

    doc.end();
  });
}

function drawItemsTable(
  doc: PDFKit.PDFDocument,
  items: any[],
  baseIdx: number,
  groupSubtotal: boolean,
  where: { quoteNumber?: string; sheetName?: string } = {},
  cot: { ca?: boolean; ngay?: boolean; anSoNhom?: boolean } = {},
) {
  // `anSoNhom` (sheet.hideGroupAmounts): Đơn giá + Thành tiền của hàng nhóm / nhóm con vẽ bằng ĐÚNG màu nền của hàng —
  // như Excel (chữ trùng nền): số vẫn nằm trong tệp, chỉ không nhìn thấy. Xem src/excel.ts `anSoNhom`.
  // MẪU CINETOUR (cột SỐ CA): bảng in thêm cột "Số ca", và — chỉ ở mẫu này — cả "Số ngày" khi sheet có ngày, để
  // khách đọc được SL × Ngày × Ca × Đơn giá = Thành tiền ngay trên giấy. Bề ngang bảng KHÔNG đổi (505pt): phần thêm
  // lấy từ cột Hạng mục. Mẫu không có Số Ca giữ NGUYÊN bảng sáu cột như trước (kể cả mẫu có ngày — nằm ngoài việc này).
  const inNgay = !!cot.ca && !!cot.ngay;
  const cols: { w: number; label: string; align: "left" | "center" | "right" | "justify" }[] = [
    { w: 30, label: "STT", align: "center" },
    { w: 200 - (cot.ca ? 40 : 0) - (inNgay ? 40 : 0), label: "Hạng mục", align: "left" },
    { w: 50, label: "ĐVT", align: "center" },
    { w: 50, label: "SL", align: "right" },
    ...(cot.ca ? [{ w: 40, label: "Số ca", align: "right" as const }] : []),   // Số ca TRƯỚC Số ngày — như lưới + Excel
    ...(inNgay ? [{ w: 40, label: "Số ngày", align: "right" as const }] : []),
    { w: 80, label: "Đơn giá", align: "right" },
    { w: 95, label: "Thành tiền", align: "right" },
  ];
  const startX = 40;
  const tableW = cols.reduce((s, c) => s + c.w, 0);
  const pageBottom = () => doc.page.height - doc.page.margins.bottom;
  // Cỡ chữ của bảng phải đặt NGAY ĐÂY. Chiều cao hàng đo bằng doc.heightOfString, mà hàm đó dùng
  // cỡ chữ ĐANG hiệu lực — trước kia drawHeader() chạy trước vòng lặp và vô tình đặt hộ 10pt.
  // Nay tiêu đề vẽ muộn, nên nếu không đặt thì phép đo thừa hưởng fontSize(11) của dòng tên sheet
  // và MỌI hàng bị tính cao gấp đôi.
  doc.fontSize(10);

  // Draw the orange header row at y, return the y below it.
  const drawHeader = (atY: number) => {
    let x = startX;
    doc.font("bold").fontSize(10);
    doc.rect(startX, atY, tableW, 18).fillAndStroke("#FFE4CC", "#888");
    doc.fillColor("black");
    for (const c of cols) { doc.text(c.label, x + 2, atY + 4, { width: c.w - 4, align: c.align }); x += c.w; }
    doc.font("body");
    return atY + 18;
  };

  // Sheet dùng cột Số Ngày / Số Ca hay không — suy từ dữ liệu như pdfTotals (tiền phải nhân dù cột có in hay không).
  const usesDays = coNhan(items, "days"), usesShifts = coNhan(items, "shifts");
  // Tổng từng nhóm (Σ dòng con tới nhóm kế) để in Thành Tiền ở hàng nhóm, đúng như lưới web.
  const sectionSum: Record<number, number> = {};
  {
    let cur = -1;
    items.forEach((it, i) => {
      if (it?.kind === "section" || it?.kind === "subsection") { cur = i; sectionSum[i] = 0; return; }
      if (it?.kind === "info") return;
      if (cur >= 0) sectionSum[cur] += lineAmount(it, usesDays, usesShifts);
    });
  }

  // Hàng TIÊU ĐỀ bảng vẽ MUỘN — chỉ khi đã biết hàng đầu tiên nằm ở đâu. Vẽ sớm (`drawHeader(doc.y + 4)`
  // ngay tại đây) sinh hai lỗi thấy được trong file gửi khách:
  //   (a) sheet thứ hai trở đi KHÔNG có tên thì renderQuotePdf bỏ qua lệnh text duy nhất có thể ép
  //       pdfkit sang trang → tiêu đề bị vẽ RA NGOÀI lề dưới (tái hiện được từ 31 hạng mục ở sheet đầu);
  //   (b) hàng đầu quá cao (nhánh cắt) thì trang trước còn lại đúng một hàng tiêu đề trống.
  let y = doc.y + 4;
  let needHeader = true;
  /** Đặt chỗ cho một hàng cao `rowH`: sang trang nếu thiếu, rồi vẽ tiêu đề bảng nếu trang chưa có. */
  /**
   * Chia một ô chữ thành các MẢNH, mỗi mảnh vẽ vừa `capH` ở bề rộng `w`.
   *
   * Vì sao cần: ô "Hạng mục" ghép `name` (tối đa 2000 ký tự) với `detail` (2000 nữa) — cả hai đều
   * là mức `src/validators.ts` cho phép và lưới thật cho nhập nhiều dòng. Ở cột 196pt cỡ 10 với
   * phông production (DejaVuSerif), khoảng 2.600 ký tự đã cao hơn một trang A4. Một HÀNG bảng thì
   * không thể cao hơn một trang, nên phải chia ra nhiều hàng nối tiếp — đúng cách Excel và Word in.
   *
   * Bản trước xử lý bằng `opt.height` + `opt.ellipsis`, tức CẮT BỎ phần thừa (đo được: ô 4.003 ký
   * tự chỉ còn 2.813 glyph — mất khoảng một phần ba) và thay bằng một dòng đỏ "[…] xem bản Excel".
   * Đây là tài liệu gửi khách: mất nội dung thật, kể cả khi có ghi chú báo mất, vẫn là mất.
   *
   * Cắt theo RANH GIỚI TỪ khi tìm được khoảng trắng đủ gần, để không xé đôi một từ.
   */
  const chiaVuaTrang = (chu: string, w: number, capH: number): string[] => {
    const ra: string[] = [];
    let con = chu;
    // Trần vòng lặp: dữ liệu bệnh hoạn (một "từ" dài vô tận) không được treo tiến trình sinh file.
    for (let lan = 0; lan < 500 && con.length; lan++) {
      if (doc.heightOfString(con, { width: w }) <= capH) { ra.push(con); return ra; }
      // Nhị phân trên SỐ KÝ TỰ: mảnh dài nhất còn vẽ vừa `capH`.
      let lo = 1, hi = con.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (doc.heightOfString(con.slice(0, mid), { width: w }) <= capH) lo = mid; else hi = mid - 1;
      }
      let cat = Math.max(1, lo);
      const lui = con.lastIndexOf(" ", cat);
      if (lui > 0 && cat - lui <= 40) cat = lui;   // lùi về khoảng trắng gần, không lùi quá xa
      ra.push(con.slice(0, cat));
      // `trimStart()` chứ không phải regex có 	: eslint `no-control-regex` cấm ký tự điều khiển
      // trong biểu thức chính quy, và ở đây không cần regex làm gì.
      con = con.slice(cat).trimStart();
    }
    if (con.length) ra.push(con);
    return ra;
  };

  const startRow = (rowH: number) => {
    if (y + (needHeader ? 18 : 0) + rowH > pageBottom()) {
      doc.addPage();
      y = doc.page.margins.top;
      needHeader = true;
    }
    if (needHeader) { y = drawHeader(y); needHeader = false; }
  };
  let sectionIdx = 0, subNo = 0, itemNo = baseIdx;
  items.forEach((it, idx) => {
    const kind = it?.kind || "item";
    const isGroup = kind === "section" || kind === "subsection";
    const isInfo = kind === "info";
    // Hệ số nhóm (SL nhóm, khi bật "Thành Tiền nhóm") chỉ áp ở HÀNG NHÓM bên dưới, không nhân vào
    // Thành Tiền từng mục — xem XLSX-02 ở nhánh mục thường.

    let stt = "", text = String(it?.name || ""), unit = "", qtyS = "", priceS = "", amtS = "", ngayS = "", caS = "";
    if (isGroup) {
      // Chữ nhóm LẤY TRƯỚC rồi mới tăng: groupLetter(0) = "A". Bản trước tăng trước nên nhóm đầu in
      // "B" trong khi Excel (sectionLetter, bắt đầu từ -1 rồi ++) và màn hình in "A" (XLSX-01).
      if (kind === "section") { stt = String(it.label || groupLetter(sectionIdx)); sectionIdx++; subNo = 0; }
      else stt = String(it.label || ++subNo);
      const gAmt = sectionSum[idx] || 0;
      priceS = fmtNumCell(gAmt);                                      // Đơn Giá nhóm = Σ mục con
      // × hệ số nhóm, in số NGUYÊN làm tròn nửa-lên chính xác: `gAmt * mult` qua fmtNumCell (1 số lẻ) in "6.172,5"
      // cho nhóm SL 0,5, và double 7.040.806,4999… in lệch 1đ so với lưới (nhanLamTronDong, cùng phép ô nhóm của lưới).
      amtS = groupSubtotal ? fmtNumCell(nhanLamTronDong(gAmt, groupMult(it))) : "";
    } else if (!isInfo) {
      stt = String(++itemNo);
      if (it?.detail) text += "\n  " + it.detail;
      unit = it?.unit || "";
      qtyS = fmtNumCell(qtyForAmount(it), !!it?.quantityExact);       // ĐÚNG con số lưới hiển thị
      priceS = fmt(Number(it?.unitPrice) || 0);
      // KHÔNG nhân hệ số nhóm ở hàng MỤC (XLSX-02): Excel (ROUND(SL×ĐG)) và lưới web đều in Thành
      // Tiền mục = SL × ĐG, hệ số nhóm chỉ áp ở hàng NHÓM. Nhân ở đây làm dòng "1 × 100.000 = 300.000"
      // và tổng Thành Tiền các mục ≠ Đơn Giá nhóm. Khối tổng dùng pdfTotals nên không đổi.
      amtS = fmt(lineAmount(it, usesDays, usesShifts));
      // Ô trống in "1" — đúng thừa số đã nhân (Số Ngày / Số Ca trống = ×1), như ô Excel.
      if (inNgay) ngayS = fmtNumCell(Number(it?.days) || 1);
      if (cot.ca) caS = fmtNumCell(Number(it?.shifts) || 1);
    }

    // Chiều cao hàng phải ĐO THẬT chứ không đếm "\n": chữ được vẽ CÓ ràng bề rộng cột ngay bên
    // dưới nên pdfkit tự xuống dòng, mà cột "Hạng mục" chỉ rộng 200pt ở cỡ chữ 10 (~40 ký tự/dòng)
    // trong khi tên hạng mục được phép dài tới 2000 ký tự (src/validators.ts). Đếm "\n" cho ra 1
    // dòng → khung kẻ ngắn hơn chữ, hàng sau đè lên chữ hàng trước, và điều kiện ngắt trang bên
    // dưới cũng dùng đúng con số sai đó nên trang bị tràn. Đây là tài liệu gửi cho khách.
    const rowFont = isGroup ? "bold" : isInfo ? "italic" : "body";
    doc.font(rowFont);
    // Trần = phần dùng được của MỘT trang (đã trừ hàng tiêu đề bảng 18pt + 4pt đệm): một HÀNG bảng
    // không thể cao hơn thế.
    const maxRowH = Math.max(18, doc.page.height - doc.page.margins.bottom - doc.page.margins.top - 22);
    const capH = maxRowH - 8;
    const wCotText = cols[1].w - 4;
    // Ô "Hạng mục" cao hơn một trang → CHIA thành nhiều hàng nối tiếp, KHÔNG cắt bỏ chữ.
    // Xem khối chú thích ở `chiaVuaTrang`. Đây là đường hiếm (cần ~2.600 ký tự trong một ô) nên
    // phép đo `heightOfString` thừa ra ở đây không đáng kể so với chi phí vẽ.
    const manh = doc.heightOfString(text, { width: wCotText }) > capH
      ? chiaVuaTrang(text, wCotText, capH)
      : [text];
    if (manh.length > 1) {
      logger.warn(
        { quoteNumber: where.quoteNumber, sheetName: where.sheetName, itemName: String(it?.name || "").slice(0, 80), soManh: manh.length },
        "PDF: hạng mục dài hơn một trang giấy — đã chia thành nhiều hàng nối tiếp (không mất chữ)",
      );
    }

    manh.forEach((phan, mi) => {
      // Hàng NỐI chỉ mang phần chữ còn lại: STT / ĐVT / số lượng / đơn giá / thành tiền đã in ở
      // hàng đầu, lặp lại sẽ đọc thành nhiều dòng tiền khác nhau.
      const dau = mi === 0 ? [stt, phan, unit, qtyS] : ["", phan, "", ""];
      const giua = [...(cot.ca ? [mi === 0 ? caS : ""] : []), ...(inNgay ? [mi === 0 ? ngayS : ""] : [])];
      const vals = [...dau, ...giua, ...(mi === 0 ? [priceS, amtS] : ["", ""])];
      doc.font(rowFont);
      const cellH = vals.map((v, i2) => doc.heightOfString(String(v), { width: cols[i2].w - 4 }));
      const textH = Math.max(...cellH);
      // Làm tròn LÊN bội số 12pt — đúng bước dòng của công thức cũ.
      //
      // CẢNH BÁO BỐ CỤC (đo thật, không phỏng đoán): với phông production DejaVuSerif — Dockerfile
      // chép DejaVuSerif.ttf vào fonts/Times.ttf — cột "Hạng mục" rộng 196pt ở cỡ 10 chứa được
      // khoảng 35 ký tự trên MỘT dòng. Tên hạng mục dài hơn thế (rất thường gặp) trước đây bị đếm
      // là 1 dòng (20pt) nay thành 2 dòng (32pt): báo giá 2000 dòng đi từ 53 lên 85 trang (+60%).
      // Mọi hàng có `detail` cũng đổi. Tức bản vá này CÓ dàn lại trang cho báo giá đang chạy —
      // đó là hệ quả bắt buộc của việc sửa khung vẽ hụt, nhưng phải nói đúng để bên in/gửi biết.
      const rowH = Math.min(maxRowH, Math.max(18, 8 + Math.max(1, Math.ceil(textH / 12)) * 12));
      startRow(rowH);
      doc.font(rowFont);   // drawHeader trả font về "body" — đặt lại font của hàng trước khi vẽ
      let x = startX;
      const nenNhom = kind === "section" ? "#FDEBD8" : "#DCE6F4";
      if (isGroup) doc.rect(startX, y, tableW, rowH).fillAndStroke(nenNhom, "#bbb");
      // Dòng thông tin: nền xám nhạt + chữ nghiêng xám — như lưới web và tệp Excel (src/excel.ts NEN_DONG_THONG_TIN).
      else if (isInfo) doc.rect(startX, y, tableW, rowH).fillAndStroke("#F6F7F9", "#bbb");
      else doc.rect(startX, y, tableW, rowH).stroke("#bbb");
      doc.fillColor(isInfo ? "#5B6575" : "black");
      doc.font(rowFont);
      vals.forEach((v, i2) => {
        // Hai ô CUỐI của hàng là Đơn giá + Thành tiền (xem `vals`).
        const an = isGroup && !!cot.anSoNhom && i2 >= vals.length - 2;
        if (an) doc.fillColor(nenNhom);
        doc.text(String(v), x + 2, y + 4, { width: cols[i2].w - 4, align: cols[i2].align });
        if (an) doc.fillColor("black");
        x += cols[i2].w;
      });
      doc.fillColor("black");
      doc.font("body");
      y += rowH;
    });
  });
  // Sheet KHÔNG có hạng mục nào: giữ nguyên hành vi cũ (vẫn in hàng tiêu đề bảng), chỉ thêm chốt lề.
  if (needHeader) {
    if (y + 18 > pageBottom()) { doc.addPage(); y = doc.page.margins.top; }
    y = drawHeader(y);
  }
  doc.y = y + 4;
}
