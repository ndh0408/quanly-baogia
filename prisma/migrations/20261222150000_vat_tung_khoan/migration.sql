-- MỨC VAT RIÊNG của một khoản chi (chủ repo 2026-12-22: "cho 8% với 10% vào đó đi, cho chọn 2 cái đó").
-- Chỉ THÊM cột được trống: NULL = theo % VAT của báo giá, đúng như trước. Bản app cũ không đọc cột này nên lùi được.
ALTER TABLE "InputInvoiceEntry" ADD COLUMN "vatPercent" INTEGER;
