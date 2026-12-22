// THUẾ CỦA MỘT KHOẢN CHI NỘI BỘ — một luật cho máy chủ và web (chị Lan Anh 2026-12-07: "thêm cột thành tiền có thuế
// (tùy loại thuế)"). Loại thuế suy từ cột CHỨNG TỪ của hàng:
//   · VAT   → tiền + VAT. Mức: người soạn chọn VAT 8% / VAT 10% ngay ở cột CHỨNG TỪ (mã "VAT8" / "VAT10"); hàng cũ mang mã
//             "VAT" trần thì theo VAT của báo giá; kế toán chọn mức riêng ở hộp Khoản chi thì mức đó thắng.
//   · HDNS  → tiền trong bảng là số THỰC NHẬN của người làm; tiền có thuế = thực nhận + thuế TNCN. Cùng công thức với trang
//             Nhân sự (projectRef.computeTax): thuế = thực nhận / 9, tức 10% của số trước thuế.
//   · TM    → tiền mặt, không có thuế: đúng bằng thành tiền.
//   · chưa chọn chứng từ → null (chưa biết loại thuế thì không đoán con số).
//
// ⚠️ HAI BẢN GIỐNG HỆT NHAU: shared/thue-chi.ts (web) và src/thue-chi.ts (máy chủ). Không gộp được: tsconfig.build.json đặt
// rootDir="src" nên shared/ không vào dist/ — src/ import shared/ là bản production không dựng được. Sửa thì sửa CẢ HAI;
// tests/shared-src-giong-nhau.test.js bắt lệch.

export type LoaiChungTuChi = "VAT" | "HDNS" | "TM";
/** Các mã lưu được ở `chungTu` của hàng (chị Lan Anh 2026-12-22: "luật năm nay đổi, thêm VAT8% và VAT10%"). */
export const MA_CHUNG_TU = ["VAT8", "VAT10", "VAT", "HDNS", "TM"] as const;
/** Mã ở cột CHỨNG TỪ → LOẠI chứng từ. Mọi chỗ hỏi "hàng này có phải VAT không" đi qua đây, đừng so thẳng với "VAT". */
export const loaiChungTu = (ma: unknown): LoaiChungTuChi | null =>
  ma === "VAT" || ma === "VAT8" || ma === "VAT10" ? "VAT" : ma === "HDNS" || ma === "TM" ? ma : null;
/** Mức VAT nằm trong mã; null: mã không mang mức. */
export const mucVatCuaMa = (ma: unknown): number | null => (ma === "VAT8" ? 8 : ma === "VAT10" ? 10 : null);

/** % VAT khi báo giá không khai (cùng mặc định với cột Quote.vatPercent). */
export const VAT_MAC_DINH = 8;
/** Các mức VAT kế toán chọn được cho từng khoản (chủ repo 2026-12-22). */
export const MUC_VAT = [8, 10] as const;
/** % VAT đang áp cho một khoản: mức kế toán chọn riêng → mức ở cột CHỨNG TỪ của hàng → % của báo giá → mặc định. */
export const thueSuatVat = (rieng: unknown, maChungTu: unknown, baoGia: unknown): number =>
  Number(rieng ?? mucVatCuaMa(maChungTu) ?? baoGia ?? VAT_MAC_DINH);

/** Thuế TNCN của khoản HĐNS, tính từ số THỰC NHẬN (khấu trừ 10% trên số trước thuế → thực nhận / 9). */
export const thueTncn = (thucNhan: number): number => Math.round(thucNhan / 9);

/** Tiền thuế của khoản; null khi chưa chọn chứng từ. `vatPercent` là mức ĐÃ tính qua `thueSuatVat`. */
export function thueKhoanChi(tien: number, chungTu: unknown, vatPercent: unknown): number | null {
  const loai = loaiChungTu(chungTu);
  if (loai === "VAT") return Math.round((tien * (Number(vatPercent) || 0)) / 100);
  if (loai === "HDNS") return thueTncn(tien);
  if (loai === "TM") return 0;
  return null;
}

/** Thành tiền SAU THUẾ; null khi chưa chọn chứng từ. */
export function tienCoThue(tien: number, chungTu: unknown, vatPercent: unknown): number | null {
  const thue = thueKhoanChi(tien, chungTu, vatPercent);
  return thue == null ? null : tien + thue;
}

/** Diễn giải ngắn cho tooltip: "VAT 8%", "Thuế TNCN 10%", "Không thuế". */
export function nhanThue(chungTu: unknown, vatPercent: unknown): string {
  const loai = loaiChungTu(chungTu);
  if (loai === "VAT") return `VAT ${Number(vatPercent) || 0}%`;
  if (loai === "HDNS") return "Thuế TNCN 10%";
  if (loai === "TM") return "Tiền mặt — không thuế";
  return "Chưa chọn chứng từ";
}
