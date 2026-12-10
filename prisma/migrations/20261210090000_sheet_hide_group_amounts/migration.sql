-- Ô tích "Ẩn số tiền ở hàng nhóm" theo TỪNG SHEET (kế toán đề nghị 2026-12-10): số Đơn Giá / Thành Tiền ở hàng nhóm
-- và nhóm con tô chữ TRÙNG MÀU NỀN — số và công thức VẪN CÒN (tổng, VAT, công thức trỏ vào ô nhóm tính như cũ),
-- chỉ là không nhìn thấy; Excel / PDF xuất ra y vậy.
--
-- THUẦN THÊM CỘT: BOOLEAN NOT NULL DEFAULT false — Postgres 11+ ghi mặc định vào siêu dữ liệu, không viết lại bảng.
-- false = mọi sheet đang có hiện số như trước, không đổi một byte tệp xuất nào.
--
-- Mã CŨ chạy tiếp trên schema mới: nó không biết cột này, tạo sheet mới để mặc định false — đúng hành vi cũ.
--
-- ROLLBACK: ALTER TABLE "QuoteSheet" DROP COLUMN "hideGroupAmounts";  (chỉ mất lựa chọn ẩn/hiện, không mất tiền)

SET lock_timeout = '10s';

-- AlterTable
ALTER TABLE "QuoteSheet" ADD COLUMN "hideGroupAmounts" BOOLEAN NOT NULL DEFAULT false;
