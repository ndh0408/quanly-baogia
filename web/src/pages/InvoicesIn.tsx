import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Me, type InputInvoiceRow, type KhoanChiDto } from "../lib/api";
import { fmtMoney, fmtDate, toInputDate, statusLabel, dash, Stat } from "../lib/format";
import { smartTextMatch } from "../lib/filterText";
import { CHUNG_TU } from "../lib/gridShared";
import { useTrangAnToan } from "../lib/phienBan";
import { LOAI_BANG, canhBaoKhoan, fmtNgayThuan, fmtSoLuong, hinhThucCua, tenBangRieng, thieuAnhChungTu, trangThaiVat } from "../lib/khoanChi";
import { NHAN_TINH_TRANG, cacLan, congCua, ngayTraGanNhat, phaiTraCua, tinhTrangLenh, type TinhTrangLenh } from "../lib/lanChi";
import { vaKhoan } from "../lib/vaKhoan";
import { linkBaoGia, dangBoiDen } from "../lib/moBaoGia";
import { nhanThue, tienCoThue, VAT_MAC_DINH } from "../../../shared/thue-chi";
import { HopKhoanChi } from "../components/HopKhoanChi";
import { BangCuonNgang } from "../components/BangCuonNgang";
import { ChonNam, demTheoNam, namHieuLuc, useNamDaNho } from "../components/ChonNam";
import { GOI_Y_XOA_LOC } from "../lib/locDanhSach";

// Trang HÓA ĐƠN ĐẦU VÀO (kế toán) — chủ repo 2026-09-30: "trang của những cái nào đã duyệt ở phần nội bộ".
// Mỗi HÀNG bảng nội bộ của báo giá (Chi phí HCM · Phí khách hàng · Báo giá Hà Nội) mà người có quyền duyệt đã
// DUYỆT là một khoản chi — và là một hoá đơn đầu vào kế toán phải đòi/đối chiếu. Đối xứng với trang Hóa đơn ĐẦU RA
// (Invoices.tsx: hoá đơn xuất cho khách). Luật chọn hàng + tính tiền nằm ở máy chủ (src/inputInvoices.ts) — trang này
// không tự cộng lại tiền của dòng.
//
// CỘT "KẾ TOÁN" (chủ repo 2026-10-06: "cái thanh toán bên đó là cho kế toán, không nằm trong kia nữa"): kế toán tích
// ĐÃ CHI + ảnh chứng từ (invoice:input:pay) và ghi Ghi chú kế toán (invoice:edit) qua hộp "Khoản chi"
// (components/HopKhoanChi.tsx). Duyệt / bỏ duyệt và đổi chứng từ vẫn là việc của màn soạn báo giá.
//
// HAI CỘT DUYỆT, HAI LUỒNG KHÁC NHAU (chị Lan Anh 2026-12-07; chủ repo 2026-12-22): "Account duyệt" = hàng được duyệt trong
// báo giá nên sang trang này; "Duyệt TT" = lệnh chi từng lần do người duyệt thanh toán quyết ở trang Duyệt chi (DuyetChi.tsx).
//
// DANH SÁCH LÀ HỢP BA NHÓM (máy chủ): ngoài hàng đã duyệt còn các khoản đã có dữ liệu kế toán mà hàng bị bỏ duyệt, bị
// xoá khỏi báo giá, hay báo giá bị xoá — để kế toán (không mở được báo giá) không bao giờ gặp ngõ cụt. Các dòng đó KHÔNG
// lẫn vào danh sách chính và KHÔNG cộng vào thẻ tiền; chúng nằm riêng sau thẻ "Cần chú ý".

const NHAN_CHUNG_TU: Record<string, string> = Object.fromEntries(CHUNG_TU);
const TRANG_THAI_BAO_GIA: Record<string, string> = { converted: "Đã chốt", draft: "Nháp", lost: "Không chốt" };
const CO_TRANG = 100;   // số dòng mỗi trang (phân trang phía trình duyệt — máy chủ trả hết một lượt, như trang Hóa đơn đầu ra)

export type BoLoc = {
  /** thanhToan: "" | "paid" | "unpaid" | "paid-ck" (đã chi chuyển khoản) | "paid-tm" (đã chi tiền mặt — đối chiếu sổ quỹ). */
  q: string; loai: string; chungTu: string; thanhToan: string; trangThai: string; tu: string; den: string;
  /** "" | TinhTrangLenh — tình trạng lệnh chi (lib/lanChi.ts). */
  lenh: string;
  /** "" | "chua-vat" | "da-vat" | "vat-chua-tt" — trạng thái hóa đơn VAT (chỉ hàng chứng từ VAT; lib/khoanChi.ts trangThaiVat). */
  vat: string;
  /** Chỉ xem các dòng CẦN CHÚ Ý (trangThaiHang ≠ 'binh-thuong'); tắt = danh sách chính, không lẫn các dòng đó. */
  chuY: boolean;
};
export const BO_LOC_RONG: BoLoc = { q: "", loai: "", chungTu: "", thanhToan: "", trangThai: "", tu: "", den: "", lenh: "", vat: "", chuY: false };
const KHONG_GHIM: ReadonlySet<string> = new Set();
const TU_TIM_VAT: Record<string, string> = { "chua-vat": "thiếu hóa đơn vat", "da-vat": "đã có hóa đơn vat", "vat-chua-tt": "có hóa đơn vat" };

