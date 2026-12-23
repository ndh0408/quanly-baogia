// CHIA SHEET THÀNH HÓA ĐƠN — đường ghi phía báo giá. Luật dùng chung: src/invoiceSplit.ts.
//
// AI CHIA (chủ repo 2026-10-07: "không nó phải nằm ở chỗ duyệt cơ", "ở trong phần báo giá luôn á", "thì kế toán báo
// account để làm lại"; "account chủ báo giá là người làm cái đó"): CHỦ BÁO GIÁ chia — lúc khách chốt (hộp "✓ Khách chốt cả báo giá", markConverted
// nhận kèm `invoiceSplit` và áp trong CÙNG transaction) và sau khi chốt (nút "Chia hóa đơn" trong màn báo giá). Kế toán
// KHÔNG chia nữa: trang Hóa đơn đầu ra chỉ hiển thị kết quả (mỗi mã _01/_02 một dòng), kế toán báo chủ báo giá.
// Quyền (chủ repo 2026-10-07: "account chủ báo giá là người làm cái đó, chọn xuất hóa đơn chia như nào"): CHỦ BÁO GIÁ +
// admin — đúng luật của nút chốt (markConverted): quote:send (route) + sửa được báo giá này (canOnQuote update — chống
// IDOR) + KHÔNG phải account phụ (laAccountPhu: thành viên được thêm vào báo giá người khác). Kế toán → 403.
//
// PUT /api/quotes/:id/invoice-split  body { sheets: [{ sheetId, group: số | null, hold: "later" | "skip" | null }] }
//   · Phải liệt kê ĐÚNG và ĐỦ các sheet hiện có của báo giá (đọc TƯƠI sau khoá). Lệch → 409: có người vừa Lưu (lưu = xoá
//     sheet rồi tạo lại, id đổi) hay thêm/xoá sheet — tải lại rồi chia lại, không đoán.
//   · MỌI phần tử { group: null, hold: null } = BỎ CHIA (về "mỗi sheet một hóa đơn" như cũ).
//   · Còn lại mỗi sheet phải có group (1…99) HOẶC hold.
//   · HÓA ĐƠN ĐÃ XUẤT ĐỨNG YÊN: sheet đã có SỐ HĐ (sheetCoSoHD) đang nằm trong một hóa đơn thì hóa đơn đó phải giữ NGUYÊN
//     tập sheet VÀ nguyên số thứ tự (mã _NN) — không gom thêm, không tách ra, không đổi số. Ngược lại là đổi số tiền / mã
//     của một hóa đơn đã gửi khách → 409. Muốn chia lại thì "Làm lại hóa đơn" (setInvoiceRedo, dưới) gỡ số HĐ trước.
//   · TIỀN ĐÃ THU KHÔNG ĐƯỢC SAI: thu tiền lưu là MỘT NGÀY trên từng sheet (QuoteSheet.paidAt — không có số tiền riêng;
//     "đã thu" = trọn thành tiền của sheet đó). Nên (a) sheet đã thu phải nằm trong một hóa đơn (Để sau / Không xuất →
//     409: ô Chưa thu / Không xuất sẽ nuốt mất khoản đã thu, và sheet giữ lại không sửa được ngày thu nữa), (b) một hóa
//     đơn không được gom sheet đã thu với sheet chưa thu hay thu ngày khác (409): ghi đồng loạt sẽ CHÉP ngày thu sang sheet
//     chưa thu — tức ghi nhận tiền chưa hề vào. Tách hóa đơn đã thu ra từng phần thì được: mỗi sheet giữ ngày thu của mình.
//   · Hóa đơn MỚI gom nhiều sheet: hợp nhất trường hóa đơn từng cột (giá trị khác rỗng đầu tiên theo thứ tự sheet) rồi
//     ghi đồng loạt — PO / Hạng mục / CTy kế toán đã gõ trên một sheet không biến mất.
// Chỉ báo giá ĐÃ CHỐT, chưa xoá (lúc chốt: markConverted gọi apDungChiaTrongTx ngay sau khi chuyển trạng thái).
import type { Request } from "express";
import { prisma, type TxClient } from "../db.js";
import { audit } from "../audit.js";
import { httpError } from "../httpError.js";
import { emitChange } from "../sse.js";
import { can, canOnQuote, laAccountPhu, PERMISSIONS as P } from "../permissions.js";
import {
  INVOICE_SHARED_FIELDS, daChiaHoaDon, khoaHoaDon, soHoaDon, sheetDaXuat, sheetCoSoHD, mocThu, nhomTheoKhoa, type SplitSheet,
} from "../invoiceSplit.js";

export type GanSheet = { sheetId: number; group: number | null; hold: "later" | "skip" | null };
export type KetQuaChia = { truoc: GanSheet[]; sau: GanSheet[] };

