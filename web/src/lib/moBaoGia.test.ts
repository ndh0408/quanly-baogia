/** @vitest-environment jsdom */
import { describe, it, expect } from "vitest";
import { linkBaoGia, sheetTuHash, viTriSheet, dangBoiDen } from "./moBaoGia";

describe("mở báo giá đúng sheet", () => {
  it("địa chỉ mang id sheet khi biết, đọc lại ra đúng id", () => {
    expect(linkBaoGia(12)).toBe("#/quotes/12");
    expect(linkBaoGia(12, null)).toBe("#/quotes/12");
    expect(linkBaoGia(12, 345)).toBe("#/quotes/12?sheet=345");
    expect(sheetTuHash(linkBaoGia(12, 345))).toBe(345);
  });

  it("địa chỉ không có / có sheet hỏng → null, không ném lỗi", () => {
    for (const h of ["", "#/quotes/12", "#/quotes/12?sheet=", "#/quotes/12?sheet=abc", "#/quotes/12?sheet=-1", "#/quotes/12?sheet=1.5"]) {
      expect(sheetTuHash(h), h).toBeNull();
    }
  });

  it("tìm vị trí sheet; sheet đã bị xoá hoặc không khai → sheet đầu", () => {
    const s = [{ id: 7 }, { id: 9 }, {}];
    expect(viTriSheet(s, 9)).toBe(1);
    expect(viTriSheet(s, 999)).toBe(0);
    expect(viTriSheet(s, null)).toBe(0);
    expect(viTriSheet([], 9)).toBe(0);
  });

  it("đang bôi đen chữ thì cú bấm không được mở báo giá", () => {
    const p = document.createElement("p"); p.textContent = "PO-0001"; document.body.appendChild(p);
    expect(dangBoiDen()).toBe(false);
    const r = document.createRange(); r.selectNodeContents(p);
    const s = window.getSelection()!; s.removeAllRanges(); s.addRange(r);
    expect(dangBoiDen()).toBe(true);
    s.removeAllRanges();
    expect(dangBoiDen()).toBe(false);
  });
});