/**
 * Lọc phía trình duyệt. Thuần (xuất ra để test): mỗi nhóm độc lập nên kết hợp tự do, vd HCM + VAT + Chưa thanh toán.
 * `giu` = khoá các dòng vừa sửa ở hộp Khoản chi: chúng ĐỨNG YÊN dù không còn khớp bộ lọc (tích "Đã chi" khi đang lọc
 * "Chưa thanh toán" mà dòng biến mất ngay dưới tay là rất khó chịu) — tới khi người dùng đổi bộ lọc.
 */
export function locHang(rows: InputInvoiceRow[], b: BoLoc, giu: ReadonlySet<string> = KHONG_GHIM): InputInvoiceRow[] {
  return rows.filter((r) => {
    if (giu.has(r.key)) return true;
    if (b.chuY ? r.trangThaiHang === "binh-thuong" : r.trangThaiHang !== "binh-thuong") return false;
    if (b.loai && r.category !== b.loai) return false;
    if (b.chungTu === "none" ? r.chungTu != null : b.chungTu && r.chungTu !== b.chungTu) return false;
    if (b.thanhToan === "paid" && !r.paid) return false;
    if (b.thanhToan === "unpaid" && r.paid) return false;
    if (b.thanhToan === "paid-ck" && hinhThucCua(r) !== "chuyen-khoan") return false;
    if (b.thanhToan === "paid-tm" && hinhThucCua(r) !== "tien-mat") return false;
    if (b.lenh && tinhTrangLenh(r).tt !== b.lenh) return false;
    if (b.vat && trangThaiVat(r.chungTu, r.paid, !!r.hasVatProof) !== b.vat) return false;
    if (b.trangThai === "other" ? r.status in TRANG_THAI_BAO_GIA : b.trangThai && r.status !== b.trangThai) return false;
    // Khoảng NGÀY DUYỆT: hàng không có ngày duyệt (dữ liệu cũ) không thể nằm trong một khoảng ngày đã chọn.
    if (b.tu || b.den) {
      const ngay = toInputDate(r.approvedAt);
      if (!ngay || (b.tu && ngay < b.tu) || (b.den && ngay > b.den)) return false;
    }
    return smartTextMatch(b.q, [
      r.quoteCode, r.title, r.customerName, r.customerCode, r.sheetCode, r.sheetName, r.tableName, LOAI_BANG[r.category],
      r.name, r.detail, r.ns, r.chungTu ? NHAN_CHUNG_TU[r.chungTu] : "", r.approvedByName, r.createdByName, r.companyName,
      r.amount, fmtMoney(r.amount), fmtDate(r.approvedAt), TRANG_THAI_BAO_GIA[r.status] ?? statusLabel(r.status),
      r.paid ? "đã thanh toán đã chi" : "chưa thanh toán chưa chi",
      r.paid ? (hinhThucCua(r) === "tien-mat" ? "tiền mặt" : "chuyển khoản") : "",
      // Phần kế toán: ghi chú, ngày thanh toán / ngày HĐ (dd/mm/yyyy như ô hiển thị), người đánh dấu đã chi, số tiền từng lần.
      r.accountingNote, fmtNgayThuan(r.invoiceDate), fmtNgayThuan(ngayTraGanNhat(r)), r.paidByName, ...cacLan(r).flatMap((d) => [d.note, fmtMoney(d.amount)]),
      // Trạng thái HĐ VAT — KHÔNG dùng chữ "chưa" cho hàng đã chi (tìm "chưa thanh toán" sẽ khớp nhầm hàng đã trả).
      TU_TIM_VAT[trangThaiVat(r.chungTu, r.paid, !!r.hasVatProof) ?? ""] ?? "",
    ]);
  });
}

type SortKey = "approvedAt" | "amount";
const SORT_COLS: Record<string, SortKey> = { "Account duyệt": "approvedAt", "Thành tiền": "amount" };
// 13 cột (chị Lan Anh 2026-12-07 thêm Tên dự án · Thành tiền sau thuế · Duyệt TT; 2026-12-22 đổi chữ "Có thuế" → "Sau thuế"). Loại bảng nằm ở dòng phụ của Hạng mục,
// Lưu kho ở dòng phụ của Chứng từ. Màn dưới ~1440px cuộn ngang trong khung bảng; cột Kế toán dính phải nên luôn thấy.
const HEADERS = ["Mã dự án", "Tên dự án", "Khách hàng", "Hạng mục", "NS", "SL", "Đơn giá", "Thành tiền", "Sau thuế", "Chứng từ", "Account duyệt", "Duyệt TT", "Kế toán"];
const LOP_TIEU_DE: Record<string, string> = { "SL": "num", "Đơn giá": "num", "Thành tiền": "num", "Sau thuế": "num", "Duyệt TT": "inv-in-dtt", "Kế toán": "inv-in-kt" };
const GOI_Y_COT: Record<string, string> = {
  "Sau thuế": "Thành tiền sau thuế, theo loại chứng từ: VAT cộng % VAT của báo giá; HĐNS cộng thuế TNCN; TM không thuế",
  "Account duyệt": "Hàng được duyệt trong báo giá. Bấm để sắp xếp",
  "Duyệt TT": "Lệnh chi được duyệt ở trang Duyệt chi",
};
const KHONG_HANG: InputInvoiceRow[] = [];
// Cú bấm từ các phần tử này KHÔNG mở báo giá — kể cả cú bấm trong hộp thoại (sự kiện React nổi theo cây thành phần), và cả
// khoảng trống của ô "Kế toán" quanh nút (hụt nút một chút mà nhảy sang màn soạn là mất chỗ đang làm).
const BO_QUA_BAM = "button,a,input,select,textarea,[data-ke-toan],[role=dialog],td.inv-in-kt";

