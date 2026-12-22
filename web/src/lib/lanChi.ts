// LỆNH CHI TỪNG LẦN — phần thuần phía trình duyệt, dùng chung cho trang Hóa đơn đầu vào (kế toán lập lệnh, bấm Thanh toán)
// và trang Duyệt chi (người duyệt thanh toán). Luật gốc ở shared/lan-chi.ts + src/khoanChi.ts (gopLanChi / quyetLanChi).
//
// Hộp Khoản chi giữ phần sửa ở dạng BẢN VÁ theo từng lần (sua / xoa / them), không giữ bản sao cả danh sách: người duyệt vừa
// duyệt, hay kế toán khác vừa thêm một lần, thì hộp đang mở vẫn hiện đúng và lần Lưu sau không xoá mất lần của họ.
import type { HinhThucChi, InputInvoiceRow, LanChi, LanChiGui } from "./api";
import { congLanChi, tongPhaiTra, trangThaiLan } from "../../../shared/lan-chi";
import { VAT_MAC_DINH } from "../../../shared/thue-chi";

export { trangThaiLan, congLanChi, NHAN_TRANG_THAI_LAN, type TrangThaiLan } from "../../../shared/lan-chi";

/** Lần chi MỚI đang gõ trong hộp; `tien` = 0 là ô còn trống (không gửi). */
export type LanMoi = { khoa: string; tien: number; date: string; method: HinhThucChi; note: string };
export type VaLan = { tien?: number; date?: string; method?: HinhThucChi; note?: string; chi?: boolean };
export type NhapLan = { sua?: Record<string, VaLan>; xoa?: string[]; them?: LanMoi[] };

type DongLan = Pick<InputInvoiceRow, "amount" | "chungTu" | "vatPercent"> & { paid?: boolean; paymentParts?: LanChi[] };
export const cacLan = (r: { paymentParts?: LanChi[] }): LanChi[] => r.paymentParts ?? [];
export const phaiTraCua = (r: Pick<DongLan, "amount" | "chungTu" | "vatPercent">): number => tongPhaiTra(r.amount, r.chungTu, r.vatPercent ?? VAT_MAC_DINH);
/** Khoản đã chi xong từ trước khi có lệnh chi — không có gì để lập lệnh nữa. */
export const chiTuTruoc = (r: { paid?: boolean; paymentParts?: LanChi[] }): boolean => !!r.paid && !cacLan(r).length;

const thanhGui = (d: LanChi, v: VaLan = {}): LanChiGui => ({
  id: d.id, date: (v.date ?? d.date) || null, amount: v.tien ?? d.amount, method: v.method ?? d.method,
  note: (v.note ?? d.note ?? "").trim() || null, chi: v.chi ?? !!d.chiLuc,
});

/** Danh sách gửi máy chủ sau khi áp bản vá — `null` = không đổi gì. */
export function ganNhapLan(r: { paymentParts?: LanChi[] }, n: NhapLan | undefined): LanChiGui[] | null {
  if (!n) return null;
  const cu = cacLan(r), xoa = new Set(n.xoa ?? []);
  const sau = cu.filter((d) => !xoa.has(d.id)).map((d) => thanhGui(d, n.sua?.[d.id]));
  for (const m of n.them ?? []) if (m.tien > 0) sau.push({ date: m.date || null, amount: m.tien, method: m.method, note: m.note.trim() || null });
  return JSON.stringify(sau) === JSON.stringify(cu.map((d) => thanhGui(d))) ? null : sau;
}
/** Phần gõ dở không gửi được: lần đang có mà xoá trắng số tiền, hoặc lần mới có ngày / ghi chú mà chưa có số tiền. */
export const lanGoDo = (n: NhapLan | undefined): boolean =>
  !!n && (Object.values(n.sua ?? {}).some((v) => v.tien === 0) || (n.them ?? []).some((m) => !m.tien && !!(m.date || m.note.trim())));
/** Lưu lần này có gửi lệnh mới (thêm lần, hoặc đổi số tiền) đi chờ duyệt không — để nút ghi đúng việc sắp làm. */
export const coLenhMoi = (r: { paymentParts?: LanChi[] }, gui: LanChiGui[] | null | undefined): boolean =>
  !!gui?.some((g) => { const c = g.id ? cacLan(r).find((d) => d.id === g.id) : undefined; return !c || c.amount !== g.amount || (trangThaiLan(c) === "tu-choi" && (c.date !== g.date || c.method !== g.method || c.note !== g.note)); });

/** Bản chụp phần KẾ TOÁN nhập của các lần (không gồm dấu duyệt) — so xung đột giữa hai kế toán. */
export const chupLan = (r: { paymentParts?: LanChi[] }): string => JSON.stringify(cacLan(r).map((d) => thanhGui(d)));

// ── TÌNH TRẠNG LỆNH của cả khoản: việc đáng chú ý nhất với kế toán đứng trước ────────────────────────────────────────
export type TinhTrangLenh = "chua-gui" | "cho-duyet" | "tu-choi" | "da-duyet" | "dang-chi" | "xong";
export const NHAN_TINH_TRANG: Record<TinhTrangLenh, string> = {
  "chua-gui": "Chưa gửi lệnh", "cho-duyet": "Đang chờ duyệt", "tu-choi": "Không duyệt", "da-duyet": "Đã duyệt — chờ thanh toán", "dang-chi": "Đã chi một phần", "xong": "Đã chi xong",
};
/** Tình trạng + lần chi mà nó nói tới (`lan` = số thứ tự, từ 1). */
export function tinhTrangLenh(r: { paid?: boolean; paymentParts?: LanChi[] }): { tt: TinhTrangLenh; lan: number; d: LanChi | null } {
  const ds = cacLan(r);
  const tim = (t: ReturnType<typeof trangThaiLan>) => ds.findIndex((d) => trangThaiLan(d) === t);
  for (const t of ["da-duyet", "tu-choi", "cho-duyet"] as const) { const i = tim(t); if (i >= 0) return { tt: t, lan: i + 1, d: ds[i] }; }
  if (r.paid) return { tt: "xong", lan: ds.length, d: ds.at(-1) ?? null };
  return ds.length ? { tt: "dang-chi", lan: ds.length, d: ds.at(-1)! } : { tt: "chua-gui", lan: 0, d: null };
}
/** Ngày thanh toán gần nhất 'YYYY-MM-DD' theo các lần đã chi; khoản chi từ trước không có thì `null` (dùng paidAt). */
export const ngayTraGanNhat = (r: { paymentParts?: LanChi[] }): string | null =>
  cacLan(r).filter((d) => d.chiLuc && d.date).map((d) => d.date!).sort().at(-1) ?? null;
export const congCua = (r: DongLan) => congLanChi(cacLan(r), phaiTraCua(r));
