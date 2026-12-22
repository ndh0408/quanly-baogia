-- Trang Hóa đơn đầu vào + Duyệt chi (chị Lan Anh 2026-12-07: "thanh toán nhiều đợt", "cột Duyệt TT — nhận lệnh từ acc anh
-- Hải"; chủ repo 2026-12-22: "nhập số tiền thanh toán, treo lệnh cho người duyệt… duyệt xong mới bấm thanh toán").
--
-- THUẦN THÊM MỘT CỘT NULL được — không viết lại bảng, không đổi một hàng nào đang có:
--   · paymentParts   các LẦN CHI (lần 1, lần 2, … không giới hạn ở 2). Mỗi lần có số tiền, dấu duyệt / không duyệt và dấu đã
--                    chi RIÊNG. NULL = khoản chưa có lệnh chi nào, gồm cả khoản đã chi từ trước. Hình dạng: src/khoanChi.ts LanChi.
--
-- Cột "invoiceDate" giữ nguyên: ngày thanh toán nay nằm ở từng lần chi, ngày hóa đơn đã ghi vẫn đọc được.
-- Mã CŨ chạy tiếp trên schema mới: nó không biết cột này và không ghi đè (mọi UPDATE của nó liệt kê cột).
--
-- ROLLBACK: ALTER TABLE "InputInvoiceEntry" DROP COLUMN "paymentParts" — MẤT mọi lệnh chi đã ghi, xuất bảng ra trước khi làm.

SET lock_timeout = '10s';

-- AlterTable
ALTER TABLE "InputInvoiceEntry" ADD COLUMN "paymentParts" JSONB;
