// BẢNG CHI TIẾT NGHIỆM THU (BBNT) + gợi ý hồ sơ từ hàng HĐNS — phần THUẦN, test ở nghiemThu.test.ts.
import type { HangHdns, HangNghiemThu } from "./api";

export const DON_VI_NGHIEM_THU = ["Ca", "Ngày"] as const;
export const tienHang = (h: Pick<HangNghiemThu, "quantity" | "unitPrice">) => Math.round((h.quantity || 0) * (h.unitPrice || 0));
export const tongNghiemThu = (ds: HangNghiemThu[]) => ds.reduce((s, h) => s + tienHang(h), 0);
/** Dòng chưa nhập gì (vừa bấm "Thêm dòng") không gửi đi. */
export const hangCoNoiDung = (h: HangNghiemThu) => !!h.name.trim() || tienHang(h) > 0;

const LA_NGUOI = /^(người|nhân sự|nhân viên|ns|pg|pb|bạn)$/i;
const congNgay = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Hàng HĐNS trong báo giá → các ô điền sẵn của hồ sơ. Hàng tính theo NGƯỜI (ĐVT "người", "PG"… và số lượng > 1) thì mỗi hồ sơ là
 * MỘT người: lương = tiền của một người, không phải cả hàng. Mọi ô người dùng đều sửa lại được.
 */
export function goiYHoSo(h: HangHdns): { form: Record<string, string>; nghiemThu: HangNghiemThu[] } {
  const nhieuNguoi = LA_NGUOI.test((h.unit ?? "").trim()) && h.quantity > 1;
  const soNguoi = nhieuNguoi ? h.quantity : 1;
  const luong = Math.round(Math.min(h.amount / soNguoi, h.conLai || h.amount));
  const ngay = h.days && h.days > 0 ? h.days : 0, ca = h.shifts && h.shifts > 0 ? h.shifts : 0;
  const theoCa = ca > 0 || (!ngay && /\bca\b/i.test(h.unit ?? ""));
  const batDau = h.executionDate ?? "";
  return {
    form: {
      projectCode: h.projectCode, projectName: h.projectName, accountName: h.accountName, company: h.company,
      projectNameContract: h.detail ? `${h.name} (${h.detail})` : h.name,
      salary: luong > 0 ? String(luong) : "",
      workStart: batDau, workEnd: batDau && ngay > 1 ? congNgay(batDau, Math.ceil(ngay) - 1) : batDau,
    },
    nghiemThu: [{
      name: h.name, unit: theoCa ? "Ca" : "Ngày",
      quantity: (nhieuNguoi ? 1 : h.quantity || 1) * (ngay || 1) * (ca || 1), unitPrice: h.unitPrice,
    }],
  };
}
