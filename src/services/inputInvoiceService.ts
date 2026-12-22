// DỊCH VỤ KẾ TOÁN của trang Hóa đơn đầu vào (chủ repo 2026-10-06): kế toán tích "ĐÃ CHI" + ảnh chứng từ
// (`invoice:input:pay`), ghi Ngày hóa đơn + Ghi chú kế toán (`invoice:edit`) cho từng hàng bảng nội bộ đã duyệt —
// ngay trên trang Hóa đơn đầu vào, KHÔNG qua màn soạn báo giá (kế toán không có quote:read:*, không mở được báo giá).
//
// Dữ liệu ở bảng RIÊNG `InputInvoiceEntry` (khoản) + `InputInvoiceProof` (ảnh, CHỈ THÊM). Luật thuần ở src/khoanChi.ts.
//
// ── BẤT BIẾN ─────────────────────────────────────────────────────────────────────────────────────────────
//   KT-1  CHỈ tệp này (và công cụ chuyển dữ liệu src/khoanChiBackfill.ts) GHI hai bảng. Đường Lưu báo giá, nhân bản,
//         luồng Hà Nội, GDPR, bản chụp phiên bản chỉ ĐỌC.
//   KT-5  Thứ tự khoá: ở đây Quote FOR SHARE → đọc hàng → khoản FOR UPDATE; KHÔNG BAO GIỜ xin khoá QuoteSheet. Đường Lưu
//         khoá QuoteSheet (nếu có) → Quote FOR UPDATE → rồi mới đọc khoản. Hai chiều không bao giờ ngược nhau.
//   KT-7  Ảnh không bao giờ bị xoá: thay / gỡ / bỏ tích chỉ đặt `retiredAt`. Không có lệnh DELETE nào lên hai bảng. HÓA ĐƠN VAT
//         (InputInvoiceProof.loai = 'vat', trỏ bởi `currentVatProofId`) theo đúng luật đó, và ĐỘC LẬP với đã chi: bỏ tích
//         không rút HĐ VAT, đưa HĐ trước khi tích được.
//   KT-8  Ghi kế toán KHÔNG đụng `Quote`/`QuoteSheet`: không bump `Quote.updatedAt` (mốc khoá lạc quan của màn soạn —
//         tích một ô không được đá văng người đang soạn), không sinh QuoteVersion. Mỗi lần ghi tăng `version` của
//         RIÊNG khoản đó và có nhật ký before/after (không chép ảnh).
import type { Request } from "express";
import { Prisma } from "@prisma/client";
import { prisma, type TxClient } from "../db.js";
import { can, docDuocBaoGia, quoteScopesFor, resolveUserPermissions, PERMISSIONS as P } from "../permissions.js";
import { httpError } from "../httpError.js";
import { audit } from "../audit.js";
import { emitChange } from "../sse.js";
import { notify } from "../notifications.js";
import { tongPhaiTra, trangThaiLan } from "../lan-chi.js";
import { loaiChungTu, thueSuatVat } from "../thue-chi.js";
import { decodeDataUrl, sniffImage, sha256, MAX_PROOF_BYTES } from "../paymentProof.js";
import { PAYMENT_PROOF_DATA_URL_RE } from "../validators.js";
import { bangNoiBoTheoSheet, bangHnTheoBaoGia } from "../bangNoiBoSql.js";
import { dsMauBangNoiBo, bangNoiBoCoNgay, bangNoiBoCoCa, type MauBangNoiBo } from "../quoteUtils.js";
import { daDuyetHangHn } from "../hnDuyetHang.js";
import {
  anLichSuChungTu, khoaKhoanChi,
  hangCuaPhia,
  chupHang,
  phuKeToan,
  hatGiongJson,
  coDauVetJsonCu,
  tenHangDaChi,
  khoanXemTheoRid,
  trangThaiHieuLuc,
  laLoaiVat,
  ngayTuChuoi,
  ngayRaChuoi,
  dtoKhoanChi,
  loiCoMa,
  type PhiaKhoanChi,
  type KhoanChiNap,
  type AnhChungTuNap,
  type KhoanChiDto,
  type LyDoRutAnh,
  type DaChiHangDto,
  type KhoanXemHang,
  type LoaiChungTu,
  hinhThucHieuLuc,
  type HinhThucChi,
  docAnhChup,
  docLanChi,
  gopLanChi,
  tongDaChiLan,
  chiMoiLanDaDuyet,
  boChiMoiLan,
  quyetLanChi,
  type LanChi,
  type LanChiGui,
  type QuyetDinhChi,
} from "../khoanChi.js";

/** Trần số ảnh MỘT khoản giữ được (kể cả ảnh đã rút) — ảnh chỉ thêm, nên phải có trần. */
export const TRAN_ANH_MOI_KHOAN = 20;

// KHÔNG dùng toán tử `satisfies`: parser của semgrep 1.97 bỏ vùng quanh nó, và scripts/ci/security-scan.sh [S3] ghim số tệp
// mã nguồn quét dở. Hàm đồng nhất có tham số kiểu kiểm y hệt (khoá chọn phải hợp lệ, giữ kiểu literal `true` để Prisma suy
// đúng hình kết quả) mà parser đọc được.
function chonKhoanChi<T extends Prisma.InputInvoiceEntrySelect>(s: T): T { return s; }
function chonAnhChungTu<T extends Prisma.InputInvoiceProofSelect>(s: T): T { return s; }

const CHON_KHOAN = chonKhoanChi({
  id: true, quoteId: true, side: true, rid: true,
  paid: true, paidAt: true, paidById: true, paidByName: true, paidMethod: true, paidSnapshot: true,
  currentProofId: true, currentVatProofId: true, invoiceDate: true, accountingNote: true,
  paymentParts: true, vatPercent: true,
  rowSnapshot: true, legacySeed: true, source: true, version: true,
  updatedAt: true, updatedByName: true,
});

const CHON_ANH = chonAnhChungTu({
  id: true, entryId: true, uploadedAt: true, uploadedByName: true, retiredAt: true, retiredReason: true, source: true, loai: true, mime: true,
});

type DocKhoan = Pick<TxClient, "inputInvoiceEntry">;

/** Mọi khoản của MỘT báo giá → Map khoá `${side}:${rid}`. Gọi TRONG transaction của đường Lưu, sau khi đã khoá Quote. */
export async function docKhoanChiTrongTx(db: DocKhoan, quoteId: number): Promise<Map<string, KhoanChiNap>> {
  const ds = await db.inputInvoiceEntry.findMany({ where: { quoteId }, select: CHON_KHOAN });
  return new Map(ds.map((e) => [khoaKhoanChi(e.side, e.rid), e as KhoanChiNap]));
}

/** Khoản của nhiều báo giá: quoteId → (khoá → khoản). Một câu, đi chỉ mục unique (tiền tố quoteId). */
export async function docKhoanChiTheoBaoGia(ids: number[], db: DocKhoan = prisma): Promise<Map<number, Map<string, KhoanChiNap>>> {
  const out = new Map<number, Map<string, KhoanChiNap>>();
  if (!ids.length) return out;
  const ds = await db.inputInvoiceEntry.findMany({ where: { quoteId: { in: ids } }, select: CHON_KHOAN });
  for (const e of ds) {
    let m = out.get(e.quoteId);
    if (!m) out.set(e.quoteId, (m = new Map()));
    m.set(khoaKhoanChi(e.side, e.rid), e as KhoanChiNap);
  }
  return out;
}

/** Siêu dữ liệu ảnh (KHÔNG có `dataUrl`) của các khoản: entryId → ảnh. */
export async function docAnhTheoKhoan(entryIds: number[]): Promise<Map<number, AnhChungTuNap[]>> {
  const out = new Map<number, AnhChungTuNap[]>();
  if (!entryIds.length) return out;
  const ds = await prisma.inputInvoiceProof.findMany({ where: { entryId: { in: entryIds } }, select: CHON_ANH, orderBy: { id: "asc" } });
  for (const a of ds) (out.get(a.entryId) ?? out.set(a.entryId, []).get(a.entryId)!).push(a);
  return out;
}

/**
 * LỚP PHỦ cho phản hồi báo giá đầy đủ / nội bộ / account Hà Nội (src/quoteUtils.ts presentQuote): đè trạng thái HIỆU
 * LỰC (KT-3) lên các hàng có khoản. Không có khoản nào thì không đổi gì — và không tốn thêm câu nào ngoài một lần đọc.
 */
export async function phuKeToanBanTrinhBay<T>(quoteId: number, out: T): Promise<T> {
  const khoan = await docKhoanChiTrongTx(prisma, quoteId);
  return phuKeToan(out, khoan);
}

/**
 * Tên các hàng ĐANG hiệu lực đã chi của MỘT báo giá, cả hai phía (KT-3) — kể cả khoản đã chi mà hàng không còn trong
 * JSON. Gọi TRONG transaction đang giữ Quote FOR UPDATE (chốt xoá mềm báo giá, KT-4). Đọc JSON đã cắt ảnh.
 */
export async function khoanDaChiCuaBaoGia(tx: TxClient, quoteId: number): Promise<string[]> {
  const khoan = await docKhoanChiTrongTx(tx, quoteId);
  const sheet = await bangCuaPhia(tx, quoteId, "sheet");
  const hn = await bangCuaPhia(tx, quoteId, "hn");
  return [...tenHangDaChi("sheet", sheet, khoan), ...tenHangDaChi("hn", hn, khoan)];
}

