import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isPreviewMode, QUOTE_SCOPES, TEN_PHAM_VI, type Me, type QuoteFull, type EditorCompany, type EditorTemplate, type QuoteVersion, type AssignableUser, type QuoteScope, type QuoteMemberLite, type Customer } from "../lib/api";
import { toast, confirmModal, promptModal, useEscClose, modalChotBaoGia, toLocalInputDate } from "../lib/ui";
import { xuatBaoGia } from "../lib/exportQuote";
import * as M from "../lib/quoteMath";
import { type ItemK, nextK } from "../lib/gridShared";
import { GridTable } from "../components/GridTable";
import { ExtraTables, loiXoaBangDaChi, soHangDaChiCuaTrang } from "../components/ExtraTables";
import { HnTables, mauBangHn, hnCoThayDoi, gopTrangThaiHn, ridTheoTrangThai, type HnTable, type ThaoTacHangHn } from "../components/HnTables";
import { ImportExcelModal, NEW_SHEET, type ImportApplyPayload } from "../components/ImportExcelModal";
import { AnchoredPanel } from "../components/AnchoredPanel";
import { OCongThuc, xemKhoiTong, xemBangTong } from "../components/CongThucTong";
import { CustomerPicker } from "../components/CustomerPicker";
import { HopChiaHoaDon } from "../components/HopChiaHoaDon";
import { baoGiaChoHoaDon, type GanSheet } from "../lib/hoaDonChia";
import { sapXepTheoFile } from "../lib/importApply";
import { coSauNhapExcel, tbNhapTuBatNhom } from "../lib/khoaThanhTienNhom";
import { giuBanNhap } from "../lib/pendingQuote";
import { khoaBanNhap, ghiBanNhap, docBanNhap, xoaBanNhap, donBanNhapQuaHan, chuyenBanNhapCu } from "../lib/localDraft";
import { useTrangAnToan } from "../lib/phienBan";
import { sheetTuHash, viTriSheet } from "../lib/moBaoGia";
import { sapMauHienThi, mauMacDinhMoi } from "../lib/thuTuMau";
import { useDaChiBaoGia } from "../lib/daChiHang";
import { demHangCoSoCa } from "../lib/soCa";

// Mảng rỗng DÙNG CHUNG, identity cố định — để `_templates || []` không đẻ mảng mới mỗi lần render.
const RONG: never[] = [];

// ───────────────────────────────────────────────────────────────────────────────
// Port "Editor báo giá" (public/js/editor.js renderEditor) sang React. Form (KH/người gửi/meta) +
// multi-sheet + LƯỚI (component GridTable dùng chung) + summary + Lưu/Chốt/Không-chốt + Excel/PDF/
// Phiên-bản/Thành-viên + BẢNG NỘI BỘ (component ExtraTables). Lưới + công thức + dán + undo nằm trong
// GridTable. Ô nhập UNCONTROLLED + key _k giữ focus; qRef + tick để vẽ lại tổng.
// ───────────────────────────────────────────────────────────────────────────────

// Sheet cũng mang `_k` (danh tính trong phiên soạn): lưới chính, ô Discount và ExtraTables lấy nó làm
// `key`. Key theo CHỈ SỐ sheet thì xoá sheet đang mở (chỉ số giữ nguyên, sheet dưới trượt lên) để lại
// instance lưới CŨ cùng ngăn Ctrl+Z của sheet đã xoá — Ctrl+Z chép hàng sheet đó đè lên sheet khác
// (soát toàn diện L53/L0). Luôn đóng `_k` MỚI: `_k` đi kèm bản nháp (JSON của phiên trước) có thể trùng
// bộ đếm nextK của phiên này → hai sheet chung key.
//
// `cu`: thay qRef bằng bản máy chủ (sau Lưu / chốt / không chốt / nạp lại HN) mà sheet VẪN LÀ sheet đó
// thì nối lại `_k` của bản trước — không thì lưới bị gắn lại và mất lịch sử Ctrl+Z qua mốc Lưu (hành vi
// sẵn có). Sau Lưu máy chủ xoá-tạo-lại sheet (id mới) nhưng giữ đúng thứ tự payload → nối theo VỊ TRÍ;
// các đường khác nối theo id (id lệch = người khác đã lưu, nội dung đã khác → gắn lại lưới là đúng).
const stampKeys = (q: QuoteFull, cu?: QuoteFull | null, theoViTri = false) => {
  const b = (q.sheets as Sheet[] | undefined) || [];
  b.forEach((s) => {
    s._k = nextK();
    (s.items || []).forEach((it) => { (it as ItemK)._k = nextK(); });
  });
  if (!cu) return;
  const a = (cu.sheets as Sheet[] | undefined) || [];
  const viTri = theoViTri && a.length === b.length;
  b.forEach((s, i) => {
    const g = viTri ? a[i] : a.find((x) => x.id != null && x.id === s.id);
    if (g?._k != null) s._k = g._k;
  });
};
// Ý kiến khách theo TỪNG SHEET (khách chốt sheet này, chưa chốt sheet kia) — server giữ, đổi bằng
// endpoint riêng (không đi qua Lưu) nên không lẫn với trạng thái CẢ báo giá (q.status).
type Sheet = M.Sheet & {
  _k?: number;
  custStatus?: string | null; custStatusAt?: string | null; custNote?: string | null;
  custStatusBy?: { id: number; displayName: string } | null;
};
const CUST_LABEL: Record<string, string> = { approved: "Khách đã duyệt", rejected: "Khách không duyệt" };
const CUST_DOT: Record<string, string> = { approved: "✓", rejected: "✗" };
const DEFAULT_NOTE = "Tất cả các hạng mục trên là thuê, Gia Nguyễn thu hồi toàn bộ sau khi tháo dỡ";

/**
 * Giá trị cho `<input type="date">` — PHẢI đúng dạng `yyyy-MM-dd`.
 *
 * API trả `quoteDate` là DateTime, tức chuỗi ISO đầy đủ (`2026-09-17T02:39:36.399Z`). Nhét thẳng
 * chuỗi đó vào ô date là giá trị KHÔNG hợp lệ theo chuẩn HTML, và ô phải hiện RỖNG.
 *
 * ĐO TRÊN TRÌNH DUYỆT THẬT (Chrome, dev, báo giá #278): Chrome tự cắt nên ô vẫn hiện đúng ngày,
 * nhưng nó ghi vào console
 *     The specified value "2026-09-17T02:39:36.399Z" does not conform to the required format,
 *     "yyyy-MM-dd".
 * Tức hiện đúng chỉ vì một trình duyệt dễ dãi. Đây là chỗ không nên dựa vào lòng tốt đó.
 *
 * NGÀY THEO LỊCH VIỆT NAM (+7 CỐ ĐỊNH), CÙNG QUY TẮC VỚI EXCEL/PDF (src/vnTime.ts ngayThangNamVN,
 * XLSX-11). Chuỗi đã là `yyyy-MM-dd` (người dùng vừa gõ) thì để nguyên. Mốc ISO đầy đủ thì cộng 7 giờ
 * rồi lấy ngày: web và máy chủ ghi nửa đêm UTC, +7 vẫn cùng ngày nên đi một vòng không đổi; còn bản
 * ghi CŨ lưu thời điểm đầy đủ (nhân bản lúc 03:00 sáng 14/06 giờ VN → 2026-06-13T20:00Z) thì Excel/PDF
 * in 14 — cắt 10 ký tự UTC ra 13, và lần Lưu kế tiếp ghi đè 13 (soát chéo excel#10). Bù cố định chứ
 * không `getDate()`: kết quả không được phụ thuộc múi giờ của máy đang mở.
 */
export const ngayChoO = (v: unknown): string => {
  const s = typeof v === "string" ? v : v instanceof Date ? v.toISOString() : "";
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return "";
  const t = s.length > 10 ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? new Date(t + 7 * 3600e3).toISOString().slice(0, 10) : s.slice(0, 10);
};
type WinDirty = Window & { __editorDirty?: boolean };

/**
 * Đợt 4 — bỏ mọi khoá bắt đầu bằng '_' của một hạng mục / bảng trước khi đem vào vân tay. Đó là cờ PHIÊN
 * của lưới (`_k`, `_fxWarn`, `_fxLoi`, …): máy chủ không bao giờ trả về (zod bỏ), còn lượt soát lúc mở
 * của lưới gắn `_fxLoi` lên chính hạng mục đang soạn. Để lọt vào là bản đang soạn lệch bản máy chủ dù
 * không ai sửa gì → không nhận mốc mới → lần Lưu kế nhận 409 GIẢ.
 */
const boKhoaPhien = (o: unknown): Record<string, unknown> => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries((o || {}) as Record<string, unknown>)) if (!k.startsWith("_")) r[k] = v;
  return r;
};

/**
 * Trường KẾ TOÁN của một hàng nội bộ (2026-10-06). Kế toán tích ĐÃ CHI + ảnh chứng từ ở trang Hóa đơn đầu vào: lần
 * ghi đó KHÔNG bump `updatedAt`, không đi qua màn này, nhưng mọi phản hồi báo giá (GET / PUT / chốt…) mang cờ mới
 * qua LỚP PHỦ máy chủ. Lưới đang soạn vẫn giữ cờ lúc nạp — vân tay "có ai lưu chen không" đem chúng vào là tưởng có
 * người sửa, không nhận mốc mới, lần Lưu kế tự đâm 409 GIẢ chỉ vì kế toán vừa làm việc của họ.
 */
const TRUONG_KE_TOAN = ["paid", "paidAt", "paidById", "hasPaidProof"] as const;

/**
 * app#11 — VÂN TAY PHẦN NGOÀI HÀ NỘI của một bản báo giá MÁY CHỦ trả về: các trường đầu trang dạng
 * giá trị đơn, và từng trang (id · mẫu · tên · Discount · cờ · hạng mục). Bỏ `updatedAt`, `members`,
 * mọi trường `hn*` — đúng những thứ giao/duyệt phần HN được phép đổi (src/hnWorkflow.ts).
 *
 * Dùng để trả lời MỘT câu: giữa lần nạp/lưu gần nhất và bây giờ, có ai lưu phần chính không? Có
 * (id trang đổi vì lưu = xoá-tạo-lại trang, hoặc nội dung đổi) thì KHÔNG được nhận mốc updatedAt mới
 * — nhận là vô hiệu khoá lạc quan và lần Lưu kế đè im lặng lên bản người kia.
 *
 * Mọi bản đem so đều phải là JSON THÔ của máy chủ: đường nạp lấy vân tay TRƯỚC khi chuẩn hoá ngày
 * (ngayChoO +7h làm quoteDate cũ ≥17:00 UTC qua ngày). Ngày (`…Date`) vẫn cắt 10 ký tự cho chắc.
 * Sai lệch nào khác chỉ dẫn tới 409 (an toàn, phần đang soạn được giữ qua ":xungdot").
 */
export const vanTayMain = (q: unknown): string => {
  const r = (q || {}) as Record<string, unknown>;
  const dau: Record<string, unknown> = {};
  for (const k of Object.keys(r).sort()) {
    if (k === "updatedAt" || k === "members" || k.startsWith("hn") || k.startsWith("_")) continue;
    const v = r[k];
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      dau[k] = typeof v === "string" && /Date$/.test(k) ? v.slice(0, 10) : v;
    }
  }
  const trang = ((r.sheets as Sheet[] | undefined) || []).map((s) => ({
    id: s.id ?? null, templateId: s.templateId ?? null, name: s.name ?? "", discount: Number(s.discount) || 0,
    groupSubtotal: !!s.groupSubtotal, showImages: !!s.showImages, hideGroupAmounts: !!s.hideGroupAmounts,
    items: (s.items || []).map(boKhoaPhien),
    noiBo: noiDungBangNoiBo(s.extraTables),
  }));
  return JSON.stringify({ dau, trang });
};

/**
 * Đợt 3 — NỘI DUNG bảng nội bộ của một trang, cho vanTayMain. Account phụ (phạm vi riêng) lưu bảng nội bộ
 * qua ghiVungNoiBoDuocGiao (src/services/quoteService.ts): chỉ ghi `extraTables`, GIỮ id trang, bump
 * updatedAt. Thiếu phần này thì lượt lưu đó không làm vân tay đổi, và mốc mới (duyệt HN đến sau — xem
 * napLaiSauHn) nuốt luôn nó — lần Lưu kế đè im lặng bảng người kia vừa lưu.
 * Chỉ liệt kê trường người dùng GÕ, nên bỏ được các trường kế toán (`paid*`, `hasPaidProof` — xem TRUONG_KE_TOAN)
 * cùng `rid`, `_k`: kế toán tích ĐÃ CHI KHÔNG làm nó đổi. GIỮ `approved` — không có route nào đổi nó ngoài đường
 * Lưu, nên nó đổi là đã có người lưu chen.
 */
function noiDungBangNoiBo(ts: unknown) {
  type Hang = Record<string, unknown>;
  type Bang = { category?: unknown; name?: unknown; templateId?: unknown; groupSubtotal?: unknown; items?: Hang[] };
  return (Array.isArray(ts) ? ts as Bang[] : []).map((t) => ({
    category: t?.category ?? null, name: t?.name ? String(t.name).trim() : null,
    templateId: t?.templateId != null ? Number(t.templateId) : null, groupSubtotal: !!t?.groupSubtotal,
    items: (t?.items || []).map((it) => ({
      kind: it?.kind ?? null, label: it?.label ?? null, name: String(it?.name || "").trim(), detail: it?.detail ?? null,
      unit: it?.unit ?? null, quantity: Number(it?.quantity) || 0, quantityExact: !!it?.quantityExact,
      unitPrice: Number(it?.unitPrice) || 0, days: it?.days != null ? Number(it.days) : null, notes: it?.notes ?? null,
      shifts: it?.shifts != null ? Number(it.shifts) : null,   // Số Ca (mẫu CINETOUR) — sửa là "chưa lưu"
      formulas: it?.formulas ?? null, approved: !!it?.approved,
      ns: it?.ns ?? null, luuKho: !!it?.luuKho, chungTu: it?.chungTu ?? null,   // ba cột nội bộ — sửa là "chưa lưu"
    })),
  }));
}

/**
 * app#10 — BẢN GIỮ LẠI LÚC 409 MANG ID TRANG CŨ. Người kia Lưu = máy chủ xoá-tạo-lại trang nên id đổi
 * hết; gửi id cũ thì carrySheetState không ghép được trang nào → khách duyệt / chữ ký / mã sản xuất /
 * PO của MỌI trang bị xoá im lặng và bị cấp mã mới.
 *
 * Đặt nội dung SOẠN ĐƯỢC của bản giữ lại (tên, mẫu, Discount, cờ, hạng mục, bảng nội bộ) lên KHUNG
 * trang của bản máy chủ vừa tải, để id và trạng thái mức trang lấy từ máy chủ:
 *   · id của trang còn sống trên máy chủ → ghép theo id;
 *   · không thì, khi số trang bằng nhau và cùng mẫu ở cùng vị trí → ghép theo vị trí;
 *   · còn lại → trang MỚI (bỏ id), đếm vào `khongGhep` để hộp hỏi nói rõ.
 */
export function ghepTrangXungDot(nhap: Sheet[], tuoi: Sheet[]): { sheets: Sheet[]; khongGhep: number } {
  const theoId = new Map(tuoi.filter((s) => s.id != null).map((s) => [s.id, s]));
  const daDung = new Set<unknown>();
  let khongGhep = 0;
  const sheets = nhap.map((s, i) => {
    let goc: Sheet | undefined = s.id != null ? theoId.get(s.id) : undefined;
    if (!goc && nhap.length === tuoi.length && tuoi[i]?.templateId === s.templateId) goc = tuoi[i];
    if (goc && goc.id != null && daDung.has(goc.id)) goc = undefined;   // hai trang soạn không được giành một id
    const soan = { templateId: s.templateId, name: s.name, discount: s.discount, groupSubtotal: s.groupSubtotal, showImages: s.showImages, hideGroupAmounts: s.hideGroupAmounts, items: s.items, extraTables: s.extraTables };
    if (!goc) {
      khongGhep++;
      const moi = { ...s };
      delete moi.id;
      for (const k of ["custStatus", "custStatusAt", "custNote", "custStatusBy"] as const) delete moi[k];
      return moi;
    }
    daDung.add(goc.id);
    return { ...goc, ...soan } as Sheet;
  });
  return { sheets, khongGhep };
}

let _companies: EditorCompany[] | null = null;
let _templates: EditorTemplate[] | null = null;

// Lấy thông báo lỗi CỤ THỂ (vd "Vui lòng nhập tên khách hàng") từ details[] thay vì "Dữ liệu không hợp lệ".
const errText = (ex: unknown): string => {
  if (ex instanceof ApiError) {
    const d = (ex.body as { details?: { message?: string }[] } | undefined)?.details;
    if (Array.isArray(d) && d[0]?.message) return d[0].message;
    return ex.message;
  }
  return "Có lỗi xảy ra";
};

