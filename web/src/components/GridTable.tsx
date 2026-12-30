import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast, useEscClose, confirmModal } from "../lib/ui";
import * as M from "../lib/quoteMath";
import { evalFormula, type FormulaRefs } from "../lib/formula";
import { type ItemK, nextK, autoGrow, chuaDoCao, caretIndexAtPoint, dangGoIME, CHUNG_TU, COT_NOI_BO } from "../lib/gridShared";
import { loaiChungTu, MUC_VAT, thueSuatVat, tienCoThue, nhanThue, VAT_MAC_DINH } from "../../../shared/thue-chi";
import { parseClipboardTSV, cellsToTSV, cellsToHTML, parseLooseNumber, parseLooseDecimal, suyQuyUocSo, parseTheoQuyUoc, khopQuyUoc, giaTriGocTuHtml, quyUocTheoGiaTriGoc, soMoHoNghin, khopCotThanhTien, laPhanTram, chuKhongRaSo, coBoiSo, type QuyUocSo, reconstructExportRows, looksLikeExportPaste, isHeaderRow, headerToRoles, retargetPastedFormulas, shiftFormulaRefs, adjustRefsForRowEdit } from "../lib/clipboard";
import { loadCatalog, searchEntries, dimLabel, fillItemFromEntry, type VenueEntry } from "../lib/venueCatalog";
import { VenuePicker } from "./VenuePicker";
import { AnchoredPanel } from "./AnchoredPanel";
import { insertRows, removeRows, type RowLike } from "../lib/rowEdit";
import { createUndoStack, createImagePool, undoRedoKey } from "../lib/gridUndo";
import type { DaChiTheoRid } from "../lib/daChiHang";
import type { DaChiHang } from "../lib/api";
import { OThanhToan } from "./OThanhToan";
import { XemChungTu, type LoaiChungTu } from "./XemChungTu";
import { doanBoCot } from "../lib/doanBoCot";
import { coNhomNhanHeSo, khoaBatNhom, LY_DO_KHOA_NHOM, TB_TU_BAT_NHOM, TB_TU_TAT_NHOM } from "../lib/khoaThanhTienNhom";
import { type Sel, clampRow, clampCol, nextSel, rectOfSel, arrowStep } from "../lib/gridSelect";
import { soDoDiaChi } from "../lib/soDoDiaChi";
import { congThucTongSheet } from "../lib/congThucTong";

// Lưới Excel DÙNG CHUNG (lưới chính + bảng nội bộ). Bê ĐẦY ĐỦ drawItems + UX công thức Excel:
// head/sub/section/subsection/info + rowspan · công thức =… (badge ƒ) · gom-nghìn-live · CHỌN VÙNG
// (kéo chuột + Shift+Arrow) · THANH CÔNG THỨC fx-bar (đồng bộ 2 chiều, Enter áp) · CHÈN-REF bằng
// bấm/kéo ô khi đang gõ công thức · highlight ô tham chiếu (xanh) · AUTOCOMPLETE hàm (=SU→SUM) ·
// COPY/CUT vùng · Ctrl+D fill · Tab/Arrow/Enter nav · dán Excel khối · undo/redo (Ctrl+Z/Y theo lưới
// đang focus). Mutate items TẠI CHỖ + onChange() (cha vẽ lại tổng). Mỗi instance có undo/sel riêng.

export type GridTableProps = {
  items: ItemK[];
  usesDays: boolean;
  /** Mẫu CINETOUR (`layout.hasShifts`): cột SỐ CA ngay sau Số Ngày (hoặc Số Lượng), Thành Tiền nhân thêm Số Ca — trống
   *  / 0 = ×1 y như Số Ngày. Không khai = mẫu không có cột (mọi lưới cũ không đổi một byte). */
  usesShifts?: boolean;
  showDetail: boolean;
  /** Mẫu TỪNG có cột Chi Tiết (nay ẩn) → sơ đồ địa chỉ ô A1 vẫn chừa 1 cột cho nó, để công thức
   *  đã lưu của báo giá cũ (=F3*E3…) không bị dịch cột. Mặc định = showDetail. */
  addrDetail?: boolean;
  numberSubs: boolean;
  editable: boolean;
  internalNote: boolean;
  approveCol?: boolean;
  canApprove?: boolean;
  /** HÀNG BỊ KHOÁ (bảng Hà Nội — hàng đã duyệt / đã gửi, src/hnDuyetHang.ts): mọi ô của hàng tắt, không xoá được hàng, thanh
   *  fx không ghi vào nó. Các đường sửa nhiều ô (dán, kéo điền, cắt, hoàn tác) do nơi gọi canh thêm (HnTables khôi phục
   *  hàng khoá sau mỗi onChange) — máy chủ là chốt cuối (409 'hang-hn-da-khoa'). */
  khoaHang?: (it: M.Item) => boolean;
  /** Hàng SỬA được nhưng không xoá được (Chi phí HCM: người có quyền duyệt với hàng đã duyệt — xoá thì bỏ tích Duyệt trước). */
  khongXoaHang?: (it: M.Item) => boolean;
  /** Hàng khoá vẫn mở ba cột nội bộ NS · Chứng từ · Lưu kho (người quản lý phần HN — khớp máy chủ `moCotNoiBo`). */
  moCotNoiBoKhiKhoa?: boolean;
  /** Vẽ RIÊNG ô cột DUYỆT (bảng Hà Nội: trạng thái + nút gửi / duyệt / trả, gọi máy chủ ngay) thay cho ô tích mặc định. */
  oDuyet?: (i: number) => React.ReactNode;
  /** Chữ ký của những gì `oDuyet` / `khoaHang` phụ thuộc NGOÀI dữ liệu hàng (quyền, đang gửi…) — đổi là vẽ lại mọi dòng. */
  duyetSig?: string;
  /** Cột THANH TOÁN của bảng nội bộ — CHỈ XEM (2026-10-06): "✓ Đã TT dd/mm/yyyy" + người tích, trạng thái hóa đơn VAT
   *  (components/OThanhToan.tsx); 📎 / 🧾 chỉ MỞ XEM chứng từ hiện tại (XemChungTu). Tích / đưa ảnh / HĐ VAT chỉ ở trang Hóa
   *  đơn đầu vào của kế toán; lưới không ghi gì vào hàng. */
  payCol?: boolean;
  /** Trạng thái ĐÃ CHI hiệu lực theo `rid` (lib/daChiHang — GET /quotes/:id/khoan-chi, tươi theo realtime). Không có
   *  (chưa nạp / nạp lỗi) → đọc cờ lớp phủ máy chủ gắn trên hàng lúc nạp báo giá (`paid`/`paidAt`/`hasPaidProof`). */
  daChi?: DaChiTheoRid | null;
  /** Ba cột CHỈ của bảng nội bộ (Chi phí HCM · Phí khách hàng · Hà Nội) — người dùng yêu cầu 2026-09-25:
   *  NS (chữ tự do như ô ghi chú) · CHỨNG TỪ (VAT / HĐNS / TM) · LƯU KHO (tích chọn). Lưới chính không bật.
   *  Kèm cột CHỈ ĐỌC "TT SAU THUẾ" ngay sau CHỨNG TỪ — thuế suy từ loại chứng từ (shared/thue-chi). */
  cotNoiBo?: boolean;
  /** % VAT của báo giá — chỉ dùng cho cột "TT SAU THUẾ" của hàng chứng từ VAT. Vắng = VAT_MAC_DINH. */
  vatPercent?: number;
  /** Dòng TỔNG TIỀN cuối bảng (Chi phí HCM / Phí khách hàng): cộng MỌI hàng, kể cả hàng chưa duyệt. */
  dongTong?: { tong: number; coThue: number };
  groupSubtotal: boolean;
  onGroupSubtotal?: (v: boolean) => void;
  showImages?: boolean;            // BẬT cột "Hình ảnh" (ảnh mỗi hạng mục, xuất Excel)
  onShowImages?: (v: boolean) => void;
  /** ẨN số Đơn Giá / Thành Tiền ở hàng nhóm + nhóm con (sheet.hideGroupAmounts): chữ TRÙNG MÀU NỀN, số vẫn tính —
   *  Excel/PDF xuất y vậy (src/excel.ts `anSoNhom`). Không truyền `onHideGroupAmounts` thì không có ô tích. */
  hideGroupAmounts?: boolean;
  onHideGroupAmounts?: (v: boolean) => void;
  onChange: () => void;
  fxBar?: boolean;                 // chỉ lưới chính bật thanh công thức
  /** Dòng "Tổng sheet: …" dưới bảng. Tắt khi nơi gọi tự vẽ khối tổng đầy đủ của sheet
   *  (QuoteEditor: Cộng / Discount / Tổng cộng / VAT / Thành tiền) — để khỏi hiện HAI con số
   *  cùng nghĩa cạnh nhau. CỐ Ý không nhận `discount` vào đây: prop đổi theo từng phím gõ sẽ
   *  phá `gridPropsEqual` và vẽ lại cả lưới mỗi ký tự. */
  sheetTotalLine?: boolean;
  clfTheme?: boolean;              // lưới của Colorfull → giữ MÀU CŨ (web theo công ty, khớp Excel)
  /** Số ĐỔI MỖI KHI dữ liệu lưới có thể đã đổi (xem gridPropsEqual). Không khai = luôn vẽ lại. */
  dataVersion?: number;
  /**
   * Ô CHỨA thanh nút "+ Thêm hàng…". Ba trạng thái, cố ý:
   *   · `undefined` → vẽ tại chỗ ngay dưới bảng — hành vi cũ. ExtraTables, AccountHnView, bench
   *     và bài kiểm mức component đều đi đường này nên không đổi một byte nào;
   *   · `null`      → nơi gọi CÓ ô dock nhưng ô đó chưa gắn vào DOM → chưa vẽ, để thanh không
   *     nhấp nháy một khung hình ở chỗ cũ rồi mới nhảy xuống đáy;
   *   · phần tử     → chuyển thanh vào đó bằng portal.
   *
   * Portal KHÔNG phá chốt giữ vùng chọn: `KEEP_SEL` kiểm bằng `target.closest()` — đi cây DOM,
   * không đi cây React — nên chỉ cần class `grid-add-bar` còn nằm trên tổ tiên của các nút.
   */
  dock?: HTMLElement | null;
  /** ẨN HẲN thanh "+ Thêm hàng…" của lưới này. Dùng khi nhiều lưới cùng chia MỘT thanh ở đáy
   *  trang: chỉ lưới ĐANG ĐƯỢC DÙNG mới vẽ thanh, các lưới còn lại im. Xem `onDangDung`. */
  anThanhThem?: boolean;
  /** Người dùng vừa chạm vào lưới này (bấm chuột hoặc Tab vào một ô). Nơi gọi dùng nó để biết
   *  thanh nút ở đáy đang phải phục vụ bảng nào — "bấm vào đâu thì thêm hàng vào đó". */
  onDangDung?: () => void;
};

type Addr = { row: number; field: string; L: string };
/** Cảnh báo gom trong MỘT lượt dán (xem pasteCellVal) — onPaste báo một lần khi dán xong. */
type BaoDan = { moHo: string[]; khongSo: string[]; boiSo: [string, number][] };
/** Ba trường bảng nội bộ của MỘT hàng trong payload chép (x-quanly-grid): [chungTu, luuKho, ns]. Payload
 *  của tab còn chạy bản trước chỉ có hai phần tử — bản đó chỉ gửi khi khối có cột NS, NS đi theo ô. */
type NoiBoHang = [string | null, boolean, (string | null)?];
const NOI_BO_MAC_DINH: NoiBoHang = [null, false, null];
/** Danh tính của hạng mục khi dán một khối KHÔNG mang ba trường nội bộ (Excel ngoài, lưới chính): cùng danh
 *  tính = vẫn hạng mục đó. Bỏ khoảng trắng thừa / xuống dòng, không phân biệt hoa thường hay dấu dựng sẵn / tổ
 *  hợp — danh sách chép lại từ Excel để sửa giá hay lệch đúng mấy thứ đó mà vẫn là một hạng mục. */
const tenHangMuc = (v: unknown) => String(v ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const MULTILINE = new Set(["name", "detail", "notes", "internalNote", "ns"]);
const FN_LIST = ["SUM", "PRODUCT", "AVERAGE", "AVG", "MIN", "MAX", "ROUND", "ROUNDUP", "ROUNDDOWN", "INT", "ABS", "CEILING", "FLOOR"];
const REF_COLORS = ["#1f7a3d", "#15803d", "#2e7d32", "#4d7c0f", "#0b7a4b", "#3d8b37"];
/** Tô / gỡ MỘT ô được công thức trỏ tới (tham chiếu thứ `ci` → màu REF_COLORS[ci]). Xuất ra để khối tổng của màn soạn
 *  (CongThucTong) tô ô góp vào tổng bằng đúng lớp + màu này — không có kiểu tô thứ hai. */
export function toORef(td: HTMLElement, ci: number) { td.classList.add("cell-ref-active"); td.style.setProperty("--ref-color", REF_COLORS[ci % REF_COLORS.length]); }
export function goORef(td: HTMLElement) { td.classList.remove("cell-ref-active"); td.style.removeProperty("--ref-color"); }
// Bấm vào những vùng này KHÔNG được coi là "rời lưới" → GIỮ vùng chọn.
// .grid-add-bar (nút + Thêm hàng/nhóm/Nhóm con/Dòng thông tin/Chèn từ rạp) và modal chèn từ rạp đều
// chèn NGAY DƯỚI hàng đang chọn; xoá selection ngay lúc pointerdown làm hàng mới rơi xuống cuối bảng.
const KEEP_SEL = ".excel-table, .tbl-scroll, .fx-bar, .vs-auto, .fx-auto, .grid-add-bar, .modal, .modal-backdrop";

// Hàng NHÓM/NHÓM CON có ô TÍNH (đơn giá, số lượng…) — không có <input data-f> để bám vào, phải dò
// theo CLASS cột. Nhờ vậy vùng chọn kéo qua nhóm vẫn liền mạch và công thức nhóm cha =SUM(F2,F5)
// sáng được ô đơn giá của các nhóm con.
const CALC_COL_CLASS: Record<string, string> = { unitPrice: ".col-price", quantity: ".col-qty", days: ".col-qty", shifts: ".col-qty", name: ".col-hangmuc", detail: ".col-detail", unit: ".col-dvt", notes: ".col-notes" };

/** Dò <td> của một cột TRONG MỘT HÀNG đã biết — tách khỏi tdOf để tô vùng khỏi phải tìm lại hàng. */
export function tdIn(tr: Element | null | undefined, field: string): HTMLElement | null {
  if (!tr) return null;
  if (field === "_amount") return tr.querySelector(".col-amount");
  if (field === "_stt") return tr.querySelector(".col-stt");
  const inp = tr.querySelector(`[data-f="${field}"]`);
  if (inp) return inp.closest("td") as HTMLElement;
  const cls = CALC_COL_CLASS[field];
  return cls ? (tr.querySelector(cls) as HTMLElement | null) : null;
}

/** Chỉ mục hàng, dựng bằng ĐÚNG MỘT lượt quét bảng. */
export function rowIndexOf(tb: ParentNode): Map<number, Element> {
  const idx = new Map<number, Element>();
  tb.querySelectorAll("tr[data-row]").forEach((tr) => { const n = Number(tr.getAttribute("data-row")); if (Number.isFinite(n)) idx.set(n, tr); });
  return idx;
}

// Tô 1 class lên hình chữ nhật ô. Trước đây mỗi ô tự gọi querySelector('tr[data-row=N]') trên cả
// <tbody> → tô vùng R×C tốn R×C lượt quét tuyến tính, tức O(hàng²): Ctrl+A ở sheet 1000 dòng (hoặc
// mỗi mouseover khi kéo chọn) làm lưới khựng thấy rõ. Tra hàng bằng Map thì chi phí về tuyến tính.
export function paintRectWith(idx: Map<number, Element>, r0: number, r1: number, c0: number, c1: number, fieldAt: (c: number) => string, apply: (td: HTMLElement) => void) {
  for (let r = r0; r <= r1; r++) {
    const tr = idx.get(r); if (!tr) continue;
    for (let c = c0; c <= c1; c++) { const td = tdIn(tr, fieldAt(c)); if (td) apply(td); }
  }
}

export function paintRect(idx: Map<number, Element>, r0: number, r1: number, c0: number, c1: number, fieldAt: (c: number) => string, cls: string) {
  paintRectWith(idx, r0, r1, c0, c1, fieldAt, (td) => td.classList.add(cls));
}

export type RefRect = { r0: number; r1: number; c0: number; c1: number };

// Các Ô/VÙNG mà một công thức tham chiếu tới, THEO THỨ TỰ dải-trước-ô-đơn — thứ tự này quyết định
// màu highlight (REF_COLORS) nên phải giữ nguyên. Tách khỏi component (không đụng DOM) để kiểm
// được ngoài trình duyệt: web/ không có jsdom.
export function refRectsOfFormula(
  text: string,
  parse: (a: string) => { row: number; f: string; L: string } | null,
  colOf: (L: string) => number,
): RefRect[] {
  const out: RefRect[] = [];
  if (!text || !String(text).trim().startsWith("=")) return out;
  const body = String(text).replace(/^=/, "");
  const rangeRe = /([A-Za-z]+\d+)\s*:\s*([A-Za-z]+\d+)/g; let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(body))) {
    const a = parse(m[1]), b = parse(m[2]); if (!a || !b) continue;
    const ca = colOf(a.L), cb = colOf(b.L);
    out.push({ r0: Math.min(a.row, b.row), r1: Math.max(a.row, b.row), c0: Math.min(ca, cb), c1: Math.max(ca, cb) });
  }
  // Ô nằm TRONG dải đã xử lý ở trên → xoá khỏi chuỗi (thay bằng khoảng trắng, giữ nguyên độ dài)
  // để vòng dò ô đơn không đếm lại.
  const noRanges = body.replace(rangeRe, (mm) => " ".repeat(mm.length));
  const singleRe = /(?<![A-Za-z0-9_.])([A-Za-z]+\d+)/g;
  while ((m = singleRe.exec(noRanges))) { const p = parse(m[1]); if (p) { const c = colOf(p.L); out.push({ r0: p.row, r1: p.row, c0: c, c1: c }); } }
  return out;
}

// Nguồn ảnh CHỈ được là data-URL ảnh base64 — khớp TOÀN CHUỖI đúng như server (src/validators.ts
// customerLogo/images và src/quoteUtils.ts). Kiểm tiền tố sẽ cho chuỗi kiểu
// `data:image/png;base64,AAA"><a …>` đi lọt, và chuỗi đó thoát khỏi src="" ở bất cứ chỗ nào sau
// này nội suy nó vào HTML (Excel/PDF). Ảnh không hợp lệ → chuỗi rỗng, trình duyệt không tải gì.
const RE_ANH_HOP_LE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;

// NHỚ KẾT QUẢ theo CHÍNH chuỗi ảnh. Ảnh trong lưới là data-URL base64 vài trăm KB tới ~2MB, và
// regex neo cả chuỗi phải quét TOÀN BỘ chuỗi đó. `imagesCell` chạy lại ở MỌI lần render lưới (mỗi
// phím gõ ở ô meta, mỗi lần kéo chọn vùng), nhân với số ảnh của mọi hàng — tức đúng loại chi phí
// mà lượt vá `paintSel` vừa dọn đi, nay lại mọc lại ở ngay bên cạnh. Đo thô: 20 ảnh × 1,5MB là
// ~30MB ký tự phải quét cho MỖI lần render.
//
// WeakRef không dùng được vì khoá là chuỗi. Dùng Map có TRẦN: ảnh cũ rơi ra khỏi bộ nhớ tạm thì
// chỉ tốn lại một lượt quét, không rò bộ nhớ theo phiên làm việc.
const NHO_ANH = new Map<string, string>();
const NHO_ANH_MAX = 256;

export function safeImgSrc(s: string | null | undefined): string {
  if (typeof s !== "string" || !s) return "";
  const da = NHO_ANH.get(s);
  if (da !== undefined) return da;
  const kq = RE_ANH_HOP_LE.test(s) ? s : "";
  // Quá trần thì bỏ mục CŨ NHẤT (Map giữ thứ tự chèn) — đủ cho một lưới đang mở, không phình mãi.
  if (NHO_ANH.size >= NHO_ANH_MAX) NHO_ANH.delete(NHO_ANH.keys().next().value as string);
  NHO_ANH.set(s, kq);
  return kq;
}

// Bỏ qua lượt vẽ nào? Lưới vẽ lại TỪNG hàng (items.map, không cửa sổ hoá) nên một lượt vẽ thừa ở
// sheet 1000 dòng là hàng chục ms chặn luồng chính. Cha (QuoteEditor) render lại theo TỪNG PHÍM gõ
// ở ô Ngày báo giá / VAT / Giảm giá / Tên sheet — những ô KHÔNG đổi gì trong lưới.
//
// Quy tắc (an toàn theo hướng "quên thì như cũ"):
//   · nơi gọi KHÔNG khai `dataVersion` → trả false, tức VẼ LẠI y như trước khi có memo
//     (ExtraTables, AccountHnView, bench.tsx đang ở diện này);
//   · `dataVersion` lệch → vẽ lại (cha tăng số này ở MỌI đường có thể đụng tới `items`);
//   · bất kỳ prop GIÁ TRỊ nào lệch → vẽ lại, kể cả prop thêm sau này (duyệt khoá của CẢ HAI bên,
//     nên thiếu/thừa khoá cũng bắt vẽ lại);
//   · chỉ prop HÀM được bỏ qua khi so — chúng là arrow tạo mới mỗi lần cha render. An toàn vì mọi
//     closure ấy chỉ bắt `activeSheet`/`mark`/`redraw`, mà `activeSheet` đổi thì `items` đổi theo
//     (hoặc `key` đổi → remount).
export function gridPropsEqual(a: GridTableProps, b: GridTableProps): boolean {
  if (a.dataVersion == null || b.dataVersion == null) return false;
  const ra = a as unknown as Record<string, unknown>, rb = b as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    const va = ra[k], vb = rb[k];
    if (typeof va === "function" && typeof vb === "function") continue;
    if (va !== vb) return false;
  }
  return true;
}

/** Style cố định dùng chung — object nội tuyến mới mỗi lần vẽ cũng khiến React so lại ô. */
const AN_O = { display: "none" } as const;

/** Ảnh trong một lần dán (ClipboardEvent.clipboardData). Chrome/Edge đưa ảnh chụp màn hình và ảnh
 *  "Sao chép hình ảnh" ở `items` (kind "file", type image/*); một số trình duyệt chỉ có ở `files`.
 *  Cùng một ảnh thường có mặt ở CẢ HAI → lấy `items` trước, rỗng mới xét `files`, để không dán đôi. */
export function anhTrongClipboard(dt: Pick<DataTransfer, "items" | "files"> | null | undefined): File[] {
  if (!dt) return [];
  const out: File[] = [];
  for (const it of Array.from(dt.items || [])) {
    if (it.kind !== "file" || !it.type.startsWith("image/")) continue;
    const f = it.getAsFile(); if (f) out.push(f);
  }
  if (out.length) return out;
  return Array.from(dt.files || []).filter((f) => f.type.startsWith("image/"));
}

/** Hai số chỉ khác nhau do sai số dấu phẩy động (≤ 1 phần tỉ) — coi là cùng một số. Số trong báo giá
 *  lưu tối đa 4 số lẻ, nên một thay đổi thật không bao giờ nhỏ tới mức này. */
const chiLechDauPhayDong = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * MỘT DÒNG LƯỚI CÓ GHI NHỚ. React 19 luôn ghi lại name/type/defaultValue của MỌI <input>/<textarea>
 * được vẽ lại, kể cả khi không prop nào đổi — nên cách duy nhất để lưới dài không ì là KHÔNG vẽ lại
 * dòng không đổi. `sig` gom mọi thứ dòng hiển thị (dữ liệu hạng mục + số thứ tự + tổng nhóm + cấu
 * hình cột); trùng thì React bỏ qua cả dòng. `ve` chỉ được gọi khi thật sự vẽ. Mọi nút/ô trong dòng
 * đi qua hàm xử lý CỐ ĐỊNH (xuLyO / xuLyBam → xuLyRef) nên dòng bị bỏ qua vẫn gọi đúng hàm mới nhất.
 */
const DongNho = memo(function DongNho({ ve }: { sig: string; ve: () => ReactNode }) { return <>{ve()}</>; }, (a, b) => a.sig === b.sig);

/* ── MÃ CẮT DUY NHẤT TRÊN CẢ TRANG (soát toàn diện L20) ──────────────────────────────────────
   `token` chép là bộ đếm RIÊNG của từng lưới (bắt đầu từ 0), nên token của lưới khác có thể trùng
   token cắt đang chờ của lưới này — dán khối của lưới kia lại xoá vùng cắt của lưới này. Cắt thì cấp
   thêm `catId` duy nhất; chỉ khối mang ĐÚNG catId đang chờ mới là di chuyển. CAT_DA_XONG nhớ các lần
   cắt đã dán xong (di chuyển rồi) để dán lại lần nữa không bị báo nhầm "nguồn vẫn giữ nguyên". */
let demCat = 0;
const CAT_DA_XONG = new Set<string>();

