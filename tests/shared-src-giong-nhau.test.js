// LUẬT THUẾ + LỆNH CHI KHAI HAI BẢN (shared/ cho web, src/ cho máy chủ) — phải giống nhau từng chữ.
//
// Lỗi thật 2026-12-22: src/ import thẳng ../shared/thue-chi.js. Kiểm kiểu và mọi bài test đều xanh, nhưng
// `tsc -p tsconfig.build.json` (rootDir="src") hỏng — bản production không dựng được. Chỉ cổng [2b] của verify thấy.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const doc = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const tepTs = (thuMuc) =>
  readdirSync(new URL(`../${thuMuc}`, import.meta.url), { recursive: true })
    .map((f) => `${thuMuc}/${String(f).replace(/\\/g, "/")}`)
    .filter((f) => /\.(ts|js)$/.test(f));

describe("mã dùng chung máy chủ ↔ web", () => {
  it.each(["thue-chi.ts", "lan-chi.ts"])("shared/%s và src/%s giống hệt nhau", (ten) => {
    expect(doc(`src/${ten}`)).toBe(doc(`shared/${ten}`));
  });

  it("src/ không import shared/ (shared/ không vào dist/, ảnh production không có nó)", () => {
    const tep = tepTs("src");
    expect(tep.length).toBeGreaterThan(50);
    expect(tep.filter((f) => /(?:from|import\()\s*["'](?:\.\.?\/)+shared\//.test(doc(f)))).toEqual([]);
  });
});