export function QuoteEditorPage({ me, quoteId, isNew }: { me: Me; quoteId?: number; isNew: boolean }) {
  const qRef = useRef<QuoteFull | null>(null);
  const [, setTick] = useState(0);
  // HAI mức vẽ lại. `redraw()` là mức MẶC ĐỊNH: tăng `gridVerRef` nên <GridTable> (đã bọc memo)
  // cũng vẽ lại — dùng cho MỌI đường có thể đụng tới items (onChange của chính lưới, nạp Excel,
  // tải lại báo giá…). `redrawMeta()` chỉ vẽ lại phần NGOÀI lưới, dành cho các ô meta gõ-từng-phím
  // (Ngày báo giá · VAT · Giảm giá · Tên sheet): chúng không đổi gì trong lưới, mà mỗi lượt vẽ lưới
  // ở sheet lớn là hàng chục ms chặn luồng chính.
  // CON SỐ ĐO ĐƯỢC là 73ms/phím ở 1000 dòng, và nó đo đường gõ TRONG lưới, không phải ở đây —
  // nguồn: web/src/components/GridTable.tsx (grep "73ms": nay ở dòng 786 và 1366).
  // Chi phí gõ ô meta ở QuoteEditor thì CHƯA ĐO RIÊNG, chỉ SUY RA: nếu không có redrawMeta thì
  // mỗi phím ở đây cũng kéo theo đúng lượt vẽ lại <GridTable> đã đo nói trên.
  // src/bench.tsx KHÔNG đo được việc này — nó gắn một <GridTable> trần, không dựng QuoteEditor,
  // nên trang đo không có ô meta nào để gõ (các phép đo của nó: vẽ lần đầu · gõ ô chữ/ô số trong
  // lưới · thêm/xoá hàng · cuộn · đổi đơn giá).
  // Quên dùng redrawMeta ở đâu đó = chỉ mất phần tối ưu, KHÔNG sai màn hình — xem gridPropsEqual.
  // Ô CHỨA thanh "+ Thêm hàng…" — nằm trong thanh hành động dính đáy, để nút thêm hàng và nút Lưu
  // ở CÙNG một chỗ. Dùng ref callback chứ không useEffect: `.actions` chỉ vào DOM sau khi `ready`
  // lật sang true (trước đó component trả về khung xương), nên một `useEffect` deps [] sẽ chạy đúng
  // lượt render đầu — lúc chưa có gì để bắt — rồi không bao giờ chạy lại.
  const [oDock, setODock] = useState<HTMLElement | null>(null);
  /* ── THANH "+ THÊM HÀNG…" PHỤC VỤ ĐÚNG BẢNG ĐANG ĐỨNG ────────────────────────────────────────
     Trang này có tới ba lưới: báo giá chính, sheet nội bộ (HCM / Phí KH) và sheet Hà Nội. Trước
     đây mỗi lưới tự vẽ thanh nút riêng, nên màn hình có hai hàng nút GIỐNG HỆT nhau cách nhau
     40px mà tác động lên hai bảng khác nhau — thêm nhầm bảng là lỗi im lặng, số liệu vào sai chỗ
     mà không ai biết. Người dùng báo đúng chỗ này.

     Nay một thanh duy nhất ở đáy, cạnh nút Lưu, và nó theo bảng vừa được chạm vào (bấm chuột hoặc
     Tab vào một ô). Nhãn ghi tên bảng ngay trên thanh — đó là lớp chặn nhầm, không phải trang trí. */
  const [luoiDangLam, setLuoiDangLam] = useState({ id: "chinh", nhan: "Báo giá chính" });
  const datDangLam = useCallback(
    (id: string, nhan: string) => setLuoiDangLam((v) => (v.id === id && v.nhan === nhan ? v : { id, nhan })),
    [],
  );
  // Tab vào một nút đang khuất MỘT PHẦN trong khung cuộn của thanh đáy (nhóm thêm hàng khi thiếu chỗ, dải điện thoại ≤640px): trình
  // duyệt chỉ tự cuộn khi nút khuất HẲN — nút lấp ló thì để nguyên, nút và vòng focus bị cắt (đo 2026-10-06 ở 1280×720 và 390×844).
  // Chỉ cuộn NGANG khung cuộn gần nhất bên trong thanh, chừa 6px cho vòng focus (2px + offset 2px).
  // KHÔNG dùng scrollIntoView: với phần tử trong thanh `position: sticky`, Chromium cuộn cả TRANG tới vị trí TĨNH của thanh (cuối trang
  // soạn) — bản đầu làm vậy và ui-smoke [U13] bắt được: bấm "⋯" thì trang nhảy xuống cuối, menu bám nút trượt đi rồi đóng.
  // Listener `focusin` GỐC của DOM, không phải prop onFocus: nhóm thêm hàng là PORTAL của GridTable vào .dock-slot — sự kiện React đi
  // theo cây component (lên GridTable), không qua .actions; chỉ sự kiện DOM mới nổi bọt qua cây DOM thật. Ref callback (React 19) tự gỡ.
  const ganThanhDay = useCallback((thanh: HTMLDivElement | null) => {
    if (!thanh) return;
    const hien = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (el === thanh) return;
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === "auto" || ox === "scroll") {
          const r = el.getBoundingClientRect(), k = p.getBoundingClientRect(), le = 6;
          if (r.left < k.left + le) p.scrollLeft -= k.left + le - r.left;
          else if (r.right > k.right - le) p.scrollLeft += r.right - (k.right - le);
          return;
        }
        if (p === thanh) return;
      }
    };
    thanh.addEventListener("focusin", hien);
    return () => thanh.removeEventListener("focusin", hien);
  }, []);
  const gridVerRef = useRef(0);
  const redraw = useCallback(() => { gridVerRef.current++; setTick((t) => t + 1); }, []);
  const redrawMeta = useCallback(() => setTick((t) => t + 1), []);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  // app#15: bản sao của `saving` đọc được trong closure cũ (hàm onApply mà ImportExcelModal giữ lúc
  // chờ hộp xác nhận, removeSheet sau `await confirmModal`) — `saving` trong closure có thể đã cũ.
  const savingRef = useRef(false);
  // KÉO ĐỔI THỨ TỰ SHEET: chỉ số tab đang kéo + chỗ sắp thả (trước/sau tab nào) để vẽ vạch báo.
  const keoTuRef = useRef<number | null>(null);
  const [thaTai, setThaTai] = useState<{ i: number; truoc: boolean } | null>(null);
  // app#11: vân tay phần NGOÀI Hà Nội của bản MÁY CHỦ gần nhất mà trang này đã nạp/lưu (xem vanTayMain).
  const vanTayMainRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  // Duyệt TỪNG HÀNG Hà Nội (2026-10-06): mốc "vừa gộp trạng thái hàng từ máy chủ" cho HnTables chụp lại hàng khoá, và cờ
  // đang gọi máy chủ (tắt nút cột Duyệt).
  const hnDongBoRef = useRef(0);
  const [hnXuLy, setHnXuLy] = useState(false);
  // L61/L62: editor này CÒN GẮN không. Hộp hỏi (confirm/promptModal) là DOM tự dựng, không đóng khi
  // Back đổi hash; và PUT/POST vẫn bay sau khi Shell đã gỡ editor (đổi `key` theo route). Trả lời hộp
  // treo hay nhận phản hồi muộn mà không hỏi cờ này là chạy thao tác lên báo giá người dùng đã rời,
  // bật/tắt cờ `__editorDirty` DÙNG CHUNG của editor đang mở, hoặc kéo hash sang báo giá khác.
  const songRef = useRef(true);
  // Đợt 5: LÚC editor này gỡ — mốc để nhánh L62 của save() biết bản nháp ở khoá dùng chung (theo số báo giá /
  // "moi") còn là của editor này không (xem đó). Sau khi gỡ, editor này không ghi được gì nữa: mark chặn theo
  // songRef, hẹn giờ và pagehide/visibilitychange đã huỷ cùng cleanup.
  const goLucRef = useRef(0);
  useEffect(() => { songRef.current = true; return () => { songRef.current = false; goLucRef.current = Date.now(); }; }, []);
  // Dải "Có bản mới" (lib/phienBan.ts): trình soạn khai TẢI LẠI AN TOÀN chỉ khi báo giá ĐÃ CÓ trên máy chủ
  // và không còn gì chưa lưu. Báo giá MỚI (#/rnew) thì không bao giờ: phần điền ở wizard chỉ nằm trong bộ
  // nhớ — kể cả lúc chưa gõ gì (cờ chưa-lưu còn tắt) — tải lại là mất trắng (soát 2026-09-24). Và chỉ cho
  // BẤM TAY khỏi hỏi, không cho TỰ tải: tự tải mất sheet đang mở, vị trí cuộn, lịch sử Ctrl+Z (soát vòng 2).
  useTrangAnToan(() => !isNew && !dirtyRef.current, { tuTai: false });
  // Cột Thanh toán CHỈ XEM của bảng nội bộ / HN — tươi theo realtime khi kế toán tích (lib/daChiHang).
  const daChi = useDaChiBaoGia(isNew ? null : quoteId);
  // Hộp giữ bản nháp từ Wizard. Lý do phải giữ (effect chạy lại → mất trắng những gì người dùng
  // vừa điền) nằm ở web/src/lib/pendingQuote.ts, hàm `giuBanNhap`.
  const draftRef = useRef<QuoteFull | null>(null);
  // ── BẢN NHÁP CỤC BỘ ────────────────────────────────────────────────────────
  // Ba lớp chống mất dữ liệu sẵn có (beforeunload · guardLeave · lớp phủ đăng nhập lại) đều CHỈ
  // sống trong bộ nhớ tab. Tab sập / máy mất điện / bấm "Rời khỏi trang" là mất trắng. Đây là lưới
  // cuối: ghi xuống localStorage, có trần dung lượng và hạn 7 ngày (web/src/lib/localDraft.ts).
  const khoaNhapRef = useRef<string | null>(null);
  const baseNhapRef = useRef<string | null>(null);   // updatedAt của bản MÁY CHỦ mà bản nháp dựa vào
  const hnNhapRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Gộp 1,2 giây: `mark()` bị gọi theo TỪNG PHÍM ở lưới. Ghi mỗi phím là stringify cả báo giá
  // hàng nghìn dòng rồi đẩy xuống đĩa — gõ sẽ khựng thấy rõ, tức chính tính năng chống mất dữ liệu
  // lại làm hỏng trải nghiệm gõ mà §3 bắt phải giữ.
  // ── BÁO GIÁ QUÁ LỚN: NGỪNG HẲN, ĐỪNG THỬ LẠI MỖI 1,2 GIÂY ─────────────────
  // `ghiBanNhap` trả "qua-lon" khi bản JSON vượt 1MB. Với báo giá thật thì đó KHÔNG phải trường
  // hợp hiếm: từ khoảng 3.000 dòng là chạm trần, và bóc ảnh ra cũng không cứu được (báo giá to vì
  // CHỮ, không vì ảnh) — nên toàn bộ công stringify + bóc ảnh + stringify lại là làm rồi vứt.
  //
  // Đo thật (node, cùng V8 với Chrome, dòng tiếng Việt có name/detail/notes/internalNote):
  //     5.000 dòng  = 1,74 MB  →  20,9 ms
  //    20.000 dòng  = 6,96 MB  →  78,4 ms
  //    60.000 dòng  = 20,9 MB  → 244,9 ms
  // cả ba đều trả "qua-lon", không ghi được byte nào. Mà `mark()` chạy sau MỖI lần ngừng gõ, nên
  // đó là 78ms đơ luồng chính mỗi lần người dùng dừng lại đọc một dòng — suốt buổi.
  //
  // Nhớ kết quả rồi thôi hẳn cho phiên này, và NÓI RA MỘT LẦN. `localDraft.ts` mở đầu bằng đúng
  // nguyên tắc "im lặng thất bại ở đây tệ hơn không có tính năng", nhưng `mark()` lại vứt giá trị
  // trả về — người dùng tưởng mình có lưới an toàn trong khi thực tế không có gì.
  const nhapQuaLonRef = useRef(false);
  const meIdRef = useRef(me.id);   // mark() là useCallback([]) — đọc người ghi bản nháp qua ref
  meIdRef.current = me.id;
  const mark = useCallback(() => {
    // L61 (đợt 3): hộp hỏi trong component CON (lưới "Xóa nhiều hàng", "Xoá sheet nội bộ / Hà Nội") không
    // tự đóng khi Back; trả lời nó sau khi editor đã gỡ thì onChange/onMarkDirty gọi về đây. Chạy tiếp là
    // bật cờ `__editorDirty` DÙNG CHUNG của trang đang mở và hẹn giờ ghi bản nháp báo giá cũ SAU cleanup.
    // Chặn một chỗ cho mọi đường.
    if (!songRef.current) return;
    dirtyRef.current = true; (window as WinDirty).__editorDirty = true;
    if (nhapQuaLonRef.current) return;   // đã biết không ghi nổi — đừng tốn CPU nữa
    if (hnNhapRef.current) clearTimeout(hnNhapRef.current);
    hnNhapRef.current = setTimeout(() => {
      hnNhapRef.current = null;
      if (!dirtyRef.current || !qRef.current || !khoaNhapRef.current) return;
      const kq = ghiBanNhap(khoaNhapRef.current, qRef.current, baseNhapRef.current, meIdRef.current);
      if (kq === "qua-lon" || kq === "khong-ghi-duoc") {
        nhapQuaLonRef.current = true;
        toast(
          kq === "qua-lon"
            ? "Báo giá quá lớn để giữ bản nháp tạm trên máy — hãy bấm Lưu thường xuyên hơn."
            : "Không lưu được bản nháp tạm trên máy (bộ nhớ trình duyệt đầy) — hãy bấm Lưu thường xuyên hơn.",
          "info",
        );
      }
    }, 1200);
  }, []);
  const [versions, setVersions] = useState<QuoteVersion[] | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  // Hộp "Chia hóa đơn" SAU KHI CHỐT (chủ báo giá / admin) — xem components/HopChiaHoaDon.tsx.
  const [chiaOpen, setChiaOpen] = useState(false);
  // ĐỔI KHÁCH HÀNG (danh mục) ngay trong báo giá: hộp chọn + khoá dựng lại các ô "Bên nhận" (chúng UNCONTROLLED — defaultValue
  // chỉ đọc lúc dựng, nên đổi `q.toCompany…` bằng mã mà không đổi `key` thì màn hình vẫn hiện khách CŨ). Hook ở ĐÂY, trước hai
  // lệnh return sớm (xem ghi chú ở `dangTai`).
  const [khOpen, setKhOpen] = useState(false);
  const [khKey, setKhKey] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [othersEditing, setOthersEditing] = useState<{ id: number; name: string }[]>([]); // presence: người KHÁC đang mở báo giá này
  // ĐANG TẢI FILE — để nút MỜ ĐI và đổi chữ. `xuatBaoGia` đã tự chặn bấm lại ở tầng dưới, nhưng
  // chặn không phải là BÁO: hai nút Tải nằm trong menu "…", đóng menu rồi mở lại là bấm được tiếp,
  // và `window.open` cũ thì trình duyệt tự hiện chỉ báo tải nên người dùng biết có chuyện đang xảy
  // ra. Nay không còn chỉ báo đó — nút phải tự nói.
  //
  // ⚠️ HOOK PHẢI Ở ĐÂY, cạnh các hook khác. Bản đầu tôi khai nó ngay trên `exportFile` (dòng ~375),
  // tức SAU hai early return `if (err) return …` và `if (!ready || !qRef.current) return …` — React
  // gọi hook theo THỨ TỰ, nên một hook nằm sau early return sẽ khiến thứ tự đổi giữa các lượt
  // render và toàn bộ state của component lệch nhau. eslint (react-hooks/rules-of-hooks) bắt được;
  // đừng chuyển nó xuống lại cho "gần chỗ dùng".
  const [dangTai, setDangTai] = useState<"xlsx" | "pdf" | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const noteWrapRef = useRef<HTMLDivElement>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  // Kebab ⋯: đóng khi bấm ngoài / Esc / cuộn / đổi cỡ cửa sổ — AnchoredPanel lo hết, xem file đó.
  const dongMenu = useCallback(() => setMoreOpen(false), []);

  // GRID-17: Ctrl/⌘+S = Lưu. Người quen bảng tính bấm theo phản xạ; bản cũ để trình duyệt mở hộp
  // "Lưu trang thành HTML" và báo giá KHÔNG được lưu. `saveRef` trỏ tới save() của lượt vẽ mới nhất
  // (null khi người này không có quyền sửa gì — nút Lưu cũng không hiện). Hook phải đứng TRƯỚC hai
  // lệnh return sớm bên dưới.
  const saveRef = useRef<(() => unknown) | null>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.key !== "s" && e.key !== "S")) return;
      e.preventDefault();
      if (document.querySelector('[data-focus-trap="own"]')) return;   // đang có hộp thoại mở
      saveRef.current?.();
    };
    window.addEventListener("keydown", h);
    // "Lưu rồi tải bản mới" (dải báo bản mới, ../lib/phienBan.ts luuRoiBao): cùng save() của nút Lưu.
    const luuChoBanMoi = (e: Event) => { const d = (e as CustomEvent<{ hua: Promise<unknown>[] }>).detail; if (saveRef.current && d?.hua) d.hua.push(Promise.resolve(saveRef.current())); };
    window.addEventListener("phien-ban:luu", luuChoBanMoi);
    return () => { window.removeEventListener("keydown", h); window.removeEventListener("phien-ban:luu", luuChoBanMoi); };
  }, []);

  // Cảnh báo CHƯA LƯU: chặn F5/đóng tab (beforeunload) theo dirtyRef; cờ global __editorDirty để Shell
  // chặn điều hướng menu (giống leaveEditorGuard SPA). Dọn cờ khi rời editor.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    // FE-12: người dùng CHỦ ĐỘNG chọn "Rời, bỏ thay đổi" (Shell.guardLeave bắn editor:discard) → xoá luôn
    // bản nháp. Để lại thì lần mở sau bị hỏi "Khôi phục?" đúng phần họ vừa quyết định bỏ.
    const boThayDoi = () => {
      if (hnNhapRef.current) { clearTimeout(hnNhapRef.current); hnNhapRef.current = null; }
      dirtyRef.current = false;
      if (khoaNhapRef.current) xoaBanNhap(khoaNhapRef.current);
    };
    window.addEventListener("editor:discard", boThayDoi);
    // FE-13: bản nháp chỉ được ghi sau 1,2s NGỪNG gõ — đúng lúc dễ mất nhất (gõ xong đóng tab / chuyển
    // app / máy sập) thì phần cuối chưa kịp ghi. Trang sắp ẩn hoặc sắp rời → ghi NGAY.
    const ghiNgay = () => {
      if (!dirtyRef.current || !qRef.current || !khoaNhapRef.current || nhapQuaLonRef.current) return;
      if (hnNhapRef.current) { clearTimeout(hnNhapRef.current); hnNhapRef.current = null; }
      ghiBanNhap(khoaNhapRef.current, qRef.current, baseNhapRef.current, meIdRef.current);
    };
    const khiAn = () => { if (document.visibilityState === "hidden") ghiNgay(); };
    window.addEventListener("pagehide", ghiNgay);
    document.addEventListener("visibilitychange", khiAn);
    return () => {
      window.removeEventListener("beforeunload", h);
      window.removeEventListener("editor:discard", boThayDoi);
      window.removeEventListener("pagehide", ghiNgay);
      document.removeEventListener("visibilitychange", khiAn);
      (window as WinDirty).__editorDirty = false;
      // Hẹn giờ ghi bản nháp phải huỷ theo: để nó bắn sau khi component đã rời là ghi đè bản nháp
      // của báo giá VỪA MỞ bằng dữ liệu của báo giá CŨ.
      if (hnNhapRef.current) { clearTimeout(hnNhapRef.current); hnNhapRef.current = null; }
    };
  }, []);

  const docBaoGia = me.permissions.includes("quote:read:own") || me.permissions.includes("quote:read:all");
  const veDanhSach = docBaoGia ? "#/list" : "#/invoices-in";   // kế toán không có trang Danh sách báo giá
  // PRESENCE: báo "tôi đang mở báo giá này" + nghe ai khác đang sửa → hiện banner. Chỉ báo giá ĐÃ LƯU.
  useEffect(() => {
    if (isNew || !quoteId || !docBaoGia) return;   // người chỉ XEM báo giá đã chốt (kế toán) không tham gia "ai đang sửa" — máy chủ 403
    let alive = true;
    const sync = (list: { id: number; name: string }[]) => { if (alive) setOthersEditing(list.filter((u) => u.id !== me.id)); };
    api.presence(quoteId, "open").then((r) => sync(r.editing)).catch(() => { /* presence không critical */ });
    const hb = setInterval(() => { api.presence(quoteId, "heartbeat").catch(() => {}); }, 30_000);
    const onPresence = (e: Event) => {
      const d = (e as CustomEvent).detail as { quoteId?: number; editing?: { id: number; name: string }[] };
      if (d?.quoteId === quoteId) sync(d.editing || []);
    };
    window.addEventListener("realtime:presence", onPresence);
    return () => {
      alive = false;
      clearInterval(hb);
      window.removeEventListener("realtime:presence", onPresence);
      api.presence(quoteId, "close").catch(() => {});
    };
  }, [quoteId, isNew, me.id, docBaoGia]);

  // `|| RONG` chứ không phải `|| []`: `_templates` là cache MỨC MODULE nên khi đã tải xong nó vốn
  // giữ nguyên identity, nhưng nhánh CHƯA tải thì `[]` đẻ mảng mới mỗi lần render và phá mọi
  // useCallback nhận `templates` làm phụ thuộc. Một hằng rỗng dùng chung là đủ, KHÔNG cần useMemo —
  // useMemo ở đây còn tệ hơn vì `_templates` là biến ngoài phạm vi component, khai nó làm phụ thuộc
  // là nói dối React (đổi giá trị không hề kích hoạt render).
  const templates = _templates || RONG;
  const companies = _companies || RONG;
  // L63: cờ XEM THỬ QUYỀN của lượt vẽ này — là phụ thuộc của effect nạp ngay dưới. "✕ Thoát xem thử" (App)
  // tắt cờ rồi đổi `me` nên editor vẽ lại TẠI CHỖ (cùng `key` route, KHÔNG gắn lại); không có phụ thuộc
  // này thì khoá bản nháp giữ nguyên null của lượt nạp lúc xem thử, mọi sửa THẬT sau đó không có bản nháp
  // tới khi rời trang. Bật xem thử thì App chuyển về #/dashboard nên editor không đứng đó lúc cờ bật.
  const xemThu = isPreviewMode();
  const xemThuLanNapRef = useRef(xemThu);

  // ── load catalogs + quote ──────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    // L63: vừa thoát xem thử → nạp lại như MỞ MỚI báo giá này: khoá bản nháp thật, bản nháp thật (chưa được
    // hỏi lúc xem thử) được hỏi khôi phục, phần gõ lúc xem thử (vốn "không lưu thật") bỏ đi. Báo giá mới
    // dựng từ wizard chạy lúc xem thử cũng bỏ theo (đi đường #/rnew thường) — giữ nó thì nhánh "đến từ
    // wizard" bên dưới xoá bản nháp "moi" THẬT của người dùng.
    const vuaThoatXemThu = xemThuLanNapRef.current && !xemThu;
    xemThuLanNapRef.current = xemThu;
    if (vuaThoatXemThu) draftRef.current = null;
    // ── QUAY VỀ KHUNG XƯƠNG KHI ĐỔI SANG BÁO GIÁ KHÁC ─────────────────────
    // `ready` trước đây chỉ bật MỘT LẦN rồi không bao giờ tắt. Khi route đổi từ `#/quotes/new` sang
    // `#/quotes/<id>` — chính việc `save()` tự làm sau khi lưu báo giá mới — component KHÔNG bị gỡ
    // (Shell render <QuoteEditorPage> không có `key`), nên trong lúc `api.getQuote(id)` đang bay,
    // màn hình vẫn vẽ BÁO GIÁ CŨ kèm ĐẦY ĐỦ NÚT BẤM SỐNG.
    //
    // Hậu quả đo được: bấm "Tải Excel gửi khách" ngay sau khi Lưu thì `q.id` vẫn là 0 (bản nháp
    // wizard) → trình duyệt gọi `GET /api/export/0.xlsx` → 400, không có file nào tải về. Cổng
    // [12] ui-smoke đỏ đúng vì chuyện này; chờ thêm 3 giây thì xanh, tức là một cuộc ĐUA chứ không
    // phải selector lạc hậu.
    //
    // Đặt lại `false` là cách trung thực: chưa nạp xong thì đừng cho bấm gì lên dữ liệu cũ.
    setReady(false);
    // FE-12: CÙNG một instance editor đổi sang báo giá khác (ô tìm toàn cục, hash đổi). Hẹn giờ ghi nháp
    // của báo giá CŨ còn treo sẽ bắn giữa lúc nạp — dirtyRef vẫn true, qRef vẫn là báo giá cũ, còn khoá
    // thì đã trỏ báo giá mới → ghi nội dung báo giá #1 vào bản nháp của #2. Huỷ và dọn sạch trước.
    if (hnNhapRef.current) { clearTimeout(hnNhapRef.current); hnNhapRef.current = null; }
    dirtyRef.current = false;
    khoaNhapRef.current = null;
    (async () => {
      try {
        // L72 (phần mạng): bắt đầu GET báo giá SONG SONG với meta. Lần mở đầu tiên của phiên (cache meta
        // còn trống) từng chờ xong meta rồi mới gọi getQuote — thêm trọn một vòng mạng trước khi thấy báo
        // giá. Kết quả vẫn chỉ được đọc ở `await pQ` bên dưới, đúng chỗ cũ: thứ tự xử lý bản nháp / khoá
        // không đổi, lỗi thật vẫn vào catch. `.catch` rỗng chỉ để meta hỏng TRƯỚC (thoát khỏi try khi
        // chưa tới `await pQ`) thì promise này không thành "unhandled rejection".
        const pQ = isNew ? null : api.getQuote(quoteId!);
        pQ?.catch(() => {});
        if (!_companies || !_templates) {
          const [cs, ts] = await Promise.all([api.metaCompanies(), api.metaTemplates()]);
          _companies = cs; _templates = ts;
        }
        let q: QuoteFull;
        let tuWizard = false;
        if (isNew) {
          // Draft từ Wizard Tạo-mới (công ty/mẫu/khách/logo đã chọn); nếu vào thẳng #/rnew thì dựng mặc định.
          const pend = giuBanNhap(draftRef);
          if (pend) { q = pend; tuWizard = true; }
          else {
            const firstTpl = _templates![0];
            q = {
              id: 0, _new: true, status: "draft", title: "", quoteNumber: "", companyId: firstTpl?.companyId,
              // quoteDate theo ngày ĐỊA PHƯƠNG — toISOString().slice(0,10) là ngày UTC, lùi một ngày trước 07:00 giờ VN (XLSX-11).
              city: "TP. Hồ Chí Minh", quoteDate: toLocalInputDate(new Date()), vatPercent: 0, discount: 0, showTotals: true,
              greeting: "Chân thành cảm ơn Quí khách hàng đã quan tâm đến dịch vụ của chúng tôi, chúng tôi xin gởi bảng báo giá theo yêu cầu như sau:",
              sheets: [{ templateId: firstTpl?.id, groupSubtotal: true, items: [], extraTables: [] }],
            };
          }
        } else {
          q = await pQ!;
        }
        // app#11: vân tay của bản MÁY CHỦ — lấy TRƯỚC khi bản nháp phủ lên VÀ trước bước chuẩn hoá
        // ngay dưới. Mọi bản đem ra so sau này (bản GET kiểm tra, bản PUT/chốt trả về) đều là JSON thô
        // của máy chủ; tính sau ngayChoO thì báo giá CŨ có quoteDate ≥17:00 UTC ra ngày +1 (14/06 so với
        // 13/06 của bản GET) → lần nào cũng tưởng có người lưu chen, không nhận mốc, Lưu kế đâm 409 giả.
        const vanTayMay = vanTayMain(q);
        // Ngày theo lịch VN như Excel/PDF (ngayChoO) — cắt 10 ký tự là ngày UTC, lệch bản ghi cũ (excel#10).
        if (q.quoteDate && q.quoteDate.length > 10) q.quoteDate = ngayChoO(q.quoteDate) || q.quoteDate.slice(0, 10);
        if (q.executionDate && q.executionDate.length > 10) q.executionDate = q.executionDate.slice(0, 10);
        if (!q.sheets || !(q.sheets as Sheet[]).length) q.sheets = [{ templateId: _templates![0]?.id, groupSubtotal: true, items: [], extraTables: [] }];
        (q.sheets as Sheet[]).forEach((s) => { if (!Array.isArray(s.extraTables)) s.extraTables = []; });
        // ── BẢN NHÁP CỤC BỘ: có gì để khôi phục không? ───────────────────────
        // `khoaBanNhap("moi")` cho bản chưa từng lưu (#/rnew) — nó KHÔNG có id, mà dùng id 0 thì
        // đụng khoá của một báo giá thật id 0 nếu sau này có.
        let khoiPhuc = false;
        // L63: XEM THỬ QUYỀN — mọi lệnh ghi chỉ "thành công giả" (api.req), còn me.id vẫn là admin THẬT,
        // nên khoá bản nháp là khoá thật: Lưu giả rồi xoá bản nháp thật, Hủy "Khôi phục?" xoá nó, gõ thử
        // ghi rác vào nó. Lúc xem thử thì KHÔNG đụng bản nháp: không đọc, không hỏi, khoá = null — mark(),
        // ghiNgay, boThayDoi, save() vốn đã bỏ qua ghi/xoá khi không có khoá. Thoát xem thử → effect chạy
        // lại (xem `xemThu` ở trên) và lượt nạp đó có khoá thật.
        if (!xemThu) chuyenBanNhapCu(isNew ? "moi" : quoteId!, meIdRef.current);   // bản nháp ghi trước FE-04 (khoá không có người dùng)
        // FE-12: khoá bản nháp chỉ gán vào ref SAU khi qRef đã là báo giá này (xem dưới) — gán sớm thì
        // trong lúc chờ hộp "Khôi phục?" ref đã trỏ báo giá MỚI mà qRef còn là báo giá CŨ.
        const khoa = xemThu ? null : khoaBanNhap(isNew ? "moi" : quoteId!, meIdRef.current);
        baseNhapRef.current = (q as { updatedAt?: string }).updatedAt ?? null;
        donBanNhapQuaHan();   // rẻ, và giữ hạn ngạch localStorage sạch cho cả origin
        const nhapCu = khoa ? docBanNhap(khoa, meIdRef.current) : null;
        // CHỈ đề nghị khi bản nháp dựa trên ĐÚNG bản máy chủ vừa tải. Lệch `updatedAt` nghĩa là
        // người khác đã lưu đè trong lúc đó — khôi phục lúc ấy là âm thầm cán lên việc của họ,
        // đúng thứ mà khoá lạc quan (409) sinh ra để chặn. Bản nháp lệch bị bỏ đi, không hỏi.
        // ĐẾN TỪ WIZARD thì KHÔNG hỏi: người dùng vừa chọn công ty/mẫu/khách xong, hỏi "khôi phục
        // bản nháp cũ?" ngay lúc đó là mời họ ĐÈ LÊN lựa chọn vừa làm. Bản nháp "moi" bỏ dở của
        // lần trước bị xoá luôn — nó đã hết ý nghĩa từ lúc wizard chạy lại.
        if (tuWizard && khoa) xoaBanNhap(khoa);
        else if (alive && khoa && nhapCu && nhapCu.baseUpdatedAt === baseNhapRef.current) {
          const luc = new Date(nhapCu.luuLuc).toLocaleString("vi-VN");
          const canhBaoAnh = nhapCu.bocAnh
            ? " LƯU Ý: bản nháp này KHÔNG kèm ảnh trong các dòng (quá lớn để giữ trên máy) — khôi phục rồi bấm Lưu sẽ XOÁ ảnh đang có trên máy chủ."
            : "";
          const dong = await confirmModal(
            "Có thay đổi chưa lưu từ lần trước",
            `Lần trước bạn rời trang lúc ${luc} khi còn thay đổi CHƯA LƯU. Khôi phục phần đang soạn đó?${canhBaoAnh}`,
            { confirmText: "Khôi phục", danger: nhapCu.bocAnh },
          );
          // Hộp hỏi KHÔNG tự đóng khi người dùng rời báo giá này (nút Back của trình duyệt đổi hash
          // khi hộp còn mở — đo trên dev 2026-09-23: hộp của #286 vẫn nằm đè lên #285). Trả lời
          // hộp treo đó thì đừng làm gì: bấm "Hủy" từng XOÁ bản nháp chưa lưu của báo giá kia trong
          // khi người dùng tưởng mình đang trả lời cho báo giá đang xem. Giữ bản nháp → lần mở lại
          // báo giá đó được hỏi lại.
          if (!alive) return;
          if (dong) {
            const kp = nhapCu.quote as QuoteFull;
            // Bản nháp đi qua JSON nên mất `_k` và có thể thiếu mảng con — chuẩn hoá đúng như
            // nhánh thường bên dưới, rồi mới giao cho lưới.
            if (!kp.sheets || !(kp.sheets as Sheet[]).length) kp.sheets = q.sheets;
            (kp.sheets as Sheet[]).forEach((sh) => { if (!Array.isArray(sh.extraTables)) sh.extraTables = []; });
            // Bản nháp lưu TRƯỚC 2026-09-15 không có khoá `hnTables`. Không lấy lại bản vừa tải về
            // thì lượt Lưu kế tiếp gửi mảng RỖNG và XOÁ TRẮNG phần Hà Nội của báo giá — im lặng.
            if (!Array.isArray(kp.hnTables)) kp.hnTables = q.hnTables;
            q = kp;
            khoiPhuc = true;   // khôi phục xong LÀ đang có thay đổi chưa lưu → cờ bẩn bên dưới
          } else {
            xoaBanNhap(khoa);
          }
        }
        // GRID-08: BẢN GIỮ LẠI LÚC XUNG ĐỘT 409. Nhánh 409 của save() ghi phần đang soạn vào khoá
        // `…:xungdot` rồi mới tải lại. Bản nháp thường thì bị bỏ ở đây vì mốc lệch (người khác đã lưu),
        // nên trước đây chọn "Tải lại bản mới" là mất trắng phần của mình. Hỏi một lần rồi xoá khoá dù
        // chọn gì; mở ra thì mang mốc updatedAt MỚI của máy chủ — Lưu sau đó là CHỦ ĐỘNG ghi đè.
        const khoaXd = khoa ? khoa + ":xungdot" : null;
        const nhapXd = !tuWizard && khoaXd ? docBanNhap(khoaXd, meIdRef.current) : null;
        if (alive && khoaXd && nhapXd && !khoiPhuc) {
          // app#10: ghép trang của bản giữ lại vào khung trang MÁY CHỦ vừa tải (id sống) TRƯỚC khi hỏi,
          // để hộp nói được trang nào sẽ mất trạng thái.
          const kpXd = nhapXd.quote as QuoteFull;
          const ghep = kpXd.sheets && (kpXd.sheets as Sheet[]).length ? ghepTrangXungDot(kpXd.sheets as Sheet[], q.sheets as Sheet[]) : null;
          const canhBaoTrang = ghep && ghep.khongGhep > 0
            ? ` LƯU Ý: ${ghep.khongGhep} trang của bản này không ghép được với trang nào trên máy chủ — mở rồi Lưu thì các trang đó thành trang MỚI và trạng thái trang (khách duyệt, chữ ký, mã sản xuất, PO…) của trang cũ sẽ MẤT.`
            : "";
          const luc = new Date(nhapXd.luuLuc).toLocaleString("vi-VN");
          const mo = await confirmModal(
            "Bản bạn soạn trước khi bị xung đột",
            `Lúc ${luc} bạn bấm Lưu nhưng người khác đã lưu báo giá này trước, và bạn chọn tải lại. Phần bạn đang soạn khi đó được giữ lại trên máy này. Mở lại bản đó? Nếu mở rồi bấm Lưu, bản của bạn sẽ GHI ĐÈ thay đổi của người kia — hãy xem kỹ trước. Hủy thì bản này vẫn được giữ, bạn sẽ được hỏi có xoá không.${canhBaoTrang}${nhapXd.bocAnh ? " LƯU Ý: bản này KHÔNG kèm ảnh trong các dòng." : ""}`,
            { confirmText: "Mở bản của tôi", danger: true },
          );
          if (!alive) return;   // hộp treo sau khi đã rời báo giá — như trên, giữ nguyên bản giữ lại
          if (mo) {
            const kp = kpXd;
            if (ghep) kp.sheets = ghep.sheets;
            if (!kp.sheets || !(kp.sheets as Sheet[]).length) kp.sheets = q.sheets;
            (kp.sheets as Sheet[]).forEach((sh) => { if (!Array.isArray(sh.extraTables)) sh.extraTables = []; });
            if (!Array.isArray(kp.hnTables)) kp.hnTables = q.hnTables;
            (kp as { updatedAt?: string }).updatedAt = (q as { updatedAt?: string }).updatedAt;
            q = kp;
            khoiPhuc = true;
            // Đã mở → cờ bẩn bật, bản nháp THƯỜNG (mốc mới khớp máy chủ) tiếp quản lưới an toàn.
            xoaBanNhap(khoaXd);
          } else {
            // app#13: tiêu điểm mặc định của hộp trên ở "Hủy" (danger) — Enter theo phản xạ, Esc hay bấm
            // ra ngoài đều về đây. Trước đây nhánh này XOÁ VĨNH VIỄN bản sao duy nhất của phần đã soạn.
            // Nay chỉ xoá khi người dùng chọn rõ ràng; giữ thì hạn 7 ngày / Đăng xuất vẫn dọn nó.
            const bo = await confirmModal(
              "Bỏ bản của bạn?",
              "Bản bạn soạn trước khi bị xung đột sẽ bị XOÁ vĩnh viễn khỏi máy này. Chọn Hủy để giữ lại — lần mở sau sẽ hỏi lại (tối đa 7 ngày).",
              { danger: true, confirmText: "Xoá bản này" },
            );
            if (!alive) return;
            if (bo) xoaBanNhap(khoaXd);
          }
        }
        // Bấm một dòng ở Quản lý dự án / Hóa đơn → mở ĐÚNG sheet của dòng đó (lib/moBaoGia: #/quotes/12?sheet=345).
        (q as QuoteFull & { _activeSheet: number })._activeSheet = isNew ? 0 : viTriSheet(q.sheets as { id?: number }[], sheetTuHash(location.hash));
        stampKeys(q);
        qRef.current = q;
        vanTayMainRef.current = vanTayMay;
        khoaNhapRef.current = khoa;
        if (alive) {
          dirtyRef.current = khoiPhuc;
          (window as WinDirty).__editorDirty = khoiPhuc;
          setReady(true);
        }
      } catch (ex) {
        if (alive) setErr(ex instanceof ApiError ? ex.message : "Lỗi tải báo giá");
      }
    })();
    return () => { alive = false; };

  }, [quoteId, isNew, xemThu]);

  // Ba hàm truyền cho <ImportExcelModal>. TRƯỚC ĐÂY viết inline ngay trong JSX nên identity đổi mỗi
  // lần QuoteEditor render — mà editor render lại theo TỪNG PHÍM gõ ở ô Ngày báo giá / VAT / Giảm
  // giá / Tên sheet. useMemo dựng bảng xem-trước bên trong modal khai đúng ba hàm này làm phụ thuộc,
  // nên nó tính lại toàn bộ bảng đối chiếu ở mỗi lần đó: memo có mà như không.
  //
  // Đặt TRƯỚC hai lệnh `return` sớm bên dưới: hook gọi sau một return sớm là gọi CÓ ĐIỀU KIỆN, tức
  // thứ tự hook đổi giữa các lần render và React vỡ trạng thái. Trạng thái báo giá đọc qua `qRef`
  // (ref ổn định) nên phụ thuộc chỉ còn `templates` — đúng thứ ta muốn: càng ít đổi càng tốt.
  const usesDaysOf = useCallback((tid?: number) => !!templates.find((t) => t.id === tid)?.layout?.hasDays, [templates]);
  const usesShiftsOf = useCallback((tid?: number) => !!templates.find((t) => t.id === tid)?.layout?.hasShifts, [templates]);
  const addrDetailOf = useCallback((tid?: number) => { const t = templates.find((x) => x.id === tid); return !!(t?.layout?.reserveDetail ?? t?.layout?.hasDetail); }, [templates]);
  // Sheet MỚI: dùng đúng mẫu app đoán được từ file, miễn mẫu đó thuộc công ty của báo giá;
  // không đoán ra thì theo mẫu của sheet đang mở.
  const newSheetTemplateId = useCallback((code?: string | null) => {
    const cur = qRef.current as (QuoteFull & { _activeSheet: number }) | null;
    const cuaSheet = cur ? (cur.sheets as Sheet[])[cur._activeSheet]?.templateId : undefined;
    return templates.find((t) => t.code === code && t.companyId === cur?.companyId)?.id ?? cuaSheet;
     
  }, [templates]);

  if (err) return <div className="err" style={{ margin: 24 }}>⚠ {err} <a href={veDanhSach} className="btn btn-sm">{docBaoGia ? "Về danh sách" : "Về Hóa đơn đầu vào"}</a></div>;
  if (!ready || !qRef.current) return <div className="skeleton-wrap" style={{ padding: 24 }}>{Array.from({ length: 6 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div>;

  const q = qRef.current as QuoteFull & { _activeSheet: number };
  const sheets = q.sheets as Sheet[];
  const ai = q._activeSheet;
  const activeSheet = sheets[ai];
  const tpl = templates.find((t) => t.id === activeSheet.templateId);
  const usesDays = !!tpl?.layout?.hasDays;
  const usesShifts = !!tpl?.layout?.hasShifts;   // mẫu CINETOUR: cột SỐ CA
  const showDetail = !!tpl?.layout?.hasDetail;
  // Chi Tiết đã bỏ; chỉ giữ khe địa chỉ nội bộ để công thức báo giá cũ không lệch cột.
  const addrDetail = !!(tpl?.layout?.reserveDetail ?? tpl?.layout?.hasDetail);
  const numberSubs = !!tpl?.layout?.numberSubsections;

  // editable (mirror server + renderEditor): admin sửa tất; manager/member sửa khi chưa chốt/mất.
  const isMember = (q.members || []).some((m) => m.id === me.id);
  const hasPerm = (p: string) => me.permissions.includes(p) || me.permissions.includes(p.replace(/:own$/, ":all"));
  const canUpdate = hasPerm("quote:update:all") || q.createdById === me.id || isMember || isNew;
  // KHOÁ THEO HOÁ ĐƠN, KHÔNG THEO "khách chốt" (khớp canEdit + daXuatHoaDon ở server).
  // Khách chốt xong vẫn phải sửa được (đổi hạng mục, giá thương lượng); chỉ khi ĐÃ XUẤT HOÁ ĐƠN
  // thì con số mới đi ra chứng từ kế toán và không được đụng nữa.
  const daXuatHoaDon = sheets.some((s) => String((s as { invoiceNo?: string | null }).invoiceNo ?? "").trim() !== "");
  // Ai có quyền "gửi khách" (admin/account) sửa được mọi trạng thái; còn lại chỉ nháp/trả-lại (khớp canEdit server).
  const editable = isNew || (!daXuatHoaDon && canUpdate && (hasPerm("quote:send") || q.status === "draft" || q.status === "rejected"));
  // ── PHẠM VI "ACCOUNT PHỤ" ────────────────────────────────────────────────────────────────
  // `editable` ở trên là cổng CHUNG (hoá đơn / trạng thái / quyền). Phạm vi là lớp THỨ HAI, chỉ
  // áp cho người ĐƯỢC THÊM VÀO báo giá của người khác: chủ báo giá và quote:update:all luôn đủ
  // 4 vùng nên `suaMain`/`coScope` bằng đúng `editable` — màn hình của họ không đổi một pixel.
  // Đây là BẢN SAO của luật ở server (quoteScopesFor + updateQuote); server vẫn là nơi chốt, đây
  // chỉ để người dùng không gõ nửa tiếng rồi mới nhận 403.
  const laChu = isNew || q.createdById === me.id || hasPerm("quote:update:all");
  const phamVi: QuoteScope[] = laChu ? [...QUOTE_SCOPES] : ((q.members || []).find((m) => m.id === me.id)?.scopes ?? [...QUOTE_SCOPES]);
  const coScope = (c: QuoteScope) => editable && phamVi.includes(c);
  const suaMain = coScope("main");
  const laPhu = !laChu && !!(q.members || []).some((m) => m.id === me.id);
  // Bảng Hà Nội cấp báo giá. Mutate TẠI CHỖ như mọi state khác của editor (qRef giữ object).
  if (!Array.isArray(q.hnTables)) q.hnTables = [];
  const hnTables = q.hnTables as HnTable[];
  // 2026-10-06: không còn khoá CẢ PHẦN HN — hàng đã duyệt (và hàng chờ duyệt, với người không có quyền duyệt) khoá
  // RIÊNG trong lưới (HnTables `hangHnBiKhoa`, bản sao luật máy chủ reconcileTrangThaiHn).
  // Người duyệt phần HN — GIỮ QUYỀN CŨ: quote:hn:manage và không phải account phụ (máy chủ: reviewHn).
  const duyetHn = hasPerm("quote:hn:manage") && !laPhu;
  const coSuaGiDo = editable && phamVi.length > 0;
  const senderCo = companies.find((c) => c.id === q.companyId);
  if (senderCo?.address) q.fromAddress = senderCo.address;

  const back = async () => {
    if (dirtyRef.current) {
      if (!(await confirmModal("Rời khỏi mà chưa lưu?", "Bạn có thay đổi chưa lưu. Rời đi sẽ mất các thay đổi này.", { danger: true, confirmText: "Rời, bỏ thay đổi" }))) return;
      // L61: hộp treo sau khi đã rời báo giá này (Back của trình duyệt lúc hộp đang mở). Chạy tiếp là hạ cờ
      // bẩn DÙNG CHUNG, bắn editor:discard — editor ĐANG MỞ nghe và xoá bản nháp của nó — rồi kéo về #/list.
      if (!songRef.current) return;
      // app#14: hạ cờ toàn cục TRƯỚC khi đổi hash. Để nguyên thì handler hashchange của Shell hỏi LẠI
      // cùng câu; Hủy ở lần hai giữ editor lại với dirtyRef=false và bản nháp đã bị xoá — đóng tab là
      // mất im lặng (không beforeunload, pagehide không ghi nháp).
      (window as WinDirty).__editorDirty = false;
      window.dispatchEvent(new Event("editor:discard"));   // FE-12: bỏ thì xoá luôn bản nháp
    }
    location.hash = veDanhSach;
  };

  // ── field setters ──────────────────────────────────────────────────────────
  const setQ = (k: string, v: unknown) => { (q as Record<string, unknown>)[k] = v; mark(); };

  // ── sheet ops ──────────────────────────────────────────────────────────────
  const switchSheet = (i: number) => { q._activeSheet = i; redraw(); };
  // app#15: thêm / xoá trang / nạp Excel trong lúc PUT đang bay là ghi vào mảng `sheets` CŨ, rồi save()
  // thay qRef bằng bản máy chủ và hạ cờ bẩn → thay đổi biến mất mà vẫn báo "Đã lưu". Nút bị khoá theo
  // `saving`; chặn thêm trong mã qua `savingRef` và qRef đã bị thay (closure cũ sau một `await`).
  // L61: cả khi editor đã bị gỡ (trả lời hộp "Xóa sheet" treo sau khi rời trang) — mark() bật cờ toàn cục.
  const dangLuuHoacDaDoi = () => !songRef.current || savingRef.current || qRef.current !== q;
  const addSheet = () => {
    if (dangLuuHoacDaDoi()) return;
    // Sheet MỚI chọn sẵn mẫu đầu tiên theo thứ tự hiển thị (Không ngày → Banner → Có ngày), không theo thứ tự trong CSDL.
    const t = mauMacDinhMoi(templates, q.companyId);
    sheets.push({ _k: nextK(), templateId: t?.id, name: "", groupSubtotal: true, items: [], extraTables: [] });
    q._activeSheet = sheets.length - 1; mark(); redraw();
  };
  const removeSheet = async (i: number) => {
    if (sheets.length <= 1 || dangLuuHoacDaDoi()) return;
    // 2026-10-06: trang có hàng kế toán đã đánh dấu ĐÃ CHI (cờ của LỚP PHỦ, bảng Chi phí HCM / Phí KH) thì CHẶN trước
    // cả hộp hỏi — như xoá bảng nội bộ (removeTableFromList). Máy chủ vốn từ chối lần Lưu làm mất hàng đó (400
    // 'hang-da-chi'), nhưng trang đã xoá thì Ctrl+Z không cứu được: biết lúc Lưu là phải tải lại, mất phần chưa lưu khác.
    const daChi = soHangDaChiCuaTrang(sheets[i].extraTables);
    if (daChi > 0) { toast(loiXoaBangDaChi(daChi), "error"); return; }
    if (!(await confirmModal("Xóa sheet", `Xóa sheet "${sheets[i].name || "Sheet " + (i + 1)}"?`, { danger: true, confirmText: "Xóa" }))) return;
    if (!songRef.current) return;   // hộp treo sau khi đã rời báo giá này
    if (dangLuuHoacDaDoi()) { toast("Báo giá vừa được lưu trong lúc hỏi — chưa xoá sheet, hãy bấm xoá lại", "info"); return; }
    sheets.splice(i, 1);
    // L55/L5: xoá tab đứng TRƯỚC sheet đang mở thì lùi chỉ số theo (như removeTableFromList), không thì
    // màn nhảy sang sheet đứng sau và người dùng gõ tiếp vào sheet khác mà không biết.
    if (i < q._activeSheet) q._activeSheet--;
    else if (q._activeSheet >= sheets.length) q._activeSheet = sheets.length - 1;
    mark(); redraw();
  };

  // KÉO ĐỔI THỨ TỰ SHEET (chuột: kéo tab; bàn phím: Alt+←/→ trên tab). Sheet đang mở vẫn là sheet đang
  // mở — giữ theo ĐỐI TƯỢNG, không theo chỉ số. Lưới gắn theo `_k` của sheet nên không dựng lại, ngăn
  // Ctrl+Z vẫn là của đúng sheet đó. Thứ tự đi vào `order` khi Lưu; máy chủ ghép trạng thái mức sheet
  // theo `id` nên khách duyệt / hoá đơn / chữ ký đi theo sheet. Cờ `_danhLaiMaSheet` xin máy chủ đánh
  // lại mã sản xuất (_01, _02…) theo vị trí mới — máy chủ chỉ làm khi mã chưa dùng trên hoá đơn/nhân sự.
  const moveSheet = (from: number, to: number) => {
    if (!suaMain || dangLuuHoacDaDoi()) return false;
    if (from === to || from < 0 || to < 0 || from >= sheets.length || to >= sheets.length) return false;
    const dangMo = sheets[q._activeSheet];
    const [s] = sheets.splice(from, 1);
    sheets.splice(to, 0, s);
    q._activeSheet = Math.max(0, sheets.indexOf(dangMo));
    (q as { _danhLaiMaSheet?: boolean })._danhLaiMaSheet = true;
    mark(); redraw();
    return true;
  };
  // Vị trí thả: nửa trái tab = chèn TRƯỚC tab đó, nửa phải = chèn SAU. Trả chỉ số đích sau khi đã rút
  // tab đang kéo ra khỏi mảng (kéo từ trái sang phải thì mọi chỉ số phía sau lùi một).
  const viTriTha = (tu: number, i: number, truoc: boolean) => { let den = truoc ? i : i + 1; if (den > tu) den--; return den; };
  const truocNuaTab = (e: { clientX: number; currentTarget: HTMLElement }) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; };
  const keoDuoc = suaMain && sheets.length > 1 && !saving;

  // ── ĐỔI KHÁCH HÀNG (danh mục) ─────────────────────────────────────────────────
  // Chủ repo 2026-09-30: "trong báo giá cho chọn đổi khách hàng luôn nhé". Đổi khách là đổi CẢ khối "Bên nhận": tên, người liên
  // hệ, email, SĐT, địa chỉ lấy theo khách MỚI — kể cả ô mà khách mới để trống (để TRỐNG, không giữ email/SĐT của khách CŨ dưới tên
  // khách mới: báo giá gửi đi mang email của công ty khác nặng hơn nhiều một ô trống). Chưa lưu cho tới khi bấm Lưu, và các ô vẫn
  // sửa tay được ngay sau đó. Chọn lại ĐÚNG khách đang gắn thì không đổi gì (khỏi đè phần đã sửa tay).
  const chonKhach = (c: Customer) => {
    setKhOpen(false);
    if (dangLuuHoacDaDoi()) return;   // hộp chọn mở lúc PUT đang bay / editor đã gỡ: ghi vào `q` cũ là mất im lặng (app#15)
    if (Number(q.customerId) === c.id) { toast("Báo giá đã thuộc khách hàng này", "info"); return; }
    const chu = (v: unknown) => (typeof v === "string" ? v : "");
    const d = q as Record<string, unknown>;
    d.customerId = c.id; d.customerCode = c.code; d.customerName = c.name; d.customer = { code: c.code, name: c.name };
    d.toCompany = c.name || ""; d.toContact = chu(c.contactName); d.toEmail = chu(c.email); d.toPhone = chu(c.phone); d.toAddress = chu(c.address);
    setKhKey((k) => k + 1);
    mark(); redrawMeta();
    toast(`Đã đổi sang khách hàng ${c.code} — ${c.name}. Thông tin bên nhận đã điền theo khách mới; kiểm tra rồi bấm Lưu.`, "success");
  };

  // ── save ───────────────────────────────────────────────────────────────────
  // Trả `true` CHỈ khi bản đang soạn đã nằm trên máy chủ VÀ editor vẫn đứng ở báo giá này. Mọi
  // đường khác trả `false`: đang lưu dở, lỗi, 409 (kể cả khi người dùng bấm Hủy ở hộp xung đột — lúc
  // đó phần đang soạn vẫn CHƯA được lưu), và báo giá mới (hash đổi, editor sắp nạp lại từ đầu).
  // `luuTruocNeuCan` dựa vào giá trị này để quyết định có chốt tiếp hay không.
  const save = async (): Promise<boolean> => {
    if (saving) return false;
    // GRID-07: chốt ô ĐANG GÕ trước khi dựng payload (blur → commitCell ghi vào model), rồi khoá lưới
    // + ô meta suốt lúc chờ máy chủ (editable/disabled theo `saving`). Bản cũ để sửa tiếp trong lúc
    // PUT đang bay: phần gõ thêm không nằm trong payload, rồi qRef bị thay bằng bản máy chủ, cờ bẩn về
    // false, bản nháp bị xoá — mất im lặng, không lớp nào cứu được.
    const dangGo = document.activeElement as HTMLElement | null;
    if (dangGo && dangGo !== document.body && typeof dangGo.blur === "function") dangGo.blur();
    setSaving(true); savingRef.current = true;
    try {
      const payload: Record<string, unknown> = {
        ...q,
        sheets: sheets.map((s, i) => {
          const stpl = templates.find((t) => t.id === s.templateId);
          const sUsesDays = !!stpl?.layout?.hasDays, sUsesShifts = !!stpl?.layout?.hasShifts;
          return {
            // GỬI KÈM id sheet: lưu = server xoá-tạo-lại sheet, có id nó mới BÊ được trạng thái
            // mức sheet sang bản mới (khách duyệt sheet, chữ ký, số hoá đơn…). Giá trị vẫn do
            // server quyết — client chỉ dùng id để ghép.
            id: s.id, templateId: s.templateId, name: s.name, order: i + 1, groupSubtotal: !!s.groupSubtotal, showImages: !!s.showImages, hideGroupAmounts: !!s.hideGroupAmounts,
            discount: Math.max(0, Number(s.discount) || 0),   // Discount RIÊNG của sheet (server kẹp lại theo tổng sheet)
            items: (s.items || []).map((it, j) => { const o = { ...it, order: j + 1, days: sUsesDays ? it.days : null }; if (!sUsesShifts && o.shifts != null) o.shifts = null; delete (o as ItemK)._k; return o; }),
            // dọn days bảng nội bộ theo template TỪNG bảng (đối xứng lưới chính) → tổng nội bộ không phồng.
            // Đợt 4: CÙNG luật chọn mẫu với lưới (ExtraTables.tplOf = mauBangHn: thiếu templateId / mẫu không
            // còn thì mẫu đầu của công ty). Tra thẳng theo id thì bảng cũ thiếu mẫu mà mẫu dự phòng CÓ ngày bị
            // xoá days lúc Lưu — trong khi lưới đang hiện cột Số Ngày và nhân nó.
            extraTables: (Array.isArray(s.extraTables) ? s.extraTables : []).map((x) => {
              const xx = x as { templateId?: number; items?: ItemK[] } & Record<string, unknown>;
              const xMau = mauBangHn(xx, templates, q.companyId)?.layout;
              const xUsesDays = !!xMau?.hasDays, xUsesShifts = !!xMau?.hasShifts;
              return { ...xx, items: (xx.items || []).map((it) => { const o = { ...it, days: xUsesDays ? it.days : null }; if (!xUsesShifts && o.shifts != null) o.shifts = null; delete (o as ItemK)._k; return o; }) };
            }),
          };
        }),
      };
      // Bảng Hà Nội: dọn `_k` (khoá React nội bộ) y như hạng mục của lưới chính. Gửi kèm cả khi
      // rỗng — người dùng xoá hết bảng HN thì server phải ghi lại mảng rỗng, không phải bỏ qua.
      // L64 (đợt 3): bảng dùng mẫu KHÔNG ngày gửi days: null (dữ liệu lưu sạch; tổng máy chủ nay cũng theo mẫu) — bước này
      // trước đây làm ngay LÚC VẼ trong HnTables nên đổi mẫu qua lại là mất số Ngày. CHỈ khi phần HN sửa
      // được ở đây (đúng điều kiện bước dọn cũ): phần HN đã chốt thì máy chủ so NGUYÊN VĂN với CSDL
      // (chotHnTables) — dọn thêm là lệch, cả lần Lưu báo giá ăn 409.
      const hnSuaDuoc = coScope("hanoi");
      payload.hnTables = hnTables.map((x) => {
        const coNgay = !hnSuaDuoc || !!mauBangHn(x, templates, q.companyId)?.layout?.hasDays;
        const coCa = !hnSuaDuoc || !!mauBangHn(x, templates, q.companyId)?.layout?.hasShifts;   // cùng luật với Số Ngày
        return {
          ...x, _k: undefined,
          items: (x.items || []).map((it) => { const o = { ...it, days: coNgay ? it.days : null }; if (!coCa && o.shifts != null) o.shifts = null; delete (o as ItemK)._k; return o; }),
        };
      }).map((x) => { const o = { ...x }; delete (o as { _k?: number })._k; return o; });
      delete payload._new; delete payload._activeSheet;
      // Vừa kéo đổi thứ tự sheet → xin đánh lại mã sản xuất theo vị trí (máy chủ tự kiểm có an toàn không).
      const xinDanhLaiMa = (q as { _danhLaiMaSheet?: boolean })._danhLaiMaSheet === true && !isNew;
      delete payload._danhLaiMaSheet;
      if (xinDanhLaiMa) payload.danhLaiMaSheet = true;
      // Khóa lạc quan: gửi mốc updatedAt đã tải → server chặn ghi đè nếu người khác vừa lưu (409).
      // Sau khi lưu, q được refresh từ `saved` (bên dưới) nên base luôn mới cho lần lưu kế.
      payload.baseUpdatedAt = (q as { updatedAt?: string }).updatedAt;
      if (isNew) { delete payload.quoteNumber; delete payload.baseUpdatedAt; }
      const saved = isNew ? await api.createQuote(payload) : await api.updateQuote(q.id, payload);
      if (!songRef.current) {
        // L62: máy chủ trả lời SAU khi người dùng đã rời editor này ("Rời, bỏ thay đổi" lúc PUT/POST còn
        // bay). Chỉ dọn bản nháp của CHÍNH nó và báo đã lưu. Cờ `__editorDirty` giờ là của editor đang
        // mở, hash là trang người dùng đang đứng — đụng vào là tắt chặn rời trang của họ, hoặc kéo họ
        // sang báo giá vừa tạo mà họ đã chọn bỏ.
        // Đợt 5: khoá bản nháp DÙNG CHUNG cho mọi lần mở cùng báo giá — rời rồi mở lại ngay và gõ trước khi
        // PUT/POST này trả lời thì bản nháp ở khoá là của lần mở MỚI. Chỉ xoá bản ghi TRƯỚC lúc editor này gỡ.
        const khoa = khoaNhapRef.current;
        const nhap = khoa ? docBanNhap(khoa, meIdRef.current) : null;
        if (khoa && !(nhap && nhap.luuLuc > goLucRef.current)) xoaBanNhap(khoa);
        toast(isNew ? `Đã lưu báo giá mới${(saved as { quoteNumber?: string }).quoteNumber ? " " + (saved as { quoteNumber?: string }).quoteNumber : ""}` : "Đã lưu", "success");
        return false;
      }
      dirtyRef.current = false; (window as WinDirty).__editorDirty = false;
      // Lưu xong thì bản nháp cục bộ hết lý do tồn tại. Giữ lại là lần mở sau hỏi khôi phục một
      // thứ CŨ HƠN bản trên máy chủ — đúng kiểu "tính năng chống mất dữ liệu tự gây mất dữ liệu".
      if (hnNhapRef.current) { clearTimeout(hnNhapRef.current); hnNhapRef.current = null; }
      if (khoaNhapRef.current) xoaBanNhap(khoaNhapRef.current);
      toast("Đã lưu", "success");
      if (xinDanhLaiMa) {
        const ss = (saved as { sheets?: { codeNo?: number | null }[] }).sheets || [];
        if (ss.length > 1 && ss.some((sh, i) => sh.codeNo != null && sh.codeNo !== i + 1)) {
          toast("Đã đổi thứ tự sheet. Mã sản xuất (_01, _02…) được GIỮ NGUYÊN vì mã của báo giá này đã dùng trên hoá đơn / hồ sơ nhân sự.", "info");
        }
      }
      // chuyển sang chế độ sửa bản đã lưu (hash → #/quotes/:id) — F5/back resolve đúng.
      if (isNew) location.hash = "#/quotes/" + saved.id;
      else {
        vanTayMainRef.current = vanTayMain(saved);
        qRef.current = { ...saved, _activeSheet: ai } as QuoteFull; stampKeys(qRef.current, q, true); redraw();
        // MỐC của bản nháp phải đi theo bản máy chủ VỪA lưu. `baseNhapRef` chỉ được gán một lần
        // lúc nạp; không làm tươi ở đây thì mọi bản nháp ghi SAU lần Lưu đầu tiên đều mang
        // `baseUpdatedAt` CŨ, và điều kiện `nhapCu.baseUpdatedAt === baseNhapRef.current` ở đường
        // nạp không bao giờ đúng nữa → lần mở sau KHÔNG hỏi khôi phục.
        //
        // Đúng kịch bản phổ biến nhất: gõ 20 phút → bấm Lưu (nháp bị xoá, đúng thiết kế) → gõ tiếp
        // 40 phút → máy sập. Mở lại: máy chủ trả updatedAt MỚI, bản nháp mang mốc CŨ, không khớp,
        // 40 phút mất trắng. Lưới an toàn chỉ còn hiệu lực cho phiên chưa từng bấm Lưu.
        baseNhapRef.current = (saved as { updatedAt?: string }).updatedAt ?? null;
      }
      return !isNew;
    } catch (ex) {
      // Khóa lạc quan: server trả 409 khi NGƯỜI KHÁC vừa lưu báo giá này (baseUpdatedAt lệch) →
      // KHÔNG ghi đè ngầm. Hỏi rõ + cho TẢI LẠI bản mới (reload đảm bảo nạp đúng toàn bộ luồng load).
      // L62: editor đã bị gỡ (người dùng chọn "Rời, bỏ thay đổi" lúc đang lưu) → không hỏi hộp 409 trên
      // trang khác, không `location.reload()` trang đang đứng, không giữ lại phần họ đã chọn bỏ.
      if (!songRef.current) { toast(`Báo giá vừa rời chưa lưu được: ${errText(ex)}`, "error"); return false; }
      if (ex instanceof ApiError && ex.status === 409) {
        // GRID-08: giữ phần đang soạn vào khoá `…:xungdot` (đường nạp sẽ hỏi mở lại). Huỷ hẹn giờ ghi
        // nháp thường để nó không ghi đè gì sau đó.
        // app#12: ghi TRƯỚC khi hỏi, rồi chọn lời hộp theo KẾT QUẢ ghi. Báo giá lớn (~3.000 dòng trở lên
        // chạm trần 1MB), localStorage đầy hay bị chặn thì không ghi được byte nào — hứa "được GIỮ LẠI"
        // lúc đó là dẫn người dùng thẳng tới mất trắng khi tải lại.
        if (hnNhapRef.current) { clearTimeout(hnNhapRef.current); hnNhapRef.current = null; }
        const khoaXd = khoaNhapRef.current && qRef.current ? khoaNhapRef.current + ":xungdot" : null;
        // Đợt 4: khoá ':xungdot' CÒN một bản từ lần xung đột TRƯỚC — người dùng đã chọn GIỮ nó (hộp hứa "lần
        // mở sau sẽ hỏi lại"), hoặc chưa được hỏi vì đã khôi phục bản nháp thường. Máy chỉ giữ được MỘT bản:
        // ghi thẳng là đè im lặng phần soạn trước xung đột đầu. Hỏi; Hủy (mặc định của hộp danger) = giữ bản
        // cũ, phần đang soạn vẫn nằm trên màn hình và hộp dưới nói thật là nó KHÔNG được giữ.
        const xdCu = khoaXd ? docBanNhap(khoaXd, meIdRef.current) : null;
        let giuBanCu = false;
        if (xdCu) {
          giuBanCu = !(await confirmModal(
            "Đã có một bản giữ lại từ lần xung đột trước",
            `Lúc ${new Date(xdCu.luuLuc).toLocaleString("vi-VN")} bạn đã có một bản soạn được giữ lại sau lần xung đột trước (chưa mở lại). Máy này chỉ giữ được MỘT bản như vậy. Thay nó bằng phần bạn đang soạn bây giờ? Hủy thì bản cũ được giữ nguyên, còn phần đang soạn KHÔNG được giữ trên máy này.`,
            { danger: true, confirmText: "Thay bằng bản đang soạn" },
          ));
          if (!songRef.current) return false;   // hộp treo sau khi đã rời báo giá này — như dưới
        }
        const kq = khoaXd && !giuBanCu ? ghiBanNhap(khoaXd, qRef.current, baseNhapRef.current, meIdRef.current) : "khong-ghi-duoc";
        const giuDuoc = kq === "da-ghi" || kq === "da-ghi-bo-anh";
        const reload = await confirmModal(
          "Báo giá đã bị người khác sửa",
          giuDuoc
            ? `Một người khác vừa lưu báo giá này trong lúc bạn đang sửa. Tải lại để xem bản mới nhất — phần bạn đang soạn được GIỮ LẠI trên máy này${kq === "da-ghi-bo-anh" ? " (KHÔNG kèm ảnh trong các dòng)" : ""}, và sau khi tải lại bạn sẽ được hỏi có mở lại để chép / ghi đè không. Tải lại ngay?`
            : `Một người khác vừa lưu báo giá này trong lúc bạn đang sửa. Nếu tải lại bản mới nhất, thay đổi CHƯA LƯU của bạn sẽ mất (${giuBanCu ? "bạn đã chọn giữ bản cũ từ lần xung đột trước" : "báo giá quá lớn hoặc trình duyệt không cho giữ bản tạm trên máy"}) — hãy chép phần cần giữ trước. Tải lại ngay?`,
          { danger: true, confirmText: "Tải lại bản mới" }
        );
        // L62: hộp treo, trả lời sau khi đã rời báo giá này → đừng reload / hạ cờ của trang đang đứng.
        // Bản giữ lại (nếu ghi được) cứ để đó: lần mở lại báo giá này sẽ hỏi mở hay bỏ.
        if (!songRef.current) return false;
        if (reload) {
          dirtyRef.current = false; (window as WinDirty).__editorDirty = false; location.reload();
        } else if (khoaXd && giuDuoc) {
          // Hủy → giữ nguyên màn hình + thay đổi của bạn (chưa lưu) để bạn tự xem/chép rồi tải lại sau.
          // Bỏ bản giữ lại: để nó nằm đó thì lần mở sau bị hỏi "Mở bản của tôi" với một bản CŨ.
          xoaBanNhap(khoaXd);
        }
      } else {
        toast(errText(ex), "error");
      }
      return false;
    } finally { setSaving(false); savingRef.current = false; }
  };
  /* ── CÒN THAY ĐỔI CHƯA LƯU THÌ PHẢI LƯU TRƯỚC KHI CHỐT / KHÔNG CHỐT (FE-01) ─────────────────
     Máy chủ tính `convertedTotal` từ `QuoteSheet.subtotal` ĐÃ LƯU, còn hộp chốt lại cộng từ lưới ĐANG
     SOẠN. Sửa giá cuối rồi bấm chốt ngay (kịch bản rất tự nhiên) là người dùng xác nhận số X mà hệ
     thống ghi Y — một con số không sửa được, nuôi KPI doanh thu. Sau đó qRef bị thay bằng bản máy
     chủ: phần vừa sửa biến mất, ô meta (input không kiểm soát) vẫn HIỆN chữ mới trong khi model đã
     về giá trị cũ, và bản nháp cục bộ mang mốc cũ nên lần mở sau bị bỏ qua im lặng.
     Lưu trước thì con số trong hộp chốt chính là con số máy chủ sẽ ghi, và không còn gì để mất. */
  saveRef.current = coSuaGiDo ? save : null;
  const luuTruocNeuCan = async (viec: string): Promise<boolean> => {
    if (!dirtyRef.current) return true;
    const ok = await confirmModal(
      "Còn thay đổi chưa lưu",
      `Phải Lưu trước khi ${viec} — số ghi nhận lấy từ bản ĐÃ LƯU trên máy chủ, không phải từ phần đang soạn.`,
      { confirmText: "Lưu rồi tiếp tục" },
    );
    return ok && songRef.current && (await save());
  };
  const convert = async () => {
    // ── BÀY RA TỪNG TRANG TRƯỚC KHI CHỐT ────────────────────────────────────
    // "Khách chốt" áp cho CẢ báo giá và KHÔNG đảo lại được, trong khi ngay trên lưới có cặp nút
    // gần giống hệt chỉ áp cho MỘT trang. Và trước 2026-09-17, bấm chốt khi có trang khách đã TỪ
    // CHỐI vẫn ghi nhận doanh thu bằng tổng CẢ MỌI TRANG — cao hơn mức khách đồng ý.
    //
    // Hộp dưới hiện ba nhóm (đã duyệt · chưa có ý kiến · khách KHÔNG duyệt), cho duyệt hết nhóm
    // chưa có ý kiến, cho ĐỒNG Ý LẠI trang đang bị từ chối, và hiện SỐ TIỀN sẽ ghi nhận — cập nhật
    // ngay theo từng lựa chọn.
    if (!(await luuTruocNeuCan("chốt báo giá"))) return;
    // Đọc LẠI từ qRef: vừa Lưu xong thì qRef đã là bản máy chủ mới (id sheet mới, số đã lưu), còn
    // `q`/`sheets` của lượt render này vẫn trỏ vào object cũ. Giữ `as Sheet[]` — `q.sheets || []`
    // mất kiểu và mọi phép đọc trường bên dưới thành `unknown`.
    const q = qRef.current as QuoteFull & { _activeSheet: number };
    const sheets = q.sheets as Sheet[];
    const ai = q._activeSheet;
    if (!sheets.length) { toast("Báo giá chưa có trang nào", "error"); return; }
    const chuaLuu = sheets.filter((s) => !s.id).length;
    if (chuaLuu) {
      toast(`Còn ${chuaLuu} trang chưa lưu lần nào — bấm Lưu trước rồi chốt, nếu không ý kiến khách của các trang đó không ghi được`, "info");
      return;
    }
    const trangs = sheets.map((s, i) => ({
      id: s.id as number,
      // Nhãn lấy ĐÚNG như trên tab để người đọc đối chiếu được — cùng công thức với dòng
      // "Khách duyệt sheet …" ở trên lưới.
      ten: `${i + 1}. ${s.name || templates.find((t) => t.id === s.templateId)?.name || `Sheet ${i + 1}`}`,
      // `sheetTotals(...).net` = Cộng đã trừ Discount riêng của trang, khớp `QuoteSheet.subtotal`
      // mà máy chủ dùng để tính lại. Tính ở đây chỉ để HIỂN THỊ; máy chủ không nhận số này.
      // CÙNG công thức với `perSheet` ở dưới (dòng ~605) — hai chỗ tính khác nhau là hai con số
      // tiền khác nhau trên cùng một màn hình.
      net: M.sheetTotals(s, usesDaysOf(s.templateId), usesShiftsOf(s.templateId)).net,
      custStatus: (s.custStatus as string | null) ?? null,
    }));

    // CHIA HÓA ĐƠN NGAY TRONG HỘP CHỐT (chủ repo 2026-10-07): xem trước theo đúng thành tiền đang hiện (`net`).
    const chiaHD = { quote: baoGiaChoHoaDon(q, new Map(trangs.map((t) => [t.id, { subtotal: t.net }]))) };
    const doi = await modalChotBaoGia(q.quoteNumber || `#${q.id}`, trangs, Number(q.vatPercent) || 0, chiaHD);
    if (doi === null || !songRef.current) return;   // L61: hộp treo sau khi đã rời báo giá này

    try {
      // Ghi trạng thái từng trang TRƯỚC — máy chủ tính doanh thu từ `custStatus` THẬT trong CSDL,
      // không từ con số client gửi lên. Tuần tự chứ không song song: cùng một báo giá, và thứ tự
      // trong nhật ký audit phải đọc được.
      for (const d of doi) {
        const r = await api.sheetCustomerDecision(d.id, (d.status ?? "") as "approved" | "rejected" | "");
        const s = sheets.find((x) => x.id === d.id);
        if (s) { s.custStatus = r.custStatus; s.custStatusAt = r.custStatusAt; s.custNote = r.custNote; s.custStatusBy = r.custStatusBy; }
      }
      // Phép chia (nếu người dùng đổi) đi CÙNG lệnh chốt — máy chủ áp trong một transaction: chia lỗi thì không chốt.
      const u = doi.chiaHoaDon ? await api.markConverted(q.id, doi.chiaHoaDon) : await api.markConverted(q.id);
      vanTayMainRef.current = vanTayMain(u);
      qRef.current = { ...u, _activeSheet: ai } as QuoteFull;
      stampKeys(qRef.current, q);
      // Chốt ghi vào hàng Quote → updatedAt đổi. Mốc bản nháp phải theo, không thì bản nháp ghi sau
      // này mang mốc cũ và lần mở sau bị bỏ qua im lặng.
      baseNhapRef.current = (u as { updatedAt?: string }).updatedAt ?? null;
      const ghi = Number((u as { convertedTotal?: unknown }).convertedTotal ?? u.total);
      toast(`Đã chốt báo giá — ghi nhận ${Math.round(ghi).toLocaleString("vi-VN")} đ`, "success");
      redraw();
    } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); }
  };
  // CHIA HÓA ĐƠN SAU KHI CHỐT (chủ báo giá / admin — máy chủ cùng luật nút chốt). Lưu trước nếu còn sửa dở: phép chia
  // liệt kê id sheet ĐÃ LƯU, sheet chưa lưu (hoặc lưu xong đổi id) sẽ bị máy chủ trả 409.
  const moChiaHoaDon = async () => {
    if (!(await luuTruocNeuCan("chia hóa đơn"))) return;
    const cur = qRef.current as QuoteFull;
    if (((cur.sheets || []) as Sheet[]).some((s) => !s.id)) { toast("Còn trang chưa lưu — bấm Lưu trước rồi chia hóa đơn", "info"); return; }
    setChiaOpen(true);
  };
  // Vá kết quả vào bản đang mở (máy chủ không đổi Quote.updatedAt khi chia / làm lại — chỉ ghi QuoteSheet).
  const vaSheet = (ids: number[], p: (s: Record<string, unknown>) => void) => {
    for (const s of ((qRef.current as QuoteFull).sheets || []) as Record<string, unknown>[]) if (ids.includes(Number(s.id))) p(s);
    redraw();
  };
  const daChiaXong = (ds: GanSheet[]) => {
    for (const g of ds) vaSheet([g.sheetId], (s) => { s.invoiceGroup = g.group; s.invoiceHold = g.hold; });
  };
  // Làm lại hóa đơn xong: các sheet đó hết số HĐ → không còn sheet nào mang số thì báo giá hết khoá sửa (daXuatHoaDon).
  const daLamLai = (ids: number[]) => vaSheet(ids, (s) => { s.invoiceNo = null; s.invoiceDate = null; s.invoiceLink = null; });
  const lost = async () => {
    // markLost không đụng tiền, nhưng sau đó qRef bị thay bằng bản máy chủ → phần chưa lưu mất.
    if (!(await luuTruocNeuCan("đánh dấu không chốt"))) return;
    const q = qRef.current as QuoteFull & { _activeSheet: number };
    const ai = q._activeSheet;
    // L61: tiêu đề mang SỐ báo giá — hộp không tự đóng khi Back, nên phải tự nói nó hỏi cho báo giá nào.
    const reason = await promptModal(
      `Không chốt được CẢ báo giá ${q.quoteNumber || "#" + q.id}`,
      `Đánh dấu CẢ báo giá — tất cả ${(q.sheets || []).length} trang — là không chốt được. KHÔNG đảo lại được.

Lý do (không bắt buộc):`,
      { placeholder: "VD: Khách chọn nhà cung cấp khác, giá cao…" },
    );
    if (reason === null || !songRef.current) return;   // L61: markLost KHÔNG đảo lại được
    try { const u = await api.markLost(q.id, reason); vanTayMainRef.current = vanTayMain(u); qRef.current = { ...u, _activeSheet: ai } as QuoteFull; stampKeys(qRef.current, q); baseNhapRef.current = (u as { updatedAt?: string }).updatedAt ?? null; toast("Đã đánh dấu không chốt", "success"); redraw(); }
    catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); }
  };
  /* ── SAU KHI GIAO / DUYỆT / TRẢ PHẦN HÀ NỘI (FE-01 b) ─────────────────────────────────────
     Trước đây thay NGUYÊN qRef bằng bản máy chủ → mọi thay đổi chưa lưu trên lưới biến mất, y như
     lỗi của chốt. Nhưng ép Lưu ở đây là quá tay: assignHn/reviewHn (src/hnWorkflow.ts) chỉ ghi
     trạng thái HN + thành viên, KHÔNG đụng hnTables hay lưới.
     · Không có gì chưa lưu → thay nguyên như cũ (an toàn, và lấy luôn bảng HN mới nhất).
     · Đang có thay đổi → chỉ VÁ các trường HN. `updatedAt` + mốc bản nháp BẮT BUỘC đi theo, không
       thì lần Lưu sau nhận 409 (hộp 409 dẫn tới reload — lại mất dữ liệu).
       NGOẠI LỆ: bảng HN trên máy chủ khác bảng HN đang có ở đây (account vừa gửi giá sau lúc mở
       trang, hoặc chính mình đang sửa dở bảng HN) — khi đó KHÔNG đẩy mốc updatedAt, để khoá lạc
       quan vẫn chặn việc lượt Lưu kế tiếp đè bảng HN cũ lên phần account vừa gửi. */
  /** Thao tác trạng thái MỘT hàng HN từ cột Duyệt (chỉ người có quyền duyệt): duyệt / bỏ duyệt / trả lại — gọi máy chủ
   *  ngay rồi nạp lại trạng thái. Chạy trên bản ĐÃ LƯU, nên bảng HN còn sửa dở thì đòi Lưu trước. */
  const hanhDongHn = async (loai: ThaoTacHangHn, rids: string[]) => {
    const cur = qRef.current;
    if (!cur || hnXuLy || loai === "gui") return;
    if (hnCoThayDoi(cur.hnTables)) { toast("Bảng Hà Nội còn thay đổi chưa lưu — bấm Lưu trước rồi duyệt / trả", "info"); redraw(); return; }
    let note: string | undefined;
    if (loai === "tra") {
      const n = await promptModal("Trả lại hàng Hà Nội", "Lý do trả lại (Account sẽ thấy):", { placeholder: "VD: thiếu giá vật tư…" });
      if (n === null || !songRef.current) return;
      note = n;
    }
    setHnXuLy(true);
    try {
      await api.hnReview(cur.id, loai === "duyet" ? "approve" : loai === "tra" ? "reject" : "unapprove", note, rids);
      if (!songRef.current) return;
      toast(loai === "duyet" ? "Đã duyệt hàng" : loai === "tra" ? "Đã trả lại hàng" : "Đã bỏ duyệt hàng — hàng mở lại để sửa", "success");
      await napLaiSauHn();
    } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); redraw(); }
    finally { if (songRef.current) setHnXuLy(false); }
  };
  const napLaiSauHn = async () => {
    const cur = qRef.current as QuoteFull & { _activeSheet: number } | null;
    if (!cur) return;
    try {
      const u = await api.getQuote(cur.id);
      if (!dirtyRef.current) {
        vanTayMainRef.current = vanTayMain(u);
        qRef.current = { ...u, _activeSheet: cur._activeSheet } as QuoteFull; stampKeys(qRef.current, cur);
        baseNhapRef.current = (u as { updatedAt?: string }).updatedAt ?? null;
        redraw(); return;
      }
      // Đợt 4: bỏ MỌI khoá '_' (không chỉ `_k`) — xem boKhoaPhien. 2026-10-06: bỏ cả trường kế toán của hàng
      // (TRUONG_KE_TOAN) — kế toán vừa tích một hàng HN thì bản GET mang cờ mới, lưới đang soạn mang cờ lúc nạp, mà
      // đó không phải ai sửa bảng HN. Mọi trường khác (giá, công thức, rid, duyệt…) vẫn so đủ.
      const hangHn = (it: unknown) => { const r = boKhoaPhien(it); for (const k of TRUONG_KE_TOAN) delete r[k]; return r; };
      const vanTayHn = (ts: unknown) => JSON.stringify((Array.isArray(ts) ? ts : []).map((t) => ({ ...boKhoaPhien(t), items: ((t as { items?: unknown[] }).items || []).map(hangHn) })));
      // Duyệt từng hàng đổi TRẠNG THÁI hàng (không đổi nội dung, không bump updatedAt): gộp nó vào bảng đang soạn theo
      // rid để cột Duyệt / khoá hàng đúng ngay — rồi mới so, nên chỉ phần NỘI DUNG khác mới chặn nhận mốc mới.
      if (Array.isArray(cur.hnTables)) { gopTrangThaiHn(cur.hnTables as HnTable[], u.hnTables); hnDongBoRef.current++; }
      const giongHn = vanTayHn(cur.hnTables) === vanTayHn(u.hnTables);
      const rec = cur as Record<string, unknown>, moi = u as Record<string, unknown>;
      for (const k of ["hnStatus", "hnRejectNote", "hnAssigneeId", "hnSubmittedAt", "hnReviewedAt", "hnReviewerId", "members"]) if (k in moi) rec[k] = moi[k];
      // app#11: bảng HN giống CHƯA ĐỦ. Người khác lưu phần chính (máy chủ xoá-tạo-lại trang, hoặc sửa đầu
      // trang) trước lúc giao/duyệt HN thì mốc mới của `u` đã bao cả lượt lưu đó — nhận nó là vô hiệu
      // khoá lạc quan và lần Lưu kế ĐÈ IM LẶNG bản người kia (kèm mất trạng thái trang vì id cũ). Chỉ
      // nhận khi phần ngoài HN của `u` trùng bản máy chủ gần nhất trang này đã nạp/lưu; lệch thì giữ
      // mốc cũ → lần Lưu kế nhận 409 đúng (phần đang soạn được giữ qua khoá ":xungdot").
      const giongMain = vanTayMainRef.current != null && vanTayMainRef.current === vanTayMain(u);
      if (giongHn && giongMain) { rec.updatedAt = moi.updatedAt; baseNhapRef.current = (moi.updatedAt as string | undefined) ?? null; }
      redrawMeta();
    } catch { /* ignore */ }
  };
  // ── NẠP dữ liệu đọc từ file Excel vào lưới (chưa ghi DB — bấm Lưu mới ghi) ──────────────────
  const applyImport = (payload: ImportApplyPayload) => {
    // app#15: hộp nạp có thể chờ hộp xác nhận rủi ro (async) và giữ hàm này của lượt vẽ CŨ — nạp vào
    // mảng cũ sau khi Lưu đã thay qRef là mất im lặng.
    if (dangLuuHoacDaDoi()) { toast("Báo giá đang lưu / vừa lưu — mở lại hộp Nhập từ Excel rồi nạp lại", "info"); return; }
    let nAdd = 0, nSheet = 0, nNew = 0, nRemoved = 0, nBatNhom = 0;
    // Các sheet ĐẾN TỪ FILE, giữ ĐÚNG thứ tự trong file — dùng để sắp lại chỗ ở cuối hàm.
    const theoFile: Sheet[] = [];
    for (const p of payload.plans) {
      const stamped = p.items.map((it) => { const o = { ...it } as ItemK; o._k = nextK(); return o; });
      // File có nhiều sheet hơn báo giá → TẠO THÊM sheet, đặt tên đúng tên tab trong file.
      if (p.targetIndex === NEW_SHEET) {
        // Cờ "Hiện Thành Tiền nhóm": theo file, và TỰ BẬT khi hàng nạp có nhóm SL ≠ 1 — nhập Số Lượng nhóm mà tổng không
        // nhân hệ số là xuất Excel ra sai tiền (lib/khoaThanhTienNhom.coSauNhapExcel; hộp nhập tính đúng như vậy).
        const coMoi = coSauNhapExcel({ cheDo: "moi", coTheoFile: p.file.groupSubtotal }, stamped);
        if (coMoi.tuBat) nBatNhom++;
        const moi = {
          _k: nextK(), templateId: p.templateId ?? activeSheet.templateId,
          name: p.file.name, groupSubtotal: coMoi.co,
          discount: p.discount ?? 0,
          items: stamped, extraTables: [],
        } as Sheet;
        sheets.push(moi); theoFile.push(moi);
        nAdd += stamped.length; nSheet++; nNew++;
        continue;
      }
      const target = sheets[p.targetIndex];
      if (!target) continue;
      if (p.mode === "append") {
        target.items.push(...stamped);
        // Nối: cờ của sheet đích đứng nguyên — trừ khi bảng sau khi nối có nhóm SL ≠ 1 mà cờ đang tắt thì tự bật.
        const co = coSauNhapExcel({ cheDo: "noi", coCuaDich: target.groupSubtotal }, target.items);
        if (co.tuBat) { target.groupSubtotal = true; nBatNhom++; }
      } else {
        const coCu = !!target.groupSubtotal;
        target.items.splice(0, target.items.length, ...stamped);
        // Chế độ THAY = "sheet này CHÍNH LÀ sheet kia trong file" → lấy luôn TÊN theo file.
        // Không lấy thì sheet trắng của báo giá mới (tên rỗng) nuốt nội dung của một sheet trong
        // file mà vẫn hiện tên mẫu ("GN (không ngày)"), còn tên thật thì biến mất.
        if (p.file.name) target.name = p.file.name;
        // Dòng nhóm trong file có ghi Thành Tiền ⇒ báo giá đó bật "tổng tiền theo nhóm" → theo file. KHÔNG làm mất cờ BẬT
        // của sheet đang bật (file tắt thì sheet giữ bật), và tự bật khi hàng nạp còn nhóm SL ≠ 1.
        const co = coSauNhapExcel({ cheDo: "thay", coCuaDich: coCu, coTheoFile: p.file.groupSubtotal }, target.items);
        target.groupSubtotal = co.co;
        if (co.tuBat) nBatNhom++;
        // Discount đọc từ khối tổng của CHÍNH sheet đó trong file (chỉ chế độ Thay — xem modal).
        if (p.discount != null) target.discount = p.discount;
      }
      theoFile.push(target);
      nAdd += stamped.length; nSheet++;
    }
    for (const idx of [...(payload.removeTargetIndexes || [])].sort((a, b) => b - a)) {
      if (idx < 0 || idx >= sheets.length) continue;
      sheets.splice(idx, 1); nRemoved++;
    }
    // ── SẮP LẠI CHO ĐÚNG THỨ TỰ TRONG FILE ────────────────────────────────────────────────────
    // Sheet ĐANG CÓ bị nạp đè thì GIỮ NGUYÊN chỗ, sheet mới thì nối vào cuối — nên nếu file ghép
    // sheet thứ 3 vào chỗ trống sẵn có, nó nhảy lên đầu còn 1,2 tụt xuống sau. Cách chữa: lấy
    // đúng những chỗ mà các sheet đến-từ-file đang chiếm, rồi ghi lại chúng vào đó THEO THỨ TỰ
    // TRONG FILE. Sheet KHÔNG dính tới lượt nạp không xê dịch một ô nào.
    sapXepTheoFile(sheets, theoFile);
    if (!sheets.length) sheets.push({ _k: nextK(), templateId: activeSheet.templateId, name: "", groupSubtotal: true, items: [], extraTables: [] } as Sheet);
    // L5: xoá / sắp lại sheet khi nạp thì đi THEO sheet đang mở tới chỗ mới của nó; chỉ khi chính nó bị
    // xoá mới kẹp chỉ số (lưới gắn lại theo `_k` của sheet mới, không mang ngăn Ctrl+Z của sheet cũ).
    const conDo = sheets.indexOf(activeSheet);
    q._activeSheet = conDo >= 0 ? conDo : Math.max(0, Math.min(q._activeSheet, sheets.length - 1));
    // VAT là của CẢ báo giá; Discount đã đặt vào TỪNG sheet ở vòng lặp trên.
    if (payload.totals?.vatPercent != null) q.vatPercent = payload.totals.vatPercent;
    mark(); redraw();
    toast(`Đã nạp ${nAdd} dòng vào ${nSheet} sheet${nNew ? ` · thêm ${nNew} sheet` : ""}${nRemoved ? ` · xóa ${nRemoved} sheet` : ""}${nBatNhom ? ` · ${tbNhapTuBatNhom(nBatNhom)}` : ""} — kiểm tra lại rồi bấm Lưu`, "success");
  };

  // ── Ý KIẾN KHÁCH theo TỪNG SHEET (ghi ngay, KHÔNG đợi Lưu — giống Chốt/Không chốt) ──────────
  // KHÔNG chặn khi lưới còn thay đổi chưa lưu: ý kiến khách ghi thẳng vào DB theo sheet, và lúc
  // bấm Lưu server tự bê trạng thái này sang bản sheet mới (carrySheetState) → không mất gì.
  // Chỉ cần sheet đã tồn tại trong DB thì mới có chỗ để ghi.
  const decideSheet = async (status: "approved" | "rejected" | "") => {
    const s = activeSheet;
    if (!s.id) {
      toast("Sheet này chưa lưu lần nào — bấm Lưu xong mới ghi nhận được ý kiến khách", "info");
      return;
    }
    let note: string | undefined;
    if (status === "rejected") {
      const n = await promptModal("Khách không duyệt sheet này", "Lý do (không bắt buộc):", { placeholder: "VD: giá cao, đổi phương án, gộp sang sheet khác…" });
      if (n === null || !songRef.current) return;   // L61: hộp treo sau khi đã rời báo giá này
      note = n;
    }
    try {
      const r = await api.sheetCustomerDecision(s.id, status, note);
      s.custStatus = r.custStatus; s.custStatusAt = r.custStatusAt; s.custNote = r.custNote; s.custStatusBy = r.custStatusBy;
      toast(status === "approved" ? "Đã ghi: khách duyệt sheet này" : status === "rejected" ? "Đã ghi: khách không duyệt sheet này" : "Đã gỡ đánh dấu", "success");
      redraw();
    } catch (ex) { toast(errText(ex), "error"); }
  };

  const exportFile = async (ext: "xlsx" | "pdf") => {
    if (dangTai) return;
    if (dirtyRef.current && !(await confirmModal("Có thay đổi chưa lưu", "File tải về là BẢN ĐÃ LƯU gần nhất — KHÔNG gồm thay đổi vừa sửa. Hãy Lưu trước rồi tải lại.", { confirmText: "Vẫn tải bản cũ" }))) return;
    if (!songRef.current) return;
    // Xem web/src/lib/exportQuote.ts: đường đồng bộ trước, gặp 413 thì tự chuyển sang xuất nền.
    // Bản cũ dùng window.open nên KHÔNG BAO GIỜ thấy 413 — báo giá quá 20.000 dòng chỉ ra một tab
    // in JSON lỗi, dù báo giá 60.000 dòng là LƯU ĐƯỢC.
    setDangTai(ext);
    try { await xuatBaoGia(q.id, ext); } finally { setDangTai(null); }
  };

  // ── summary tổng báo giá (mọi sheet) ─────────────────────────────────────────
  // Mỗi sheet có khối riêng: Cộng → Discount → Tổng Cộng. Tổng báo giá cộng phần ĐÃ TRỪ của các
  // sheet rồi mới tính VAT — cùng luật với src/money.ts và file Excel xuất ra.
  const perSheet = sheets.map((s) => M.sheetTotals(s, usesDaysOf(s.templateId), usesShiftsOf(s.templateId)));
  const tt = M.quoteTotals(perSheet, q.vatPercent);
  const stt = perSheet[ai] ?? { gross: 0, discount: 0, net: 0 };   // khối tổng của sheet ĐANG MỞ
  const sheetVat = M.roundVnd(stt.net * (Number(q.vatPercent) || 0) / 100);
  // Bấm số ở khối tổng / bảng Tổng báo giá → hiện công thức tham chiếu ô + tô ô góp vào (components/CongThucTong). Chỉ
  // dựng closure ở đây; công thức chỉ được tính lúc bấm. Sơ đồ địa chỉ phải khớp đúng props của <GridTable> chính bên dưới.
  const xemTong = xemKhoiTong({ items: activeSheet.items, groupSubtotal: !!activeSheet.groupSubtotal, usesDays, usesShifts, numberSubs, diaChi: { giuChiTiet: addrDetail, usesDays, usesShifts, internalNote: true }, tong: stt, vatPct: Number(q.vatPercent) || 0, vat: sheetVat });
  const xemBang = xemBangTong({ cacSheet: sheets.map((s, i) => ({ ten: s.name || templates.find((x) => x.id === s.templateId)?.name || `Sheet ${i + 1}`, custStatus: s.custStatus, tong: perSheet[i] ?? { gross: 0, discount: 0, net: 0 } })), tt, vatPct: Number(q.vatPercent) || 0, sheetDangMo: ai });

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h1>{isNew ? "Tạo báo giá mới" : "Báo giá " + M.codeLabel(q)}{!isNew && <span className={`status ${q.status}`} style={{ marginLeft: 10 }}>{M.statusLabel(q.status)}</span>}{!isNew && M.laNhap(q) && <span className="muted" title="Mã dự án chỉ được cấp khi khách chốt — trước đó báo giá mang chữ NHÁP kèm số báo giá" style={{ marginLeft: 10, fontSize: 12, fontWeight: 400 }}>· mã dự án cấp khi khách chốt</span>}</h1>
        <button className="btn btn-quay-lai" onClick={back}>← Quay lại</button>
      </div>

      {othersEditing.length > 0 && (
        <div role="status" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", marginBottom: 12,
          background: "var(--warn-bg, #fff7e6)", border: "1px solid var(--warn-border, #ffd591)", borderRadius: "var(--radius-sm)", fontSize: 13 }}>
          <span aria-hidden>👤</span>
          <span><b>{othersEditing.map((u) => u.name).join(", ")}</b> đang mở báo giá này — cẩn thận tránh ghi đè lên nhau (lưu sau sẽ được cảnh báo).</span>
        </div>
      )}

      <div className="editor">
        <div className="meta-2col">
          <fieldset className="meta-col">
            <legend>Bên nhận · Khách hàng</legend>
            {/* Khách hàng TRONG DANH MỤC đang gắn với báo giá (mã KH) — đổi được ngay tại đây (chủ repo 2026-09-30). Cùng cổng
                `suaMain` với mọi ô của khối này: người chỉ được giao phần bảng nội bộ không đổi được khách (máy chủ cũng gỡ
                `customerId` khỏi payload của họ — FIELD_VUNG_MAIN). */}
            <div className="kh-chon">
              <span className="kh-chon-nhan">Mã khách hàng <span className="muted" style={{ fontSize: 11 }}>(danh mục)</span></span>
              <div className="kh-chon-hang">
                <div className={`kh-chon-gt${q.customerId ? "" : " chua"}`} title={q.customerId ? `${String(q.customerCode || "")} ${String(q.customerName || "")}`.trim() : undefined}>
                  {q.customerId
                    ? <><strong>{String(q.customerCode || `#${q.customerId}`)}</strong>{q.customerName ? <span> — {String(q.customerName)}</span> : null}</>
                    : "Chưa gắn khách hàng trong danh mục"}
                </div>
                {suaMain && <button type="button" className="btn btn-sm" disabled={saving} onClick={() => setKhOpen(true)}>{q.customerId ? "Đổi khách hàng" : "Chọn khách hàng"}</button>}
              </div>
            </div>
            <label>Tên khách hàng<input autoComplete="off" name="toCompany" key={`tc${khKey}`} defaultValue={q.toCompany || ""} placeholder="Tên công ty khách" disabled={!suaMain || saving} onInput={(e) => setQ("toCompany", (e.target as HTMLInputElement).value)} /></label>
            <label>Người liên hệ<input autoComplete="off" name="toContact" key={`tl${khKey}`} defaultValue={q.toContact || ""} placeholder="Người liên hệ phía KH" disabled={!suaMain || saving} onInput={(e) => setQ("toContact", (e.target as HTMLInputElement).value)} /></label>
            <label>Email<input autoComplete="off" name="toEmail" key={`te${khKey}`} type="email" defaultValue={q.toEmail || ""} placeholder="Email khách (hiện ở 'Kính gửi')" disabled={!suaMain || saving} onInput={(e) => setQ("toEmail", (e.target as HTMLInputElement).value)} /></label>
            <label>Điện thoại<input autoComplete="off" name="toPhone" key={`tp${khKey}`} defaultValue={q.toPhone || ""} placeholder="SĐT khách hàng" disabled={!suaMain || saving} onInput={(e) => setQ("toPhone", (e.target as HTMLInputElement).value)} /></label>
            <label>Địa chỉ<input autoComplete="off" name="toAddress" key={`ta${khKey}`} defaultValue={q.toAddress || ""} placeholder="Địa chỉ khách hàng" disabled={!suaMain || saving} onInput={(e) => setQ("toAddress", (e.target as HTMLInputElement).value)} /></label>
          </fieldset>
          <fieldset className="meta-col">
            <legend>Bên gửi · Công ty báo giá</legend>
            <label>Công ty <span className="muted" style={{ fontSize: 11 }}>(đã chọn lúc tạo)</span>
              <select autoComplete="off" name="companyId" value={q.companyId} disabled title="Công ty đã chọn khi tạo báo giá — không đổi ở đây">{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Người gửi<input autoComplete="off" name="fromContact" defaultValue={q.fromContact || ""} placeholder="Người phụ trách" disabled={!suaMain || saving} onInput={(e) => setQ("fromContact", (e.target as HTMLInputElement).value)} /></label>
            <label>Chức danh<input autoComplete="off" name="fromTitle" defaultValue={q.fromTitle || ""} placeholder="VD: Trưởng phòng KD" disabled={!suaMain || saving} onInput={(e) => setQ("fromTitle", (e.target as HTMLInputElement).value)} /></label>
            <label>Điện thoại<input autoComplete="off" name="fromPhone" defaultValue={q.fromPhone || ""} placeholder="SĐT người gửi" disabled={!suaMain || saving} onInput={(e) => setQ("fromPhone", (e.target as HTMLInputElement).value)} /></label>
            <label>Địa chỉ <span className="muted" style={{ fontSize: 11 }}>(tự theo công ty)</span><input autoComplete="off" name="fromAddress" value={q.fromAddress || ""} readOnly title="Tự lấy theo Công ty bên gửi" disabled={!suaMain || saving} /></label>
          </fieldset>
        </div>

        <div className="meta-row">
          <label>Số xuất Excel <span className="muted" style={{ fontSize: 11 }}>(GN…)</span><input name="quoteNumber" value={q.quoteNumber || ""} placeholder={isNew ? "Tự động cấp khi lưu" : ""} readOnly disabled={!suaMain || saving} /></label>
          <label>Ngày báo giá<input name="quoteDate" type="date" defaultValue={ngayChoO(q.quoteDate)} disabled={!suaMain || saving} onInput={(e) => { setQ("quoteDate", (e.target as HTMLInputElement).value); redrawMeta(); }} /></label>
          <label>Ngày thi công <span className="muted" style={{ fontSize: 11 }}>(nội bộ)</span><input name="executionDate" type="date" defaultValue={ngayChoO(q.executionDate)} disabled={!suaMain || saving} onInput={(e) => setQ("executionDate", (e.target as HTMLInputElement).value)} /></label>
          <label>VAT (%)<input name="vatPercent" type="number" step="0.1" defaultValue={q.vatPercent} disabled={!suaMain || saving} onInput={(e) => { setQ("vatPercent", Number((e.target as HTMLInputElement).value) || 0); redrawMeta(); }} /></label>
          {/* Giảm giá KHÔNG còn ở đây: nay là "Discount" RIÊNG của từng sheet, nằm ngay dưới lưới
              cạnh khối tổng của sheet đó — xem khối "Tổng sheet" bên dưới. */}
        </div>

        <div className="center-line">{M.vnDateText(q.quoteDate, q.city)}</div>
        <input autoComplete="off" name="title" className="title-input" defaultValue={q.title || ""} placeholder="Tên báo giá (chung cho mọi sheet)" disabled={!suaMain || saving} onInput={(e) => setQ("title", (e.target as HTMLInputElement).value)} />
        {/* Tiêu đề RÚT GỌN — chỉ dùng đặt tên file tải về, KHÔNG in vào Excel/PDF gửi khách. */}
        <div className="short-title-row">
          <span className="muted">Tiêu đề rút gọn</span>
          <input autoComplete="off" name="shortTitle" className="short-title-input" maxLength={120} defaultValue={(q.shortTitle as string) || ""} placeholder={q.title || "để trống → dùng tiêu đề chính"}
            disabled={!suaMain || saving} title="Dùng đặt tên file tải về: MãKH_TiêuĐềRútGọn_MMDD.xlsx"
            onInput={(e) => setQ("shortTitle", (e.target as HTMLInputElement).value)} />
        </div>
        {/* Dòng "(Số: …_01)" — mã sản xuất của TỪNG sheet — đã BỎ khỏi màn soạn theo yêu cầu chủ repo
            2026-09-30 ("bỏ cái id từng sheet đi không cần nữa"). Chỉ bỏ chỗ HIỆN: mã vẫn do máy chủ
            cấp và đánh lại theo vị trí (cờ danhLaiMaSheet), vẫn in trên tab Excel và vẫn là cột
            "Mã sản xuất" của trang Hoá đơn / Quản lý dự án — nơi mỗi dòng chính là một sheet.
            Số GN thì giữ (mờ): nó là khoá tra cứu thật của hệ thống (phân quyền tải file, webhook,
            nhật ký), bỏ hẳn thì lúc cần đối soát không tìm ra. */}
        {q.quoteNumber && <div className="quote-no-gn">{q.quoteNumber}</div>}
        <textarea name="greeting" className="greeting" rows={2} defaultValue={q.greeting || ""} disabled={!suaMain || saving} onInput={(e) => setQ("greeting", (e.target as HTMLTextAreaElement).value)} />

        {/* sheet tabs */}
        <div className="sheet-tabs">
          {sheets.map((s, i) => (
            // BÀN PHÍM: `aria-pressed` trên một <div> KHÔNG có role bị công nghệ hỗ trợ BỎ QUA, và
            // <div> thì không nhận focus. Nghĩa là người dùng chỉ bàn phím (hoặc dùng trình đọc màn
            // hình) KHÔNG chuyển được sheet — tab là thao tác cốt lõi của editor, không phải trang
            // trí. Thêm role + tabIndex + Enter/Space là đủ, không phải dựng lại component.
            <div key={s._k ?? i} role="button" tabIndex={0} data-sheet-tab={i} aria-pressed={i === ai}
              className={`sheet-tab ${i === ai ? "active" : ""}${keoDuoc ? " keo-duoc" : ""}${keoTuRef.current === i ? " dang-keo" : ""}${thaTai && thaTai.i === i ? (thaTai.truoc ? " tha-truoc" : " tha-sau") : ""}`}
              draggable={keoDuoc}
              title={keoDuoc ? "Kéo để đổi thứ tự sheet (bàn phím: Alt + ← / →)" : undefined}
              onClick={() => switchSheet(i)}
              onDragStart={(e) => {
                if (!keoDuoc) { e.preventDefault(); return; }
                keoTuRef.current = i;
                e.dataTransfer.effectAllowed = "move";
                try { e.dataTransfer.setData("text/plain", String(i)); } catch { /* Firefox cần setData mới cho kéo */ }
              }}
              onDragOver={(e) => {
                if (keoTuRef.current == null) return;   // kéo thứ khác (tệp, chữ) qua tab → không nhận
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const truoc = truocNuaTab(e);
                if (!thaTai || thaTai.i !== i || thaTai.truoc !== truoc) setThaTai({ i, truoc });
              }}
              onDrop={(e) => {
                const tu = keoTuRef.current;
                keoTuRef.current = null; setThaTai(null);
                if (tu == null) return;
                e.preventDefault();
                moveSheet(tu, viTriTha(tu, i, truocNuaTab(e)));
              }}
              onDragEnd={() => { keoTuRef.current = null; setThaTai(null); }}
              onKeyDown={(e) => {
                if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                  e.preventDefault();
                  const den = i + (e.key === "ArrowLeft" ? -1 : 1);
                  if (moveSheet(i, den)) requestAnimationFrame(() => (document.querySelector(`.sheet-tabs [data-sheet-tab="${den}"]`) as HTMLElement | null)?.focus());
                  return;
                }
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); switchSheet(i); }
              }}>
              <span>{sheets.length > 1 ? `${i + 1}. ` : ""}{s.name || templates.find((t) => t.id === s.templateId)?.name || "Sheet " + (i + 1)}</span>
              {/* Khách đã cho ý kiến sheet này → dấu ✓/✗ ngay trên tab để nhìn phát thấy */}
              {s.custStatus && (
                <span className={`cust-dot ${s.custStatus === "approved" ? "txt-ok" : "txt-danger"}`}
                  title={CUST_LABEL[s.custStatus]} aria-label={CUST_LABEL[s.custStatus]}>{CUST_DOT[s.custStatus]}</span>
              )}
              {/* <button> thật: tự vào được thứ tự Tab, tự nhận Enter/Space, và có tên đọc lên được
                  ("Xóa sheet 2") thay vì chỉ một dấu ✕ mà trình đọc màn hình không diễn giải nổi. */}
              {suaMain && sheets.length > 1 && (
                <button type="button" className="rm-tab" title="Xóa sheet" aria-label={`Xóa sheet ${i + 1}`} disabled={saving}
                  onClick={(e) => { e.stopPropagation(); removeSheet(i); }}
                  onKeyDown={(e) => e.stopPropagation()}>✕</button>
              )}
            </div>
          ))}
          {suaMain && <button className="btn btn-sm add-sheet" onClick={addSheet} disabled={saving}>+ Thêm sheet</button>}
        </div>

        <div className="sheet-meta" style={{ display: "flex", gap: 14, margin: "8px 0", alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ fontSize: 13 }}>Tên sheet: <input autoComplete="off" name="sheetName" value={activeSheet.name || ""} disabled={!suaMain || saving} onChange={(e) => { activeSheet.name = e.target.value; mark(); redrawMeta(); }} style={{ padding: "6px 10px", border: "1px solid var(--border-strong)", borderRadius: "var(--radius-sm)", background: "var(--surface)" }} /></label>
          <label style={{ fontSize: 13 }}>Template: <select name="templateId" value={activeSheet.templateId} disabled={!suaMain || saving} onChange={async (e) => {
            // L64: KHÔNG null hoá `days` ở đây. Chọn nhầm mẫu không ngày rồi chọn lại là mất sạch số Ngày
            // (lưới gắn lại theo mẫu nên Ctrl+Z không cứu). Mẫu không ngày thì tiền vốn không nhân ngày
            // (lineAmount/sheetTotals theo `usesDays`) và save() đã tự gửi `days: null`.
            const moi = Number(e.target.value);
            // SỐ CA (CINETOUR) → mẫu không có cột Số Ca: Thành tiền thôi nhân Số Ca, và Lưu thì Số Ca bị bỏ (máy chủ ép
            // null như Số Ngày). Đó là đổi TIỀN — hỏi trước khi có hàng mang Số Ca khác 1, không đổi im lặng. Giữ nguyên
            // số trong phiên như `days`: chọn lại mẫu CINETOUR trước khi Lưu là lấy lại.
            const soCa = demHangCoSoCa(activeSheet.items);
            if (usesShifts && !usesShiftsOf(moi) && soCa > 0) {
              const truoc = M.sheetTotals(activeSheet, usesDays, true).net, sau = M.sheetTotals(activeSheet, usesDaysOf(moi), false).net;
              const tenMoi = templates.find((t) => t.id === moi)?.name || "mới";
              const dongY = await confirmModal("Đổi sang mẫu không có cột Số Ca?",
                `Mẫu "${tenMoi}" không có cột SỐ CA: ${soCa} hạng mục đang có Số Ca khác 1 sẽ KHÔNG còn được nhân Số Ca — Tổng sheet đổi từ ${M.fmtMoney(truoc)} thành ${M.fmtMoney(sau)}. ` +
                "Số Ca vẫn giữ trong phiên này (chọn lại mẫu CINETOUR trước khi Lưu là lấy lại); Lưu với mẫu mới thì Số Ca bị bỏ.",
                { danger: true, confirmText: "Đổi mẫu" });
              if (!dongY || qRef.current !== q || !songRef.current) { redraw(); return; }
            }
            activeSheet.templateId = moi; mark(); redraw();
          }}>{sapMauHienThi(templates.filter((t) => t.companyId === q.companyId)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          {/* Nạp file Excel khách gửi lại — khỏi gõ tay/copy-paste; xem trước rồi mới nạp vào lưới. */}
          {suaMain && (
            <button type="button" className="btn btn-sm" title="Nạp hạng mục từ file Excel (bản khách đã sửa hoặc file ngoài)"
              disabled={saving} onClick={() => setImportOpen(true)}>⬆ Nhập từ Excel</button>
          )}
        </div>

        {/* Ý KIẾN KHÁCH cho RIÊNG sheet đang mở — khách duyệt sheet này, sheet kia chưa duyệt vẫn theo dõi được */}
        {!isNew && (
          <div className="cust-decide" style={{ margin: "2px 0 10px" }}>
            {/* Nhãn tên sheet lấy ĐÚNG như trên tab (tên tự đặt → tên mẫu → "Sheet N") để khỏi
                lệch nhau: tab ghi "CLF (không ngày)" mà dòng này lại ghi "Sheet 1" thì rối. */}
            <span className="muted" style={{ fontSize: 13 }}>
              Khách duyệt sheet “{activeSheet.name || templates.find((t) => t.id === activeSheet.templateId)?.name || `Sheet ${ai + 1}`}”:
            </span>
            <span className={`cust-chip ${activeSheet.custStatus || ""}`}>
              {activeSheet.custStatus ? CUST_LABEL[activeSheet.custStatus] : "Chưa có ý kiến"}
            </span>
            {activeSheet.custStatusAt && (
              <span className="muted" style={{ fontSize: 12 }}>
                {M.fmtDate(activeSheet.custStatusAt)}{activeSheet.custStatusBy?.displayName ? ` · ${activeSheet.custStatusBy.displayName} ghi nhận` : ""}
              </span>
            )}
            {activeSheet.custNote && <span className="muted" style={{ fontSize: 12 }}>· lý do: {activeSheet.custNote}</span>}
            {/* Đã có số HĐ → máy chủ khoá ý kiến khách (409), cùng mốc khoá với sửa giá — soát chéo money#1. */}
            {hasPerm("quote:send") && daXuatHoaDon && <span className="muted" style={{ fontSize: 12 }}>· đã xuất hoá đơn — không đổi ý kiến khách được</span>}
            {hasPerm("quote:send") && !daXuatHoaDon && (
              <>
                {activeSheet.custStatus !== "approved" && <button type="button" className="btn btn-sm" disabled={saving} onClick={() => decideSheet("approved")}>✓ Khách duyệt</button>}
                {activeSheet.custStatus !== "rejected" && <button type="button" className="btn btn-sm" disabled={saving} onClick={() => decideSheet("rejected")}>✗ Không duyệt</button>}
                {activeSheet.custStatus && <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => decideSheet("")}>Gỡ đánh dấu</button>}
              </>
            )}
          </div>
        )}

        {/* key theo DANH TÍNH sheet (`_k`), không theo chỉ số: xoá sheet đang mở hay một tab đứng trước
            nó mà giữ instance cũ là giữ luôn ngăn Ctrl+Z của sheet khác — `restore()` chép ảnh chụp
            đó đè lên items của sheet đang hiện (L53/L0). Đổi mẫu vẫn gắn lại như trước. */}
        {/* `data-luoi-chinh`: khối tổng bên dưới tìm ô Thành tiền để tô khi bấm xem công thức Tổng sheet (CongThucTong). */}
        <div data-luoi-chinh="">
        <GridTable key={`main-${activeSheet.templateId}-${activeSheet._k}`} items={activeSheet.items as ItemK[]} fxBar dataVersion={gridVerRef.current}
          dock={oDock}
          anThanhThem={luoiDangLam.id !== "chinh"}
          onDangDung={() => datDangLam("chinh", "Báo giá chính")}
          clfTheme={!!tpl?.code?.startsWith("clofull")}
          usesDays={usesDays} usesShifts={usesShifts} showDetail={showDetail} addrDetail={addrDetail} numberSubs={numberSubs} editable={suaMain && !saving} internalNote
          groupSubtotal={!!activeSheet.groupSubtotal} onGroupSubtotal={(v) => { activeSheet.groupSubtotal = v; mark(); redraw(); }}
          showImages={!!activeSheet.showImages} onShowImages={(v) => { activeSheet.showImages = v; mark(); redraw(); }}
          hideGroupAmounts={!!activeSheet.hideGroupAmounts} onHideGroupAmounts={(v) => { activeSheet.hideGroupAmounts = v; mark(); redraw(); }}
          sheetTotalLine={false}
          onChange={() => { mark(); redraw(); }} />
        </div>

        {/* KHỐI TỔNG CỦA SHEET ĐANG MỞ — đúng những hàng in ra file Excel của chính sheet này:
            Cộng → Discount → Tổng Cộng → VAT(Tổng Cộng) → Thành Tiền.
            Discount là của RIÊNG sheet; sửa ở đây chỉ đổi sheet này, sheet khác không đụng tới. */}
        <table className="sheet-total-box">
          <tbody>
            <tr>
              <td>{stt.discount > 0 ? "Cộng" : "Tổng sheet"}</td>
              <td><OCongThuc nhan={stt.discount > 0 ? "Cộng" : "Tổng sheet"} ma="cong" giaTri={stt.gross} tinh={xemTong.cong} /></td>
            </tr>
            <tr>
              <td>
                Discount
                {/* Ô TIỀN: gom dấu chấm nghìn NGAY LÚC GÕ (M.liveFormat) như mọi ô tiền trong lưới —
                    "3000000" trần rất dễ đọc nhầm một số 0. Giữ caret theo SỐ CHỮ SỐ bên trái, nếu
                    không thì mỗi lần chèn dấu chấm con trỏ nhảy về cuối.
                    `key` phải theo DANH TÍNH sheet (`_k`), KHÔNG theo chỉ số `ai`: input này không
                    kiểm soát (defaultValue chỉ đọc lúc mount), nên xoá sheet đang mở — chỉ số giữ
                    nguyên mà sheet dưới nó trượt lên — sẽ để lại ô mang số của sheet VỪA BỊ XOÁ. */}
                {suaMain
                  // L54: `_k` nay được đóng cho MỌI sheet (stampKeys, addSheet); trước đó sheet nạp từ
                  // máy chủ không có nên key rơi về `ai` và ô giữ số của sheet vừa xoá.
                  ? <input name="discount" key={`disc-${activeSheet._k}`} type="text" inputMode="numeric" className="sheet-discount-input" disabled={saving}
                      aria-label="Discount trừ vào sheet này (VNĐ)" title="Trừ THẲNG vào sheet này, TRƯỚC khi tính VAT"
                      defaultValue={M.fmtMoney(Number(activeSheet.discount) || 0)}
                      onInput={(e) => {
                        const el = e.target as HTMLInputElement;
                        const raw = el.value;
                        const truoc = el.selectionStart ?? raw.length;
                        // Discount luôn ≥ 0. `liveFormat` GIỮ dấu trừ, nên không cắt ở đây thì ô
                        // hiện "-3.000.000" trong khi giá trị lưu là 0 — người dùng tưởng đã giảm giá.
                        const formatted = M.liveFormat(raw).replace(/^-/, "");
                        el.value = formatted;
                        // Con trỏ tính TỪ CUỐI (conTroSauDinhDang) — bản đếm chữ số từ đầu đặt con trỏ trước dấu phẩy.
                        const pos = M.conTroSauDinhDang(raw.replace(/^-/, ""), Math.max(0, truoc - (raw.startsWith("-") ? 1 : 0)), formatted);
                        try { el.setSelectionRange(pos, pos); } catch { /* */ }
                        activeSheet.discount = Math.max(0, M.parseVN(formatted));
                        mark(); redrawMeta();
                      }} />
                  : null}
              </td>
              <td>{stt.discount > 0
                ? <OCongThuc nhan="Discount" ma="discount" giaTri={stt.discount} tienTo="-" tinh={xemTong.discount} />
                : <span className="muted">—</span>}</td>
            </tr>
            {stt.discount > 0 && (
              <tr><td>Tổng cộng</td><td><OCongThuc nhan="Tổng cộng sheet" ma="tong-cong" giaTri={stt.net} tinh={xemTong.tongCong} /></td></tr>
            )}
            <tr><td>VAT ({Number(q.vatPercent) || 0}%)</td><td><OCongThuc nhan="VAT sheet" ma="vat" giaTri={sheetVat} tinh={xemTong.vat} /></td></tr>
            <tr><td><strong>Thành tiền</strong></td><td><OCongThuc nhan="Thành tiền sheet" giaTri={stt.net + sheetVat} nguy tinh={xemTong.thanhTien} /></td></tr>
          </tbody>
        </table>

        {/* L56: Discount (ở trên), Hiện tổng, Ghi chú khoá theo `saving` cùng khuôn GRID-07 — sửa lúc PUT
            đang bay là ghi vào qRef CŨ, rồi bản máy chủ thay vào, cờ bẩn tắt, ô vẫn hiện chữ mới. */}
        {suaMain && (
          <label className="toggle-totals" style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "16px 0 6px", fontSize: 13.5, cursor: "pointer" }}>
            <input name="showTotals" type="checkbox" defaultChecked={q.showTotals !== false} disabled={saving} onChange={(e) => { setQ("showTotals", e.target.checked); redraw(); }} />
            <span>Hiển thị bảng <strong>Tổng cộng / VAT / Thành tiền</strong> (cả màn hình lẫn Excel/PDF)</span>
          </label>
        )}
        {suaMain ? (
          <>
            <div className="muted" style={{ margin: "4px 0 6px", fontSize: 12.5 }}>Mẹo: <strong>Discount</strong> ở khối tổng ngay trên là của <strong>riêng sheet đang mở</strong> — trừ trước khi tính VAT, và in ra đúng như vậy trong Excel/PDF. Muốn giảm giá cho <strong>một hạng mục</strong> thì vẫn thêm hàng với <strong>số tiền âm</strong> ở Đơn giá.</div>
            <label className="toggle-totals" style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "8px 0 4px", fontSize: 13.5, cursor: "pointer" }}>
              <input name="coGhiChu" type="checkbox" defaultChecked={!!q.notes} disabled={saving} onChange={(e) => {
                if (e.target.checked) { if (!(q.notes || "").trim()) { setQ("notes", DEFAULT_NOTE); if (noteInputRef.current) noteInputRef.current.value = DEFAULT_NOTE; } if (noteWrapRef.current) noteWrapRef.current.style.display = ""; noteInputRef.current?.focus(); }
                else { setQ("notes", ""); if (noteInputRef.current) noteInputRef.current.value = ""; if (noteWrapRef.current) noteWrapRef.current.style.display = "none"; }
              }} />
              <span>Thêm <strong>Ghi chú</strong> cuối báo giá (in vào file Excel/PDF)</span>
            </label>
            <div ref={noteWrapRef} style={{ display: q.notes ? "" : "none", margin: "0 0 10px" }}>
              <textarea name="notes" ref={noteInputRef} rows={2} defaultValue={q.notes || ""} disabled={saving} placeholder="VD: Tất cả các hạng mục trên là thuê, Gia Nguyễn thu hồi toàn bộ sau khi tháo dỡ" style={{ width: "100%", boxSizing: "border-box", padding: 8, border: "1px solid var(--border,#ccc)", borderRadius: 6, font: "inherit", resize: "vertical" }} onInput={(e) => setQ("notes", (e.target as HTMLTextAreaElement).value)} />
            </div>
          </>
        ) : (q.notes ? <div className="muted" style={{ margin: "8px 0" }}><strong>Ghi chú:</strong> {q.notes}</div> : null)}

        {q.showTotals !== false && (
          <div className="quote-summary">
            {/* Lề trên 0: hộp .quote-summary đã có đệm 16px — lề 18px cũ cộng vào thành chữ cách mép trên 35px, gấp đôi mép trái. */}
            <h3 style={{ margin: "0 0 6px" }}>Tổng báo giá ({sheets.length} sheet)</h3>
            {/* clf-theme: cùng quy tắc với sheet "Tổng Báo Giá" của tệp Excel (src/excel.ts `isClf`) —
                có MỘT sheet Colorfull là cả bảng theo màu Colorfull. */}
            <table className={`summary-table${sheets.some((s) => templates.find((x) => x.id === s.templateId)?.code?.startsWith("clofull")) ? " clf-theme" : ""}`}>
              {/* Cột "Tổng (VNĐ)" của mỗi sheet là số ĐÃ TRỪ Discount — đúng con số sheet đó đóng
                  góp vào báo giá, và đúng dòng "Tổng Cộng" trong khối tổng của chính sheet đó lẫn
                  trên tab Excel của nó. Ở đây CỐ Ý không nhắc lại Discount: khoản giảm đã nằm
                  trong con số từng dòng rồi, đưa lại lên đây chỉ khiến người đọc tưởng trừ hai lần. */}
              <thead><tr><th scope="col">STT</th><th scope="col">Sheet</th><th scope="col">Khách duyệt</th><th scope="col" style={{ textAlign: "right" }}>Tổng (VNĐ)</th></tr></thead>
              <tbody>
                {sheets.map((s, i) => { const t = templates.find((x) => x.id === s.templateId); const st = perSheet[i] ?? { gross: 0, discount: 0, net: 0 }; const name = s.name || t?.name || `Sheet ${i + 1}`; return <tr key={s._k ?? i}><td style={{ textAlign: "center" }}>{i + 1}</td><td>{name}</td><td>{s.custStatus ? <span className={`cust-chip ${s.custStatus}`}>{CUST_LABEL[s.custStatus]}</span> : <span className="muted">—</span>}</td><td style={{ textAlign: "right" }}><OCongThuc nhan={`Tổng sheet ${name}`} ma={`bg-sheet-${i}`} giaTri={st.net} tinh={xemBang.sheet(i)} /></td></tr>; })}
              </tbody>
              <tfoot>
                {/* Chỉ cộng các sheet KHÁCH ĐÃ DUYỆT — báo giá nhiều sheet hay chốt từng phần. */}
                {sheets.some((s) => s.custStatus === "approved") && (
                  <tr><td colSpan={3}>Tổng phần khách đã duyệt</td><td style={{ textAlign: "right" }}>
                    <OCongThuc nhan="Tổng phần khách đã duyệt" giaTri={sheets.reduce((acc, s, i) => (s.custStatus === "approved" ? acc + (perSheet[i]?.net ?? 0) : acc), 0)} tinh={xemBang.daDuyet} />
                  </td></tr>
                )}
                <tr><td colSpan={3}>Tổng cộng</td><td style={{ textAlign: "right" }}><OCongThuc nhan="Tổng cộng" ma="bg-tong-cong" giaTri={tt.subtotal} tinh={xemBang.tongCong} /></td></tr>
                <tr><td colSpan={3}>VAT ({Number(q.vatPercent) || 0}%)</td><td style={{ textAlign: "right" }}><OCongThuc nhan="VAT" ma="bg-vat" giaTri={tt.vat} tinh={xemBang.vat} /></td></tr>
                <tr><td colSpan={3}><strong>Thành tiền</strong></td><td style={{ textAlign: "right" }}><OCongThuc nhan="Thành tiền" giaTri={tt.total} nguy tinh={xemBang.thanhTien} /></td></tr>
              </tfoot>
            </table>
          </div>
        )}

        <ExtraTables key={`extra-sheet-${activeSheet._k}`} sheet={activeSheet as Parameters<typeof ExtraTables>[0]["sheet"]} templates={templates} companyId={q.companyId} editable={coSuaGiDo && !saving} editableCat={(cat) => phamVi.includes(cat as QuoteScope)} canApprove={hasPerm("quote:internal:approve")} moCotNoiBo={!laPhu || hasPerm("quote:internal:approve")} onMarkDirty={mark} thanhChung={{ dock: oDock, dangLam: luoiDangLam.id, datDangLam }} daChi={daChi?.sheet} vatPercent={Number(q.vatPercent) || 0} />

        {/* BÁO GIÁ HÀ NỘI — cấp BÁO GIÁ, không thuộc trang nào (Quote.hnTables, từ 2026-09-15).
            Cùng một component với màn của account Hà Nội: hai bên phải thấy ĐÚNG một thứ.
            Khoá khi phần HN đã gửi duyệt/đã duyệt và người đang mở không phải người duyệt —
            mirror chốt `chotHnTables` ở server, để không ai gõ xong mới nhận 409. */}
        {/* MỘT KHỐI, KHÔNG BA MẢNH RỜI. Trước đây ba thứ cùng nói về phần Hà Nội nằm rải rác và bị
            khối "Bảng nội bộ" chen vào giữa: thẻ giao việc ở TRÊN, khối sheet ở DƯỚI, dòng báo khoá
            ở dưới nữa. Người dùng hỏi thẳng: "Account đang làm sao không nằm cùng với hà nội luôn
            đi". Nay trạng thái nằm trên TIÊU ĐỀ (liếc thấy cả khi khối đang đóng), còn giao việc /
            duyệt / trả lại nằm trong THÂN (hành động thì mở ra mới làm). */}
        <HnTables tables={hnTables} templates={templates} companyId={q.companyId} daChi={daChi?.hn} vatPercent={Number(q.vatPercent) || 0}
          editable={coScope("hanoi") && !saving}
          canApprove={duyetHn} onMarkDirty={mark}
          cheDo="chu" moCotNoiBo={hasPerm("quote:hn:manage") && !laPhu}
          onHanhDong={!isNew && duyetHn ? hanhDongHn : undefined}
          dangXuLy={hnXuLy || saving} dongBo={hnDongBoRef.current}
          thanhChung={{ dock: oDock, dangLam: luoiDangLam.id, datDangLam }}
          /* Account vừa gửi mà khối đóng thì việc chờ duyệt nằm khuất — mở sẵn cho quản lý thấy. */
          moMacDinh={q.hnStatus === "submitted" && (hasPerm("quote:hn:manage") || duyetHn)}
          phuHieu={!isNew && (hasPerm("quote:hn:manage") || duyetHn) ? <HnTrangThai st={q.hnStatus} /> : undefined}
          dieuKhien={
            <>
              {!isNew && (hasPerm("quote:hn:manage") || duyetHn) && (
                <HnManagerPanel quoteId={q.id} hnStatus={q.hnStatus} hnRejectNote={(q as Record<string, unknown>).hnRejectNote as string | undefined}
                  onReload={napLaiSauHn} giaoDuoc={hasPerm("quote:hn:manage")}
                  duyetDuoc={duyetHn} soCho={ridTheoTrangThai(hnTables, ["cho-duyet"]).length}
                  chanNeuChuaLuu={() => { if (!hnCoThayDoi(hnTables)) return false; toast("Bảng Hà Nội còn thay đổi chưa lưu — bấm Lưu trước rồi duyệt / trả", "info"); return true; }} />
              )}
              {ridTheoTrangThai(hnTables, ["da-duyet"]).length > 0 && <div className="khoi-sheet-note muted">Hàng Hà Nội ĐÃ DUYỆT bị khoá (không sửa / xoá được) — người có quyền duyệt bỏ tích Duyệt của hàng đó để mở lại.</div>}
            </>
          } />

        <div className="actions" ref={ganThanhDay}>
          {/* Nhãn NẰM TRONG thanh, không phải chú thích bên cạnh: nó là thứ cho biết nút "+ Thêm
              hàng" ngay kế bên sẽ rơi vào bảng nào. */}
          {/* ── CÂU CHỮ PHẢI CHO THẤY NÓ CHỈ CHI PHỐI NHÓM NÚT THÊM ──────────────────────────
              Bản đầu viết "Đang sửa: <bảng>". Nhãn ấy đứng CÙNG thanh với nút Lưu nên đọc ra như
              thể Lưu cũng chỉ lưu mỗi bảng đó — người dùng hỏi thẳng: "nút lưu có cùng với thanh
              mấy cái kia luôn không vậy". Sự thật ngược lại: `save()` gói CẢ báo giá, `extraTables`
              của từng sheet và `hnTables` vào MỘT payload, một cú bấm là một PUT ghi hết.
              "Thêm vào: <bảng>" đọc liền mạch với "+ Thêm hàng" ngay kế bên, không còn chỗ hiểu lệch. */}
          <span className="dock-nhan" title={`Các nút thêm bên cạnh sẽ thêm vào: ${luoiDangLam.nhan}. Nút Lưu thì lưu TOÀN BỘ báo giá.`}>
            {/* "Thêm vào:" ẩn ở màn hẹp — tên bảng mới là thông tin, chữ dẫn chỉ là chữ dẫn. */}
            <span className="dock-nhan-dan">Thêm vào: </span>
            <strong>{luoiDangLam.nhan}</strong>
          </span>
          <div className="dock-slot" ref={setODock} />
          {coSuaGiDo && <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? "Đang lưu…" : "Lưu"}</button>}
          {/* Chốt/huỷ deal là trạng thái TERMINAL không đảo lại được và rơi vào KPI của chủ báo
              giá → account phụ không thấy hai nút này (server cũng 403, xem markConverted/markLost). */}
          {/* ── NHÃN PHẢI NÓI RÕ PHẠM VI ─────────────────────────────────────────
              Ngay phía trên lưới có cặp nút "✓ Khách duyệt / ✗ Không duyệt" cho RIÊNG sheet đang
              mở, kèm nhãn ghi rõ tên sheet. Cặp nút dưới đây áp cho CẢ BÁO GIÁ (mọi sheet) và
              KHÔNG ĐẢO LẠI ĐƯỢC (server trả 400 "Báo giá đã chốt / không chốt rồi").
              Trước đây hai cặp chỉ khác nhau ở một chữ — "duyệt" và "chốt" — cùng bắt đầu bằng
              "Khách", cùng ✓ xanh / ✗ đỏ, cách nhau một màn hình cuộn. Người dùng vừa duyệt xong
              sheet "Banner" rất dễ bấm tiếp nút dưới mà tưởng vẫn đang thao tác trên sheet đó —
              và đó là một thao tác KHÔNG lùi được. */}
          {!isNew && !laPhu && !["converted", "lost"].includes(q.status) && hasPerm("quote:send") && (
            <button
              className="btn btn-success"
              onClick={convert}
              title={`Đánh dấu CẢ báo giá này (${(q.sheets || []).length} trang) là đã chốt. KHÔNG đảo lại được. Muốn ghi ý kiến khách cho RIÊNG một trang thì dùng "Khách duyệt" ở ngay trên lưới.`}
            >✓ Khách chốt cả báo giá</button>
          )}
          {!isNew && !laPhu && !["converted", "lost"].includes(q.status) && hasPerm("quote:send") && (
            <button
              className="btn btn-danger"
              onClick={lost}
              title={`Đánh dấu CẢ báo giá này (${(q.sheets || []).length} trang) là không chốt được. KHÔNG đảo lại được.`}
            >✗ Khách không chốt</button>
          )}
          {/* Sau khi chốt: CHỦ báo giá / admin chia lại hóa đơn hoặc làm lại hóa đơn đã xuất (kế toán báo khi cần). */}
          {!isNew && laChu && q.status === "converted" && hasPerm("quote:send") && (
            <button className="btn" onClick={() => void moChiaHoaDon()}
              title="Chọn sheet nào thuộc Hóa đơn 1, 2… / Để sau / Không xuất — trang Hóa đơn đầu ra của kế toán tách theo mã này. Làm lại hóa đơn đã xuất ở đây.">Chia hóa đơn</button>
          )}
          {!isNew && (
            <div className="kebab-wrap">
              <button ref={moreBtnRef} className="btn kebab-btn" aria-haspopup="true" aria-expanded={moreOpen} title="Thêm thao tác" onClick={() => setMoreOpen((o) => !o)}>⋯</button>
              {/* Menu render ở <body> qua portal: thanh .actions dưới màn thấp/hẹp là khung cuộn,
                  để menu bên trong thì nó bị CẮT mất (xem AnchoredPanel.tsx). */}
              <AnchoredPanel anchorRef={moreBtnRef} open={moreOpen} onClose={dongMenu} align="right" className="kebab-menu" role="menu" label="Thêm thao tác">
                <button role="menuitem" disabled={!!dangTai} onClick={() => { setMoreOpen(false); exportFile("xlsx"); }}>{dangTai === "xlsx" ? "Đang tạo Excel…" : "Tải Excel gửi khách"}</button>
                <button role="menuitem" disabled={!!dangTai} onClick={() => { setMoreOpen(false); exportFile("pdf"); }}>{dangTai === "pdf" ? "Đang tạo PDF…" : "Tải PDF gửi khách"}</button>
                {docBaoGia && <button role="menuitem" onClick={async () => { setMoreOpen(false); try { const r = await api.quoteVersions(q.id); setVersions(r.data); } catch (ex) { toast(errText(ex), "error"); } }}>Lịch sử phiên bản</button>}
                {(hasPerm("quote:update:all") || q.createdById === me.id) && <button role="menuitem" onClick={() => { setMoreOpen(false); setMembersOpen(true); }}>Thành viên phụ trách</button>}
              </AnchoredPanel>
            </div>
          )}
        </div>
      </div>

      {importOpen && (
        <ImportExcelModal
          quoteId={isNew ? undefined : q.id}
          sheets={sheets}
          templates={templates}
          usesDaysOf={usesDaysOf}
          usesShiftsOf={usesShiftsOf}
          addrDetailOf={addrDetailOf}
          newSheetTemplateId={newSheetTemplateId}
          onApply={applyImport}
          onClose={() => setImportOpen(false)}
        />
      )}
      {versions && <VersionsModal quoteId={q.id} versions={versions} onClose={() => setVersions(null)} />}
      {chiaOpen && <HopChiaHoaDon q={baoGiaChoHoaDon(q)} onClose={() => setChiaOpen(false)} onSaved={daChiaXong} onDaLamLai={daLamLai} />}
      {membersOpen && <MembersModal quoteId={q.id} createdById={q.createdById} current={q.members || []} onClose={() => setMembersOpen(false)} onSaved={(ms) => { q.members = ms; setMembersOpen(false); redraw(); }} />}
      {khOpen && <CustomerPicker chonId={q.customerId != null ? Number(q.customerId) : null} onClose={() => setKhOpen(false)} onPick={chonKhach} />}
    </div>
  );
}