/**
 * Ba dòng của ô "Kế toán": đã chi (+ "tiền mặt") + ảnh, hoặc đã chi bao nhiêu / tổng · ngày thanh toán (+ ⚠) · ghi chú cắt một
 * dòng (đủ chữ ở title). Lệnh vừa được duyệt → "Thanh toán lần n" nổi lên: đó là việc kế toán phải làm. Tiền mặt không
 * có ủy nhiệm chi nên KHÔNG nhắc "⚠ chưa có ảnh" (lib/khoanChi.ts thieuAnhChungTu); chuyển khoản như cũ.
 */
function NoiDungKeToan({ r }: { r: InputInvoiceRow }) {
  const canh = canhBaoKhoan(r);
  const tienMat = hinhThucCua(r) === "tien-mat";
  // Hàng chứng từ VAT: cùng trạng thái với cột Thanh toán ở bảng nội bộ (components/OThanhToan.tsx).
  const vat = trangThaiVat(r.chungTu, r.paid, !!r.hasVatProof);
  const { tt, lan, d } = tinhTrangLenh(r);
  const daChi = congCua(r).daChi;
  const ngayTra = ngayTraGanNhat(r);
  return (
    <>
      <span className="inv-in-kt-d1">
        {r.paid ? (
          <>
            <span className="inv-in-kt-tt txt-ok" data-hinh-thuc={tienMat ? "tien-mat" : undefined}>✓ Đã chi{tienMat ? " · tiền mặt" : ""}{r.paidAt ? ` · ${fmtDate(r.paidAt)}` : ""}</span>
            {r.hasPaidProof
              ? <>{" "}<span role="img" aria-label={tienMat ? "Có ảnh phiếu chi" : "Có ảnh chứng từ"} title={tienMat ? "Có ảnh phiếu chi" : "Có ảnh chứng từ"}>📎</span></>
              : thieuAnhChungTu(r) ? <>{" "}<span className="inv-in-kt-thieu">⚠ chưa có ảnh</span></> : null}
          </>
        ) : daChi > 0
          ? <span>Đã chi {fmtMoney(daChi)}<span className="muted"> / {fmtMoney(phaiTraCua(r))}</span></span>
          : <span className="muted">Chưa chi</span>}
        {vat && (
          <span className={`inv-in-kt-vat${vat === "chua-vat" ? " inv-in-kt-thieu" : ""}`} data-vat={vat}>
            {" "}{vat === "vat-chua-tt" ? "🧾 Có HĐ VAT" : vat === "da-vat" ? "· 🧾 đã có VAT" : "· ⚠ chưa VAT"}
          </span>
        )}
      </span>
      <span className="inv-in-sub inv-in-kt-d2">
        {canh.length > 0 && <span className="inv-in-kt-canh" data-canh role="img" aria-label={canh.join(" · ")} title={canh.join("\n")}>⚠</span>}
        {ngayTra ? `TT ${fmtNgayThuan(ngayTra)}` : r.invoiceDate ? `HĐ ${fmtNgayThuan(r.invoiceDate)}` : r.paid ? "" : tt === "chua-gui" ? "+ Nhập số tiền chi" : ""}
      </span>
      {tt === "da-duyet" && d && <span className="inv-in-kt-tra">Thanh toán lần {lan}: {fmtMoney(d.amount)}</span>}
      {r.accountingNote && <span className="inv-in-sub inv-in-kt-ghichu" title={r.accountingNote}>{r.accountingNote}</span>}
    </>
  );
}

