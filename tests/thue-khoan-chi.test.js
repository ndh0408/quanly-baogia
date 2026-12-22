// Thành tiền CÓ THUẾ của khoản chi nội bộ (chị Lan Anh 2026-12-07: "thêm cột thành tiền có thuế, tùy loại thuế"). Một hàm
// dùng chung cho lưới nội bộ, trang Hóa đơn đầu vào và máy chủ (shared/thue-chi.ts) — lệch nhau là hai màn hai con số.
import { describe, it, expect } from "vitest";
import { loaiChungTu, MA_CHUNG_TU, tienCoThue, thueKhoanChi, thueSuatVat, nhanThue, thueTncn } from "../shared/thue-chi.ts";
import { computeTax } from "../src/services/projectRef.ts";

describe("thành tiền có thuế theo loại chứng từ", () => {
  it("VAT: cộng đúng % VAT truyền vào, làm tròn tới đồng", () => {
    expect(tienCoThue(1_000_000, "VAT", 8)).toBe(1_080_000);
    expect(tienCoThue(1_000_000, "VAT", 10)).toBe(1_100_000);
    expect(tienCoThue(333_333, "VAT", 8)).toBe(360_000);   // 26.666,64 → 26.667
    expect(tienCoThue(1_000_000, "VAT", "8.5"), "Decimal của Prisma tới dạng chuỗi").toBe(1_085_000);
    expect(tienCoThue(1_000_000, "VAT", 0)).toBe(1_000_000);
  });

  it("HĐNS: số trong bảng là thực nhận → cộng thuế TNCN, TRÙNG công thức trang Nhân sự (projectRef.computeTax)", () => {
    expect(tienCoThue(900_000, "HDNS", 8)).toBe(1_000_000);
    for (const luong of [1, 5, 450_000, 1_234_567, 18_000_000]) {
      expect(tienCoThue(luong, "HDNS", 8), String(luong)).toBe(computeTax(luong).taxableIncome);
      expect(thueTncn(luong)).toBe(computeTax(luong).pit);
    }
  });

  it("TM không có thuế; chưa chọn chứng từ thì KHÔNG đoán số (null)", () => {
    expect(tienCoThue(500_000, "TM", 8)).toBe(500_000);
    expect(thueKhoanChi(500_000, "TM", 8)).toBe(0);
    for (const la of [null, undefined, "", "vat", "KHAC"]) expect(tienCoThue(500_000, la, 8), String(la)).toBeNull();
  });

  it("mã VAT 8% / VAT 10% của cột CHỨNG TỪ: loại là VAT, mức nằm trong mã; kế toán chọn riêng thì thắng, hàng cũ theo báo giá", () => {
    expect(MA_CHUNG_TU.map(loaiChungTu)).toEqual(["VAT", "VAT", "VAT", "HDNS", "TM"]);
    expect(loaiChungTu("VAT5")).toBeNull();
    expect(thueSuatVat(null, "VAT10", 8)).toBe(10);
    expect(thueSuatVat(null, "VAT8", "10")).toBe(8);
    expect(thueSuatVat(10, "VAT8", 8), "mức kế toán chọn riêng").toBe(10);
    expect(thueSuatVat(null, "VAT", "8.5"), "hàng cũ").toBe(8.5);
    expect(thueSuatVat(null, "VAT", null)).toBe(8);
    expect(tienCoThue(1_000_000, "VAT10", 10)).toBe(1_100_000);
    expect(nhanThue("VAT10", 10)).toBe("VAT 10%");
  });

  it("nhãn thuế nói đúng loại và đúng %", () => {
    expect(nhanThue("VAT", 8)).toBe("VAT 8%");
    expect(nhanThue("HDNS", 8)).toBe("Thuế TNCN 10%");
    expect(nhanThue("TM", 8)).toMatch(/không thuế/);
    expect(nhanThue(null, 8)).toMatch(/Chưa chọn/);
  });
});
