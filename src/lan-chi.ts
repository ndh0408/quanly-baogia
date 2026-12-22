// LỆNH CHI TỪNG LẦN của một khoản (trang Hóa đơn đầu vào ↔ Duyệt chi) — luật chung cho máy chủ và web.
//
// Luồng (chủ repo 2026-12-22): account duyệt hàng trong báo giá → kế toán NHẬP SỐ TIỀN muốn chi, lệnh treo CHỜ DUYỆT → người
// duyệt thanh toán đồng ý / không (thấy số này trên tổng tiền của khoản) → quay về trang kế toán, kế toán bấm THANH TOÁN —
// lúc đó mới là tiền ra. Khoản 10 triệu chi lần 1 là 5 triệu thì lần sau thêm lần 2, lần 3… (không giới hạn ở hai).
//
// ⚠️ HAI BẢN GIỐNG HỆT NHAU: shared/lan-chi.ts (web) và src/lan-chi.ts (máy chủ). Không gộp được: tsconfig.build.json đặt
// rootDir="src" nên shared/ không vào dist/ — src/ import shared/ là bản production không dựng được. Sửa thì sửa CẢ HAI;
// tests/shared-src-giong-nhau.test.js bắt lệch.
import { loaiChungTu, tienCoThue } from "./thue-chi.js";

export type TrangThaiLan = "cho-duyet" | "tu-choi" | "da-duyet" | "da-chi";
type DauLan = { duyetLuc?: string | null; tuChoiLuc?: string | null; chiLuc?: string | null };

/** Lần chi đang ở bước nào. Đã chi thắng mọi dấu khác: tiền đã ra. */
export const trangThaiLan = (d: DauLan): TrangThaiLan =>
  d.chiLuc ? "da-chi" : d.duyetLuc ? "da-duyet" : d.tuChoiLuc ? "tu-choi" : "cho-duyet";

export const NHAN_TRANG_THAI_LAN: Record<TrangThaiLan, string> = {
  "cho-duyet": "Chờ duyệt chi", "tu-choi": "Không duyệt", "da-duyet": "Đã duyệt — chờ thanh toán", "da-chi": "Đã thanh toán",
};

/**
 * TỔNG PHẢI TRẢ của khoản, tức mẫu số của "đã chi / tổng": hàng chứng từ VAT trả cho nhà cung cấp gồm cả VAT; HĐNS thì tiền
 * trong bảng là số THỰC NHẬN — đúng bằng tiền trả cho người làm (thuế TNCN nộp riêng); TM / chưa chọn = thành tiền.
 */
export const tongPhaiTra = (tien: number, chungTu: unknown, vatPercent: unknown): number =>
  loaiChungTu(chungTu) === "VAT" ? tienCoThue(tien, chungTu, vatPercent) ?? tien : tien;

/** Cộng tiền các lần theo trạng thái. `conLai` không âm: chi lố thì hiện ở `lo`. */
export function congLanChi(ds: ({ amount: number } & DauLan)[], phaiTra: number) {
  const tong = (t: TrangThaiLan[]) => ds.reduce((s, d) => s + (t.includes(trangThaiLan(d)) ? d.amount : 0), 0);
  const daChi = tong(["da-chi"]), daDuyet = tong(["da-duyet"]), choDuyet = tong(["cho-duyet"]);
  const daDat = daChi + daDuyet + choDuyet;   // tiền đã có lệnh (kể cả đang chờ) — lần mới gợi ý phần CÒN LẠI sau số này
  return { daChi, daDuyet, choDuyet, conLai: Math.max(0, phaiTra - daDat), lo: Math.max(0, daDat - phaiTra) };
}
