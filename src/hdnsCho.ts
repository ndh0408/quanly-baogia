// "KHI CHỌN HDNS SẼ NHẢY THÔNG TIN QUA TRANG NHÂN SỰ" (chị Lan Anh 2026-12-07) — phần LUẬT, thuần: không Prisma, không HTTP.
// Hàng bảng nội bộ (Chi phí HCM / Phí khách hàng / Hà Nội) mang chứng từ "HDNS" là một khoản trả cho NGƯỜI, nên cần hồ sơ nhân sự
// (kèm hợp đồng dịch vụ). Trang Nhân sự hiện các hàng CHƯA lập đủ hồ sơ, bấm một nút là điền sẵn dự án + công việc + số tiền.
//
// KHÔNG tự tạo hồ sơ: bảng chi phí không có tên người, mà một hàng có thể trả cho nhiều người (vd 10 PG).
//
// TIỀN qua đúng `extraTableSum` như trang Hóa đơn đầu vào — không có phép tính thứ hai.
import { extraTableSum, bangNoiBoCoNgay, bangNoiBoCoCa, type MauBangNoiBo } from "./quoteUtils.js";
import { sheetCode, soMa } from "./quoteCode.js";

export type HangHdns = {
  key: string;
  quoteId: number; side: "sheet" | "hn"; rid: string | null;
  /** Đã chốt → `projectCode` là mã sản xuất, lập hồ sơ được ngay. Chưa chốt → chưa có mã dự án. */
  daChot: boolean;
  projectCode: string; projectName: string; accountName: string; company: string; sheetName: string;
  /** Ngày thi công của báo giá ("YYYY-MM-DD") — gợi ý thời hạn thực hiện. */
  executionDate: string | null;
  name: string; detail: string | null; unit: string | null; ns: string | null;
  quantity: number; unitPrice: number; days: number | null; shifts: number | null; amount: number;
  /** Account đã duyệt hàng chưa (hàng chưa duyệt vẫn hiện — hợp đồng thường làm trước khi duyệt chi). */
  daDuyet: boolean;
  soHoSo: number; conLai: number;
  /** Có hồ sơ do người khác lập mà người đang xem không được đọc: `conLai` khi đó bằng `amount`, không phải số thật. */
  conLaiAn?: boolean;
};

export type BaoGiaHdns = {
  id: number; companyId: number | null; status: string;
  quoteNumber?: string | null; projectCode?: string | null; projectVersion?: number | null; title: string;
  executionDate?: Date | string | null;
  company?: { name?: string | null } | null; createdBy?: { displayName?: string | null } | null;
  sheets: { id: number; order?: number; name?: string | null; codeNo?: number | null }[];
};

const chu = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const laVat = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const soHoacNull = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export const khoaNguonHdns = (quoteId: number, side: string, rid: string) => `${quoteId}:${side}:${rid}`;

/** Mọi hàng HĐNS của một báo giá (chưa lọc "đã lập đủ"). `daLap`: khoá nguồn → số hồ sơ + tổng lương đã lập. */
export function hangHdnsCuaBaoGia(p: {
  quote: BaoGiaHdns;
  sheetTables: { sheetId: number; tables: unknown[] }[];
  bangHn: unknown[];
  dsMau: MauBangNoiBo[];
  daLap?: Map<string, { so: number; tong: number }>;
}): HangHdns[] {
  const { quote: q, dsMau } = p;
  const out: HangHdns[] = [];
  const daChot = q.status === "converted";
  const ngayTc = q.executionDate ? new Date(q.executionDate) : null;
  const goc = {
    quoteId: q.id, daChot,
    projectName: q.title || "", accountName: q.createdBy?.displayName || "", company: q.company?.name || "",
    executionDate: ngayTc && !Number.isNaN(ngayTc.getTime()) ? ngayTc.toISOString().slice(0, 10) : null,
  };
  const maTrang = (i: number) => (i >= 0 && q.sheets[i] ? sheetCode(q, soMa(q.sheets[i], i), q.sheets.length) : sheetCode(q, 1, 1));

  const duyet = (tables: unknown[], side: "sheet" | "hn", viTri: string, i: number, tenTrang: string) => {
    tables.forEach((t, ti) => {
      if (!laVat(t) || !Array.isArray(t.items)) return;
      // Bản cũ của bảng Hà Nội còn nằm trong trang — đã đọc ở Quote.hnTables, không đếm hai lần.
      if (side === "sheet" && t.category !== "hcm" && t.category !== "khach") return;
      const coNgay = bangNoiBoCoNgay(t, q.companyId, dsMau);
      const coCa = bangNoiBoCoCa(t, q.companyId, dsMau);
      let cha = "";   // dòng con của ô gộp để trống tên và thừa hưởng tên dòng trên
      t.items.forEach((it: unknown, ii: number) => {
        if (!laVat(it) || it.kind === "section" || it.kind === "subsection" || it.kind === "info") return;
        const ten = chu(it.name);
        if (it.kind !== "sub" && ten) cha = ten;
        if (it.chungTu !== "HDNS") return;
        const rid = chu(it.rid);
        const amount = extraTableSum({ items: [it] }, coNgay, coCa);
        const lap = rid ? p.daLap?.get(khoaNguonHdns(q.id, side, rid)) : undefined;
        out.push({
          ...goc,
          key: rid ? khoaNguonHdns(q.id, side, rid) : `${q.id}:${viTri}:${ti}:${ii}`,
          side, rid, projectCode: daChot ? maTrang(i) : "", sheetName: tenTrang,
          name: ten ?? cha, detail: chu(it.detail), unit: chu(it.unit), ns: chu(it.ns),
          quantity: Number(it.quantity) || 0, unitPrice: Number(it.unitPrice) || 0,
          days: coNgay ? soHoacNull(it.days) : null, shifts: coCa ? soHoacNull(it.shifts) : null,
          amount,
          daDuyet: side === "sheet" ? it.approved === true : it.trangThaiDuyet === "da-duyet",
          soHoSo: lap?.so ?? 0, conLai: Math.max(0, amount - (lap?.tong ?? 0)),
        });
      });
    });
  };

  for (const st of p.sheetTables) {
    const i = q.sheets.findIndex((s) => s.id === st.sheetId);
    duyet(Array.isArray(st.tables) ? st.tables : [], "sheet", `s${st.sheetId}`, i, chu(q.sheets[i]?.name) ?? "");
  }
  duyet(Array.isArray(p.bangHn) ? p.bangHn : [], "hn", "hn", 0, "");
  return out;
}

/** Còn phải lập hồ sơ: chưa có hồ sơ nào, hoặc tổng lương các hồ sơ đã lập còn thấp hơn số tiền của hàng (quá 1 đồng). */
export const conChoHoSo = (h: HangHdns) => h.soHoSo === 0 || h.conLai > 1;

/**
 * Như trên, cho người KHÔNG được đọc hết các hồ sơ của hàng. Quyết định chỉ dựa trên số hồ sơ, số lượng người và lương trong hồ sơ
 * của chính họ (`luongCuaToi`): dùng tổng thật thì họ sửa lương hồ sơ mình rồi xem lúc nào hàng biến mất là dò ra lương người khác.
 */
export const conChoKhiAnLuong = (h: HangHdns, luongCuaToi: number) => h.soHoSo < Math.max(1, Math.ceil(h.quantity)) && h.amount - luongCuaToi > 1;