/**
 * GET /api/quotes/:id/khoan-chi — trạng thái ĐÃ CHI hiệu lực (KT-3) + cờ HÓA ĐƠN VAT từng hàng bảng nội bộ của MỘT báo giá, CHỈ XEM, cho
 * cột "Thanh toán" ở màn soạn / Account HN (chủ repo 2026-10-06: "cái thanh toán hiện đã thanh toán ở đây ngày như nào").
 * Việc tích + ảnh vẫn chỉ ở trang Hóa đơn đầu vào; màn soạn gọi lại endpoint này khi có sự kiện `inputInvoice` thay vì
 * nạp lại cả báo giá (đang soạn dở, và báo giá có thể nặng hàng chục MB ảnh).
 *
 * QUYỀN = đúng GET /api/quotes/:id: `canOnQuote(read)` (404 / 403 cùng câu), và đúng PHẦN mà GET đó trả cho người gọi —
 * account Hà Nội (`quote:hn:fill`, presentQuoteForAccountHn) chỉ thấy phía "hn"; mọi người đọc được báo giá khác thấy cả hai
 * phía (presentQuote / presentQuoteForInternal đều trả bảng nội bộ + bảng HN). Không ảnh, không Ngày HĐ / ghi chú kế toán.
 * Đọc bảng qua SQL đã CẮT `paidProof`.
 */
export async function daChiCuaBaoGia(req: Request): Promise<{
  quoteId: number; sheet: DaChiHangDto[]; hn: DaChiHangDto[]; vatChuaChi: { sheet: DaChiHangDto[]; hn: DaChiHangDto[] };
  /** Mức VAT kế toán chọn RIÊNG cho khoản: rid → 8 | 10 (hàng không có trong map thì theo % VAT của báo giá). */
  mucVat: { sheet: Record<string, number>; hn: Record<string, number> };
}> {
  const { id, phia, q } = await kiemXemBangNoiBo(req);
  const khoan = await docKhoanChiTrongTx(prisma, id);
  // Lúc đưa HĐ VAT lên — một câu, chỉ siêu dữ liệu (không dataUrl).
  const vatIds = [...khoan.values()].map((e) => e.currentVatProofId).filter((x): x is number => x != null);
  const vatLuc = new Map<number, Date>(
    vatIds.length ? (await prisma.inputInvoiceProof.findMany({ where: { id: { in: vatIds } }, select: { id: true, uploadedAt: true } })).map((a) => [a.id, a.uploadedAt] as [number, Date]) : [],
  );
  const theoPhia = new Map<PhiaKhoanChi, KhoanXemHang[]>();
  for (const side of phia) theoPhia.set(side, khoanXemTheoRid(side, await bangCuaPhia(prisma, id, side), khoan, vatLuc));
  // Hàng cờ JSON cũ chỉ lưu id người tích — tra tên MỘT câu (gồm cả tài khoản đã xoá, như danh sách Hóa đơn đầu vào).
  const idCanTra = new Set<number>();
  for (const ds of theoPhia.values()) for (const h of ds) if (!h.paidByName && h.paidById != null) idCanTra.add(h.paidById);
  const ten = new Map<number, string>(
    idCanTra.size ? ((await prisma.user.findMany({ where: { id: { in: [...idCanTra] } }, select: { id: true, displayName: true }, includeDeleted: true } as any)) as { id: number; displayName: string }[]).map((u) => [u.id, u.displayName] as [number, string]) : [],
  );
  const dto = (side: PhiaKhoanChi, paid: boolean): DaChiHangDto[] => (theoPhia.get(side) ?? []).filter((h) => h.paid === paid).map((h) => ({
    rid: h.rid, paidAt: h.paidAt, paidByName: h.paidByName ?? (h.paidById != null ? ten.get(h.paidById) ?? null : null), coAnh: h.coAnh,
    paidMethod: h.paidMethod,
    laVat: h.laVat, coHdVat: h.coHdVat, hdVatLuc: h.hdVatLuc,
    xemChungTu: duocXemChungTu(req, q, h.loaiBang),
  }));
  // `sheet` / `hn` GIỮ NGHĨA CŨ (chỉ hàng ĐÃ CHI): bundle cũ còn mở trong tab coi mọi phần tử là "đã chi". Hàng CHƯA chi mà
  // đã có HĐ VAT đi riêng ở `vatChuaChi` — bundle cũ bỏ qua khoá lạ, không hiện nhầm thành "✓ Đã TT".
  const mucVat = (side: PhiaKhoanChi) => Object.fromEntries((phia.includes(side) ? [...khoan.values()] : []).filter((e) => e.side === side && e.vatPercent != null).map((e) => [e.rid, e.vatPercent as number]));
  return { quoteId: id, sheet: dto("sheet", true), hn: dto("hn", true), vatChuaChi: { sheet: dto("sheet", false), hn: dto("hn", false) }, mucVat: { sheet: mucVat("sheet"), hn: mucVat("hn") } };
}

/**
 * QUYỀN XEM BẢNG NỘI BỘ của MỘT báo giá cho các đường CHỈ XEM (cột Thanh toán + xem chứng từ từ nội bộ) = đúng GET
 * /api/quotes/:id: `canOnQuote(read)` (404 / 403), và đúng PHẦN mà GET đó trả — account Hà Nội (`quote:hn:fill`,
 * presentQuoteForAccountHn) chỉ phía "hn"; mọi người đọc được báo giá khác thấy cả hai phía (presentQuote /
 * presentQuoteForInternal đều trả bảng nội bộ + bảng HN). Báo giá đã xoá mềm: 404 (extension lọc `deletedAt`).
 */
type BaoGiaQuyen = { id: number; status: string; createdById: number; members: { userId: number; scopes: string[] }[] };
const docBaoGiaQuyen = (id: number) =>
  prisma.quote.findFirst({ where: { id }, select: { id: true, status: true, createdById: true, members: { select: { userId: true, scopes: true } } } }) as Promise<BaoGiaQuyen | null>;

async function kiemXemBangNoiBo(req: Request): Promise<{ id: number; phia: PhiaKhoanChi[]; q: BaoGiaQuyen }> {
  const id = Number(req.params.id);
  const q = await docBaoGiaQuyen(id);
  if (!q) throw httpError(404, "Không tìm thấy báo giá");
  if (!docDuocBaoGia(req.session, q)) throw httpError(403, "Bạn không có quyền xem báo giá này");
  return { id, phia: can(req.session, P.QUOTE_HN_FILL) ? ["hn"] : ["sheet", "hn"], q };
}

/** Kế toán của trang Hóa đơn đầu vào — xem chứng từ mọi khoản như ở trang đó (global, không cần quote:read). */
const laKeToanChungTu = (req: Request) => can(req.session, P.INVOICE_PAGE) && can(req.session, P.INVOICE_INPUT_PAY);

/**
 * AI MỞ ĐƯỢC CHỨNG TỪ (ảnh ủy nhiệm chi / HĐ VAT) của một hàng bảng nội bộ — chủ repo 2026-10-06: "admin, chủ báo giá, và
 * người được thêm vào báo giá khi được cho phép". HẸP HƠN quyền xem cột Thanh toán (chữ trạng thái vẫn theo canOnQuote read):
 *   · kế toán (invoice:page + invoice:input:pay — admin cũng có) → mọi hàng;
 *   · còn lại: PHẠM VI hiệu lực trên báo giá (permissions.quoteScopesFor — người tạo / quote:update:all = đủ 4 vùng; thành
 *     viên = đúng `scopes` được giao) phải chứa LOẠI BẢNG của hàng ("hcm" / "khach" / "hanoi"). Thành viên chỉ-xem (scopes
 *     rỗng), thành viên chỉ "main", người chỉ có quote:read:all / quote:internal:view mà không thuộc báo giá → KHÔNG.
 *   · Account Hà Nội được giao (hnWorkflow thêm họ làm thành viên scopes ["hanoi"]) → xem được hàng HÀ NỘI — "người được thêm
 *     vào báo giá cho phần đó"; phía "sheet" vẫn bị chặn trước ở kiemXemBangNoiBo.
 */
function duocXemChungTu(req: Request, q: BaoGiaQuyen, loaiBang: string | null): boolean {
  if (laKeToanChungTu(req)) return true;
  const pv = quoteScopesFor(req.session, q);
  return !!pv && !!loaiBang && (pv as string[]).includes(loaiBang);
}

