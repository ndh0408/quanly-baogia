// KHOẢN CHI — luật THUẦN của dữ liệu kế toán từng hàng bảng nội bộ (đã chi + ảnh chứng từ, Ngày hóa đơn, Ghi chú
// kế toán), chủ repo 2026-10-06: "cái thanh toán bên đó là cho kế toán, không nằm trong kia nữa".
//
// Dữ liệu nằm ở bảng RIÊNG `InputInvoiceEntry` / `InputInvoiceProof` (vì sao: chú thích model ở prisma/schema.prisma).
// Tệp này không chạm Prisma và không chạm HTTP — để ba nơi cùng dùng MỘT luật mà không đẻ vòng import [K4]
// (scripts/ci/check-architecture.mjs): đường Lưu báo giá (src/services/quoteService.ts, src/hnWorkflow.ts), dịch vụ
// kế toán (src/services/inputInvoiceService.ts) và công cụ chuyển dữ liệu (src/khoanChiBackfill.ts).
//
// ── BẤT BIẾN MÀ CÁC HÀM DƯỚI ĐÂY GIỮ ─────────────────────────────────────────────────────────────────────
//   KT-2  Bốn cờ cũ `paid/paidAt/paidById/paidProof` trong JSON hàng ĐÓNG BĂNG: payload không đổi được chúng.
//   KT-3  Trạng thái HIỆU LỰC = khoản (nếu có) thắng, không thì cờ JSON cũ — một hàm duy nhất `trangThaiHieuLuc`.
//   KT-4  Hàng hiệu lực ĐÃ CHI không biến mất được qua đường Lưu (`hangDaChiBiMat` → `loiHangDaChi`, 400).
//   KT-6  Khoản định vị bằng (báo giá, PHÍA, rid); rid duy nhất trong (báo giá, phía) — `tachRidTrung`.
import { randomUUID } from "node:crypto";
import { extraTableSum } from "./quoteUtils.js";
import { httpError } from "./httpError.js";
import { laNgayLich, homNayVN } from "./vnTime.js";
import { loaiChungTu, thueSuatVat } from "./thue-chi.js";
import { tongPhaiTra } from "./lan-chi.js";

/**
 * PHÍA của một hàng: "sheet" = Chi phí HCM + Phí khách hàng của MỌI trang (`QuoteSheet.extraTables`), "hn" = bảng Hà
 * Nội cấp báo giá (`Quote.hnTables`). Gộp hcm + khach làm một phía là CỐ Ý: thao tác "Chuyển loại" ở màn soạn
 * (web/src/components/ExtraTables.tsx) chỉ đổi `category` của bảng và giữ nguyên `rid` từng hàng — khoá theo loại bảng
 * thì một cú bấm làm mọi khoản của bảng thành mồ côi.
 */
export type PhiaKhoanChi = "sheet" | "hn";
export const PHIA_KHOAN_CHI: readonly PhiaKhoanChi[] = ["sheet", "hn"];
export const laPhiaKhoanChi = (s: unknown): s is PhiaKhoanChi => s === "sheet" || s === "hn";

/** Khoá của khoản trong MỘT báo giá. */
export const khoaKhoanChi = (side: string, rid: string) => `${side}:${rid}`;
/** Bảng "hanoi" (bản HN) → phía "hn"; mọi loại khác → "sheet". */
export const phiaCuaLoai = (category: unknown): PhiaKhoanChi => (category === "hanoi" ? "hn" : "sheet");

/** Lý do rút một ảnh khỏi khoản — ảnh KHÔNG BAO GIỜ bị xoá, chỉ rút vào lịch sử (KT-7). */
export type LyDoRutAnh = "thay" | "go-anh" | "bo-danh-dau";

/**
 * HÌNH THỨC CHI (chủ repo 2026-10-07: "thanh toán hóa đơn đầu vào có khi là tiền mặt"). Chuyển khoản có ủy nhiệm chi — thiếu
 * ảnh là thiếu chứng từ ("⚠ chưa có ảnh"); tiền mặt KHÔNG có ủy nhiệm chi, ảnh phiếu chi chỉ là tuỳ chọn.
 */
export type HinhThucChi = "chuyen-khoan" | "tien-mat";
export const HINH_THUC_CHI: readonly HinhThucChi[] = ["chuyen-khoan", "tien-mat"];
export const NHAN_HINH_THUC_CHI: Record<HinhThucChi, string> = { "chuyen-khoan": "Chuyển khoản", "tien-mat": "Tiền mặt" };
/**
 * Hình thức HIỆU LỰC — chỉ có nghĩa khi khoản ĐANG đã chi (chưa chi → null). Cột NULL (khoản tích trước 2026-10-07, cờ JSON
 * cũ, hay app cũ) và giá trị lạ đều là CHUYỂN KHOẢN: đó là nghĩa của mọi khoản trước khi có cột, nên chúng hiện y như cũ.
 */
export const hinhThucHieuLuc = (paid: boolean, paidMethod: unknown): HinhThucChi | null =>
  !paid ? null : paidMethod === "tien-mat" ? "tien-mat" : "chuyen-khoan";

/**
 * Một khoản như dịch vụ đọc từ CSDL — đủ cho luật trạng thái hiệu lực, lớp phủ và DTO. Không bao giờ mang `dataUrl`.
 */
export type KhoanChiNap = {
  id: number;
  quoteId: number;
  side: string;
  rid: string;
  paid: boolean;
  paidAt: Date | string | null;
  paidById: number | null;
  paidByName: string | null;
  /** 'chuyen-khoan' | 'tien-mat' | null (= chuyển khoản) — đọc qua hinhThucHieuLuc. Vắng = null (nguồn cũ). */
  paidMethod?: string | null;
  paidSnapshot: unknown;
  currentProofId: number | null;
  /** Hóa đơn VAT hiện tại (InputInvoiceProof loai 'vat') — ĐỘC LẬP với đã chi. Vắng = chưa có (đọc từ nguồn cũ). */
  currentVatProofId?: number | null;
  invoiceDate: Date | string | null;
  /** Các lần chi — đọc qua docLanChi. */
  paymentParts?: unknown;
  /** Mức VAT kế toán chọn (8 | 10); null = theo báo giá. */
  vatPercent?: number | null;
  accountingNote: string | null;
  rowSnapshot: unknown;
  legacySeed: unknown;
  source: string;
  version: number;
  updatedAt: Date | string | null;
  updatedByName: string | null;
};

/** Siêu dữ liệu một ảnh chứng từ (KHÔNG có `dataUrl` — ảnh chỉ tải theo yêu cầu, người có `invoice:input:pay`). */
export type AnhChungTuNap = {
  id: number;
  entryId: number;
  uploadedAt: Date | string;
  uploadedByName: string | null;
  retiredAt: Date | string | null;
  retiredReason: string | null;
  source: string;
  /** 'chi' = ủy nhiệm chi (mặc định), 'vat' = hóa đơn VAT. Vắng = 'chi'. */
  loai?: string;
  mime?: string;
};

