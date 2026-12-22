-- Đợt việc chị Lan Anh 2026-12-07, phần Nhân sự:
--   · "khi chọn HDNS sẽ nhảy thông tin qua trang Nhân sự"      → PersonnelRecord.source*  (hồ sơ sinh ra từ hàng nào)
--   · "Số: 2026/12/001-GN / 2026/12/001-CLF"                    → DocumentCounter          (đếm riêng theo công ty + tháng)
--   · "bảng chi tiết có chọn lựa theo ca/ngày trong phần BBNT"  → PersonnelRecord.acceptanceItems(+Enc)
--
-- THUẦN THÊM: năm cột NULL được + một bảng mới. Không viết lại bảng, không đổi một hàng nào đang có. Mã CŨ chạy tiếp trên schema
-- mới (nó không biết các cột / bảng này). Hồ sơ đã có KHÔNG được cấp số hồi tố: số chỉ cấp khi có người bấm Lưu hồ sơ.
--
-- ROLLBACK: DROP TABLE "DocumentCounter"; ALTER TABLE "PersonnelRecord" DROP COLUMN … — MẤT mọi bảng nghiệm
-- thu đã ghi, xuất ra trước khi làm.

SET lock_timeout = '10s';

-- AlterTable
ALTER TABLE "PersonnelRecord" ADD COLUMN     "acceptanceItems" TEXT,
ADD COLUMN     "acceptanceItemsEnc" TEXT,
ADD COLUMN     "sourceQuoteId" INTEGER,
ADD COLUMN     "sourceRid" TEXT,
ADD COLUMN     "sourceSide" TEXT;

-- CreateTable
CREATE TABLE "DocumentCounter" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DocumentCounter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentCounter_kind_prefix_year_month_key" ON "DocumentCounter"("kind", "prefix", "year", "month");

-- CreateIndex
CREATE INDEX "PersonnelRecord_sourceQuoteId_idx" ON "PersonnelRecord"("sourceQuoteId");