/** Lớp phủ cho hàng THÔ của danh sách báo giá (nhánh bảng nội bộ của listQuotes) — để "Đã TT x/y" đếm theo khoản. */
export async function phuKeToanDanhSach(rows: { id: number }[]): Promise<void> {
  const theoBaoGia = await docKhoanChiTheoBaoGia(rows.map((r) => r.id));
  if (!theoBaoGia.size) return;
  for (const r of rows) {
    const k = theoBaoGia.get(r.id);
    if (k) phuKeToan(r, k);
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
//  GHI MỘT KHOẢN — PUT /api/quotes/input-invoices/:quoteId/:side/:rid
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type ThanKhoanChi = {
  baseVersion: number;
  paid?: boolean;
  paidMethod?: HinhThucChi;
  paidProof?: string | null;
  vatProof?: string | null;
  vatPercent?: 8 | 10 | null;
  invoiceDate?: string | null;
  paymentParts?: LanChiGui[];
  accountingNote?: string | null;
};

type AnhMoi = { dataUrl: string; mime: string; size: number; sha256: string };

/** Ảnh mới: giải base64 + soát magic bytes TRƯỚC transaction (không giữ khoá trong lúc làm việc CPU). */
function kiemAnhMoi(dataUrl: string): AnhMoi {
  const buf = decodeDataUrl(dataUrl);
  if (!buf) throw loiCoMa(415, "khong-phai-anh", "Ảnh chứng từ không hợp lệ");
  if (buf.length > MAX_PROOF_BYTES) throw loiCoMa(413, "anh-qua-lon", "Ảnh chứng từ quá lớn — hãy chụp lại nhỏ hơn");
  const kind = sniffImage(buf);
  if (!kind) throw loiCoMa(415, "khong-phai-anh", "Nội dung không phải ảnh PNG/JPG/WEBP");
  // Nhãn trong chuỗi client gửi không được tin: nhãn khớp kiểu THẬT (magic bytes) thì giữ nguyên chuỗi (đã qua regex
  // toàn chuỗi ở zod); lệch thì dựng lại data-URL từ BYTE + kiểu đã soát.
  const nhan = /^data:(image\/[a-z]+);/i.exec(dataUrl.trim())?.[1]?.toLowerCase().replace("image/jpg", "image/jpeg");
  const luu = nhan === kind.mime ? dataUrl.trim() : `data:${kind.mime};base64,${buf.toString("base64")}`;
  return { dataUrl: luu, mime: kind.mime, size: buf.length, sha256: sha256(buf) };
}

/** Hóa đơn VAT nhận cả PDF (hóa đơn điện tử) ngoài ảnh. Nhãn trong data-URL không được tin — soát magic bytes. */
const RE_TEP_VAT = /^data:(image\/(?:png|jpe?g|webp)|application\/pdf);base64,(.+)$/i;
const laPdf = (b: Buffer) => b.length > 5 && b.toString("ascii", 0, 5) === "%PDF-";

/** Tệp HĐ VAT mới: giải base64 + soát magic bytes TRƯỚC transaction (ảnh PNG/JPG/WEBP hoặc PDF), cùng trần với ảnh chứng từ. */
export function kiemTepVat(dataUrl: string): AnhMoi {
  const m = RE_TEP_VAT.exec(String(dataUrl).trim());
  let buf: Buffer | null;
  try { buf = m ? Buffer.from(m[2], "base64") : null; } catch { buf = null; }
  if (!buf || !buf.length) throw loiCoMa(415, "khong-phai-hd-vat", "Hóa đơn VAT không hợp lệ");
  if (buf.length > MAX_PROOF_BYTES) throw loiCoMa(413, "anh-qua-lon", "Tệp hóa đơn VAT quá lớn — tối đa khoảng 650 KB (chụp / xuất lại nhỏ hơn)");
  const mime = laPdf(buf) ? "application/pdf" : sniffImage(buf)?.mime;
  if (!mime) throw loiCoMa(415, "khong-phai-hd-vat", "Nội dung không phải ảnh PNG/JPG/WEBP hay PDF");
  // Dựng lại data-URL từ BYTE + kiểu đã soát (nhãn PDF trên byte ảnh, hay ngược lại, không lọt vào CSDL).
  return { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, mime, size: buf.length, sha256: sha256(buf) };
}

/** Ảnh trong JSON cũ của hàng → dòng InputInvoiceProof `json-cu`. Không qua được regex ảnh thì bỏ (vốn không xem được). */
export function anhTuJsonCu(dataUrl: unknown): AnhMoi | null {
  if (typeof dataUrl !== "string" || !PAYMENT_PROOF_DATA_URL_RE.test(dataUrl)) return null;
  const buf = decodeDataUrl(dataUrl);
  if (!buf) return null;
  const nhan = /^data:(image\/[a-z]+);/i.exec(dataUrl)?.[1]?.toLowerCase() ?? "image/png";
  return { dataUrl, mime: sniffImage(buf)?.mime ?? nhan, size: buf.length, sha256: sha256(buf) };
}

export type DongBang = { t: Record<string, any>; it: Record<string, any>; ten: string };

/** Bảng của MỘT phía của một báo giá, đã cắt ảnh (còn cờ `hasPaidProof`), đọc bằng client `db` (thường là tx). */
export async function bangCuaPhia(db: Pick<TxClient, "$queryRaw">, quoteId: number, side: PhiaKhoanChi): Promise<unknown[]> {
  if (side === "hn") return (await bangHnTheoBaoGia([quoteId], db)).get(quoteId) ?? [];
  const rows = await bangNoiBoTheoSheet([quoteId], db);
  rows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.sheetId - b.sheetId);
  return rows.flatMap((r) => (Array.isArray(r.tables) ? r.tables : []));
}

/**
 * Ảnh base64 CŨ của đúng một hàng (theo rid) — câu riêng, chỉ khi hàng có cờ `hasPaidProof`: các đường đọc khác đều đã
 * cắt ảnh ở SQL. Trả mọi bản khớp THEO THỨ TỰ hiển thị (trang `order` rồi id, bảng, hàng) — >1 nghĩa là rid trùng; bản
 * ĐẦU là bản mà luật "mỗi rid kế thừa một lần" của đường Lưu coi là hàng gốc.
 */
async function anhJsonCuCuaHang(db: Pick<TxClient, "$queryRaw">, quoteId: number, side: PhiaKhoanChi, rid: string): Promise<(string | null)[]> {
  const rows = side === "hn"
    ? await db.$queryRaw<{ p: string | null }[]>`
        SELECT it.v->>'paidProof' AS p
          FROM "Quote" q,
               jsonb_array_elements(CASE WHEN jsonb_typeof(q."hnTables") = 'array' THEN q."hnTables" ELSE '[]'::jsonb END) WITH ORDINALITY AS t(v, o),
               jsonb_array_elements(CASE WHEN jsonb_typeof(t.v) = 'object' AND jsonb_typeof(t.v->'items') = 'array' THEN t.v->'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS it(v, o)
         WHERE q.id = ${quoteId} AND jsonb_typeof(it.v) = 'object' AND it.v->>'rid' = ${rid}
         ORDER BY t.o, it.o`
    : await db.$queryRaw<{ p: string | null }[]>`
        SELECT it.v->>'paidProof' AS p
          FROM "QuoteSheet" s,
               jsonb_array_elements(CASE WHEN jsonb_typeof(s."extraTables") = 'array' THEN s."extraTables" ELSE '[]'::jsonb END) WITH ORDINALITY AS t(v, o),
               jsonb_array_elements(CASE WHEN jsonb_typeof(t.v) = 'object' AND jsonb_typeof(t.v->'items') = 'array' THEN t.v->'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS it(v, o)
         WHERE s."quoteId" = ${quoteId} AND t.v->>'category' IN ('hcm', 'khach')
           AND jsonb_typeof(it.v) = 'object' AND it.v->>'rid' = ${rid}
         ORDER BY s."order", s.id, t.o, it.o`;
  return rows.map((r) => r.p);
}

async function tenNguoi(db: Pick<TxClient, "user">, id: number | null | undefined): Promise<string | null> {
  if (id == null) return null;
  const u = await db.user.findFirst({ where: { id }, select: { displayName: true }, includeDeleted: true } as any);
  return (u as { displayName?: string } | null)?.displayName ?? null;
}

/**
 * GIEO một khoản từ cờ JSON cũ của hàng (chưa có khoản): `INSERT … ON CONFLICT DO NOTHING` (hai người cùng gieo thì
 * một người thắng, người kia không ghi gì) — paid/paidAt/paidById chép nguyên, ảnh cũ thành InputInvoiceProof
 * `json-cu`, `legacySeed` ghi lại đúng cờ JSON lúc gieo. KHÔNG đụng một byte JSON. Dùng chung với
 * src/khoanChiBackfill.ts. Trả id khoản (của mình hoặc của người thắng) và cờ "mình vừa tạo".
 */
export async function gieoKhoan(
  tx: TxClient,
  p: { quoteId: number; side: PhiaKhoanChi; rid: string; hang: DongBang | null; coNgay: boolean; coCa?: boolean; nguon: "trang" | "json-cu"; actorId: number | null; actorName: string | null },
): Promise<{ id: number; taoMoi: boolean }> {
  const h = hatGiongJson(p.hang?.it);
  const paidByName = h.paid ? await tenNguoi(tx, h.paidById) : null;
  const rowSnapshot = p.hang ? chupHang(p.hang, p.coNgay, p.side, !!p.coCa) : {};
  const n = await tx.inputInvoiceEntry.createMany({
    data: [{
      quoteId: p.quoteId, side: p.side, rid: p.rid,
      paid: h.paid,
      paidAt: h.paid && h.paidAt ? new Date(h.paidAt) : null,
      paidById: h.paidById,
      paidByName,
      rowSnapshot: rowSnapshot as Prisma.InputJsonValue,
      legacySeed: h as unknown as Prisma.InputJsonValue,
      source: h.paid || h.hasProof ? "json-cu" : p.nguon,
      version: 0,
      updatedById: p.actorId,
      updatedByName: p.actorName,
    }],
    skipDuplicates: true,
  });
  const [e] = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "InputInvoiceEntry" WHERE "quoteId" = ${p.quoteId} AND side = ${p.side} AND rid = ${p.rid}`;
  if (!e) throw httpError(500, "Không tạo được khoản chi");
  if (n.count > 0 && h.hasProof) {
    // Hàng ĐẦU mang rid này — cùng hàng mà `p.hang` trỏ tới (người gọi duyệt theo đúng thứ tự đó).
    const [anhCu] = await anhJsonCuCuaHang(tx, p.quoteId, p.side, p.rid);
    const anh = anhTuJsonCu(anhCu);
    if (anh) {
      const pr = await tx.inputInvoiceProof.create({
        data: {
          entryId: e.id, dataUrl: anh.dataUrl, mime: anh.mime, size: anh.size, sha256: anh.sha256, source: "json-cu",
          uploadedAt: h.paidAt ? new Date(h.paidAt) : new Date(), uploadedById: h.paidById, uploadedByName: paidByName,
        },
        select: { id: true },
      });
      // Ảnh cũ chỉ là ảnh HIỆN TẠI nếu hàng đang "đã trả" — không thì rút ngay vào lịch sử (vẫn giữ).
      if (h.paid) await tx.inputInvoiceEntry.update({ where: { id: e.id }, data: { currentProofId: pr.id } });
      else await tx.inputInvoiceProof.update({ where: { id: pr.id }, data: { retiredAt: new Date(), retiredReason: "bo-danh-dau" } });
    }
  }
  return { id: e.id, taoMoi: n.count > 0 };
}

/** Ảnh chụp những gì nhật ký cần của một khoản — KHÔNG BAO GIỜ có ảnh (AuditEvent không mã hoá; chép ảnh = nhân bản PII). */
function nhatKyKhoan(e: KhoanChiNap | null, ten: string, sha: string | null, nguon: string, vatSha: string | null = null) {
  return e
    ? {
        side: e.side, rid: e.rid, ten, version: e.version, paid: e.paid, paidAt: e.paidAt ?? null, paidById: e.paidById ?? null,
        // HIỆU LỰC, không phải cột thô: khoản cũ (NULL) đổi sang tiền mặt phải đọc "chuyen-khoan → tien-mat" ở Nhật ký.
        paidByName: e.paidByName ?? null, paidMethod: hinhThucHieuLuc(e.paid, e.paidMethod), proofId: e.currentProofId ?? null, proofSha256: sha,
        vatProofId: e.currentVatProofId ?? null, vatProofSha256: vatSha,
        vatPercent: e.vatPercent ?? null, invoiceDate: ngayRaChuoi(e.invoiceDate), accountingNote: e.accountingNote ?? null, nguon,
        lanChi: docLanChi(e.paymentParts).map((d, i) => ({ lan: i + 1, soTien: d.amount, ngay: d.date, hinhThuc: d.method, duyetBoi: d.duyetBoi, khongDuyetBoi: d.tuChoiBoi, daChi: !!d.chiLuc })),
      }
    : null;
}

async function shaCua(db: Pick<TxClient, "inputInvoiceProof">, id: number | null | undefined) {
  if (id == null) return null;
  return (await db.inputInvoiceProof.findFirst({ where: { id }, select: { sha256: true } }))?.sha256 ?? null;
}

const fmtTien = (n: number) => new Intl.NumberFormat("vi-VN").format(n);

/**
 * MỞ một khoản để ghi, TRONG transaction: khoá báo giá (FOR SHARE), định vị hàng, gieo khoản nếu chưa có, khoá khoản (FOR
 * UPDATE) rồi so mốc `baseVersion`. Dùng chung cho kế toán ghi khoản (ghiKhoanChi) và người duyệt chi (duyetChi) — hai đường
 * phải xếp hàng trên CÙNG một khoá, nếu không dấu duyệt và số tiền có thể lệch nhau.
 */
async function moKhoanDeGhi(tx: TxClient, p: { quoteId: number; side: PhiaKhoanChi; rid: string; baseVersion: number; dsMau: MauBangNoiBo[]; uid: number | null; toi: string | null }) {
  const { quoteId, side, rid, dsMau, uid, toi } = p;
  // (3) Quote FOR SHARE: chặn báo giá bị xoá / Lưu (Quote FOR UPDATE) chen giữa lúc đọc hàng và lúc ghi khoản,
  // nhưng không chặn kế toán khác (FOR SHARE tương thích nhau). SQL thô: không qua extension, không phát SSE.
  const [q] = await tx.$queryRaw<{ id: number; deletedAt: Date | null; hnStatus: string | null; companyId: number; vatPercent: unknown }[]>`
    SELECT id, "deletedAt", "hnStatus", "companyId", "vatPercent" FROM "Quote" WHERE id = ${quoteId} FOR SHARE`;
  if (!q) throw loiCoMa(404, "khong-thay-bao-gia", "Không tìm thấy báo giá");
  if (q.deletedAt) throw loiCoMa(409, "bao-gia-da-xoa", "Báo giá này đã bị xoá — khoản chi của nó chỉ còn để xem.");

  const bang = await bangCuaPhia(tx, quoteId, side);
  const khop = [...hangCuaPhia(side, bang)].filter((h) => typeof h.it.rid === "string" && h.it.rid.trim() === rid);
  if (khop.length > 1) {
    throw loiCoMa(409, "hang-trung-ma", "Có hai dòng cùng mã nội bộ trong báo giá này — nhờ người soạn mở báo giá và bấm Lưu một lần (máy tự tách mã), rồi thử lại.");
  }
  const hang = khop[0] ?? null;
  // Hàng thuộc TẬP TRANG: đã duyệt theo hàng — Chi phí HCM / Phí KH qua `approved`; Hà Nội qua trạng thái hàng (hàng
  // cũ chưa có trạng thái riêng suy từ CẢ PHẦN đã duyệt — src/hnDuyetHang.ts).
  const duDieuKien = !!hang && (side === "hn" ? daDuyetHangHn(hang.it, q) : hang.it.approved === true);
  const coNgay = hang ? bangNoiBoCoNgay(hang.t, q.companyId, dsMau) : false;
  const coCa = hang ? bangNoiBoCoCa(hang.t, q.companyId, dsMau) : false;   // Số Ca (mẫu CINETOUR)

  const [daCo] = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "InputInvoiceEntry" WHERE "quoteId" = ${quoteId} AND side = ${side} AND rid = ${rid}`;
  if (!hang && !daCo) throw loiCoMa(404, "khong-thay-hang", "Không tìm thấy dòng này trong báo giá (có thể vừa bị xoá hoặc đổi) — hãy tải lại trang.");
  // Ghi lên hàng NGOÀI tập trang chỉ khi hàng đó đã có dữ liệu kế toán (khoản, hoặc cờ / ảnh JSON cũ): kế toán vẫn
  // phải bỏ tích / sửa ghi chú được sau khi người duyệt bỏ duyệt — nhưng không mở khoản mới cho hàng chưa duyệt.
  if (hang && !duDieuKien && !daCo && !coDauVetJsonCu(hang.it)) {
    throw loiCoMa(409, "hang-chua-duyet", side === "hn" ? "Dòng Hà Nội này chưa được duyệt nên chưa là khoản chi." : "Dòng này chưa được duyệt nên chưa là khoản chi.");
  }

  // (4) Chưa có khoản → gieo (từ cờ JSON cũ nếu có). Hai người cùng gieo: ON CONFLICT DO NOTHING, rồi xếp hàng ở (5).
  let nguonTruoc = "bang";
  if (!daCo) {
    const g = await gieoKhoan(tx, { quoteId, side, rid, hang, coNgay, coCa, nguon: "trang", actorId: uid, actorName: toi });
    // Nhật ký "trước": khoản vừa gieo từ cờ JSON cũ = nguồn json-cu; gieo trắng (chưa có dữ liệu kế toán nào) = khong.
    if (g.taoMoi) nguonTruoc = coDauVetJsonCu(hang?.it) ? "json-cu" : "khong";
  }

  // (5) Khoá ĐÚNG khoản này rồi mới so mốc — hai kế toán cùng một khoản xếp hàng ở đây, người sau 409.
  const [e] = await tx.$queryRaw<KhoanChiNap[]>`
    SELECT id, "quoteId", side, rid, paid, "paidAt", "paidById", "paidByName", "paidMethod", "paidSnapshot", "currentProofId", "currentVatProofId", "invoiceDate", "paymentParts", "vatPercent",
           "accountingNote", "rowSnapshot", "legacySeed", source, version, "updatedAt", "updatedByName"
      FROM "InputInvoiceEntry" WHERE "quoteId" = ${quoteId} AND side = ${side} AND rid = ${rid} FOR UPDATE`;
  if (!e) throw httpError(500, "Không đọc được khoản chi vừa tạo");
  if (e.version !== p.baseVersion) {
    throw loiCoMa(409, "khoan-chi-da-doi", "Kế toán khác vừa sửa khoản này — trang đã nạp lại, phần bạn đang nhập vẫn giữ. Kiểm lại rồi bấm Lưu lần nữa.");
  }
  const tien = hang ? chupHang(hang, coNgay, side, coCa).amount : null;
  /** Tổng phải trả (gồm VAT nếu chứng từ VAT) — mẫu số của "đã chi / tổng". */
  const phaiTraTheo = (vatRieng: number | null | undefined) => (tien == null ? null : tongPhaiTra(tien, hang!.it.chungTu, thueSuatVat(vatRieng, hang!.it.chungTu, q.vatPercent)));
  return { hang, duDieuKien, coNgay, coCa, e, nguonTruoc, tien, phaiTra: phaiTraTheo(e.vatPercent), phaiTraTheo, vatBaoGia: q.vatPercent };
}

export async function ghiKhoanChi(req: Request): Promise<{ row: KhoanChiDto }> {
  const s = req.session;
  // Route đã gác invoice:page; kiểm lại ở đây vì mọi đường gọi mới (job, route khác) đều đi qua hàm này.
  if (!can(s, P.INVOICE_PAGE)) throw httpError(403, "Bạn không có quyền mở trang Hóa đơn đầu vào");
  const quoteId = Number(req.params.quoteId);
  const side = String(req.params.side) as PhiaKhoanChi;
  const rid = String(req.params.rid);
  const b = req.body as ThanKhoanChi;

  // (1) QUYỀN THEO TỪNG TRƯỜNG — như updateSheetInvoice: thiếu quyền của BẤT KỲ trường nào là 403 và không ghi gì.
  // HĐ VAT và HÌNH THỨC CHI cùng nhóm quyền với ảnh ủy nhiệm chi (invoice:input:pay) — cùng người cầm chứng từ tiền.
  const chamTien = b.paid !== undefined || b.paidMethod !== undefined || b.paidProof !== undefined || b.vatProof !== undefined || b.paymentParts !== undefined || b.vatPercent !== undefined;
  const chamSua = b.invoiceDate !== undefined || b.accountingNote !== undefined;
  if (chamTien && !can(s, P.INVOICE_INPUT_PAY)) {
    throw httpError(403, "Bạn không có quyền đánh dấu ĐÃ CHI / ảnh chứng từ / hóa đơn VAT — nhờ quản trị cấp quyền 'Hóa đơn đầu vào: tích ĐÃ CHI + ảnh chứng từ'.");
  }
  if (chamSua && !can(s, P.INVOICE_EDIT)) throw httpError(403, "Bạn không có quyền sửa Ngày hóa đơn / Ghi chú kế toán");

  // (2) Việc nặng TRƯỚC transaction: soát ảnh, danh sách mẫu (cột Số Ngày), tên người ghi.
  const anhMoi = typeof b.paidProof === "string" ? kiemAnhMoi(b.paidProof) : null;
  const vatMoi = typeof b.vatProof === "string" ? kiemTepVat(b.vatProof) : null;
  const [dsMau, toi] = await Promise.all([dsMauBangNoiBo(), tenNguoi(prisma, s.userId)]);
  const uid = s.userId ?? null;

  const kq = await prisma.$transaction(async (tx) => {
    const { hang, duDieuKien, coNgay, coCa, e, nguonTruoc, tien, phaiTra: phaiTraCu, phaiTraTheo, vatBaoGia } = await moKhoanDeGhi(tx, { quoteId, side, rid, baseVersion: b.baseVersion, dsMau: dsMau as MauBangNoiBo[], uid, toi });
    const ten = hang?.ten || (e.rowSnapshot && typeof e.rowSnapshot === "object" ? String((e.rowSnapshot as any).name ?? "") : "");
    const truoc = nhatKyKhoan(e, ten, await shaCua(tx, e.currentProofId), nguonTruoc, await shaCua(tx, e.currentVatProofId));

    // (6) Áp thay đổi.
    const now = new Date();
    const data: Prisma.InputInvoiceEntryUpdateInput = {};
    // MỨC VAT của khoản đổi → tổng phải trả đổi, nên tính trước khi suy "Đã chi". Lệnh đã duyệt giữ nguyên: dấu gắn với số tiền.
    if (b.vatPercent !== undefined) {
      if (loaiChungTu(hang?.it.chungTu) !== "VAT") throw loiCoMa(409, "khong-phai-vat", "Chỉ chọn mức VAT cho khoản có chứng từ VAT.");
      data.vatPercent = b.vatPercent;
    }
    const phaiTra = phaiTraTheo(b.vatPercent === undefined ? e.vatPercent : b.vatPercent);
    const doiThue = phaiTra !== phaiTraCu;
    // Khoản tích Đã chi từ trước khi có chi từng lần: không ghi đã trả bao nhiêu, nên không biết đổi thuế xong là đủ hay thiếu.
    if (doiThue && e.paid && b.paid !== false && !docLanChi(e.paymentParts).length) {
      throw loiCoMa(409, "khoan-da-chi", "Khoản này đã chi xong từ trước khi có chi từng lần nên không đổi mức VAT được. Bỏ tích Đã chi, lưu, rồi chọn mức VAT và nhập lại lần chi.");
    }
    // LỆNH CHI TỪNG LẦN: gộp trước mọi bước khác — "Đã chi" của cả khoản suy từ danh sách SAU khi gộp.
    const nguoi = { id: uid, ten: toi, luc: now };
    const lanCu = docLanChi(e.paymentParts);
    let lanSau = b.paymentParts ? gopLanChi(lanCu, b.paymentParts, nguoi) : lanCu;
    if (b.paymentParts) {
      if (e.paid && !lanCu.length && lanSau.length) throw loiCoMa(409, "khoan-da-chi", "Khoản này đã chi xong từ trước — bỏ tích Đã chi rồi mới lập lệnh chi từng lần.");
      const coMoi = lanSau.some((d) => { const c = lanCu.find((x) => x.id === d.id); return !c || c.amount !== d.amount || (!c.chiLuc && !!d.chiLuc); });
      if (coMoi && !hang) throw loiCoMa(409, "hang-khong-con", "Dòng này không còn trong báo giá — không ghi thêm lần chi được nữa.");
      if (coMoi && !duDieuKien) throw loiCoMa(409, "hang-chua-duyet", "Dòng này chưa được account duyệt — chưa ghi lần chi được.");
    }
    /** Ảnh chụp lúc ĐÓNG khoản: hàng + số phải trả gồm thuế, để báo giá đổi % VAT về sau thì trang còn báo "số tiền đã đổi". */
    const chupDaChi = () => ({ ...chupHang(hang!, coNgay, side, coCa), ...(phaiTra != null ? { phaiTra } : {}) }) as Prisma.InputJsonValue;
    let paidSau = e.paid;
    let proofSau = e.currentProofId;
    let doiTich = false;
    const rutAnh = async (id: number | null, lyDo: LyDoRutAnh) => {
      if (id == null) return;
      await tx.inputInvoiceProof.updateMany({
        where: { id, entryId: e.id, retiredAt: null },
        data: { retiredAt: now, retiredById: uid, retiredByName: toi, retiredReason: lyDo },
      });
    };

    if (b.paid === true) {
      if (!hang) throw loiCoMa(409, "hang-khong-con", "Dòng này không còn trong báo giá — không đánh dấu đã chi được nữa.");
      if (!e.paid) {
        if (!duDieuKien) throw loiCoMa(409, "hang-chua-duyet", side === "hn" ? "Phần Hà Nội của báo giá này chưa được duyệt — chưa đánh dấu đã chi được." : "Dòng này chưa được duyệt — chưa đánh dấu đã chi được.");
        // Chưa có lệnh duyệt đủ tiền thì chưa trả được. Đủ (tính cả lần đã trả) → tích cả khoản = trả nốt mọi lần đã duyệt.
        const duocDuyet = lanSau.reduce((t, d) => t + (d.duyetLuc ? d.amount : 0), 0);
        if (!lanSau.some((d) => d.duyetLuc) || duocDuyet < (tien ?? 0)) {
          throw loiCoMa(409, "chua-duyet-tt", `Mới được duyệt chi ${fmtTien(duocDuyet)} / ${fmtTien(tien ?? 0)} — nhập số tiền ở phần Các lần chi, người duyệt đồng ý rồi mới thanh toán được.`);
        }
        lanSau = chiMoiLanDaDuyet(lanSau, nguoi, b.paidMethod);
        // Hình thức vắng (bundle cũ còn mở trong tab) → NULL = chuyển khoản, đúng nghĩa của bundle đó.
        Object.assign(data, { paid: true, paidAt: now, paidById: uid, paidByName: toi, paidMethod: b.paidMethod ?? (lanSau.filter((d) => d.chiLuc).at(-1)?.method === "tien-mat" ? "tien-mat" : null) });
        paidSau = true;
        doiTich = true;
      } else if (lanSau.length && tongDaChiLan(lanSau) < ((doiThue ? phaiTra : tien) ?? 0)) {   // đổi mức VAT cùng lượt: thiếu phần thuế cũng là thiếu
        throw loiCoMa(409, "chua-chi-du", `Đã chi ${fmtTien(tongDaChiLan(lanSau))} / ${fmtTien((doiThue ? phaiTra : tien) ?? 0)} — thêm lần chi cho phần còn thiếu.`);
      }
      // Tích mới, hoặc tích lại khoản đã chi = "xác nhận số tiền hiện tại": chụp lại hàng làm bằng chứng số đã chi.
      data.paidSnapshot = chupDaChi();
    } else if (b.paid === false && e.paid) {
      Object.assign(data, { paid: false, paidAt: null, paidById: null, paidByName: null, paidMethod: null, paidSnapshot: Prisma.DbNull });
      await rutAnh(proofSau, "bo-danh-dau");
      proofSau = null;
      paidSau = false;
      doiTich = true;
      lanSau = boChiMoiLan(lanSau);
    } else if ((b.paymentParts || doiThue) && lanSau.length) {
      // (Gồm cả `paid: false` gửi kèm cho khoản đang mở: cờ cả khoản không bao giờ được trái với các lần.) "Đã chi" cả khoản SUY TỪ các lần: trả đủ tổng phải trả → đóng khoản; đang đóng mà tiền đã chi tụt dưới thành tiền
      // (bỏ dấu một lần) → mở lại. Ảnh chứng từ giữ nguyên khi còn lần nào đã trả.
      const daChi = tongDaChiLan(lanSau);
      if (!e.paid && hang && daChi > 0 && daChi >= (phaiTra ?? 0)) {
        Object.assign(data, { paid: true, paidAt: now, paidById: uid, paidByName: toi, paidMethod: lanSau.filter((d) => d.chiLuc).at(-1)!.method,
          paidSnapshot: chupDaChi() });
        paidSau = doiTich = true;
      } else if (e.paid && daChi < ((doiThue ? phaiTra : tien) ?? Number(docAnhChup(e.paidSnapshot)?.amount ?? 0))) {   // đổi mức VAT: thiếu phần thuế cũng là chưa trả đủ
        Object.assign(data, { paid: false, paidAt: null, paidById: null, paidByName: null, paidMethod: null, paidSnapshot: Prisma.DbNull });
        if (daChi === 0) { await rutAnh(proofSau, "bo-danh-dau"); proofSau = null; }
        paidSau = false;
        doiTich = true;
      }
    }
    // Kế toán tự đổi mức VAT mà khoản vẫn đủ tiền: số phải trả mới là do chính họ chọn — không nhắc lại như một thay đổi từ bên ngoài.
    if (doiThue && e.paid && paidSau && data.paidSnapshot === undefined && e.paidSnapshot && phaiTra != null) {
      data.paidSnapshot = { ...(e.paidSnapshot as Record<string, unknown>), phaiTra } as Prisma.InputJsonValue;
    }
    const lanDoi = JSON.stringify(lanSau) !== JSON.stringify(lanCu);
    if (lanDoi) data.paymentParts = lanSau.length ? (lanSau as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
    const chiCu = tongDaChiLan(lanCu), chiSau = tongDaChiLan(lanSau);

    // ĐỔI HÌNH THỨC của khoản ĐANG đã chi (kế toán chọn nhầm) — ghi được cả khi hàng đã rời báo giá: đó là sửa bản ghi về
    // một khoản tiền đã trả, như ghi chú kế toán; tiền và ảnh không đổi (ảnh ủy nhiệm chi đã đính vẫn giữ nguyên).
    if (b.paidMethod !== undefined && !doiTich) {
      if (!paidSau) throw loiCoMa(400, "chua-danh-dau", "Chỉ chọn hình thức thanh toán cho khoản ĐÃ CHI — hãy tích 'Đã chi' trước (hoặc cùng lúc).");
      if (b.paidMethod !== e.paidMethod) data.paidMethod = b.paidMethod;
    }

    if (anhMoi) {
      if (!hang) throw loiCoMa(409, "hang-khong-con", "Dòng này không còn trong báo giá — không đính ảnh mới được nữa.");
      if (!paidSau && !chiSau) throw loiCoMa(400, "chua-danh-dau", "Chỉ đính ảnh chứng từ cho khoản ĐÃ CHI — hãy tích 'Đã chi' trước (hoặc cùng lúc).");
      const soAnh = await tx.inputInvoiceProof.count({ where: { entryId: e.id, loai: "chi" } });
      if (soAnh >= TRAN_ANH_MOI_KHOAN) {
        throw loiCoMa(400, "qua-nhieu-anh", `Khoản này đã có ${soAnh} ảnh (kể cả ảnh cũ trong lịch sử) — tối đa ${TRAN_ANH_MOI_KHOAN}.`);
      }
      await rutAnh(proofSau, "thay");
      const pr = await tx.inputInvoiceProof.create({
        data: { entryId: e.id, dataUrl: anhMoi.dataUrl, mime: anhMoi.mime, size: anhMoi.size, sha256: anhMoi.sha256, source: "upload", uploadedAt: now, uploadedById: uid, uploadedByName: toi },
        select: { id: true },
      });
      proofSau = pr.id;
    } else if (b.paidProof === null && proofSau != null) {
      await rutAnh(proofSau, "go-anh");
      proofSau = null;
    }
    if (proofSau !== e.currentProofId) data.currentProofId = proofSau;

    // HÓA ĐƠN VAT — ĐỘC LẬP với đã chi (đưa trước hay sau khi tích đều được; bỏ tích KHÔNG rút HĐ VAT). Chỉ THÊM: thay / gỡ
    // rút bản cũ vào lịch sử (KT-7). HĐ MỚI chỉ cho hàng còn trong báo giá và đang mang chứng từ VAT; GỠ thì được ở mọi
    // trạng thái (kế toán đưa nhầm phải sửa được cả khi chứng từ đã đổi khỏi VAT).
    let vatSau = e.currentVatProofId ?? null;
    if (vatMoi) {
      if (!hang) throw loiCoMa(409, "hang-khong-con", "Dòng này không còn trong báo giá — không đưa hóa đơn VAT mới được nữa.");
      if (loaiChungTu(hang.it.chungTu) !== "VAT") throw loiCoMa(409, "khong-phai-vat", "Chứng từ của dòng này không phải VAT — người soạn đổi chứng từ sang VAT ở màn soạn trước, rồi mới đưa hóa đơn VAT.");
      const soVat = await tx.inputInvoiceProof.count({ where: { entryId: e.id, loai: "vat" } });
      if (soVat >= TRAN_ANH_MOI_KHOAN) {
        throw loiCoMa(400, "qua-nhieu-anh", `Khoản này đã có ${soVat} hóa đơn VAT (kể cả bản cũ trong lịch sử) — tối đa ${TRAN_ANH_MOI_KHOAN}.`);
      }
      await rutAnh(vatSau, "thay");
      const pr = await tx.inputInvoiceProof.create({
        data: { entryId: e.id, loai: "vat", dataUrl: vatMoi.dataUrl, mime: vatMoi.mime, size: vatMoi.size, sha256: vatMoi.sha256, source: "upload", uploadedAt: now, uploadedById: uid, uploadedByName: toi },
        select: { id: true },
      });
      vatSau = pr.id;
    } else if (b.vatProof === null && vatSau != null) {
      await rutAnh(vatSau, "go-anh");
      vatSau = null;
    }
    if (vatSau !== (e.currentVatProofId ?? null)) data.currentVatProofId = vatSau;

    if (b.invoiceDate !== undefined) data.invoiceDate = b.invoiceDate ? ngayTuChuoi(b.invoiceDate) : null;
    if (b.accountingNote !== undefined) data.accountingNote = b.accountingNote ? b.accountingNote : null;
    if (hang) data.rowSnapshot = chupHang(hang, coNgay, side, coCa) as Prisma.InputJsonValue;
    Object.assign(data, { updatedById: uid, updatedByName: toi, version: { increment: 1 } });

    const sau = (await tx.inputInvoiceEntry.update({ where: { id: e.id }, data, select: CHON_KHOAN })) as KhoanChiNap;
    const anh = await tx.inputInvoiceProof.findMany({ where: { entryId: e.id }, select: CHON_ANH, orderBy: { id: "asc" } });
    return {
      dto: dtoKhoanChi({
        quoteId, side, rid, entry: sau, anh, itJson: hang?.it ?? null,
        tienHienTai: tien, vatBaoGia,
      }),
      // Tiền ra (> 0) / rút lại (< 0) / không đổi (0) — chọn mã nhật ký; mã viết thẳng ở lời gọi audit() để bộ dò đọc được.
      tienRa: doiTich ? (paidSau ? 1 : -1) : chiSau - chiCu,
      lanDoi,
      // Lệnh vừa thêm / vừa đổi số tiền đang CHỜ DUYỆT → báo người duyệt.
      choDuyet: lanSau.flatMap((d, i) => { const c = lanCu.find((x) => x.id === d.id);
        return trangThaiLan(d) === "cho-duyet" && (!c || c.amount !== d.amount || trangThaiLan(c) !== "cho-duyet") ? [{ lan: i + 1, amount: d.amount }] : []; }),
      ten, phaiTra,
      doiVat: vatSau !== (e.currentVatProofId ?? null),
      truoc,
      sau: nhatKyKhoan(sau, ten, await shaCua(tx, sau.currentProofId), "bang", await shaCua(tx, sau.currentVatProofId)),
    };
  });

  // (7) SAU commit: một sự kiện realtime + một dòng nhật ký. 4xx không tới đây nên không phát gì.
  emitChange("inputInvoice", "update");
  await audit(req, kq.tienRa > 0 ? "quote.internal.pay" : kq.tienRa < 0 ? "quote.internal.unpay" : kq.lanDoi ? "quote.internal.lenh-chi" : kq.doiVat ? "quote.internal.vat" : "quote.internal.ke-toan", {
    resource: "quote", resourceId: quoteId, before: kq.truoc, after: kq.sau,
  });
  if (kq.choDuyet.length) {
    const nguoiDuyet = (await nguoiDuyetChi()).filter((id) => id !== uid);
    await Promise.all(nguoiDuyet.map((id) => notify(id, {
      title: `Lệnh chi chờ duyệt: ${kq.ten || "khoản chi"}`,
      body: kq.choDuyet.map((c) => `Lần ${c.lan}: ${fmtTien(c.amount)}${kq.phaiTra != null ? ` / ${fmtTien(kq.phaiTra)}` : ""}`).join(" · "),
      link: "#/duyet-chi", resource: "quote", resourceId: quoteId,
    })));
  }
  return { row: kq.dto };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
//  DUYỆT CHI — PUT /api/quotes/input-invoices/duyet-chi
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type LenhDuyet = { quoteId: number; side: PhiaKhoanChi; rid: string; baseVersion: number; lanId: string; amount: number };

/** Tài khoản đang hoạt động có quyền duyệt chi — người nhận thông báo khi kế toán gửi lệnh. */
async function nguoiDuyetChi(): Promise<number[]> {
  const ds = await prisma.user.findMany({ where: { active: true }, select: { id: true, role: true, permissions: true, canSign: true } });
  return ds.filter((u) => resolveUserPermissions(u.role, u.permissions, u.canSign).includes(P.INVOICE_INPUT_APPROVE)).map((u) => u.id);
}

/**
 * Người duyệt thanh toán đồng ý / không đồng ý / rút lại quyết định cho nhiều LỆNH CHI. Gom theo KHOẢN (hai lần chi của cùng
 * khoản ghi trong một transaction, cùng một mốc), mỗi khoản một transaction: lệnh vừa bị kế toán sửa trả về ở `loi`, các
 * khoản khác vẫn ghi. Không có tiền ra ở đây — tiền chỉ ra khi kế toán bấm Thanh toán (ghiKhoanChi).
 */
export async function duyetChi(req: Request): Promise<{ ok: KhoanChiDto[]; loi: { key: string; lanId: string; message: string }[] }> {
  const s = req.session;
  if (!can(s, P.INVOICE_INPUT_APPROVE)) throw httpError(403, "Bạn không có quyền duyệt chi");
  const { quyet, lyDo, choVuot, khoan } = req.body as { quyet: QuyetDinhChi; lyDo?: string | null; choVuot?: boolean; khoan: LenhDuyet[] };
  // Hai người cho một lần tiền ra: người lập lệnh không tự duyệt lệnh của mình. Quản trị được miễn (nhật ký vẫn ghi đủ hai tên).
  const duocTuDuyet = s.role === "admin";
  const [dsMau, toi] = await Promise.all([dsMauBangNoiBo(), tenNguoi(prisma, s.userId)]);
  const uid = s.userId ?? null;
  const theoKhoan = new Map<string, LenhDuyet[]>();
  for (const k of khoan) { const key = `${k.quoteId}:${khoaKhoanChi(k.side, k.rid)}`; theoKhoan.set(key, [...(theoKhoan.get(key) ?? []), k]); }

  const ok: KhoanChiDto[] = [], loi: { key: string; lanId: string; message: string }[] = [];
  for (const [key, ds] of theoKhoan) {
    const { quoteId, side, rid, baseVersion } = ds[0];
    try {
      const kq = await prisma.$transaction(async (tx) => {
        const { hang, duDieuKien, coNgay, coCa, e, nguonTruoc, tien, phaiTra, vatBaoGia } = await moKhoanDeGhi(tx, { quoteId, side, rid, baseVersion, dsMau: dsMau as MauBangNoiBo[], uid, toi });
        if (quyet === "duyet" && !hang) throw loiCoMa(409, "hang-khong-con", "Dòng này không còn trong báo giá — không duyệt chi được.");
        if (quyet === "duyet" && !duDieuKien) throw loiCoMa(409, "hang-chua-duyet", "Dòng này chưa được account duyệt (hoặc vừa bị bỏ duyệt) — chưa duyệt chi được.");
        const nguoi = { id: uid, ten: toi, luc: new Date(), duocTuDuyet };
        const cu = docLanChi(e.paymentParts);
        let lan: LanChi[] = cu;
        for (const k of ds) lan = quyetLanChi(lan, { lanId: k.lanId, amount: k.amount, quyet, lyDo }, nguoi);
        // Vượt tổng phải trả (cộng MỌI lần đã chi + đã duyệt, kể cả các lệnh cùng lượt) thì phải được người duyệt xác nhận riêng.
        const duocDuyet = lan.reduce((t, d) => t + (d.duyetLuc || d.chiLuc ? d.amount : 0), 0);
        if (quyet === "duyet" && phaiTra != null && duocDuyet > phaiTra && !choVuot) {
          throw loiCoMa(409, "vuot-tong", `Duyệt xong thì các lần chi là ${fmtTien(duocDuyet)}, vượt số phải trả ${fmtTien(phaiTra)} — nạp lại trang rồi xác nhận nếu vẫn đồng ý.`);
        }
        const data: Prisma.InputInvoiceEntryUpdateInput = {
          paymentParts: lan as unknown as Prisma.InputJsonValue, updatedById: uid, updatedByName: toi, version: { increment: 1 },
          ...(hang ? { rowSnapshot: chupHang(hang, coNgay, side, coCa) as Prisma.InputJsonValue } : {}),
        };
        const sau = (await tx.inputInvoiceEntry.update({ where: { id: e.id }, data, select: CHON_KHOAN })) as KhoanChiNap;
        const anh = await tx.inputInvoiceProof.findMany({ where: { entryId: e.id }, select: CHON_ANH, orderBy: { id: "asc" } });
        const ten = hang?.ten ?? String((e.rowSnapshot as { name?: unknown } | null)?.name ?? "");
        return {
          dto: dtoKhoanChi({ quoteId, side, rid, entry: sau, anh, itJson: hang?.it ?? null, tienHienTai: tien, vatBaoGia }), ten,
          bao: ds.map((k) => { const i = lan.findIndex((d) => d.id === k.lanId); return { ai: lan[i].byId, lan: i + 1, amount: lan[i].amount }; }),
          truoc: nhatKyKhoan(e, ten, null, nguonTruoc), sau: nhatKyKhoan(sau, ten, null, "bang"),
        };
      });
      ok.push(can(s, P.INVOICE_PAGE) ? kq.dto : anLichSuChungTu(kq.dto));
      const dongY = quyet === "duyet", tuChoi = quyet === "tu-choi";
      await audit(req, dongY ? "quote.internal.duyet-chi" : tuChoi ? "quote.internal.khong-duyet-chi" : "quote.internal.bo-duyet-chi", { resource: "quote", resourceId: quoteId, before: kq.truoc, after: kq.sau });
      if (quyet !== "bo-duyet") {
        await Promise.all(kq.bao.filter((x) => x.ai != null && x.ai !== uid).map((x) => notify(x.ai!, {
          title: `${quyet === "duyet" ? "Đã duyệt chi" : "Không duyệt chi"} lần ${x.lan}: ${kq.ten || "khoản chi"}`,
          body: quyet === "duyet" ? `${fmtTien(x.amount)} — vào Hóa đơn đầu vào bấm Thanh toán.` : `${fmtTien(x.amount)}${lyDo ? ` — ${lyDo}` : ""}`,
          link: "#/invoices-in", resource: "quote", resourceId: quoteId, important: quyet === "tu-choi",
        })));
      }
    } catch (ex) {
      const st = (ex as { status?: number }).status;
      if (!st || st >= 500) throw ex;
      loi.push(...ds.map((k) => ({ key, lanId: k.lanId, message: (ex as Error).message })));
    }
  }
  if (ok.length) emitChange("inputInvoice", "update");
  return { ok, loi };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
//  XEM ẢNH — GET /api/quotes/input-invoices/:quoteId/:side/:rid/proof[?proofId=N]
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type KetQuaAnh = { paidProof: string | null; proofId: number | null; retiredAt: string | null; nguon: "bang" | "json-cu"; loai: LoaiChungTu; mime: string | null };

/**
 * Ảnh ủy nhiệm chi là DỮ LIỆU CÁ NHÂN của bên thứ ba (tên + số tài khoản + số tiền): ở trang Hóa đơn đầu vào chỉ người có
 * `invoice:input:pay` xem được, kể cả LỊCH SỬ (`?proofId=`) và hóa đơn VAT (`?loai=vat`). Từ bảng nội bộ, người đang xem
 * chính hàng đó chỉ xem được bản HIỆN TẠI qua docChungTuNoiBo (dưới). Mỗi lần xem ghi nhật ký (chỉ định danh, không chép
 * ảnh). Đọc được cả khoản của báo giá đã xoá mềm (bằng chứng chỉ-đọc).
 */
export async function docAnhKhoanChi(req: Request): Promise<KetQuaAnh> {
  const s = req.session;
  if (!can(s, P.INVOICE_PAGE) || !can(s, P.INVOICE_INPUT_PAY)) throw httpError(403, "Bạn không có quyền xem ảnh chứng từ");
  const quoteId = Number(req.params.quoteId);
  const side = String(req.params.side) as PhiaKhoanChi;
  const rid = String(req.params.rid);
  const proofId = req.query.proofId != null ? Number(req.query.proofId) : null;
  const loai: LoaiChungTu = laLoaiVat(req.query.loai) ? "vat" : "chi";

  const e = await prisma.inputInvoiceEntry.findUnique({ where: { quoteId_side_rid: { quoteId, side, rid } }, select: { id: true, currentProofId: true, currentVatProofId: true } });
  if (e) {
    // `proofId` mở MỘT tệp bất kỳ của khoản (lịch sử, cả hai loại); vắng thì bản HIỆN TẠI của loại đã chọn.
    const id = proofId ?? (loai === "vat" ? e.currentVatProofId : e.currentProofId);
    let ket: KetQuaAnh = { paidProof: null, proofId: null, retiredAt: null, nguon: "bang", loai, mime: null };
    if (id != null) {
      const p = await prisma.inputInvoiceProof.findFirst({ where: { id, entryId: e.id }, select: { id: true, dataUrl: true, retiredAt: true, loai: true, mime: true } });
      if (!p) throw loiCoMa(404, "khong-thay-anh", "Không tìm thấy ảnh này của khoản chi");
      ket = { paidProof: p.dataUrl, proofId: p.id, retiredAt: p.retiredAt ? p.retiredAt.toISOString() : null, nguon: "bang", loai: laLoaiVat(p.loai) ? "vat" : "chi", mime: p.mime };
    }
    await audit(req, "quote.internal.proof-view", { resource: "quote", resourceId: quoteId, after: { side, rid, proofId: ket.proofId, nguon: "bang", loai: ket.loai } });
    return ket;
  }
  // Chưa có khoản → ĐỌC DỰ PHÒNG ảnh trong JSON cũ của hàng (KT-3), lọc lại bằng regex như readProofDataUrl. HĐ VAT không có
  // bản JSON cũ nào.
  if (proofId != null || loai === "vat") throw loiCoMa(404, "khong-thay-anh", "Không tìm thấy ảnh này của khoản chi");
  const ds = await anhJsonCuCuaHang(prisma, quoteId, side, rid);
  if (ds.length > 1) throw loiCoMa(409, "hang-trung-ma", "Có hai dòng cùng mã nội bộ trong báo giá này — nhờ người soạn mở báo giá và bấm Lưu một lần.");
  if (!ds.length) throw loiCoMa(404, "khong-thay-hang", "Không tìm thấy dòng này trong báo giá");
  const anh = typeof ds[0] === "string" && PAYMENT_PROOF_DATA_URL_RE.test(ds[0]) ? ds[0] : null;
  await audit(req, "quote.internal.proof-view", { resource: "quote", resourceId: quoteId, after: { side, rid, proofId: null, nguon: "json-cu", loai: "chi" } });
  return { paidProof: anh, proofId: null, retiredAt: null, nguon: "json-cu", loai: "chi", mime: null };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
//  XEM CHỨNG TỪ TỪ BẢNG NỘI BỘ — GET /api/quotes/:id/khoan-chi/:side/:rid/anh?loai=chi|vat
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Chủ repo 2026-10-06: "có để kế toán cho hình và hiển thị bên nội bộ chứ". Người đang xem CHÍNH HÀNG ĐÓ ở bảng nội bộ (màn
 * soạn, Account HN, màn chỉ-xem nội bộ) mở được chứng từ HIỆN TẠI của hàng: ảnh ủy nhiệm chi (`loai=chi`) hoặc hóa đơn VAT
 * (`loai=vat`). CHỈ XEM — không lịch sử (bản đã rút chỉ kế toán xem), không sửa / gỡ.
 *
 * QUYỀN (thu hẹp theo chủ repo 2026-10-06 — xem duocXemChungTu): kế toán (invoice:input:pay) mọi hàng; người khác phải qua
 * cột Thanh toán (kiemXemBangNoiBo — canOnQuote read; account HN chỉ phía "hn") VÀ có phạm vi trên báo giá chứa loại bảng của
 * hàng (chủ / quote:update:all / thành viên được giao vùng đó) — người chỉ có quyền xem chung → 403. CỘNG: hàng phải ĐANG
 * nằm trong phía đó của báo giá (bản ĐẦU của rid — chủ khoản, cùng luật khoanXemTheoRid); khoản mồ côi (hàng đã xoá) hay rid
 * đoán mò là 404 — không có đường nào đọc tệp của hàng mà người gọi không nhìn thấy. Ảnh ủy nhiệm chi chỉ khi hàng ĐANG đã
 * chi (trạng thái hiệu lực); hàng chưa có khoản đọc dự phòng ảnh JSON cũ của đúng bản đầu. Mỗi lần xem ghi nhật ký
 * `quote.internal.proof-view` (`noiBo: true`), không chép ảnh.
 *
 * Ảnh của khoản TIỀN MẶT là ảnh PHIẾU CHI, không phải ủy nhiệm chi (chủ repo 2026-10-07): câu lỗi và `paidMethod` trả về theo
 * hình thức HIỆU LỰC của khoản, để hộp xem (web/src/components/XemChungTu.tsx) đặt đúng tên tờ giấy.
 */
export async function docChungTuNoiBo(req: Request): Promise<{
  dataUrl: string; mime: string | null; loai: LoaiChungTu; uploadedAt: string | null; uploadedByName: string | null;
  /** Hình thức hiệu lực của khoản (`loai=chi`) — null với hóa đơn VAT. */
  paidMethod: HinhThucChi | null;
}> {
  const side = String(req.params.side) as PhiaKhoanChi;
  const rid = String(req.params.rid).trim();
  const loai: LoaiChungTu = laLoaiVat(req.query.loai) ? "vat" : "chi";
  let quoteId: number, q: BaoGiaQuyen;
  if (laKeToanChungTu(req)) {
    // Kế toán: như trang Hóa đơn đầu vào (không có quote:read). Báo giá đã xoá mềm → 404 (xem ở trang của họ).
    quoteId = Number(req.params.id);
    const bg = await docBaoGiaQuyen(quoteId);
    if (!bg) throw httpError(404, "Không tìm thấy báo giá");
    q = bg;
  } else {
    const k = await kiemXemBangNoiBo(req);
    if (!k.phia.includes(side)) throw httpError(403, "Bạn không có quyền xem chứng từ của phần này");
    quoteId = k.id; q = k.q;
  }
  const hang = [...hangCuaPhia(side, await bangCuaPhia(prisma, quoteId, side))].find((h) => typeof h.it.rid === "string" && h.it.rid.trim() === rid);
  if (!hang) throw loiCoMa(404, "khong-thay-hang", "Không tìm thấy dòng này trong báo giá");
  if (!duocXemChungTu(req, q, side === "hn" ? "hanoi" : typeof hang.t.category === "string" ? hang.t.category : null)) {
    throw loiCoMa(403, "khong-xem-chung-tu", "Chỉ quản trị, chủ báo giá, kế toán và người được giao phần này mới xem được chứng từ thanh toán.");
  }
  const e = await prisma.inputInvoiceEntry.findUnique({ where: { quoteId_side_rid: { quoteId, side, rid } }, select: { id: true, paid: true, paidAt: true, paidById: true, paidByName: true, paidMethod: true, currentProofId: true, currentVatProofId: true } });
  const hinhThuc = loai === "chi" ? hinhThucHieuLuc(trangThaiHieuLuc(e, hang.it).paid, e?.paidMethod) : null;
  const khongThay = () => loiCoMa(404, "khong-thay-anh",
    loai === "vat" ? "Dòng này chưa có hóa đơn VAT" : hinhThuc === "tien-mat" ? "Dòng này chưa có ảnh phiếu chi" : "Dòng này chưa có ảnh ủy nhiệm chi");

  let tep: { id: number | null; dataUrl: string; mime: string | null; uploadedAt: Date | null; uploadedByName: string | null } | null = null;
  let nguon: "bang" | "json-cu" = "bang";
  if (loai === "vat") {
    if (e?.currentVatProofId == null) throw khongThay();
    const p = await prisma.inputInvoiceProof.findFirst({ where: { id: e.currentVatProofId, entryId: e.id, loai: "vat", retiredAt: null }, select: { id: true, dataUrl: true, mime: true, uploadedAt: true, uploadedByName: true } });
    tep = p;
  } else {
    const tt = trangThaiHieuLuc(e, hang.it);
    if (!tt.paid || !tt.hasPaidProof) throw khongThay();
    if (e) {
      const p = e.currentProofId != null
        ? await prisma.inputInvoiceProof.findFirst({ where: { id: e.currentProofId, entryId: e.id, loai: "chi", retiredAt: null }, select: { id: true, dataUrl: true, mime: true, uploadedAt: true, uploadedByName: true } })
        : null;
      tep = p;
    } else {
      nguon = "json-cu";
      const [cu] = await anhJsonCuCuaHang(prisma, quoteId, side, rid);   // bản ĐẦU của rid — đúng hàng đang hiện
      if (typeof cu === "string" && PAYMENT_PROOF_DATA_URL_RE.test(cu)) tep = { id: null, dataUrl: cu, mime: null, uploadedAt: tt.paidAt ? new Date(tt.paidAt) : null, uploadedByName: null };
    }
  }
  if (!tep) throw khongThay();
  await audit(req, "quote.internal.proof-view", { resource: "quote", resourceId: quoteId, after: { side, rid, proofId: tep.id, nguon, loai, noiBo: true } });
  return { dataUrl: tep.dataUrl, mime: tep.mime, loai, uploadedAt: tep.uploadedAt ? tep.uploadedAt.toISOString() : null, uploadedByName: tep.uploadedByName, paidMethod: hinhThuc };
}