/** Loại chứng từ của một ảnh / tệp trong InputInvoiceProof. */
export type LoaiChungTu = "chi" | "vat";
export const laLoaiVat = (loai: unknown) => loai === "vat";

// ── LỆNH CHI TỪNG LẦN (chủ repo 2026-12-22 — luồng ở shared/lan-chi.ts) ─────────────────────────────────────────────
/**
 * MỘT LẦN CHI của khoản (lần 1, lần 2, … theo thứ tự mảng): kế toán ghi số tiền → chờ duyệt → người có invoice:input:approve
 * đồng ý (`duyetLuc`) hoặc không (`tuChoiLuc` + lý do) → kế toán bấm Thanh toán (`chiLuc`). Dấu duyệt gắn với đúng SỐ TIỀN
 * của lần đó: sửa số tiền là phải duyệt lại. `date` = ngày thanh toán (chưa trả thì là ngày dự kiến, được trống).
 */
export type LanChi = {
  id: string; date: string | null; amount: number; method: HinhThucChi; note: string | null;
  byId: number | null; byName: string | null; at: string | null;
  duyetLuc: string | null; duyetById: number | null; duyetBoi: string | null;
  tuChoiLuc: string | null; tuChoiBoi: string | null; tuChoiLyDo: string | null;
  chiLuc: string | null; chiById: number | null; chiBoi: string | null;
};
/** Phần kế toán gửi lên cho một lần chi — dấu duyệt / dấu người ghi do MÁY CHỦ giữ, client không đặt được. */
export type LanChiGui = { id?: string; date?: string | null; amount: number; method: HinhThucChi; note?: string | null; chi?: boolean };
/** Trần số lần chi của một khoản — chỉ để chặn dữ liệu vô lý. */
export const TRAN_LAN_CHI = 200;
const CHUA_DUYET = { duyetLuc: null, duyetById: null, duyetBoi: null } as const;
const CHUA_TU_CHOI = { tuChoiLuc: null, tuChoiBoi: null, tuChoiLyDo: null } as const;
const CHUA_CHI = { chiLuc: null, chiById: null, chiBoi: null } as const;

const soHoacNull = (v: unknown): number | null => (typeof v === "number" ? v : null);
/** Đọc cột Json `paymentParts` an toàn: phần tử hỏng bị bỏ, không ném lỗi. */
export function docLanChi(v: unknown): LanChi[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => laObj(x) && typeof x.id === "string" && Number(x.amount) > 0).map((x: Record<string, any>) => ({
    id: x.id, date: chu(x.date), amount: Number(x.amount), method: x.method === "tien-mat" ? "tien-mat" : "chuyen-khoan", note: chu(x.note),
    byId: soHoacNull(x.byId), byName: chu(x.byName), at: isoHoacNull(x.at),
    duyetLuc: isoHoacNull(x.duyetLuc), duyetById: soHoacNull(x.duyetById), duyetBoi: chu(x.duyetBoi),
    tuChoiLuc: isoHoacNull(x.tuChoiLuc), tuChoiBoi: chu(x.tuChoiBoi), tuChoiLyDo: chu(x.tuChoiLyDo),
    chiLuc: isoHoacNull(x.chiLuc), chiById: soHoacNull(x.chiById), chiBoi: chu(x.chiBoi),
  }));
}
const cong = (ds: { amount: number }[]) => ds.reduce((t, d) => t + d.amount, 0);
/** Tổng các lần ĐÃ CHI (tiền thật sự đã ra). */
export const tongDaChiLan = (ds: LanChi[]): number => cong(ds.filter((d) => d.chiLuc));
/** Khoản đã có TIỀN RA: đã chi đủ, hoặc mới chi vài lần — cả hai đều không được biến mất khỏi báo giá (KT-4). */
export const daCoTienRa = (e: { paid?: boolean; paymentParts?: unknown } | null | undefined): boolean =>
  !!e && (!!e.paid || docLanChi(e.paymentParts).some((d) => d.chiLuc));

type NguoiGhi = { id: number | null; ten: string | null; luc: Date };
/** Đóng dấu ĐÃ CHI cho một lần đã được duyệt; chưa có ngày thì lấy hôm nay (giờ VN). */
const danhDauChi = (d: LanChi, n: NguoiGhi, method = d.method): LanChi => ({ ...d, method, date: d.date ?? homNayVN(n.luc).toISOString().slice(0, 10), chiLuc: n.luc.toISOString(), chiById: n.id, chiBoi: n.ten });
/** Tích "Đã chi" cả khoản = mọi lần ĐÃ DUYỆT mà chưa trả đều thành đã chi. */
export const chiMoiLanDaDuyet = (ds: LanChi[], n: NguoiGhi, method?: HinhThucChi): LanChi[] => ds.map((d) => (d.duyetLuc && !d.chiLuc ? danhDauChi(d, n, method) : d));
/** Bỏ tích "Đã chi" cả khoản = gỡ dấu đã chi của mọi lần (lệnh duyệt vẫn còn). */
export const boChiMoiLan = (ds: LanChi[]): LanChi[] => ds.map((d) => (d.chiLuc ? { ...d, ...CHUA_CHI } : d));

/**
 * GỘP danh sách kế toán gửi vào danh sách đang có, giữ dấu của máy chủ. Ném lỗi (không ghi gì) khi:
 *   · bấm thanh toán một lần CHƯA được duyệt (kể cả vừa sửa số tiền — dấu cũ hết hiệu lực);
 *   · xoá, hoặc sửa số tiền, của một lần ĐÃ CHI — phải bỏ đánh dấu đã chi trước, để tiền đã ra không đổi im lặng.
 * Sửa bất kỳ ô nào của lần bị KHÔNG DUYỆT là gửi lại lệnh (về chờ duyệt).
 */
