// Tệp Excel xuất ra có tab "Tổng Báo Giá" đứng ĐẦU (2026-12-22), nên `wb.worksheets[0]` không còn là trang báo giá thứ nhất.
/** Trang báo giá thứ `i` (0 = trang đầu) của tệp xuất — bỏ qua tab tổng. Tệp mẫu / tệp không có tab tổng: đúng tab thứ `i`. */
export const trangBaoGia = (wb, i = 0) => wb.worksheets.filter((ws) => !/^Tổng Báo Giá( \(\d+\))?$/.test(ws.name))[i];
