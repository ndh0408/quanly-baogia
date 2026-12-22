// ┌─────────────────────────────────────────────────────────────────────────────┐
// │ src/vnTime.ts — MỐC THỜI GIAN THEO GIỜ VIỆT NAM, dùng cho mọi thứ ĐÁNH SỐ.  │
// │                                                                              │
// │ VÌ SAO PHẢI CÓ: container production chạy ở UTC (`TZ` rỗng — đo trên VM dev  │
// │ 2026-09-07: `date` == `date -u`). Nên `new Date().getFullYear()` là năm UTC.  │
// │ Từ 00:00 tới 07:00 giờ Việt Nam ngày 1/1, UTC VẪN đang ở 31/12 năm cũ ⇒ mã   │
// │ báo giá / mã dự án / mã khách hàng cấp trong bảy tiếng đó mang NĂM CŨ và rơi  │
// │ vào ĐÚNG ô bộ đếm của năm cũ — số nhảy tiếp 004, 005 thay vì reset về 001.    │
// │ Đó là bảy tiếng mỗi năm cho ra dữ liệu sai mà không ai để ý.                  │
// │                                                                              │
// │ CỐ Ý DÙNG BÙ +7 CỐ ĐỊNH, KHÔNG DÙNG `Intl`/múi giờ IANA: Việt Nam là UTC+7   │
// │ quanh năm và CHƯA TỪNG có giờ mùa hè kể từ 1975, nên phép bù là chính xác     │
// │ tuyệt đối. Còn `Intl.DateTimeFormat` cần bộ dữ liệu ICU đầy đủ — ảnh alpine   │
// │ có thể build với small-icu và khi đó nó âm thầm rơi về UTC, tức lỗi y hệt     │
// │ cái đang vá, nhưng khó thấy hơn.                                             │
// └─────────────────────────────────────────────────────────────────────────────┘
const BU_VN_MS = 7 * 60 * 60 * 1000;

/** `Date` đã dịch sang giờ VN — CHỈ đọc qua các hàm `getUTC*` (xem chú thích đầu tệp). */
const nowVN = (d: Date = new Date()) => new Date(d.getTime() + BU_VN_MS);

/** Năm theo lịch Việt Nam. Đây là năm dùng để khoá bộ đếm và để ghép vào mã. */
export const namVN = (d?: Date) => nowVN(d).getUTCFullYear();
/** Khoảng [đầu năm, đầu năm sau) theo giờ VN, để lọc ở CSDL khớp đúng `namVN`. */
export const khoangNamVN = (nam: number) => ({ gte: new Date(`${nam}-01-01T00:00:00+07:00`), lt: new Date(`${nam + 1}-01-01T00:00:00+07:00`) });

/**
 * NGÀY HÔM NAY THEO LỊCH VIỆT NAM, biểu diễn là NỬA ĐÊM UTC của ngày đó (MONEY-07 / XLSX-11).
 *
 * Ngày chứng từ (Quote.quoteDate) là một NGÀY, không phải thời điểm: editor cắt 10 ký tự ISO, Excel
 * đọc getDate() trên container UTC. Lưu `new Date()` thì báo giá tạo/nhân bản lúc 00:00–06:59 giờ VN
 * mang ngày HÔM QUA trên cả hai chỗ. Nửa đêm UTC của ngày VN thì mọi cách đọc đều ra đúng ngày VN.
 */
export function homNayVN(d?: Date) {
  const t = nowVN(d);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
}

/** Hai số cuối của năm VN: 2026 → "26". */
export const namNganVN = (d?: Date) => String(namVN(d)).slice(-2);

/** Ngày/tháng/năm theo lịch Việt Nam của một mốc thời gian (XLSX-11 — ngày in trên tệp gửi khách). */
export function ngayThangNamVN(d: Date | string | number) {
  const t = nowVN(d instanceof Date ? d : new Date(d));
  return { ngay: t.getUTCDate(), thang: t.getUTCMonth() + 1, nam: t.getUTCFullYear() };
}

/** "MMDD" theo lịch Việt Nam — dùng đặt tên file tải về (tháng rồi tới ngày). */
export function thangNgayVN(d?: Date) {
  const t = nowVN(d);
  return `${String(t.getUTCMonth() + 1).padStart(2, "0")}${String(t.getUTCDate()).padStart(2, "0")}`;
}

/**
 * 'YYYY-MM-DD' là NGÀY LỊCH CÓ THẬT trong 2000–2100 — không nhận 2026-02-30, không nhận dd/mm/yyyy. Dùng cho các
 * trường NGÀY THUẦN (cột @db.Date, vd Ngày hóa đơn của Hóa đơn đầu vào): không có giờ nên không có múi giờ.
 */
export function laNgayLich(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (y < 2000 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