export function gopLanChi(cu: LanChi[], gui: LanChiGui[], nguoi: NguoiGhi, sinh: () => string = randomUUID): LanChi[] {
  const theoId = new Map(cu.map((d) => [d.id, d]));
  const thay = new Set<string>();
  const sau = gui.map((g, i): LanChi => {
    const ten = `Chi lần ${i + 1}`;
    const c = g.id ? theoId.get(g.id) : undefined;
    if (g.id && (!c || thay.has(g.id))) throw loiCoMa(409, "khoan-chi-da-doi", `${ten} vừa được sửa ở nơi khác — trang đã nạp lại, hãy kiểm rồi lưu lại.`);
    const nhap = { date: g.date || null, amount: g.amount, method: g.method, note: chu(g.note) };
    if (!c) {
      if (g.chi) throw loiCoMa(409, "chua-duyet-tt", `${ten} chưa được duyệt — gửi lệnh trước, người duyệt đồng ý rồi mới bấm Thanh toán.`);
      return { id: sinh(), ...nhap, byId: nguoi.id, byName: nguoi.ten, at: nguoi.luc.toISOString(), ...CHUA_DUYET, ...CHUA_TU_CHOI, ...CHUA_CHI };
    }
    thay.add(c.id);
    const doiTien = c.amount !== g.amount;
    const chi = g.chi ?? !!c.chiLuc;
    if (doiTien && c.chiLuc) throw loiCoMa(409, "lan-chi-da-chi", `${ten} đã thanh toán — bỏ đánh dấu đã thanh toán, lưu lại rồi mới sửa số tiền.`);
    let d: LanChi = { ...c, ...nhap };
    // Người lập lệnh = người đặt ra SỐ TIỀN đang chờ duyệt: ai sửa số thì lệnh là của người đó (khoá "không tự duyệt" ở quyetLanChi).
    if (doiTien) d = { ...d, ...CHUA_DUYET, byId: nguoi.id, byName: nguoi.ten, at: nguoi.luc.toISOString() };
    if (c.tuChoiLuc && (doiTien || c.date !== nhap.date || c.method !== nhap.method || c.note !== nhap.note)) d = { ...d, ...CHUA_TU_CHOI };
    if (!chi) return c.chiLuc ? { ...d, ...CHUA_CHI } : d;
    if (c.chiLuc) return d;
    if (!d.duyetLuc) throw loiCoMa(409, "chua-duyet-tt", `${ten} chưa được duyệt chi — chờ người duyệt đồng ý rồi mới bấm Thanh toán.`);
    return danhDauChi(d, nguoi);
  });
  const mat = cu.findIndex((d) => d.chiLuc && !thay.has(d.id));
  if (mat >= 0) throw loiCoMa(409, "lan-chi-da-chi", `Chi lần ${mat + 1} đã thanh toán — không xoá được.`);
  return sau;
}

export type QuyetDinhChi = "duyet" | "tu-choi" | "bo-duyet";
/** Áp quyết định của người duyệt lên MỘT lần chi. Lần đã chi thì lệnh là chứng cứ của tiền đã ra: không đổi được nữa. */
export function quyetLanChi(ds: LanChi[], p: { lanId: string; amount: number; quyet: QuyetDinhChi; lyDo?: string | null }, nguoi: NguoiGhi & { duocTuDuyet?: boolean }): LanChi[] {
  const i = ds.findIndex((d) => d.id === p.lanId);
  if (i < 0) throw loiCoMa(409, "khoan-chi-da-doi", "Lệnh chi này vừa bị kế toán xoá — đã nạp lại.");
  const d = ds[i];
  if (d.chiLuc) throw loiCoMa(409, "lan-chi-da-chi", `Chi lần ${i + 1} đã thanh toán — không đổi quyết định được.`);
  if (d.amount !== p.amount) throw loiCoMa(409, "tien-doi", `Chi lần ${i + 1} vừa đổi số tiền thành ${new Intl.NumberFormat("vi-VN").format(d.amount)} — xem lại rồi duyệt.`);
  if (p.quyet === "duyet" && d.byId != null && d.byId === nguoi.id && !nguoi.duocTuDuyet) {
    throw loiCoMa(409, "tu-duyet", `Chi lần ${i + 1} do chính bạn lập — cần người khác duyệt.`);
  }
  const luc = nguoi.luc.toISOString();
  const dau = p.quyet === "duyet" ? { ...CHUA_TU_CHOI, duyetLuc: luc, duyetById: nguoi.id, duyetBoi: nguoi.ten }
    : p.quyet === "tu-choi" ? { ...CHUA_DUYET, tuChoiLuc: luc, tuChoiBoi: nguoi.ten, tuChoiLyDo: chu(p.lyDo) }
    : { ...CHUA_DUYET, ...CHUA_TU_CHOI };
  return ds.map((x, j) => (j === i ? { ...x, ...dau } : x));
}

const LOAI_SHEET = new Set(["hcm", "khach"]);
const CAU_TRUC = new Set(["section", "subsection", "info"]);
const laObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
const chu = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const isoHoacNull = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * Duyệt các HÀNG (không phải nhóm / nhóm con / dòng thông tin) của MỘT phía, kèm tên hiển thị: dòng con ("sub",
 * ô gộp) có tên trống thì thừa hưởng tên hạng mục gần nhất — cùng luật với src/inputInvoices.ts.
 *
 * Phía "sheet" chỉ lấy bảng hcm/khach: bản cũ của bảng Hà Nội còn nằm lại trong trang (migration 20260915140000 là
 * EXPAND-ONLY) không thuộc phía nào — khoản HN định vị trên `Quote.hnTables`. Cột JSON là jsonb tự do nên phòng mọi
 * phần tử không phải object.
 */
export function* hangCuaPhia(side: string, tables: unknown): Generator<{ t: Record<string, any>; it: Record<string, any>; ten: string; ti: number; ii: number }> {
  const ds = Array.isArray(tables) ? tables : [];
  for (let ti = 0; ti < ds.length; ti++) {
    const t = ds[ti];
    if (!laObj(t)) continue;
    if (side === "sheet" && !LOAI_SHEET.has(t.category)) continue;
    const items = Array.isArray(t.items) ? t.items : [];
    let cha = "";
    for (let ii = 0; ii < items.length; ii++) {
      const it = items[ii];
      if (!laObj(it) || CAU_TRUC.has(String(it.kind))) continue;
      const ten = chu(it.name);
      if (it.kind !== "sub" && ten) cha = ten;
      yield { t, it, ten: ten ?? cha, ti, ii };
    }
  }
}

/** Gộp `extraTables` của mọi trang thành MỘT mảng bảng — hình dạng của phía "sheet". */
export function bangCuaSheets(sheets: unknown): any[] {
  return (Array.isArray(sheets) ? sheets : []).flatMap((s: any) => (laObj(s) && Array.isArray(s.extraTables) ? s.extraTables : []));
}

export type NguonKeToan = "bang" | "json-cu" | "khong";
export type TrangThaiHieuLuc = {
  paid: boolean;
  paidAt: string | null;
  paidById: number | null;
  paidByName: string | null;
  hasPaidProof: boolean;
  nguon: NguonKeToan;
};

/**
 * KT-3 — HÀM DUY NHẤT trả lời "hàng này đã chi chưa": có khoản thì khoản thắng (kể cả khoản đã BỎ tích — cờ JSON cũ
 * `paid:true` khi đó không còn nghĩa gì); không có khoản thì cờ JSON cũ (đóng băng từ ngày chuyển).
 *
 * `hasPaidProof` của nhánh JSON đọc cả `paidProof` (hàng thô) lẫn `hasPaidProof` (hàng đã cắt ảnh ở SQL hoặc đã qua
 * `stripExtraProofs`).
 */
export function trangThaiHieuLuc(entry?: Pick<KhoanChiNap, "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId"> | null, it?: Record<string, any> | null): TrangThaiHieuLuc {
  if (entry) {
    return {
      paid: !!entry.paid,
      paidAt: isoHoacNull(entry.paidAt),
      paidById: entry.paidById ?? null,
      paidByName: entry.paidByName ?? null,
      hasPaidProof: entry.currentProofId != null,
      nguon: "bang",
    };
  }
  const coAnh = (typeof it?.paidProof === "string" && it.paidProof !== "") || it?.hasPaidProof === true;
  const paid = it?.paid === true;
  return {
    paid,
    paidAt: paid ? isoHoacNull(it?.paidAt) : null,
    paidById: paid && typeof it?.paidById === "number" ? it.paidById : null,
    paidByName: null,
    hasPaidProof: coAnh,
    nguon: paid || coAnh ? "json-cu" : "khong",
  };
}