function GridTableInner(props: GridTableProps) {
  const { khoaHang, khongXoaHang, moCotNoiBoKhiKhoa, oDuyet, duyetSig } = props;
  const { items, usesDays, usesShifts = false, showDetail, addrDetail, numberSubs, editable, internalNote, approveCol, canApprove, payCol, daChi, cotNoiBo, groupSubtotal, onGroupSubtotal, showImages, onShowImages, hideGroupAmounts = false, onHideGroupAmounts, onChange, fxBar, clfTheme, dock, sheetTotalLine, anThanhThem, onDangDung, vatPercent = VAT_MAC_DINH, dongTong } = props;
  const keepDetailSlot = addrDetail ?? showDetail;   // chừa chỗ trong sơ đồ địa chỉ ô (xem prop)
  const idLyDoKhoaNhom = useId();   // nối ô tích "Thành Tiền nhóm" với dòng giải thích khi bị khoá (nhiều lưới/trang → id riêng)
  // Ngăn xếp undo/redo RIÊNG của lưới này (xem web/src/lib/gridUndo.ts — phần thuần, có bài kiểm).
  const histRef = useRef(createUndoStack());
  const khoAnhRef = useRef(createImagePool());   // GRID-09: mốc undo giữ MÃ ảnh, không chép lại base64
  const focusRef = useRef<{ i: number; f: string } | null>(null);
  const focusPend = useRef<{ i: number; f: string; dongBo?: boolean } | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const selRef = useRef<Sel | null>(null);
  const clearOutsideRef = useRef<() => void>(() => {});
  const navigatingRef = useRef(false);
  const pickingRef = useRef(false);
  // CHẾ ĐỘ Ô — đủ 3 chế độ như Excel thật:
  //   READY (editing=false): ô được CHỌN, khóa readOnly — mũi tên đi ô khác, Ctrl+C copy cả ô,
  //     GÕ LÀ ĐÈ (type-to-replace: nội dung cũ thay bằng ký tự vừa gõ — đúng nếp Excel).
  //   ENTER (editing=true, mode="enter"): đang gõ đè — mũi tên CHỐT nội dung + đi ô kế.
  //   EDIT  (editing=true, mode="edit", vào bằng nhấp đúp/F2): sửa trong chữ — mũi tên chạy
  //     trong chữ, KHÔNG rời ô; F2 bấm lại luân phiên EDIT ↔ ENTER (như Excel).
  const editingRef = useRef(false);
  const editModeRef = useRef<"enter" | "edit" | null>(null);   // null khi READY
  // CẮT kiểu Excel: Ctrl+X chỉ ĐÁNH DẤU vùng nguồn (viền nét đứt) — dữ liệu chỉ bị xoá khi DÁN
  // xong (di chuyển), Esc thì huỷ. Không như cut của trình soạn thảo (xoá ngay).
  // keys: `_k` của từng hàng nguồn — finishCutMove tìm lại hàng theo khoá, không theo chỉ số (L7).
  const cutPendingRef = useRef<{ token: number; r0: number; c0: number; r1: number; c1: number; images?: boolean; noiBo?: boolean; keys?: (number | undefined)[]; catId?: string } | null>(null);
  // Point-mode BÀN PHÍM: đang gõ công thức, ký tự trước con trỏ là toán tử → mũi tên CHỌN Ô THAM
  // CHIẾU (=  ↑ → "=H3", Shift+mũi tên kéo thành vùng "=H3:H5") — đúng thao tác gõ công thức Excel.
  const kbRefRef = useRef<{ el: HTMLInputElement | HTMLTextAreaElement; base: string; after: string; start: { row: number; col: number }; cur: { row: number; col: number }; fresh: boolean } | null>(null);
  // Ô đang trong MỘT phiên gõ (đã ghi mốc undo). Gõ 10 ký tự vào cùng ô chỉ sinh 1 mốc → Ctrl+Z
  // lùi cả ô như Excel, không phải bấm 10 lần. Xoá khi rời ô (onGridBlur) để lần vào sau ghi mốc mới.
  const editUndoRef = useRef<{ i: number; f: string } | null>(null);
  // Thiết bị cảm ứng: giữ hành vi gõ trực tiếp (không ép chọn-cả-ô) để bàn phím ảo hoạt động bình thường.
  const coarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  // Nhãn phím lệnh theo máy: macOS ⌘ · Windows/Linux Ctrl (mọi phím tắt nhận CẢ HAI).
  const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";
  const copyBufRef = useRef<{ tsv: string; token: number; kinds?: string[]; labels?: string[]; c0?: number; r0?: number } | null>(null);
  const copyTokenRef = useRef(0);
  const autoRef = useRef<{ input: HTMLInputElement | HTMLTextAreaElement; items: string[]; idx: number } | null>(null);
  const fxAddrRef = useRef<HTMLSpanElement | null>(null);
  const fxInputRef = useRef<HTMLInputElement | null>(null);
  const statRef = useRef<HTMLDivElement | null>(null);
  const softRef = useRef(0);
  // Hàng có ô Thành Tiền vừa bị onNumInput GHI THẲNG vào DOM (ngoài tầm React). Lượt vẽ kế tiếp
  // kéo lại theo model — xem effect đồng bộ ô (soát toàn diện L3).
  const amtTayRef = useRef(new Set<number>());
  // Gõ vào ô CHỮ (Hạng Mục / Chi Tiết / Ghi Chú) không làm đổi tiền, số thứ tự hay cấu trúc nhóm —
  // model đã được ghi ngay ở onInput, chỉ việc VẼ LẠI là hoãn được. Lưới báo giá thật có ~560 ô
  // nhập; vẽ lại toàn bộ sau mỗi ký tự tốn ~30ms nên gõ nhanh là thấy khựng. Gộp lại còn 1 lần
  // mỗi 180ms. Ô SỐ vẫn gọi onChange NGAY vì tổng tiền phải nhảy theo.
  const softNeedRecompute = useRef(false);
  const skipCellSync = useRef(false);   // lần render tới do GÕ → khỏi quét lại toàn bộ ô
  const onChangeSoft = (recompute = false) => {
    if (recompute) softNeedRecompute.current = true;
    if (softRef.current) return;
    softRef.current = window.setTimeout(() => {
      softRef.current = 0;
      // Có tính lại công thức thì giá trị nhiều ô có thể đổi → phải quét. Chỉ gõ chữ thì không.
      if (softNeedRecompute.current) { softNeedRecompute.current = false; recomputeAll(); }
      else skipCellSync.current = true;
      onChange();
    }, 180);
  };
  const flushSoft = () => {
    if (!softRef.current) return;
    clearTimeout(softRef.current); softRef.current = 0;
    if (softNeedRecompute.current) { softNeedRecompute.current = false; recomputeAll(); }
    onChange();
  };
  const dblFromLockedRef = useRef(false);   // nhấp đúp vào ô CHƯA sửa → chỉ đặt con trỏ, không bôi từ
  const scrollRef = useRef<HTMLDivElement | null>(null);   // vùng cuộn bao lưới — mốc đo bề ngang
  const [wrapW, setWrapW] = useState(0);                   // bề ngang vùng chứa (0 = chưa đo)
  const [imgVer, setImgVer] = useState(0);   // ép vẽ lại khi thêm/xoá ảnh (input không kiểm soát vẫn giữ nguyên)
  // Gợi ý kích thước theo rạp: dropdown dưới ô Hạng Mục + modal "Chèn từ rạp".
  type Sug = { i: number; el: HTMLTextAreaElement; items: VenueEntry[]; idx: number; rect: { left: number; top: number; width: number } };
  const [sug, setSug] = useState<Sug | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Bảng phím tắt ⌨️ — nằm trong thanh đáy, mà thanh đó ở màn thấp/hẹp là khung cuộn nên cắt
  // mất phần bung ra ngoài. Điều khiển bằng state rồi render qua AnchoredPanel (portal ra <body>).
  const keysRef = useRef<HTMLDetailsElement>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  // Ảnh đang xem lớn. Phải xem TRONG app: ảnh của lưới luôn là data-URL (fileToImg nén bằng canvas)
  // mà trình duyệt CHẶN điều hướng cấp cao nhất tới data:, nên window.open chỉ mở ra tab trắng.
  const [zoom, setZoom] = useState<string | null>(null);
  // Hộp xem chứng từ của cột Thanh toán (📎 ảnh ủy nhiệm chi / 🧾 hóa đơn VAT) — rid + loại + tên hàng lúc bấm.
  const [xemCt, setXemCt] = useState<{ rid: string; loai: LoaiChungTu; ten: string } | null>(null);
  const dongXemCt = useCallback(() => setXemCt(null), []);
  useEscClose(() => setZoom(null), zoom != null);

  // "_stt" nằm trong vùng CHỌN được (kéo/quét/Ctrl+A/Shift+mũi tên/copy) nhưng KHÔNG nhập được —
  // nó là ô tính (số thứ tự, nhãn nhóm A/B/1/2). Có nó trong vùng chọn thì copy nguyên hàng mới
  // mang theo được "hàng này là nhóm hay mục", dán xuống dựng lại đúng cấu trúc.
  // LƯU Ý: FIELDS chỉ là danh sách cột ĐIỀU HƯỚNG, hoàn toàn tách khỏi ADDR (sơ đồ chữ cái cột) —
  // thêm cột ở đây KHÔNG dịch chữ cái nào nên công thức đã lưu của báo giá cũ vẫn trỏ đúng.
  const FIELDS = (["_stt", "name", showDetail ? "detail" : null, "unit", "quantity", usesShifts ? "shifts" : null, usesDays ? "days" : null, "unitPrice", "notes", internalNote ? "internalNote" : null, cotNoiBo ? "ns" : null].filter(Boolean)) as string[];
  const RO_FIELDS = new Set(["_stt", "_amount"]);   // chọn/copy được, cấm ghi vào model
  const DATA_FIELD_COUNT = FIELDS.length - 1;       // số cột DỮ LIỆU (không tính _stt) — cho nhận dạng khối dán
  const NUMERIC = new Set(["quantity", "unitPrice", "days", "shifts"]);
  // Khối (danh sách trường) đang mang "CÁI HẠNG MỤC" — cột Hạng Mục ĐI KÈM ít nhất một cột tiền (SL / Số
  // ngày / Đơn giá): chép / cắt khối đó là chuyển cả dòng chi phí sang chỗ khác. Ba trường bảng nội bộ
  // (NS · CHỨNG TỪ · LƯU KHO) mô tả chính dòng chi phí ấy (ai ứng, hoá đơn gì, có vào kho không) nên đi
  // theo nó. Chỉ tên (± Chi tiết / ĐVT) là đang sửa CHỮ — như chép riêng cột tên, không đụng ba trường.
  const laKhoiHangMuc = (fs: readonly string[] | undefined) => !!fs?.includes("name") && fs.some((f) => NUMERIC.has(f));
  const fmtField = (i: number, f: string, v: unknown) => M.fmtNumCell(v as number, f === "quantity" && !!items[i]?.quantityExact);
  // MỐC UNDO = 1 ký tự cờ + JSON của items. Cờ là ô "Thành Tiền nhóm" LÚC CHỤP ("1" bật / "0" tắt): nó không
  // nằm trong `items` nên trước đây Ctrl+Z / Esc / xoá-rồi-hoàn-tác trả nhóm SL ≠ 1 về mà cờ đứng nguyên (hoặc
  // bị đoán lại) — báo giá cũ "tắt + SL 3" bị bật + khoá hộ mà không lùi được (xem restore / khoiPhucCoVeMoc).
  // Đọc qua ref vì mốc có thể được chụp từ bộ xử lý của lượt vẽ cũ.
  const coNhomRef = useRef(groupSubtotal);
  coNhomRef.current = groupSubtotal;
  const snap = () => (coNhomRef.current ? "1" : "0") + khoAnhRef.current.snap(items);
  const pushUndo = () => { histRef.current.mark(snap()); };
  // Ghi mốc undo cho ô đang gõ — CHỈ ở ký tự đầu của phiên, và PHẢI gọi TRƯỚC khi ghi giá trị mới
  // vào items (onNumInput ghi thẳng vào model mỗi lần gõ, chụp sau là dính luôn số mới).
  const markEditUndo = (i: number, f: string) => {
    const m = editUndoRef.current;
    if (m && m.i === i && m.f === f) return;
    pushUndo(); editUndoRef.current = { i, f };
    cancelCut();   // gõ vào bảng = Excel bỏ chế độ cắt; dán sau đó chỉ CHÉP, không xoá nội dung vừa gõ (L7)
  };
  // Mốc hoàn tác của MỘT thao tác sửa bảng không qua gõ (ô chọn CHỨNG TỪ, ô tích LƯU KHO / DUYỆT, Delete,
  // Ctrl+D / Ctrl+R, thêm / xoá ảnh) — và như gõ (markEditUndo), sửa bảng là huỷ chế độ cắt đang chờ. Payload
  // cắt chốt nội dung LÚC Ctrl+X; để cắt sống qua lần sửa thì dán xong finishCutMove xoá hàng nguồn còn đích
  // nhận bản chụp CŨ: cắt Backdrop, đổi chứng từ của nó sang HĐNS rồi dán → HĐNS mất hẳn, không một lời báo
  // (soát vòng 2). Huỷ thì dán sau đó chỉ CHÉP (onPaste báo rõ), nguồn giữ đúng thứ vừa sửa.
  const ghiSua = () => { pushUndo(); cancelCut(); };
  // Hàng KHOÁ (xem prop khoaHang) — sửa được ô thường / ô nội bộ của hàng i không.
  const khoaI = (i: number) => !!khoaHang && !!items[i] && khoaHang(items[i]);
  const chanXoaI = (i: number) => khoaI(i) || (!!khongXoaHang && !!items[i] && khongXoaHang(items[i]));
  const suaO = (i: number) => editable && !khoaI(i);
  const suaNoiBo = (i: number) => editable && (!khoaI(i) || !!moCotNoiBoKhiKhoa);
  /** Ô (i, f) đã có GÕ trong phiên này chưa — mốc undo của phiên chỉ đặt ở ký tự đầu (markEditUndo). */
  const daGoO = (i: number, f: string) => { const m = editUndoRef.current; return !!m && m.i === i && m.f === f; };
  // dongBo: thao tác vừa GHI ĐÈ model hàng loạt (dán khối / dựng lại) — lượt vẽ kế tiếp kéo ô đang giữ
  // tiêu điểm về model TRƯỚC khi dời tiêu điểm (xem effect đồng bộ ô, soát toàn diện L6).
  const focusCell = (i: number, f: string, preserveSelection = false, dongBo = false) => {
    if (!preserveSelection) selRef.current = { anchor: { row: i, field: f }, focus: { row: i, field: f } };
    editingRef.current = false;
    editModeRef.current = null;
    focusPend.current = { i, f, dongBo };
  };

  const rk = M.computeRowKinds(items);

  /* ── TỔNG THEO NHÓM, TÍNH TƯƠI MỖI LẦN HỎI ────────────────────────────────────────────────
     Nhóm con = Σ mục con. Bản BANNER (numberSubs): nhóm CHA = Σ TẤT CẢ mục con (cuộn qua các nhóm
     con) → "đơn giá hàng cha = tổng hàng con". Mẫu khác giữ cũ (nhóm con tổng riêng).

     Vì sao là HÀM chứ không phải hằng dựng một lần lúc render: `recomputeAll()` chạy tối đa 8 lượt
     và MỖI lượt sửa `items` tại chỗ. Dùng ảnh chụp lúc render thì lượt 2 trở đi đọc phải tổng CŨ —
     công thức trỏ vào nhóm sẽ trễ đúng một lượt, và trong nhiều ca thì không bao giờ đuổi kịp.

     `chuCua` / `chuConCua` = hàng nhóm (cha / con) đang chứa hàng i, dùng để bắt VÒNG LẶP: một mục
     nằm TRONG nhóm X mà trỏ vào tổng của chính nhóm X thì tổng ấy phụ thuộc ngược lại vào nó. */
  type TongNhom = { tong: Record<number, number>; chuCua: number[]; chuConCua: number[] };
  const tinhTongNhom = (): TongNhom => {
    const tong: Record<number, number> = {};
    const chuCua: number[] = new Array(items.length).fill(-1);
    const chuConCua: number[] = new Array(items.length).fill(-1);
    let curSection = -1, curSub = -1;
    for (let i = 0; i < items.length; i++) {
      if (rk[i] === "section") {
        if (items[i].kind === "subsection") { curSub = i; tong[i] = 0; }
        else { curSection = i; curSub = -1; tong[i] = 0; }
        chuCua[i] = items[i].kind === "subsection" ? curSection : -1;
      } else if (rk[i] === "head" || rk[i] === "sub") {
        chuCua[i] = curSection; chuConCua[i] = curSub;
        const amt = M.lineAmount(items[i], usesDays, usesShifts);
        const parent = curSub >= 0 ? curSub : curSection;
        if (parent >= 0) tong[parent] += amt;
        if (numberSubs && curSub >= 0 && curSection >= 0) tong[curSection] += amt;   // banner: dồn lên nhóm cha
      } else {
        chuCua[i] = curSection; chuConCua[i] = curSub;
      }
    }
    return { tong, chuCua, chuConCua };
  };

  /** Bật khi lượt eval vừa rồi gặp tham chiếu vòng. Đọc & dọn ngay sau mỗi `evalFormula`. */
  const fxVongRef = useRef(false);

  /* ── HAI CỜ ĐỎ, HAI VÒNG ĐỜI (soát toàn diện L8) ──────────────────────────────────────────
     `_fxWarn` — THAM CHIẾU HỎNG / CHƯA DỊCH ĐƯỢC: dán hay Ctrl+D dịch ra ngoài bảng, xoá hàng bị trỏ
       tới (rowEdit), khối Excel không dịch được (retargetPastedFormulas). Công thức gốc giữ nguyên
       nhưng KHÔNG còn trỏ đúng chỗ — tính lại cũng không làm nó đúng ra, nên cờ chỉ gỡ khi người
       dùng tự sửa ô (commitCell) hoặc ô bị ghi đè (boCoO). Chỉ ĐI QUA ô (mũi tên, Enter, Tab, bấm
       chuột) hay Esc huỷ phiên gõ không tính là sửa — xem giuCoHong.
     `_fxLoi`  — VÒNG LẶP / KHÔNG TÍNH ĐƯỢC: suy ra từ chính lượt eval, nên mỗi lượt tính lại tự bật/
       tắt (ghiCoVong, datCoVong).
     Bản cũ dùng CHUNG `_fxWarn` cho cả hai: recomputeAll chạy ngay sau mọi đường bật cờ #REF và gỡ
     nó vì công thức gốc vẫn tính ra số (trỏ sang hàng khác, hay cột không có thì cellNum trả 0) →
     ô không đỏ, số sai được lưu im lặng. Với người dùng cả hai cùng nghĩa "ô này cần sửa tay" nên
     vẫn tô cùng một màu (fcls). */
  type CoDo = { _fxWarn?: Record<string, boolean>; _fxLoi?: Record<string, boolean> };
  /** Ghi/xoá cờ LỖI TÍNH theo kết quả cờ vòng lặp của lượt eval vừa xong. KHÔNG đụng `_fxWarn`. */
  const ghiCoVong = (i: number, f: string) => {
    const it = items[i] as Record<string, unknown> & CoDo;
    if (fxVongRef.current) { (it._fxLoi || (it._fxLoi = {}))[f] = true; return; }
    if (it._fxLoi?.[f]) { delete it._fxLoi[f]; if (!Object.keys(it._fxLoi).length) delete it._fxLoi; }
  };
  /** Ô bị ghi đè NỘI DUNG MỚI (sửa tay, dán, Ctrl+D/R, xoá vùng, cắt đi) → bỏ cả hai cờ đỏ cũ của
   *  ô đó; nơi gọi tự bật lại nếu nội dung mới cũng hỏng. Không bỏ ở đây thì cờ #REF — nay không
   *  còn bị recomputeAll gỡ — sẽ kẹt đỏ trên một ô đã được thay bằng công thức/số đúng. */
  const boCoO = (it: Record<string, unknown>, f: string) => {
    for (const k of ["_fxWarn", "_fxLoi"] as const) {
      const m = it[k] as Record<string, boolean> | undefined;
      if (m?.[f]) { delete m[f]; if (!Object.keys(m).length) delete it[k]; }
    }
  };
  const coThamChieuHong = (it: unknown, f: string) => !!(it as CoDo)._fxWarn?.[f];
  /** Mốc Esc của Ô ĐỎ, ghi cạnh escVal lúc vào ô (onGridFocus) và sau khi lùi/tiến (syncActiveCell).
   *  escSo — SỐ lúc vào ô (tham chiếu hỏng `_fxWarn` hoặc lỗi tính `_fxLoi`). Gõ công thức thì onNumInput
   *    ghi số live vào model; Esc huỷ phiên phải trả lại số này — tính lại công thức gốc là ăn số của
   *    hàng khác (L8), hay ra null → 0 với công thức đã lưu nay không tính được.
   *  escLoi — ô mang cờ LỖI TÍNH lúc vào ô. Phím gõ đầu tiên gỡ `_fxLoi` (ghiCoVong) mà recomputeAll lại
   *    miễn ô đang gõ, nên cả phiên không ai bật lại cờ; Esc phải tự trả (soát toàn diện đợt 4). */
  const nhoMocEscDo = (el: HTMLInputElement | HTMLTextAreaElement, i: number, f: string) => {
    const c = items[i] as CoDo | undefined;
    if (c && (c._fxWarn?.[f] || c._fxLoi?.[f])) el.dataset.escSo = JSON.stringify((items[i] as Record<string, unknown>)[f] ?? null); else delete el.dataset.escSo;
    if (c?._fxLoi?.[f]) el.dataset.escLoi = "1"; else delete el.dataset.escLoi;
  };

  // ── A1 addressing + công thức ───────────────────────────────────────────────
  // Sơ đồ chữ cái cột sống ở lib/soDoDiaChi — khối tổng của màn soạn (CongThucTong) viết công thức bằng CHÍNH sơ đồ này.
  const ADDR = soDoDiaChi({ giuChiTiet: keepDetailSlot, usesDays, usesShifts, internalNote, cotNoiBo: !!cotNoiBo });
  const colByL: Record<string, { f: string }> = {}; ADDR.forEach((c) => { colByL[c.L] = c; });
  const idxOfL = (L: string) => ADDR.findIndex((c) => c.L === L);
  const letterOf = (f: string) => ADDR.find((c) => c.f === f)?.L || "";
  const addrIdxOfField = (f: string) => ADDR.findIndex((c) => c.f === f);   // vị trí cột trong SƠ ĐỒ ĐỊA CHỈ (A,B,C…)
  const addrOf = (row: number, field: string) => { const L = letterOf(field); return L ? L + (row + 1) : ""; };
  // Nhận cả dạng khoá tuyệt đối "$E$3" — $ không đổi ô được trỏ tới, nó chỉ có nghĩa lúc copy/dán.
  const parseAddr = (a: string) => { const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(a.trim()); if (!m) return null; const L = m[1].toUpperCase(); const col = colByL[L]; if (!col) return null; const row = parseInt(m[2], 10) - 1; if (row < 0 || row >= items.length) return null; return { row, f: col.f, L }; };
  /* ── TRỎ VÀO HÀNG NHÓM PHẢI RA ĐÚNG SỐ ĐANG HIỆN ──────────────────────────────────────────
     Hàng nhóm KHÔNG để trống hai cột tiền: cột ĐƠN GIÁ hiện tổng của nhóm, cột THÀNH TIỀN hiện
     tổng ấy nhân hệ số nhóm (khi bật "nhân tổng con"). Nhưng bản cũ trả thẳng 0 cho mọi hàng nhóm,
     nên `=G3*20%` trỏ vào một nhóm ra 0 — IM LẶNG, không dấu hiệu gì.

     Đã thấy trên production: báo giá #41, "Phí vận chuyển lắp đặt, tháo dở" giữ công thức
     `{"unitPrice": "=G3*20%"}` và đơn giá nằm im ở 0. Người dùng báo đúng triệu chứng đó.

     `info` vẫn là 0: hàng ghi chú không hiện số nào cả, nên 0 mới là số trung thực.

     VÒNG LẶP: mục nằm TRONG nhóm X mà trỏ vào tổng của X thì tổng ấy lại phụ thuộc vào chính nó
     (Excel báo "circular reference"). Ở đây không bịa số: bật cờ để ô tô ĐỎ, trả 0 cho khỏi dao
     động qua 8 lượt của `recomputeAll`. Muốn cộng phần còn lại thì dùng dải, vd `=SUM(G4:G11)*20%`. */
  const cellNum = (a: string, hangGoi = -1, tn?: TongNhom): number => { const p = parseAddr(a); if (!p) return 0; const it = items[p.row] as Record<string, unknown>; if (!it) return 0;
    const laNhom = items[p.row].kind === "section" || items[p.row].kind === "subsection";
    if (laNhom && (p.f === "_amount" || p.f === "unitPrice")) {
      const t = tn ?? tinhTongNhom();
      if (hangGoi >= 0 && (t.chuCua[hangGoi] === p.row || t.chuConCua[hangGoi] === p.row)) { fxVongRef.current = true; return 0; }
      const tong = t.tong[p.row] || 0;
      // Ô Thành Tiền nhóm trả tích CHÍNH XÁC chưa làm tròn — y ô Excel G×F mà tệp xuất ra (công thức trỏ vào nó được bộ tự
      // kiểm src/quoteFormula.ts soONhomWeb dịch thành công thức sống chỉ khi hai số bằng nhau). `tong * 0,7` bằng double
      // lệch đuôi: nhóm 1.310.725 × 0,7 ra 917.507,4999… → `=G1` ở đơn giá thành dòng 917.507, Excel / máy chủ 917.508.
      // Ô chỉ HIỂN THỊ số đã làm tròn (dòng nhóm bên dưới).
      return p.f === "unitPrice" ? tong : (groupSubtotal ? M.nhanHeSoNhom(tong, M.groupMult(items[p.row])) : 0);
    }
    if (p.f === "_amount") return (laNhom || items[p.row].kind === "info") ? 0 : M.lineAmount(items[p.row], usesDays, usesShifts); if (p.f === "_stt") return 0;
    // SỐ LƯỢNG: trả số ĐÃ LÀM TRÒN đúng như ô đang hiển thị (qtyRound 1 số lẻ, hoặc 4 số lẻ với
    // dòng quantityExact nạp từ Excel). Trước đây trả số THÔ nên =E3*G3 nhân 7,4213 trong khi ô
    // hiện 7,4 và Thành Tiền của hàng (lineAmount → qtyForAmount) nhân 7,4 → hai con số lệch nhau.
    if (p.f === "quantity") return M.qtyForAmount(items[p.row]);
    // SỐ NGÀY trống (0 / null) đọc là 1 — cùng quy ước days||1 của lineAmount, excel.ts (ô Số Ngày ghi 1)
    // và bộ tự kiểm máy chủ (editorCellNum). Đọc 0 thì "=E1*50000" ra 0 trên app, tệp Excel tính lại ra
    // 50.000 nên máy chủ phải ghi số chết thay cho công thức sống (L35).
    if (p.f === "days") return Number(it.days) || 1;
    if (p.f === "shifts") return Number(it.shifts) || 1;   // SỐ CA trống đọc là 1 — cùng luật Số Ngày ngay trên
    if (NUMERIC.has(p.f)) return Number(it[p.f]) || 0; return M.parseVN((it[p.f] as string) || ""); };
  /** Bộ giải tham chiếu GẮN với hàng đang hỏi — cần `hangGoi` để bắt vòng lặp, và cho truyền sẵn
   *  `tn` để một lượt `recomputeAll` không phải dựng lại bảng tổng cho từng ô. */
  const refsCho = (hangGoi: number, tn?: TongNhom): FormulaRefs => {
    const t = tn ?? tinhTongNhom();
    const oSo = (a: string) => cellNum(a, hangGoi, t);
    return { cell: oSo, range: (a, b) => { const pa = parseAddr(a), pb = parseAddr(b); if (!pa || !pb) return null; const ca = idxOfL(pa.L), cb = idxOfL(pb.L); const c0 = Math.min(ca, cb), c1 = Math.max(ca, cb), r0 = Math.min(pa.row, pb.row), r1 = Math.max(pa.row, pb.row); const out: number[] = []; for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(oSo(ADDR[c].L + (r + 1))); return out; } };
  };
  /* ── THAM CHIẾU VÒNG GIỮA CÁC Ô (GRID-04) ──────────────────────────────────────────────────
     `cellNum` chỉ bắt được vòng đi qua TỔNG NHÓM. Ô trỏ vào CHÍNH NÓ (`=E1*1,1` gõ trong E1) hay hai
     ô trỏ vào nhau (E1 `=E2`, E2 `=E1+1`) thì mỗi lượt `recomputeAll` lại nhân/cộng thêm một lần:
     đo được 1.000.000 → 13.109.994 ngay khi Enter, rồi 28.102.437 sau một lần sửa ô KHÁC. Excel báo
     "circular reference" và GIỮ nguyên số; ở đây làm y vậy: dựng đồ thị phụ thuộc giữa các ô có công
     thức, ô nằm trong một chu trình (SCC > 1 ô, hoặc tự trỏ) thì KHÔNG tính lại — giữ giá trị đang có
     và tô đỏ (`_fxLoi` → cell-fx-error). Ô chỉ ĐỌC từ vòng thì vẫn tính bình thường từ số đã đứng yên.
     Tham chiếu được thu bằng CHÍNH evalFormula (refs ghi sổ) nên cú pháp ô/dải/$ khớp tuyệt đối với lúc
     tính thật. `_amount` của hàng thường phụ thuộc SL/Ngày/Đơn giá của hàng đó; tổng NHÓM phụ thuộc mọi
     hàng trong nhóm — trừ ca hàng gọi nằm TRONG nhóm ấy, vốn đã có cờ riêng ở cellNum. */
  const khoaO = (r: number, f: string) => r + ":" + f;
  const oVongLap = (): Set<string> => {
    const coFx = (r: number, f: string) => !!items[r]?.formulas?.[f];
    const nut: string[] = []; const ke = new Map<string, string[]>();
    let tn: TongNhom | null = null;
    const thuocNhom = (j: number, g: number) => { tn = tn ?? tinhTongNhom(); return tn.chuCua[j] === g || tn.chuConCua[j] === g; };
    for (let i = 0; i < items.length; i++) {
      const fx = items[i].formulas; if (!fx) continue;
      for (const f in fx) {
        const k = khoaO(i, f); nut.push(k);
        const dich = new Set<string>();
        const them = (r: number, g: string) => { if (coFx(r, g)) dich.add(khoaO(r, g)); };
        const ghi = (a: string) => {
          const p = parseAddr(a); if (!p) return 0;
          const kind = items[p.row].kind;
          if ((kind === "section" || kind === "subsection") && (p.f === "_amount" || p.f === "unitPrice")) {
            if (thuocNhom(i, p.row)) return 0;   // vòng qua tổng nhóm của chính mình: cellNum đã xử lý
            them(p.row, "quantity");
            for (let j = 0; j < items.length; j++) if (thuocNhom(j, p.row)) NUMERIC.forEach((g) => them(j, g));
            return 0;
          }
          if (p.f === "_amount") { NUMERIC.forEach((g) => them(p.row, g)); return 0; }
          them(p.row, p.f); return 0;
        };
        evalFormula(fx[f], { cell: ghi, range: (a, b) => { const pa = parseAddr(a), pb = parseAddr(b); if (!pa || !pb) return null; const ca = idxOfL(pa.L), cb = idxOfL(pb.L); for (let r = Math.min(pa.row, pb.row); r <= Math.max(pa.row, pb.row); r++) for (let c = Math.min(ca, cb); c <= Math.max(ca, cb); c++) ghi(ADDR[c].L + (r + 1)); return [0]; } });
        ke.set(k, [...dich]);
      }
    }
    // Tarjan dạng LẶP (không đệ quy) — chuỗi công thức dài cả nghìn ô không được làm tràn ngăn xếp.
    const vong = new Set<string>();
    const chiSo = new Map<string, number>(), thap = new Map<string, number>(), trenNgan = new Set<string>(); const ngan: string[] = []; let dem = 0;
    for (const goc of nut) {
      if (chiSo.has(goc)) continue;
      const khung: { v: string; j: number }[] = [{ v: goc, j: 0 }];
      chiSo.set(goc, dem); thap.set(goc, dem); dem++; ngan.push(goc); trenNgan.add(goc);
      while (khung.length) {
        const top = khung[khung.length - 1]; const ds = ke.get(top.v) || [];
        if (top.j < ds.length) {
          const w = ds[top.j++];
          if (!chiSo.has(w)) { chiSo.set(w, dem); thap.set(w, dem); dem++; ngan.push(w); trenNgan.add(w); khung.push({ v: w, j: 0 }); }
          else if (trenNgan.has(w)) thap.set(top.v, Math.min(thap.get(top.v)!, chiSo.get(w)!));
          continue;
        }
        khung.pop();
        if (khung.length) { const cha = khung[khung.length - 1].v; thap.set(cha, Math.min(thap.get(cha)!, thap.get(top.v)!)); }
        if (thap.get(top.v) === chiSo.get(top.v)) {
          const scc: string[] = []; let w: string;
          do { w = ngan.pop()!; trenNgan.delete(w); scc.push(w); } while (w !== top.v);
          if (scc.length > 1 || (ke.get(top.v) || []).includes(top.v)) scc.forEach((x) => vong.add(x));
        }
      }
    }
    return vong;
  };
  const datCoVong = (i: number, f: string) => { const it = items[i] as Record<string, unknown> & CoDo; (it._fxLoi || (it._fxLoi = {}))[f] = true; };
  // Trần số lượt: khi đã loại ô vòng, mỗi lượt đẩy giá trị đi ít nhất MỘT bậc của chuỗi phụ thuộc,
  // nên (số ô công thức + 1) lượt là đủ để hội tụ. Bản cũ cố định 8 lượt nên chuỗi tham chiếu NGƯỢC
  // dài hơn 8 (E1=E2, E2=E3 … E12=500) để lại số cũ, bấm Lưu là lưu số chưa hội tụ (GRID-14). Thực tế
  // vòng lặp dừng ngay lượt đầu tiên không còn ô nào đổi.
  // Ô THAM CHIẾU HỎNG (`_fxWarn`) cũng không tính lại — giữ số đang có, như ô vòng lặp: công thức
  // gốc trỏ sai chỗ, tính nó chỉ lặng lẽ lấy số của hàng khác (xoá hàng A thì C "=E1" ăn SL của B)
  // trong khi Excel báo #REF!.
  // Công thức ở cột SỐ mà KHÔNG tính được (null: mơ hồ dấu phẩy, khoảng trắng giữa số, dải sai chỗ,
  // chia 0…) → GIỮ số đang có nhưng tô ĐỎ (GRID-03, như commitCell). Bản trước chỉ `continue`: công thức
  // ĐÃ LƯU nay trả null đứng im với số cũ khi ô đầu vào đổi, không một dấu hiệu gì (soát toàn diện đợt 3).
  // TRỪ `oDangGo` — ô onNumInput đang gõ LIVE: công thức gõ dở ("=", "=F1*", "=ROUND(") vốn chưa tính được,
  // tô đỏ ở đó là nháy đỏ mỗi phím, và cờ bật khi gõ làm commitCell lúc chốt tưởng ô "đã đỏ từ trước" nên
  // nuốt lời báo GRID-03 (tách đối số bằng ;). Ô đó để commitCell tô + báo lúc chốt (phản biện đợt 3).
  // Tự bật "Thành Tiền nhóm" mà người dùng KHÔNG trực tiếp gõ/dán Số Lượng nhóm (Ctrl+Z / Ctrl+Y, công thức tham
  // chiếu): ô tích tự đổi + khoá và tổng nhảy ×N, nên phải nói vì sao. Gõ/dán thẳng vào ô SL nhóm thì im.
  const tuBatNhomGianTiep = () => { onGroupSubtotal?.(true); toast(TB_TU_BAT_NHOM, "info"); };
  // …và chiều ngược lại: Ctrl+Z / Ctrl+Y / Esc TRẢ ô về TẮT (mốc là báo giá cũ "tắt + nhóm SL ≠ 1" mà người dùng đã bật
  // giữa chừng). Ô tự bỏ tích + mở khoá, tổng rớt về số không nhân hệ số nhóm — phải nói, không thì đó là cú đổi tổng im lặng.
  const tuTatNhomGianTiep = () => { onGroupSubtotal?.(false); toast(TB_TU_TAT_NHOM, "info"); };
  // `khongTuBat`: lượt tính lại lúc MỞ lưới (khôi phục Số Ngày) — mở báo giá cũ không bao giờ được tự bật ô.
  const recomputeAll = (oDangGo?: string, khongTuBat = false) => {
    if (!items.some((it) => it.formulas && Object.keys(it.formulas).length)) return;
    // SL nhóm có thể là CÔNG THỨC ("=D2"): sửa ô được tham chiếu là đẩy nhóm thành SL ≠ 1 mà không đường nào ở trên
    // (commitCell / onNumInput / dán chỉ nhìn ô SL của chính hàng nhóm) thấy — ô đang tắt thì tổng sai im lặng.
    // Chỉ bật khi lượt tính này VỪA ĐƯA nhóm SL ≠ 1 vào (trước đó chưa có): báo giá cũ đã lưu "tắt + nhóm SL ≠ 1"
    // mà sửa ô không liên quan thì trước/sau đều có → không đụng (giống restore()).
    const coNhomTruoc = coNhomNhanHeSo(items);
    const vong = oVongLap();
    const soFx = items.reduce((n, it) => n + (it.formulas ? Object.keys(it.formulas).length : 0), 0);
    for (let pass = 0; pass < Math.max(8, soFx + 1); pass++) {
      let ch = false;
      const tn = tinhTongNhom();
      // Hàng KHOÁ (đã duyệt / đã gửi) không tính lại: số đã duyệt đứng yên dù hàng nó tham chiếu đổi. Tính lại thì giuHangKhoa
      // hoàn từng phím gõ ở hàng KHÁC (toast + dựng lại lưới, mất chỗ đang gõ), và máy chủ cũng trả 409.
      for (let i = 0; i < items.length; i++) { const it = items[i]; if (!it.formulas || khoaI(i)) continue; const rec = it as Record<string, unknown>; for (const f in it.formulas) { if (vong.has(khoaO(i, f))) { datCoVong(i, f); continue; } if (coThamChieuHong(it, f)) continue; fxVongRef.current = false; const v = evalFormula(it.formulas[f], refsCho(i, tn)); if (v === null && !fxVongRef.current) { if (NUMERIC.has(f) && khoaO(i, f) !== oDangGo) datCoVong(i, f); continue; } ghiCoVong(i, f); if (v === null || fxVongRef.current) continue; if (NUMERIC.has(f)) { if (!(typeof rec[f] === "number" && chiLechDauPhayDong(v, rec[f] as number))) { rec[f] = v; ch = true; } } else { const sv = M.fmtNumCell(v); if (rec[f] !== sv) { rec[f] = sv; ch = true; } } } }
      if (!ch) break;
    }
    if (!khongTuBat && !groupSubtotal && !coNhomTruoc && coNhomNhanHeSo(items)) tuBatNhomGianTiep();
  };
  const ngayDaKhoiPhucRef = useRef<ItemK[] | null>(null);
  useEffect(() => {
    if ((!usesDays && !usesShifts) || ngayDaKhoiPhucRef.current === items) return;
    ngayDaKhoiPhucRef.current = items;
    const thieu = items.some((it) => it.kind !== "section" && it.kind !== "subsection" && it.kind !== "info"
      && ((usesDays && it.days == null && !!it.formulas?.days) || (usesShifts && it.shifts == null && !!it.formulas?.shifts)));
    if (!thieu) return;
    // Mẫu không-ngày lưu days=null nhưng giữ công thức ngày. Khi mở lại mẫu có-ngày,
    // tính lại trước lần xuất/lưu kế tiếp; nhánh thường không tính lại lúc mở để giữ số đã lưu.
    // Số Ca y hệt: mẫu không có cột Số Ca lưu shifts=null (máy chủ ép) nhưng giữ công thức của ô đó.
    const truoc = items.map((it) => [it.days, it.shifts]);
    recomputeAll(undefined, true);
    if (items.some((it, i) => it.days !== truoc[i][0] || it.shifts !== truoc[i][1])) onChange();
  });
  /* ── MỞ LƯỚI: CÔNG THỨC ĐÃ LƯU KHÔNG TÍNH ĐƯỢC PHẢI ĐỎ NGAY (soát toàn diện đợt 3) ──────────────
     Cờ đỏ chỉ sống trong phiên (zod máy chủ bỏ `_fxLoi`), còn lúc dựng lưới KHÔNG chạy recomputeAll —
     tính lại là ghi đè số đã lưu (số theo bộ làm tròn/đọc dấu phẩy cũ, chờ quyết riêng). Nên mở lại báo
     giá có "=ROUND(F1*0,5)" (nay mơ hồ → null) là ô trắng tinh, số đứng im tới khi người dùng sửa chính
     ô đó. Mỗi khi nhận mảng items MỚI (mở/đổi sheet, nạp lại sau Lưu) soát MỘT lượt chỉ để BẬT cờ, cùng
     luật recomputeAll: vòng lặp · lỗi tính ở cột số. Không ghi số, không gỡ cờ nào. Chạy ngay trong lượt
     vẽ (trước khi dựng dòng) để ô đỏ từ khung hình đầu; lặp lại thì vô hại (chỉ bật cờ). */
  const batCoCongThucLoi = () => {
    if (!items.some((it) => it.formulas && Object.keys(it.formulas).length)) return;
    const vong = oVongLap(); const tn = tinhTongNhom();
    for (let i = 0; i < items.length; i++) { const it = items[i]; if (!it.formulas) continue; for (const f in it.formulas) {
      if (vong.has(khoaO(i, f))) { datCoVong(i, f); continue; }
      if (coThamChieuHong(it, f)) continue;
      fxVongRef.current = false; const v = evalFormula(it.formulas[f], refsCho(i, tn));
      if (fxVongRef.current || (v === null && NUMERIC.has(f))) datCoVong(i, f);
    } }
  };
  const daSoatFxRef = useRef<ItemK[] | null>(null);
  if (daSoatFxRef.current !== items) { daSoatFxRef.current = items; batCoCongThucLoi(); }
  const peekFx = (fx: string, val: string) => toast(`Công thức: ${fx}  =  ${val}`, "info");

  // Ctrl+Enter / điền vùng gọi commitCell cho cả trăm ô — chỉ báo MỘT lần mỗi nhịp.
  const fxLoiLucRef = useRef(0);
  const baoFxLoi = () => { const now = Date.now(); if (now - fxLoiLucRef.current < 1500) return; fxLoiLucRef.current = now; toast("Công thức không tính được — ô viền đỏ. Kiểm tra cú pháp; tách đối số bằng dấu ;", "error"); };
  // commitCell: áp "=" → công thức cho MỌI cột; số/chữ thường ngược lại. Tự bật toggle nhóm khi SL nhóm>1.
  // giuCoHong: nơi gọi là RỜI Ô / Enter mà người dùng KHÔNG gõ gì (phản biện L8). onGridFocus hiện công
  // thức gốc trong ô nên rời ô là chốt lại đúng chuỗi ấy — bản trước coi đó là "đã sửa ô": gỡ `_fxWarn`
  // rồi tính lại công thức gốc, C "=E1" (A đã xoá) lặng lẽ ăn SL của B chỉ vì con trỏ đi ngang, dù
  // toast dán Excel còn bảo người dùng "bấm vào kiểm tra". Chuỗi không đổi thì giữ cờ và giữ số,
  // không tính lại. Có GÕ (kể cả gõ lại y nguyên) thì nơi gọi không bật cờ này → chốt như thường.
  // Ô đỏ vì LỖI TÍNH (`_fxLoi`: công thức đã lưu nay trả null, vòng lặp) cũng vậy: đi ngang qua mà chốt
  // lại thì nhánh GRID-03 ghi 0 đè số đã lưu — bấm vào "=ROUND(F1*0,5)" (525.000) rồi bấm ra là mất tiền.
  const commitCell = (i: number, f: string, raw: string, giuCoHong = false) => {
    const it = items[i] as Record<string, unknown>; raw = String(raw);
    const fxCu = (it.formulas as Record<string, string> | undefined)?.[f];   // công thức đã lưu TRƯỚC lần chốt này
    const slTruoc = Number(it[f]) || 0;   // để biết lần chốt này có ĐỔI số không (xem điều kiện tự bật ở cuối)
    if (giuCoHong && (coThamChieuHong(it, f) || (it as CoDo)._fxLoi?.[f]) && raw.trim() === fxCu) return;
    // Người dùng đã sửa ô → bỏ cờ "tham chiếu hỏng / công thức Excel chưa dịch được" và cờ lỗi tính
    // cũ của ô này; công thức mới hỏng thì các nhánh dưới bật lại cờ lỗi tính.
    const daDo = !!((it as CoDo)._fxWarn?.[f] || (it as CoDo)._fxLoi?.[f]);   // đã đỏ từ trước (rời ô một công thức lỗi cũ) → không báo lại
    boCoO(it, f);
    if (raw.trim().startsWith("=")) {
      if (!it.formulas) it.formulas = {};
      (it.formulas as Record<string, string>)[f] = raw.trim();
      if (oVongLap().has(khoaO(i, f))) { datCoVong(i, f); return; }   // vòng: giữ nguyên số đang có, tô đỏ
      fxVongRef.current = false;
      const v = evalFormula(raw.trim(), refsCho(i));
      ghiCoVong(i, f);
      // GRID-03: công thức KHÔNG tính được (sai cú pháp "=E1*", hàm lạ "=TONG(…)", chia cho 0…) trước
      // đây ra 0 và vẫn lưu mà ô không đỏ — đơn giá bằng 0 không một tín hiệu. Excel từ chối chốt
      // hoặc hiện #VALUE!/#DIV/0!. Ở đây giữ công thức để người dùng sửa, ô tô ĐỎ, báo một lần.
      // Chốt phòng thủ (soát toàn diện đợt 4 d4-luoi 1): đi NGANG ô mà công thức vẫn y chuỗi đã lưu nay
      // không tính được, dù cờ `_fxLoi` đã rơi ở đâu đó (hồi quy 68f8800: Esc làm mất cờ) → giữ số đang
      // có và tô đỏ như recomputeAll, không báo — ghi 0 ở đây là mất tiền chỉ vì con trỏ đi qua.
      if (v === null && NUMERIC.has(f)) { datCoVong(i, f); if (giuCoHong && raw.trim() === fxCu) return; if (!daDo) baoFxLoi(); }
      // VÒNG QUA TỔNG CHÍNH NHÓM (cellNum bật fxVongRef, trả 0 cho số hạng đó nhưng vẫn cộng phần còn lại):
      // kết quả là tổng DỞ DANG — không được ghi. Công thức vừa gõ/dán → ô ra 0 kèm đỏ (fxNhom: "không bịa
      // số"); recomputeAll thì giữ nguyên số đã lưu. Diễn tập lên production 2026-09-25: một báo giá thật có
      // "=ROUND((SUM(G15:G58)*14%);-6)" phủ luôn hàng tổng của chính nhóm, sửa một ô bất kỳ là đơn giá tự
      // nhảy 0 → 41.000.000.
      if (fxVongRef.current && NUMERIC.has(f)) { it[f] = 0; return; }
      // Số tính lại chỉ lệch DẤU PHẨY ĐỘNG so với số đang có (máy chủ lưu 4 số lẻ: 5.6375; JS tính
      // "=2.75*2.05" ra 5.637499999999999) → giữ số đang có. Không thì chỉ BẤM QUA một ô công thức (rời ô,
      // Enter, Esc) cũng đổi model → mốc so của onGridBlur lệch → báo giá thành "chưa lưu", hỏi khi rời
      // trang, ghi bản nháp (kiểm trên dev 2026-09-24, báo giá #264).
      const cu = it[f];
      it[f] = NUMERIC.has(f) ? (v == null ? 0 : (typeof cu === "number" && chiLechDauPhayDong(v, cu) ? cu : v)) : (v != null ? M.fmtNumCell(v) : raw.trim());
    } else {
      if (it.formulas) { delete (it.formulas as Record<string, string>)[f]; if (!Object.keys(it.formulas).length) delete it.formulas; }
      it[f] = NUMERIC.has(f) ? (raw.trim() === "" ? 0 : M.parseVN(raw)) : (MULTILINE.has(f) ? raw : raw.trim().replace(/\s+/g, " "));
    }
    // Tự bật khi hệ số nhóm ≠ 1 (M.groupMult: SL 3, cả SL 0,5 — chủ repo 2026-11-25, báo giá #108) — nhưng CHỈ khi người dùng thật sự sửa: có gõ (giuCoHong = false; onNumInput đã ghi số
    // LIVE nên "số đổi" không còn dấu vết ở đây) hoặc lần chốt này làm đổi số (thanh công thức). Đi ngang qua ô SL
    // của nhóm trên báo giá cũ "tắt + SL 3" (bấm vào rồi Enter / bấm ra) mà bật ô là đổi tổng báo giá cũ — và từ
    // khi có khoá, ô còn không bỏ tích lại được.
    if ((items[i].kind === "section" || items[i].kind === "subsection") && f === "quantity" && M.groupMult(items[i]) !== 1 && !groupSubtotal
      && (!giuCoHong || (Number(it[f]) || 0) !== slTruoc)) onGroupSubtotal?.(true);
  };

  // ── selection rectangle (sống qua redraw: tô lại từ selRef ở effect mỗi render) ─
  const fieldIdx = (f: string) => FIELDS.indexOf(f);
  const cellEl = (row: number, field: string) => tableRef.current?.querySelector(`tr[data-row="${row}"] [data-f="${field}"]`) as HTMLInputElement | HTMLTextAreaElement | null;
  const tdOf = (row: number, field: string): HTMLElement | null => tdIn(tableRef.current?.querySelector(`tr[data-row="${row}"]`), field);
  const rectOf = (sel: Sel | null) => rectOfSel(sel, fieldIdx);
  const onFillHandleDown = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const start = rectOf(selRef.current); if (!start) return;
    const onMove = (mv: MouseEvent) => { const cellTd = (mv.target as HTMLElement).closest?.("[data-row]"); if (!cellTd) return; const sel = selRef.current; if (sel) { sel.focus = { row: parseInt(cellTd.getAttribute("data-row") || "0", 10), field: FIELDS[start.c1] }; paintSel(); } };
    const onUp = () => { document.removeEventListener("mousemove", onMove); document.removeEventListener("mouseup", onUp); fillDown(); };
    document.addEventListener("mousemove", onMove); document.addEventListener("mouseup", onUp);
  };
  const paintSel = () => {
    const tb = tableRef.current; if (!tb) return;
    tb.querySelectorAll("td.cell-selected, td.cell-anchor, td.cell-cut").forEach((td) => td.classList.remove("cell-selected", "cell-anchor", "cell-cut"));
    tb.querySelectorAll(".fill-handle").forEach((h) => h.remove());
    // MỘT chỉ mục hàng dùng chung cho cả vùng cắt lẫn vùng chọn: paintSel chạy lại sau mỗi render
    // và mỗi mouseover khi kéo chọn, nên chi phí ở đây phải tuyến tính theo số ô, không theo R×C×R.
    const rowIdx = rowIndexOf(tb);
    const fieldAt = (c: number) => FIELDS[c];
    // Vùng đang CẮT chờ dán → viền nét đứt (kiểu "marching ants" của Excel).
    const cp = cutPendingRef.current;
    if (cp) paintRect(rowIdx, cp.r0, cp.r1, cp.c0, cp.c1, fieldAt, "cell-cut");
    const sel = selRef.current; const rc = rectOf(sel);
    if (rc && sel) {
      // tdIn (không phải cellEl): hàng NHÓM/NHÓM CON có ô tính (không có input) vẫn được tô →
      // vùng chọn hiện liền mạch khi kéo qua nhóm, như Excel.
      paintRect(rowIdx, rc.r0, rc.r1, rc.c0, rc.c1, fieldAt, "cell-selected");
      (cellEl(sel.anchor.row, sel.anchor.field)?.closest("td") || tdIn(rowIdx.get(sel.anchor.row), sel.anchor.field))?.classList.add("cell-anchor");
      if (editable) {
        const td = cellEl(rc.r1, FIELDS[rc.c1])?.closest("td");
        if (td) {
          const h = document.createElement("div"); h.className = "fill-handle";
          h.title = "Kéo để chép xuống · nhấp đúp để chép tới hàng cuối";
          h.addEventListener("mousedown", onFillHandleDown);
          // Nhấp đúp ô vuông fill → chép tới HÀNG CUỐI bảng (như Excel).
          h.addEventListener("dblclick", (ev) => {
            ev.preventDefault(); ev.stopPropagation();
            const s = selRef.current; if (!s || items.length < 2) return;
            selRef.current = { anchor: s.anchor, focus: { row: items.length - 1, field: s.focus.field } };
            paintSel(); fillDown();
          });
          td.appendChild(h);
        }
      }
    }
    // thanh thống kê Đếm / TB / Tổng (ô số)
    if (statRef.current) {
      let sum = 0, cnt = 0;
      // Cộng đúng con số ĐANG HIỂN THỊ: bôi 10 ô Số Lượng thì "Tổng" phải bằng tổng 10 số nhìn thấy,
      // không phải tổng các số thô 4 số lẻ nằm dưới.
      if (rc) for (let r = rc.r0; r <= rc.r1; r++) for (let c = rc.c0; c <= rc.c1; c++) { const f = FIELDS[c]; if (!NUMERIC.has(f) || !items[r]) continue; const v = f === "quantity" ? M.qtyForAmount(items[r]) : Number((items[r] as Record<string, unknown>)?.[f]); if (v) { sum += v; cnt++; } }
      if (cnt >= 1) { statRef.current.classList.remove("hidden"); statRef.current.innerHTML = `Đếm: <b>${cnt}</b> · TB: <b>${M.fmtNumCell(Math.round(sum / cnt))}</b> · Tổng: <b>${M.fmtNumCell(sum)}</b>`; }
      else { statRef.current.classList.add("hidden"); statRef.current.textContent = ""; }
    }
    syncFxBar();
  };
  const clearSel = () => { selRef.current = null; paintSel(); };
  // MỞ ô để SỬA. mode="edit" (nhấp đúp/F2): mũi tên chạy trong chữ; mode="enter" (gõ đè):
  // mũi tên chốt + đi ô kế. caretEnd=true → nháy cuối chữ; mặc định giữ con trỏ tại chỗ bấm.
  const enterEdit = (el: HTMLInputElement | HTMLTextAreaElement | null, opt: { caretEnd?: boolean } = {}, mode: "enter" | "edit" = "edit") => {
    editingRef.current = true;
    editModeRef.current = mode;
    if (!el) return;
    el.readOnly = false; el.classList.remove("cell-lock");
    if (opt.caretEnd) { const n = (el.value || "").length; try { el.setSelectionRange(n, n); } catch { /* */ } }
  };
  // GÕ LÀ ĐÈ (Excel READY → ENTER): xoá nội dung cũ, mở khóa, KHÔNG preventDefault — trình duyệt
  // tự chèn ký tự sắp gõ (hoặc cụm IME tiếng Việt) vào ô rỗng. Mốc undo đặt TRƯỚC khi xoá.
  const typeToReplace = (el: HTMLInputElement | HTMLTextAreaElement | null, i: number, f: string) => {
    if (!editable || !el || el.disabled) return;
    markEditUndo(i, f);
    enterEdit(el, {}, "enter");
    el.value = "";
    if (el.tagName === "TEXTAREA") autoGrow(el as HTMLTextAreaElement);
  };
  // CHỌN ô (READY): khóa readOnly — bấm nhầm chuột không đặt con trỏ lung tung, nhưng GÕ vẫn
  // ăn ngay theo kiểu đè (typeToReplace ở onGridKeyDown). .cell-lock giữ ô nhìn bình thường.
  const lockCell = (el: HTMLInputElement | HTMLTextAreaElement | null) => {
    editingRef.current = false;
    editModeRef.current = null;
    if (kbRefRef.current) { kbRefRef.current = null; clearRefPick(); }
    if (!el || !editable || !el.getAttribute?.("data-f")) return;
    el.readOnly = true; el.classList.add("cell-lock");
    try { el.setSelectionRange(0, 0); } catch { /* */ }
  };
  // Ô NHẬP NỚI SANG PHẢI KHI CHỮ DÀI HƠN Ô (như Excel): cột Số Lượng/Đơn Giá hẹp, nên chọn một ô
  // công thức "=0.8*0.5*8" thì chỉ thấy "=0.8*0.5'" — muốn xem/sửa phải lên thanh fx. Nay ô đang
  // focus mà chữ tràn thì <input> dài ra đè lên các ô bên phải (td vốn `position: relative`, lớp
  // `.cell-grow` nâng z-index), tối đa tới mép phải bảng. Rời ô (`on=false`) là trả về 100%.
  // Chỉ <input>: <textarea> đã tự cao lên theo chữ (autoGrow).
  const fitCell = (el: HTMLInputElement | HTMLTextAreaElement | null, on = true) => {
    if (!el || el.tagName !== "INPUT") return;
    const td = el.closest("td") as HTMLElement | null;
    el.style.width = ""; el.classList.remove("cell-grow"); td?.style.removeProperty("--o-noi");
    if (!on || el.scrollWidth <= el.clientWidth + 1) return;
    const tbl = el.closest("table");
    // Mép phải để nới tới: ưu tiên mép NHÌN THẤY của khung cuộn (bảng rộng hơn khung — màn hẹp): nới quá mép khung thì
    // đuôi công thức bị khung cắt, phải cuộn ngang mới đọc hết (đo ở 390px). Ô đã chạm mép khung (chỗ trống nhìn thấy
    // không hơn chính ô) thì lùi về mép BẢNG như trước. Chưa dàn trang (mép đo ra ≤ bề rộng ô) thì bỏ mức chặn, kẻo
    // ra bề rộng âm.
    const cuon = el.closest(".tbl-scroll");
    const tblR = tbl ? tbl.getBoundingClientRect().right : 0;
    const thayR = Math.min(tblR, cuon ? cuon.getBoundingClientRect().right : Infinity);
    const chan = (trai: number, toiThieu: number) => {
      if (!tbl) return Infinity;
      const thay = thayR - trai - 2; if (thay > toiThieu) return thay;
      const bang = tblR - trai - 2; return bang > toiThieu ? bang : Infinity;
    };
    // Ô nới PHỦ TRỌN Ô từ mép trái, cao bằng ô, viền nối liền viền ô đang chọn (CSS `.cell-grow`:
    // position absolute trong td). Bản đầu để input nằm trong dòng chảy + nới sang phải → thành một
    // hộp riêng thấp hơn ô, viền xanh riêng, thừa khoảng trống đè ô bên (người dùng chụp màn hình).
    // Bề rộng = chữ + đệm của ô nới (trái 8px như đệm td, phải = đệm cũ — ô công thức chừa 15px
    // cho dấu ƒ) + 4px thở, không hẹp hơn chính ô. scrollWidth của <input> không gồm đệm phải.
    const cs = getComputedStyle(el);
    const chu = el.scrollWidth - (parseFloat(cs.paddingLeft) || 0);
    const rongO = td ? td.clientWidth : el.clientWidth;
    const tran = td ? chan(td.getBoundingClientRect().left, rongO) : chan(el.getBoundingClientRect().left, el.clientWidth);
    // Đệm phải: ô vừa gõ "=" chưa kịp nhận lớp has-formula (React gắn ở lần vẽ sau) nên đệm 15px cho
    // dấu ƒ chưa có — tính trước, kẻo lần vẽ sau thêm đệm là chữ hụt ~3px (đo trên dev).
    const demPhai = Math.max(parseFloat(cs.paddingRight) || 0, el.value.trim().startsWith("=") ? 15 : 0);
    el.classList.add("cell-grow");
    el.style.width = `${Math.min(Math.max(chu + 8 + demPhai + 4, rongO), tran)}px`;
    // Đo lại một lần ở trạng thái đã nới: còn tràn (phông/đệm khác dự tính) thì bù đúng phần thiếu.
    const thieu = el.scrollWidth - el.clientWidth;
    if (thieu > 0) el.style.width = `${Math.min(parseFloat(el.style.width) + thieu + 2, tran)}px`;
    // Ô vuông kéo (.fill-handle, gắn vào td ở paintSel) nằm ở góc Ô GỐC — tức giữa cạnh dưới hộp nới, bị
    // hộp đè mất (không kéo được) mà còn ló 3px ra dưới khung. CSS đọc biến này để dời nó ra góc hộp nới.
    td?.style.setProperty("--o-noi", el.style.width);
  };
  // Point-mode BÀN PHÍM (Excel): đang gõ công thức (chế độ ENTER) mà ký tự trước con trỏ là
  // "="/toán tử/"("/","… → mũi tên CHÈN THAM CHIẾU Ô rồi di chuyển nó ("=" ↑ → "=H3");
  // Shift+mũi tên kéo thành VÙNG ("=SUM(" ↑ Shift+↑ → "=SUM(H3:H2"). Gõ ký tự thường tiếp theo
  // thì tham chiếu đông cứng (kbRefRef reset ở onGridKeyDown) — đúng thao tác gõ công thức Excel.
  const tryKbRef = (el: HTMLInputElement | HTMLTextAreaElement, i: number, f: string, e: { key: string; shiftKey: boolean }): boolean => {
    const dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    let st = kbRefRef.current;
    if (!st || st.el !== el) {
      const val = el.value || ""; const caret = el.selectionStart ?? val.length;
      const left = val.slice(0, caret);
      if (!/[=+\-*/(,;:^<>&]\s*$/.test(left)) return false;   // sau chữ/số thường → không phải chỗ chèn ref
      const col0 = idxOfL(letterOf(f));
      if (col0 < 0) return false;
      st = { el, base: left, after: val.slice(caret), start: { row: i, col: col0 }, cur: { row: i, col: col0 }, fresh: true };
    }
    const cR = (r: number) => Math.max(0, Math.min(items.length - 1, r));
    const cC = (c: number) => Math.max(0, Math.min(ADDR.length - 1, c));
    const moved = { row: cR(st.cur.row + dy), col: cC(st.cur.col + dx) };
    if (st.fresh || !e.shiftKey) { st.start = { ...moved }; st.cur = moved; st.fresh = false; }
    else st.cur = moved;   // Shift giữ đầu neo, kéo thành vùng
    kbRefRef.current = st;
    const mk = (p: { row: number; col: number }): Addr => ({ row: p.row, field: ADDR[p.col].f, L: ADDR[p.col].L });
    const a = mk(st.start), b = mk(st.cur);
    const ref = rangeAddr(a, b);
    el.value = st.base + ref + st.after;
    const pos = (st.base + ref).length;
    try { el.setSelectionRange(pos, pos); } catch { /* */ }
    paintRefPick(a, b);
    el.dispatchEvent(new Event("input", { bubbles: true }));   // đường onInput sẵn có: ghi model live + eval + sáng ref
    return true;
  };
  const moveTo = (row: number, field: string, extend: boolean, prefer: -1 | 0 | 1 = 0) => {
    row = clampRow(row, items.length);
    const ci = clampCol(fieldIdx(field), FIELDS.length);
    let f2 = FIELDS[ci];
    // Cột STT: ô TÍNH, không có ô nhập. Shift+… (mở rộng vùng) vẫn quét tới đó được — copy nguyên
    // hàng cần nó — và giữ nguyên ô đang focus. Di chuyển TRƠN (Tab ở cột cuối, Home, Ctrl+Home,
    // Ctrl+←, ← từ Hạng Mục) thì về ô nhập đầu tiên của hàng (GRID-02): bản cũ chỉ dời vùng chọn tới
    // STT hàng khác trong khi tiêu điểm nằm lại ô CŨ, phím gõ kế tiếp đè lên ô cũ (kể cả Đơn giá).
    if (f2 === "_stt") {
      if (extend) {
        selRef.current = nextSel(selRef.current, row, f2, extend);
        paintSel();
        return;
      }
      f2 = "name";
    }
    if (!cellEl(row, f2)) {
      let found: string | null = null;
      for (let d = 1; d < FIELDS.length && !found; d++) {
        const order = prefer > 0 ? [ci + d, ci - d] : prefer < 0 ? [ci - d, ci + d] : [ci - d, ci + d];
        for (const idx of order) if (idx >= 0 && idx < FIELDS.length && cellEl(row, FIELDS[idx])) { found = FIELDS[idx]; break; }
      }
      f2 = found || "name";
    }
    selRef.current = nextSel(selRef.current, row, f2, extend);
    navigatingRef.current = true;
    editingRef.current = false;
    const el = cellEl(row, f2);
    if (el) {
      el.focus();
      // Ô đến luôn ở trạng thái CHỌN (READY) — đúng Excel: Enter/Tab/mũi tên không mở ô kế,
      // nhưng gõ là ĐÈ ngay (typeToReplace) nên nhập liên tục vẫn không phải nhấp đúp.
      lockCell(el);
    }
    navigatingRef.current = false;
    paintSel();
  };

  // ── thanh công thức fx-bar (chỉ lưới chính) ─────────────────────────────────
  const syncFxBar = () => {
    if (!fxBar) return;
    const addrEl = fxAddrRef.current, inEl = fxInputRef.current; if (!addrEl || !inEl) return;
    const sel = selRef.current;
    if (!sel) { addrEl.textContent = "—"; if (document.activeElement !== inEl) inEl.value = ""; return; }
    const { row, field } = sel.anchor;
    addrEl.textContent = addrOf(row, field) || "—";
    if (document.activeElement === inEl) return;
    const it = items[row]; const fx = it?.formulas?.[field];
    inEl.value = fx ? fx : (!it ? "" : (field === "_amount" || field === "_stt") ? "" : NUMERIC.has(field) ? fmtField(row, field, it[field as keyof M.Item]) : ((it[field as keyof M.Item] as string) || ""));
    inEl.readOnly = !editable || field === "_amount" || field === "_stt" || khoaI(row);
  };
  const applyFxBar = (move: boolean) => {
    const inEl = fxInputRef.current; const sel = selRef.current; if (!inEl || !sel) return;
    const { row, field } = sel.anchor;
    if (!editable || field === "_amount" || field === "_stt" || khoaI(row)) return;
    cancelCut();   // chốt ô qua thanh công thức cũng là sửa bảng — xem ghiSua
    commitCell(row, field, inEl.value, true); recomputeAll(); clearActiveRefs(); onChange();   // thanh fx không ghi live → chuỗi y nguyên = không sửa
    if (move) moveTo(row + 1, field, false);
  };

  // ── chèn tham chiếu bằng chuột (point mode) + highlight ref ───────────────────
  const cellAddrFromEvent = (target: HTMLElement): Addr | null => {
    const td = target.closest("td"); const tr = target.closest("tr[data-row]");
    if (!td || !tr) return null;
    const row = parseInt(tr.getAttribute("data-row") || "0", 10);
    const inp = td.querySelector("[data-f]"); let field = inp?.getAttribute("data-f") || null;
    if (field === "label") field = "_stt";   // nhãn nhóm A/B/1/2 ngồi trong ô STT → coi là cột STT
    // Hàng NHÓM không có ô nhập ở hai cột tiền — chúng chỉ là chữ trong <td>. Thiếu `col-price` ở
    // đây thì bấm vào ô Đơn Giá của một nhóm KHÔNG chèn được tham chiếu (người dùng báo: "mấy cột
    // đơn giá hay thành tiền nhóm con nhóm cha chưa cho click"). Cả ba lớp đều là cột có số/nhãn
    // đọc được, nên đều trỏ tới được.
    if (!field) { if (td.classList.contains("col-amount")) field = "_amount"; else if (td.classList.contains("col-price")) field = "unitPrice"; else if (td.classList.contains("col-stt")) field = "_stt"; else return null; }
    const L = letterOf(field); if (!L) return null;
    return { row, field, L };
  };
  const rangeAddr = (a: Addr, b: Addr) => { const ca = idxOfL(a.L), cb = idxOfL(b.L); const c0 = Math.min(ca, cb), c1 = Math.max(ca, cb), r0 = Math.min(a.row, b.row), r1 = Math.max(a.row, b.row); const tl = ADDR[c0].L + (r0 + 1), br = ADDR[c1].L + (r1 + 1); return tl === br ? tl : tl + ":" + br; };
  const clearRefPick = () => tableRef.current?.querySelectorAll("td.cell-ref-pick").forEach((t) => t.classList.remove("cell-ref-pick"));
  // MỘT chỉ mục hàng cho cả vùng (như paintSel). Trước đây mỗi ô gọi tdOf → một lượt quét cả bảng
  // cho MỖI ô, mà hàm này chạy lại ở MỖI mousemove khi kéo chọn dải cho công thức.
  const paintRefPick = (a: Addr, b: Addr) => {
    clearRefPick();
    const tb = tableRef.current; if (!tb) return;
    const ca = idxOfL(a.L), cb = idxOfL(b.L);
    paintRect(rowIndexOf(tb), Math.min(a.row, b.row), Math.max(a.row, b.row), Math.min(ca, cb), Math.max(ca, cb), (c) => ADDR[c].f, "cell-ref-pick");
  };
  const clearActiveRefs = () => tableRef.current?.querySelectorAll<HTMLElement>("td.cell-ref-active").forEach(goORef);
  clearOutsideRef.current = () => { clearSel(); clearActiveRefs(); };
  // Cũng dựng chỉ mục hàng MỘT lần: hàm này chạy cùng nhịp với paintRefPick (mỗi mousemove khi
  // kéo chọn dải, và mỗi phím khi gõ công thức).
  const highlightActiveFormulaRefs = (text: string) => {
    clearActiveRefs();
    const rects = refRectsOfFormula(text, parseAddr, idxOfL);
    const tb = tableRef.current; if (!tb || !rects.length) return;
    const idx = rowIndexOf(tb);
    rects.forEach((rc, ci) => paintRectWith(idx, rc.r0, rc.r1, rc.c0, rc.c1, (c) => ADDR[c].f, (td) => toORef(td, ci)));
  };
  const startPointDrag = (fxInput: HTMLInputElement | HTMLTextAreaElement, startInfo: Addr) => {
    const caret = fxInput.selectionStart ?? fxInput.value.length;
    const after = fxInput.value.slice(caret);
    const baseLeft = fxInput.value.slice(0, caret).replace(/[A-Za-z]+\d+(?::[A-Za-z]+\d+)?$/, "");
    let curInfo = startInfo;
    const apply = (info2: Addr) => { curInfo = info2; const ref = rangeAddr(startInfo, info2); fxInput.value = baseLeft + ref + after; const pos = (baseLeft + ref).length; try { fxInput.setSelectionRange(pos, pos); } catch { /* */ } paintRefPick(startInfo, info2); highlightActiveFormulaRefs(fxInput.value);
      // Gương chữ đang gõ dở sang thanh fx. KHÔNG dùng syncFxBar() ở đây: nó đọc formulas[] trong
      // model, mà tham chiếu đang kéo chưa commit vào model → thanh fx sẽ kẹt ở "=SUM(" như cũ.
      if (fxBar && fxInputRef.current && fxInputRef.current !== fxInput) fxInputRef.current.value = fxInput.value; };
    pickingRef.current = true; document.body.classList.add("fx-picking"); apply(startInfo);
    const onMove = (mv: MouseEvent) => { const info2 = cellAddrFromEvent(mv.target as HTMLElement); if (info2) apply(info2); };
    const onUp = () => { document.removeEventListener("mousemove", onMove, true); document.removeEventListener("mouseup", onUp, true); pickingRef.current = false; document.body.classList.remove("fx-picking"); clearRefPick(); fxInput.focus(); const pos = (baseLeft + rangeAddr(startInfo, curInfo)).length; try { fxInput.setSelectionRange(pos, pos); } catch { /* */ } };
    document.addEventListener("mousemove", onMove, true); document.addEventListener("mouseup", onUp, true);
  };
  const onPointMouseDown = (e: { button: number; target: EventTarget | null; preventDefault(): void; stopPropagation(): void }) => {
    if (e.button !== 0) return;
    // CHỈ chèn tham chiếu khi đang THỰC SỰ SỬA công thức (Excel). Ô có sẵn công thức mà chỉ đang
    // được CHỌN thì bấm sang ô khác = chọn ô đó, KHÔNG phải chèn ref (trước đây bị nuốt cú bấm).
    if (!editingRef.current) return;
    const ae = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!ae || ae.getAttribute?.("data-f") == null) return;
    if (!(ae.value || "").trim().startsWith("=")) return;
    const start = cellAddrFromEvent(e.target as HTMLElement); if (!start) return;
    const aeTr = ae.closest?.("tr[data-row]"); const aeRow = aeTr ? parseInt(aeTr.getAttribute("data-row") || "-1", 10) : -1;
    if (start.row === aeRow && start.field === ae.getAttribute("data-f")) return;   // ô của chính nó → caret thường
    e.preventDefault(); e.stopPropagation();
    startPointDrag(ae, start);
  };
  // Chuột trong lưới (khi KHÔNG ở point-mode) — hành vi Excel:
  //   · bấm ô          → CHỌN ô (READY — gõ là đè, nhấp đúp/F2 mới sửa trong chữ) + kéo chọn vùng
  //   · Shift+bấm      → MỞ RỘNG vùng chọn từ ô neo (không dời neo)
  //   · nhấp đúp       → chế độ SỬA (EDIT), con trỏ ở cuối nội dung
  const onSelDragStart = (e: { button: number; target: EventTarget | null; shiftKey?: boolean; detail?: number; preventDefault(): void }) => {
    if (e.button !== 0 || pickingRef.current) return;
    // Bấm chuột vào lưới = lưới này đang được dùng. Báo TRƯỚC mọi nhánh return bên dưới: bấm vào
    // một chỗ "không phải ô" trong lưới (mép bảng, ô trống) vẫn là đang đứng ở bảng này.
    onDangDung?.();
    const info = cellAddrFromEvent(e.target as HTMLElement);
    if (!info || !FIELDS.includes(info.field)) {
      // Ô nhập KHÔNG nằm trong lưới điều hướng (vd nhãn nhóm A/B ở cột STT): bấm lần đầu = chọn
      // (khóa), bấm LẦN NỮA = mở sửa tại chỗ — trước đây bấm lại không mở nên nhãn kẹt readOnly.
      const inp = (e.target as HTMLElement)?.closest?.("[data-f]") as HTMLInputElement | HTMLTextAreaElement | null;
      if (inp && !inp.disabled && !coarsePointer) {
        if (document.activeElement !== inp) {
          e.preventDefault();
          navigatingRef.current = true; inp.focus(); navigatingRef.current = false;
          lockCell(inp);
        } else if (inp.readOnly) enterEdit(inp, { caretEnd: true }, "edit");
      }
      return;
    }
    const el = cellEl(info.row, info.field);

    if (e.shiftKey && selRef.current) {   // mở rộng vùng, giữ nguyên ô neo
      e.preventDefault();
      selRef.current = nextSel(selRef.current, info.row, info.field, true);
      lockCell(document.activeElement as HTMLInputElement | HTMLTextAreaElement | null);   // thoát sửa + khóa
      paintSel();
      return;
    }
    if (info.field === "_stt") {
      // Cột STT là ô TÍNH — bấm/kéo chỉ để CHỌN (copy nguyên hàng), KHÔNG gõ vào được, kể cả nhãn
      // nhóm A/B/1/2: nhãn do lưới tự đánh theo vị trí, sửa tay chỉ làm lệch thứ tự.
      editingRef.current = false;
    } else if (!coarsePointer && el) {
      if ((e.detail ?? 1) >= 2) {
        // Cú bấm THỨ HAI của nhấp đúp = vào SỬA. KHÔNG preventDefault và mở readOnly NGAY tại
        // mousedown, để chính trình duyệt đặt con trỏ đúng chỗ vừa bấm — trước đây ô bị khoá +
        // chặn mặc định nên con trỏ kẹt ở đầu, rồi onDoubleClick kéo tuột nó về cuối chữ.
        dblFromLockedRef.current = el.readOnly;   // vào từ ô đang KHOÁ → nếp Excel: chỉ đặt con trỏ
        if (document.activeElement !== el) { navigatingRef.current = true; el.focus(); navigatingRef.current = false; }
        enterEdit(el, {}, "edit");
        selRef.current = { anchor: { row: info.row, field: info.field }, focus: { row: info.row, field: info.field } };
        paintSel();
        return;
      }
      // ĐANG SỬA chính ô này mà bấm vào chỗ khác trong chữ → để trình duyệt ĐẶT CON TRỎ ngay chỗ
      // bấm (nếp Excel), chuyển sang chế độ EDIT (mũi tên chạy trong chữ). Trước đây nhánh dưới
      // khoá ô + chặn mặc định, nên đang gõ "…0m5H x 8 tấm" muốn sửa "0m8W" ở giữa thì bấm không
      // vào được — người dùng báo 2026-09-23.
      if (document.activeElement === el && editingRef.current && !el.readOnly) {
        editModeRef.current = "edit";
        return;
      }
      // Bấm 1 lần vào ô KHÁC (hoặc ô đang chọn mà chưa sửa) = CHỌN + KHÓA ô. Muốn sửa: nhấp đúp hoặc F2.
      e.preventDefault();
      if (document.activeElement !== el) { navigatingRef.current = true; el.focus(); navigatingRef.current = false; }
      lockCell(el);
    } else editingRef.current = false;
    selRef.current = { anchor: { row: info.row, field: info.field }, focus: { row: info.row, field: info.field } };
    paintSel();
    const tb = tableRef.current;
    const onOver = (ov: MouseEvent) => { const i2 = cellAddrFromEvent(ov.target as HTMLElement); if (!i2 || !FIELDS.includes(i2.field)) return; const sel = selRef.current; if (sel && (sel.focus.row !== i2.row || sel.focus.field !== i2.field)) { sel.focus = { row: i2.row, field: i2.field }; paintSel(); } };
    const onUp = () => { tb?.removeEventListener("mouseover", onOver); document.removeEventListener("mouseup", onUp); };
    tb?.addEventListener("mouseover", onOver); document.addEventListener("mouseup", onUp);
  };

  // ── autocomplete tên hàm ─────────────────────────────────────────────────────
  const ensureAutoEl = () => { let d = document.querySelector(".fx-auto") as HTMLElement | null; if (!d) { d = document.createElement("div"); d.className = "fx-auto hidden"; document.body.appendChild(d); } return d; };
  const closeAuto = () => { autoRef.current = null; const d = document.querySelector(".fx-auto"); if (d) d.classList.add("hidden"); };
  const acceptAuto = () => { const a = autoRef.current; if (!a) return; const name = a.items[a.idx], input = a.input, val = input.value; const caret = input.selectionStart ?? val.length; const newLeft = val.slice(0, caret).replace(/([A-Za-z]+)$/, name + "("); input.value = newLeft + val.slice(caret); const pos = newLeft.length; try { input.setSelectionRange(pos, pos); } catch { /* */ } closeAuto(); input.focus(); input.dispatchEvent(new Event("input", { bubbles: true })); };
  // Dựng bằng DOM node + textContent (KHÔNG innerHTML nội suy) — hôm nay items là FN_LIST cố định,
  // nhưng nếu mai này autocomplete gợi ý từ dữ liệu người dùng thì vẫn miễn nhiễm XSS.
  const renderAuto = () => { const a = autoRef.current; if (!a) return; const el = ensureAutoEl(); el.textContent = ""; a.items.forEach((n, k) => { const d = document.createElement("div"); d.className = `fx-auto-item${k === a.idx ? " active" : ""}`; d.dataset.k = String(k); d.appendChild(document.createTextNode(n)); const s = document.createElement("span"); s.textContent = "( )"; d.appendChild(s); d.addEventListener("mousedown", (ev) => { ev.preventDefault(); if (autoRef.current) { autoRef.current.idx = k; acceptAuto(); } }); el.appendChild(d); }); };
  const moveAuto = (delta: number) => { const a = autoRef.current; if (!a) return; a.idx = (a.idx + delta + a.items.length) % a.items.length; renderAuto(); };
  const fxAutocomplete = (input: HTMLInputElement | HTMLTextAreaElement) => {
    const val = input.value || ""; const caret = input.selectionStart ?? val.length; const left = val.slice(0, caret);
    if (!left.trim().startsWith("=")) { closeAuto(); return; }
    const m = /([A-Za-z]+)$/.exec(left); if (!m) { closeAuto(); return; }
    const tok = m[1].toUpperCase(); const matches = FN_LIST.filter((n) => n.startsWith(tok) && n !== tok);
    if (!matches.length) { closeAuto(); return; }
    autoRef.current = { input, items: matches, idx: 0 };
    const el = ensureAutoEl(); renderAuto(); const r = input.getBoundingClientRect();
    el.style.left = r.left + "px"; el.style.top = (r.bottom + 2) + "px"; el.style.minWidth = Math.max(120, r.width) + "px"; el.classList.remove("hidden");
  };
  useEffect(() => () => closeAuto(), []);   // dọn dropdown khi gỡ lưới
  // Lưới CÒN GẮN + mảng items đang vẽ — cho hộp hỏi bất đồng bộ (confirmModal gắn thẳng vào <body>, sống
  // ngoài vòng đời React) kiểm lại trước khi thực thi (soát toàn diện đợt 3 L61).
  const conGanRef = useRef(false);
  useEffect(() => { conGanRef.current = true; return () => { conGanRef.current = false; }; }, []);
  const itemsNayRef = useRef(items); itemsNayRef.current = items;

  // ── copy / cut / fill ──────────────────────────────────────────────────────────
  // ô số copy giá trị THÔ (US, không gom nghìn) để Excel nhận; công thức copy nguyên "=…".
  const cellRawForCopy = (i: number, f: string) => { const it = items[i] as Record<string, unknown>;
    if (f === "_stt") return sttText[i] || "";
    if (f === "_amount") return rk[i] === "section" ? String(M.fmtNumCell(sectionSum[i] || 0)) : String(M.fmtNumCell(M.lineAmount(items[i], usesDays, usesShifts))); const fx = (it.formulas as Record<string, string> | undefined)?.[f]; if (fx) return fx; if (NUMERIC.has(f)) { const v = it[f]; return v ? String(v) : ""; } return (it[f] as string) || ""; };
  const onCopyCut = (e: { clipboardData: DataTransfer; preventDefault(): void }, cut: boolean) => {
    flushSoft();
    const sel = selRef.current; const rc = rectOf(sel); if (!rc) return;
    // ĐANG SỬA trong 1 ô → để trình duyệt copy đúng đoạn chữ bôi đen (như Excel ở chế độ sửa).
    // Đang CHỌN ô (kể cả khi nội dung đang bôi đen sẵn) → copy GIÁ TRỊ THÔ của ô/vùng.
    if (editingRef.current && rc.r0 === rc.r1 && rc.c0 === rc.c1) return;
    e.preventDefault();
    const matrix: string[][] = []; const kinds: string[] = [];
    for (let r = rc.r0; r <= rc.r1; r++) { const row: string[] = []; for (let c = rc.c0; c <= rc.c1; c++) row.push(cellRawForCopy(r, FIELDS[c])); matrix.push(row); kinds.push(items[r].kind || "item"); }
    const tsv = cellsToTSV(matrix);   // RFC-4180: ô nhiều dòng được bọc "…" đúng chuẩn
    e.clipboardData.setData("text/plain", tsv);
    e.clipboardData.setData("text/html", cellsToHTML(matrix));   // dán sang Word/Sheets giữ bảng
    const token = ++copyTokenRef.current;
    const labels = [];
    for (let r = rc.r0; r <= rc.r1; r++) labels.push(String((items[r] as Record<string, unknown>).label || ""));
    // tsv nằm TRONG payload: dán sang lưới khác (bảng nội bộ, tab khác) vẫn dựng lại đúng khối này.
    // Trước đây chỉ có token, mà mỗi lưới đếm token riêng từ 0 → token trùng nhau, dán nhầm khối cũ.
    // r0/c0: mốc nguồn để DỊCH THAM CHIẾU công thức theo kiểu Excel khi dán chỗ khác.
    // ẢNH ĐI THEO HÀNG. Cột Hình ảnh không nằm trong FIELDS (không chọn/gõ được) nên trước đây
    // copy/cắt một hàng có ảnh rồi dán chỗ khác thì chữ + số sang, ảnh ở lại hàng cũ; dán đè lên
    // hàng đang có ảnh thì hàng đó giữ ảnh CŨ — ảnh lệch khỏi hạng mục của nó (người dùng báo
    // 2026-09-23). Khối có cột Hạng Mục = đang copy "cái hạng mục" → mang ảnh theo. Chỉ khi cột
    // Hình ảnh đang bật: cột ẩn thì người dùng không thấy ảnh, mang theo là gắn ảnh lén.
    // Khối CHỈ gồm cột Hạng Mục (dù nhiều hàng) là đang chép/sửa TÊN, không phải chép hạng mục — không
    // mang ảnh, như chép một ô tên (soát toàn diện L22). Bản cũ mang ảnh cả khi đó: dán tên của 2 hàng
    // lên 2 hàng khác thì ảnh hàng đích bị thay hoặc xoá, cắt tên thì ảnh bị dời theo.
    const images = showImages && rc.c1 > rc.c0 && FIELDS.slice(rc.c0, rc.c1 + 1).includes("name")
      ? Array.from({ length: rc.r1 - rc.r0 + 1 }, (_, k) => [...((items[rc.r0 + k]?.images || []) as string[])])
      : undefined;
    // qexact: cờ SL CHÍNH XÁC (quantityExact — SL 4 số lẻ nạp từ Excel) của từng hàng. Không mang theo thì
    // hàng dán tính Thành Tiền theo SL làm tròn 1 số lẻ: 0,9075 × 1.000.000 ra 900.000 (soát toàn diện L19).
    const qexact = Array.from({ length: rc.r1 - rc.r0 + 1 }, (_, k) => !!items[rc.r0 + k]?.quantityExact);
    // NS · CHỨNG TỪ · LƯU KHO của bảng nội bộ đi theo "cái hạng mục" (laKhoiHangMuc). Hai ô chọn không nằm
    // trong FIELDS (không gõ/chọn vùng được), còn NS thì nhiều khi nằm NGOÀI khối: bản ed1b5b9 chỉ gửi khi
    // khối trải tới tận cột NS, nên cắt khối Hạng Mục → Ghi chú dời chữ + tiền đi mà để lại hàng nguồn
    // (đã trống) "NS · VAT · lưu kho", còn hàng đích nhận hạng mục không chứng từ. Gửi CẢ BA, mỗi hàng.
    const noiBo: NoiBoHang[] | undefined = cotNoiBo && laKhoiHangMuc(FIELDS.slice(rc.c0, rc.c1 + 1))
      ? Array.from({ length: rc.r1 - rc.r0 + 1 }, (_, k) => {
        const it = items[rc.r0 + k] as Record<string, unknown> | undefined;
        return [(it?.chungTu as string | null | undefined) ?? null, !!it?.luuKho, (it?.ns as string | null | undefined) ?? null];
      })
      : undefined;
    const catId = cut && editable ? `${Date.now().toString(36)}-${++demCat}` : undefined;   // xem CAT_DA_XONG
    try { e.clipboardData.setData("application/x-quanly-grid", JSON.stringify({ token, kinds, labels, tsv, cols: rc.c1 - rc.c0 + 1, c0: rc.c0, r0: rc.r0, fields: FIELDS.slice(rc.c0, rc.c1 + 1), images, qexact, noiBo, catId })); } catch { /* */ }
    copyBufRef.current = { tsv, token, kinds, labels, c0: rc.c0, r0: rc.r0 };
    // CẮT kiểu Excel: chưa xoá gì — chỉ đánh dấu vùng nguồn (viền nét đứt). Dán xong mới xoá
    // nguồn (= DI CHUYỂN); Esc huỷ cắt. Copy thường thì bỏ dấu cắt cũ (nếu có).
    if (cut && editable) cutPendingRef.current = { token, ...rc, images: !!images, noiBo: !!noiBo, keys: items.slice(rc.r0, rc.r1 + 1).map((it) => it._k), catId };
    else cutPendingRef.current = null;
    paintSel();
  };
  const cancelCut = () => { if (cutPendingRef.current) { cutPendingRef.current = null; paintSel(); } };
  // Dán xong khối CẮT nội bộ → xoá vùng nguồn (trừ các ô đã bị chính khối dán đè lên) = DI CHUYỂN.
  // HÀNG NGUỒN TÌM THEO `_k` (soát toàn diện L7): chỉ số lưu lúc Ctrl+X lệch ngay khi bảng chèn/xoá
  // hàng — dán lên hàng NHÓM tự chèn hàng trống dưới nhóm, nguồn nằm dưới trôi xuống, xoá theo chỉ số
  // cũ là xoá trắng hạng mục KHÁC. Hàng nguồn đã bị xoá khỏi bảng thì thôi. Các thao tác sửa bảng
  // khác (gõ, ô chọn / ô tích, Delete, Ctrl+D, chèn/xoá hàng…) huỷ hẳn chế độ cắt như Excel — xem
  // cancelCut ở markEditUndo, ghiSua, removeRow…
  // anhDaSang: ảnh của khối THỰC SỰ đã được ghi sang đích (soát toàn diện L21). cp.images chỉ chốt lúc
  // Ctrl+X; tới lúc dán mà cột Hình ảnh đã tắt, hay khối rơi vào nhánh 1 ô (không bao giờ chép ảnh) thì
  // ảnh không sang được — xoá ở nguồn là ảnh mất hẳn. Không sang → ảnh ở lại hàng nguồn.
  const finishCutMove = (dest: { r0: number; c0: number; r1: number; c1: number }, anhDaSang = false) => {
    const cp = cutPendingRef.current; if (!cp) return;
    cutPendingRef.current = null;
    if (cp.catId) { CAT_DA_XONG.add(cp.catId); if (CAT_DA_XONG.size > 50) CAT_DA_XONG.delete(CAT_DA_XONG.values().next().value as string); }
    const viTri = new Map<number, number>(); items.forEach((it, i) => { if (it._k != null) viTri.set(it._k, i); });
    for (let k = 0; k <= cp.r1 - cp.r0; k++) {
      const key = cp.keys?.[k];
      const r = key != null ? (viTri.get(key) ?? -1) : cp.r0 + k;
      const it = items[r] as Record<string, unknown> | undefined; if (!it) continue;
      for (let c = cp.c0; c <= cp.c1; c++) {
        if (r >= dest.r0 && r <= dest.r1 && c >= dest.c0 && c <= dest.c1) continue;   // ô nguồn nằm trong vùng dán
        const f = FIELDS[c];
        if (RO_FIELDS.has(f)) continue;   // STT là ô tính — ghi vào là để lại thuộc tính rác `_stt` trên hạng mục
        it[f] = NUMERIC.has(f) ? 0 : ""; boCoO(it, f);
        if (f === "quantity") delete it.quantityExact;   // SL đã dời đi — gõ lại SL ở hàng trống này là số thường (L19)
        const fx = it.formulas as Record<string, string> | undefined;
        if (fx) { delete fx[f]; if (!Object.keys(fx).length) delete it.formulas; }
      }
      // Ảnh đã theo khối sang đích (xem onCopyCut) → hàng nguồn nằm ngoài vùng dán thì bỏ ảnh.
      if (cp.images && anhDaSang && !(r >= dest.r0 && r <= dest.r1)) delete it.images;
      // Khối cắt mang cái hạng mục (cp.noiBo — laKhoiHangMuc) → hạng mục đã RỜI hàng nguồn: hàng nguồn ngoài
      // vùng dán về mặc định cả ba trường (NS nằm trong khối thì vòng trên đã xoá ô của nó; nằm ngoài khối thì
      // chỉ còn đường này). Như Delete cùng khối (clearRange). Kể cả khi dán LỆCH CỘT — ba trường khi đó không
      // sang đích (đích vẫn là hạng mục cũ), nhưng nguồn cũng đã mất tên + tiền: giữ lại là hàng trống mang
      // "NS · VAT · lưu kho" rồi được Lưu như thế. Ctrl+Z trả lại cả hai phía.
      if (cp.noiBo && !(r >= dest.r0 && r <= dest.r1)) { it.chungTu = null; it.luuKho = false; it.ns = null; }
    }
  };
  // Tự BẬT "Hiện Thành Tiền nhóm" khi vùng [lo..hi] có nhóm (section/subsection) hệ số ≠ 1 (SL 3, cả SL 0,5 — báo giá #108) — nếu không,
  // sheetSubtotalGrouped ép mult=1 → MẤT hệ số ×N → tổng ÂM THẦM SAI (như SPA autoEnableGroupSub).
  //
  // `truoc` (từ chupNhom, chụp TRƯỚC khi vùng bị ghi): chỉ bật khi thao tác này THẬT SỰ đưa vào một nhóm SL ≠ 1
  // — hàng vốn không phải nhóm mà thành nhóm, hoặc nhóm có SL khác lúc trước. Không có `truoc` thì quét như xưa
  // (dùng khi CẢ HÀNG bị thay bằng dữ liệu mới: dán dựng lại từ Excel). Quét cả hàng mà không so sánh thì điền /
  // dán một cột chữ (ĐVT, Ghi chú, Tên) qua hàng nhóm của báo giá cũ "tắt + SL 3" cũng bật ô và nhân tổng ×3 — và
  // từ khi ô bị khoá, người dùng không còn cách bỏ tích.
  const laNhom = (it?: { kind?: string }) => it?.kind === "section" || it?.kind === "subsection";
  const chupNhom = (lo: number, hi: number): number[] => {
    const r: number[] = [];
    for (let i = lo; i <= hi; i++) r.push(i >= 0 && laNhom(items[i]) ? M.groupMult(items[i]) : 0);
    return r;
  };
  const autoEnableGroupSub = (lo: number, hi: number, truoc?: number[]) => {
    if (groupSubtotal) return;
    for (let i = Math.max(0, lo); i <= hi && i < items.length; i++) {
      const it = items[i];
      if (!laNhom(it)) continue;
      const mult = M.groupMult(it);   // theo SỐ ĐANG HIỆN
      if (mult !== 1 && (!truoc || truoc[i - lo] !== mult)) { onGroupSubtotal?.(true); return; }
    }
  };
  const fillDown = () => {
    const rc = rectOf(selRef.current); if (!rc || rc.r1 <= rc.r0) return;
    ghiSua();
    const nhomTruoc = chupNhom(rc.r0, rc.r1);
    for (let c = rc.c0; c <= rc.c1; c++) { const f = FIELDS[c]; if (RO_FIELDS.has(f)) continue; const top = items[rc.r0] as Record<string, unknown>; for (let r = rc.r0 + 1; r <= rc.r1; r++) {
      if (items[r].kind === "info") continue;
      const it = items[r] as Record<string, unknown>; it[f] = top[f]; boCoO(it, f);
      const tfx = top.formulas as Record<string, string> | undefined;
      if (tfx && tfx[f]) {
        // Chép xuống n hàng thì tham chiếu tụt n hàng — "=G3*E3" ở hàng 3 xuống hàng 5 thành "=G5*E5".
        const moved = shiftFormulaRefs(tfx[f], r - rc.r0, 0, ADDR.map((c) => c.L), items.length);
        if (!it.formulas) it.formulas = {};
        if (moved === null) { (it.formulas as Record<string, string>)[f] = tfx[f]; const w = (it._fxWarn as Record<string, boolean>) || (it._fxWarn = {} as Record<string, boolean>); w[f] = true; }
        else (it.formulas as Record<string, string>)[f] = moved;
      } else if (it.formulas) delete (it.formulas as Record<string, string>)[f];
    } }
    // Chép xuống khối mang CÁI HẠNG MỤC (laKhoiHangMuc — Hạng Mục kèm cột tiền) là THAY hạng mục của các hàng
    // dưới bằng hạng mục hàng đầu → NS · CHỨNG TỪ · LƯU KHO đi theo, như dán (soát vòng 1). Hai ô chọn không
    // nằm trong FIELDS nên vòng trên không bao giờ chạm tới: Ctrl+D Backdrop (VAT, lưu kho) xuống Standee (TM)
    // ra "Backdrop 250.000 · TM · không lưu kho"; khối trải tới NS thì NS của Backdrop mà chứng từ của Standee.
    // Hàng nhóm (không có ô nào) về mặc định — giữ là để ba trường sống ẨN; hàng đầu là nhóm thì cũng thế.
    if (cotNoiBo && laKhoiHangMuc(FIELDS.slice(rc.c0, rc.c1 + 1))) {
      const top = items[rc.r0] as Record<string, unknown>;
      const coO = (x: { kind?: string }) => x.kind !== "section" && x.kind !== "subsection" && x.kind !== "info";
      const [ct, lk, ns]: NoiBoHang = coO(items[rc.r0]) ? [(top.chungTu as string | null | undefined) ?? null, !!top.luuKho, (top.ns as string | null | undefined) ?? null] : NOI_BO_MAC_DINH;
      for (let r = rc.r0 + 1; r <= rc.r1; r++) {
        if (items[r].kind === "info") continue;
        const it = items[r] as Record<string, unknown>;
        if (coO(items[r])) { it.chungTu = ct; it.luuKho = lk; it.ns = ns; } else { it.chungTu = null; it.luuKho = false; it.ns = null; }
      }
    }
    autoEnableGroupSub(rc.r0, rc.r1, nhomTruoc);
    recomputeAll(); onChange();
    syncActiveCell();   // Shift+↓ đã dời tiêu điểm xuống hàng DƯỚI — ô đó vừa bị điền đè (L6)
  };
  // Ctrl/⌘+R — chép ô TRÁI NHẤT của vùng sang các cột còn lại (Excel: Fill Right).
  const fillRight = () => {
    const rc = rectOf(selRef.current); if (!rc || rc.c1 <= rc.c0) return;
    ghiSua();
    const nhomTruoc = chupNhom(rc.r0, rc.r1);
    for (let r = rc.r0; r <= rc.r1; r++) {
      if (items[r]?.kind === "info") continue;
      const it = items[r] as Record<string, unknown>; const src = FIELDS[rc.c0];
      if (RO_FIELDS.has(src)) continue;
      for (let c = rc.c0 + 1; c <= rc.c1; c++) {
        const f = FIELDS[c];
        if (RO_FIELDS.has(f)) continue;
        it[f] = NUMERIC.has(f) === NUMERIC.has(src) ? it[src] : (NUMERIC.has(f) ? (Number(it[src]) || 0) : String(it[src] ?? ""));
        boCoO(it, f);
        const fx = it.formulas as Record<string, string> | undefined;
        if (fx && fx[src]) {
          const dC = addrIdxOfField(f) - addrIdxOfField(src);
          const moved = dC ? shiftFormulaRefs(fx[src], 0, dC, ADDR.map((cc) => cc.L), items.length) : fx[src];
          if (!it.formulas) it.formulas = {};
          if (moved === null) { (it.formulas as Record<string, string>)[f] = fx[src]; const w = (it._fxWarn as Record<string, boolean>) || (it._fxWarn = {} as Record<string, boolean>); w[f] = true; }
          else (it.formulas as Record<string, string>)[f] = moved;
        }
        else if (fx) delete fx[f];
      }
    }
    autoEnableGroupSub(rc.r0, rc.r1, nhomTruoc);
    recomputeAll(); onChange();
    syncActiveCell();   // Shift+→ đã dời tiêu điểm sang ô PHẢI — ô đó vừa bị điền đè (L6)
  };
  // Delete/Backspace khi đang CHỌN ô (không sửa) → xoá sạch nội dung vùng chọn, như Excel.
  const clearRange = () => {
    const rc = rectOf(selRef.current); if (!rc) return;
    ghiSua();
    const noiBoCuaHangMuc = cotNoiBo && laKhoiHangMuc(FIELDS.slice(rc.c0, rc.c1 + 1));
    for (let r = rc.r0; r <= rc.r1; r++) {
      const it = items[r] as Record<string, unknown> | undefined; if (!it) continue;
      for (let c = rc.c0; c <= rc.c1; c++) {
        const f = FIELDS[c];
        if (RO_FIELDS.has(f)) continue;
        it[f] = NUMERIC.has(f) ? 0 : ""; boCoO(it, f);
        const fx = it.formulas as Record<string, string> | undefined;
        if (fx) { delete fx[f]; if (!Object.keys(fx).length) delete it.formulas; }
      }
      // Xoá khối mang CÁI HẠNG MỤC (Hạng Mục kèm cột tiền — laKhoiHangMuc; Shift+Space cả hàng cũng thế) là
      // xoá hạng mục → NS · CHỨNG TỪ · LƯU KHO của nó về mặc định, như CẮT cùng khối (finishCutMove). Hai ô
      // chọn nằm ngoài FIELDS nên vòng trên không chạm tới: hàng trống còn "VAT · lưu kho", Lưu xuống như thế
      // và màn kế toán hiện một hàng "—" có HĐ VAT (soát vòng 1). Chỉ xoá chữ (tên / ĐVT / NS) thì không đụng.
      if (noiBoCuaHangMuc) { it.chungTu = null; it.luuKho = false; it.ns = null; }
    }
    recomputeAll(); onChange();
    // Ô đang focus bị effect đồng-bộ BỎ QUA → tự dọn giá trị hiển thị + mốc ESC.
    const ae = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (ae?.getAttribute?.("data-f")) { ae.value = ""; if (ae.dataset) { ae.dataset.escVal = ""; delete ae.dataset.escSo; delete ae.dataset.escLoi; } }
  };

  // ── row ops (CHÈN ngay dưới ô đang chọn — như Excel/SPA, không đẩy xuống cuối) ──
  const insertIndex = () => { const sel = selRef.current; return sel ? Math.max(sel.anchor.row, sel.focus.row) + 1 : items.length; };
  // Chèn/xoá hàng làm mọi tham chiếu phía dưới lệch đi — Excel tự dịch, ở đây cũng phải làm, kẻo
  // "=E5" lặng lẽ trỏ sang hạng mục khác (chèn) hoặc trỏ vào hàng đã mất rồi trả 0 (xoá).
  // at: chỉ số hàng 0-based nơi chèn/xoá; delta: +n chèn, -n xoá.
  // "dịch tham chiếu + splice" là MỘT thao tác không tách rời — xem web/src/lib/rowEdit.ts.
  // Trước đây mỗi đường chèn/xoá tự gọi hai bước, và `insertCatalogRows` quên bước dịch → công
  // thức trỏ sai hạng mục, tức SAI TIỀN, không cảnh báo. Nay muốn chèn thì phải qua hai hàm này.
  const chen = (at: number, rows: ItemK[]) => insertRows(items as unknown as RowLike[], at, rows as unknown as RowLike[], adjustRefsForRowEdit);
  const xoa = (at: number, n: number) => removeRows(items as unknown as RowLike[], at, n, adjustRefsForRowEdit);
  // Chèn/xoá hàng huỷ chế độ cắt đang chờ (như Excel): toạ độ viền nét đứt đã lệch khỏi hàng nguồn (L7).
  const pushItem = (it: ItemK) => { pushUndo(); cancelCut(); it._k = nextK(); const at = insertIndex(); chen(at, [it]); recomputeAll(); onChange(); focusCell(at, "name"); };
  const addItem = () => pushItem(M.blankItem(usesDays, usesShifts));
  const addSection = () => pushItem(M.blankSection());
  const addSubSection = () => pushItem(M.blankSubSection());
  const addInfo = () => pushItem(M.blankInfo());
  const removeRow = (i: number) => { if (chanXoaI(i)) { toast("Hàng đã duyệt / đã gửi duyệt bị khoá — không xoá được", "error"); return; } pushUndo(); cancelCut(); xoa(i, 1); recomputeAll(); const sel = selRef.current; if (sel) { const max = items.length - 1; if (max < 0) selRef.current = null; else { sel.anchor.row = Math.min(sel.anchor.row, max); sel.focus.row = Math.min(sel.focus.row, max); } } onChange(); toast("Đã xóa dòng — nhấn Ctrl+Z để hoàn tác", "info"); };

  // ── gợi ý kích thước theo rạp (danh mục từ /api/venues/catalog) ───────────────
  const closeSug = () => setSug(null);
  // Gõ ≥2 ký tự vào ô Hạng Mục của hàng MỤC (tenHang) → tra danh mục (không dấu) và mở dropdown ngay dưới ô. Ô tên của
  // hàng nhóm / nhóm con / dòng thông tin (tenNhom) gõ thì KHÔNG mở — Alt+↓ (onGridKeyDown, lưới có fxBar) thì mở được
  // ở mọi ô tên (data-f="name").
  const sugTimer = useRef(0);
  const nameSuggest = (i: number, el: HTMLTextAreaElement) => {
    // Gõ liên tục thì đừng tra danh mục từng phím: mỗi lần có kết quả là một lần setState, mà
    // setState ở đây vẽ lại cả lưới (đo được 73ms mỗi phím ở 1000 dòng). Chờ ngưng gõ 150ms.
    if (sugTimer.current) { clearTimeout(sugTimer.current); sugTimer.current = 0; }
    const q0 = (el.value || "").trim();
    if (!editable || q0.length < 2 || q0.startsWith("=")) { closeSug(); return; }
    sugTimer.current = window.setTimeout(() => { sugTimer.current = 0; nameSuggestNow(i, el); }, 150);
  };
  const nameSuggestNow = (i: number, el: HTMLTextAreaElement) => {
    const q = (el.value || "").trim();
    if (!editable || q.length < 2 || q.startsWith("=")) { closeSug(); return; }
    loadCatalog().then((cat) => {
      if (document.activeElement !== el) return;                   // đã rời ô trong lúc chờ tải
      const cur = (el.value || "").trim();
      if (cur.length < 2) { closeSug(); return; }
      const found = searchEntries(cat, cur, 8);
      if (!found.length) { closeSug(); return; }
      const r = el.getBoundingClientRect();
      setSug({ i, el, items: found, idx: -1, rect: { left: r.left, top: r.bottom + 2, width: r.width } });
    }).catch(() => closeSug());   // chưa có file danh mục → im lặng, lưới chạy như thường
  };
  // Chọn 1 gợi ý → điền tên + KT + ĐVT + SL(m²) rồi nhảy tới ô Đơn giá.
  const applySug = (s: Sug, k: number) => {
    const en = s.items[k]; if (!en) return;
    pushUndo();
    // Hàng NHÓM / nhóm con cũng mở được gợi ý — CHỈ bằng Alt+↓ (gõ tên nhóm đi tenNhom, không gọi nameSuggest): gợi ý
    // điền cả Số Lượng, nên phải đi cùng luật tự bật như gõ / dán vào ô SL — không thì nhóm thành SL ≠ 1 mà ô "Thành Tiền
    // nhóm" đang tắt và không khoá (tổng sai im lặng). Chụp hệ số nhóm TRƯỚC khi điền để báo giá cũ "tắt + SL 3" mà gợi ý
    // không đổi SL không bị bật hộ.
    const nhomTruoc = chupNhom(s.i, s.i);
    fillItemFromEntry(items[s.i] as Record<string, unknown>, en);
    autoEnableGroupSub(s.i, s.i, nhomTruoc);
    // Ô Hạng Mục đang focus nên effect đồng-bộ-ô sẽ BỎ QUA nó → tự set giá trị hiển thị ngay.
    s.el.value = (items[s.i].name as string) || ""; autoGrow(s.el);
    closeSug(); onChange(); focusCell(s.i, "unitPrice");
  };
  // Chèn hàng loạt từ modal "Chèn từ rạp" — mỗi hạng mục 1 dòng, đã điền sẵn kích thước.
  const insertCatalogRows = (list: VenueEntry[]) => {
    if (!list.length) return;
    pushUndo(); cancelCut();
    const at = insertIndex();
    const rows = list.map((en) => {
      const it = M.blankItem(usesDays, usesShifts) as ItemK; it._k = nextK();
      fillItemFromEntry(it as unknown as Record<string, unknown>, en);
      return it;
    });
    chen(at, rows);       // TRƯỚC ĐÂY: splice trần, không dịch tham chiếu → công thức trỏ lệch
    recomputeAll();       // TRƯỚC ĐÂY: thiếu → bảng còn hiện số CŨ tới lần gõ kế tiếp
    onChange();
    toast(`Đã chèn ${list.length} hạng mục kèm kích thước — điền nốt Đơn giá là xong`, "success");
  };

  // ── undo/redo + dán Excel khối ─────────────────────────────────────────────────
  // Ô ĐANG focus bị effect đồng-bộ-ô BỎ QUA (để không cướp chữ người dùng đang gõ) → sau undo/redo
  // nó vẫn hiện chữ cũ trong khi cả bảng đã lùi. Tự vẽ lại đúng một ô đó cho khớp model.
  // Dán / điền hàng loạt cũng phải gọi (soát toàn diện L6): ô đang chọn hiện số CŨ trong khi model đã
  // theo số mới, mà onGridBlur luôn chốt `el.value` → rời ô là số cũ đè ngược vào model, công thức
  // vừa dán mất. Đọc hàng từ `data-row` nên chỉ gọi khi chỉ số hàng chưa lệch (không chèn/xoá hàng
  // từ lần vẽ trước) — dán khối có thể chèn hàng nên đi đường focusCell(…, dongBo) trong effect.
  // hang: chỉ số hàng MỚI của ô đang focus khi nơi gọi đã biết (restore dò lại theo `_k`) — `data-row`
  // chỉ đúng tới lượt vẽ kế tiếp.
  const syncActiveCell = (hang?: number) => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    const f = el?.getAttribute?.("data-f"); const tr = el?.closest?.("tr[data-row]");
    if (!f || !tr || !el || !tableRef.current?.contains(el)) return;   // ô của lưới KHÁC → không phải việc của lưới này
    const i = hang ?? parseInt(tr.getAttribute("data-row") || "-1", 10);
    const rec = items[i] as Record<string, unknown> | undefined;
    if (!rec) return;
    const fx = (rec.formulas as Record<string, string> | undefined)?.[f];
    const want = fx ?? (NUMERIC.has(f) ? fmtField(i, f, rec[f]) : ((rec[f] as string) ?? ""));
    if (el.value !== want) {
      el.value = want;
      if (el.tagName === "TEXTAREA") autoGrow(el as HTMLTextAreaElement);
      fitCell(el); highlightActiveFormulaRefs(want);   // như lúc vào ô (onGridFocus): ô nới theo chữ, sáng ô tham chiếu
    }
    el.dataset.escVal = el.value;      // mốc ESC phải theo giá trị SAU khi lùi
    nhoMocEscDo(el, i, f);             // …cả số/cờ đỏ: mốc cũ của lúc vào ô mà Esc trả về là số/cờ của trạng thái đã lùi mất
    editUndoRef.current = null;        // phiên gõ cũ đã bị lùi → gõ tiếp phải ghi mốc MỚI
  };
  // Ctrl+Enter CHỐT rồi Ở LẠI ô: chỉ dời mốc Esc + mốc hoàn tác như syncActiveCell, KHÔNG viết lại chữ
  // trong ô. Chữ trong ô chính là chuỗi commitCell vừa đọc nên đã khớp model; syncActiveCell viết lại theo
  // fmtField — dạng hiển thị chỉ giữ 1 số lẻ — rồi lần rời ô kế tiếp onGridBlur chốt đúng chuỗi đã làm tròn
  // đó: Đơn Giá 1234,56 thành 1234,6, SL 2,25 thành 2,3 (hồi quy của 4e84e04, soát toàn diện đợt 5).
  const doiMocEscTaiCho = (el: HTMLInputElement | HTMLTextAreaElement | null, i: number, f: string) => {
    if (!el) return;
    el.dataset.escVal = el.value;
    nhoMocEscDo(el, i, f);
    editUndoRef.current = null;
  };
  // SAU KHI LÙI/TIẾN, SỐ HÀNG CÓ THỂ ÍT ĐI (lùi một lần dán 129 dòng) nhưng vùng chọn vẫn trỏ tới
  // các hàng vừa mất → ô "Đếm/TB/Tổng" đọc `items[r]` = undefined và cả trang sập "Không tải được
  // trang" (người dùng báo 2026-09-23, quote #284 trên dev). Co vùng chọn về số hàng còn lại, bỏ
  // dấu cắt đang chờ (toạ độ của nó cũng đã mất nghĩa).
  // Mốc undo lưu ảnh dưới dạng mã trỏ vào kho ảnh dùng chung (GRID-09) → giải bằng khoAnhRef.
  // ẢNH ĐỔI MÀ CHỮ KÝ DÒNG KHÔNG THẤY (soát toàn diện L4): chuKy chỉ lấy ĐỘ DÀI từng ảnh, còn imgVer
  // chỉ tăng khi thêm/xoá/dán ảnh. Lùi/tiến trả một hàng về ảnh KHÁC nhưng dài đúng bằng (mọi ô khác
  // như cũ) thì DongNho bỏ qua dòng — <img> hiện ảnh cũ, bấm phóng lại ra ảnh trong model. Chỉ tăng
  // imgVer đúng ca đó: tăng mỗi lần undo là vẽ lại MỌI dòng (imgVer nằm trong cauHinhSig). So ===
  // giữa chuỗi ảnh rẻ: thường cùng một thực thể từ kho ảnh, khác thì dừng ở ký tự khác đầu tiên.
  const anhDoiCungDoDai = (truoc: Map<number | undefined, string[]>) => items.some((it) => {
    const a = truoc.get(it._k), b = (it.images || []) as string[];
    return !!a && a.length === b.length && a.some((x, j) => x !== b[j] && x.length === b[j].length);
  });
  const restore = (json: string) => {
    const anhTruoc = new Map(items.map((it) => [it._k, (it.images || []) as string[]]));
    // Hạng mục của ô đang focus, nhận theo `_k` TRƯỚC khi thay model. Lùi một lần chèn/xoá hàng làm chỉ
    // số dời đi mà `data-row` của ô chưa kịp vẽ lại: đọc theo `data-row` là vẽ chữ của hạng mục KHÁC vào
    // ô, rời ô là chữ đó bị chốt đè lên hạng mục đang focus (chèn hàng → bấm hàng dưới → Ctrl+Z: X
    // thành Y). Cùng họ với soát toàn diện L6.
    const trDangChon = (document.activeElement as HTMLElement | null)?.closest?.("tr[data-row]");
    const kDangChon = trDangChon && tableRef.current?.contains(trDangChon) ? items[parseInt(trDangChon.getAttribute("data-row") || "-1", 10)]?._k : undefined;
    const arr = khoAnhRef.current.parse<ItemK[]>(json.slice(1)); arr.forEach((it) => { if (it._k == null) it._k = nextK(); });
    items.splice(0, items.length, ...arr);
    // Ô "Thành Tiền nhóm" nằm trong MỐC (ký tự đầu, xem snap) nên lùi/tiến trả nó về đúng trạng thái lúc chụp
    // KHI mốc có nhóm SL ≠ 1 — chỉ khi đó cờ mới đổi được tổng (SL nhóm 1 / trống / 0 thì hệ số vẫn ×1, để yên cờ người
    // dùng vừa tự đặt):
    //  · mốc ĐANG BẬT mà ô đã bị bỏ tích (SL nhóm 2 → về 1 → bỏ tích → Ctrl+Z): bật lại + nói vì sao, kẻo tổng
    //    sai im lặng;
    //  · mốc ĐANG TẮT (chỉ có ở báo giá cũ đã lưu "tắt + nhóm SL ≠ 1") mà ô đã bị bật giữa chừng — bởi tự bật
    //    khi gõ / điền, hoặc do người dùng tích: trả về TẮT, đúng tổng đã lưu. Không trả thì "xoá nhóm rồi
    //    Ctrl+Z" là bật + khoá ô và nhân tổng ×N, và người dùng không còn cách quay lại.
    if (coNhomNhanHeSo(items)) {
      const batLucChup = json.charAt(0) === "1";
      if (batLucChup && !groupSubtotal) tuBatNhomGianTiep();
      else if (!batLucChup && groupSubtotal) tuTatNhomGianTiep();
    }
    const last = Math.max(0, items.length - 1);
    const sel = selRef.current;
    if (sel) { sel.anchor.row = Math.min(sel.anchor.row, last); sel.focus.row = Math.min(sel.focus.row, last); }
    cutPendingRef.current = null;
    recomputeAll(); onChange();
    // Hàng của ô đã mất (lùi lần chèn chính nó) → ô sắp bị gỡ; vẫn đồng bộ theo `data-row` như cũ để
    // nếu trình duyệt kịp phát blur lúc gỡ thì chữ chốt lại đúng là chữ của hàng mang chỉ số đó.
    const moi = kDangChon == null ? -1 : items.findIndex((it) => it._k === kDangChon);
    syncActiveCell(moi >= 0 ? moi : undefined);
    if (anhDoiCungDoDai(anhTruoc)) setImgVer((v) => v + 1);
  };
  const doUndo = () => { flushSoft(); const prev = histRef.current.stepBack(snap); if (prev !== null) restore(prev); };
  const doRedo = () => { flushSoft(); const next = histRef.current.stepForward(snap); if (next !== null) restore(next); };
  // đặt 1 ô khi dán: công thức "=…" giữ nguyên; số dùng parseLooseNumber (VN/US an toàn); text gọn dòng.
  // dRow/dCol: khối được dán dời đi bao nhiêu hàng/cột so với chỗ copy → DỊCH tham chiếu trong công
  // thức đúng nếp Excel ("=G3*E3" copy ở hàng 3 dán xuống hàng 7 thành "=G7*E7"; $ khoá thì giữ).
  // Dịch ra ngoài bảng (Excel trả #REF!) → giữ nguyên công thức gốc và đánh dấu ô ĐỎ để người dùng
  // thấy mà sửa, thay vì âm thầm tính ra số sai.
  // noiBo: ô chép TỪ CHÍNH LƯỚI (có payload application/x-quanly-grid) VÀ ô nguồn là trường số
  // (xem soThoNguon trong onPaste). cellRawForCopy xuất số
  // THÔ bằng String(number) ("2.675", "1500000") → đọc thẳng bằng Number(), KHÔNG đoán nghìn/thập
  // phân. Trước đây mọi ô số đi qua parseLooseNumber → "2.675" (SL 2,675 m²) khớp mẫu nghìn VN và
  // thành 2675: chép-dán NGAY TRONG app đã nhân Thành Tiền lên 1000 lần.
  // Nguồn NGOÀI (Excel/Sheets): SL/Ngày là SỐ ĐO → parseLooseDecimal (một dấu = thập phân, khớp
  // reconstructExportRows); Đơn giá là tiền VND → parseLooseNumber (một dấu + 3 số = nghìn).
  // KHỐI dán từ nguồn ngoài: suy quy ước số của CẢ khối trước (suyQuyUocSo — vd có "1.500.000" hay
  // Đơn giá "250.000" thì máy nguồn là locale VN) rồi đọc mọi ô theo quy ước đó: SL "1.500" cái từ
  // Excel VN ra 1500, không hụt 1000 lần. Chỉ khi KHÔNG suy được (ô đơn lẻ, khối không có ô nào rõ
  // ràng, hoặc tín hiệu mâu thuẫn) mới rơi về cách đoán theo cột ở trên — lúc đó SL "1.500" vẫn là
  // 1,5: sai về phía nhỏ thì Thành Tiền tụt rõ ràng, còn đọc nhầm 2,675 thành 2675 thì phình nghìn lần.
  // Trước cả quy ước khối là GIÁ TRỊ GỐC của chính ô trong text/html (Excel x:num, Sheets, Calc — xem
  // onPaste): có nó thì "1.500" không còn mơ hồ. Không có (dán từ Zalo/Word) mà ô vẫn mơ hồ → đọc 1,5
  // và CẢNH BÁO (moHo), không để hụt tiền im lặng (soát chéo grid#8).
  // Quy ước của khối chỉ áp cho ô KHỚP khuôn của nó (khopQuyUoc): khối gõ tay lẫn "13.5" với
  // "250.000" thì SL 13.5 vẫn là 13.5, không bị bỏ "." thành 135.
  // moHo: gom ô SL/Ngày MƠ HỒ ("1.500" — nghìn hay thập phân?) phải rơi tới cách đoán theo cột, để
  // onPaste cảnh báo thay vì hụt tiền 1000 lần im lặng (soát chéo grid#8).
  const parseSoDan = (f: string, v: string, noiBo: boolean, quyUoc: QuyUocSo | null = null, moHo?: string[]): number => {
    if (noiBo) { const n = Number(v.trim()); if (Number.isFinite(n)) return n; }
    if (quyUoc && khopQuyUoc(v, quyUoc)) return parseTheoQuyUoc(v, quyUoc);
    if (f === "unitPrice") return parseLooseNumber(v);
    if (moHo && soMoHoNghin(v)) moHo.push(v.trim());
    return parseLooseDecimal(v);
  };
  // bao: gom cảnh báo của CẢ lượt dán để onPaste báo một lần — moHo (ô SL/Ngày mơ hồ, grid#8), khongSo
  // (ô chữ ở cột số đọc ra 0 — chuKhongRaSo, cùng luật với cảnh báo dòng của bộ nhập Excel; soát toàn diện
  // đợt 5: "ĐG1.500.000", "Liên hệ" dán vào Đơn Giá từng về 0 im lặng) và boiSo (ô "1.5tr" / "500k" đã được
  // NHÂN theo hậu tố bội số — báo "đã hiểu …" để người dùng soát lại, đợt 5).
  const pasteCellVal = (i: number, f: string, val: string, dRow = 0, dCol = 0, noiBo = false, quyUoc: QuyUocSo | null = null, bao?: BaoDan) => {
    const it = items[i] as Record<string, unknown>;
    boCoO(it, f);   // nội dung mới thay hẳn ô cũ — cờ đỏ cũ không còn nghĩa
    if (val.trim().startsWith("=")) {
      let fx = val.trim();
      if (dRow || dCol) {
        const moved = shiftFormulaRefs(fx, dRow, dCol, ADDR.map((c) => c.L), items.length);
        if (moved === null) { const w = (it._fxWarn as Record<string, boolean>) || (it._fxWarn = {} as Record<string, boolean>); w[f] = true; }
        else fx = moved;
      }
      if (!it.formulas) it.formulas = {}; (it.formulas as Record<string, string>)[f] = fx; it[f] = NUMERIC.has(f) ? 0 : fx; return;
    }
    if (it.formulas && (it.formulas as Record<string, string>)[f]) delete (it.formulas as Record<string, string>)[f];
    it[f] = NUMERIC.has(f) ? (val.trim() === "" ? 0 : parseSoDan(f, val, noiBo, quyUoc, bao?.moHo)) : (MULTILINE.has(f) ? val : val.trim().replace(/\s+/g, " "));
    if (bao && NUMERIC.has(f)) {
      const n = Number(it[f]) || 0;
      if (chuKhongRaSo(val, n)) bao.khongSo.push(val.trim());
      else if (n && coBoiSo(val)) bao.boiSo.push([val.trim(), n]);
    }
    // SL là PHẦN TRĂM ("12,5%" → 0,125): Excel tính Thành Tiền theo đúng 12,5%, còn SL thường bị làm tròn
    // 1 số lẻ (0,1) → lệch tiền. Bật cờ SL chính xác (4 số lẻ) — đúng nghĩa cờ này: dòng Excel ngoài có
    // Thành Tiền tính theo số gốc (L15). "10%" = 0,1 vốn đã đủ 1 số lẻ thì không cần.
    if (f === "quantity" && !noiBo && laPhanTram(val)) { const n = Number(it[f]) || 0; if (M.qtyRound(n) !== M.qtyExact(n)) it.quantityExact = true; }
  };
  const onPaste = (e: { clipboardData: DataTransfer; target: EventTarget | null; preventDefault(): void }) => {
    if (!editable) return;
    // Đang đứng ở ô chọn / ô tích (không có vùng chọn): dán rơi về ô chữ nhớ lần trước (focusRef) là ghi
    // vào chỗ người dùng không nhìn — thà không làm gì, như dán vào một ô danh sách của Excel.
    if ((e.target as HTMLElement | null)?.closest?.("[data-oc]")) return;
    // Ô HÌNH ẢNH đang giữ tiêu điểm: Ctrl+V chỉ nhận ẢNH trong clipboard và đi đúng đường chọn tệp
    // (addImages → fileToImg nén JPEG, tối đa IMG_MAX ảnh/ô, một mốc hoàn tác). Chữ/khối ô thì KHÔNG
    // rơi xuống nhánh dán ô bên dưới — nhánh đó dán vào ô nhớ lần trước (focusRef), tức chỗ người dùng
    // không nhìn — mà báo cho biết ô này chỉ nhận ảnh.
    const oAnh = (e.target as HTMLElement | null)?.closest?.("[data-o-anh]");
    if (oAnh) {
      e.preventDefault();
      const tr = oAnh.closest("tr[data-row]");
      const i = tr ? parseInt(tr.getAttribute("data-row") || "-1", 10) : -1;
      if (i < 0 || i >= items.length) return;
      const anh = anhTrongClipboard(e.clipboardData);
      if (anh.length) void addImages(i, anh);
      else toast("Ô Hình ảnh chỉ nhận ẢNH — chụp màn hình hoặc \"Sao chép hình ảnh\" rồi Ctrl+V vào đây", "info");
      return;
    }
    flushSoft();
    const ae = document.activeElement as HTMLElement | null;
    const f0 = (e.target as HTMLElement)?.getAttribute?.("data-f") || ae?.getAttribute?.("data-f");
    const sel = selRef.current;
    let startRow = sel ? rectOf(sel)!.r0 : (focusRef.current?.i ?? 0);
    const COL_NAME = FIELDS.indexOf("name");   // cột DỮ LIỆU đầu tiên (FIELDS[0] là "_stt", ô tính)
    let startCol = f0 && FIELDS.includes(f0) ? FIELDS.indexOf(f0) : (sel ? rectOf(sel)!.c0 : COL_NAME);
    if (RO_FIELDS.has(FIELDS[startCol])) startCol = COL_NAME;   // vùng chọn bắt đầu ở cột STT → dán từ Hạng Mục
    let internal: { token: number; kinds?: string[]; labels?: string[]; tsv?: string; cols?: number; c0?: number; r0?: number; fields?: string[]; images?: string[][]; qexact?: boolean[]; noiBo?: NoiBoHang[]; catId?: string } | null = null;
    try { const raw = e.clipboardData.getData("application/x-quanly-grid"); if (raw) internal = JSON.parse(raw); } catch { /* */ }
    // Khối là vùng CẮT đang chờ của CHÍNH lưới này → dán = DI CHUYỂN. So bằng mã cắt duy nhất, không
    // bằng token (bộ đếm riêng từng lưới — trùng giữa hai lưới). Tính TRƯỚC finishCutMove (nó xoá dấu cắt).
    const laCatCuaLuoi = !!(internal?.catId && cutPendingRef.current?.catId === internal.catId);
    // Khối CẮT ở nơi khác — sheet khác (đổi sheet dựng lại lưới, dấu cắt mất), bảng khác trên trang — hoặc
    // chế độ cắt đã huỷ (Esc, gõ, chèn/xoá hàng): dán ở đây chỉ là CHÉP, nguồn không bị xoá. Bản cũ im
    // lặng, viền nét đứt đã biến mất nên người dùng tưởng đã di chuyển → hạng mục tính tiền HAI lần (L20).
    const baoChiChep = () => {
      if (!internal?.catId || laCatCuaLuoi || CAT_DA_XONG.has(internal.catId)) return;
      toast("⚠️ Đã CHÉP sang đây, KHÔNG phải di chuyển — vùng vừa cắt (ở sheet/bảng khác, hoặc chế độ cắt đã huỷ) vẫn giữ nguyên; xoá tay ở đó nếu muốn chuyển đi", "error");
    };
    // SL chép TỪ ô SL trong app → cờ SL chính xác theo hàng nguồn (L19): nguồn có cờ thì bật, nguồn là
    // hàng thường thì bỏ (dán đè lên hàng đang có cờ). Dán từ ngoài / từ cột khác thì không đụng cờ.
    const coSlTheoNguon = (ri: number, r: number, f: string, fSrc: string | undefined) => {
      if (f !== "quantity" || fSrc !== "quantity" || !internal?.qexact) return;
      const it = items[ri] as Record<string, unknown> | undefined; if (!it) return;
      if (internal.qexact[r]) it.quantityExact = true; else delete it.quantityExact;
    };
    // Số THÔ (Number()) chỉ đúng khi ô NGUỒN là trường số: cellRawForCopy xuất String(number) cho
    // SL/Đơn giá/Ngày, còn ô chữ (Ghi chú gõ "95.000") và ô tính (Thành tiền đã gom nghìn) đi
    // nguyên văn — đọc chúng bằng Number() thì "95.000" thành 95, Đơn giá hụt 1000 lần (soát chéo
    // grid#9). Ô nguồn không phải số → đọc như nguồn ngoài.
    const soThoNguon = (c: number) => !!internal && NUMERIC.has(internal.fields?.[c] ?? "");
    const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text") || "";
    // grid#8: text/plain chỉ chở chuỗi ô HIỆN ra — "1.500" từ Excel VN (1500) và từ Excel US (1,5) giống
    // hệt nhau. text/html cùng lần chép có giá trị gốc của ô số (xem giaTriGocTuHtml) → phân định từng ô.
    // Chép trong lưới thì đã có số thô, khỏi cần.
    const gocHtml = internal ? null : giaTriGocTuHtml(e.clipboardData.getData("text/html"));
    if (!text && !internal) return;
    // Khối nội bộ mang theo LUÔN nội dung TSV → dán sang lưới khác/tab khác vẫn dựng đúng khối đó.
    // Trước đây chỉ so token với bộ đệm cục bộ, mà mỗi lưới đếm token riêng từ 0 nên token trùng
    // nhau giữa hai lưới → dán ra khối CŨ của lưới kia.
    const sameBlock = !!(internal && (internal.tsv != null || (copyBufRef.current && internal.token === copyBufRef.current.token)));
    const rows = parseClipboardTSV(internal?.tsv ?? (sameBlock && copyBufRef.current ? copyBufRef.current.tsv : text));
    // Nếu user copy LUÔN hàng tiêu đề ("STT|Hạng Mục|…") → đọc nó để MAP cột theo file nguồn (dán
    // đúng dù sheet đích khác template, vd nguồn KHÔNG ngày dán vào sheet CÓ ngày), rồi bỏ hàng đó.
    let hdrRoles: string[] | null = null;
    if (rows.length > 1 && isHeaderRow(rows[0])) { hdrRoles = headerToRoles(rows[0]); rows.splice(0, 1); }
    // Bảng HTML lệch hàng/cột so với TSV (nguồn lạ, cột ẩn…) → không biết ô nào ứng ô nào: bỏ, không đoán.
    const goc0 = gocHtml && hdrRoles ? gocHtml.slice(1) : gocHtml;
    const goc = goc0 && goc0.length === rows.length && rows.every((row, k) => goc0[k].length >= row.length) ? goc0 : null;
    const quGoc = (r: number, c: number) => quyUocTheoGiaTriGoc(rows[r]?.[c] ?? "", goc?.[r]?.[c]);
    // Ô SL/Ngày vẫn mơ hồ sau mọi cách phân định (không HTML, không tín hiệu khối) → đọc thập phân
    // như GRID-01 đã chọn, nhưng BÁO để người dùng Ctrl+Z nếu ý là hàng nghìn.
    const bao: BaoDan = { moHo: [], khongSo: [], boiSo: [] };
    const { moHo, khongSo, boiSo } = bao;
    const baoSoDan = () => {
      if (moHo.length) {
        const v = moHo[0], thapPhan = parseLooseDecimal(v).toLocaleString("vi-VN", { maximumFractionDigits: 6 });
        toast(new Set(moHo).size === 1
          ? `⚠️ Ô "${v}" đã đọc là ${thapPhan} — nếu ý là ${parseLooseNumber(v)} thì Ctrl+Z rồi gõ tay`
          : `⚠️ ${moHo.length} ô SL/Số ngày dạng "${v}" đã đọc là số thập phân (${thapPhan}) — nếu ý là hàng nghìn thì Ctrl+Z rồi gõ tay`, "error");
      }
      // Ô chữ ở cột số đọc ra 0: MỘT toast cho cả lượt dán (khối 500 hàng không được bắn 500 hộp). Ô số 0 hiện
      // trống, và SL nhóm / Số Ngày trống thì app tính ×1 — "đã để trống" đúng cho cả ba cột.
      if (khongSo.length) {
        const v = khongSo[0].length > 40 ? khongSo[0].slice(0, 40) + "…" : khongSo[0];
        toast(khongSo.length === 1
          ? `⚠️ Ô dán "${v}" không đọc được số — đã để trống, cần nhập lại`
          : `⚠️ ${khongSo.length} ô dán vào cột số không đọc được số (vd "${v}") — đã để trống, cần nhập lại`, "error");
      }
      if (boiSo.length) {
        const [v, n] = boiSo[0], soHieu = n.toLocaleString("vi-VN", { maximumFractionDigits: 4 });
        toast(boiSo.length === 1
          ? `Đã hiểu "${v}" = ${soHieu} — kiểm tra lại nếu không đúng ý`
          : `${boiSo.length} ô có hậu tố bội số đã được nhân (vd đã hiểu "${v}" = ${soHieu}) — kiểm tra lại nếu không đúng ý`, "info");
      }
    };
    const isGrid = rows.length > 1 || (rows[0] && rows[0].length > 1);
    // GRID-05: ĐANG SỬA một ô nhiều dòng (Hạng Mục / Ghi chú) mà dán văn bản nhiều dòng MỘT cột (mô tả
    // chép từ Zalo/Word) → để trình duyệt chèn nguyên văn tại con trỏ, như Excel ở chế độ sửa. Bản cũ
    // coi là khối nhiều hàng và GHI ĐÈ Hạng Mục của các hàng bên dưới. Ô đang CHỌN (chưa sửa) thì vẫn
    // dán khối phủ nhiều hàng như Excel.
    if (isGrid && editingRef.current && !internal && f0 && MULTILINE.has(f0) && rows.every((r) => r.length === 1)) return;

    // 1 giá trị đơn lẻ.
    if (!isGrid) {
      const val = rows[0][0];
      const rc = rectOf(sel);
      // Khối là vùng CẮT đang chờ của chính lưới này (laCatCuaLuoi) → dán = DI CHUYỂN (xoá nguồn sau khi ghi đích).
      const movingCut = sameBlock && laCatCuaLuoi;
      // CHÉP MỘT Ô công thức trong app → dịch tham chiếu theo ô ĐÍCH như Excel (soát toàn diện L9): bản
      // cũ luôn dịch 0 hàng/0 cột nên "=D1*1000" dán xuống cả cột vẫn trỏ về hàng nguồn, Thành Tiền sai
      // mà không báo gì (Ctrl+D thì dịch đúng). CẮT–dán là DI CHUYỂN → giữ nguyên tham chiếu (Excel).
      // Dán từ Excel ngoài (không có payload nội bộ) thì không biết ô nguồn ở đâu → không dịch.
      const fSrc1 = internal?.cols === 1 ? internal.fields?.[0] : undefined;
      const dich1 = (r: number, f: string): [number, number] => {
        if (movingCut || !internal || internal.r0 == null || !fSrc1) return [0, 0];
        const a = addrIdxOfField(f), b = addrIdxOfField(fSrc1);
        return [r - internal.r0, a >= 0 && b >= 0 ? a - b : 0];
      };
      if (rc && (rc.r0 !== rc.r1 || rc.c0 !== rc.c1)) {   // có vùng chọn → fill ra TOÀN vùng (Excel)
        e.preventDefault(); pushUndo();
        const nhomTruoc = chupNhom(rc.r0, rc.r1);
        for (let r = rc.r0; r <= rc.r1; r++) for (let c = rc.c0; c <= rc.c1; c++) { if (RO_FIELDS.has(FIELDS[c])) continue; pasteCellVal(r, FIELDS[c], val, ...dich1(r, FIELDS[c]), soThoNguon(0), quGoc(0, 0), bao); coSlTheoNguon(r, 0, FIELDS[c], fSrc1); }   // GRID-15: STT là ô tính, không ghi
        if (movingCut) finishCutMove(rc);
        autoEnableGroupSub(rc.r0, rc.r1, nhomTruoc);   // fill SL ≠ 1 ra hàng nhóm → tự bật (chống lệch tiền)
        recomputeAll(); onChange(); paintSel();
        syncActiveCell();   // ô đang focus nằm trong vùng (Shift+↓ đã dời tiêu điểm xuống) — L6
        baoSoDan(); baoChiChep();
        return;
      }
      // 1 ô SỐ → parseSoDan (nội bộ đọc số thô; ngoài: SL/Ngày thập phân, Đơn giá nghìn VN/US), KHÔNG để trình duyệt+onNumInput đọc sai (1,000,000→1.0).
      if (f0 && NUMERIC.has(f0)) {
        // ĐANG GÕ DỞ CÔNG THỨC ("=D1*") → để trình duyệt chèn tại con trỏ như Excel ở chế độ sửa; onNumInput
        // tự ghi công thức live + tính lại. Bản cũ ghi đè cả ô: công thức đang gõ mất, Đơn giá = số vừa
        // dán (soát toàn diện L23). Đang sửa SỐ THƯỜNG thì vẫn ghi đè bằng số đã đọc — để trình duyệt
        // chèn chuỗi thô thì liveFormat/onNumInput đọc sai "1,000,000".
        const oSua = e.target as HTMLInputElement | null;
        if (editingRef.current && oSua === ae && (oSua?.value || "").trim().startsWith("=")) return;
        e.preventDefault(); pushUndo();
        const i0 = rc ? rc.r0 : (focusRef.current?.i ?? 0);
        pasteCellVal(i0, f0, val, ...dich1(i0, f0), soThoNguon(0), quGoc(0, 0), bao); coSlTheoNguon(i0, 0, f0, fSrc1);
        if (movingCut) finishCutMove({ r0: i0, r1: i0, c0: FIELDS.indexOf(f0), c1: FIELDS.indexOf(f0) });
        // Dán MỘT số vào ô SL của nhóm cũng phải tự bật (trước đây chỉ vùng nhiều ô mới có) — nhưng CHỈ khi đích là ô SL:
        // autoEnableGroupSub quét cả HÀNG, nên dán "Tên mới" vào ô tên của nhóm SL 3 trên báo giá cũ đã bật ô và
        // nhân tổng ×3 chỉ vì đổi tên.
        if (f0 === "quantity") autoEnableGroupSub(i0, i0);
        recomputeAll(); onChange(); paintSel();
        const el = cellEl(i0, f0); if (el && !items[i0].formulas?.[f0]) el.value = fmtField(i0, f0, (items[i0] as Record<string, unknown>)[f0]);
        // Dán CÔNG THỨC vào ô đang chọn: nhánh trên bỏ qua ô có công thức → ô kẹt số cũ, rời ô là
        // công thức mất (L6). Ô đang focus hiện đúng thứ onGridFocus hiện: công thức nếu có.
        syncActiveCell();
        baoSoDan(); baoChiChep();
        return;
      }
      // 1 ô CHỮ: đang SỬA → để trình duyệt chèn tại con trỏ; đang CHỌN (ô khóa) → ghi đè cả ô.
      if (!editingRef.current) {
        e.preventDefault(); pushUndo();
        const i0 = rc ? rc.r0 : (focusRef.current?.i ?? 0);
        const fld = f0 || FIELDS[rc ? rc.c0 : 0];
        pasteCellVal(i0, fld, val, ...dich1(i0, fld), soThoNguon(0), quGoc(0, 0), bao);
        if (movingCut) finishCutMove({ r0: i0, r1: i0, c0: FIELDS.indexOf(fld), c1: FIELDS.indexOf(fld) });
        if (fld === "quantity") autoEnableGroupSub(i0, i0);   // như nhánh số ở trên: `fld` có thể là cột SL khi không có ô nào đang giữ tiêu điểm
        recomputeAll(); onChange(); paintSel();
        // Ô chữ nhiều dòng (Hạng Mục/Chi Tiết/Ghi Chú) phải CAO LẠI ngay: trước chỉ ghi value, mà ô đang
        // chọn lại bị lượt đồng bộ bỏ qua → dán "Booth…⏎HCM…⏎HN…" chỉ thấy dòng đầu tới khi bấm Lưu.
        const el = cellEl(i0, fld); if (el) { el.value = String((items[i0] as Record<string, unknown>)[fld] ?? ""); if (el.tagName === "TEXTAREA") autoGrow(el as HTMLTextAreaElement); }
        syncActiveCell();   // mốc Esc theo nội dung vừa dán — F2 rồi Esc không được trả về chữ trước khi dán (L6)
        baoSoDan(); baoChiChep();
      } else if (internal && val !== text) {
        // ĐANG SỬA mà dán MỘT ô chép TRONG app: text/plain là TSV RFC-4180 (cho Excel), ô có xuống dòng
        // hay dấu " bị bọc "…" và nhân đôi dấu " bên trong — trình duyệt chèn nguyên văn thì ô nhận thêm
        // dấu ngoặc (soát toàn diện L24). Tự chèn GIÁ TRỊ đã đọc tại con trỏ rồi phát input để đường gõ
        // sẵn có ghi vào model. Ô một dòng (<input>) thì xuống dòng thành khoảng trắng. Chữ dán từ NGOÀI
        // app vẫn để trình duyệt chèn — không biết dấu ngoặc là của TSV hay của người dùng.
        const oSua = e.target as HTMLInputElement | HTMLTextAreaElement | null;
        if (oSua && oSua === ae && typeof oSua.setRangeText === "function") {
          e.preventDefault();
          const chu = oSua.tagName === "TEXTAREA" ? val : val.replace(/\r\n|\r|\n/g, " ");
          const s = oSua.selectionStart ?? oSua.value.length, t = oSua.selectionEnd ?? s;
          oSua.setRangeText(chu, s, t, "end");
          oSua.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
      return;
    }
    e.preventDefault(); pushUndo();

    // DÁN NGUYÊN báo giá app xuất ra (có cột STT) → dựng lại nhóm/nhóm-con/hàng-con/info.
    // DATA_FIELD_COUNT: đếm cột DỮ LIỆU như trước khi thêm "_stt" vào FIELDS — nhận dạng khối dán từ
    // file Excel ngoài phải giữ nguyên ngưỡng cũ, không thì khối 7 cột bỗng bị coi là thiếu cột.
    if (!internal && (hdrRoles || looksLikeExportPaste(rows, startCol - COL_NAME, DATA_FIELD_COUNT))) {
      // Không có hàng tiêu đề → ĐOÁN bố cục của FILE NGUỒN (không ngày / có ngày, CLF / GN) bằng
      // chính số liệu trong khối, thay vì mặc định nó trùng bố cục sheet đích — xem lib/doanBoCot.ts.
      const roles = hdrRoles || doanBoCot(rows, ADDR.map((c) => c.f));
      const rebuilt = reconstructExportRows(rows, roles, NUMERIC, numberSubs);
      // Ô chữ ở cột số đọc ra 0 / ô bội số đã nhân → gom như đường dán thường. Dòng thông tin không mang số; dòng
      // nhóm chỉ xét SL (Đơn Giá nhóm là tổng app tự cộng lại) — cùng luật với cảnh báo dòng của bộ nhập Excel.
      rebuilt.forEach((b, k) => roles.forEach((role, c) => {
        if (!NUMERIC.has(role) || b.kind === "info" || ((b.kind === "section" || b.kind === "subsection") && role !== "quantity")) return;
        const v = String(rows[k]?.[c] ?? "");
        if (v.trim().startsWith("=")) return;
        const n = Number(b[role]) || 0;
        if (chuKhongRaSo(v, n)) khongSo.push(v.trim());
        else if (n && coBoiSo(v)) boiSo.push([v.trim(), n]);
      }));
      // Công thức trong khối mang địa chỉ Ô THEO FILE EXCEL → TỰ DỊCH sang toạ độ web (verify bằng
      // Thành Tiền của khối); ca không chắc → giữ công thức gốc + cờ _fxWarn (ô ĐỎ để sửa tay).
      retargetPastedFormulas(rebuilt, rows, roles, { webLetter: (role) => letterOf(role) || null, baseRow: startRow });
      const built = rebuilt.map((b) => ({ ...M.blankItem(usesDays, usesShifts), ...b, _k: nextK() } as ItemK));
      // Bảng nội bộ: hàng dựng lại là object MỚI nên NS · CHỨNG TỪ · LƯU KHO của hàng bị thay mất hết, kể cả khi
      // khối dán lại ĐÚNG hạng mục đó để sửa giá. Clipboard ngoài không chở ba trường → xét danh tính như đường
      // dán khối bên dưới: CÙNG tên thì vẫn là hạng mục đó, giữ; khác tên thì về mặc định; hàng nhóm / dòng thông
      // tin không có ô nào nên không mang gì. NS thì theo khối khi khối có cột đó (vai trò "ns" của sơ đồ đích).
      if (cotNoiBo) {
        const iNs = roles.indexOf("ns");
        const coO = (x: Record<string, unknown> | undefined) => !!x && x.kind !== "section" && x.kind !== "subsection" && x.kind !== "info";
        built.forEach((b, k) => {
          const bb = b as Record<string, unknown>, cu = items[startRow + k] as Record<string, unknown> | undefined;
          if (!coO(bb)) { bb.chungTu = null; bb.luuKho = false; bb.ns = null; return; }
          const giu = cu && coO(cu) && tenHangMuc(cu.name) === tenHangMuc(bb.name) ? cu : null;   // hàng cũ CÙNG hạng mục
          bb.chungTu = giu ? (giu.chungTu ?? null) : null; bb.luuKho = giu ? !!giu.luuKho : false;
          if (!(iNs >= 0 && iNs < (rows[k]?.length ?? 0))) bb.ns = giu ? (giu.ns ?? null) : null;
        });
      }
      items.splice(startRow, rows.length, ...built);
      if (!items.length) { const nit = M.blankItem(usesDays, usesShifts) as ItemK; nit._k = nextK(); items.push(nit); }
      autoEnableGroupSub(startRow, startRow + built.length - 1);
      recomputeAll(); onChange();
      selRef.current = { anchor: { row: startRow, field: FIELDS[COL_NAME] }, focus: { row: startRow + built.length - 1, field: FIELDS[FIELDS.length - 1] } };
      focusCell(startRow, FIELDS[COL_NAME], true, true);
      const nGrp = built.filter((b) => b.kind === "section").length, nSub = built.filter((b) => b.kind === "subsection").length;
      const nWarn = built.reduce((acc, b) => acc + Object.keys((b as Record<string, unknown>)._fxWarn || {}).length, 0);
      toast(`Đã dán & dựng lại ${built.length} dòng (${nGrp} nhóm, ${nSub} nhóm con)`, "success");
      if (nWarn) toast(`⚠️ ${nWarn} ô công thức KHÔNG tự dịch được từ Excel — ô viền ĐỎ, bấm vào kiểm tra/sửa tay`, "error");
      baoSoDan();
      return;
    }

    // Khối nhiều ô. Dán vào hàng NHÓM → chèn hàng mới phía dưới (không đè nhóm).
    const startKind = items[startRow]?.kind;
    if (startKind === "section" || startKind === "subsection") {
      chen(startRow + 1, rows.map(() => { const nit = M.blankItem(usesDays, usesShifts) as ItemK; nit._k = nextK(); return nit; }));
      // GIỮ cột đang chọn (soát toàn diện L13): bản cũ ép về Hạng Mục, nên chép SL + ĐG rồi dán vào ô SL
      // của nhóm thì số rơi vào Hạng Mục / ĐVT, SL/ĐG = 0. Ô chọn ở cột chỉ đọc (STT/TT) đã được đưa về
      // Hạng Mục ở đầu onPaste; khối nguyên hàng ghép theo tên trường nên không phụ thuộc startCol.
      // Riêng khối trong app BẮT ĐẦU từ Hạng Mục thì vẫn vào từ Hạng Mục (phản biện L13): giữ cột SL thì
      // tên rơi vào SL (đọc ra 0), ĐVT/SL/ĐG lệch sang phải — hàng chèn mới nên chỉ có một đích hợp lý.
      // Mở rộng cho MỌI khối trong app dán vào ô SỐ (SL) của nhóm (soát toàn diện đợt 3): hàng chèn mới thì
      // cột NGUỒN là đích hợp lý duy nhất — khối ĐVT → ĐG dán vào ô SL từng ra SL 2 (đọc từ "m2"), ĐG 2,
      // Ghi chú "150000"; ô SL nhóm không có ô ĐG/Số Ngày bên cạnh để "cố ý lệch cột".
      // Người dùng cố ý chọn ô CHỮ (Hạng Mục / ĐVT / Ghi chú) thì dán theo vị trí như Excel — như luật khối
      // ngoài dưới đây: chép 2 ô Ghi chú dán vào Hạng Mục nhóm phải vào Hạng Mục, không bị kéo về Ghi chú
      // (phản biện đợt 3). Khối bắt đầu từ Hạng Mục vẫn vào Hạng Mục ở mọi ô, như 667191b và 235374f.
      const fDau = internal?.fields?.[0];
      const chonOSo = NUMERIC.has(FIELDS[startCol]);
      if (fDau && FIELDS.includes(fDau) && !RO_FIELDS.has(fDau) && (chonOSo || fDau === "name")) startCol = FIELDS.indexOf(fDau);
      // Khối NGOÀI mà cột đầu đa phần là CHỮ ("Banner ⇥ m2 ⇥ 2 ⇥ 100.000") dán vào ô SỐ của nhóm → vào từ
      // Hạng Mục, như bản trước L13: giữ cột SL thì "Banner" đọc ra 0, "m2" thành ĐG 2, cột cuối rơi khỏi
      // bảng. Khối số ("SL ⇥ ĐG") vẫn giữ cột đang chọn; chọn ô CHỮ (ĐVT / Ghi chú) cũng giữ.
      else if (!internal && chonOSo) {
        const cot0 = rows.map((r) => String(r[0] ?? "").trim()).filter(Boolean);
        if (cot0.length && cot0.filter((s) => /\p{L}/u.test(s)).length * 2 > cot0.length) startCol = COL_NAME;
      }
      startRow += 1;
    }
    // Khối copy từ cột STT = phủ nguyên hàng → mang theo đủ cấu trúc (loại hàng, nhãn) và ghép cột
    // theo tên trường để dán được sang sheet dùng mẫu khác.
    const wholeRowBlock = internal?.fields?.[0] === "_stt";
    // GHÉP CỘT THEO TÊN TRƯỜNG cả khi khối KHÔNG kèm STT mà dán vào ĐÚNG cột bắt đầu của nó, trong khi
    // bố cục hai bên khác nhau (soát toàn diện L14): kéo chọn Hạng Mục → Ghi Chú ở báo giá CÓ Số Ngày
    // rồi dán sang báo giá KHÔNG ngày thì ghép theo vị trí đưa Số Ngày vào Đơn Giá, Đơn Giá vào Ghi Chú
    // — Thành Tiền sai hàng vạn lần. Dán vào cột KHÁC cột nguồn (chép cột SL dán sang cột Đơn Giá) là
    // cố ý lệch cột kiểu Excel → vẫn theo vị trí. Bố cục trùng nhau thì hai cách ra cùng một kết quả.
    const fNguon = internal?.fields;
    const ghepTheoTen = !!fNguon?.length && (wholeRowBlock || (fNguon[0] === FIELDS[startCol] && fNguon.some((f, c) => FIELDS[startCol + c] !== f)));
    let cotDau = Infinity, cotCuoi = -1;   // cột đích THẬT được ghi (ghép theo tên thì không liền với startCol)
    // Loại hàng (nhóm/hạng mục) chỉ đi theo khối MANG NHẬN DẠNG HÀNG: phủ nguyên hàng, hoặc có cột Hạng
    // Mục (tên nhóm đi theo nên hàng đích thành nhóm là đúng ý). Khối chỉ có cột số mà vẫn mang loại
    // hàng thì dán cột SL chép qua một hàng nhóm biến hạng mục đích thành NHÓM — tiền của nó rơi khỏi
    // tổng, các hàng dưới bị nhân theo hệ số "nhóm" mới (soát toàn diện L10).
    const mangCauTruc = wholeRowBlock || !!internal?.fields?.includes("name");
    const kinds = sameBlock && mangCauTruc && !(startKind === "section" || startKind === "subsection") ? (internal?.kinds ?? copyBufRef.current?.kinds ?? null) : null;
    const labels = kinds ? (internal?.labels ?? copyBufRef.current?.labels ?? null) : null;
    // Ảnh của từng hàng trong khối (onCopyCut chỉ gửi kèm khi khối có cột Hạng Mục). Đích phải
    // đang bật cột Hình ảnh — cột ẩn thì không gắn ảnh vào nơi người dùng không nhìn thấy.
    // CHỈ lấy ảnh của CHÍNH payload (soát toàn diện L11): khối từ lưới tắt ảnh (bảng nội bộ, báo giá
    // khác) không có `images`, mà bản cũ rơi về bộ đệm chép CŨ của lưới đích → hàng đầu nhận ảnh của lần
    // chép trước, các hàng sau bị xoá ảnh đang có. Payload không mang ảnh → không đụng ảnh đích.
    const blockImgs = sameBlock && showImages ? (internal?.images ?? null) : null;
    // Quy ước số của khối NGOÀI (GRID-01); khối chép trong lưới luôn đọc số thô.
    const quDan = internal ? null : suyQuyUocSo(rows, (c) => FIELDS[startCol + c] === "unitPrice");
    // Khối NGOÀI (Excel/Sheets) chép theo cột ĐANG HIỆN — có Thành Tiền ngay sau Đơn Giá, cột mà FIELDS
    // (cột nhập) không có. Ghép theo thứ tự hiển thị đó khi cột ở vị trí TT đúng là SL × ĐG (× Ngày):
    // ô TT bị bỏ (ô tính), Ghi Chú vào đúng Ghi Chú — không rơi sang Ghi chú nội bộ (soát toàn diện L12).
    let vaiNgoai: string[] | null = null;
    if (!internal && !ghepTheoTen) {
      const hienThi = FIELDS.flatMap((f) => (f === "unitPrice" ? [f, "_amount"] : [f]));
      const vs = hienThi.indexOf(FIELDS[startCol]);
      const vai = Array.from({ length: Math.max(...rows.map((r) => r.length)) }, (_, c) => hienThi[vs + c] ?? "");
      if (vs >= 0 && vai.includes("_amount") && khopCotThanhTien(rows, vai, quDan)) vaiNgoai = vai;
    }
    // Khối tràn đáy bảng → nới bảng ĐỦ hàng TRƯỚC khi dán ô nào (soát toàn diện L8). shiftFormulaRefs
    // chặn biên theo items.length; nới dần từng hàng thì công thức ở hàng đầu khối trỏ xuống hàng SẮP
    // dán (copy A "=E2*2" + B, dán vào hàng cuối) bị coi là ra ngoài bảng và kẹt "=E2*2" — dù dán xong
    // hàng đó có thật và Excel cho "=E4*2".
    while (items.length < startRow + rows.length) { const nit = M.blankItem(usesDays, usesShifts) as ItemK; nit._k = nextK(); items.push(nit); }
    // Trường đích của cột thứ c trong khối.
    // Khối phủ NGUYÊN HÀNG (bắt đầu từ cột STT) → ghép cột theo TÊN TRƯỜNG, không theo vị trí:
    // sheet nguồn và sheet đích có thể khác mẫu (bên có cột Chi Tiết / Số Ngày, bên không).
    // Ghép theo vị trí thì Đơn Giá của mẫu này rơi vào Ghi Chú của mẫu kia. Trường đích không
    // có (vd Chi Tiết) thì bỏ ô đó, phần còn lại vẫn vào đúng chỗ.
    const truongDich = (c: number): string | null => {
      const fSrcName = ghepTheoTen ? fNguon?.[c] : null;
      return fSrcName ? (FIELDS.includes(fSrcName) ? fSrcName : null) : vaiNgoai ? (vaiNgoai[c] || null) : (FIELDS[startCol + c] ?? null);
    };
    // NS / chứng từ / lưu kho của từng hàng (onCopyCut gửi khi khối mang cái hạng mục — laKhoiHangMuc).
    // Đích phải là bảng nội bộ — lưới chính không có ba cột này.
    // CHỈ khi hạng mục của hàng đích THẬT SỰ bị thay: cột Hạng Mục của khối rơi đúng vào cột Hạng Mục đích
    // (soát vòng 1). Dán LỆCH CỘT kiểu Excel — khối Hạng Mục → Đơn giá bắt đầu ở ô ĐVT — thì tên nguồn rơi
    // vào ĐVT, tên đích giữ nguyên: đích vẫn là hạng mục cũ, nhận chứng từ của hạng mục khác là sai.
    const cotTenNguon = internal?.fields?.indexOf("name") ?? -1;
    const thayHangMuc = cotTenNguon >= 0 && truongDich(cotTenNguon) === "name";
    const blockNoiBo: NoiBoHang[] | null = sameBlock && cotNoiBo && thayHangMuc ? (internal?.noiBo ?? null) : null;
    // Khối mang hạng mục mà clipboard KHÔNG chở ba trường — lưới chính / lưới không bật cột nội bộ, tab chạy bản
    // cũ, và Excel / Sheets NGOÀI (xét theo cột ĐÍCH: có cột rơi đúng Hạng Mục, kèm cột tiền) — thì không biết
    // ba trường của hạng mục vừa dán, nên xét DANH TÍNH từng hàng (tenHangMuc): tên sau khi dán khác tên trước
    // → hạng mục bị THAY, giữ NS / chứng từ cũ là gắn chứng từ của hạng mục bị đè lên hạng mục mới → về mặc
    // định; cùng tên → vẫn hạng mục đó (dán lại danh sách để cập nhật giá) → giữ. Bản trước: khối ngoài không
    // bao giờ chạm ba trường ("Màn LED ⇥ bộ ⇥ 1 ⇥ 5000000" đè lên Standee vẫn "Chị Lan · TM · lưu kho", soát
    // vòng 2), còn khối từ lưới chính thì xoá cả khi dán lại đúng hạng mục đó.
    const vaiDich = Array.from({ length: Math.max(...rows.map((row) => row.length)) }, (_, c) => truongDich(c) ?? "");
    const xetDanhTinh = cotNoiBo && !blockNoiBo && (internal ? sameBlock && thayHangMuc && laKhoiHangMuc(internal.fields) : laKhoiHangMuc(vaiDich));
    const tenTruoc = xetDanhTinh ? rows.map((_, r) => tenHangMuc(items[startRow + r]?.name)) : null;
    const nhomTruoc = chupNhom(startRow, startRow + rows.length - 1);   // để tự bật CHỈ khi khối đưa vào nhóm SL ≠ 1
    rows.forEach((cells, r) => {
      const ri = startRow + r;
      const it = items[ri] as Record<string, unknown>;
      if (kinds && kinds[r]) it.kind = kinds[r];
      // DÒNG THÔNG TIN chỉ vẽ ô tên và không vào tổng: khối (không mang loại hàng) rơi số/ĐVT/ghi chú vào
      // nó thì SL/ĐG vừa dán bị ẩn, tiền của dòng lặng lẽ không cộng (soát toàn diện L18). Có dữ liệu
      // ngoài cột Hạng Mục → dòng thành hạng mục (Ctrl+Z trả lại được); chỉ có chữ ở tên thì vẫn là
      // dòng thông tin.
      else if (it.kind === "info" && cells.some((v, c) => { const f = truongDich(c); return !!f && f !== "name" && !RO_FIELDS.has(f) && String(v ?? "").trim() !== ""; })) {
        it.kind = "item";
        if (usesDays && it.days == null) it.days = 1;
        if (usesShifts && it.shifts == null) it.shifts = 1;
      }
      // Nhãn nhóm người dùng TỰ đặt thì mang theo; nhãn tự động (A/B/1/2) để render tính lại theo vị trí mới.
      if (labels && labels[r]) it.label = labels[r];
      if (blockImgs) { const im = blockImgs[r] || []; if (im.length) it.images = [...im]; else delete it.images; }
      if (blockNoiBo) {
        const [ct, lk, ns] = blockNoiBo[r] ?? NOI_BO_MAC_DINH;
        it.chungTu = ct ?? null; it.luuKho = !!lk;
        if (ns !== undefined) it.ns = ns;   // khối có cột NS thì ô bên dưới ghi lại đúng chữ này
      }
      let ghiNs = false;   // hàng này có ô NS trong khối → NS theo khối, xét danh tính bên dưới không xoá nó
      cells.forEach((val, c) => {
        const f = truongDich(c);
        if (!f || RO_FIELDS.has(f)) return;   // STT / Thành Tiền là ô TÍNH — dán đè vào là hỏng model
        if (f === "ns") ghiNs = true;
        { const ci = FIELDS.indexOf(f); if (ci < cotDau) cotDau = ci; if (ci > cotCuoi) cotCuoi = ci; }
        // Khối copy TRONG lưới → biết được nó dời bao nhiêu hàng/cột, dịch tham chiếu như Excel.
        // (Khối dán từ file Excel NGOÀI đi đường riêng: retargetPastedFormulas dò mốc neo.)
        let dR = 0, dC = 0;
        if (internal && internal.r0 != null) {
          dR = ri - (internal.r0 + r);
          const fSrc = internal.fields?.[c];
          if (fSrc) { const a = addrIdxOfField(f), b = addrIdxOfField(fSrc); if (a >= 0 && b >= 0) dC = a - b; }
        }
        // Giá trị gốc của CHÍNH ô (HTML) đứng trên quy ước suy từ cả khối: SL "2.675" cạnh giá "250.000"
        // mà gốc là 2,675 thì đọc 2,675, không theo khối VN ra 2675.
        pasteCellVal(ri, f, val, dR, dC, soThoNguon(c), quGoc(r, c) ?? quDan, bao);
        coSlTheoNguon(ri, r, f, internal?.fields?.[c]);
      });
      if (tenTruoc && tenHangMuc(it.name) !== tenTruoc[r]) { it.chungTu = null; it.luuKho = false; if (!ghiNs) it.ns = null; }
      // Hàng vừa THÀNH nhóm / nhóm con / dòng thông tin (khối mang loại hàng, vd chép STT + Hạng Mục của
      // một nhóm) không có ô NS · chứng từ · lưu kho nào: giữ giá trị của hạng mục bị đè là để chúng sống
      // ẨN trên hàng nhóm — vẫn được Lưu, vẫn tính là "bảng có dữ liệu".
      if (cotNoiBo && kinds?.[r] && kinds[r] !== "item" && kinds[r] !== "sub") { it.chungTu = null; it.luuKho = false; it.ns = null; }
    });
    // Vùng đích: ghép theo tên / theo thứ tự hiển thị thì là các cột thật sự được ghi, còn lại tính theo số cột.
    const dc0 = (ghepTheoTen || vaiNgoai) && cotCuoi >= 0 ? cotDau : startCol;
    const dc1 = (ghepTheoTen || vaiNgoai) && cotCuoi >= 0 ? cotCuoi : Math.min(FIELDS.length - 1, startCol + rows[0].length - 1);
    // Khối này là khối vừa CẮT → xoá vùng nguồn (di chuyển xong).
    if (sameBlock && laCatCuaLuoi) {
      finishCutMove({ r0: startRow, r1: startRow + rows.length - 1, c0: dc0, c1: dc1 }, !!blockImgs);
    }
    autoEnableGroupSub(startRow, startRow + rows.length - 1, nhomTruoc);
    recomputeAll(); onChange();
    if (blockImgs) setImgVer((v) => v + 1);   // ô ảnh không tự vẽ lại theo items (xem addImages)
    selRef.current = { anchor: { row: startRow, field: FIELDS[dc0] }, focus: { row: startRow + rows.length - 1, field: FIELDS[dc1] } };
    focusCell(startRow, FIELDS[startCol], true, true);
    toast(`Đã dán ${rows.length} dòng × ${rows[0].length} cột`, "success");
    baoSoDan(); baoChiChep();
  };

  // ── Ô CHỌN / Ô TÍCH trong lưới: CHỨNG TỪ · LƯU KHO (bảng nội bộ) · DUYỆT ─────────────────────
  // Ba ô này không phải ô chữ nên không nằm trong FIELDS (không chọn vùng / chép / dán được), và bàn phím
  // trước đây bỏ qua chúng hẳn: onGridKeyDown chỉ nhận ô có data-f. Hệ quả: → từ ô NS không bao giờ tới
  // được CHỨNG TỪ; đứng ở ô chọn thì mũi tên đổi luôn chứng từ (hành vi gốc của <select>) thay vì đi ô;
  // tích nhầm rồi Ctrl+Z thì KHÔNG có gì xảy ra — phải bấm sang ô chữ mới lùi được. Nay chúng là "ô" của
  // điều hướng: ←/→ đi trong hàng (← từ ô đầu về ô chữ cuối), ↑/↓ cùng cột qua các hàng có ô đó (hàng
  // nhóm / dòng thông tin không có → bỏ qua), Ctrl+mũi tên nhảy biên, Ctrl+Z / Ctrl+Y như ô chữ. Đổi giá
  // trị bằng Space (ô tích), Alt+↓ hoặc gõ chữ cái (ô chọn) — đúng nếp ô danh sách của Excel.
  const OC_COT = [cotNoiBo ? "chungTu" : null, cotNoiBo ? "luuKho" : null, approveCol && editable ? "approved" : null].filter(Boolean) as string[];
  /** Ô chọn / ô tích `oc` ở hàng `row` — chỉ khi dùng được (ô khoá vì thiếu quyền thì bàn phím đi qua). */
  const ocDung = (row: number, oc: string) => {
    const el = tableRef.current?.querySelector(`tr[data-row="${row}"] [data-oc="${oc}"]`) as HTMLInputElement | HTMLSelectElement | null;
    return el && !el.disabled ? el : null;
  };
  const vaoOc = (el: HTMLElement) => { el.focus(); };   // phần còn lại ở onGridFocus — chung cho cả bấm chuột
  const phimOc = (e: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; nativeEvent: KeyboardEvent; preventDefault(): void; stopPropagation(): void }, el: HTMLElement, oc: string) => {
    const tr = el.closest("tr[data-row]"); if (!tr) return;
    const i = parseInt(tr.getAttribute("data-row") || "0", 10);
    const ctrl = e.ctrlKey || e.metaKey;
    const uz = undoRedoKey(ctrl, e.shiftKey, e.key);
    if (uz) { e.preventDefault(); e.stopPropagation(); if (editable) (uz === "undo" ? doUndo : doRedo)(); return; }
    if (e.nativeEvent?.altKey) return;   // Alt+↓ mở danh sách chứng từ như thường
    const k = OC_COT.indexOf(oc);
    // Home / End / PgUp / PgDn là phím DI CHUYỂN của bảng (bảng phím tắt ⌨️) — nhưng ô <select> đang đóng
    // trên Chromium / Windows xử lý chúng bằng cách ĐỔI LỰA CHỌN (Home → "—", End → "TM"), đúng loại lỗi
    // mũi tên đã vá (soát vòng 1). Chặn, và đi ô như ở ô chữ: Home về đầu hàng, End tới ô chọn / ô tích xa
    // nhất bên phải, Ctrl+Home / Ctrl+End về góc bảng, PgUp / PgDn lên / xuống 10 hàng trong cùng cột.
    if (e.key === "Home" || e.key === "End" || e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Home") { moveTo(ctrl ? 0 : i, FIELDS[0], false); return; }
      if (e.key === "End") {
        if (ctrl) { moveTo(items.length - 1, FIELDS[FIELDS.length - 1], false, -1); return; }
        for (const c of OC_COT.slice(k + 1).reverse()) { const d = ocDung(i, c); if (d) { vaoOc(d); return; } }
        return;
      }
      const buoc = e.key === "PageDown" ? 1 : -1;
      const dich = Math.max(0, Math.min(items.length - 1, i + buoc * 10));
      // Hàng đích (hoặc hàng gần nó nhất về phía hàng đang đứng) có ô này — hàng nhóm / dòng thông tin thì không.
      for (let r = dich; r !== i; r -= buoc) { const d = ocDung(r, oc); if (d) { vaoOc(d); return; } }
      return;
    }
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const trai = e.key === "ArrowLeft";
      if (trai && ctrl) { moveTo(i, FIELDS[0], false); return; }
      const thu = trai ? OC_COT.slice(0, k).reverse() : OC_COT.slice(k + 1);
      for (const c of ctrl ? [...thu].reverse() : thu) { const d = ocDung(i, c); if (d) { vaoOc(d); return; } }
      if (trai) moveTo(i, FIELDS[FIELDS.length - 1], false, -1);   // hết ô chọn bên trái → ô chữ cuối của hàng
      return;
    }
    const buoc = e.key === "ArrowDown" ? 1 : -1;
    const hangs = ctrl
      ? Array.from({ length: items.length }, (_, r) => (buoc > 0 ? items.length - 1 - r : r)).filter((r) => (buoc > 0 ? r > i : r < i))
      : Array.from({ length: items.length }, (_, r) => i + buoc * (r + 1)).filter((r) => r >= 0 && r < items.length);
    for (const r of hangs) { const d = ocDung(r, oc); if (d) { vaoOc(d); return; } }
  };

  // ── bàn phím trong ô (Enter/Tab/Arrow/Esc/Ctrl) ────────────────────────────────
  const onGridKeyDown = (e: { key: string; keyCode: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; target: EventTarget | null; nativeEvent: KeyboardEvent; preventDefault(): void; stopPropagation(): void }) => {
    const ae = e.target as HTMLInputElement | HTMLTextAreaElement | null;
    const oc = ae?.getAttribute?.("data-oc");
    if (oc && ae) { phimOc(e, ae, oc); return; }
    // Đứng ở ô hình ảnh (vừa dán ảnh) → Ctrl+Z / Ctrl+Y vẫn hoàn tác / làm lại như ở mọi ô khác.
    if (ae?.getAttribute?.("data-o-anh")) {
      const uz = undoRedoKey(e.ctrlKey || e.metaKey, e.shiftKey, e.key);
      if (uz) { e.preventDefault(); e.stopPropagation(); if (editable) (uz === "undo" ? doUndo : doRedo)(); }
      return;
    }
    const f = ae?.getAttribute?.("data-f"); const tr = ae?.closest?.("tr[data-row]");
    if (!f || !tr || !FIELDS.includes(f)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const i = parseInt(tr.getAttribute("data-row") || "0", 10);
    const ci = FIELDS.indexOf(f);
    const isMultiline = MULTILINE.has(f);
    // LỚP CHẶN GHI NHẦM Ô (GRID-02): phím sắp GHI (ký tự, cụm IME, Backspace) mà ô đang giữ tiêu điểm
    // lại nằm NGOÀI vùng chọn đang tô → vùng người dùng nhìn thấy và ô thật sự nhận phím đã tách
    // nhau. Không ghi; đưa tiêu điểm về ô neo của vùng và bỏ phím đó. Đặt TRƯỚC nhánh IME, và KHÔNG
    // chuyển focus rồi ghi ngay trong cùng keydown — đổi focus giữa chừng làm vỡ composition tiếng Việt.
    const rcG = rectOf(selRef.current);
    const seGhi = !ctrl && !e.nativeEvent?.altKey && !editingRef.current && (e.key.length === 1 || e.key === "Backspace" || dangGoIME(e));
    if (seGhi && rcG && !(i >= rcG.r0 && i <= rcG.r1 && ci >= rcG.c0 && ci <= rcG.c1)) {
      e.preventDefault(); e.stopPropagation();
      const neo = selRef.current!.anchor;
      moveTo(neo.row, neo.field === "_stt" ? "name" : neo.field, false);
      return;
    }
    if (!ctrl && dangGoIME(e)) {
      // IME (gõ tiếng Việt trên macOS, Trung/Nhật/Hàn…): phím đầu tiên rơi vào ô đang KHÓA →
      // mở khóa + xoá NGAY TRONG keydown (trước khi composition bắt đầu) để cụm chữ đè nội dung
      // cũ — cùng nếp "gõ là đè" với ký tự thường. Đang sửa rồi thì để IME tự chạy.
      if (!editingRef.current && editable) typeToReplace(ae, i, f);
      return;
    }
    // Rời chuỗi mũi-tên-chèn-tham-chiếu (gõ ký tự khác / Enter / Esc…) → ref vừa chèn đông cứng.
    if (kbRefRef.current && e.key !== "Shift" && !e.key.startsWith("Arrow")) { kbRefRef.current = null; clearRefPick(); }
    // Dropdown gợi ý rạp đang mở → ↑↓ chọn, Tab/Enter điền, Esc đóng. Enter CHỈ bị "ăn" khi đã
    // bấm ↑↓ chọn dòng — gõ tên tự do rồi Enter vẫn xuống hàng như cũ.
    if (sug && f === "name" && sug.i === i) {
      if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); setSug({ ...sug, idx: (sug.idx + 1) % sug.items.length }); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); setSug({ ...sug, idx: (sug.idx - 1 + sug.items.length) % sug.items.length }); return; }
      if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); applySug(sug, sug.idx < 0 ? 0 : sug.idx); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSug(); return; }
      if (e.key === "Enter") { if (sug.idx >= 0) { e.preventDefault(); e.stopPropagation(); applySug(sug, sug.idx); return; } closeSug(); }
    }
    if (autoRef.current) {
      if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); moveAuto(1); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); moveAuto(-1); return; }
      if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); acceptAuto(); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeAuto(); return; }
      if (e.key === "Enter") closeAuto();
    }
    // ── PHÍM TẮT KIỂU EXCEL (Windows: Ctrl · macOS: ⌘ — `ctrl` đã gộp cả metaKey) ──
    const editing = editingRef.current;
    const lastRow = items.length - 1, lastCol = FIELDS.length - 1;
    const selectRect = (r0: number, c0: number, r1: number, c1: number) => {
      selRef.current = { anchor: { row: r0, field: FIELDS[c0] }, focus: { row: r1, field: FIELDS[c1] } };
      lockCell(ae);   // chọn vùng = thoát chế độ sửa → khóa lại ô đang focus (đồng bộ readOnly)
      paintSel();
    };
    // F2: chọn → SỬA (con trỏ cuối chữ); đang sửa → luân phiên EDIT ↔ ENTER (đổi cách mũi tên
    // hoạt động: trong chữ ↔ chốt-và-đi) — đúng hành vi F2 của Excel, không thoát ô.
    if (e.key === "F2") {
      e.preventDefault(); e.stopPropagation();
      if (!editing) enterEdit(ae, { caretEnd: true }, "edit");
      else editModeRef.current = editModeRef.current === "edit" ? "enter" : "edit";
      return;
    }
    // AutoSum như Excel — Windows: Alt+"=" (Option+"=" trên Mac ra "≠") · Mac Excel: ⌘+Shift+T.
    // Chèn =SUM(dải số của các hàng liền kề phía trên, cùng cột) — Enter là chốt.
    if (editable && ((e.nativeEvent?.altKey && !ctrl && (e.key === "=" || e.key === "+" || e.key === "≠")) || (ctrl && e.shiftKey && (e.key === "t" || e.key === "T")))) {
      e.preventDefault(); e.stopPropagation();
      const L = letterOf(f);
      let a = i;
      while (a - 1 >= 0 && (items[a - 1].kind === "item" || items[a - 1].kind === "sub")) a--;
      markEditUndo(i, f);
      enterEdit(ae, {}, "enter");
      const formula = a < i ? `=SUM(${L}${a + 1}:${L}${i})` : "=SUM(";
      ae!.value = formula;
      try { ae!.setSelectionRange(formula.length, formula.length); } catch { /* */ }
      ae!.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    // Ctrl/⌘+A: đang SỬA → để trình duyệt bôi đen CHỮ trong ô (như Excel/thanh công thức);
    // đang chọn ô → chọn cả bảng.
    if (ctrl && !editing && (e.key === "a" || e.key === "A")) { e.preventDefault(); e.stopPropagation(); selectRect(0, 0, lastRow, lastCol); return; }
    if (ctrl && (e.key === "r" || e.key === "R")) { e.preventDefault(); e.stopPropagation(); if (editable) fillRight(); return; }
    if (e.key === " " && (e.shiftKey || ctrl) && !editing) {   // Shift+Space: cả HÀNG · Ctrl+Space: cả CỘT
      e.preventDefault(); e.stopPropagation();
      const rc = rectOf(selRef.current) || { r0: i, r1: i, c0: ci, c1: ci };
      if (e.shiftKey) selectRect(rc.r0, 0, rc.r1, lastCol); else selectRect(0, rc.c0, lastRow, rc.c1);
      return;
    }
    if (!editing && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault(); e.stopPropagation();
      if (!editable) return;
      // Excel: Delete xoá nội dung CẢ VÙNG đang chọn; Backspace xoá Ô ĐANG NHẬP rồi vào luôn
      // chế độ gõ (ô rỗng, con trỏ nháy) — không đụng các ô còn lại của vùng.
      if (e.key === "Delete") clearRange();
      else typeToReplace(ae, i, f);
      return;
    }
    if (e.key === "Home" || e.key === "End") {
      if (editing && !ctrl) return;   // đang sửa: Home/End chạy trong chữ như thường
      e.preventDefault(); e.stopPropagation();
      const toCol = e.key === "Home" ? 0 : lastCol;
      moveTo(ctrl ? (e.key === "Home" ? 0 : lastRow) : i, FIELDS[toCol], e.shiftKey, e.key === "End" ? -1 : 1);
      return;
    }
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault(); e.stopPropagation();
      moveTo(i + (e.key === "PageDown" ? 10 : -10), f, e.shiftKey);
      return;
    }
    // Alt+Enter = xuống dòng TRONG ô (ô nhiều dòng: Hạng Mục / Ghi Chú) — như Excel.
    if (e.key === "Enter" && e.nativeEvent?.altKey && isMultiline && ae) {
      e.preventDefault(); e.stopPropagation();
      const s = ae.selectionStart ?? ae.value.length, t = ae.selectionEnd ?? s;
      ae.value = ae.value.slice(0, s) + "\n" + ae.value.slice(t);
      try { ae.setSelectionRange(s + 1, s + 1); } catch { /* */ }
      ae.dispatchEvent(new Event("input", { bubbles: true }));
      enterEdit(ae);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      // Chỉ ĐI NGANG (không gõ gì trong ô): chỉ tính lại + báo đổi khi chốt thật sự đổi ô — như onGridBlur.
      // Bản trước luôn onChange() → bấm một ô rồi Enter là báo giá thành "chưa lưu" (kiểm trên dev
      // 2026-09-24). Có gõ thì giữ đường cũ: onNumInput đã ghi số LIVE vào model nên mốc trước/sau trùng
      // mà công thức phụ thuộc vẫn phải tính lại.
      const daGoEnter = daGoO(i, f);
      const mocEnter = () => { const c = items[i] as CoDo; return JSON.stringify(items[i].formulas || null) + "|" + String((items[i] as Record<string, unknown>)[f]) + "|" + !!c._fxWarn?.[f] + !!c._fxLoi?.[f]; };
      const truocEnter = mocEnter();
      commitCell(i, f, ae!.value, !daGoEnter);
      const coDoi = daGoEnter || mocEnter() !== truocEnter;
      if (coDoi) recomputeAll();
      // Ctrl/⌘+Enter (Excel): đang gõ + chọn VÙNG → điền nội dung vào TOÀN vùng; còn lại →
      // CHỐT nội dung nhưng Ở LẠI ô (tiện nhìn kết quả).
      // Ở lại ô thì mốc Esc (escVal/escSo/escLoi) và mốc hoàn tác của phiên phải theo nội dung VỪA
      // CHỐT. Bỏ bước này thì F2 → Esc (kể cả không gõ) thấy model lệch mốc lúc vào ô → commitCell(escVal
      // CŨ) đè giá trị vừa chốt, rồi dropMark bỏ luôn mốc hoàn tác của phiên Ctrl+Enter → Ctrl+Z/Ctrl+Y
      // không lấy lại được (soát toàn diện đợt 4, phản biện). Dời mốc bằng doiMocEscTaiCho, KHÔNG bằng
      // syncActiveCell: nó viết lại ô theo dạng hiển thị 1 số lẻ, rời ô là model bị làm tròn (đợt 5).
      if (ctrl) {
        const rcFill = rectOf(selRef.current);
        if (editing && rcFill && (rcFill.r0 !== rcFill.r1 || rcFill.c0 !== rcFill.c1)) {
          const raw = ae!.value;
          const m = editUndoRef.current;
          if (!(m && m.i === i && m.f === f)) pushUndo();   // phiên gõ đã có mốc thì snapshot cũ phủ đủ
          cancelCut();   // điền cả vùng là sửa bảng (F2 rồi Ctrl+Enter không qua markEditUndo) — xem ghiSua
          for (let r = rcFill.r0; r <= rcFill.r1; r++) { if (items[r]?.kind === "info") continue; for (let c = rcFill.c0; c <= rcFill.c1; c++) { if (RO_FIELDS.has(FIELDS[c])) continue; commitCell(r, FIELDS[c], raw); } }   // GRID-15: bỏ cột STT (ô tính)
          recomputeAll(); onChange(); doiMocEscTaiCho(ae, i, f); lockCell(ae); paintSel();   // giữ nguyên vùng chọn như Excel
          return;
        }
        if (coDoi) onChange(); doiMocEscTaiCho(ae, i, f); lockCell(ae); selRef.current = { anchor: { row: i, field: f }, focus: { row: i, field: f } }; paintSel(); return;
      }
      // Đang chọn VÙNG nhiều ô → Enter chạy VÒNG TRONG vùng (xuống, hết cột thì sang cột kế;
      // Shift+Enter đi ngược lại) — Excel.
      const rcSel = rectOf(selRef.current);
      if (rcSel && (rcSel.r0 !== rcSel.r1 || rcSel.c0 !== rcSel.c1)) {
        if (coDoi) onChange();
        const keep = { ...selRef.current! };
        let nr = i + (e.shiftKey ? -1 : 1), nc = ci;
        if (nr > rcSel.r1) { nr = rcSel.r0; nc = ci + 1 > rcSel.c1 ? rcSel.c0 : ci + 1; }
        if (nr < rcSel.r0) { nr = rcSel.r1; nc = ci - 1 < rcSel.c0 ? rcSel.c1 : ci - 1; }
        moveTo(nr, FIELDS[nc], false);
        selRef.current = keep; paintSel();   // giữ nguyên vùng chọn, chỉ dời ô đang nhập
        return;
      }
      // Shift+Enter = đi LÊN (Excel). Xuống dòng trong ô nhiều dòng = Alt+Enter (xử lý ở trên).
      if (e.shiftKey) { if (coDoi) onChange(); moveTo(i - 1, f, false); return; }
      if (i >= items.length - 1) { pushUndo(); const nit = M.blankItem(usesDays, usesShifts) as ItemK; nit._k = nextK(); items.push(nit); focusCell(i + 1, f); onChange(); }
      else { if (coDoi) onChange(); moveTo(i + 1, f, false); }
      return;
    }
    // Ctrl/⌘+Shift+"+" = chèn hàng dưới · Ctrl/⌘+"-" = xóa các hàng đang chọn NGUYÊN HÀNG (Excel).
    // GRID-06: Ctrl+'-' / Ctrl+'=' (và '+' bàn phím số) là phím THU/PHÓNG trang của trình duyệt — phổ
    // biến nhất với người dùng laptop nhỏ. Bản cũ bắt cả hai: đứng ở một ô bấm Ctrl+- để thu nhỏ là
    // XOÁ HÀNG ngay (cả vùng nếu đang Ctrl+A). Nay chỉ nhận đúng nếp Excel không-hộp-thoại:
    //   · chèn: Ctrl+Shift+"+" (shiftKey bắt buộc — '+' bàn phím số không có Shift, để trình duyệt phóng);
    //   · xoá: chỉ khi vùng chọn là NGUYÊN HÀNG (Shift+Space). Còn lại không chặn phím → trình duyệt zoom.
    const rcHang = rectOf(selRef.current);
    const nguyenHang = !!rcHang && rcHang.c0 === 0 && rcHang.c1 === lastCol;
    if (ctrl && editable && ((e.shiftKey && (e.key === "+" || e.key === "=")) || (e.key === "-" && nguyenHang && !editing))) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "-") {
        const rc = rectOf(selRef.current); const from = rc ? rc.r0 : i, n = rc ? rc.r1 - rc.r0 + 1 : 1;
        const xoaNgay = () => { pushUndo(); cancelCut(); xoa(from, n); recomputeAll(); if (!items.length) { const nit = M.blankItem(usesDays, usesShifts) as ItemK; nit._k = nextK(); items.push(nit); } selRef.current = { anchor: { row: Math.min(from, items.length - 1), field: f }, focus: { row: Math.min(from, items.length - 1), field: f } }; onChange(); toast(`Đã xóa ${n} hàng — Ctrl+Z để hoàn tác`, "info"); };
        // Nhiều hàng (vd Ctrl+A rồi Ctrl+- định thu nhỏ trang) → hỏi trước, như hộp Delete của Excel.
        // Hộp còn treo mà lưới đã gỡ (rời trình soạn, đổi báo giá/sheet) hay đã nhận mảng items MỚI (nạp
        // lại sau Lưu) thì xác nhận KHÔNG làm gì: closure cũ sẽ xoá hàng trên mảng cũ rồi gọi onChange →
        // mark() của trình soạn — cờ "chưa lưu" bật trên trang mới, bản nháp báo giá cũ được hẹn ghi (L61).
        if (n > 1) { const itemsLucMo = items; void confirmModal("Xóa nhiều hàng", `Xóa ${n} hàng đang chọn? (Ctrl+Z hoàn tác được)`, { danger: true, confirmText: `Xóa ${n} hàng` }).then((ok) => { if (ok && conGanRef.current && itemsNayRef.current === itemsLucMo) xoaNgay(); }); }
        else xoaNgay();
      }
      else { pushUndo(); cancelCut(); const nit = M.blankItem(usesDays, usesShifts) as ItemK; nit._k = nextK(); chen(i + 1, [nit]); recomputeAll(); focusCell(i + 1, "name"); onChange(); }
      return;
    }
    const uz = undoRedoKey(ctrl, e.shiftKey, e.key);
    if (uz) { e.preventDefault(); e.stopPropagation(); if (editable) (uz === "undo" ? doUndo : doRedo)(); return; }
    if (ctrl && (e.key === "d" || e.key === "D")) { e.preventDefault(); e.stopPropagation(); if (editable) fillDown(); return; }
    if (e.key === "Escape") {
      e.stopPropagation();
      const esc = e.target as (HTMLInputElement | HTMLTextAreaElement) | null;
      // 1) Đang SỬA → HỦY nội dung đang gõ (về giá trị lúc vào ô, lưu ở dataset.escVal) và thoát
      //    chế độ sửa NHƯNG GIỮ ô đang chọn — đúng Excel (Esc lần 1).
      if (editing) {
        e.preventDefault();
        if (esc && esc.dataset && esc.dataset.escVal != null) {
          const escVal = esc.dataset.escVal;
          esc.value = escVal;
          // Trả cả MODEL về giá trị lúc vào ô rồi tính lại NGAY. onNumInput đã ghi live vào items
          // mỗi lần gõ, nên nếu chỉ trả esc.value thì Thành Tiền/tổng nhóm/Tổng sheet vẫn treo số
          // đang gõ dở cho tới khi rời ô — người dùng thấy tổng sai ngay sau khi bấm Esc.
          // NHƯNG chỉ khi model THẬT SỰ lệch (soát toàn diện L69): F2 → Esc không gõ gì mà vẫn chạy
          // commit + recomputeAll + onChange là đánh dấu báo giá "chưa lưu", ghi bản nháp cục bộ, và
          // tính lại mọi công thức ra số lệch dấu phẩy động (5.637499999999999 thay 5.6375 đã lưu).
          // Model còn khớp giá trị lúc vào ô → không đụng gì (kể cả không chạy lại công thức, không
          // gỡ cờ đỏ). Còn lệch → commit như cũ, và chỉ tính lại + báo đổi khi commit có đổi thật —
          // đúng cách nhánh blur đang làm.
          const rec = items[i] as Record<string, unknown>;
          const fxNay = items[i].formulas?.[f];
          const khopMoc = escVal.trim().startsWith("=") ? fxNay === escVal.trim() : (!fxNay && (NUMERIC.has(f) ? fmtField(i, f, rec[f]) : String(rec[f] ?? "")) === escVal);
          // Mốc gồm cả CỜ ĐỎ (như nhánh blur): phím gõ đầu tiên đã gỡ `_fxLoi`, Esc trả lại cờ mà công thức
          // lẫn số vẫn khớp mốc → không vẽ lại thì ô trắng dù model đã đỏ (soát toàn diện đợt 4).
          const moc = () => { const c = rec as CoDo; return JSON.stringify(items[i].formulas || null) + "|" + String(rec[f]) + "|" + !!c._fxWarn?.[f] + !!c._fxLoi?.[f]; };
          const truoc = moc();
          // Ô ĐỎ vì LỖI TÍNH lúc vào ô (escLoi, xem nhoMocEscDo): gõ đã gỡ cờ, recomputeAll thì miễn ô đang
          // gõ — không trả ở đây thì cờ mất hẳn, lần rời ô kế tiếp commitCell(giuCoHong) không còn thấy cờ,
          // rơi vào nhánh GRID-03 ghi 0 đè số đã lưu, mà mốc hoàn tác của phiên bị bỏ ngay dưới → Ctrl+Z
          // không cứu được (hồi quy của 68f8800, soát toàn diện đợt 4).
          const escLoi = esc.dataset.escLoi != null;
          if (!khopMoc) {
            // Huỷ phiên gõ trên ô ĐỎ vì tham chiếu hỏng: trả lại công thức gốc thì trả luôn cờ — commitCell
            // coi đó là người dùng sửa ô: gỡ cờ và tính lại công thức gốc, ô hỏng thành ô "sạch" im lặng
            // mang số của hàng khác (L8).
            const coRef = coThamChieuHong(rec, f);
            // Bật lại cờ lỗi tính TRƯỚC commitCell: nó đọc cờ làm "đã đỏ từ trước" → không báo GRID-03 cho
            // một lần HUỶ (gõ "=F1*" rồi Esc). commitCell vẫn tự gỡ/bật theo công thức nó chốt.
            if (escLoi) datCoVong(i, f);
            commitCell(i, f, escVal);
            if (coRef && items[i].formulas?.[f] === escVal.trim()) { const c = rec as CoDo; (c._fxWarn || (c._fxWarn = {}))[f] = true; }
          }
          // Ô ĐỎ đã về đúng công thức lúc vào ô → trả SỐ lúc vào ô (onGridFocus nhớ ở escSo). Cả khi khopMoc
          // ĐÚNG: gõ "=E1*9" rồi tự sửa về "=E1" thì onNumInput đã ghi live số của hàng khác (4) vào model,
          // còn công thức đã lưu nay không tính được thì model giữ số gõ dở trước đó, hay commitCell vừa ghi
          // 0. Bỏ qua bước này thì ô đỏ mang số sai, mà mốc hoàn tác của phiên lại bị bỏ ngay dưới — Ctrl+Z
          // không lấy lại được (soát toàn diện đợt 3 L8).
          if (esc.dataset.escSo != null && items[i].formulas?.[f] === escVal.trim()) {
            try { const so = JSON.parse(esc.dataset.escSo); if (rec[f] !== so) rec[f] = so; } catch { /* giữ số đang có */ }
          }
          // …và trả CỜ lúc vào ô — cả khi khopMoc ĐÚNG (gõ thêm rồi xoá về y nguyên): commitCell không chạy.
          if (escLoi && items[i].formulas?.[f] === escVal.trim()) datCoVong(i, f);
          if (moc() !== truoc) { recomputeAll(); onChange(); }
          // Phiên sửa đã bị huỷ → bỏ luôn mốc undo của nó, nếu không Ctrl+Z kế tiếp chỉ "nuốt"
          // một nhịp rỗng thay vì lùi thao tác thật trước đó.
          const m = editUndoRef.current;
          if (m && m.i === i && m.f === f) {
            const moc = histRef.current.dropMark(); editUndoRef.current = null;
            // Phiên gõ SL nhóm đã tự BẬT ô (báo giá cũ "tắt + SL 3": gõ '5' → bật) thì huỷ phiên phải trả luôn cờ về
            // như mốc của nó — không thì SL về 3 mà ô kẹt bật + khoá. Chỉ khi nhóm SL ≠ 1 vẫn còn (SL 1 / trống thì cờ
            // không đổi tổng, giữ như cũ).
            if (moc !== undefined && moc.charAt(0) === "0" && groupSubtotal && coNhomNhanHeSo(items)) tuTatNhomGianTiep();
          }
        }
        lockCell(esc);
        // Esc trả chữ về lúc vào ô → đo lại hộp nới, không thì hộp giữ bề rộng của chữ vừa gõ dở.
        fitCell(esc);
        selRef.current = { anchor: { row: i, field: f }, focus: { row: i, field: f } };
        paintSel();
        return;
      }
      // 2) Có vùng CẮT chờ dán → Esc huỷ cắt (như Excel bỏ marching ants).
      if (cutPendingRef.current) { e.preventDefault(); cancelCut(); return; }
      // 3) Đang chọn VÙNG nhiều ô → bỏ chọn vùng.
      const sel = selRef.current;
      if (sel && (sel.anchor.row !== sel.focus.row || sel.anchor.field !== sel.focus.field)) { clearSel(); return; }
      // 3) Chọn 1 ô → THOÁT hẳn khỏi ô (Esc lần 2).
      e.preventDefault();
      clearSel();
      if (esc && typeof esc.blur === "function") esc.blur();
      return;
    }
    if (e.key === "Tab") {
      // Đang chọn VÙNG → Tab chạy vòng TRONG vùng (phải, hết hàng thì xuống hàng kế) — Excel.
      const rcSel = rectOf(selRef.current);
      if (rcSel && (rcSel.r0 !== rcSel.r1 || rcSel.c0 !== rcSel.c1)) {
        e.preventDefault(); e.stopPropagation();
        const keep = { ...selRef.current! };
        let nc = ci + (e.shiftKey ? -1 : 1), nr = i;
        if (nc > rcSel.c1) { nc = rcSel.c0; nr = i + 1 > rcSel.r1 ? rcSel.r0 : i + 1; }
        if (nc < rcSel.c0) { nc = rcSel.c1; nr = i - 1 < rcSel.r0 ? rcSel.r1 : i - 1; }
        moveTo(nr, FIELDS[nc], false, e.shiftKey ? -1 : 1);
        selRef.current = keep; paintSel();
        return;
      }
      // Biên của Tab là cột Hạng Mục (ô nhập đầu), KHÔNG phải cột STT: vòng về STT là dừng ở ô không
      // nhập được (GRID-02), còn Shift+Tab từ Hạng Mục mà lùi về STT rồi bị đẩy lại Hạng Mục thì kẹt.
      const colDau = FIELDS.indexOf("name");
      if (!e.shiftKey && (ci < lastCol || i < items.length - 1)) { e.preventDefault(); e.stopPropagation(); if (ci < lastCol) moveTo(i, FIELDS[ci + 1], false, 1); else moveTo(i + 1, FIELDS[colDau], false, 1); }
      else if (e.shiftKey && (ci > colDau || i > 0)) { e.preventDefault(); e.stopPropagation(); if (ci > colDau) moveTo(i, FIELDS[ci - 1], false, -1); else moveTo(i - 1, FIELDS[lastCol], false, -1); }
      return;
    }
    // Alt+↓ — mở danh sách gợi ý của ô (như Excel mở dropdown trong ô): ô Hạng Mục → gợi ý theo rạp.
    if (e.nativeEvent?.altKey && e.key === "ArrowDown" && f === "name" && fxBar && editable) {
      e.preventDefault(); e.stopPropagation();
      if (!editing) enterEdit(ae, { caretEnd: true }, "enter");
      nameSuggest(i, ae as HTMLTextAreaElement);
      return;
    }
    if (e.key.indexOf("Arrow") === 0) {
      const { dRow, dCol, prefer } = arrowStep(e.key);
      if (editing) {
        // EDIT (nhấp đúp/F2): mũi tên CHỈ chạy trong chữ — không rời ô, Ctrl+mũi tên nhảy theo
        // từ (trình duyệt xử lý). Muốn mũi tên chốt-và-đi thì bấm F2 lần nữa (sang ENTER) — Excel.
        if (editModeRef.current === "edit") return;
        // ENTER + đang gõ CÔNG THỨC: mũi tên chèn/di chuyển THAM CHIẾU Ô (point-mode bàn phím).
        if (!ctrl && (ae!.value || "").trim().startsWith("=") && tryKbRef(ae!, i, f, e)) { e.preventDefault(); e.stopPropagation(); return; }
        // ENTER thường: mũi tên CHỐT nội dung + đi ô kế (commit chạy ở blur khi moveTo đổi focus).
      }
      // Ctrl/⌘ + mũi tên → nhảy tới BIÊN bảng (thêm Shift = kéo vùng chọn tới biên), như Excel.
      if (ctrl) {
        e.preventDefault(); e.stopPropagation();
        moveTo(dRow < 0 ? 0 : dRow > 0 ? lastRow : i, FIELDS[dCol < 0 ? 0 : dCol > 0 ? lastCol : ci], e.shiftKey, prefer);
        return;
      }
      e.preventDefault(); e.stopPropagation();
      // → ở ô chữ CUỐI (NS của bảng nội bộ) đi tiếp sang ô chọn / ô tích đầu tiên dùng được của hàng.
      if (dCol > 0 && !e.shiftKey && ci === lastCol) { const d = OC_COT.map((c) => ocDung(i, c)).find(Boolean); if (d) { vaoOc(d); return; } }
      moveTo(i + dRow, FIELDS[ci + dCol] || f, e.shiftKey, prefer);
      return;
    }
    // GÕ LÀ ĐÈ (type-to-replace — READY → ENTER, đúng nếp Excel): ô đang CHỌN, gõ ký tự thường/
    // số/"=" → nội dung cũ được thay bằng ký tự vừa gõ, vào thẳng chế độ gõ. KHÔNG preventDefault
    // để trình duyệt tự chèn ký tự vào ô (đã xoá rỗng + mở khóa).
    if (!ctrl && !e.nativeEvent?.altKey && e.key.length === 1 && !editing && editable) {
      typeToReplace(ae, i, f);
      return;
    }
  };
  const onGridFocus = (e: { target: EventTarget | null }) => {
    // Vào ô chọn / ô tích (bàn phím — vaoOc — hay bấm chuột): thoát chế độ sửa của ô chữ vừa rời (blur đã
    // chốt nội dung), và bỏ vùng tô — ô này không thuộc vùng chọn, để vùng cũ lại là Ctrl+C chép chỗ khác.
    if ((e.target as HTMLElement | null)?.getAttribute?.("data-oc")) { onDangDung?.(); lockCell(null); clearSel(); return; }
    // Vào ô hình ảnh: cũng bỏ vùng tô — Ctrl+C/Ctrl+V lúc này thuộc ô ảnh, không phải vùng ô chữ cũ.
    if ((e.target as HTMLElement | null)?.getAttribute?.("data-o-anh")) { onDangDung?.(); lockCell(null); clearSel(); return; }
    const el = e.target as HTMLInputElement | HTMLTextAreaElement | null; const f = el?.getAttribute?.("data-f"); const tr = el?.closest?.("tr[data-row]");
    if (!f || !tr) return;
    onDangDung?.();   // Tab vào một ô cũng là "đang làm ở lưới này"
    const i = parseInt(tr.getAttribute("data-row") || "0", 10);
    focusRef.current = { i, f };
    if (!navigatingRef.current) { const sel = selRef.current; if (!sel || sel.anchor.row !== i || sel.anchor.field !== f) { selRef.current = { anchor: { row: i, field: f }, focus: { row: i, field: f } }; paintSel(); } }
    const fx = items[i]?.formulas?.[f]; if (fx && el) el.value = fx;   // ô có công thức → hiện =… để sửa
    if (el) el.dataset.escVal = el.value;   // lưu giá trị lúc VÀO ô — ESC hủy về giá trị này (như Excel)
    if (el) nhoMocEscDo(el, i, f);   // ô ĐỎ: nhớ cả số và cờ lúc vào ô — Esc trả lại đủ
    fitCell(el);
    highlightActiveFormulaRefs(el?.value || ""); syncFxBar();
  };
  const onGridBlur = (e: { target: EventTarget | null; relatedTarget?: EventTarget | null }) => {
    flushSoft();   // rời ô = chốt ngay lần vẽ đang hoãn (đừng để bấm Lưu trước khi vẽ kịp)
    if (pickingRef.current) return;   // đang point-pick → giữ focus, chưa commit
    const el = e.target as HTMLInputElement | HTMLTextAreaElement | null; const f = el?.getAttribute?.("data-f"); const tr = el?.closest?.("tr[data-row]");
    const i = parseInt(tr?.getAttribute("data-row") || "0", 10);
    const daGo = !!f && daGoO(i, f);  // đọc TRƯỚC khi xoá mốc: rời ô đỏ mà không gõ gì thì giữ cờ (L8)
    editUndoRef.current = null;       // hết phiên gõ — vào lại chính ô này lần sau phải ghi mốc MỚI
    if (f && tr && el) {
      // Mốc so gồm cả CỜ ĐỎ của ô: gõ "=F1*" vào ô đang 0 thì công thức đã được ghi live, số trước/sau cùng
      // là 0 — chỉ còn cờ `_fxLoi` đổi. Không tính cờ thì không vẽ lại → ô không đỏ dù đã báo lỗi; ngược lại
      // sửa đúng công thức mà ra đúng số cũ thì ô cứ đỏ mãi (phản biện đợt 3).
      const moc = () => { const c = items[i] as CoDo; return JSON.stringify(items[i].formulas || null) + "|" + String((items[i] as Record<string, unknown>)[f]) + "|" + !!c._fxWarn?.[f] + !!c._fxLoi?.[f]; };
      const before = moc();
      commitCell(i, f, el.value, !daGo);
      const after = moc();
      if (before !== after) { recomputeAll(); onChange(); }
      // RỜI focus → vẽ ô về GIÁ TRỊ HIỂN THỊ (kết quả nếu là công thức, hoặc số gom nghìn) — vì onGridFocus
      // đã set =… lúc focus; nếu dữ liệu không đổi sẽ không re-render nên phải tự set lại el.value ở đây.
      const rec = items[i] as Record<string, unknown>;
      const want = NUMERIC.has(f) ? fmtField(i, f, rec[f]) : ((rec[f] as string) ?? "");
      if (el.value !== want) el.value = want;
      fitCell(el, false);
    }
    clearActiveRefs(); setTimeout(closeAuto, 150);
    setTimeout(closeSug, 150);   // chờ cú click chọn gợi ý kịp "đáp đất" rồi mới đóng
    // RỜI HẲN khỏi lưới (bấm ra ngoài bảng) → BỎ tô vùng chọn, ô về màu bình thường.
    // Vẫn GIỮ khi qua thanh công thức fx (đang sửa ô đó) hoặc sang ô khác trong cùng lưới.
    const to = e.relatedTarget as HTMLElement | null;
    const stayInGrid = !!to && !!to.closest?.(KEEP_SEL);
    if (!stayInGrid) {
      setTimeout(() => {
        const ae = document.activeElement as HTMLElement | null;
        if (ae && ae.closest?.(KEEP_SEL)) return;   // đã quay lại lưới (hoặc đang bấm nút chèn hàng)
        clearSel();
      }, 60);
    }
  };

  // Đo bề ngang THẬT của vùng chứa lưới → COLS tính lại (cột số co/nở theo). Quan sát .tbl-scroll
  // chứ KHÔNG quan sát <table>: bảng tự đổi kích thước theo COLS nên nghe nó sẽ thành vòng lặp.
  //
  // CHỐNG DAO ĐỘNG (đây là thứ làm treo trang nếu bỏ qua): cột co lại → bảng thấp/cao khác đi →
  // thanh cuộn dọc của trang hiện rồi tắt → bề ngang đổi ~15px → cột lại co/nở → lặp vô tận, mỗi
  // vòng còn kéo theo đo lại chiều cao toàn bộ textarea. Vì vậy:
  //   · chỉ nhận thay đổi ĐỦ LỚN (>= 24px) — nhỏ hơn thì bố cục cột gần như không đổi
  //   · dùng clientWidth (bỏ qua thanh cuộn) thay vì contentRect
  //   · dồn về cuối khung hình bằng rAF để một loạt thay đổi liên tiếp chỉ tính một lần
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") { setWrapW(0); return; }
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const w = Math.round(el.clientWidth || 0);
        setWrapW((prev) => (prev === 0 || Math.abs(prev - w) >= 24 ? w : prev));
      });
    });
    ro.observe(el);
    return () => { if (raf) cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  // Safari/macOS không phải lúc nào cũng blur input khi bấm vùng không nhận focus. Dọn selection
  // ngay từ pointerdown ngoài lưới để màu/target không bị treo khác nhau giữa các trình duyệt.
  useEffect(() => {
    const onOutsidePointer = (ev: PointerEvent) => {
      const tb = tableRef.current, target = ev.target as HTMLElement | null;
      if (!tb || !target || tb.contains(target)) return;
      if (target.closest(KEEP_SEL)) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && tb.contains(active)) active.blur();
      clearOutsideRef.current();
    };
    document.addEventListener("pointerdown", onOutsidePointer, true);
    return () => document.removeEventListener("pointerdown", onOutsidePointer, true);
  }, []);

  // ── ô SỐ (công thức + gom nghìn live + autocomplete) / text / textarea ─────────
  const onNumInput = (i: number, f: string, el: HTMLInputElement, vuaGo?: string | null) => {
    editingRef.current = true;   // có gõ = đang SỬA (kể cả gõ tiếng Việt qua IME — keydown không bắt được)
    markEditUndo(i, f);          // Ctrl+Z lùi được cả ô (trước đây gõ tay KHÔNG hề ghi undo)
    fitCell(el);
    const raw = el.value; const it = items[i] as Record<string, unknown>;
    if (raw.trim().startsWith("=")) {
      // Đang GÕ công thức: LƯU LIVE vào model + eval ngay (như SPA), KHÔNG xóa formula khi đang gõ.
      if (!it.formulas) it.formulas = {};
      (it.formulas as Record<string, string>)[f] = raw.trim();
      if (oVongLap().has(khoaO(i, f))) datCoVong(i, f);   // vòng: KHÔNG ghi số live (mỗi phím sẽ nhân thêm một lần)
      else {
        fxVongRef.current = false;
        const live = evalFormula(raw.trim(), refsCho(i));
        ghiCoVong(i, f);
        if (live !== null) it[f] = NUMERIC.has(f) ? live : M.fmtNumCell(live);
      }
      fxAutocomplete(el); highlightActiveFormulaRefs(raw); syncFxBar();
      recomputeAll(khoaO(i, f)); onChange();   // re-eval ô tham chiếu chéo → lưu/hiển thị đúng; ô đang gõ không bị tô đỏ
      return;
    }
    const before = el.selectionStart ?? raw.length;
    // SỐ LƯỢNG / SỐ NGÀY là SỐ ĐO: dấu "." VỪA GÕ là dấu THẬP PHÂN (bàn phím số, thói quen máy US) → đổi
    // thành "," thập phân VN. Trước đây liveFormat coi mọi "." là dấu nghìn và XOÁ nó: gõ "2.5" ra 25.
    // Chỉ khi đúng phím vừa gõ là "." (inputType insertText) — xoá một chữ số nằm sau dấu chấm nghìn
    // của "1.500" thì dấu chấm đó vẫn là dấu nghìn. ĐƠN GIÁ không đổi: "250.000" gõ tay là tiền có dấu nghìn.
    const rawSo = vuaGo === "." && (f === "quantity" || f === "days" || f === "shifts") && before > 0 && raw[before - 1] === "." && !raw.includes(",")
      ? raw.slice(0, before - 1) + "," + raw.slice(before)
      : raw;
    const formatted = M.liveFormat(rawSo);
    el.value = formatted;
    const pos = M.conTroSauDinhDang(rawSo, before, formatted);
    try { el.setSelectionRange(pos, pos); } catch { /* */ }
    const n = M.parseVN(formatted); it[f] = n;
    if (it.formulas) delete (it.formulas as Record<string, string>)[f];
    if ((items[i].kind === "section" || items[i].kind === "subsection") && f === "quantity" && M.groupMult(items[i]) !== 1 && !groupSubtotal) onGroupSubtotal?.(true);
    closeAuto(); clearActiveRefs();
    // Gõ số là đường NÓNG nhất: trước đây mỗi phím gọi recomputeAll + onChange → React vẽ lại TOÀN
    // BỘ lưới. Đo được 73ms mỗi phím ở 1000 dòng (5.900 ô) — giật thấy rõ.
    // Nay: cập nhật NGAY đúng ô Thành Tiền của hàng đang gõ (phản hồi tức thì, chỉ 1 ô DOM), còn
    // tính lại công thức + vẽ lại cả lưới thì gộp về sau 180ms. Rời ô/copy/dán/undo đều chốt ngay.
    const k = items[i].kind;
    if (k !== "section" && k !== "subsection" && k !== "info") {
      const amtTd = tdOf(i, "_amount");
      if (amtTd) { amtTd.textContent = M.fmtNumCell(M.lineAmount(items[i], usesDays, usesShifts)); amtTayRef.current.add(i); }
    }
    onChangeSoft(true);
  };
  // ── HÀM XỬ LÝ Ô CỐ ĐỊNH (đo trên dev 2026-09-23, lưới 503 dòng) ─────────────────────────────
  // Mỗi ô từng nhận `onInput={(e) => …(i, f …)}` — một hàm MỚI ở mỗi lần vẽ. React thấy prop đổi
  // nên "cập nhật" lại MỌI ô nhập của MỌI dòng dù không gì đổi: ghi lại thuộc tính name/type trên
  // ~4.000 <input>, ghi lại nội dung ~1.500 <textarea>. Mỗi lần vẽ lại (180ms sau mỗi phím gõ) như
  // thế bắt trình duyệt tính lại kiểu chữ cả bảng: 250–325ms, cộng ~110ms React → gõ thấy ì rõ.
  // Nay mọi ô dùng CHUNG một hàm cố định (useCallback []), đọc dòng từ `tr[data-row]`, cột từ
  // `data-f`, vai trò từ `data-xl` của chính ô; việc thật đi qua `xuLyRef` (luôn trỏ closure của lần
  // vẽ mới nhất). Prop không đổi → React bỏ qua dòng không đổi → hết đợt ghi DOM thừa.
  const xuLyRef = useRef<{
    so: (i: number, f: string, el: HTMLInputElement, vuaGo?: string | null) => void;
    chu: (i: number, f: string, el: HTMLInputElement) => void;
    ta: (i: number, f: string, el: HTMLTextAreaElement) => void;
    tenNhom: (i: number, el: HTMLTextAreaElement) => void;
    tenHang: (i: number, el: HTMLTextAreaElement) => void;
    anh: (i: number, el: HTMLInputElement) => void;
    duyet: (i: number, checked: boolean) => void;
    luuKho: (i: number, checked: boolean) => void;
    chungTu: (i: number, v: string) => void;
    bam: (vai: string, i: number, el: HTMLElement) => void;
  } | null>(null);
  const xuLyO = useCallback((e: { target: EventTarget | null; nativeEvent?: Event }) => {
    const el = e.target as (HTMLInputElement & HTMLTextAreaElement) | null;
    const h = xuLyRef.current;
    if (!el || !h) return;
    const tr = el.closest("tr[data-row]");
    const i = tr ? parseInt(tr.getAttribute("data-row") || "-1", 10) : -1;
    if (i < 0) return;
    const f = el.getAttribute("data-f") || "";
    const vai = el.getAttribute("data-xl");
    if (vai === "so") {
      // Ký tự VỪA GÕ (không phải xoá/dán) — onNumInput cần biết người dùng bấm "." hay vừa xoá chữ số.
      const ne = e.nativeEvent as InputEvent | undefined;
      h.so(i, f, el, ne && ne.inputType === "insertText" ? ne.data : null);
    }
    else if (vai === "chu") h.chu(i, f, el);
    else if (vai === "ta") h.ta(i, f, el);
    else if (vai === "ten-nhom") h.tenNhom(i, el);
    else if (vai === "ten-hang") h.tenHang(i, el);
    else if (vai === "anh") h.anh(i, el);
    else if (vai === "duyet") h.duyet(i, el.checked);
    else if (vai === "luu-kho") h.luuKho(i, el.checked);
    else if (vai === "chung-tu") h.chungTu(i, el.value);
  }, []);
  /** Bấm / bấm đúp trong dòng (xoá dòng, xem công thức, ảnh, thanh toán) — cố định như xuLyO. */
  const xuLyBam = useCallback((e: { currentTarget: EventTarget | null }) => {
    const el = e.currentTarget as HTMLElement | null;
    const h = xuLyRef.current;
    if (!el || !h) return;
    const tr = el.closest("tr[data-row]");
    const i = tr ? parseInt(tr.getAttribute("data-row") || "-1", 10) : -1;
    if (i < 0) return;
    h.bam(el.getAttribute("data-xl") || "", i, el);
  }, []);
  const numInput = (i: number, f: "quantity" | "unitPrice" | "days" | "shifts") => {
    const it = items[i]; const fx = it.formulas?.[f]; const val = fmtField(i, f, it[f]);
    // KEY CỐ ĐỊNH (chỉ _k+field): KHÔNG để công thức/giá-trị lật key gây REMOUNT (mất focus khi gõ đè).
    // Hiển thị (kết quả công thức / giá trị sau dán-undo) đồng bộ qua paintCells ở effect (như SPA).
    return (<>
      <input autoComplete="off" name={f} key={`${it._k}-${f}`} data-f={f} inputMode="decimal" defaultValue={val} disabled={!suaO(i)}
        title="Số hoặc công thức Excel: =G3*E3, =SUM(H3:H8), 8% — bấm/kéo ô để chèn tham chiếu"
        data-xl="so" onInput={xuLyO} />
      {fx && <button type="button" className="fx-peek-badge" title={"Công thức: " + fx} data-fx-cot={f} data-xl="xem-fx" onClick={xuLyBam}>ƒ</button>}
    </>);
  };
  const txtInput = (i: number, f: string, ph?: string) => (
    <input autoComplete="off" name={f} data-f={f} defaultValue={(items[i][f as keyof M.Item] as string) || ""} placeholder={ph} disabled={!suaO(i)}
      data-xl="chu" onInput={xuLyO} />
  );
  const onTxtInput = (i: number, f: string, el: HTMLInputElement) => { editingRef.current = true; markEditUndo(i, f); fitCell(el); const fx = el.value.trim().startsWith("="); if (fx) { fxAutocomplete(el); highlightActiveFormulaRefs(el.value); } else { (items[i] as Record<string, unknown>)[f] = el.value; closeAuto(); clearActiveRefs(); } syncFxBar(); if (fx) onChange(); else onChangeSoft(); };
  const taInput = (i: number, f: string, ph?: string) => (
    <textarea autoComplete="off" name={f} data-f={f} rows={1} defaultValue={(items[i][f as keyof M.Item] as string) || ""} placeholder={ph} disabled={f === "ns" ? !suaNoiBo(i) : !suaO(i)}
      ref={autoGrow} data-xl="ta" onInput={xuLyO} />
  );
  const onTaInput = (i: number, f: string, el: HTMLTextAreaElement) => { editingRef.current = true; markEditUndo(i, f); (items[i] as Record<string, unknown>)[f] = el.value; autoGrow(el); onChangeSoft(); };
  const fcls = (i: number, f: string, base: string) => { const c = items[i] as CoDo; return base + (items[i].formulas?.[f] ? " has-formula" : "") + (c._fxWarn?.[f] || c._fxLoi?.[f] ? " cell-fx-error" : ""); };
  // Mốc hoàn tác RIÊNG cho thao tác duyệt (soát toàn diện L2): thiếu nó thì Ctrl+Z quay về mốc TRƯỚC
  // lần sửa ô liền trước, lùi âm thầm cả thao tác duyệt lẫn lần sửa đó. Ô tích là checkbox CÓ KIỂM
  // SOÁT (`checked`, xem dataCells): `defaultChecked` chỉ ghi thuộc tính HTML, mà ô người dùng đã
  // bấm thì trình duyệt thôi nghe thuộc tính đó (dirty checkedness) → sau Ctrl+Z ô vẫn hiện ✓ trong
  // khi model đã bỏ duyệt, Lưu là lưu ngược cái đang thấy. onChange ở đây luôn vẽ lại nên ô bám model.
  const toggleApprove = (i: number, checked: boolean) => { ghiSua(); const it = items[i] as Record<string, unknown>; it.approved = checked; it.approvedAt = checked ? new Date().toISOString() : null; onChange(); };
  xuLyRef.current = {
    so: onNumInput, chu: onTxtInput, ta: onTaInput,
    tenNhom: (i, el) => { cancelCut(); (items[i] as Record<string, unknown>).name = el.value; autoGrow(el); onChangeSoft(); },
    tenHang: (i, el) => { editingRef.current = true; markEditUndo(i, "name"); (items[i] as Record<string, unknown>).name = el.value; autoGrow(el); onChangeSoft(); nameSuggest(i, el); },
    anh: (i, el) => { addImages(i, el.files); el.value = ""; },
    duyet: toggleApprove,
    // Tích / chọn là MỘT bước hoàn tác (như Duyệt) và vẽ lại ngay để ô bám model; huỷ chế độ cắt như gõ (ghiSua).
    luuKho: (i, checked) => { ghiSua(); (items[i] as Record<string, unknown>).luuKho = checked; onChange(); },
    chungTu: (i, v) => { ghiSua(); (items[i] as Record<string, unknown>).chungTu = v || null; onChange(); },
    bam: (vai, i, el) => {
      if (vai === "xoa-dong") removeRow(i);
      else if (vai === "xem-tt") revealAmount(i, el);
      else if (vai === "xem-gia-nhom") revealSectionPrice(i, el);
      else if (vai === "xem-fx") {
        const f = el.getAttribute("data-fx-cot") || "";
        const fx = items[i].formulas?.[f];
        if (fx) peekFx(fx, fmtField(i, f, (items[i] as Record<string, unknown>)[f]));
      } else if (vai === "xem-ct") {
        const ridTho = (items[i] as Record<string, unknown>).rid;
        const rid = typeof ridTho === "string" ? ridTho.trim() : "";
        if (rid) setXemCt({ rid, loai: el.getAttribute("data-loai") === "vat" ? "vat" : "chi", ten: String((items[i] as Record<string, unknown>).name ?? "") });
      } else if (vai === "phong-anh" || vai === "xoa-anh") {
        const k = Number(el.getAttribute("data-k"));
        if (vai === "xoa-anh") removeImage(i, k);
        else { const src = ((items[i].images || []) as string[])[k]; if (src) setZoom(safeImgSrc(src)); }
      }
    },
  };

  // Sau mỗi render: (1) ĐỒNG BỘ mọi ô KHÔNG-focus về model (như SPA redraw — dán/undo/recompute hiển
  // thị đúng mà KHÔNG remount → không mất focus); (2) focus ô đích (paste/nav/undo); (3) tô lại vùng chọn.
  useEffect(() => {
    const tb = tableRef.current;
    // Quét TOÀN BỘ ô để kéo về đúng model là việc O(số ô) — với 1000 hàng là ~6.000 ô, mỗi ô còn
    // closest() + so chuỗi. Chỉ CẦN quét khi giá trị có thể đã đổi ngoài tầm mắt của người dùng:
    // undo/redo, dán, tính lại công thức, chèn/xoá hàng. Riêng lúc GÕ thì không: ô đang gõ tự có
    // giá trị đúng, các ô khác không hề đổi. Bỏ được lượt quét này là bỏ luôn phần O(n) mỗi phím.
    const boQuaLanNay = skipCellSync.current;
    skipCellSync.current = false;
    // Ô THÀNH TIỀN ĐÃ GHI TAY (onNumInput) → khớp lại model. Gõ SL "5" (ô nhảy 5.000) rồi Esc/Ctrl+Z
    // TRƯỚC lượt vẽ hoãn 180ms: model về 1, nhưng React so với chữ nó vẽ lần trước ("1.000") chứ không
    // so DOM thật ("5.000") nên không ghi gì — ô kẹt số đã huỷ tới khi dòng đổi dữ liệu. Chỉ duyệt
    // các hàng vừa gõ nên chi phí O(số hàng vừa gõ), đường gõ không chậm thêm.
    if (amtTayRef.current.size) {
      for (const i of amtTayRef.current) {
        const it = items[i]; if (!it || it.kind === "section" || it.kind === "subsection" || it.kind === "info") continue;
        const td = tdOf(i, "_amount"); const want = M.fmtNumCell(M.lineAmount(it, usesDays, usesShifts));
        if (td && td.textContent !== want) td.textContent = want;
      }
      amtTayRef.current.clear();
    }
    if (tb && !boQuaLanNay) {
      tb.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-f]").forEach((el) => {
        // Textarea đã nhận nội dung mới mà chưa đo lại chiều cao (ô trống "chưa bẩn" tự nhận
        // defaultValue khi dòng vẽ lại — dán khối, Ctrl+D, Undo/Redo… — soát toàn diện L1) → đo lại.
        // Áp cả ô đang focus: đo chiều cao không đụng chữ đang gõ.
        const laTa = el.tagName === "TEXTAREA";
        if (document.activeElement === el) { if (laTa && chuaDoCao(el as HTMLTextAreaElement)) autoGrow(el as HTMLTextAreaElement); return; }   // ô đang gõ → không ghi đè chữ
        const tr = el.closest("tr[data-row]"); if (!tr) return;
        const i = parseInt(tr.getAttribute("data-row") || "-1", 10); if (i < 0 || i >= items.length) return;
        const f = el.getAttribute("data-f") as string; const rec = items[i] as Record<string, unknown>;
        const want = NUMERIC.has(f) ? fmtField(i, f, rec[f]) : ((rec[f] as string) ?? "");
        if (el.value !== want) { el.value = want; if (laTa) autoGrow(el as HTMLTextAreaElement); }
        else if (laTa && chuaDoCao(el as HTMLTextAreaElement)) autoGrow(el as HTMLTextAreaElement);
      });
    }
    if (focusPend.current && tableRef.current) {
      const { i, f, dongBo } = focusPend.current; focusPend.current = null;
      // Dán khối / dựng lại vừa ghi đè model — có thể ghi cả ô ĐANG giữ tiêu điểm, ô mà lượt quét trên
      // bỏ qua. Kéo nó về model TRƯỚC khi dời tiêu điểm, kẻo blur chốt số cũ đè lên số vừa dán, hoặc ô
      // đích đang focus sẵn (el.focus() không phát sự kiện) kẹt số cũ thay cho công thức vừa dán (L6).
      // Làm ở đây chứ không ngay trong onPaste: dán lên hàng NHÓM chèn hàng, `data-row` chỉ đúng sau
      // lượt vẽ này.
      if (dongBo) syncActiveCell();
      const el = tableRef.current.querySelector(`tr[data-row="${i}"] [data-f="${f}"]`) as HTMLInputElement | HTMLTextAreaElement | null;
      if (el) {
        // Ô đích (paste/nav) có thể vừa là activeElement → paintCells đã SKIP nên còn giá trị CŨ.
        // Đồng bộ về model trước khi focus (ô công thức để onGridFocus hiện =… lúc focus).
        const rec = items[i] as Record<string, unknown>;
        const fx = (rec.formulas as Record<string, string> | undefined)?.[f];
        if (!fx) { const want = NUMERIC.has(f) ? fmtField(i, f, rec[f]) : ((rec[f] as string) ?? ""); if (el.value !== want) { el.value = want; if (el.tagName === "TEXTAREA") autoGrow(el as HTMLTextAreaElement); } }
        navigatingRef.current = true; el.focus(); navigatingRef.current = false;
        lockCell(el);
      }
    }
    paintSel();
  });

  // ── chiều rộng cột — co dãn theo bề ngang THẬT của vùng chứa ────────────────────
  // <colgroup> + table-layout:fixed = trình duyệt TÔN TRỌNG width đã khai. Để mặc định (auto),
  // width chỉ là gợi ý: header dài ("SỐ LƯỢNG", "(không xuất Excel)") ép cột số phình ra, còn cột
  // Hạng Mục — ô duy nhất co được vì textarea width:100% có min-content ≈ 0 — bị bóp còn vài chục
  // px, chữ vỡ dọc từng ký tự ("Ba/nne/r").
  //
  // Thứ tự nhường chỗ khi cửa sổ hẹp dần (zoom to, laptop nhỏ, mở thêm cột):
  //   1. cột SỐ co lại theo tỉ lệ, tới mức tối thiểu vẫn đọc được số tiền
  //   2. cột NỘI DUNG (Hạng Mục / Chi Tiết) co tới ngưỡng còn đọc được ~2 chữ mỗi dòng
  //   3. hết đường co → .tbl-scroll cuộn ngang, KHÔNG bóp méo (giống .proj-table/.extra-grid)
  const COLS = useMemo(() => {
    // { ideal, floor } — floor là mức hẹp nhất còn đọc được, không co quá mức này.
    const fixed: Array<{ ideal: number; floor: number }> = [
      { ideal: 50, floor: 38 },                                  // STT
      { ideal: 80, floor: 54 },                                  // ĐVT
      { ideal: 90, floor: 62 },                                  // SỐ LƯỢNG
      ...(usesShifts ? [{ ideal: 70, floor: 50 }] : []),         // SỐ CA (mẫu CINETOUR) — TRƯỚC Số Ngày
      ...(usesDays ? [{ ideal: 80, floor: 54 }] : []),           // SỐ NGÀY
      { ideal: 130, floor: 92 },                                 // ĐƠN GIÁ — "1.293.500" cần ~88px
      { ideal: 140, floor: 96 },                                 // THÀNH TIỀN
      { ideal: 150, floor: 96 },                                 // GHI CHÚ
      ...(internalNote ? [{ ideal: 150, floor: 96 }] : []),      // GHI CHÚ NỘI BỘ
      ...(cotNoiBo ? [{ ideal: 130, floor: 90 }, { ideal: 112, floor: 102 }, { ideal: 130, floor: 92 }, { ideal: 90, floor: 72 }] : []),   // NS · CHỨNG TỪ · TT SAU THUẾ · LƯU KHO ("VAT 10%" + mũi tên ô chọn cần ~100px)
      ...(showImages ? [{ ideal: 150, floor: 110 }] : []),       // HÌNH ẢNH — thumbnail 44px + nút
      ...(approveCol ? [{ ideal: 120, floor: 92 }] : []),        // DUYỆT
      ...(payCol ? [{ ideal: 140, floor: 104 }] : []),           // THANH TOÁN
      ...(editable ? [{ ideal: 40, floor: 36 }] : []),           // nút ✕ (nút ↳ thêm hàng con đã bỏ 2026-09-23 → còn 1 nút 26px)
    ];
    const idealFixed = fixed.reduce((a, c) => a + c.ideal, 0);
    const floorFixed = fixed.reduce((a, c) => a + c.floor, 0);
    // Cột nội dung: rộng rãi trên desktop, hẹp hơn trên màn nhỏ (vẫn đủ ~2 chữ/dòng, không vỡ dọc).
    const narrow = wrapW > 0 && wrapW < 720;
    const nameMin = narrow ? 180 : 260;
    const detailMin = narrow ? 140 : 200;
    const contentMin = nameMin + (showDetail ? detailMin : 0);

    // Chưa đo được (lần render đầu) → dùng bề rộng lý tưởng, ResizeObserver sẽ chỉnh lại ngay sau.
    // VIEN: bảng rộng calc(100% − 4px) (styles.css `.excel-table.grid-fixed`) + nửa viền ngoài ~2px → cột chỉ có khung − 6px.
    const VIEN = 6;
    let scale = 1;
    if (wrapW > 0 && wrapW < idealFixed + contentMin + VIEN) {
      // Phần còn lại cho cột số sau khi chừa đủ chỗ cho cột nội dung. Cột chạm SÀN giữ sàn, phần còn lại mới chia theo tỉ lệ
      // cho các cột chưa chạm. Bản trước co ĐỀU rồi mới kẹp sàn (STT, nút ✕) nên tổng vượt khung: đo ở 1280×720 menu mở, cột
      // cố định 659px trong khi chỉ còn 642px → lưới bật thanh cuộn ngang 11px và cột ✕ bị cắt mép.
      const ngan = wrapW - contentMin - VIEN;
      if (ngan <= floorFixed) scale = 0;   // không đủ cả mức sàn → mọi cột về sàn, .tbl-scroll cuộn ngang (đúng ý cũ)
      else {
        scale = ngan / idealFixed;
        for (let lap = 0; lap < fixed.length; lap++) {
          const chuaCham = fixed.filter((c) => c.ideal * scale >= c.floor);
          if (!chuaCham.length) break;
          const conLai = ngan - fixed.filter((c) => c.ideal * scale < c.floor).reduce((a, c) => a + c.floor, 0);
          const tiLe = conLai / chuaCham.reduce((a, c) => a + c.ideal, 0);
          if (Math.abs(tiLe - scale) < 1e-9) break;
          scale = tiLe;
        }
      }
      scale = Math.min(1, scale);
    }
    // Làm tròn XUỐNG: làm tròn thường cộng dồn tới +0,5px mỗi cột; phần lẻ dư về cột Hạng Mục (w: null).
    const w = (c: { ideal: number; floor: number }) => Math.max(c.floor, Math.floor(c.ideal * scale));

    let k = 0;
    const stt = w(fixed[k++]);
    const dvt = w(fixed[k++]);
    const qty = w(fixed[k++]);
    const ca = usesShifts ? w(fixed[k++]) : 0;
    const days = usesDays ? w(fixed[k++]) : 0;
    const price = w(fixed[k++]);
    const amount = w(fixed[k++]);
    const notes = w(fixed[k++]);
    const internal = internalNote ? w(fixed[k++]) : 0;
    const noiBo = cotNoiBo ? COT_NOI_BO.map(() => w(fixed[k++])) : [];
    const images = showImages ? w(fixed[k++]) : 0;
    const approve = approveCol ? w(fixed[k++]) : 0;
    const pay = payCol ? w(fixed[k++]) : 0;
    const act = editable ? w(fixed[k]) : 0;   // cột cuối — không cần tăng k nữa

    const cols: Array<{ w: number | null; min: number }> = [
      { w: stt, min: stt },
      { w: null, min: nameMin },                          // Hạng Mục — ăn phần dư
      ...(showDetail ? [{ w: null, min: detailMin }] : []),  // Chi Tiết — ăn phần dư
      { w: dvt, min: dvt },
      { w: qty, min: qty },
      ...(usesShifts ? [{ w: ca, min: ca }] : []),
      ...(usesDays ? [{ w: days, min: days }] : []),
      { w: price, min: price },
      { w: amount, min: amount },
      { w: notes, min: notes },
      ...(internalNote ? [{ w: internal, min: internal }] : []),
      ...noiBo.map((x) => ({ w: x, min: x })),
      ...(showImages ? [{ w: images, min: images }] : []),
      ...(approveCol ? [{ w: approve, min: approve }] : []),
      ...(payCol ? [{ w: pay, min: pay }] : []),
      ...(editable ? [{ w: act, min: act }] : []),
    ];
    return cols;
  }, [wrapW, showDetail, usesDays, usesShifts, internalNote, cotNoiBo, showImages, approveCol, payCol, editable]);
  // Hẹp hơn tổng min → .tbl-scroll CUỘN NGANG thay vì bóp méo. Trước đây .excel-table chỉ có
  // min-width bên trong @media (max-width:920px) nên desktop không hề có chốt chặn nào.
  const tableMinW = COLS.reduce((a, c) => a + c.min, 0);

  // Cột đổi bề ngang → mọi textarea vẫn giữ style.height đo từ bề ngang CŨ: ô từng bị hẹp (chữ wrap
  // 30 dòng) nên cao ~430px, cột rộng ra rồi vẫn cao y nguyên vì autoGrow chỉ chạy lúc mount / lúc
  // gõ / lúc đổi giá trị. Đo lại toàn bộ sau mỗi lần bố cục cột thay đổi.
  //
  // TRỪ lượt ĐẦU TIÊN wrapW đi từ 0 lên (soát toàn diện L70): lúc dựng lưới (mỗi lần đổi sheet) từng
  // textarea đã tự đo (ref={autoGrow}) với đúng bề ngang thật của bảng — wrapW = 0 chỉ là COLS chưa
  // biết khung, còn DOM thì đã nằm trong khung thật. Nếu COLS tính với bề ngang vừa báo TRÙNG chữ ký
  // lúc dựng và khung không đổi (< 24px, cùng ngưỡng với ResizeObserver) thì bố cục y hệt → đo lại cả
  // lưới là thừa (lưới 150 ô = 300 lượt đo mỗi lần đổi sheet). Không bỏ qua khi: màn hẹp (cột co thật),
  // lưới dựng lúc bị ẩn (khung 0 → ô đo ra 0, phải đo lại khi hiện), hay mọi lần đổi cỡ về sau — cột
  // Hạng Mục `w: null` nở theo khung nên COLS không đổi mà chữ vẫn gấp dòng khác.
  const lucDungRef = useRef<{ chuKy: string; khung: number } | null | false>(null);   // false = đã qua lượt đầu
  useEffect(() => {
    const tb = tableRef.current;
    const chuKy = COLS.map((c) => `${c.w}/${c.min}`).join(",");
    if (lucDungRef.current === null) lucDungRef.current = { chuKy, khung: Math.round(scrollRef.current?.clientWidth || 0) };
    if (!tb || !wrapW) return;
    const moc = lucDungRef.current; lucDungRef.current = false;
    if (moc && moc.khung > 0 && moc.chuKy === chuKy && Math.abs(moc.khung - wrapW) < 24) return;
    // Đo lại chiều cao MỌI textarea là việc nặng (mỗi ô một lần reflow) — dồn về cuối khung hình và
    // bỏ qua trong lúc người dùng đang gõ, kẻo lưới dài vài trăm hàng bị khựng.
    const raf = requestAnimationFrame(() => {
      if (editingRef.current) return;
      tb.querySelectorAll("textarea").forEach((t) => autoGrow(t as HTMLTextAreaElement));
    });
    return () => cancelAnimationFrame(raf);
    // COLS dựng lại mỗi khi bề ngang hay bộ cột đổi — bố cục cột đổi thì chiều cao ô phải đo lại.
  }, [wrapW, COLS]);

  // ── derived ───────────────────────────────────────────────────────────────────
  const sectionSum = tinhTongNhom().tong;
  const extraCols = (internalNote ? 1 : 0) + (cotNoiBo ? COT_NOI_BO.length : 0) + (approveCol ? 1 : 0) + (payCol ? 1 : 0);
  const infoColspan = 6 + (showDetail ? 1 : 0) + (usesDays ? 1 : 0) + (usesShifts ? 1 : 0) + extraCols;
  // Chữ ký dòng cho DongNho: cấu hình cột (đổi là vẽ lại MỌI dòng) + mọi trường dòng hiển thị.
  const cauHinhSig = [editable, showDetail, usesDays, usesShifts, internalNote, !!cotNoiBo, showImages, approveCol, canApprove, payCol, !!daChi, groupSubtotal, !!hideGroupAmounts, numberSubs, fxBar, infoColspan, imgVer, duyetSig ?? "", !!moCotNoiBoKhiKhoa, vatPercent].join("|");
  const chuKy = (i: number, them: string) => {
    const it = items[i] as Record<string, unknown>;
    return [cauHinhSig, i, them, it.kind, it.label, it.name, it.detail, it.unit, it.quantity, it.quantityExact, it.days, it.shifts, it.unitPrice,
      it.notes, it.internalNote, it.ns, it.luuKho, it.chungTu, it.approved, it.approvedAt, it.trangThaiDuyet, it.lyDoTra, khoaI(i), chanXoaI(i), payCol ? JSON.stringify(daChiCua(i)) : "", vatCua(i), vatRiengCua(i),
      JSON.stringify(it.formulas || null), JSON.stringify(it._fxWarn || null), JSON.stringify(it._fxLoi || null),
      ((it.images as string[] | undefined) || []).map((x) => x.length).join(",")].join("\u0001");
  };
  // Chuỗi STT của từng hàng (A/B/C cho nhóm, 1/2/3 cho nhóm con khi mẫu đánh số, số thứ tự cho hàng
  // thường) — dựng sẵn để CHÉP được cột STT, và để dán ở nơi khác vẫn đọc ra được loại hàng.
  const sttText: string[] = [];
  { let n = 0, sIdx = -1, sub = 0;
    for (let i = 0; i < items.length; i++) {
      if (rk[i] === "section") {
        if (items[i].kind === "subsection") sttText[i] = String(items[i].label || (numberSubs ? String(++sub) : ""));
        else { sIdx++; sub = 0; sttText[i] = String(items[i].label || M.groupLetter(sIdx)); }
        n = 0;
      } else if (rk[i] === "head") { n++; sttText[i] = numberSubs ? "" : String(n); }
      else sttText[i] = "";   // hàng con (bị rowspan nuốt) và dòng thông tin: không có STT riêng
    }
  }
  let sttNo = 0, sectionIdx = -1, subNo = 0;

  // ── XEM CÔNG THỨC ô KHÓA (như Excel) ────────────────────────────────────────
  // Double-click ô khóa (Thành Tiền / Đơn giá nhóm / Thành tiền nhóm / Tổng sheet) → hiện công
  // thức (chỉ đọc) ở thanh fx + sáng ô tham chiếu. Chỉ minh bạch cách tính, không sửa được.
  const Lq = letterOf("quantity"), Lp = letterOf("unitPrice"), Ld = letterOf("days"), Lc = letterOf("shifts"), La = letterOf("_amount");
  const childAmountRange = (si: number): [number, number] | null => {
    let first: number | null = null, last = 0;
    for (let j = si + 1; j < items.length; j++) {
      const k = items[j].kind;
      if (k === "section" || k === "subsection") break;
      if (k === "info") continue;
      if (first == null) first = j; last = j;
    }
    return first == null ? null : [first + 1, last + 1];
  };
  const setFxBar = (addr: string | null, formula: string | null) => {
    if (!fxBar) return;
    if (fxAddrRef.current) fxAddrRef.current.textContent = addr || "—";
    if (fxInputRef.current) { fxInputRef.current.value = formula || ""; fxInputRef.current.readOnly = true; }
    highlightActiveFormulaRefs(formula || "");
  };
  // Toggle: bấm đúp → hiện CÔNG THỨC ngay TRONG ô (chữ xanh, mono); bấm đúp lần nữa → về số.
  const toggleCellFormula = (td: HTMLElement, addr: string, formula: string) => {
    if (td.dataset.fxShown) {
      td.textContent = td.dataset.fxVal || "";
      td.style.fontFamily = ""; td.style.fontWeight = ""; td.style.fontSize = ""; td.style.whiteSpace = "";
      delete td.dataset.fxShown; delete td.dataset.fxVal; td.removeAttribute("title");
      setFxBar(null, null);
    } else {
      td.dataset.fxVal = td.textContent || ""; td.dataset.fxShown = "1";
      td.textContent = formula; td.title = formula;
      /* màu chữ công thức: CSS `[data-fx-shown]` theo sáng/tối (styles.css --fx-cell) */ td.style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, monospace"; td.style.fontWeight = "600"; td.style.fontSize = "11.5px"; td.style.whiteSpace = "nowrap";
      setFxBar(addr, formula);
    }
  };
  const revealAmount = (i: number, td: HTMLElement) => {
    const it = items[i]; if (!it) return;
    let addr: string | null = null, formula: string | null = null;
    if (it.kind === "section" || it.kind === "subsection") {
      if (!groupSubtotal) return;
      const rng = childAmountRange(i); if (!rng) return;
      addr = `${La}${i + 1}`; formula = `=SUM(${La}${rng[0]}:${La}${rng[1]})*${Lq}${i + 1}`;   // Thành tiền nhóm = (Σ con) × SL nhóm
    } else if (it.kind === "item" || it.kind === "sub") {
      // SL × [Ca] × [Ngày] × ĐG — đúng thứ tự cột trên lưới (Số Ca trước Số Ngày) và đúng công thức ô Thành Tiền trong tệp Excel.
      const thuaSo = [Lq, ...(usesShifts ? [Lc] : []), ...(usesDays ? [Ld] : []), Lp];
      addr = `${La}${i + 1}`; formula = "=" + thuaSo.map((L) => `${L}${i + 1}`).join("*");
    }
    if (formula) toggleCellFormula(td, addr as string, formula);
  };
  const revealSectionPrice = (i: number, td: HTMLElement) => {
    const it = items[i];
    // Banner nhóm CHA (section chứa nhóm con, không có mục trực tiếp): Đơn giá = SUM(đơn giá các NHÓM CON).
    if (numberSubs && it && it.kind === "section") {
      const cells: string[] = [];
      for (let j = i + 1; j < items.length; j++) { const k = items[j].kind; if (k === "section") break; if (k === "subsection") cells.push(`${Lp}${j + 1}`); }
      if (cells.length) { toggleCellFormula(td, `${Lp}${i + 1}`, `=SUM(${cells.join(",")})`); return; }
    }
    const rng = childAmountRange(i); if (!rng) return;
    toggleCellFormula(td, `${Lp}${i + 1}`, `=SUM(${La}${rng[0]}:${La}${rng[1]})`);   // Đơn giá nhóm = Σ Thành Tiền mục con
  };
  // CÙNG luật với khối tổng của màn soạn (lib/congThucTong): bản cũ liệt kê MỌI hàng nhóm + nhóm con nên mẫu đánh số
  // nhóm con (nhóm cha dồn tổng nhóm con lên) đếm hai lần, và nhóm rỗng cũng bị tô.
  const revealSheetTotal = (td: HTMLElement) => {
    const ct = congThucTongSheet(items, { groupSubtotal, usesDays, usesShifts, numberSubs, La, Lq });
    if (ct.phanTu.length) toggleCellFormula(td, "Tổng", ct.congThuc);
  };
  // ── Cột "Hình ảnh": chèn NHIỀU ảnh/ô, tự NÉN nhỏ (canvas → JPEG ~0.82, cạnh tối đa 1400px) trước
  //    khi lưu để đỡ nặng DB; nền trắng để PNG trong suốt không bị đen. Tối đa 10 ảnh/ô. ──
  const IMG_MAX_DIM = 1400, IMG_MAX = 10;
  const fileToImg = (file: File): Promise<string | null> => new Promise((resolve) => {
    if (!file.type.startsWith("image/")) return resolve(null);
    const r = new FileReader();
    r.onerror = () => resolve(null);
    r.onload = () => {
      const im = new Image();
      im.onerror = () => resolve(null);
      im.onload = () => {
        let w = im.width, h = im.height;
        if (Math.max(w, h) > IMG_MAX_DIM) { const s = IMG_MAX_DIM / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
        const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
        const ctx = cv.getContext("2d"); if (!ctx) return resolve(String(r.result));
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(im, 0, 0, w, h);
        try { resolve(cv.toDataURL("image/jpeg", 0.82)); } catch { resolve(String(r.result)); }
      };
      im.src = String(r.result);
    };
    r.readAsDataURL(file);
  });
  // Nén là BẤT ĐỒNG BỘ (soát toàn diện đợt 4, cùng lớp L61): trong lúc chờ, hàng phía trên có thể bị
  // xoá/chèn, ô có thể được chọn thêm ảnh lần hai, lưới có thể đã gỡ (đổi sheet, rời trang) hay nhận
  // mảng items mới (nạp lại sau Lưu). Bản cũ ghi `items[i].images = [...cur, ...out]` theo chỉ số và
  // danh sách chụp lúc chọn tệp → ảnh rơi sang hạng mục khác, lần xong sau đè mất ảnh của lần trước,
  // và onChange của lưới đã gỡ vẫn chạy. Nay: nhận hàng theo `_k` lúc chọn, đọc ảnh HIỆN CÓ lúc ghi,
  // và chỉ ghi khi lưới còn gắn trên đúng mảng lúc chọn — không thì báo để người dùng chọn lại.
  const addImages = async (i: number, files: FileList | File[] | null) => {
    if (!editable || !files || !files.length) return;
    const room = IMG_MAX - ((items[i].images || []) as string[]).length;
    if (room <= 0) { toast(`Tối đa ${IMG_MAX} ảnh mỗi ô`, "info"); return; }
    const mangLucChon = items, hangLucChon = items[i], kHang = hangLucChon._k;
    const out: string[] = [];
    for (const f of Array.from(files).slice(0, room)) { const d = await fileToImg(f); if (d) out.push(d); }
    if (!out.length) return;
    // `_k` là trường tuỳ chọn: hàng thiếu khoá mà tìm `_k === undefined` là khớp nhầm hàng ĐẦU TIÊN cũng
    // thiếu khoá → nhận theo chính đối tượng hàng (Ctrl+Z thay đối tượng thì không thấy → báo chọn lại).
    const timLai = () => (kHang != null ? items.findIndex((it) => it._k === kHang) : items.indexOf(hangLucChon));
    const j = conGanRef.current && itemsNayRef.current === mangLucChon ? timLai() : -1;
    if (j < 0) { toast("Ảnh chưa được thêm — bảng đã đổi trong lúc xử lý ảnh (xoá hàng, đổi sheet, nạp lại). Hãy chọn lại ảnh", "error"); return; }
    const cur = (items[j].images || []) as string[];
    const them = out.slice(0, IMG_MAX - cur.length);
    if (them.length < out.length) toast(`Tối đa ${IMG_MAX} ảnh mỗi ô — bỏ ${out.length - them.length} ảnh thừa`, "info");
    if (!them.length) return;
    ghiSua(); (items[j] as Record<string, unknown>).images = [...cur, ...them]; onChange(); setImgVer((v) => v + 1);
  };
  const removeImage = (i: number, k: number) => {
    if (!editable) return;
    const cur = (items[i].images || []) as string[];
    ghiSua(); (items[i] as Record<string, unknown>).images = cur.filter((_, idx) => idx !== k); onChange(); setImgVer((v) => v + 1);
  };
  /** Mức VAT kế toán chọn riêng cho hàng ở hộp Khoản chi (undefined: chưa chọn). */
  function vatRiengCua(i: number): number | undefined { return daChi?.mucVat?.[String((items[i] as Record<string, unknown>).rid ?? "")]; }
  /** % VAT đang áp cho hàng: kế toán chọn riêng → mức ở cột CHỨNG TỪ → VAT của báo giá. */
  function vatCua(i: number): number { return thueSuatVat(vatRiengCua(i), (items[i] as Record<string, unknown>).chungTu, vatPercent); }
  // ── Cột THANH TOÁN — CHỈ XEM (xem prop `payCol`/`daChi`). ──
  const daChiCua = (i: number): DaChiHang | null => {
    const it = items[i] as Record<string, unknown> | undefined;
    if (!it) return null;
    if (daChi) { const rid = typeof it.rid === "string" ? it.rid.trim() : ""; return rid ? daChi.get(rid) ?? null : null; }
    return it.paid === true ? { rid: "", paidAt: typeof it.paidAt === "string" ? it.paidAt : null, paidByName: null, coAnh: it.hasPaidProof === true, paid: true } : null;
  };
  // 📎 / 🧾 bấm được khi map mang `nguon` (báo giá + phía) — mở hộp XemChungTu (chỉ xem, máy chủ kiểm quyền + ghi nhật ký).
  // Nút chỉ hiện khi máy chủ báo người này MỞ ĐƯỢC chứng từ của hàng (`xemChungTu`) — người chỉ xem chung thấy chữ trạng thái.
  const oThanhToan = (i: number) => { const h = daChiCua(i); return <OThanhToan h={h} chungTu={(items[i] as Record<string, unknown>).chungTu} onBam={daChi?.nguon && h?.xemChungTu ? xuLyBam : undefined} />; };
  const imagesCell = (i: number) => {
    const imgs = (items[i].images || []) as string[];
    return (
      // Ô hình ảnh NHẬN TIÊU ĐIỂM được (bấm vào chỗ trống của ô, hoặc Tab) → Ctrl+V dán ảnh từ clipboard
      // (ảnh chụp màn hình, "Copy image" từ trình duyệt/Zalo) — xem nhánh `data-o-anh` đầu onPaste.
      <div className="cell-images" data-o-anh="1" tabIndex={editable ? 0 : undefined}
        title={editable ? "Bấm vào đây rồi Ctrl+V để dán ảnh" : undefined} aria-label={editable ? "Ô hình ảnh — Ctrl+V để dán ảnh" : undefined}>
        {imgs.map((src, k) => (
          <span className="cell-img" key={k}>
            <img src={safeImgSrc(src)} alt="" loading="lazy" title="Bấm để xem lớn" data-k={k} data-xl="phong-anh" onClick={xuLyBam} />
            {editable && <button type="button" className="img-rm" title="Xoá ảnh" data-k={k} data-xl="xoa-anh" onClick={xuLyBam}>✕</button>}
          </span>
        ))}
        {editable && imgs.length < IMG_MAX && (
          <label className="img-add" title="Thêm ảnh (chọn 1 hoặc nhiều)">＋
            <input name="anh" type="file" accept="image/*" multiple style={AN_O} data-xl="anh" onChange={xuLyO} />
          </label>
        )}
      </div>
    );
  };
  const fxTitle = fxBar ? "Bấm đúp để xem công thức (như Excel)" : undefined;
  // Ô số nhóm đang ẨN (chữ trùng màu nền): rê chuột vẫn đọc được số — như bấm vào ô Excel xem thanh công thức.
  const tieuDeAnSo = (so: string) => `Đã ẩn (chữ trùng màu nền): ${so || "0"} — vẫn tính vào tổng${fxTitle ? ` · ${fxTitle}` : ""}`;
  // Như Excel: bấm sang chỗ khác → ô đang hiện công thức TỰ về số. Gắn 1 lần toàn cục.
  useEffect(() => {
    if (document.body.dataset.fxRevertBound) return;
    document.body.dataset.fxRevertBound = "1";
    const onDown = (ev: MouseEvent) => {
      const shown = document.querySelectorAll<HTMLElement>("[data-fx-shown]");
      if (!shown.length) return;
      const target = ev.target as Node;
      shown.forEach((td) => {
        if (td === target || td.contains(target)) return;   // bấm trong chính ô đó → giữ
        td.textContent = td.getAttribute("data-fx-val") || "";
        td.style.fontFamily = ""; td.style.fontWeight = ""; td.style.fontSize = ""; td.style.whiteSpace = "";
        td.removeAttribute("data-fx-shown"); td.removeAttribute("data-fx-val"); td.removeAttribute("title");
      });
      if (!document.querySelector("[data-fx-shown]")) {
        // MỌI thanh công thức, không chỉ thanh đầu: lưới chính VÀ bảng nội bộ (Chi phí HCM / Phí KH…) đều có fx-bar với cùng
        // id, getElementById chỉ trả thanh đầu → thanh của bảng nội bộ giữ nguyên ô / công thức cũ (soát DevTools 2026-10-06).
        document.querySelectorAll<HTMLInputElement>("input.fx-input").forEach((inEl) => { if (inEl.readOnly) inEl.value = ""; });
        document.querySelectorAll<HTMLElement>(".fx-addr").forEach((addrEl) => { addrEl.textContent = "—"; });
        document.querySelectorAll<HTMLElement>("td.cell-ref-active").forEach(goORef);
      }
    };
    document.addEventListener("mousedown", onDown, true);
  }, []);

  /** Ô "TT SAU THUẾ" — chỉ đọc, KHÔNG có địa chỉ ô (không vào sơ đồ công thức nên không dịch chữ cột nào). */
  const oCoThue = (i: number) => {
    const ct = (items[i] as Record<string, unknown>).chungTu, vat = vatCua(i);
    const v = tienCoThue(M.lineAmount(items[i], usesDays, usesShifts), ct, vat);
    return <td className="col-co-thue" title={nhanThue(ct, vat)}>{v == null ? "—" : M.fmtNumCell(v)}</td>;
  };

  /** Ô CHỨNG TỪ: chọn thẳng VAT 8% / VAT 10% (chị Lan Anh 2026-12-22). Ô luôn hiện mức ĐANG ÁP — đúng số ở TT SAU THUẾ bên
   *  cạnh: hàng cũ mang mã "VAT" hiện theo VAT của báo giá; kế toán đã chọn mức riêng thì hiện mức đó và khoá mức kia (chọn ở
   *  đây không đổi được số phải trả, để chọn thì ô tự nhảy ngược lại). */
  const oChungTu = (i: number) => {
    const ma = (items[i] as Record<string, unknown>).chungTu, rieng = vatRiengCua(i);
    const laVat = loaiChungTu(ma) === "VAT", muc = vatCua(i), mucLa = laVat && !(MUC_VAT as readonly number[]).includes(muc);
    return (
      <select name="chungTu" value={laVat ? (mucLa ? "VAT" : `VAT${muc}`) : String(ma || "")} disabled={!suaNoiBo(i)} data-xl="chung-tu" data-oc="chungTu" onChange={xuLyO} aria-label="Chứng từ"
              title={laVat && rieng != null ? `Kế toán đã chọn VAT ${rieng}% ở trang Hóa đơn đầu vào` : undefined}>
        <option value="">—</option>
        {mucLa && <option value="VAT">VAT {muc}%</option>}
        {MUC_VAT.map((v) => <option key={v} value={`VAT${v}`} disabled={rieng != null && rieng !== v}>VAT {v}%</option>)}
        {CHUNG_TU.filter(([v]) => v !== "VAT").map(([v, nhan]) => <option key={v} value={v}>{nhan}</option>)}
      </select>
    );
  };

  const dataCells = (i: number) => (
    <>
      {showDetail && <td className="col-detail">{taInput(i, "detail")}</td>}
      <td className="col-dvt">{txtInput(i, "unit")}</td>
      <td className={fcls(i, "quantity", "col-qty")} style={{ position: "relative" }}>{numInput(i, "quantity")}</td>
      {usesShifts && <td className={fcls(i, "shifts", "col-qty")} style={{ position: "relative" }}>{numInput(i, "shifts")}</td>}
      {usesDays && <td className={fcls(i, "days", "col-qty")} style={{ position: "relative" }}>{numInput(i, "days")}</td>}
      <td className={fcls(i, "unitPrice", "col-price")} style={{ position: "relative" }}>{numInput(i, "unitPrice")}</td>
      <td className="col-amount" title={fxTitle} data-xl="xem-tt" onDoubleClick={xuLyBam}>{M.fmtNumCell(M.lineAmount(items[i], usesDays, usesShifts))}</td>
      <td className="col-notes">{taInput(i, "notes")}</td>
      {internalNote && <td className="col-internal-note">{taInput(i, "internalNote", "(không xuất Excel)")}</td>}
      {cotNoiBo && <>
        <td className="col-ns">{taInput(i, "ns")}</td>
        <td className="col-chung-tu">{oChungTu(i)}</td>
        {oCoThue(i)}
        <td className="col-luu-kho"><input name="luuKho" type="checkbox" checked={!!(items[i] as Record<string, unknown>).luuKho} disabled={!suaNoiBo(i)} data-xl="luu-kho" data-oc="luuKho" onChange={xuLyO} aria-label="Lưu kho" /></td>
      </>}
      {showImages && <td className="col-images">{imagesCell(i)}</td>}
      {approveCol && oDuyet && <td className="col-approve">{oDuyet(i)}</td>}
      {approveCol && !oDuyet && <td className="col-approve">{editable ? <label className="ap-wrap"><input name="approved" type="checkbox" checked={!!items[i].approved} disabled={!canApprove} data-xl="duyet" data-oc="approved" onChange={xuLyO} /> Duyệt</label> : (items[i].approved ? "✓" : "")}{items[i].approved && items[i].approvedAt ? <span className="ap-date"> ✓ {M.fmtDate(items[i].approvedAt)}</span> : null}</td>}
      {payCol && <td className="col-pay">{oThanhToan(i)}</td>}
      {editable && <td className="col-action">{chanXoaI(i) ? null : <button className="rm-row" title="Xóa hàng" data-xl="xoa-dong" onClick={xuLyBam}>✕</button>}</td>}
    </>
  );

  /**
   * Đặt thanh nút "+ Thêm hàng…" vào đúng chỗ — xem prop `dock`.
   *
   * HÀM chứ không phải component: một component khai trong thân render là một KIỂU MỚI ở mỗi lượt
   * vẽ, nên React tháo và dựng lại cả cây con — và <details> bảng phím tắt bên trong sẽ tự đóng
   * mỗi lần người dùng gõ một phím. Hàm trả JSX thì không có chuyện đó.
   */
  const datVaoDock = (nut: React.ReactNode) =>
    anThanhThem ? null : dock === undefined ? nut : dock ? createPortal(nut, dock) : null;

  // Ô "Thành Tiền nhóm" đang khoá (xem khối vẽ ô ở cuối) — dùng cả để dàn dòng lý do và nhãn "Hiện ảnh" sau nó.
  const khoaNhom = editable && !!onGroupSubtotal && khoaBatNhom(groupSubtotal, items);

  return (
    <>
      {fxBar && (
        <div className="fx-bar" id="fx-bar">
          <span className="fx-addr" id="fx-addr" ref={fxAddrRef} title="Ô đang chọn">—</span>
          <span className="fx-fx" title="Công thức">fx</span>
          <input type="text" id="fx-input" className="fx-input" ref={fxInputRef} autoComplete="off" spellCheck={false} disabled={!editable}
            placeholder="Công thức… vd =SUM(H3:H8) · =G3*E3 — bấm/kéo ô để chèn tham chiếu"
            onKeyDown={(e) => {
              // GRID-12: Enter/↑↓ đang CHỐT cụm chữ của bộ gõ (Telex macOS…) là của IME — không được hiểu
              // thành Enter chốt ô rồi nhảy hàng. Lưới chính đã có chốt này, thanh công thức thì bị sót.
              if (dangGoIME(e)) return;
              if (autoRef.current) { if (e.key === "ArrowDown") { e.preventDefault(); moveAuto(1); return; } if (e.key === "ArrowUp") { e.preventDefault(); moveAuto(-1); return; } if (e.key === "Tab") { e.preventDefault(); acceptAuto(); return; } if (e.key === "Escape") { e.preventDefault(); closeAuto(); return; } if (e.key === "Enter") closeAuto(); }
              if (e.key === "Enter") { e.preventDefault(); applyFxBar(true); } else if (e.key === "Escape") { e.preventDefault(); syncFxBar(); (e.target as HTMLInputElement).blur(); }
            }}
            onInput={(e) => { const el = e.target as HTMLInputElement; fxAutocomplete(el); highlightActiveFormulaRefs(el.value); }} />
        </div>
      )}
      {/* pointerdown chứ không chỉ mousedown (onSelDragStart): Chrome KHÔNG bắn mousedown trên ô đã tắt, nên bấm vào hàng đã
          duyệt thì thanh "+ Thêm hàng" ở đáy vẫn trỏ báo giá chính và hàng mới rơi nhầm vào đó (chị Lan Anh 2026-12-30). */}
      <div className="tbl-scroll" ref={scrollRef} onPointerDown={() => onDangDung?.()}>
        <table className={`excel-table grid-fixed${clfTheme ? " clf-theme" : ""}`} style={{ minWidth: tableMinW }} ref={tableRef} onPaste={onPaste} onKeyDown={onGridKeyDown} onFocus={onGridFocus} onBlur={onGridBlur}
          onMouseDownCapture={onPointMouseDown} onMouseDown={onSelDragStart}
          onDoubleClick={(e) => {
            // Nhấp đúp ô = vào chế độ SỬA (EDIT). KHÔNG ép con trỏ về cuối: mousedown lần 2 đã mở
            // readOnly nên trình duyệt đặt con trỏ ngay chỗ bấm — muốn con trỏ ở cuối thì dùng F2.
            // Nhận MỌI ô nhập có data-f (kể cả nhãn nhóm A/B ngoài lưới điều hướng).
            const el = (e.target as HTMLElement)?.closest?.("[data-f]") as HTMLInputElement | HTMLTextAreaElement | null;
            if (!el || el.disabled) return;
            enterEdit(el, {}, "edit");
            // NẾP EXCEL: nhấp đúp vào ô đang khoá = mở sửa + ĐẶT CON TRỎ, không bôi đen. Trình duyệt
            // mặc định tô nguyên từ ở cú bấm thứ hai → thu vùng bôi về một con trỏ ngay đầu từ vừa
            // bấm. Nhấp đúp khi ĐANG sửa vẫn bôi từ như mọi trình soạn thảo (dblFromLockedRef=false).
            if (dblFromLockedRef.current) {
              dblFromLockedRef.current = false;
              // CON TRỎ CHUỘT Ở ĐÂU THÌ DẤU NHÁY Ở ĐÓ: đo bằng phần tử gương (Chrome không cho hỏi
              // vị trí ký tự bên trong form control). Đo hụt thì lùi về đầu từ trình duyệt vừa bôi.
              const at = caretIndexAtPoint(el, e.clientX, e.clientY) ?? el.selectionStart ?? 0;
              try { el.setSelectionRange(at, at); } catch { /* ô number không cho đặt vùng chọn */ }
            }
          }}
          onCopy={(e) => onCopyCut(e, false)} onCut={(e) => onCopyCut(e, true)}>
          <colgroup>{COLS.map((c, k) => <col key={k} style={c.w ? { width: c.w } : undefined} />)}</colgroup>
          <thead>
            <tr>
              <th scope="col">STT</th>
              <th scope="col">Hạng Mục</th>
              {showDetail && <th scope="col">Chi Tiết</th>}
              <th scope="col">ĐVT</th>
              <th scope="col">SỐ LƯỢNG</th>
              {usesShifts && <th scope="col">SỐ CA</th>}
              {usesDays && <th scope="col">SỐ NGÀY</th>}
              <th scope="col">ĐƠN GIÁ</th>
              <th scope="col">THÀNH TIỀN</th>
              <th scope="col">GHI CHÚ</th>
              {internalNote && <th scope="col" className="th-internal-note" title="Chỉ xem/quản lý nội bộ — KHÔNG xuất ra Excel/PDF">GHI CHÚ NỘI BỘ<br /><span style={{ fontWeight: 400, fontSize: 10, opacity: 0.75 }}>(không xuất Excel)</span></th>}
              {cotNoiBo && COT_NOI_BO.map((nhan) => <th scope="col" key={nhan}>{nhan}</th>)}
              {showImages && <th scope="col" className="th-images">HÌNH ẢNH<br /><span style={{ fontWeight: 400, fontSize: 10, opacity: 0.75 }}>(có xuất Excel)</span></th>}
              {approveCol && <th scope="col">DUYỆT</th>}
              {payCol && <th scope="col">THANH TOÁN</th>}
              {editable && <th scope="col" />}
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => {
              if (rk[i] === "section") {
                const isSub = it.kind === "subsection";
                let letter = "";
                if (!isSub) { sectionIdx++; letter = M.groupLetter(sectionIdx); subNo = 0; }
                else if (numberSubs) { letter = String(++subNo); }
                sttNo = 0;
                const subAmt = sectionSum[i] || 0;
                // Ô Thành tiền nhóm HIỆN số nguyên làm tròn nửa-lên chính xác (nhanLamTronDong — cùng phép ô nhóm của PDF):
                // `fmtNumCell(subAmt * mult)` hiện "6.172,5" cho nhóm SL 0,5, và double 7.040.806,4999… lệch 1đ khỏi số lưu.
                return <DongNho key={it._k ?? i} sig={chuKy(i, `S|${isSub}|${letter}|${subAmt}|${M.groupMult(it)}`)} ve={() => (
                  <tr data-row={i} className={`section-row${isSub ? " subgroup-row" : ""}${hideGroupAmounts ? " an-so-nhom" : ""}`}>
                    <td className="col-stt">{String(it.label || letter)}</td>
                    <td className="col-hangmuc"><textarea autoComplete="off" name="name" data-f="name" rows={1} defaultValue={it.name || ""} placeholder={isSub ? "Tên nhóm con" : "Tên nhóm (vd: Wallsticker)"} disabled={!editable} ref={autoGrow} data-xl="ten-nhom" onInput={xuLyO} /></td>
                    {showDetail && <td className="col-detail" />}
                    <td className="col-dvt">{txtInput(i, "unit")}</td>
                    <td className={fcls(i, "quantity", "col-qty")} style={{ position: "relative" }}>{numInput(i, "quantity")}</td>
                    {usesDays && <td className="col-qty" />}
                    {usesShifts && <td className="col-qty" />}
                    <td className="col-price" title={hideGroupAmounts ? tieuDeAnSo(M.fmtNumCell(subAmt)) : fxTitle} data-xl="xem-gia-nhom" onDoubleClick={xuLyBam}>{M.fmtNumCell(subAmt)}</td>
                    <td className="col-amount" title={hideGroupAmounts && groupSubtotal ? tieuDeAnSo(M.fmtNumCell(M.nhanLamTronDong(subAmt, M.groupMult(it)))) : fxTitle} data-xl="xem-tt" onDoubleClick={xuLyBam}>{groupSubtotal ? M.fmtNumCell(M.nhanLamTronDong(subAmt, M.groupMult(it))) : ""}</td>
                    <td className="col-notes">{taInput(i, "notes", "Ghi chú nhóm")}</td>
                    {internalNote && <td className="col-internal-note">{taInput(i, "internalNote", "(không xuất Excel)")}</td>}
                    {cotNoiBo && <><td className="col-ns" /><td className="col-chung-tu" /><td className="col-co-thue" /><td className="col-luu-kho" /></>}
                    {showImages && <td className="col-images">{imagesCell(i)}</td>}
                    {approveCol && <td className="col-approve" />}
                    {payCol && <td className="col-pay" />}
                    {editable && <td className="col-action"><button className="rm-row" title={isSub ? "Xóa nhóm con" : "Xóa nhóm"} data-xl="xoa-dong" onClick={xuLyBam}>✕</button></td>}
                  </tr>
                )} />;
              }
              if (rk[i] === "info") {
                return <DongNho key={it._k ?? i} sig={chuKy(i, "I")} ve={() => (
                  <tr data-row={i} className="info-row">
                    <td className="col-stt" />
                    <td className="col-info" colSpan={infoColspan}><textarea autoComplete="off" name="name" data-f="name" rows={1} defaultValue={it.name || ""} placeholder="Dòng thông tin chương trình (không tính tiền)" disabled={!editable} ref={autoGrow} data-xl="ten-nhom" onInput={xuLyO} /></td>
                    {showImages && <td className="col-images">{imagesCell(i)}</td>}
                    {editable && <td className="col-action"><button className="rm-row" title="Xóa" data-xl="xoa-dong" onClick={xuLyBam}>✕</button></td>}
                  </tr>
                )} />;
              }
              if (rk[i] === "sub") return <DongNho key={it._k ?? i} sig={chuKy(i, "U")} ve={() => <tr data-row={i} className="sub-row">{dataCells(i)}</tr>} />;
              sttNo++;
              const span = M.rowspanOf(rk, i);
              const stt = numberSubs ? "" : sttNo;   // CHỐT giá trị: ve() chạy SAU khi vòng map đã đếm xong
              return <DongNho key={it._k ?? i} sig={chuKy(i, `H|${span}|${stt}`)} ve={() => (
                <tr data-row={i} className={`grp-head${span > 1 ? " has-subs" : ""}`}>
                  <td className="col-stt" rowSpan={span}>{stt}</td>
                  <td className="col-hangmuc" rowSpan={span}><textarea autoComplete="off" name="name" data-f="name" rows={1} defaultValue={it.name || ""} disabled={!suaO(i)} ref={autoGrow} data-xl="ten-hang" onInput={xuLyO} /></td>
                  {dataCells(i)}
                </tr>
              )} />;
            })}
            {items.length === 0 && <tr><td colSpan={12} className="muted" style={{ textAlign: "center", padding: 18 }}>Chưa có hàng nào — bấm “+ Thêm hàng” bên dưới.</td></tr>}
          </tbody>
          {dongTong && items.length > 0 && (
            <tfoot>
              <tr className="dong-tong">
                <td colSpan={5 + (showDetail ? 1 : 0) + (usesDays ? 1 : 0) + (usesShifts ? 1 : 0)}>TỔNG TIỀN</td>
                <td className="col-amount">{M.fmtMoney(dongTong.tong)}</td>
                <td className="col-notes" />
                {internalNote && <td className="col-internal-note" />}
                {cotNoiBo && <><td className="col-ns" /><td className="col-chung-tu" /><td className="col-co-thue" title="Cộng các hàng đã chọn chứng từ (sau thuế) và hàng chưa chọn (chưa có thuế)">{M.fmtMoney(dongTong.coThue)}</td><td className="col-luu-kho" /></>}
                {showImages && <td className="col-images" />}
                {approveCol && <td className="col-approve" />}
                {payCol && <td className="col-pay" />}
                {editable && <td className="col-action" />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="grid-stat hidden" ref={statRef} />
      {fxBar && sheetTotalLine !== false && (
        <div style={{ textAlign: "right", fontWeight: 600, margin: "6px 2px", fontSize: 13.5 }}>
          Tổng sheet: <span style={{ color: "var(--danger)", cursor: "pointer" }} title={fxTitle} onDoubleClick={(e) => revealSheetTotal(e.currentTarget)}>{M.fmtMoney(M.sheetSubtotalGrouped(items, usesDays, groupSubtotal, usesShifts))}</span>
        </div>
      )}

      {editable && datVaoDock(
        <div className="grid-add-bar">
          <button className="btn btn-sm" onClick={addItem}>+ Thêm hàng</button>
          <button className="btn btn-sm" onClick={addSection} title="Thêm nhóm">+ Nhóm</button>
          <button className="btn btn-sm" onClick={addSubSection}>+ Nhóm con</button>
          <button className="btn btn-sm" onClick={addInfo} title="Thêm dòng thông tin (không tính tiền)">+ Thông tin</button>
          <button className="btn btn-sm gf-venue-pick" title="Chèn hạng mục + kích thước có sẵn của rạp (quầy vé, quầy bắp, cover màn hình, bục soát vé…)" onClick={() => setPickerOpen(true)}>📐 Chèn từ rạp</button>
          <span className="spacer" />
          <details className="grid-keys" ref={keysRef} open={keysOpen} onToggle={(e) => setKeysOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary title="Bảng chạy như Excel — xem danh sách phím tắt">⌨️</summary>
          </details>
          <AnchoredPanel anchorRef={keysRef} open={keysOpen} onClose={() => setKeysOpen(false)} align="left" className="grid-keys-body" label="Phím tắt của bảng">
              <p><b>Chọn / sửa ô (như Excel):</b> bấm = chọn ô · <b>gõ là ĐÈ nội dung luôn</b> (không cần nhấp đúp) · <b>nhấp đúp</b>/<kbd>F2</kbd> = sửa trong chữ (mũi tên chạy trong chữ; bấm <kbd>F2</kbd> lần nữa để mũi tên chốt-và-đi) · <kbd>Esc</kbd> hủy sửa · <kbd>Delete</kbd> xóa vùng chọn · <kbd>Backspace</kbd> xóa ô rồi gõ luôn.</p>
              <p><b>Di chuyển:</b> mũi tên · <kbd>Tab</kbd>/<kbd>Shift+Tab</kbd> · <kbd>Enter</kbd> xuống · <kbd>Shift+Enter</kbd> lên · <kbd>{modKey}+Enter</kbd> chốt tại chỗ (chọn vùng thì điền cả vùng) · <kbd>Home</kbd>/<kbd>End</kbd> · <kbd>PgUp</kbd>/<kbd>PgDn</kbd> · <kbd>{modKey}</kbd>+mũi tên nhảy tới biên.{OC_COT.length > 0 && <> Ô chọn / ô tích ({[cotNoiBo ? "Chứng từ, Lưu kho" : "", OC_COT.includes("approved") ? "Duyệt" : ""].filter(Boolean).join(", ")}): mũi tên · <kbd>Home</kbd>/<kbd>End</kbd> · <kbd>PgUp</kbd>/<kbd>PgDn</kbd> đi ô · <kbd>Space</kbd> tích · <kbd>Alt+↓</kbd> mở danh sách · <kbd>{modKey}+Z</kbd> hoàn tác ngay tại ô.</>}</p>
              <p><b>Chọn vùng:</b> kéo chuột · <kbd>Shift</kbd>+bấm · <kbd>Shift</kbd>+mũi tên · <kbd>Shift+Space</kbd> cả hàng · <kbd>{modKey}+Space</kbd> cả cột · <kbd>{modKey}+A</kbd> cả bảng.</p>
              <p><b>Dữ liệu:</b> <kbd>{modKey}+C/V</kbd> copy–dán (qua lại Excel được) · <kbd>{modKey}+X</kbd> cắt kiểu Excel (viền nét đứt, <b>dán mới chuyển đi</b>, <kbd>Esc</kbd> huỷ) · <kbd>{modKey}+D</kbd> chép xuống · <kbd>{modKey}+R</kbd> chép phải · kéo (hoặc nhấp đúp) ô vuông góc dưới-phải · <kbd>{modKey}+Z</kbd>/<kbd>{modKey}+Y</kbd> hoàn tác–làm lại.</p>
              <p><b>Hàng:</b> <kbd>{modKey}+Shift++</kbd> chèn hàng dưới · <kbd>Shift+Space</kbd> rồi <kbd>{modKey}+-</kbd> xóa các hàng đang chọn · <kbd>Alt+Enter</kbd> xuống dòng trong ô · <kbd>Alt+↓</kbd> mở gợi ý hạng mục theo rạp.</p>
              <p className="muted">Công thức: gõ <b>=</b> thẳng vào ô · <b>mũi tên chọn ô tham chiếu</b> (Shift+mũi tên kéo thành vùng) hoặc bấm/kéo chuột · <kbd>Alt+=</kbd> tự chèn =SUM(dải phía trên) · ví dụ <b>=G3*E3</b>, <b>=SUM(H3:H8)</b>.</p>
          </AnchoredPanel>
        </div>
      )}
      {pickerOpen && <VenuePicker onInsert={insertCatalogRows} onClose={() => setPickerOpen(false)} />}
      {sug && (
        <div className="vs-auto" style={{ left: sug.rect.left, top: sug.rect.top, minWidth: Math.max(280, sug.rect.width) }}>
          {sug.items.map((e, k) => (
            // mousedown (không phải click) để thắng blur của ô đang gõ — như dropdown hàm ƒ
            <div className={`vs-item${k === sug.idx ? " active" : ""}`} key={k}
              onMouseDown={(ev) => { ev.preventDefault(); applySug(sug, k); }}>
              <div className="vs-line1">{e.name} <span className="vs-venue">· {e.venue}</span></div>
              <div className="vs-line2">{dimLabel(e)}{e.cat && <span className="vs-cat"> — {e.cat}</span>}</div>
            </div>
          ))}
          <div className="vs-hint">↑↓ chọn · Tab điền · Esc đóng — hoặc bấm chuột</div>
        </div>
      )}
      {editable && onGroupSubtotal && (() => {
        // KHOÁ Ở TRẠNG THÁI BẬT khi còn nhóm SL ≠ 1 (xem lib/khoaThanhTienNhom): bỏ tích lúc đó là mất hệ số
        // ×N của nhóm và tổng sai im lặng. Tính TƯƠI mỗi lần vẽ từ items nên SL nhóm về 1 là nhả ngay và
        // giữ nguyên trạng thái đang có. `disabled` chặn chuột/bàn phím; onChange vẫn tự chặn phòng khi một
        // đường nào đó (kiểm thử, trợ năng) bắn được sự kiện vào ô đã khoá — và nó nhìn items SỐNG chứ không
        // nhìn `khoa` chụp lúc vẽ: gõ SL nhóm xong, vẽ lại còn hoãn 180ms, ô chưa kịp `disabled`.
        const khoa = khoaNhom;
        return (
          <>
            <label className={`toggle-totals gf-group-sub${khoa ? " gf-group-sub-khoa" : ""}`} title={khoa ? LY_DO_KHOA_NHOM : undefined}
              style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "2px 0 8px", fontSize: 13, cursor: khoa ? "not-allowed" : "pointer" }}>
              <input name="groupSubtotal" type="checkbox" checked={groupSubtotal} disabled={khoa} aria-disabled={khoa} aria-describedby={khoa ? idLyDoKhoaNhom : undefined}
                style={khoa ? { cursor: "not-allowed" } : undefined}
                onChange={(e) => { if (khoa || khoaBatNhom(groupSubtotal, items)) return; onGroupSubtotal(e.target.checked); }} />
              <span>Hiện <strong>Thành Tiền nhóm</strong> (Số Lượng nhóm × tổng các mục trong nhóm)</span>
            </label>
            {/* Vùng báo trạng thái LUÔN có mặt (rỗng khi không khoá): trình đọc màn hình chỉ đọc lên chữ ĐỔI trong một
                vùng đã có sẵn, còn vùng mới chèn vào thì bỏ sót — mà ô tự khoá giữa phiên (gõ SL nhóm ở chỗ khác). */}
            {/* Khi khoá, dòng lý do là MỘT DÒNG RIÊNG dưới nhãn (thụt thẳng chữ nhãn): để inline thì ở điện thoại 375px nó quấn
                dòng lệch dưới ô tích và nhãn "Hiện ảnh" chen vào ngay sau chữ cuối của lý do. */}
            <span id={idLyDoKhoaNhom} role="status" className="gf-group-sub-ly-do"
              style={khoa ? { display: "block", margin: "0 0 8px 24px", fontSize: 12, color: "var(--muted)" } : { margin: 0, fontSize: 12, color: "var(--muted)" }}>{khoa ? LY_DO_KHOA_NHOM : ""}</span>
          </>
        );
      })()}
      {editable && onShowImages && (
        <label className="toggle-totals gf-show-images" style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: khoaNhom ? "2px 0 8px" : "2px 0 8px 16px", fontSize: 13, cursor: "pointer" }}>
          <input name="showImages" type="checkbox" checked={!!showImages} onChange={(e) => onShowImages(e.target.checked)} />
          <span>Hiện cột <strong>Hình ảnh</strong> (chèn ảnh mỗi hạng mục · CÓ xuất Excel)</span>
        </label>
      )}
      {editable && onHideGroupAmounts && (
        <label className="toggle-totals gf-hide-group" title="Số Đơn Giá / Thành Tiền của hàng nhóm và nhóm con tô chữ trùng màu nền: không nhìn thấy nhưng vẫn còn trong ô, tổng tiền và công thức không đổi. File Excel / PDF xuất ra cũng ẩn y vậy."
          style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "2px 0 8px 16px", fontSize: 13, cursor: "pointer" }}>
          <input name="hideGroupAmounts" type="checkbox" checked={!!hideGroupAmounts} onChange={(e) => onHideGroupAmounts(e.target.checked)} />
          <span>Ẩn <strong>số tiền ở hàng nhóm</strong> (tô chữ trùng nền)</span>
        </label>
      )}
      {xemCt && daChi?.nguon && (
        <XemChungTu quoteId={daChi.nguon.quoteId} side={daChi.nguon.side} rid={xemCt.rid} loai={xemCt.loai} tenHang={xemCt.ten} hinhThuc={daChi.get(xemCt.rid)?.paidMethod} onDong={dongXemCt} />
      )}
      {zoom && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Xem ảnh lớn" onClick={() => setZoom(null)}>
          <img src={safeImgSrc(zoom)} alt="Ảnh hạng mục (bấm để đóng)" style={{ maxWidth: "92vw", maxHeight: "92vh", objectFit: "contain", borderRadius: 6 }} />
        </div>
      )}
    </>
  );
}

export const GridTable = memo(GridTableInner, gridPropsEqual);
