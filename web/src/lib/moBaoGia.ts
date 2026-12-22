// MỞ BÁO GIÁ TỪ MỘT DÒNG BẢNG (Quản lý dự án · Hóa đơn đầu ra · Hóa đơn đầu vào) — chị Lan Anh 2026-12-07: "khi nhấn vô sẽ
// mở đúng sheet". Mỗi dòng của các trang đó là MỘT sheet, nên liên kết mang theo id sheet: #/quotes/12?sheet=345. Trình soạn
// đọc lại bằng sheetTuHash; id không còn (sheet vừa bị xoá) thì về sheet đầu như cũ.

/** Địa chỉ mở báo giá, kèm sheet nếu biết. */
export const linkBaoGia = (quoteId: number, sheetId?: number | null) => `#/quotes/${quoteId}${sheetId ? `?sheet=${sheetId}` : ""}`;

/** Id sheet trong địa chỉ hiện tại; null khi không có / không phải số. */
export function sheetTuHash(hash: string): number | null {
  const v = Number(new URLSearchParams(hash.split("?")[1] || "").get("sheet"));
  return Number.isInteger(v) && v > 0 ? v : null;
}

/** Vị trí sheet cần mở trong danh sách; không thấy → 0 (sheet đầu). */
export function viTriSheet(sheets: ReadonlyArray<{ id?: number | null }>, sheetId: number | null): number {
  if (sheetId == null) return 0;
  return Math.max(0, sheets.findIndex((s) => s.id === sheetId));
}

/**
 * Người dùng vừa BÔI ĐEN chữ trong bảng (để copy mã PO, số hóa đơn…) — thả chuột sau khi bôi cũng phát sự kiện `click`, và
 * mở báo giá lúc đó là mất luôn phần đang chọn.
 */
export function dangBoiDen(): boolean {
  const s = typeof window !== "undefined" ? window.getSelection?.() : null;
  return !!s && !s.isCollapsed && s.toString().trim() !== "";
}