/** Tập `rid` ĐANG hiệu lực "đã chi" của một phía (bảng ĐỌC TỪ CSDL + khoản của báo giá). */
export function tapDaChi(side: string, tables: unknown, khoan: Map<string, Pick<KhoanChiNap, "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId" | "paymentParts">>): Set<string> {
  const out = new Set<string>();
  for (const { it } of hangCuaPhia(side, tables)) {
    const rid = chu(it.rid);
    if (!rid) continue;
    const e = khoan.get(khoaKhoanChi(side, rid));
    if (trangThaiHieuLuc(e, it).paid || daCoTienRa(e)) out.add(rid);   // mới chi vài lần cũng là tiền đã ra
  }
  return out;
}

/** Như tapDaChi nhưng CHỈ khoản đã chi ĐỦ (cờ "Đã chi" của cả khoản — đúng thứ màn soạn hiện "✓ Đã TT"). Khoản mới chi vài lần
 *  thì người có quyền duyệt còn sửa được tổng (phát sinh thêm): phần đã chi giữ nguyên, phần còn lại đổi theo. */
export function tapDaChiDu(side: string, tables: unknown, khoan: Parameters<typeof tapDaChi>[2]): Set<string> {
  const out = new Set<string>();
  for (const { it } of hangCuaPhia(side, tables)) {
    const rid = chu(it.rid);
    if (rid && trangThaiHieuLuc(khoan.get(khoaKhoanChi(side, rid)), it).paid) out.add(rid);
  }
  return out;
}

/**
 * KT-4 — tên các hàng ĐÃ CHI có ở bản CSDL (`truoc`) mà `rid` vắng mặt ở bản sắp ghi (`sau`).
 *
 * So TẬP rid của CẢ PHÍA, không so theo bảng / trang: chuyển hàng sang bảng khác, "Chuyển loại" hcm↔khach, kéo đổi
 * thứ tự trang… đều giữ rid nên không bị chặn oan. Chỉ hàng thật sự biến mất — xoá dòng, xoá bảng, xoá trang, hay
 * một client cũ gửi `extraTables: []` — mới bị chặn.
 */
export function hangDaChiBiMat(side: string, truoc: unknown, sau: unknown, daChi: Set<string>): string[] {
  if (!daChi.size) return [];
  const conSau = new Set<string>();
  for (const { it } of hangCuaPhia(side, sau)) { const r = chu(it.rid); if (r) conSau.add(r); }
  const mat: string[] = [];
  const daBao = new Set<string>();
  for (const { it, ten } of hangCuaPhia(side, truoc)) {
    const rid = chu(it.rid);
    if (!rid || !daChi.has(rid) || conSau.has(rid) || daBao.has(rid)) continue;
    daBao.add(rid);
    mat.push(ten || "(không tên)");
  }
  return mat;
}

/**
 * Tên mọi hàng ĐANG hiệu lực đã chi của một phía — kể cả khoản đã chi mà hàng không còn trong JSON (mồ côi: lấy tên
 * từ `rowSnapshot`). Dùng cho chốt xoá mềm báo giá (KT-4).
 *
 * Rid TRÙNG (dữ liệu cũ): khoản kế toán chỉ thuộc bản ĐẦU của rid (theo thứ tự `tables` — người gọi đưa vào theo thứ
 * tự hiển thị), các bản sau vẫn có thể mang cờ "đã trả" JSON cũ của riêng chúng — xét cả chúng, nếu không báo giá còn
 * hàng đã trả vẫn xoá mềm được. Hàng thiếu rid mang cờ cũ cũng tính.
 */
export function tenHangDaChi(side: string, tables: unknown, khoan: Map<string, Pick<KhoanChiNap, "side" | "rid" | "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId" | "rowSnapshot" | "paymentParts">>): string[] {
  const out: string[] = [];
  const thay = new Set<string>();
  for (const { it, ten } of hangCuaPhia(side, tables)) {
    const rid = chu(it.rid);
    const dau = !!rid && !thay.has(rid);
    if (rid) thay.add(rid);
    const e = dau ? khoan.get(khoaKhoanChi(side, rid!)) : undefined;
    if (trangThaiHieuLuc(e, it).paid || daCoTienRa(e)) out.push(ten || "(không tên)");
  }
  for (const e of khoan.values()) {
    if (e.side === side && daCoTienRa(e) && !thay.has(e.rid)) out.push(docAnhChup(e.rowSnapshot)?.name || "(không tên)");
  }
  return out;
}

/** Các trang theo THỨ TỰ HIỂN THỊ (`order` rồi `id`) — cùng thứ tự với danh sách Hóa đơn đầu vào và công cụ chuyển dữ liệu. */
export function sapTheoThuTu<T extends { order?: number | null; id?: number | null }>(sheets: T[]): T[] {
  return [...(Array.isArray(sheets) ? sheets : [])].sort((a, b) => (Number(a?.order) || 0) - (Number(b?.order) || 0) || (Number(a?.id) || 0) - (Number(b?.id) || 0));
}

/**
 * CHUẨN HOÁ RID TRÙNG CÓ SẴN TRONG CSDL trước mọi lần reconcile của một đường Lưu (KT-2, KT-4, KT-6).
 *
 * Dữ liệu cũ có thể mang hai hàng cùng `rid` trong một phía (nhân bản trang / chép hàng ở bản cũ). Mọi luật kế thừa
 * (reconcileExtraApprovals / reconcileExtraPayments / reconcileTrangThaiHn) khoá theo rid, nên với hai bản trùng thì cờ
 * duyệt / đã trả / ảnh của bản này rơi sang bản kia, hoặc mất hẳn — và chốt "hàng đã chi không được biến mất" (so tập
 * rid) không thấy vì rid vẫn còn. Đã tái hiện được (soát 2026-10-06, ATDL-1).
 *
 * Cách chữa: trong `dbTables` (đọc TRONG giao dịch, theo THỨ TỰ HIỂN THỊ), bản ĐẦU của mỗi rid trùng giữ rid — nó là chủ
 * của khoản kế toán (công cụ chuyển dữ liệu và danh sách cũng lấy bản đầu); bản thứ k ≥ 2 nhận rid MỚI ngay trên đối tượng
 * CSDL. Bản ở payload ghép theo THỨ TỰ với các bản CSDL mà payload thay thế: lần xuất hiện thứ j ↔ bản thứ j, nhận đúng rid
 * của bản đó — nên reconcile kế thừa ĐÚNG cờ của chính hàng ấy. Payload nhiều bản hơn CSDL → phần dư là bản sao, nhận rid
 * mới (không kế thừa gì). Payload ít hơn → bản CSDL không được ghép giữ rid của riêng nó trong `dbTables`, và nếu đang ĐÃ
 * CHI thì hangDaChiBiMat thấy nó biến mất → 400.
 *
 * Đối tượng DÙNG CHUNG (bảng giữ nguyên của đường account phụ — cùng một đối tượng nằm ở cả hai phía): đổi rid ở CSDL là đổi
 * luôn ở bản ghi xuống, cờ đi theo nguyên vẹn, nên không ghép. Mutate tại chỗ cả hai phía; trả số hàng đã đổi rid.
 *
 * rid CSDL dính khoảng trắng ("w1 " — payload tự chế ở bản cũ, khi zod/sanitize chưa cắt) được cắt về "w1" NGAY TRÊN bản
 * CSDL: payload giờ luôn cắt, mà các bản đồ `prior` của reconcile tra bằng rid THÔ — không cắt thì "w1" ≠ "w1 ", cờ + ảnh
 * rơi im, còn hangDaChiBiMat (so bằng rid đã cắt) không thấy gì.
 */