const LOP_LENH: Partial<Record<TinhTrangLenh, string>> = { "cho-duyet": "pending", "tu-choi": "rejected", "da-duyet": "sent", "xong": "approved", "dang-chi": "pending" };
/** Ô "Duyệt TT": lệnh chi đang ở đâu + ai quyết. Khoản chi từ trước khi có lệnh chi → gạch ngang. */
function ODuyetTt({ r }: { r: InputInvoiceRow }) {
  const { tt, lan, d } = tinhTrangLenh(r);
  if (tt === "chua-gui") return <span className="muted">Chưa gửi lệnh</span>;
  if (!d) return dash;
  const ai = tt === "tu-choi" ? d.tuChoiBoi : d.duyetBoi, luc = tt === "tu-choi" ? d.tuChoiLuc : d.duyetLuc;
  const nhan = tt === "da-duyet" || tt === "xong" || tt === "dang-chi" ? "Đã duyệt" : tt === "cho-duyet" ? "Chờ duyệt" : NHAN_TINH_TRANG[tt];
  return (
    <>
      <span className={`status ${LOP_LENH[tt] ?? ""}`} title={tt === "tu-choi" ? d.tuChoiLyDo ?? undefined : undefined}>{nhan}</span>
      <div className="inv-in-sub">Lần {lan}: {fmtMoney(d.amount)}</div>
      {ai && <div className="inv-in-sub">{ai}{luc ? ` · ${fmtDate(luc)}` : ""}</div>}
      {tt === "tu-choi" && d.tuChoiLyDo && <div className="inv-in-sub inv-in-tu-choi">{d.tuChoiLyDo}</div>}
    </>
  );
}

