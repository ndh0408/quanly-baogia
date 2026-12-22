// LỆNH CHI ĐÃ DUYỆT SẴN cho các bài KHÔNG nói về duyệt chi (2026-12-22: kế toán chỉ tích "Đã chi" được khi người có
// invoice:input:approve đã duyệt đủ tiền). Bài về chính luật đó gọi API thật: tests/duyet-chi-nhieu-lan.test.js.
//
// Ghi thẳng vào CSDL một lần chi đúng SỐ TIỀN hiện tại, đã duyệt; KHÔNG tăng `version` — các bài về mốc phiên bản / đua khoá
// giữ nguyên con số chúng khoá. Khoản ĐÃ chi thì không đụng (như khoản chi từ trước khi có lệnh chi). Hàng không có / trùng mã
// / chưa được account duyệt cũng bỏ qua: bài đang chờ đúng lỗi đó.
import { prisma } from "../../src/db.js";
import { hangCuaPhia, chupHang } from "../../src/khoanChi.js";
import { bangCuaPhia } from "../../src/services/inputInvoiceService.js";
import { dsMauBangNoiBo, bangNoiBoCoNgay, bangNoiBoCoCa } from "../../src/quoteUtils.js";
import { daDuyetHangHn } from "../../src/hnDuyetHang.js";

export async function duyetChiSan(quoteId, side, rid) {
  const q = await prisma.quote.findFirst({ where: { id: Number(quoteId) }, select: { id: true, companyId: true, hnStatus: true } });
  if (!q || !["sheet", "hn"].includes(side)) return;
  const khop = [...hangCuaPhia(side, await bangCuaPhia(prisma, q.id, side))].filter((h) => h.it.rid === rid);
  if (khop.length !== 1) return;
  const [h] = khop;
  if (!(side === "hn" ? daDuyetHangHn(h.it, q) : h.it.approved === true)) return;
  const mau = await dsMauBangNoiBo();
  const tien = chupHang(h, bangNoiBoCoNgay(h.t, q.companyId, mau), side, bangNoiBoCoCa(h.t, q.companyId, mau)).amount;
  const paymentParts = [{ id: "lan-1", date: null, amount: tien, method: "chuyen-khoan", at: new Date().toISOString(), duyetLuc: new Date().toISOString(), duyetBoi: "duyệt sẵn (test)" }];
  const khoa = { quoteId: q.id, side, rid };
  await prisma.inputInvoiceEntry.createMany({ data: [{ ...khoa, rowSnapshot: {}, version: 0, paymentParts }], skipDuplicates: true });
  await prisma.inputInvoiceEntry.updateMany({ where: { ...khoa, paid: false }, data: { paymentParts } });
}