export function chuanHoaRidTrung(side: string, dbTables: unknown, plTables: unknown, sinh: () => string = randomUUID): number {
  const tapPl = new Set<object>();
  for (const { it } of hangCuaPhia(side, plTables)) tapPl.add(it);
  const db = new Map<string, Record<string, any>[]>();
  const tapDb = new Set<object>();
  let n = 0;
  for (const { it } of hangCuaPhia(side, dbTables)) {
    tapDb.add(it);
    const r = chu(it.rid);
    if (r && it.rid !== r) { it.rid = r; n++; }
    if (r) (db.get(r) ?? db.set(r, []).get(r)!).push(it);
  }
  const pl = new Map<string, Record<string, any>[]>();
  for (const { it } of hangCuaPhia(side, plTables)) {
    if (tapDb.has(it)) continue;
    const r = chu(it.rid);
    if (r) (pl.get(r) ?? pl.set(r, []).get(r)!).push(it);
  }
  for (const [r, ds] of db) {
    if (ds.length < 2) continue;
    // Bản thứ 2 trở đi trong CSDL: rid MỚI ngay trên đối tượng CSDL (bản đầu giữ rid — chủ của khoản kế toán).
    for (let k = 1; k < ds.length; k++) { ds[k].rid = sinh(); n++; }
    // Payload ghép theo thứ tự với các bản CSDL mà nó THAY THẾ (không phải đối tượng dùng chung).
    const thay = ds.filter((x) => !tapPl.has(x));
    const pls = pl.get(r) ?? [];
    for (let j = 0; j < pls.length; j++) {
      const moi = j < thay.length ? thay[j].rid : sinh();
      if (pls[j].rid !== moi) { pls[j].rid = moi; n++; }
    }
  }
  return n;
}

/**
 * Hàng mang dấu vết kế toán CŨ trong JSON (đã trả / có ảnh) mà THIẾU rid — không định vị được: đường Lưu cấp rid MỚI
 * cho hàng thiếu rid SAU reconcile (src/quoteUtils.ts sanitizeExtraTables), tức lần Lưu kế xoá im cờ + ảnh (bản base64
 * DUY NHẤT). Route /pay cũ luôn đòi rid nên dữ liệu này gần như không có — nhưng có thì đường Lưu phải TỪ CHỐI (400) cho
 * tới khi quản trị chuẩn hoá mã bằng công cụ (backfillKhoanChi --sua-rid, giữ nguyên cờ). Trả tên các hàng đó.
 */
export function hangVetThieuRid(side: string, tables: unknown): string[] {
  const out: string[] = [];
  for (const { it, ten } of hangCuaPhia(side, tables)) if (!chu(it.rid) && coDauVetJsonCu(it)) out.push(ten || "(không tên)");
  return out;
}

/** Lỗi khi đường Lưu gặp hàng đã trả (cũ) thiếu rid — xem hangVetThieuRid. 400, code 'hang-da-chi-thieu-ma'. */
export function loiVetThieuRid(tenHang: string[]) {
  const nhan = tenHang.slice(0, 5).map((t) => `"${String(t).slice(0, 80)}"`).join(", ") + (tenHang.length > 5 ? "…" : "");
  return Object.assign(
    httpError(
      400,
      `Không lưu được: ${tenHang.length} dòng đã đánh dấu đã trả (dữ liệu cũ) chưa có mã nội bộ: ${nhan} — lưu lúc này sẽ làm mất dấu đã trả và ảnh chứng từ của chúng. ` +
        "Nhờ quản trị chạy công cụ chuẩn hoá mã (backfillKhoanChi --sua-rid) rồi lưu lại.",
    ),
    { code: "hang-da-chi-thieu-ma" },
  );
}

/**
 * KT-6 — trong MỘT phía, hàng thứ hai trở đi mang trùng `rid` nhận rid MỚI; hàng đầu giữ. Khớp luật "mỗi rid chỉ kế
 * thừa MỘT lần" của reconcileExtraApprovals / reconcileExtraPayments (src/services/quoteService.ts), nên gọi TRƯỚC hai
 * hàm đó không đổi kết quả của chúng — chỉ làm cho khoản kế toán (khoá theo rid) không bao giờ trỏ vào hai hàng.
 * Trả số hàng đã đổi rid. Mutate tại chỗ.
 */
export function tachRidTrung(side: string, tables: unknown, sinh: () => string = randomUUID): number {
  const da = new Set<string>();
  let n = 0;
  for (const { it } of hangCuaPhia(side, tables)) {
    const rid = chu(it.rid);
    if (!rid) continue;
    if (da.has(rid)) { it.rid = sinh(); n++; } else da.add(rid);
  }
  return n;
}

export type AnhChupHang = {
  name: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  days: number | null;
  /** Số Ca (mẫu CINETOUR) — CHỈ có khoá khi bảng có cột Số Ca và hàng mang số: ảnh chụp của mọi hàng khác y như trước. */
  shifts?: number;
  amount: number;
  category: string | null;
  tableName: string | null;
  /** CHỈ ở `paidSnapshot`, từ 2026-12-22: số phải trả GỒM THUẾ lúc đóng khoản. Vắng = khoản đóng trước đó, không biết. */
  phaiTra?: number;
};

/**
 * Ảnh chụp một hàng — dùng cho `paidSnapshot` (lúc TÍCH: "chi cho cái gì, bao nhiêu") và `rowSnapshot` (lần ghi gần
 * nhất: để còn hiện được khi hàng đã rời báo giá). Tiền qua ĐÚNG `extraTableSum` (làm tròn từng dòng, quantityExact,
 * days theo mẫu của bảng) — một phép tính thứ hai là cách có hai con số cho cùng một khoản chi.
 */
