// BẢNG NGHIỆM THU + gợi ý hồ sơ từ hàng HĐNS (chị Lan Anh 2026-12-07).
import { describe, it, expect } from "vitest";
import type { HangHdns } from "./api";
import { goiYHoSo, hangCoNoiDung, tongNghiemThu } from "./nghiemThu";

const hang = (o: Partial<HangHdns> = {}): HangHdns => ({
  key: "1:sheet:a", quoteId: 1, side: "sheet", rid: "a", daChot: true, projectCode: "GN26001_01", projectName: "Hội nghị", accountName: "Lan", company: "GN", sheetName: "T1",
  executionDate: "2026-12-30", name: "PG đón khách", detail: null, unit: "Gói", ns: null, quantity: 1, unitPrice: 500_000, days: null, shifts: null, amount: 500_000, daDuyet: true, soHoSo: 0, conLai: 500_000, ...o,
});

describe("goiYHoSo", () => {
  it("một gói: lương = cả hàng, thời hạn theo ngày thi công, bảng nghiệm thu một dòng cùng tổng", () => {
    const g = goiYHoSo(hang());
    expect(g.form).toMatchObject({ projectCode: "GN26001_01", projectName: "Hội nghị", accountName: "Lan", company: "GN", projectNameContract: "PG đón khách", salary: "500000", workStart: "2026-12-30", workEnd: "2026-12-30" });
    expect(g.nghiemThu).toEqual([{ name: "PG đón khách", unit: "Ngày", quantity: 1, unitPrice: 500_000 }]);
  });
  it("10 người × 3 ngày × 2 ca: mỗi hồ sơ là MỘT người; hết hạn qua năm mới; tính theo ca; tổng bảng bằng lương", () => {
    const g = goiYHoSo(hang({ unit: "người", quantity: 10, days: 3, shifts: 2, unitPrice: 300_000, amount: 18_000_000, conLai: 18_000_000 }));
    expect(g.form).toMatchObject({ salary: "1800000", workEnd: "2027-01-01" });
    expect(g.nghiemThu).toEqual([{ name: "PG đón khách", unit: "Ca", quantity: 6, unitPrice: 300_000 }]);
    expect(tongNghiemThu(g.nghiemThu)).toBe(1_800_000);
  });
  it("đã lập một phần: lương gợi ý không vượt số còn lại; thiếu ngày thi công thì để trống", () => {
    const g = goiYHoSo(hang({ conLai: 200_000, executionDate: null }));
    expect(g.form).toMatchObject({ salary: "200000", workStart: "", workEnd: "" });
    expect(g.nghiemThu, "chép nguyên hàng thì tổng bảng 500.000 lớn hơn lương 200.000").toEqual([]);
  });
  it("dòng vừa thêm chưa gõ gì thì không gửi; gõ dở một ô thì gửi để máy chủ báo ô thiếu", () => {
    expect([{ name: " ", unit: "Ca", quantity: 1, unitPrice: 0 }, { name: "", unit: "Ca", quantity: 1, unitPrice: 5 }, { name: "", unit: "Ca", quantity: 5, unitPrice: 0 }].map(hangCoNoiDung)).toEqual([false, true, true]);
  });
});