const coGiaTri = (v: unknown) => v != null && String(v).trim() !== "";
const tapBang = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Chia / làm lại hóa đơn SAU khi chốt: chủ báo giá + admin. Chia NGAY LÚC chốt đi theo quyền chốt (markConverted). */
export function kiemQuyenChiaHoaDon(session: Request["session"], quote: { createdById: number; members?: { userId: number; scopes: string[] }[] }, viec: string) {
  if (!can(session, P.QUOTE_SEND)) throw httpError(403, `Bạn không có quyền ${viec} — việc này do chủ báo giá làm`);
  if (!canOnQuote(session, "update", quote)) throw httpError(403, "Bạn không có quyền với báo giá này");
  if (laAccountPhu(session, quote)) throw httpError(403, `Bạn được thêm vào làm cùng báo giá này, nhưng việc ${viec} thuộc về chủ báo giá`);
}

/** Soát HÌNH DẠNG thân phép chia (không cần CSDL) — chạy TRƯỚC transaction để lỗi 400 không giữ khoá. */
export function kiemThanChia(gan: GanSheet[]) {
  const boChia = gan.every((g) => g.group == null && g.hold == null);
  if (!boChia) {
    for (const g of gan) {
      if (g.group == null && g.hold == null) throw httpError(400, "Mỗi sheet phải thuộc một hóa đơn, hoặc Để sau / Không xuất");
      if (g.group != null && g.hold != null) throw httpError(400, "Sheet không thể vừa thuộc hóa đơn vừa Để sau / Không xuất");
    }
  }
  if (new Set(gan.map((g) => g.sheetId)).size !== gan.length) throw httpError(400, "Một sheet được liệt kê hai lần");
}

/**
 * Áp phép chia TRONG một transaction đang mở (khoá QuoteSheet rồi đọc tươi). Dùng chung cho setInvoiceSplit và
 * markConverted — ném lỗi là transaction của người gọi rollback trọn (chốt + chia cùng thành hoặc cùng không).
 */