export function chupHang(p: { it: Record<string, any>; ten: string; t: Record<string, any> }, coNgay: boolean, side: string, coCa = false): AnhChupHang {
  const { it, ten, t } = p;
  return {
    name: ten || "",
    unit: chu(it.unit),
    quantity: Number(it.quantity) || 0,
    unitPrice: Number(it.unitPrice) || 0,
    days: coNgay && it.days != null ? Number(it.days) : null,
    ...(coCa && it.shifts != null && Number.isFinite(Number(it.shifts)) ? { shifts: Number(it.shifts) } : {}),
    // Một dòng, `category` bỏ trống → không lọc "chỉ hàng đã duyệt" (người gọi tự quyết hàng nào được chụp).
    amount: extraTableSum({ items: [it] }, coNgay, coCa),
    category: side === "hn" ? "hanoi" : chu(t.category),
    tableName: chu(t.name),
  };
}

/**
 * Lớp phủ trình bày: đè `paid/paidAt/paidById/hasPaidProof` theo khoản lên một mảng bảng ĐÃ dựng cho client (hoặc hàng
 * thô của danh sách). Hàng không có khoản giữ nguyên — tức cờ JSON cũ (KT-3). Mutate tại chỗ.
 */
export function apCoKeToan(side: string, tables: unknown, khoan: Map<string, Pick<KhoanChiNap, "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId">>): void {
  if (!khoan.size) return;
  for (const { it } of hangCuaPhia(side, tables)) {
    const rid = chu(it.rid);
    const e = rid ? khoan.get(khoaKhoanChi(side, rid)) : undefined;
    if (!e) continue;
    const tt = trangThaiHieuLuc(e, it);
    it.paid = tt.paid;
    it.paidAt = tt.paidAt;
    it.paidById = tt.paidById;
    it.hasPaidProof = tt.hasPaidProof;
  }
}

/**
 * Lớp phủ cho BA hình dạng phản hồi báo giá (src/quoteUtils.ts): presentQuote (`sheets[].extraTables` + `hnTables`),
 * presentQuoteForInternal (`internalSheets[].tables` + `hnTables`), account Hà Nội (`hnTables`) — và hàng thô của
 * listQuotes (`sheets[].extraTables` + `hnTables`). Không có khoản thì trả nguyên.
 */
export function phuKeToan<T>(out: T, khoan: Map<string, Pick<KhoanChiNap, "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId">>): T {
  if (!laObj(out) || !khoan.size) return out;
  const o = out as Record<string, any>;
  for (const s of Array.isArray(o.sheets) ? o.sheets : []) if (laObj(s)) apCoKeToan("sheet", s.extraTables, khoan);
  for (const s of Array.isArray(o.internalSheets) ? o.internalSheets : []) if (laObj(s)) apCoKeToan("sheet", s.tables, khoan);
  apCoKeToan("hn", o.hnTables, khoan);
  return out;
}

/**
 * Một hàng ĐÃ CHI (trạng thái HIỆU LỰC, KT-3) — phần CHỈ XEM cho cột "Thanh toán" của bảng nội bộ ở màn soạn / Account HN
 * / màn chỉ-xem nội bộ (GET /api/quotes/:id/khoan-chi). Không mang ảnh, không mang Ngày HĐ / ghi chú kế toán / version:
 * người xem chỉ cần biết "đã chi chưa, ngày nào, ai tích". `coAnh` chỉ là cờ — ảnh vẫn chỉ mở ở trang Hóa đơn đầu vào.
 */
export type DaChiHangDto = {
  rid: string; paidAt: string | null; paidByName: string | null; coAnh: boolean;
  /** Hình thức HIỆU LỰC (hinhThucHieuLuc): null khi chưa chi. Tiền mặt → cột Thanh toán ghi "Đã TT tiền mặt". */
  paidMethod: HinhThucChi | null;
  /** Chứng từ HIỆN TẠI của hàng là VAT (trạng thái VAT theo chứng từ hiện tại — đổi khỏi VAT thì ảnh vẫn giữ, chỉ thôi hiện). */
  laVat: boolean;
  /** Kế toán đã đưa HĐ VAT lên (cờ — tệp chỉ tải qua GET /:id/khoan-chi/:side/:rid/anh?loai=vat). */
  coHdVat: boolean;
  hdVatLuc: string | null;
  /**
   * Người gọi MỞ ĐƯỢC chứng từ (📎 / 🧾) của hàng này qua GET /:id/khoan-chi/:side/:rid/anh — cùng luật với endpoint đó
   * (inputInvoiceService.duocXemChungTu). Chỉ là cờ để giao diện ẩn nút; máy chủ vẫn kiểm lại khi mở.
   */
  xemChungTu?: boolean;
};
export type KhoanXemHang = Omit<DaChiHangDto, "xemChungTu"> & { paid: boolean; paidById: number | null; loaiBang: string | null };

/**
 * Trạng thái CHỈ XEM từng hàng của MỘT phía, theo `rid`: mọi hàng ĐANG hiệu lực đã chi, cộng hàng CHƯA chi mà kế toán đã đưa
 * HĐ VAT ("Có HĐ VAT · chưa TT"). `paidById` đi kèm (chỉ nội bộ máy chủ) để nơi gọi tra tên cho hàng cờ JSON cũ. Rid trùng
 * (dữ liệu cũ): chỉ bản ĐẦU — khoản thuộc bản đầu (xem chuanHoaRidTrung), và màn hình tra theo rid nên không phân biệt được
 * các bản sau. Hàng thiếu rid bỏ qua (không tra được). `vatLuc`: id HĐ VAT → lúc đưa lên.
 */
export function khoanXemTheoRid(
  side: string, tables: unknown,
  khoan: Map<string, Pick<KhoanChiNap, "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId" | "currentVatProofId" | "paidMethod">>,
  vatLuc: ReadonlyMap<number, Date | string | null> = new Map(),
): KhoanXemHang[] {
  const out: KhoanXemHang[] = [];
  const daGap = new Set<string>();
  for (const { t, it } of hangCuaPhia(side, tables)) {
    const rid = chu(it.rid);
    if (!rid || daGap.has(rid)) continue;
    daGap.add(rid);
    const e = khoan.get(khoaKhoanChi(side, rid));
    const tt = trangThaiHieuLuc(e, it);
    const vatId = e?.currentVatProofId ?? null;
    if (!tt.paid && vatId == null) continue;
    out.push({
      rid, paid: tt.paid, paidAt: tt.paidAt, paidByName: tt.paidByName, coAnh: tt.paid && tt.hasPaidProof, paidById: tt.paidById,
      paidMethod: hinhThucHieuLuc(tt.paid, e?.paidMethod),
      laVat: loaiChungTu(it.chungTu) === "VAT", coHdVat: vatId != null, hdVatLuc: vatId != null ? isoHoacNull(vatLuc.get(vatId)) : null,
      loaiBang: side === "hn" ? "hanoi" : chu(t.category),
    });
  }
  return out;
}

/** Chỉ các hàng ĐANG hiệu lực đã chi (khoanXemTheoRid lọc `paid`). */
export function daChiTheoRid(
  side: string, tables: unknown,
  khoan: Map<string, Pick<KhoanChiNap, "paid" | "paidAt" | "paidById" | "paidByName" | "currentProofId" | "currentVatProofId" | "paidMethod">>,
  vatLuc?: ReadonlyMap<number, Date | string | null>,
): (DaChiHangDto & { paidById: number | null })[] {
  return khoanXemTheoRid(side, tables, khoan, vatLuc).filter((h) => h.paid).map(({ paid: _p, loaiBang: _l, ...h }) => h);
}

