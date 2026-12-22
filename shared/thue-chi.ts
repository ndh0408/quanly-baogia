// THUẾ CỦA MỘT KHOẢN CHI NỘI BỘ — một luật cho máy chủ và web (chị Lan Anh 2026-12-07: "thêm cột thành tiền có thuế
// (tùy loại thuế)"). Loại thuế suy từ cột CHỨNG TỪ của hàng:
//   · VAT   → tiền + VAT, theo % VAT truyền vào (mặc định lấy VAT của báo giá; kế toán sửa được ở hộp Khoản chi).
//   · HDNS  → tiền trong bảng là số THỰC NHẬN của người làm; tiền có thuế = thực nhận + thuế TNCN. Cùng công thức với trang
//             Nhân sự (projectRef.computeTax): thuế = thực nhận / 9, tức 10% của số trước thuế.
//   · TM    → tiền mặt, không có thuế: đúng bằng thành tiền.
//   · chưa chọn chứng từ → null (chưa biết loại thuế thì không đoán con số).
//
// ⚠️ HAI BẢN GIỐNG HỆT NHAU: shared/thue-chi.ts (web) và src/thue-chi.ts (máy chủ). Không gộp được: tsconfig.build.json đặt
// rootDir="src" nên shared/ không vào dist/ — src/ import shared/ là bản production không dựng được. Sửa thì sửa CẢ HAI;
// tests/shared-src-giong-nhau.test.js bắt lệch.

export type LoaiChungTuChi = "VAT" | "HDNS" | "TM";

/** % VAT khi báo giá không khai (cùng mặc định với cột Quote.vatPercent). */
export const VAT_MAC_DINH = 8;
/** Các mức VAT kế toán chọn được cho từng khoản (chủ repo 2026-12-22). */
export const MUC_VAT = [8, 10] as const;
/** % VAT đang áp cho một khoản: mức kế toán đã chọn → % của báo giá → mặc định. */
export const thueSuatVat = (rieng: unknown, baoGia: unknown): number => Number(rieng ?? baoGia ?? VAT_MAC_DINH);

/** Thuế TNCN của khoản HĐNS, tính từ số THỰC NHẬN (khấu trừ 10% trên số trước thuế → thực nhận / 9). */
export const thueTncn = (thucNhan: number): number => Math.round(thucNhan / 9);

/** Tiền thuế của khoản; null khi chưa chọn chứng từ. */
export function thueKhoanChi(tien: number, chungTu: unknown, vatPercent: unknown): number | null {
  if (chungTu === "VAT") return Math.round((tien * (Number(vatPercent) || 0)) / 100);
  if (chungTu === "HDNS") return thueTncn(tien);
  if (chungTu === "TM") return 0;
  return null;
}

/** Thành tiền CÓ THUẾ; null khi chưa chọn chứng từ. */
export function tienCoThue(tien: number, chungTu: unknown, vatPercent: unknown): number | null {
  const thue = thueKhoanChi(tien, chungTu, vatPercent);
  return thue == null ? null : tien + thue;
}

/** Diễn giải ngắn cho tooltip: "VAT 8%", "Thuế TNCN 10%", "Không thuế". */
export function nhanThue(chungTu: unknown, vatPercent: unknown): string {
  if (chungTu === "VAT") return `VAT ${Number(vatPercent) || 0}%`;
  if (chungTu === "HDNS") return "Thuế TNCN 10%";
  if (chungTu === "TM") return "Tiền mặt — không thuế";
  return "Chưa chọn chứng từ";
}