export function InvoicesInPage({ me }: { me: Me }) {
  // Tải lại trang không mất gì — TRỪ khi hộp Khoản chi còn thay đổi chưa lưu (dải "Có bản mới", lib/phienBan.ts).
  const hopThayDoi = useRef(false);
  useTrangAnToan(() => !hopThayDoi.current);
  const datHopThayDoi = useCallback((co: boolean) => { hopThayDoi.current = co; }, []);
  const qc = useQueryClient();
  // Mở được báo giá: người có quyền đọc báo giá mở mọi dòng; kế toán (quote:read:converted) chỉ mở được báo giá KHÁCH ĐÃ CHỐT —
  // dòng của báo giá nháp thì không mời bấm vào ngõ cụt (server 403).
  const docBaoGia = me.permissions.includes("quote:read:own") || me.permissions.includes("quote:read:all");
  const docDaChot = me.permissions.includes("quote:read:converted");
  const moDuoc = docBaoGia || docDaChot;
  // Theo QUYỀN, không theo vai (máy chủ kiểm y hệt, theo từng trường của lệnh ghi).
  const canPay = me.permissions.includes("invoice:input:pay");
  const canEdit = me.permissions.includes("invoice:edit");
  const xemNhanSu = me.permissions.includes("personnel:read:own") || me.permissions.includes("personnel:read:all");
  const { data, isPending, error } = useQuery({ queryKey: ["inputInvoices"], queryFn: api.inputInvoices });
  const [b, setB] = useState<BoLoc>(BO_LOC_RONG);
  const dat = (p: Partial<BoLoc>) => setB((x) => ({ ...x, ...p }));
  // Bản sao MỚI (không đặt lại đúng đối tượng hằng): ghim dòng vừa sửa nhận bộ lọc theo danh tính đối tượng.
  const xoaLoc = () => setB({ ...BO_LOC_RONG });
  const tatCa = data?.data ?? KHONG_HANG;   // mảng cố định: `?? []` đẻ mảng MỚI mỗi lượt vẽ → useMemo bên dưới tính lại mỗi lần
  // Bộ chọn năm ("thư mục theo năm", nhớ trên máy này): NĂM DỰ ÁN của báo giá chứa khoản (năm chốt, chưa chốt thì năm
  // ngày báo giá — máy chủ tính, src/inputInvoices.ts). Lọc TRƯỚC mọi bộ lọc khác, nên thẻ tiền / số đếm / "Cần chú ý"
  // đều là của năm đang xem. Không bị "Xóa bộ lọc" bỏ đi.
  const [namChon, chonNam] = useNamDaNho("quanly.hoaDonVao.nam");
  const cacNam = useMemo(() => demTheoNam(tatCa, (r) => r.projectYear), [tatCa]);
  const nam = namHieuLuc(namChon, cacNam);
  const rows = useMemo(() => (nam ? tatCa.filter((r) => String(r.projectYear ?? "") === nam) : tatCa), [tatCa, nam]);
  const err = error ? (error instanceof ApiError ? error.message : "Lỗi tải dữ liệu") : "";

  // Dòng vừa sửa đứng yên tới khi ĐỔI BỘ LỌC: ghim gắn với đúng bộ lọc lúc ghim, đổi lọc là tự rơi (không cần effect).
  const [ghim, setGhim] = useState<{ b: BoLoc; keys: ReadonlySet<string> }>({ b: BO_LOC_RONG, keys: KHONG_GHIM });
  const giu = ghim.b === b ? ghim.keys : KHONG_GHIM;
  const shown = useMemo(() => locHang(rows, b, giu), [rows, b, giu]);
  const soBoLoc = Object.values(b).filter(Boolean).length;
  // Điện thoại (≤820px, chỉ CSS quyết — .loc-gon trong styles.css): chỉ hiện ô tìm + nút này; số trên nút = số ô lọc đang bật mà bị giấu.
  const [moLoc, setMoLoc] = useState(false);
  const locAn = soBoLoc - (b.q ? 1 : 0);
  const soChuY = useMemo(() => locHang(rows, { ...b, chuY: true }).length, [rows, b]);
  const coHangDuyet = useMemo(() => rows.some((r) => r.trangThaiHang === "binh-thuong"), [rows]);

  const [sortKey, setSortKey] = useState<SortKey | "">("");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const toggleSort = (k: SortKey) => { if (sortKey === k) setSortDir((d) => (d === 1 ? -1 : 1)); else { setSortKey(k); setSortDir(1); } };
  const sorted = useMemo(() => {
    if (!sortKey) return shown;
    const val = (r: InputInvoiceRow) => (sortKey === "amount" ? r.amount : r.approvedAt ? Date.parse(r.approvedAt) : null);
    return [...shown].sort((x, y) => {
      const a = val(x), c = val(y);
      if (a == null && c == null) return 0;
      if (a == null) return 1;        // ô trống luôn xuống cuối
      if (c == null) return -1;
      return (a - c) * sortDir;
    });
  }, [shown, sortKey, sortDir]);

  // Phân trang: đổi bộ lọc / sắp xếp thì về trang 1 — giữ số trang cũ là nhìn vào một trang trống.
  const [trang, setTrang] = useState(1);
  const soTrang = Math.max(1, Math.ceil(sorted.length / CO_TRANG));
  useEffect(() => { setTrang(1); }, [b, sortKey, sortDir, nam]);
  const trangNay = Math.min(trang, soTrang);
  const hien = sorted.slice((trangNay - 1) * CO_TRANG, trangNay * CO_TRANG);

  // THẺ TIỀN chỉ cộng dòng 'binh-thuong' (quy tắc tiền không đổi: hàng chưa duyệt / không còn / báo giá đã xoá không phải
  // khoản chi đang hiệu lực). "Số khoản" là số dòng đang hiện.
  const binhThuong = shown.filter((r) => r.trangThaiHang === "binh-thuong");
  const tong = binhThuong.reduce((s, r) => s + r.amount, 0);
  // Khoản mới chi một phần góp đúng phần đã chi (không quá thành tiền: tiền trả có thể gồm VAT, thẻ này là số trước thuế).
  const daTT = binhThuong.reduce((s, r) => s + (r.paid ? r.amount : Math.min(r.amount, congCua(r).daChi)), 0);
  const choTra = binhThuong.flatMap((r) => { const { tt, d } = tinhTrangLenh(r); return tt === "da-duyet" && d ? [d.amount] : []; });
  const coVat = binhThuong.reduce((s, r) => s + (r.chungTu === "VAT" ? r.amount : 0), 0);
  const moQuote = (r: InputInvoiceRow) => { location.hash = linkBaoGia(r.quoteId, r.sheetId); };

  // ── HỘP KHOẢN CHI (vẽ ở MỨC TRANG, ngoài <tr>) ──────────────────────────────────────────────────────────────────
  const [hop, setHop] = useState<{ key: string; row: InputInvoiceRow } | null>(null);
  const nutMo = useRef<HTMLElement | null>(null);
  const hopRow = useMemo(() => (hop ? tatCa.find((r) => r.key === hop.key) ?? null : null), [hop, tatCa]);
  // Ghi được → hộp ghi; không ghi được mà có mã (báo giá đã xoá…) → hộp CHỈ XEM: xem ảnh chứng từ, ngày HĐ, ghi chú, lịch sử
  // ảnh — tiền đã chi vẫn phải đối chiếu được. Hàng thiếu mã không định vị được khoản nên không có gì để mở.
  const coTheMoHop = (r: InputInvoiceRow) => (canPay || canEdit) && (r.coTheGhi || !!r.rid);
  // Báo giá đã xoá thì không mở được nữa (máy chủ 404) — dòng của nó không mời bấm.
  const moDuocDong = (r: InputInvoiceRow) => (docBaoGia || (docDaChot && r.status === "converted")) && r.trangThaiHang !== "bao-gia-da-xoa";
  const moHop = (r: InputInvoiceRow, nut: HTMLElement) => { nutMo.current = nut; setHop({ key: r.key, row: r }); };
  const dongHop = useCallback(() => {
    setHop(null);
    // Trả tiêu điểm về đúng ô vừa bấm (bộ giam tiêu điểm toàn cục bỏ qua nếu hộp tự đặt tiêu điểm vào ô bên trong trước).
    const nut = nutMo.current;
    setTimeout(() => { if (nut && nut.isConnected) nut.focus(); }, 0);
  }, []);
  const napLai = useCallback(() => { void qc.invalidateQueries({ queryKey: ["inputInvoices"] }); }, [qc]);
  // 200 → vá cache bằng dòng máy chủ trả về (khớp khoá) + ghim dòng đó cho tới khi đổi bộ lọc.
  const daLuu = useCallback((d: KhoanChiDto) => {
    const { key } = d;
    vaKhoan(qc, [d]);
    setGhim((g) => {
      const keys = new Set(g.b === b ? g.keys : KHONG_GHIM);
      keys.add(key);
      return { b, keys };
    });
  }, [qc, b]);

  return (
    <div>
      <h1>Hóa đơn đầu vào</h1>
      <p className="muted">Các <b>hàng đã duyệt</b> ở bảng nội bộ của báo giá (Chi phí HCM · Phí khách hàng · Báo giá Hà Nội) — mỗi hàng là một khoản chi cần <b>hóa đơn đầu vào</b>. Cột <b>Kế toán</b>: nhập số tiền từng <b>lần chi</b> để gửi duyệt, được duyệt thì bấm <b>Thanh toán</b>, đính ảnh chứng từ và ghi chú. Duyệt / bỏ duyệt hàng và đổi chứng từ làm ở màn soạn báo giá.{moDuoc && (docBaoGia ? " Bấm dòng để mở báo giá." : " Bấm dòng của báo giá đã chốt để xem báo giá.")}</p>
      {!canPay && <p className="muted inv-in-goi-y">Bạn chưa có quyền tích ĐÃ CHI — nhờ quản trị cấp quyền <b>Hóa đơn đầu vào: tích ĐÃ CHI + ảnh chứng từ</b>.</p>}

      <ChonNam cacNam={cacNam} nam={nam} chon={chonNam} tong={tatCa.length}
        goiY={(n) => `Khoản chi của báo giá năm ${n} (năm khách chốt; chưa chốt thì năm ngày báo giá)`} />

      <div className={`inv-filters loc-gon${moLoc ? " is-mo" : ""}`}>
        <div className="toolbar inv-filter-row inv-filter-main">
          <input className="grow" type="search" name="q" placeholder="Tìm không dấu: dự án, khách, hạng mục, NS, số tiền, người duyệt, ghi chú KT, ngày TT…" value={b.q} onChange={(e) => dat({ q: e.target.value })} aria-label="Tìm hóa đơn đầu vào" />
          <button type="button" className="btn btn-sm bl-mo-them" aria-expanded={moLoc} onClick={() => setMoLoc((x) => !x)}>
            {moLoc ? "Thu gọn bộ lọc" : "Bộ lọc khác"}{!moLoc && locAn > 0 ? <span className="inv-filter-count">{locAn}</span> : null}
          </button>
          <select name="loai" value={b.loai} onChange={(e) => dat({ loai: e.target.value })} aria-label="Lọc theo loại bảng">
            <option value="">Loại bảng: Tất cả</option>
            {Object.entries(LOAI_BANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select name="chungTu" value={b.chungTu} onChange={(e) => dat({ chungTu: e.target.value })} aria-label="Lọc theo chứng từ">
            <option value="">Chứng từ: Tất cả</option>
            {CHUNG_TU.map(([ma, nhan]) => <option key={ma} value={ma}>{nhan}</option>)}
            <option value="none">Chưa chọn chứng từ</option>
          </select>
          <select name="thanhToan" value={b.thanhToan} onChange={(e) => dat({ thanhToan: e.target.value })} aria-label="Lọc theo thanh toán">
            <option value="">Thanh toán: Tất cả</option><option value="paid">Đã thanh toán</option><option value="unpaid">Chưa thanh toán</option>
            <option value="paid-ck">Đã TT · chuyển khoản</option><option value="paid-tm">Đã TT · tiền mặt</option>
          </select>
        </div>
        {/* "Lệnh chi" ở hàng HAI: ô tìm (sàn 260px) + bốn ô chọn ở hàng một tràn 30px ở laptop 1280px — khung lọc cắt mất
            nửa phải của ô thứ tư (đo headless 2026-10-06, scratchpad do-kt-cot.mjs). */}
        <div className="toolbar inv-filter-row inv-filter-extra">
          <select name="trangThai" value={b.trangThai} onChange={(e) => dat({ trangThai: e.target.value })} aria-label="Lọc theo trạng thái báo giá">
            <option value="">Báo giá: Tất cả</option><option value="converted">Đã chốt</option><option value="draft">Nháp</option><option value="lost">Không chốt</option><option value="other">Khác</option>
          </select>
          <select name="vat" value={b.vat} onChange={(e) => dat({ vat: e.target.value })} aria-label="Lọc theo hóa đơn VAT">
            <option value="">Hóa đơn VAT: Tất cả</option>
            <option value="chua-vat">Đã TT · chưa VAT</option>
            <option value="da-vat">Đã TT · đã có VAT</option>
            <option value="vat-chua-tt">Có HĐ VAT · chưa TT</option>
          </select>
          <select name="lenh" value={b.lenh} onChange={(e) => dat({ lenh: e.target.value })} aria-label="Lọc theo lệnh chi">
            <option value="">Lệnh chi: Tất cả</option>
            {Object.entries(NHAN_TINH_TRANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <label className="inv-date-filter"><span>Duyệt từ ngày</span><input type="date" name="tu" value={b.tu} max={b.den || undefined} onChange={(e) => dat({ tu: e.target.value })} /></label>
          <label className="inv-date-filter"><span>Đến ngày</span><input type="date" name="den" value={b.den} min={b.tu || undefined} onChange={(e) => dat({ den: e.target.value })} /></label>
          <span className="spacer" />
          <button className="btn btn-sm btn-ghost" type="button" disabled={!soBoLoc} onClick={xoaLoc} title={GOI_Y_XOA_LOC}>Xóa bộ lọc{soBoLoc ? <span className="inv-filter-count">{soBoLoc}</span> : null}</button>
        </div>
      </div>

      {err && <div className="err">⚠ {err} <button className="btn btn-sm" onClick={() => qc.invalidateQueries({ queryKey: ["inputInvoices"] })}>Thử lại</button></div>}
      {data?.meta.truncated && <div className="inv-in-warn" role="status">⚠ Chỉ hiện các khoản của báo giá mới nhất (đã chạm trần số báo giá một lượt) — còn khoản của báo giá cũ hơn chưa hiển thị.</div>}

      {isPending ? (
        <div className="skeleton-wrap">{Array.from({ length: 6 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div>
      ) : err && !data ? null : (   /* lỗi tải mà CHƯA có dữ liệu → chỉ hiện banner lỗi, không hiện stat 0 gây hiểu nhầm */
        <>
          <div className="stat-row">
            <Stat label="Tổng tiền đã duyệt" value={fmtMoney(tong)} />
            <Stat label="Đã thanh toán" value={fmtMoney(daTT)} tone="ok" active={b.thanhToan === "paid"} onClick={() => dat({ thanhToan: b.thanhToan === "paid" ? "" : "paid" })} title="Bấm để lọc khoản đã thanh toán" />
            <Stat label="Chưa thanh toán" value={fmtMoney(tong - daTT)} active={b.thanhToan === "unpaid"} onClick={() => dat({ thanhToan: b.thanhToan === "unpaid" ? "" : "unpaid" })} title="Bấm để lọc khoản chưa thanh toán" />
            {(choTra.length > 0 || b.lenh === "da-duyet") && (
              <Stat label={`Chờ thanh toán · ${choTra.length}`} value={fmtMoney(choTra.reduce((s, n) => s + n, 0))} active={b.lenh === "da-duyet"}
                    onClick={() => dat({ lenh: b.lenh === "da-duyet" ? "" : "da-duyet" })} title="Lệnh chi đã được duyệt — bấm để lọc rồi thanh toán" />
            )}
            <Stat label="Có chứng từ VAT" value={fmtMoney(coVat)} active={b.chungTu === "VAT"} onClick={() => dat({ chungTu: b.chungTu === "VAT" ? "" : "VAT" })} title="Bấm để lọc khoản có chứng từ VAT" />
            <Stat label="Số khoản" value={String(shown.length)} />
            {(soChuY > 0 || b.chuY) && (
              <Stat label="Cần chú ý" value={String(soChuY)} tone="danger" active={b.chuY} onClick={() => dat({ chuY: !b.chuY })}
                    title="Khoản đã có dữ liệu kế toán mà hàng bị bỏ duyệt, không còn trong báo giá, hoặc báo giá đã xoá — không cộng vào các thẻ tiền. Bấm để xem riêng." />
            )}
          </div>
          {b.chuY && <div className="inv-in-warn" role="status">Đang xem các khoản <b>CẦN CHÚ Ý</b> (hàng bị bỏ duyệt / không còn trong báo giá / báo giá đã xoá) — không cộng vào các thẻ tiền. Bấm thẻ “Cần chú ý” lần nữa để về danh sách chính.</div>}

          {shown.length === 0 ? (
            <div className="empty">
              {!coHangDuyet && !b.chuY && !soBoLoc
                ? <>Chưa có hàng nào được duyệt ở bảng nội bộ.{soChuY > 0 && <> Có {soChuY} khoản cần chú ý — bấm thẻ “Cần chú ý” để xem.</>}</>
                : <>Không có khoản nào khớp bộ lọc.{soBoLoc > 0 && <div style={{ marginTop: 10 }}><button className="btn btn-sm" onClick={xoaLoc} title={GOI_Y_XOA_LOC}>Xóa bộ lọc</button></div>}</>}
            </div>
          ) : (
            <>
              <BangCuonNgang className="list-wrap">
                <table className="list-table inv-in-table">
                  <thead><tr>{HEADERS.map((h) => {
                    const sk = SORT_COLS[h];
                    const cls = [LOP_TIEU_DE[h] ?? "", sk ? "sortable" : ""].filter(Boolean).join(" ") || undefined;
                    if (!sk) return <th key={h} scope="col" className={cls} title={GOI_Y_COT[h]}>{h}</th>;
                    const active = sortKey === sk;
                    return (
                      <th key={h} scope="col" className={cls} tabIndex={0} title={GOI_Y_COT[h] ?? "Bấm để sắp xếp"}
                          aria-sort={active ? (sortDir === 1 ? "ascending" : "descending") : "none"}
                          onClick={() => toggleSort(sk)}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSort(sk); } }}>
                        {h}{active ? (sortDir === 1 ? " ▲" : " ▼") : ""}
                      </th>
                    );
                  })}</tr></thead>
                  <tbody>
                    {hien.map((r) => {
                      const phu = [tenBangRieng(r.category, r.tableName), r.detail].filter(Boolean).join(" · ");
                      return (
                        <tr key={r.key} className={moDuocDong(r) ? "qrow" : undefined} title={moDuocDong(r) ? "Bấm để mở báo giá" : undefined}
                            onClick={moDuocDong(r) ? (e) => { if ((e.target as HTMLElement).closest(BO_QUA_BAM) || dangBoiDen()) return; moQuote(r); } : undefined}>
                          <td><strong>{r.sheetCode || r.quoteCode}</strong><div className="inv-in-sub">{r.sheetName || dash}</div></td>
                          <td className="inv-in-ten" title={r.title}><div>{r.title || dash}</div></td>
                          <td className="inv-in-kh">{r.customerName || r.customerCode || dash}{r.customerName && r.customerCode ? <div className="inv-in-sub">{r.customerCode}</div> : null}</td>
                          <td className="inv-in-hm" title={r.detail ?? undefined}>
                            <div>{r.name || dash}</div>
                            <div className="inv-in-sub"><span className={`extra-cat-badge cat-${r.category}`}>{LOAI_BANG[r.category] ?? r.category}</span>{phu && <span>{phu}</span>}</div>
                          </td>
                          <td className={r.ns ? "inv-in-ns" : undefined}>{r.ns || dash}</td>
                          <td className="num nowrap">{fmtSoLuong(r.quantity)}{r.days != null && r.days > 0 ? <div className="inv-in-sub">× {fmtSoLuong(r.days)} ngày</div> : null}{r.shifts != null && r.shifts > 0 ? <div className="inv-in-sub">× {fmtSoLuong(r.shifts)} ca</div> : null}</td>
                          <td className="num nowrap">{fmtMoney(r.unitPrice)}</td>
                          <td className="num nowrap"><strong>{fmtMoney(r.amount)}</strong></td>
                          <td className="num nowrap" title={nhanThue(r.chungTu, r.vatPercent ?? VAT_MAC_DINH)}>{r.chungTu ? fmtMoney(tienCoThue(r.amount, r.chungTu, r.vatPercent ?? VAT_MAC_DINH)) : dash}{r.chungTu === "VAT" && <div className="inv-in-sub">VAT {r.vatPercent ?? VAT_MAC_DINH}%</div>}</td>
                          <td className="inv-in-ct">
                            {r.chungTu ? <span className={`status ${r.chungTu === "VAT" ? "approved" : "pending"}`}>{NHAN_CHUNG_TU[r.chungTu]}</span> : dash}
                            {r.chungTu === "HDNS" && xemNhanSu && <div className="inv-in-sub"><a href={`#/personnel?q=${encodeURIComponent(r.sheetCode || r.quoteCode)}`} aria-label={`Hồ sơ nhân sự của ${r.sheetCode || r.quoteCode}`}>Hồ sơ nhân sự</a></div>}
                            {r.luuKho ? <div className="inv-in-sub"><span aria-hidden="true">📦</span> Lưu kho</div> : null}
                          </td>
                          <td className="inv-in-duyet nowrap">{fmtDate(r.approvedAt) || dash}{r.approvedByName ? <div className="inv-in-sub">{r.approvedByName}</div> : null}</td>
                          <td className="inv-in-dtt"><ODuyetTt r={r} /></td>
                          <td className="inv-in-kt">
                            {coTheMoHop(r) ? (
                              <button type="button" className="inv-in-kt-nut" data-ke-toan aria-haspopup="dialog"
                                      title={r.coTheGhi ? "Nhập số tiền chi, thanh toán, đính ảnh chứng từ, ghi chú" : `Xem khoản chi (chỉ xem)${r.lyDoKhoa ? ` — ${r.lyDoKhoa}` : ""}`}
                                      onClick={(e) => moHop(r, e.currentTarget)}>
                                <NoiDungKeToan r={r} />
                              </button>
                            ) : (
                              <span className="inv-in-kt-chu" title={r.lyDoKhoa ?? (canPay || canEdit ? undefined : "Chỉ xem — bạn không có quyền ghi khoản chi")}>
                                <NoiDungKeToan r={r} />
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </BangCuonNgang>
              <div className="list-foot">
                <span className="muted">Hiển thị {(trangNay - 1) * CO_TRANG + 1}–{(trangNay - 1) * CO_TRANG + hien.length} / {shown.length} khoản{shown.length !== rows.length ? ` (lọc từ ${rows.length})` : ""}</span>
                {soTrang > 1 && (
                  <div className="pager">
                    <button className="btn btn-sm" disabled={trangNay <= 1} onClick={() => setTrang(trangNay - 1)}>← Trước</button>
                    <span className="muted">Trang {trangNay}/{soTrang}</span>
                    <button className="btn btn-sm" disabled={trangNay >= soTrang} onClick={() => setTrang(trangNay + 1)}>Sau →</button>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}

      {hop && (
        <HopKhoanChi key={hop.key} row={hopRow ?? hop.row} mat={!hopRow} canPay={canPay} canEdit={canEdit}
                     onDong={dongHop} onDaLuu={daLuu} onNapLai={napLai} onThayDoi={datHopThayDoi} />
      )}
    </div>
  );
}