/**
 * Trạng thái VAT của một hàng cho người xem — CHỈ khi chứng từ HIỆN TẠI là VAT; hàng HĐNS / TM / chưa chọn → null (hiện như
 * cũ: đã chi hay chưa). Dùng chung luật ở máy chủ (bộ lọc, test) và web (lib/khoanChi.ts trangThaiVat — bản sao CỐ Ý).
 *   "chua-vat"   — đã chi, chưa có HĐ VAT ("Đã TT · chưa VAT", màu cảnh báo)
 *   "da-vat"     — đã chi + có HĐ VAT
 *   "vat-chua-tt" — chưa chi mà đã có HĐ VAT
 */
export type TrangThaiVat = "chua-vat" | "da-vat" | "vat-chua-tt";
export function trangThaiVat(chungTu: unknown, paid: boolean, coHdVat: boolean): TrangThaiVat | null {
  if (loaiChungTu(chungTu) !== "VAT") return null;
  if (paid) return coHdVat ? "da-vat" : "chua-vat";
  return coHdVat ? "vat-chua-tt" : null;
}

/** Cờ JSON cũ đúng lúc tạo khoản — `legacySeed` (để `backfillKhoanChi --kiem` bắt bản app cũ còn ghi JSON). */
export type HatGiongJson = { paid: boolean; paidAt: string | null; paidById: number | null; hasProof: boolean };
export function hatGiongJson(it: Record<string, any> | null | undefined): HatGiongJson {
  const coAnh = (typeof it?.paidProof === "string" && it.paidProof !== "") || it?.hasPaidProof === true;
  return {
    paid: it?.paid === true,
    paidAt: it?.paid === true ? isoHoacNull(it?.paidAt) : null,
    paidById: it?.paid === true && typeof it?.paidById === "number" ? it.paidById : null,
    hasProof: coAnh,
  };
}

/** Hàng JSON có dấu vết kế toán cũ (đã trả / có ảnh) — thứ mà công cụ chuyển dữ liệu phải chép sang bảng. */
export const coDauVetJsonCu = (it: Record<string, any> | null | undefined) => {
  const h = hatGiongJson(it);
  return h.paid || h.hasProof;
};

/** 'YYYY-MM-DD' là ngày lịch có thật (src/vnTime.ts — validators.ts dùng chung, khỏi phải kéo cả tệp này). */
export { laNgayLich };
/** 'YYYY-MM-DD' → Date nửa đêm UTC của ĐÚNG ngày đó (cột @db.Date: Prisma cắt phần giờ theo UTC). */
export const ngayTuChuoi = (s: string) => new Date(`${s}T00:00:00.000Z`);
/** Date của cột @db.Date → 'YYYY-MM-DD' (đọc theo UTC — cùng chiều với lúc ghi, không lệch múi giờ). */
export function ngayRaChuoi(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const v = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
}

/** Số tiền lúc tích (paidSnapshot.amount) — null khi khoản gieo từ cờ JSON cũ (không biết số lúc trả). */
export function tienLucChi(entry: Pick<KhoanChiNap, "paid" | "paidSnapshot"> | null | undefined): number | null {
  if (!entry?.paid || !laObj(entry.paidSnapshot)) return null;
  const a = Number((entry.paidSnapshot as Record<string, unknown>).amount);
  return Number.isFinite(a) ? a : null;
}

/**
 * KT-4 — lỗi khi một lần Lưu làm biến mất hàng ĐÃ CHI. 400 chứ KHÔNG 409: ở màn soạn 409 mở hộp "người khác vừa lưu"
 * và gợi ý tải lại (mất phần đang soạn), còn mọi lỗi khác chỉ toast và GIỮ phần đang soạn
 * (web/src/pages/QuoteEditor.tsx). Xoá DÒNG thì Ctrl+Z cứu được; bảng / trang đã xoá thì tải lại trang.
 */
export function loiHangDaChi(tenHang: string[]) {
  const nhan = tenHang.slice(0, 5).map((t) => `"${String(t).slice(0, 80)}"`).join(", ") + (tenHang.length > 5 ? "…" : "");
  return Object.assign(
    httpError(
      400,
      `Không lưu được: ${tenHang.length} khoản kế toán đã đánh dấu ĐÃ CHI sẽ bị xoá: ${nhan}. ` +
        "Bấm Ctrl+Z để khôi phục hàng (bảng / trang đã xoá thì tải lại trang), hoặc nhờ kế toán bỏ đánh dấu ở trang Hóa đơn đầu vào trước.",
    ),
    { code: "hang-da-chi" },
  );
}

/** Lỗi có `code` máy đọc được — errorHandler (src/middleware.ts) trả `{ error, code }` cho mọi lỗi < 500. */
export const loiCoMa = (status: number, code: string, message: string) => Object.assign(httpError(status, message), { code });

export type AnhChungTuDto = {
  id: number;
  uploadedAt: string | null;
  uploadedByName: string | null;
  retiredAt: string | null;
  retiredReason: string | null;
  source: string;
  /** Ảnh HIỆN TẠI của khoản (các ảnh còn lại đã rút vào lịch sử) — hiện tại của ĐÚNG loại của nó. */
  hienTai: boolean;
  /** 'chi' = ủy nhiệm chi, 'vat' = hóa đơn VAT. */
  loai: LoaiChungTu;
  /** Kiểu tệp (image/… hoặc application/pdf) — để biết mở ảnh hay tải PDF; null với dữ liệu thiếu. */
  mime: string | null;
};

/**
 * Phần KẾ TOÁN của một dòng Hóa đơn đầu vào — cùng hình dạng cho phản hồi PUT khoản chi và cho từng dòng của
 * GET /input-invoices, để web vá bộ nhớ đệm bằng đúng thứ máy chủ trả. KHÔNG BAO GIỜ mang ảnh (`dataUrl`), tổng tiền
 * báo giá hay thông tin khách.
 */