/** Nhãn trạng thái phần Hà Nội. MỘT nguồn duy nhất — trước đây bảng nhãn này nằm trong thân
 *  `HnManagerPanel`, mà nay chip hiện trên tiêu đề khối còn nút bấm nằm trong thân, hai chỗ. */
const HN_NHAN: Record<string, string> = {
  assigned: "Account đang làm",
  submitted: "Account đã gửi — chờ bạn DUYỆT",
  approved: "✓ Đã duyệt",
  rejected: "↩ Đã trả lại",
};
function HnTrangThai({ st }: { st?: string | null }) {
  const k = st || "";
  return <span className={`ahn-status ahn-${k || "none"}`}>{HN_NHAN[k] || "Chưa giao"}</span>;
}

// Port renderManagerHnPanel — manager/admin GIAO phần Hà Nội cho Account HN + DUYỆT/TRẢ LẠI khi gửi.
// 2026-10-06: Duyệt / Trả ở đây là thao tác HÀNG LOẠT trên mọi hàng đang chờ (duyệt / trả riêng từng hàng ở cột Duyệt);
// quyền như duyệt cả phần trước đây (quote:hn:manage, không phải account phụ). Giao việc vẫn là quote:hn:manage, và giao lại được bất cứ lúc nào
// (hàng đã duyệt không bị mở khoá khi giao lại).
function HnManagerPanel({ quoteId, hnStatus, hnRejectNote, onReload, giaoDuoc = true, duyetDuoc = false, soCho = 0, chanNeuChuaLuu }: {
  quoteId: number; hnStatus?: string | null; hnRejectNote?: string | null; onReload: () => void;
  giaoDuoc?: boolean; duyetDuoc?: boolean; soCho?: number; chanNeuChuaLuu?: () => boolean;
}) {
  const [accounts, setAccounts] = useState<{ id: number; displayName?: string; username?: string }[]>([]);
  const [accId, setAccId] = useState("");
  const st = hnStatus || "";
  const canAssign = giaoDuoc;
  useEffect(() => { if (canAssign) api.hnAccounts().then((r) => setAccounts(r.data || [])).catch(() => {}); }, [canAssign]);
  // L61: hộp lý do "Trả lại" không tự đóng khi Back — trả lời nó sau khi editor đã gỡ thì bỏ qua.
  const songRef = useRef(true);
  useEffect(() => { songRef.current = true; return () => { songRef.current = false; }; }, []);
  const assign = async () => {
    if (!accId) return toast("Chọn Account HN trước", "error");
    try { await api.hnAssign(quoteId, Number(accId)); toast("Đã giao phần HN cho Account", "success"); onReload(); } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi giao", "error"); }
  };
  const review = async (decision: "approve" | "reject") => {
    if (chanNeuChuaLuu?.()) return;
    let note: string | undefined;
    if (decision === "reject") { const n = await promptModal("Trả lại phần Hà Nội", "Lý do trả lại (Account sẽ thấy):", { placeholder: "VD: thiếu giá vật tư mục 3…" }); if (n === null || !songRef.current) return; note = n; }
    try { await api.hnReview(quoteId, decision, note); toast(decision === "approve" ? "Đã duyệt các hàng HN đang chờ" : "Đã trả lại các hàng HN đang chờ", "success"); onReload(); } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); }
  };
  return (
    /* KHÔNG còn badge "Phần Hà Nội (Account)" lẫn thẻ trạng thái ở đây: cả hai nay nằm trên tiêu đề
       khối Báo Giá Hà Nội. In lại ở đây là hai badge cùng nghĩa cách nhau một hàng. */
    <div className="hn-mgr-panel">
      <span className="muted" style={{ fontSize: 12 }}>Giao việc:</span>
      {canAssign && (
        <>
          <select name="accId" className="extra-add-cat" value={accId} onChange={(e) => setAccId(e.target.value)}><option value="">— chọn Account HN —</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.displayName || a.username}</option>)}</select>
          <button type="button" className="btn btn-sm" onClick={assign}>{st ? "Giao lại" : "Giao cho Account HN"}</button>
        </>
      )}
      {duyetDuoc && (st === "submitted" || soCho > 0) && <><button type="button" className="btn btn-sm btn-primary" title={`Duyệt mọi hàng đang chờ${soCho ? ` (${soCho} hàng)` : ""} — duyệt riêng từng hàng ở cột Duyệt`} onClick={() => review("approve")}>✓ Duyệt</button><button type="button" className="btn btn-sm" title={`Trả lại mọi hàng đang chờ${soCho ? ` (${soCho} hàng)` : ""}`} onClick={() => review("reject")}>↩ Trả lại</button>{soCho > 0 && <span className="muted" style={{ fontSize: 12 }}>{soCho} hàng chờ duyệt</span>}</>}
      {st === "rejected" && hnRejectNote && <span className="muted" style={{ fontSize: 12 }}>lý do trả: {hnRejectNote}</span>}
    </div>
  );
}

