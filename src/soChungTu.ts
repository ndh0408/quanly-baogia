// SỐ CHỨNG TỪ THEO THÁNG — "Số: 2026/12/001-GN / 2026/12/001-CLF" (chị Lan Anh 2026-12-07): năm/tháng của chứng từ, số thứ
// tự bắt đầu lại từ 001 mỗi tháng, đuôi là mã công ty (Company.quotePrefix). Hai công ty đếm RIÊNG.
//
// Dùng cho hợp đồng dịch vụ (tháng lấy theo ngày BẮT ĐẦU thời hạn thực hiện — src/services/personnelService.ts).
//
// Cùng cách khoá hàng nguyên tử với `nextQuoteNumber`: upsert + increment trong transaction của người gọi, nên hai người bấm
// Lưu cùng lúc không bao giờ nhận cùng một số, và lưu hỏng thì số quay về.
import { prisma, type TxClient } from "./db.js";
import { ngayThangNamVN } from "./vnTime.js";

export type LoaiChungTu = "hdns";

/** Số hợp đồng theo khuôn mới. Số cũ gõ tay ("12/2026", "05/HĐDV") không khớp và được giữ nguyên cách in cũ. */
export const KHUON_SO_THANG = /^\d{4}\/\d{2}\/\d{3,}-[A-Z0-9]+$/;

export type CongTyChungTu = { name: string; tienTo: string };

/**
 * Công ty của một hồ sơ. `PersonnelRecord.company` là CHỮ (chép tên công ty lúc chọn dự án), nên khớp theo tên / tên tắt /
 * mã, không phân biệt hoa thường. Không khớp công ty nào → null: người gọi KHÔNG được tự đoán "GN" để cấp số.
 */
export async function congTyTheoTen(ten: unknown, db: Pick<TxClient, "company"> = prisma): Promise<CongTyChungTu | null> {
  const t = typeof ten === "string" ? ten.trim().toLocaleLowerCase("vi") : "";
  if (!t) return null;
  const ds = await db.company.findMany({ select: { name: true, shortName: true, code: true, quotePrefix: true } });
  const c = ds.find((x) => [x.name, x.shortName, x.code].some((v) => (v ?? "").trim().toLocaleLowerCase("vi") === t));
  const tienTo = (c?.quotePrefix ?? "").trim().toUpperCase();
  return c && /^[A-Z0-9]+$/.test(tienTo) ? { name: c.name, tienTo } : null;
}

/**
 * Cấp số kế tiếp của (loại, công ty, tháng). `daDung` trả true khi số đã nằm trên một chứng từ khác — gặp số gõ tay
 * trước đó thì nhảy qua, không cấp trùng.
 */
export async function capSoTheoThang(
  p: { loai: LoaiChungTu; tienTo: string; ngay: Date },
  db: TxClient,
  daDung: (so: string) => Promise<boolean>,
): Promise<string> {
  const { nam, thang } = ngayThangNamVN(p.ngay);
  for (let lan = 0; lan < 500; lan++) {
    const dem = await db.documentCounter.upsert({
      where: { kind_prefix_year_month: { kind: p.loai, prefix: p.tienTo, year: nam, month: thang } },
      create: { kind: p.loai, prefix: p.tienTo, year: nam, month: thang, value: 1 },
      update: { value: { increment: 1 } },
    });
    const so = `${nam}/${String(thang).padStart(2, "0")}/${String(dem.value).padStart(3, "0")}-${p.tienTo}`;
    if (!(await daDung(so))) return so;
  }
  throw new Error(`Không cấp được số chứng từ ${p.loai} ${nam}/${thang}-${p.tienTo}: 500 số liên tiếp đã dùng`);
}