export type KhoanChiDto = {
  key: string;
  quoteId: number;
  side: PhiaKhoanChi;
  rid: string;
  /** Mốc khoá lạc quan của khoản — 0 khi chưa có khoản (gửi lại làm `baseVersion`). */
  version: number;
  paid: boolean;
  paidAt: string | null;
  paidByName: string | null;
  /** Hình thức HIỆU LỰC (hinhThucHieuLuc): null khi chưa chi; khoản cũ (cột NULL) = 'chuyen-khoan'. */
  paidMethod: HinhThucChi | null;
  hasPaidProof: boolean;
  /** Đã có HĐ VAT hiện tại (độc lập với đã chi) + lúc / người đưa lên. */
  hasVatProof: boolean;
  vatProofAt: string | null;
  vatProofByName: string | null;
  proofs: AnhChungTuDto[];
  /** Số tiền LÚC TÍCH (null: chưa chi, hoặc khoản gieo từ cờ JSON cũ — không biết số lúc trả). */
  paidAmount: number | null;
  /** Đã chi mà số tiền hiện tại khác số lúc tích — "Số tiền đã đổi sau khi chi". */
  tienDoi: boolean;
  /** Số phải trả gồm thuế đã khác lúc đóng khoản (báo giá đổi % VAT, hàng đổi chứng từ) — kèm `tienDoi`. null: không khác, không biết. */
  thueDoi: { lucChi: number; hienTai: number } | null;
  /** % VAT đang áp cho khoản (mức kế toán chọn, chưa chọn thì theo báo giá). */
  vatPercent: number;
  /** `vatPercent` là mức kế toán chọn riêng cho khoản (false: đang theo báo giá) + mức theo báo giá (cột CHỨNG TỪ của hàng, hàng cũ thì % VAT chung). */
  vatRieng: boolean;
  vatBaoGia: number;
  invoiceDate: string | null;
  /** Các lần chi (rỗng = chưa có lệnh nào, hoặc khoản chi từ trước 2026-12-22) + tổng các lần ĐÃ chi. */
  paymentParts: LanChi[];
  daChiLan: number;
  accountingNote: string | null;
  keToanCapNhatLuc: string | null;
  keToanCapNhatBoi: string | null;
  nguon: NguonKeToan;
};

/** Khoá ổn định của một dòng Hóa đơn đầu vào có `rid`: báo giá + phía + rid (không đổi khi trang được tạo lại). */
export const khoaDongDauVao = (quoteId: number, side: string, rid: string) => `${quoteId}:${side}:${rid}`;

export function dtoKhoanChi(p: {
  quoteId: number;
  side: PhiaKhoanChi;
  rid: string;
  entry?: KhoanChiNap | null;
  anh?: AnhChungTuNap[];
  /** Hàng JSON (đã cắt ảnh) — nguồn dự phòng khi chưa có khoản. */
  itJson?: Record<string, any> | null;
  /** Số tiền hiện tại của hàng (null: hàng không còn trong báo giá). */
  tienHienTai?: number | null;
  /** % VAT của báo giá — dùng khi kế toán chưa chọn mức riêng. */
  vatBaoGia?: unknown;
  /** id → tên, cho `paidById` của cờ JSON cũ (khoản thì đã chụp sẵn tên). */
  tenNguoi?: Map<number, string>;
}): KhoanChiDto {
  const { quoteId, side, rid, entry } = p;
  const tt = trangThaiHieuLuc(entry, p.itJson);
  const paidAmount = entry ? tienLucChi(entry) : null;
  const lanChi = docLanChi(entry?.paymentParts);
  const vatId = entry?.currentVatProofId ?? null;
  const vat = vatId != null ? (p.anh ?? []).find((a) => a.id === vatId) : undefined;
  const vatPercent = thueSuatVat(entry?.vatPercent, p.itJson?.chungTu, p.vatBaoGia);
  const phaiTraLucChi = tt.paid ? docAnhChup(entry?.paidSnapshot)?.phaiTra : undefined;
  const phaiTraNay = p.tienHienTai != null && p.itJson ? tongPhaiTra(p.tienHienTai, p.itJson.chungTu, vatPercent) : null;
  const thueDoi = phaiTraLucChi != null && phaiTraNay != null && phaiTraLucChi !== phaiTraNay ? { lucChi: phaiTraLucChi, hienTai: phaiTraNay } : null;
  return {
    key: khoaDongDauVao(quoteId, side, rid),
    quoteId,
    side,
    rid,
    version: entry?.version ?? 0,
    paid: tt.paid,
    paidAt: tt.paidAt,
    paidByName: tt.paidByName ?? (tt.paidById != null ? p.tenNguoi?.get(tt.paidById) ?? null : null),
    paidMethod: hinhThucHieuLuc(tt.paid, entry?.paidMethod),
    hasPaidProof: tt.hasPaidProof,
    hasVatProof: vatId != null,
    vatProofAt: vat ? isoHoacNull(vat.uploadedAt) : null,
    vatProofByName: vat?.uploadedByName ?? null,
    proofs: (p.anh ?? [])
      .slice()
      .sort((a, b) => b.id - a.id)
      .map((a) => ({
        id: a.id,
        uploadedAt: isoHoacNull(a.uploadedAt),
        uploadedByName: a.uploadedByName ?? null,
        retiredAt: isoHoacNull(a.retiredAt),
        retiredReason: a.retiredReason ?? null,
        source: a.source,
        hienTai: laLoaiVat(a.loai) ? vatId === a.id : entry?.currentProofId === a.id,
        loai: laLoaiVat(a.loai) ? "vat" : "chi",
        mime: a.mime ?? null,
      })),
    paidAmount,
    tienDoi: tt.paid && ((paidAmount != null && p.tienHienTai != null && paidAmount !== p.tienHienTai) || thueDoi != null),
    thueDoi,
    vatPercent,
    vatRieng: entry?.vatPercent != null,
    vatBaoGia: thueSuatVat(null, p.itJson?.chungTu, p.vatBaoGia),
    invoiceDate: entry ? ngayRaChuoi(entry.invoiceDate) : null,
    paymentParts: lanChi,
    daChiLan: tongDaChiLan(lanChi),
    accountingNote: entry?.accountingNote ?? null,
    keToanCapNhatLuc: entry ? isoHoacNull(entry.updatedAt) : null,
    keToanCapNhatBoi: entry?.updatedByName ?? null,
    nguon: tt.nguon,
  };
}

/** Ảnh chụp hàng (`rowSnapshot`/`paidSnapshot`) đọc lại an toàn từ cột Json. */
export function docAnhChup(v: unknown): AnhChupHang | null {
  if (!laObj(v)) return null;
  return {
    name: typeof v.name === "string" ? v.name : "",
    unit: chu(v.unit),
    quantity: Number(v.quantity) || 0,
    unitPrice: Number(v.unitPrice) || 0,
    days: v.days != null && Number.isFinite(Number(v.days)) ? Number(v.days) : null,
    ...(v.shifts != null && Number.isFinite(Number(v.shifts)) ? { shifts: Number(v.shifts) } : {}),
    amount: Number(v.amount) || 0,
    category: chu(v.category),
    tableName: chu(v.tableName),
    ...(v.phaiTra != null && Number.isFinite(Number(v.phaiTra)) ? { phaiTra: Number(v.phaiTra) } : {}),
  };
}

/**
 * Lịch sử ảnh chứng từ / hóa đơn VAT là việc của kế toán: người CHỈ có quyền duyệt chi không nhận, ở danh sách lẫn ở phản hồi duyệt
 * (trang Duyệt chi không dùng tới; ghi chú kế toán thì có hiện nên vẫn gửi).
 */
export const anLichSuChungTu = <T extends Pick<KhoanChiDto, "proofs" | "vatProofAt" | "vatProofByName">>(d: T): T => ({ ...d, proofs: [], vatProofAt: null, vatProofByName: null });