export async function apDungChiaTrongTx(tx: TxClient, quoteId: number, gan: GanSheet[]): Promise<KetQuaChia> {
  const boChia = gan.every((g) => g.group == null && g.hold == null);
  // Cùng thứ tự khoá với mọi đường ghi QuoteSheet (updateQuote, saveHn, customerDecision…): QuoteSheet ORDER BY id.
  await tx.$queryRaw`SELECT id FROM "QuoteSheet" WHERE "quoteId" = ${quoteId} ORDER BY id FOR UPDATE`;
  const tuoi = await tx.quoteSheet.findMany({ where: { quoteId }, orderBy: [{ order: "asc" }, { id: "asc" }] });
  const ids = tuoi.map((s) => s.id);
  if (!tapBang(ids, gan.map((g) => g.sheetId))) {
    throw httpError(409, "Báo giá vừa đổi sheet (có người lưu / thêm / xoá sheet) — tải lại trang rồi chia lại");
  }
  const theoId = new Map(gan.map((g) => [g.sheetId, g]));
  const cu: SplitSheet[] = tuoi as unknown as SplitSheet[];
  const moi: SplitSheet[] = tuoi.map((s) => {
    const g = theoId.get(s.id)!;
    return { ...(s as unknown as SplitSheet), invoiceGroup: boChia ? null : g.group, invoiceHold: boChia ? null : g.hold };
  });
  const chiaCu = daChiaHoaDon(cu), chiaMoi = daChiaHoaDon(moi);
  const nhomCu = nhomTheoKhoa(cu, chiaCu), nhomMoi = nhomTheoKhoa(moi, chiaMoi);

  // HÓA ĐƠN ĐÃ XUẤT ĐỨNG YÊN — tập sheet và số thứ tự (mã _NN) không đổi. Sheet khách KHÔNG duyệt chưa có số HĐ không
  // tính vào tập: nó không vào hóa đơn (trang Hóa đơn ẩn, updateSheetInvoice không chép số HĐ sang) nên đưa nó ra
  // Không xuất không đổi gì của hóa đơn đã xuất.
  const anTrongHoaDon = new Set(tuoi.filter((s) => s.custStatus === "rejected" && !sheetDaXuat(s as unknown as SplitSheet)).map((s) => s.id));
  const tapTinh = (ds: number[] | undefined) => (ds ?? []).filter((id) => !anTrongHoaDon.has(id));
  const tenCua = (i: number) => tuoi[i].name || `Sheet ${i + 1}`;
  for (let i = 0; i < tuoi.length; i++) {
    const s = cu[i];
    if (!sheetCoSoHD(s)) continue;
    const kCu = khoaHoaDon(s, chiaCu);
    if (kCu === "later" || kCu === "skip") continue;   // dữ liệu lạ (số HĐ trên sheet Để sau) — không có hóa đơn nào để giữ
    const kMoi = khoaHoaDon(moi[i], chiaMoi);
    const giuTap = tapBang(tapTinh(nhomCu.get(kCu)), tapTinh(nhomMoi.get(kMoi)));
    const giuSo = soHoaDon(s, chiaCu, i) === soHoaDon(moi[i], chiaMoi, i);
    if (!giuTap || !giuSo) {
      throw httpError(409, `Sheet "${tenCua(i)}" nằm trong hóa đơn ĐÃ XUẤT (số HĐ ${tuoi[i].invoiceNo}) — không gom thêm, tách ra hay đổi số hóa đơn đó được. Muốn chia lại: bấm "Làm lại hóa đơn này" trước`);
    }
  }
  // TIỀN ĐÃ THU (xem đầu tệp): (a) sheet đã thu phải thuộc một hóa đơn; (b) không gom đã thu với chưa thu / thu ngày khác.
  for (let i = 0; i < tuoi.length; i++) {
    if (anTrongHoaDon.has(tuoi[i].id) || mocThu(cu[i]) == null) continue;
    const k = khoaHoaDon(moi[i], chiaMoi);
    if (k === "later" || k === "skip") {
      throw httpError(409, `Sheet "${tenCua(i)}" đã ghi nhận thu tiền — phải nằm trong một hóa đơn, không để ${k === "skip" ? "Không xuất" : "Để sau"} được`);
    }
  }
  for (const [k, ds] of nhomMoi) {
    if (k === "later" || k === "skip") continue;
    const tinh = tuoi.map((s, i) => ({ s, i })).filter(({ s }) => ds.includes(s.id) && !anTrongHoaDon.has(s.id));
    const moc = new Set(tinh.map(({ i }) => mocThu(cu[i])));
    if (moc.size > 1) {
      const daThu = tinh.filter(({ i }) => mocThu(cu[i]) != null).map(({ i }) => tenCua(i));
      throw httpError(409, `Không gom được: sheet đã thu tiền (${daThu.join(", ")}) nằm chung hóa đơn với sheet chưa thu hoặc thu ngày khác — gom vào sẽ ghi nhận cả hóa đơn là đã thu, sai tiền. Để sheet đã thu thành hóa đơn riêng`);
    }
  }

  // Ghi phép chia.
  for (let i = 0; i < tuoi.length; i++) {
    if ((tuoi[i] as any).invoiceGroup === moi[i].invoiceGroup && (tuoi[i] as any).invoiceHold === moi[i].invoiceHold) continue;
    await tx.quoteSheet.update({ where: { id: tuoi[i].id }, data: { invoiceGroup: moi[i].invoiceGroup ?? null, invoiceHold: moi[i].invoiceHold ?? null } });
  }
  // Hóa đơn gom nhiều sheet: hợp nhất trường hóa đơn từng cột rồi ghi đồng loạt.
  for (const [k, ds] of nhomMoi) {
    if (!k.startsWith("g:") || ds.length < 2) continue;
    const thanh = ds.filter((id) => !anTrongHoaDon.has(id)).map((id) => tuoi.find((s) => s.id === id)! as any);
    if (thanh.length < 2) continue;
    const hop: Record<string, unknown> = {};
    for (const f of INVOICE_SHARED_FIELDS) {
      const v = thanh.map((s) => s[f]).find(coGiaTri);
      hop[f] = v ?? null;
    }
    const lech = thanh.some((s) => INVOICE_SHARED_FIELDS.some((f) => String(s[f] ?? "") !== String(hop[f] ?? "")));
    if (lech) await tx.quoteSheet.updateMany({ where: { id: { in: thanh.map((s) => s.id) } }, data: hop as any });
  }
  const truoc = tuoi.map((s: any) => ({ sheetId: s.id, group: s.invoiceGroup ?? null, hold: s.invoiceHold ?? null }));
  const sau = moi.map((s) => ({ sheetId: s.id, group: s.invoiceGroup ?? null, hold: (s.invoiceHold ?? null) as GanSheet["hold"] }));
  return { truoc, sau };
}

/** Báo giá + phạm vi người phụ trách (members) — đủ cho kiemQuyenChiaHoaDon và luật trạng thái. */
async function docBaoGiaDeChia(quoteId: number) {
  const quote = await prisma.quote.findUnique({
    where: { id: quoteId },
    select: { id: true, status: true, deletedAt: true, createdById: true, members: { select: { userId: true, scopes: true } } },
  });
  if (!quote || quote.deletedAt) throw httpError(404, "Không tìm thấy báo giá");
  return quote;
}

