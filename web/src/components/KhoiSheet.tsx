import { type ReactNode } from "react";
import * as M from "../lib/quoteMath";

/* ── MỘT LUỒNG = MỘT KHỐI GẬP ─────────────────────────────────────────────────────────────────
   Ba luồng nội bộ — Chi Phí HCM · Phí Khách Hàng · Báo Giá Hà Nội — trước đây vẽ MỞ SẴN hết, mỗi
   luồng kéo theo dải tab + nguyên một lưới Excel. Trang soạn báo giá dài ra mấy màn hình trong khi
   phần lớn thời gian người ta chỉ động vào MỘT luồng. Người dùng báo: "chổ thiết kế đang bị ngu
   trông không hiểu như nào và làm dài cái báo giá".

   Nay mỗi luồng là một khối GẬP, mặc định ĐÓNG, và tiêu đề tự nói đủ thứ cần biết:

       ▸ [Chi Phí HCM]   2 sheet · 12.500.000 → Quản lý dự án        [+ Thêm sheet]

   Đóng mà vẫn đọc được số tiền thì không phải mở ra mới biết — đó mới là chỗ tiết kiệm thật. Mở
   một khối không đóng khối khác: người ta có lúc cần đối chiếu hai luồng cạnh nhau.

   DÙNG CHUNG cho cả `ExtraTables` (HCM · Phí KH) lẫn `HnTables` (Hà Nội) là CỐ Ý — ba luồng phải
   trông và cư xử y hệt nhau, và trước đây chúng đã trôi khỏi nhau đúng theo cách này: khối HN tự
   vẽ thêm một dòng tổng mà hai khối kia không có.

   TÊN LỚP GIỮ NGUYÊN (`extra-cat-group` / `extra-cat-grouphead` / `extra-cat-badge` /
   `extra-cat-total`) — CSS nền ở public/style.css đang ĐÓNG BĂNG, và
   `AccountHnView.tongdongbo.test.tsx` đọc `.extra-cat-grouphead` để so số sheet. */

/** Từ bao nhiêu sheet trở lên thì mới dựng bảng tổng — xem `BangTongLuong`. Luồng có duyệt từng hàng (Chi phí HCM · Phí
 *  khách hàng, `daDuyet` có mặt) dựng ngay từ MỘT sheet: ở đó bảng nói thêm một thứ tiêu đề không có — tổng mọi hàng cạnh
 *  phần đã duyệt (chị Lan Anh 2026-12-07: "1 sheet hiện giờ ko thể hiện lên tổng cp"). */
const NGUONG_BANG_TONG = 2;

/** Một dòng của bảng tổng. `daDuyet` có mặt = luồng duyệt từng hàng → thêm cột "CP đã duyệt". */
export type DongTong = { ten: string; tong: number; daDuyet?: number };

export function KhoiSheet({
  loai,
  nhan,
  soSheet,
  tong,
  duoiTong,
  dangSua,
  mo,
  onDoiMo,
  giaiThich,
  nutThem,
  phuHieu,
  dieuKhien,
  cacSheet,
  nhanTong,
  children,
}: {
  /** hcm | khach | hanoi — quyết định màu badge (CSS nền đã có sẵn ba màu). */
  loai: string;
  nhan: string;
  soSheet: number;
  tong: number;
  /** Chữ nhạt sau số tiền, vd "→ Quản lý dự án". */
  duoiTong?: ReactNode;
  /** Khối đang chứa sheet được sửa → viền vàng (luật cũ của `.is-active`, giữ nguyên). */
  dangSua?: boolean;
  mo: boolean;
  onDoiMo: () => void;
  /** Câu giải thích ngắn, chỉ hiện khi MỞ — đóng thì nó chỉ làm dày tiêu đề. */
  giaiThich?: ReactNode;
  /** Nút "+ Thêm sheet" — nằm NGOÀI nút gập, vì <button> không lồng <button> được. */
  nutThem?: ReactNode;
  /** Thẻ trạng thái đứng ngay sau số tiền trên TIÊU ĐỀ — thấy được cả khi khối đang đóng. Dành cho
   *  thứ người ta cần liếc mà không phải mở, vd "Account đã gửi — chờ bạn DUYỆT". */
  phuHieu?: ReactNode;
  /** Khối điều khiển dán lên ĐẦU thân khối (giao việc / duyệt / trả lại). Trong thân chứ không
   *  trên tiêu đề: đó là hành động, mở ra mới làm; tiêu đề chỉ để đọc. */
  dieuKhien?: ReactNode;
  /** Tên + tổng của TỪNG sheet trong luồng, để dựng bảng tổng giống hệt "Tổng báo giá (N sheet)"
   *  của báo giá chính. Xem `BangTongLuong` bên dưới về lý do chỉ hiện khi có từ 2 sheet. */
  cacSheet?: DongTong[];
  /** Nhãn trước số tiền trên tiêu đề ("CP đã duyệt"). Có nhãn = số này KHÁC số trong bảng tổng nên luôn hiện, kể cả khi mở. */
  nhanTong?: string;
  children?: ReactNode;
}) {
  const coBangTong = !!cacSheet && cacSheet.length >= (cacSheet.some((s) => s.daDuyet !== undefined) ? 1 : NGUONG_BANG_TONG);
  return (
    <div className={`extra-cat-group khoi-sheet${dangSua && mo ? " is-active" : ""}${mo ? " dang-mo" : ""}`}>
      <div className="extra-cat-grouphead">
        <button type="button" className="khoi-sheet-nut" aria-expanded={mo} onClick={onDoiMo}>
          <span className="khoi-sheet-mui" aria-hidden="true">▸</span>
          <span className={`extra-cat-badge cat-${loai}`}>{nhan}</span>
          <span className="extra-cat-total" data-cat={loai}>
            {soSheet} sheet
            {/* TIỀN CHỈ HIỆN Ở MỘT CHỖ, và chỗ đó đổi theo trạng thái:
                 · ĐÓNG → ở đây, vì đó là cả mục đích của việc gập (không mở vẫn biết bao nhiêu);
                 · MỞ + có bảng tổng → trong bảng, ngay dưới những con số mà nó cộng.
                Mở mà in cả hai là lặp đúng kiểu người dùng đã kêu rườm rà. */}
            {soSheet > 0 && (nhanTong || !(mo && coBangTong)) && <> · {nhanTong ? `${nhanTong}: ` : ""}<strong>{M.fmtMoney(tong)}</strong> {duoiTong}</>}
            {/* Thẻ trạng thái nằm TRONG nút gập, ngay sau số tiền — cùng một cụm với tên khối.
                Để ngoài thì nó bị đẩy dạt sang phải cạnh "+ Thêm sheet" và đọc ra như thể thuộc
                về cái nút ấy. Thẻ chỉ là chữ, không bấm được, nên nằm trong <button> vô hại. */}
            {phuHieu}
          </span>
        </button>
        {nutThem}
      </div>
      {mo && (
        <>
          {dieuKhien}
          {giaiThich && <div className="khoi-sheet-note muted">{giaiThich}</div>}
          {children}
          {coBangTong && cacSheet && <BangTongLuong nhan={nhan} cacSheet={cacSheet} />}
        </>
      )}
    </div>
  );
}

