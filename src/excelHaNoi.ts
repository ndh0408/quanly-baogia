// EXCEL PHẦN HÀ NỘI — tệp Account Hà Nội tải về (chủ repo 2026-12-23: "account hn chưa tải được excel của họ").
//
// Dùng LẠI bộ dựng Excel báo giá (src/excel.ts, cùng tệp mẫu của công ty) nên cột, màu, công thức giống lưới trên web và nạp lại
// được bằng "Nhập từ Excel". Đây là bản NỘI BỘ: `banHaNoi` bảo excel.ts bỏ thư đầu, khối kính gửi, VAT, Thành Tiền và chân trang.
//
// CHỈ đưa vào những gì Account HN vốn được xem (presentQuoteForAccountHn): mã, tiêu đề, bảng của họ. Không khách hàng, không
// người gửi, không giá bán. Cột nội bộ (duyệt, chứng từ, ảnh thanh toán…) không vào tệp.
import { codeLabelXuat } from "./quoteCode.js";
import { mauCuaBang } from "./quoteUtils.js";

export type MauCoMa = { id: number; companyId: number; code: string };
const COT = ["kind", "label", "name", "detail", "unit", "quantity", "quantityExact", "unitPrice", "days", "shifts", "notes", "formulas"] as const;
type Hang = Record<string, unknown>;
type BangHn = { name?: string | null; templateId?: number | null; groupSubtotal?: boolean; items?: Hang[] };

/** Nhóm có Số Lượng khác 1 (trống / 0 tính như 1 — cùng luật với hệ số nhóm của lưới). */
const nhomNhanHeSo = (it: Hang) => (it?.kind === "section" || it?.kind === "subsection") && ![0, 1].includes(Number(it.quantity ?? 1) || 0);

/** Phần Hà Nội của một báo giá → "báo giá" cho buildQuoteBuffer. Không bảng nào thì `sheets` rỗng — nơi gọi báo lỗi. */
export function thanExcelHaNoi(q: { id: number; quoteNumber?: string | null; projectCode?: string | null; projectVersion?: number | null; status?: string | null; title?: string | null; companyId?: number | null; hnTables?: unknown }, dsMau: MauCoMa[]) {
  const bang = (Array.isArray(q.hnTables) ? q.hnTables : []) as BangHn[];
  return {
    id: q.id,
    banHaNoi: true,
    quoteNumber: codeLabelXuat(q as Parameters<typeof codeLabelXuat>[0]),
    title: q.title ?? "",
    vatPercent: 0,
    showTotals: bang.length > 1,   // một sheet thì tổng của nó đã nằm ngay dưới bảng, như màn Hà Nội
    sheets: bang.map((t, i) => {
      const items = (t.items || []).filter(Boolean);
      return {
        order: i,
        name: t.name || `Bảng ${i + 1}`,
        template: { code: mauCuaBang(t, q.companyId, dsMau)?.code },
        // Tổng phần Hà Nội KHÔNG nhân Số Lượng nhóm (extraTableSum, cả web lẫn máy chủ), còn tệp báo giá bật cờ này thì nhân.
        // Có nhóm SL khác 1 → tắt cờ trong tệp: ô tiền của hàng nhóm để trống, Tổng Cộng bằng đúng số trên màn hình.
        groupSubtotal: !!t.groupSubtotal && !items.some(nhomNhanHeSo),
        items: items.map((it, order) => ({ order, ...Object.fromEntries(COT.filter((k) => it[k] !== undefined).map((k) => [k, it[k]])) })),
      };
    }),
  };
}