export async function setInvoiceSplit(req: Request) {
  const quoteId = Number(req.params.id);
  const gan: GanSheet[] = Array.isArray(req.body?.sheets) ? req.body.sheets : [];
  const quote = await docBaoGiaDeChia(quoteId);
  kiemQuyenChiaHoaDon(req.session, quote, "chia hóa đơn");
  if (quote.status !== "converted") throw httpError(403, "Chỉ chia hóa đơn cho dự án đã chốt — chưa chốt thì chọn ngay trong hộp \"Khách chốt\"");
  kiemThanChia(gan);

  const kq = await prisma.$transaction((tx) => apDungChiaTrongTx(tx, quoteId, gan));

  // QuoteSheet không nằm trong RT_ENTITY (src/db.ts) → phát tay MỘT lần sau commit để trang Hóa đơn / Dự án đang mở tải lại.
  emitChange("quote", "update", quoteId);
  await audit(req, "quote.invoice.split", { resource: "quote", resourceId: quoteId, before: { sheets: kq.truoc }, after: { sheets: kq.sau } });
  return { sheets: kq.sau };
}

/**
 * LÀM LẠI HÓA ĐƠN (chủ repo 2026-10-06: "back lại cho họ tự chọn lại để làm lại hóa đơn"; 2026-10-07: người phụ trách
 * báo giá làm, trong hộp "Chia hóa đơn" của màn báo giá — kế toán báo họ).
 * POST /api/quotes/:id/invoice-redo  body { sheetId } — một sheet BẤT KỲ của hóa đơn cần làm lại.
 *
 * Gỡ số HĐ khỏi MỌI sheet của hóa đơn đó, trong MỘT transaction dưới khoá QuoteSheet. Cùng lúc gỡ Ngày HĐ + Link HĐ —
 * hai thứ thuộc về chính tờ hóa đơn bị huỷ: để lại Ngày HĐ thì cột Công nợ vẫn đếm ngày từ một hóa đơn không còn, và ô
 * "Tình trạng HĐ" vẫn đọc nửa vời. Nhật ký `quote.invoice.redo` giữ đủ ba giá trị cũ + danh sách sheet.
 * KHÔNG đụng ngày thu tiền (paidAt) hay PO / chứng từ / hạng mục / ghi chú. Sheet đã thu vẫn đã thu; luật thu tiền ở
 * apDungChiaTrongTx chặn việc gom làm sai tiền về sau.
 * Không còn sheet nào mang số HĐ → báo giá tự hết khoá sửa (daXuatHoaDon), đúng luật cũ.
 */
export async function setInvoiceRedo(req: Request) {
  const quoteId = Number(req.params.id);
  const sheetId = Number(req.body?.sheetId);
  const quote = await docBaoGiaDeChia(quoteId);
  kiemQuyenChiaHoaDon(req.session, quote, "làm lại hóa đơn");
  if (quote.status !== "converted") throw httpError(403, "Chỉ làm lại hóa đơn của dự án đã chốt");

  const kq = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "QuoteSheet" WHERE "quoteId" = ${quoteId} ORDER BY id FOR UPDATE`;
    const tuoi = await tx.quoteSheet.findMany({ where: { quoteId }, orderBy: [{ order: "asc" }, { id: "asc" }] });
    const ban = tuoi.find((s) => s.id === sheetId);
    if (!ban) throw httpError(409, "Sheet không còn trong báo giá này (có người vừa lưu báo giá) — tải lại trang");
    const ds = tuoi as unknown as SplitSheet[];
    const chia = daChiaHoaDon(ds);
    const khoa = khoaHoaDon(ban as unknown as SplitSheet, chia);
    const thanh = tuoi.filter((s) => khoaHoaDon(s as unknown as SplitSheet, chia) === khoa);
    const coSo = thanh.filter((s) => sheetCoSoHD(s as unknown as SplitSheet));
    if (!coSo.length) throw httpError(409, "Hóa đơn này chưa có số HĐ — không có gì để làm lại");
    await tx.quoteSheet.updateMany({ where: { id: { in: thanh.map((s) => s.id) } }, data: { invoiceNo: null, invoiceDate: null, invoiceLink: null } });
    return {
      truoc: {
        invoiceNo: [...new Set(coSo.map((s) => s.invoiceNo))],
        invoiceDate: [...new Set(thanh.map((s) => s.invoiceDate?.toISOString() ?? null).filter(Boolean))],
        invoiceLink: [...new Set(thanh.map((s) => s.invoiceLink).filter(Boolean))],
        sheets: thanh.map((s) => ({ sheetId: s.id, name: s.name, paidAt: s.paidAt ? s.paidAt.toISOString() : null })),
      },
      sheetIds: thanh.map((s) => s.id),
    };
  });
  emitChange("quote", "update", quoteId);
  await audit(req, "quote.invoice.redo", { resource: "quote", resourceId: quoteId, before: kq.truoc, after: { invoiceNo: null, invoiceDate: null, invoiceLink: null, sheetIds: kq.sheetIds } });
  return { sheetIds: kq.sheetIds, invoiceNo: kq.truoc.invoiceNo };
}