/* ── BẢNG TỔNG CỦA MỘT LUỒNG ──────────────────────────────────────────────────────────────────
   Dựng theo đúng khuôn "Tổng báo giá (N sheet)" của báo giá chính (`.summary-table`): liệt kê
   từng sheet kèm số tiền, rồi một dòng Tổng cộng. Người dùng xin đúng cái này — "chưa có cái tổng
   như cái của báo giá chính cho từng cái".

   KHÔNG có VAT: đây là chi phí nội bộ, con số đổ sang Quản lý dự án là số trần (xem extraTableSum).

   Luồng KHÔNG duyệt từng hàng (Hà Nội ở đây): CHỈ hiện khi có TỪ 2 SHEET. Một sheet thì bảng này là một dòng cộng với một
   dòng tổng bằng đúng dòng đó — và bằng luôn con số đã ghi ở tiêu đề khối. In lại lần thứ ba là quay về đúng chỗ người
   dùng đã kêu rườm rà (số 4.204.000 từng hiện 3 lần trên một màn).

   Luồng CÓ duyệt (2026-12-22): hai cột — Tổng (mọi hàng) và CP đã duyệt (số đổ sang Quản lý dự án) — và hiện cả khi có một
   sheet. */
function BangTongLuong({ nhan, cacSheet }: { nhan: string; cacSheet: DongTong[] }) {
  const coDuyet = cacSheet.some((s) => s.daDuyet !== undefined);
  const cong = (f: (s: DongTong) => number) => cacSheet.reduce((a, s) => a + f(s), 0);
  return (
    <div className="khoi-sheet-tong">
      <h4>Tổng {nhan} ({cacSheet.length} sheet)</h4>
      <table className="summary-table">
        <thead><tr><th scope="col">STT</th><th scope="col">Sheet</th><th scope="col" style={{ textAlign: "right" }}>Tổng (VNĐ)</th>{coDuyet && <th scope="col" style={{ textAlign: "right" }}>CP đã duyệt (VNĐ)</th>}</tr></thead>
        <tbody>
          {cacSheet.map((s, i) => (
            <tr key={i}>
              <td style={{ textAlign: "center" }}>{i + 1}</td>
              <td>{s.ten}</td>
              <td style={{ textAlign: "right" }}>{M.fmtMoney(s.tong)}</td>
              {coDuyet && <td style={{ textAlign: "right" }}>{M.fmtMoney(s.daDuyet ?? 0)}</td>}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={2}><strong>Tổng cộng</strong></td><td style={{ textAlign: "right" }}><strong>{M.fmtMoney(cong((s) => s.tong))}</strong></td>{coDuyet && <td style={{ textAlign: "right" }}><strong>{M.fmtMoney(cong((s) => s.daDuyet ?? 0))}</strong></td>}</tr>
        </tfoot>
      </table>
    </div>
  );
}
