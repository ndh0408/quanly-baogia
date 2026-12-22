import type { QueryClient } from "@tanstack/react-query";
import type { InputInvoicesResp, KhoanChiDto } from "./api";

/** Vá cache danh sách Hóa đơn đầu vào bằng các dòng máy chủ vừa trả (khớp khoá) — trang Hóa đơn đầu vào và Duyệt chi dùng chung. */
export function vaKhoan(qc: QueryClient, ds: KhoanChiDto[]) {
  const theoKhoa = new Map(ds.map(({ key, quoteId: _q, side: _s, rid: _r, ...keToan }) => [key, keToan]));
  qc.setQueryData<InputInvoicesResp>(["inputInvoices"], (cu) => cu && { ...cu, data: cu.data.map((r) => { const v = theoKhoa.get(r.key); return v ? { ...r, ...v } : r; }) });
}