const FIELD_VN: Record<string, string> = { title: "Tiêu đề", toCompany: "Khách hàng", customerId: "Khách hàng (danh mục — mã nội bộ)", vatPercent: "VAT %", discount: "Discount (tổng các sheet)", notes: "Ghi chú", greeting: "Lời chào", sheets: "Nội dung sheet", quoteDate: "Ngày báo giá", showTotals: "Hiện tổng", hnTables: "Bảng Báo Giá Hà Nội", hnStatus: "Trạng thái phần Hà Nội" };
const diffVal = (v: unknown) => { if (v == null) return "—"; if (typeof v === "object") { const s = JSON.stringify(v); return s.length > 80 ? s.slice(0, 80) + "…" : s; } return String(v); };
function VersionsModal({ quoteId, versions, onClose }: { quoteId: number; versions: QuoteVersion[]; onClose: () => void }) {
  useEscClose(onClose); // ESC đóng — đồng bộ với 12 modal còn lại của app
  const sorted = [...versions].sort((a, b) => a.versionNo - b.versionNo);
  const [a, setA] = useState(sorted[0]?.versionNo ?? 0);
  const [b, setB] = useState(sorted[sorted.length - 1]?.versionNo ?? 0);
  const [changes, setChanges] = useState<{ key: string; before: unknown; after: unknown }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const doDiff = async () => { setBusy(true); try { const r = await api.versionDiff(quoteId, a, b); setChanges(r.changes); } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); } finally { setBusy(false); } };
  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Lịch sử phiên bản">
        <div className="modal-head"><h3>Lịch sử phiên bản</h3><button className="icon-btn" onClick={onClose} aria-label="Đóng">✕</button></div>
        <div className="modal-body">
          {versions.length === 0 ? <p className="muted">Chưa có phiên bản nào.</p> : (
            <table className="list-table"><thead><tr><th>Phiên bản</th><th>Thời gian</th><th style={{ textAlign: "right" }}>Tổng (VNĐ)</th></tr></thead>
              <tbody>{sorted.map((v) => <tr key={v.id}><td>#{v.versionNo}</td><td>{M.fmtDate(v.createdAt)}</td><td style={{ textAlign: "right" }}>{M.fmtMoney(v.total)}</td></tr>)}</tbody></table>
          )}
          {versions.length >= 2 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <strong>So sánh:</strong>
                <select name="phienBanA" value={a} onChange={(e) => setA(Number(e.target.value))}>{sorted.map((v) => <option key={v.versionNo} value={v.versionNo}>#{v.versionNo}</option>)}</select>
                <span>→</span>
                <select name="phienBanB" value={b} onChange={(e) => setB(Number(e.target.value))}>{sorted.map((v) => <option key={v.versionNo} value={v.versionNo}>#{v.versionNo}</option>)}</select>
                <button className="btn btn-sm btn-primary" onClick={doDiff} disabled={busy || a === b}>{busy ? "Đang xem…" : "Xem khác biệt"}</button>
              </div>
              {changes && (changes.length === 0 ? <p className="muted" style={{ marginTop: 8 }}>Hai phiên bản giống nhau.</p> : (
                <table className="list-table" style={{ marginTop: 8 }}><thead><tr><th>Trường</th><th>#{a}</th><th>#{b}</th></tr></thead>
                  <tbody>{changes.map((c) => <tr key={c.key}><td>{FIELD_VN[c.key] || c.key}</td><td style={{ color: "var(--danger)" }}>{diffVal(c.before)}</td><td style={{ color: "var(--success)" }}>{diffVal(c.after)}</td></tr>)}</tbody></table>
              ))}
            </div>
          )}
        </div>
        <div className="modal-foot"><button className="btn btn-primary" onClick={onClose}>Đóng</button></div>
      </div>
    </div>
  );
}

const ROLE_LABEL_FULL: Record<string, string> = { admin: "Quản trị (Giám đốc)", manager: "Account", account_hn: "Account Hà Nội", hr: "Nhân sự (HR)", accountant: "Kế toán" };
function MembersModal({ quoteId, createdById, current, onClose, onSaved }: { quoteId: number; createdById?: number; current: QuoteMemberLite[]; onClose: () => void; onSaved: (members: QuoteMemberLite[]) => void }) {
  useEscClose(onClose); // ESC đóng — đồng bộ với 12 modal còn lại của app
  const [users, setUsers] = useState<AssignableUser[] | null>(null);
  // Map người → PHẠM VI được sửa. Vắng mặt trong map = không phải thành viên.
  // `scopes` RỖNG là giá trị hợp lệ (chỉ xem) nên phải phân biệt với "không có khoá" — rút gọn
  // thành `m.scopes || [...]` là mỗi lần mở modal lại âm thầm mở lại quyền sửa cho họ.
  const [sel, setSel] = useState<Record<number, QuoteScope[]>>(() =>
    Object.fromEntries((current || []).filter((m) => m.id !== createdById).map((m) => [m.id, m.scopes ?? [...QUOTE_SCOPES]])));
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.assignableUsers().then((r) => setUsers(r.data)).catch(() => setUsers([])); }, []);
  const laTV = (id: number) => id === createdById || sel[id] !== undefined;
  const toggle = (id: number) => {
    if (id === createdById) return;
    setSel((s) => {
      const moi = { ...s };
      if (moi[id] !== undefined) delete moi[id];
      else moi[id] = [...QUOTE_SCOPES];   // vừa thêm → tick sẵn HẾT (giữ đúng hành vi trước đây)
      return moi;
    });
  };
  const togglePhamVi = (id: number, c: QuoteScope) => {
    if (id === createdById) return;
    setSel((s) => {
      const cu = s[id];
      if (cu === undefined) return s;
      const co = cu.includes(c);
      return { ...s, [id]: QUOTE_SCOPES.filter((x) => (x === c ? !co : cu.includes(x))) };
    });
  };
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.setMembers(quoteId, Object.entries(sel).map(([id, scopes]) => ({ userId: Number(id), scopes })));
      toast("Đã lưu thành viên", "success");
      onSaved(r.members);
    } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); setSaving(false); }
  };
  // Danh sách vẽ ra = người CHỌN ĐƯỢC (assignable-users, chỉ tài khoản còn hoạt động) CỘNG những
  // người ĐANG là thành viên mà không còn trong đó — tức tài khoản đã bị khoá. Từ 2026-09-15 khoá
  // tài khoản KHÔNG còn xoá phân công (phạm vi là cấu hình thật, mất là không dựng lại được), nên
  // nếu chỉ vẽ theo assignable-users thì họ vô hình: chủ báo giá không thấy, không gỡ được, mà mỗi
  // lần bấm Lưu modal vẫn gửi họ lên — phân công mắc kẹt vĩnh viễn.
  const dsVe: AssignableUser[] = users === null ? [] : [
    ...users,
    ...(current || []).filter((m) => !users.some((u) => u.id === m.id))
      .map((m) => ({ id: m.id, displayName: `${m.displayName || m.username || "#" + m.id} (đã khoá)`, role: m.role, title: null, senderName: null, coTheLamPhu: true })),
  ];
  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Thành viên phụ trách">
        <div className="modal-head"><h3>Thành viên phụ trách</h3><button className="icon-btn" onClick={onClose} aria-label="Đóng">✕</button></div>
        <div className="modal-body">
          <p className="muted" style={{ marginTop: 0 }}>Người được thêm THẤY TOÀN BỘ báo giá này, còn SỬA thì chỉ trong phần bạn tick. Không tick ô nào = chỉ xem. Báo giá vẫn đứng tên bạn: họ không nhân bản, không chốt deal, không đổi &quot;Người gửi&quot; được.</p>
          {!users ? <div className="skeleton-wrap">{Array.from({ length: 4 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div> : (
            <div className="list-wrap">{dsVe.map((u) => { const isCreator = u.id === createdById; const tv = laTV(u.id); const khongDung = u.coTheLamPhu === false && !isCreator; return (
              <div key={u.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: isCreator || khongDung ? "default" : "pointer" }}>
                  <input name="thanhVien" type="checkbox" checked={isCreator || tv} disabled={isCreator || khongDung} onChange={() => toggle(u.id)} />
                  <span>{u.displayName}<span className="muted"> · {ROLE_LABEL_FULL[u.role || ""] || u.role}{u.title ? " · " + u.title : ""}{isCreator ? " — người tạo" : ""}</span></span>
                </label>
                {/* Thêm tài khoản KHÔNG có quyền xem báo giá là vô tác dụng hoàn toàn im lặng (tư
                    cách thành viên không tự cấp quyền — xem canOnQuote ở server). Nói ra trước. */}
                {khongDung && <div className="muted" style={{ fontSize: 12, paddingLeft: 24 }}>Tài khoản này chưa có quyền xem báo giá nên thêm vào cũng không thấy gì. Nhờ quản trị cấp &quot;Xem báo giá của mình&quot; trước.</div>}
                {tv && !isCreator && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, paddingLeft: 24, marginTop: 2 }}>
                    {QUOTE_SCOPES.map((c) => (
                      <label key={c} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5, cursor: "pointer" }}>
                        <input name="phamVi" type="checkbox" checked={(sel[u.id] || []).includes(c)} onChange={() => togglePhamVi(u.id, c)} />
                        <span>{TEN_PHAM_VI[c]}</span>
                      </label>
                    ))}
                    {(sel[u.id] || []).length === 0 && <span className="muted" style={{ fontSize: 12 }}>— chỉ xem</span>}
                  </div>
                )}
              </div>); })}</div>
          )}
        </div>
        <div className="modal-foot"><button className="btn" onClick={onClose}>Hủy</button><button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? "Đang lưu…" : "Lưu"}</button></div>
      </div>
    </div>
  );
}
