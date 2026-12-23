// Pure-ish helpers + presenters for the quotes domain, extracted from the
// (formerly 1100-line) quotes router so the route handlers stay thin and these
// pieces are unit-testable in isolation. No Express here — callers pass plain
// objects / sessions.

import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { computeQuoteTotals, totalsToJson, D, qtyRound } from "./money.js";
import { getConfig } from "./templateConfigs.js";
import { thangNgayVN } from "./vnTime.js";
import { canOnQuote, can, PERMISSIONS } from "./permissions.js";
import { phuTrangThaiHn } from "./hnDuyetHang.js";
import { codeLabelXuat, laNhap } from "./quoteCode.js";
import { MA_CHUNG_TU } from "./thue-chi.js";

// Data-URL ảnh base64 hợp lệ TOÀN CHUỖI (không chỉ tiền tố). Dùng để lọc cột "Hình ảnh" khi lưu —
// khớp validators.customerLogo/itemSchema.images. Kiểm tiền tố sẽ lọt markup thoát thuộc tính src="".
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;

/**
 * TÊN FILE người dùng nhận được khi tải báo giá. MỘT nguồn cho CẢ HAI đường xuất.
 *
 * ── VÌ SAO PHẢI DÙNG CHUNG ──────────────────────────────────────────────────
 * Công thức này từng bị chép tay ở hai nơi và chúng ĐÃ LỆCH NHAU:
 *   · đường ĐỒNG BỘ (src/routes/export.routes.ts) cho ra "BG-2026-001.xlsx";
 *   · đường NỀN (src/worker.ts) không truyền `filename` vào `presignDownload` nên kho object lấy
 *     phần cuối của khoá — "BG-2026-001-1787803214822.xlsx", có cả dấu thời gian.
 * Cùng MỘT nút bấm mà ra hai kiểu tên, tuỳ báo giá to hay nhỏ — người dùng không hiểu vì sao.
 *
 * Chuyện đó quan trọng ở đường nền hơn hẳn: link tải là URL đã ký trỏ vào kho object, tức KHÁC
 * ORIGIN, mà trình duyệt BỎ QUA thuộc tính `download` của thẻ <a> khi khác origin. Nghĩa là tên
 * file do header Content-Disposition của KHO quyết định — client không sửa được.
 *
 * Bộ lọc `[^A-Za-z0-9_-]` cố ý HẸP: tên này đi thẳng vào một header HTTP
 * (`Content-Disposition: attachment; filename="..."`), nên mọi dấu nháy, chấm phẩy và dấu gạch
 * chéo phải chết ở đây. Đừng nới ra để "giữ dấu tiếng Việt" — đó là chèn header. Dấu tiếng Việt
 * được BỎ DẤU trước (NFD) chứ không bị thay bằng "_", nên "Décor" ra "Decor" chứ không "D_cor".
 *
 * HÌNH DẠNG (chốt với chủ dự án 2026-09-07):
 *     <Mã khách hàng>_<tiêu đề rút gọn>_<MMDD>.xlsx
 * KHÔNG còn tiền tố "BaoGia_": tệp nào cũng là báo giá, nói lại mỗi lần chỉ làm tên dài thêm.
 * Tiêu đề rút gọn trống thì lùi về tiêu đề chính. MMDD là NGÀY TẢI theo giờ Việt Nam (src/vnTime.ts)
 * — TÍNH LẠI MỖI LẦN TẢI, nên tải lại hôm sau ra tên mới, không đè lên bản đã tải.
 * Không có mã khách hàng lẫn tiêu đề thì lùi hẳn về số báo giá như trước.
 *
 * BÁO GIÁ CHƯA CHỐT đứng đầu bằng "BG_<số BG>" (chủ repo 2026-11-25, đổi chữ 2026-12-01): mã dự án chỉ cấp lúc khách
 * chốt, nên file chưa chốt gửi khách không có mã nào để đối chiếu — số báo giá nội bộ cho biết đây là bản nào. Bản đầu
 * ghi "NHAP_"; phòng kinh doanh nhờ đổi thành "BG_" vì file đi tới tay khách (xem `codeLabelXuat`). Báo giá đã chốt giữ
 * nguyên hình dạng cũ.
 */
export type QuoteTenFile = {
  quoteNumber?: string | null;
  projectCode?: string | null;
  status?: string | null;
  shortTitle?: string | null;
  title?: string | null;
  customer?: { code?: string | null } | null;
  customerCode?: string | null;
};

/** Bỏ dấu tiếng Việt rồi gom mọi ký tự lạ thành "_" — chuỗi ra CHỈ còn [A-Za-z0-9_-]. */
function anToanTenFile(s: string | null | undefined, tran = 60): string {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d").replace(/Đ/g, "D")
    // GIỮ "-" và "_": mã báo giá thật có dạng "BG-2026-001" và băm nát nó là người dùng
    // không nhận ra file của mình nữa (tests/x1-xuat-nen-nguoi-dung-khong-ket.test.js chốt).
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, tran)
    .replace(/_+$/g, "");
}

export function tenFileXuat(q: QuoteTenFile | string | null | undefined, quoteId: number | string, ext: "xlsx" | "pdf"): string {
  // Client cũ / chỗ gọi cũ truyền thẳng chuỗi quoteNumber — vẫn cho ra tên như trước.
  const quote: QuoteTenFile = typeof q === "string" || q == null ? { quoteNumber: q as string | null } : q;
  const maKH = anToanTenFile(quote.customerCode ?? quote.customer?.code, 20);
  const ten = anToanTenFile(quote.shortTitle?.trim() || quote.title, 60);
  // "BG GN26045" → "BG_GN26045" (gom khoảng trắng như mọi phần khác của tên).
  const nhap = laNhap(quote) ? anToanTenFile(codeLabelXuat(quote), 40) : "";
  const an = maKH || ten
    ? [nhap, maKH, ten, thangNgayVN()].filter(Boolean).join("_")
    : nhap || anToanTenFile(quote.quoteNumber) || `quote-${quoteId}`;
  return `${an}.${ext}`;
}

/**
 * ĐÃ XUẤT HOÁ ĐƠN = có ÍT NHẤT một sheet mang số hoá đơn. Đây là mốc DUY NHẤT khoá việc sửa.
 *
 * `quote` phải được đọc KÈM `sheets.invoiceNo`; thiếu thì hàm trả false (coi như chưa xuất) —
 * hướng NỚI, nên mọi đường ghi bắt buộc phải select cột đó (xem QUOTE_UPDATE_STATE_SELECT).
 */
export function daXuatHoaDon(quote: any): boolean {
  return (quote?.sheets || []).some((s: any) => String(s?.invoiceNo ?? "").trim() !== "");
}

// Editing rule: holders of quote:update:all may edit anything; owners may edit
// their own only while it's still draft/rejected.
//
// KHÁCH CHỐT KHÔNG CÒN LÀ MỐC KHOÁ (chốt với chủ dự án 2026-09-07). Trước đây `converted`/`lost`
// là BẤT BIẾN với mọi người, nhưng thực tế sau khi khách chốt vẫn phải sửa: đổi hạng mục, sửa
// tên, cập nhật giá thương lượng. Mốc khoá đúng là lúc đã XUẤT HOÁ ĐƠN — từ đó con số đã đi ra
// chứng từ kế toán, sửa là lệch sổ.
export function canEdit(quote: any, session: { role?: string; userId?: number; permissions?: string[] }): boolean {
  if (daXuatHoaDon(quote)) return false;
  if (canOnQuote(session, "update", quote)) {
    // Người có quyền "gửi khách" (admin/account mặc định) sửa được mọi trạng thái; còn lại chỉ nháp/trả lại.
    if (can(session, PERMISSIONS.QUOTE_SEND)) return true;
    return quote.status === "draft" || quote.status === "rejected";
  }
  return false;
}

// Full include for single-quote reads / write responses.
export const QUOTE_INCLUDE = {
  company: true,
  customer: { select: { code: true, name: true } },
  sheets: {
    orderBy: { order: "asc" },
    include: {
      template: true,
      items: { orderBy: { order: "asc" } },
    },
  },
  createdBy: { select: { id: true, username: true, displayName: true } },
  approvedBy: { select: { id: true, username: true, displayName: true } },
  // Thành viên ("account phụ") + PHẠM VI của từng người. `presentQuote` dẹt lại thành
  // { id, username, displayName, active, scopes } để client cũ không phải đổi hình dạng.
  members: { select: { userId: true, scopes: true, user: { select: { id: true, username: true, displayName: true, active: true } } } },
} satisfies Prisma.QuoteInclude;

/**
 * Bản đọc "TRẠNG THÁI HIỆN TẠI" cho đường LƯU (`updateQuote`) — CỐ Ý liệt kê từng cột.
 *
 * `QUOTE_INCLUDE` ở trên lấy `items` bằng `include`, tức MỌI cột của QuoteItem, kể cả `images`
 * (mảng data-URL base64) và `QuoteSheet.extraTables` (jsonb chứa `paidProof` base64). Đường lưu
 * dùng bản đọc này cho ĐÚNG bốn việc: kiểm quyền sửa (`status`/`createdById`/`members`), so mốc
 * khoá lạc quan (`updatedAt`), lấy các cột vô hướng để dựng `searchText` + nhật ký, và — chỉ khi
 * payload KHÔNG kèm `sheets` — tính lại tổng tiền từ `items`. Không chỗ nào đọc ảnh.
 *
 * Đo được (tests/b2-update-quote-no-image-read.test.js, 12 hạng mục × ảnh 400KB): một lần Lưu
 * làm bảng QuoteItem đụng 1224 block TOAST, đúng GẤP ĐÔI một lần đọc đầy đủ (612) — vì cùng một
 * khối ảnh bị đọc ở đây rồi đọc lại lần nữa ở phản hồi. Bỏ ảnh khỏi lần đọc này còn 612.
 *
 * Lần đọc CUỐI (`tx.quote.update(... include: QUOTE_INCLUDE)`) thì PHẢI giữ nguyên ảnh: editor lấy
 * nguyên phản hồi làm state (`qRef.current = { ...saved }` — web/src/pages/QuoteEditor.tsx), cắt
 * ảnh ở đó là xoá trắng ảnh trên màn hình sau mỗi lần Lưu.
 *
 * `items` PHẢI giữ `orderBy: { order: "asc" }`: `computeQuoteTotals` đọc dòng "section" để đặt hệ
 * số nhân cho các dòng SAU nó, nên đảo thứ tự là ra tổng tiền khác.
 */
export const QUOTE_UPDATE_STATE_SELECT = {
  // `sheetCodeSeq`: mốc nước mã sản xuất — đường ghi PHẢI đọc nó, nếu không capSoMaSheet lại rơi
  // về `max(sheet còn lại)+1` và cấp lại mã của sheet vừa xoá (xem migration 20260908060000).
  sheetCodeSeq: true,
  id: true, updatedAt: true, quoteNumber: true, projectCode: true, title: true,
  toCompany: true, toContact: true, status: true, hnStatus: true, currentVersion: true,
  companyId: true, vatPercent: true, discount: true, total: true, createdById: true,
  // Đổi khách hàng (danh mục) ở màn soạn: updateQuote so khách mới với khách ĐANG gắn để chỉ kiểm quyền khi giá trị đổi.
  customerId: true,
  // Sửa giá SAU KHI CHỐT phải tính lại doanh thu chốt (MONEY-01) — cần biết cột đang null (chốt
  // trước khi có cột, giữ hành vi COALESCE) hay đã có số.
  convertedTotal: true,
  // Bảng Hà Nội cấp báo giá: đường lưu đọc bản CSDL để gác "giá HN đã chốt thì không ai ghi đè"
  // (xem chotHnTables trong quoteService). Cột này KHÔNG chứa ảnh nặng như QuoteItem.images —
  // ảnh chứng từ chỉ có khi kế toán tích thanh toán, và reconcileExtraPayments cần đúng bản CSDL đó.
  hnTables: true,
  members: { select: { userId: true, scopes: true } },
  sheets: {
    orderBy: { order: "asc" },
    select: {
      id: true, name: true, order: true, groupSubtotal: true, discount: true,
      invoiceNo: true,   // canEdit khoá theo HOÁ ĐƠN — thiếu cột này là khoá không bao giờ đóng
      custStatus: true,  // nhánh chỉ-đổi-VAT tính lại doanh thu chốt trừ trang khách từ chối (MONEY-01)
      items: {
        orderBy: { order: "asc" },
        select: { kind: true, quantity: true, quantityExact: true, unitPrice: true, days: true, shifts: true },
      },
    },
  },
} satisfies Prisma.QuoteSelect;

// Account Hà Nội: CHỈ được thấy phần GIÁ HÀ NỘI. Trả về object TỐI GIẢN — KHÔNG có
// sheets/items/đơn giá/thành tiền/subtotal/vat/total/khách hàng (chống lộ nội dung báo giá
// qua API/devtools). Chỉ gồm: định danh dự án + trạng thái luồng HN + các bảng nội bộ loại
// "hanoi" (kèm sheetId để map khi lưu).
/**
 * VÂN TAY của phần người dùng GÕ trong bảng Hà Nội — dùng cho khoá lạc quan.
 *
 * Cố ý BỎ QUA ba nhóm trường, nếu không thì so bản CSDL với chính nó cũng ra khác:
 *   · `paidProof` — client không bao giờ nhận (đã bị cắt để khỏi lộ ảnh uỷ nhiệm chi);
 *   · `rid`       — hàng cũ chưa có rid thì sanitizeHnTables sinh UUID MỚI mỗi lần gọi;
 *   · `paid*`/`approved*` — server sở hữu, client gửi gì cũng bị reconcile ghi đè.
 *
 * Trước 2026-09-16 hàm này nằm riêng trong quoteService. Chuyển ra đây vì saveHn
 * (hnWorkflow) nay cũng cần ĐÚNG phép so đó — hai bản chép tay sẽ trôi khỏi nhau, và khi
 * chúng trôi thì triệu chứng là 409 oan, tức mất phần người dùng vừa gõ.
 */
export function vanTayHn(tables: any): string {
  return JSON.stringify((Array.isArray(tables) ? tables : []).map((t: any) => ({
    name: t?.name ? String(t.name).trim() : null,
    templateId: t?.templateId != null ? Number(t.templateId) : null,
    groupSubtotal: !!t?.groupSubtotal,
    items: (t?.items || []).map((it: any) => ({
      kind: it?.kind ?? null,
      label: it?.label ?? null,
      name: (it?.name || "").trim(),
      detail: it?.detail ?? null,
      unit: it?.unit ?? null,
      quantity: Number(it?.quantity) || 0,
      quantityExact: !!it?.quantityExact,
      unitPrice: Number(it?.unitPrice) || 0,
      days: it?.days != null ? Number(it.days) : null,
      // Số Ca (mẫu CINETOUR) cũng là số NGƯỜI DÙNG GÕ và đổi tiền — thiếu ở đây thì sửa Số Ca của phần HN đã chốt
      // "giống hệt CSDL". Chỉ thêm khoá khi hàng CÓ số ca: vân tay của mọi bảng cũ giữ nguyên từng ký tự.
      ...(it?.shifts != null ? { shifts: Number(it.shifts) } : {}),
      notes: it?.notes ?? null,
      // Ba cột nội bộ (NS · Lưu kho · Chứng từ) cũng là thứ NGƯỜI DÙNG GÕ: thiếu ở đây thì phần HN đã
      // chốt mà ai đó sửa chúng sẽ "giống hệt CSDL" → chotHnTables lặng lẽ bỏ, thay vì báo 409.
      ns: it?.ns ?? null,
      luuKho: !!it?.luuKho,
      chungTu: it?.chungTu ?? null,
    })),
  })));
}

/**
 * Mốc phiên bản của RIÊNG bảng Hà Nội, dạng ngắn để gửi qua lại với client.
 *
 * Băm chứ không gửi thẳng vân tay: vân tay là toàn bộ nội dung bảng, gửi đi gửi lại mỗi lần
 * Lưu là nhân đôi payload vô ích. Client coi đây là chuỗi ĐỤC — chỉ nhận rồi gửi trả.
 */
export function hnRevCua(tables: any): string {
  return createHash("sha256").update(vanTayHn(tables)).digest("hex").slice(0, 32);
}

function presentQuoteForAccountHn(q: any) {
  return {
    id: q.id,
    quoteNumber: q.quoteNumber,
    projectCode: q.projectCode,
    projectVersion: q.projectVersion,
    // Trạng thái (không phải tiền/khách) — để nhãn mã hiện "NHÁP <số BG>" khi chưa chốt (codeLabel); danh sách
    // account HN (presentQuoteRow hnOnly) vốn đã trả cột này.
    status: q.status,
    title: q.title,
    companyId: q.companyId,
    companyName: q.company?.shortName || q.company?.name || null,
    hnStatus: q.hnStatus || null,
    hnAssigneeId: q.hnAssigneeId || null,
    hnSubmittedAt: q.hnSubmittedAt || null,
    hnReviewedAt: q.hnReviewedAt || null,
    hnRejectNote: q.hnRejectNote || null,
    // Mốc cho khoá lạc quan của saveHn — thay cho phép suy đoán "sheet đã chết" đã bỏ.
    updatedAt: q.updatedAt,
    // MỐC THẬT dùng để chốt 409, và nó KHÔNG phải `updatedAt`.
    //
    // `Quote.updatedAt` đổi khi CHỦ báo giá lưu bất cứ thứ gì — đổi tên khách, sửa một dòng ở
    // trang 3, đánh dấu thanh toán. Nếu 409 dựa vào đó thì account HN gõ nửa tiếng, chủ bấm Lưu
    // một cái là họ ăn 409 và MẤT TRẮNG: màn này không có bản nháp cục bộ như trình soạn báo giá.
    // Đó đúng là kiểu hỏng mà cả đợt chuyển HN lên cấp báo giá sinh ra để diệt (trước đây nó đến
    // từ `sheetId` đổi sau mỗi lần chủ lưu).
    //
    // `hnRev` chỉ đổi khi BẢNG HÀ NỘI đổi. Chủ lưu phần khác → rev giữ nguyên → account HN lưu
    // được. Có người thật sự sửa bảng HN → rev đổi → 409 đúng lúc cần.
    hnRev: hnRevCua(q.hnTables),
    // KHÔNG còn `hnSheets`: trước đây màn này lặp theo TRANG của chủ và kèm cả `sheetName` —
    // người chỉ được giao điền giá lại biết báo giá có mấy trang và tên từng trang. Nay là không
    // gian riêng của họ, phẳng, không dính gì tới trang của chủ.
    // stripExtraProofs: account HN không có quote:internal:pay/internal:view mà ảnh chứng từ
    // (base64) vẫn nằm được trên hàng — lộ ảnh uỷ nhiệm chi và phình payload mỗi lần mở.
    hnTables: stripExtraProofs(phuTrangThaiHn(q.hnTables, q)),   // trạng thái duyệt HIỆU LỰC từng hàng (hàng cũ suy từ hnStatus)
    _accountHnView: true,
  };
}

// Lược ẢNH chứng từ thanh toán (base64 nặng) khỏi extraTables khi gửi client → chỉ gửi cờ hasPaidProof;
// ảnh tải on-demand qua route riêng (như personnelRecord.paymentProof).
function stripExtraProofs(extraTables: any): any {
  if (!Array.isArray(extraTables)) return extraTables;
  return extraTables.map((t: any) => ({
    ...t,
    items: (t?.items || []).map((it: any) => {
      if (!it) return it;
      const { paidProof, ...rest } = it;
      return { ...rest, hasPaidProof: !!paidProof };
    }),
  }));
}

// CHỈ XEM NỘI BỘ (quyền quote:internal:view): trả định danh dự án + CÁC BẢNG NỘI BỘ (mọi loại) — KHÔNG lộ
// giá/khách/subtotal/items báo giá chính. Ảnh chứng từ lược (hasPaidProof), tải on-demand.
function presentQuoteForInternal(q: any) {
  return {
    id: q.id,
    quoteNumber: q.quoteNumber,
    projectCode: q.projectCode,
    projectVersion: q.projectVersion,
    title: q.title,
    status: q.status,
    companyId: q.companyId,
    companyName: q.company?.shortName || q.company?.name || null,
    createdBy: q.createdBy ? { id: q.createdBy.id, displayName: q.createdBy.displayName } : null,
    internalSheets: (q.sheets || []).map((s: any) => ({
      sheetId: s.id, sheetName: s.name || null, order: s.order,
      // BỎ QUA bản cũ của bảng Hà Nội còn nằm lại trong trang: migration 20260915140000 là
      // EXPAND-ONLY (chép sang `Quote.hnTables`, CHƯA xoá chỗ cũ, để lùi ảnh còn an toàn). Không
      // lọc thì phần HN hiện HAI LẦN trên màn nội bộ với mọi báo giá cũ.
      tables: stripExtraProofs((Array.isArray(s.extraTables) ? s.extraTables : []).filter((t: any) => t?.category !== "hanoi")),
    })),
    // Bảng Hà Nội nay ở CẤP BÁO GIÁ, không thuộc trang nào (migration 20260915140000).
    hnTables: stripExtraProofs(phuTrangThaiHn(q.hnTables, q)),   // trạng thái duyệt HIỆU LỰC từng hàng (hàng cũ suy từ hnStatus)
    _internalView: true,
  };
}

/** Re-serialize Decimal -> number for the API client. Adds computed totals snapshot. */
/** Hàng QuoteMember → hình dạng cũ mà client đang dùng ({ id, … }) + `scopes`. */
export function phangThanhVien(m: any) {
  if (!m || typeof m !== "object") return m;
  if (m.userId === undefined) return m; // đã dẹt sẵn (chỗ gọi cũ / dữ liệu test)
  return { id: m.userId, username: m.user?.username, displayName: m.user?.displayName, active: m.user?.active, role: m.user?.role, scopes: m.scopes || [] };
}

export function presentQuote(q: any, { hnOnly = false, internalOnly = false }: { hnOnly?: boolean; internalOnly?: boolean } = {}) {
  if (hnOnly) return presentQuoteForAccountHn(q);   // 🔒 quyền quote:hn:fill → lược chỉ còn phần HN
  if (internalOnly) return presentQuoteForInternal(q); // 🔒 quyền quote:internal:view → CHỈ bảng nội bộ
  const totals = computeQuoteTotals(q);
  const out = {
    ...q,
    vatPercent: Number(q.vatPercent),
    // subtotal/vat/total đến từ ...totalsToJson(totals) ở cuối object (ghi đè ...q) — KHÔNG đặt
    // lại ở đây vì sẽ bị spread cuối ghi đè (giá trị cuối = totals đã tính lại, y hệt hành vi cũ).
    customerCode: q.customer?.code ?? null,
    customerName: q.customer?.name ?? null,
    // Bảng Hà Nội: cấp báo giá, KHÔNG thuộc trang nào. Cắt ảnh chứng từ y như extraTables.
    ...(q.hnTables !== undefined ? { hnTables: stripExtraProofs(phuTrangThaiHn(q.hnTables, q)) } : {}),
    // Hàng QuoteMember (khoá ghép quoteId+userId, KHÔNG có cột `id`) → dẹt về hình dạng client đã
    // dùng từ trước, cộng `scopes`. Bỏ bước này là `m.id` ở web/src thành undefined: account phụ
    // mất nút Lưu mà không một lỗi nào hiện ra.
    ...(Array.isArray(q.members) ? { members: q.members.map(phangThanhVien) } : {}),
    sheets: (q.sheets || []).map((s: any) => ({
      ...s,
      // Decimal → number: editor lấy nguyên phản hồi làm state, để nguyên Decimal thì ô Discount
      // nhận một object và hiện "[object Object]".
      discount: s.discount != null ? Number(s.discount) : 0,
      subtotal: s.subtotal != null ? Number(s.subtotal) : 0,
      extraTables: stripExtraProofs(s.extraTables),   // lược ảnh chứng từ thanh toán (gửi hasPaidProof)
      items: (s.items || []).map((it: any) => ({
        ...it,
        quantity: Number(it.quantity),
        unitPrice: Number(it.unitPrice),
        days: it.days != null ? Number(it.days) : null,
        shifts: it.shifts != null ? Number(it.shifts) : null,   // Decimal → number như days
      })),
    })),
    ...totalsToJson(totals),
  };
  // TÍNH NĂNG "LOGO CÔNG TY KHÁCH HÀNG" ĐÃ GỠ (giao diện · máy chủ · Excel) — không trả ra nữa.
  // Cột `Quote.customerLogo` CỐ Ý còn trong CSDL: trên production có 1 báo giá đang giữ ảnh ở đó,
  // xoá cột là phá dữ liệu của bản ghi đó. Gỡ đường đọc/ghi là đủ để tính năng biến mất.
  delete out.customerLogo;
  return out;
}

// Lightweight projection for the LIST view: NO customerLogo (base64, bloats the
// row) and NO sheets/items (the list only needs a sheet COUNT). Uses the stored
// snapshot totals — no per-row recompute. Hot, frequently-refetched query.
//
// KHÔNG có `_count: { select: { sheets: true } }` — CỐ Ý. Prisma dịch nó thành
// `LEFT JOIN (SELECT "quoteId", COUNT(*) FROM "QuoteSheet" WHERE 1=1 GROUP BY "quoteId")`: gộp
// TOÀN BẢNG QuoteSheet rồi mới JOIN, vì Postgres không đẩy được khoá JOIN vào một subquery có
// GROUP BY. Tức mỗi lần tải danh sách 20 báo giá là một lần quét hết mọi trang của mọi báo giá, và
// không index nào cứu được (đo trên 5.000 báo giá × 2 trang: ép tắt seqscan thì chi phí còn cao
// hơn — 1509 so với 859). Số trang
// được `listQuotes` đếm riêng, chỉ cho id của trang hiện tại, rồi gắn lại đúng `_count.sheets` mà
// `presentQuoteRow` đọc. Xem scripts/db/explain-hot-paths.mjs (TRANG_MOI_BAO_GIA).
export const QUOTE_LIST_SELECT = {
  id: true, quoteNumber: true, projectCode: true, projectVersion: true,
  title: true, shortTitle: true, toCompany: true, status: true, quoteDate: true,
  subtotal: true, vat: true, discount: true, total: true, vatPercent: true,
  createdAt: true, createdById: true, hnStatus: true, hnAssigneeId: true,
  company: { select: { id: true, name: true, shortName: true } },
  customer: { select: { code: true, name: true } },
  createdBy: { select: { id: true, displayName: true } },
};

export function presentQuoteRow(q: any, { hnOnly = false, internalOnly = false }: { hnOnly?: boolean; internalOnly?: boolean } = {}) {
  // 🔒 quote:internal:view: danh sách CHỈ để chọn dự án quản thanh toán nội bộ — KHÔNG lộ giá/khách báo giá chính.
  if (internalOnly) {
    // Bảng Hà Nội nay ở CẤP BÁO GIÁ (Quote.hnTables) — vẫn là bảng NỘI BỘ, nên người xem nội bộ
    // phải đếm cả nó. Bỏ sót là số hàng/số đã-trả trên màn của họ tụt xuống, im lặng.
    const allItems = [
      // Bỏ qua bản cũ của bảng HN còn trong trang (migration EXPAND-ONLY) — nếu không, hàng Hà
      // Nội bị đếm hai lần trên dữ liệu cũ.
      ...(q.sheets || []).flatMap((s: any) => (Array.isArray(s.extraTables) ? s.extraTables : []).filter((t: any) => t?.category !== "hanoi").flatMap((t: any) => t?.items || [])),
      ...(Array.isArray(q.hnTables) ? q.hnTables : []).flatMap((t: any) => t?.items || []),
    ];
    const rows = allItems.filter((it: any) => it && it.kind !== "section" && it.kind !== "subsection" && it.kind !== "info");
    return {
      id: q.id, quoteNumber: q.quoteNumber, projectCode: q.projectCode, projectVersion: q.projectVersion,
      title: q.title, status: q.status, quoteDate: q.quoteDate, createdAt: q.createdAt,
      company: q.company ? { id: q.company.id, name: q.company.name, shortName: q.company.shortName } : null,
      createdBy: q.createdBy ? { id: q.createdBy.id, displayName: q.createdBy.displayName } : null,
      internalRows: rows.length,
      internalPaidRows: rows.filter((it: any) => it.paid).length,
      sheetCount: q._count?.sheets ?? 0,
      _internalRow: true,
    };
  }
  // 🔒 quote:hn:fill: danh sách CHỉ để biết có báo giá nào được giao — KHÔNG lộ tổng tiền/khách.
  if (hnOnly) {
    // Số SHEET HN + TỔNG HN = đúng phần account TỰ LÀM (gộp các bảng "hanoi" của mọi sheet).
    // Đây là số NỘI BỘ của chính account → hiện cho họ OK; vẫn KHÔNG lộ tiền/khách báo giá chính.
    const hanoi = Array.isArray(q.hnTables) ? q.hnTables : [];
    return {
      id: q.id, quoteNumber: q.quoteNumber, projectCode: q.projectCode, projectVersion: q.projectVersion,
      title: q.title, status: q.status, quoteDate: q.quoteDate, createdAt: q.createdAt,
      company: q.company ? { id: q.company.id, name: q.company.name, shortName: q.company.shortName } : null,
      // "Người giao" — để account biết báo giá này của ai / ai kêu mình làm. KHÔNG lộ tiền/khách.
      createdBy: q.createdBy ? { id: q.createdBy.id, displayName: q.createdBy.displayName } : null,
      hnStatus: q.hnStatus ?? null,
      hnSheetCount: hanoi.length,
      // Đợt 4: theo mẫu của từng bảng như web (listQuotes gắn `_mauBangNoiBo`); thiếu thì như trước.
      hnTotal: hanoi.reduce((a: number, t: any) => a + extraTableSum(t, q._mauBangNoiBo ? bangNoiBoCoNgay(t, q.companyId ?? q.company?.id, q._mauBangNoiBo) : undefined,
        q._mauBangNoiBo ? bangNoiBoCoCa(t, q.companyId ?? q.company?.id, q._mauBangNoiBo) : undefined), 0),
      // KHÔNG trả `sheetCount`: đó là số trang của CHỦ báo giá — cùng loại thông tin với tên trang
      // mà bản 2026-09-15 vừa bỏ khỏi màn account Hà Nội. Họ chỉ cần biết phần của chính mình.
      _accountHnRow: true,
    };
  }
  return {
    ...q,
    vatPercent: Number(q.vatPercent),
    subtotal: Number(q.subtotal),
    vat: Number(q.vat),
    discount: Number(q.discount),
    total: Number(q.total),
    customerCode: q.customer?.code ?? null,
    customerName: q.customer?.name ?? null,
    sheetCount: q._count?.sheets ?? 0,
  };
}

/** True if every sheet's templateId is an active template belonging to companyId. */
export async function templatesBelongToCompany(sheets: any[], companyId: number) {
  const ids: number[] = [...new Set((sheets || []).map((s: any) => Number(s.templateId)).filter(Boolean))] as number[];
  if (!ids.length) return true;
  const found = await prisma.quoteTemplate.findMany({
    where: { id: { in: ids }, companyId, active: true },
    select: { id: true },
  });
  return found.length === ids.length;
}

// Làm sạch "bảng nội bộ" (extraTables) → JSON thuần cho cột Json của QuoteSheet.
// KHÔNG tạo QuoteItem nên KHÔNG vào Excel/tổng báo giá. Trả undefined nếu rỗng.
/**
 * Chuẩn hoá bảng nội bộ trước khi ghi.
 *
 * `hanoi` KHÔNG còn nằm ở đây từ 2026-09-15: bảng Hà Nội chuyển lên `Quote.hnTables` (migration
 * 20260915140000). Giữ "hanoi" trong tập hợp lệ của đường TRANG là để ngỏ một cửa ghi thứ hai —
 * một tab cũ còn mở vẫn gửi bảng hanoi kèm sheets và nó sẽ nằm lại trong trang, vô hình với màn
 * account Hà Nội, và cộng THÊM một lần nữa vào tổng HN. Lọc bỏ ở đây là chốt duy nhất chặn được.
 *
 * `boCategory` dùng cho đường HN: cả cột `Quote.hnTables` đã là "hanoi" nên khoá đó thừa.
 */
export function sanitizeExtraTables(tables: any, { valid = ["hcm", "khach"], boCategory = false }: { valid?: string[]; boCategory?: boolean } = {}) {
  if (!Array.isArray(tables) || !tables.length) return undefined;
  const VALID = new Set(valid);
  const out = tables.filter((t: any) => t && (boCategory || VALID.has(t.category))).map((t: any) => ({
    ...(boCategory ? {} : { category: t.category }),
    name: t.name ? String(t.name).replace(/[\r\n]+/g, " ").trim().slice(0, 120) : null,
    templateId: t.templateId != null ? Number(t.templateId) : null,   // mẫu cột (GN/CLF có/không ngày)
    groupSubtotal: !!t.groupSubtotal,
    items: (t.items || []).map((it: any) => ({
      kind: ["info", "sub", "section", "subsection"].includes(it.kind) ? it.kind : "item",
      label: it.label ? String(it.label).replace(/[\r\n]+/g, " ").trim().slice(0, 12) : null,   // nhãn nhóm tự gõ (A/B…) — đừng mất khi lưu
      name: (it.name || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim(),
      detail: it.detail ? String(it.detail).trim() : null,
      unit: it.unit ? String(it.unit).replace(/[\r\n]+/g, " ").trim() : null,
      quantity: Number(it.quantity) || 0,
      // Cờ "số lẻ chính xác" PHẢI theo được xuống DB: `extraTableSum` rẽ nhánh theo nó (giữ 4 chữ số
      // thập phân thay vì `qtyRound` cắt còn 1). Thiếu dòng này thì tổng bảng nội bộ NHẢY SỐ sau khi
      // tải lại trang, dù không ai sửa gì — đường lưới chính (buildSheetsCreate) vốn đã persist cờ này.
      quantityExact: !!it.quantityExact,
      unitPrice: Number(it.unitPrice) || 0,
      days: it.days != null ? Number(it.days) : null,
      // Số Ca của bảng dùng mẫu CINETOUR. Chỉ ghi khoá khi có số: bảng cũ không đổi hình dạng JSON.
      ...(it.shifts != null && it.shifts !== "" && Number.isFinite(Number(it.shifts)) ? { shifts: Number(it.shifts) } : {}),
      notes: it.notes ? String(it.notes).trim() : null,
      // Ba cột riêng của bảng nội bộ (xem itemSchema): thiếu ở đây là Lưu xong mất sạch, vì hàm này
      // dựng lại từng hàng bằng danh sách trường chứ không chép nguyên.
      ns: it.ns ? String(it.ns).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim() || null : null,
      luuKho: !!it.luuKho,
      chungTu: (MA_CHUNG_TU as readonly unknown[]).includes(it.chungTu) ? it.chungTu : null,
      formulas: (it.formulas && typeof it.formulas === "object" && Object.keys(it.formulas).length) ? it.formulas : undefined,
      // rid = id ỔN ĐỊNH cho từng hàng → server khớp được trạng thái DUYỆT khi non-admin lưu
      // (chống tự duyệt qua payload). approved/approvedAt/approvedBy do reconcileExtraApprovals
      // đặt TRƯỚC khi sanitize (chỉ admin được đổi) — ở đây chỉ persist nguyên trạng.
      rid: (typeof it.rid === "string" && it.rid.trim()) ? it.rid.trim() : globalThis.crypto.randomUUID(),
      approved: !!it.approved,
      approvedAt: it.approvedAt || null,
      approvedBy: it.approvedBy != null ? it.approvedBy : null,
      // DUYỆT TỪNG HÀNG của bảng Hà Nội (src/hnDuyetHang.ts) — reconcileTrangThaiHn đặt TRƯỚC sanitize từ CSDL, ở đây
      // chỉ persist. Chỉ bảng HN (boCategory): bảng theo trang duyệt bằng `approved` như cũ. Vắng = hàng cũ, suy từ
      // `Quote.hnStatus` lúc đọc — nên KHÔNG ghi mặc định nào ở đây.
      ...(boCategory && ["dang-lam", "cho-duyet", "da-duyet", "tra-lai"].includes(it.trangThaiDuyet) ? { trangThaiDuyet: it.trangThaiDuyet } : {}),
      ...(boCategory && it.trangThaiDuyet === "tra-lai" && typeof it.lyDoTra === "string" && it.lyDoTra.trim() ? { lyDoTra: it.lyDoTra.trim().slice(0, 500) } : {}),
      // Cờ THANH TOÁN cũ (ĐÓNG BĂNG từ 2026-10-06) — reconcileExtraPayments chép lại từ CSDL TRƯỚC sanitize; persist nguyên
      // trạng. "Đã chi" mới ở bảng InputInvoiceEntry (trang Hóa đơn đầu vào); quote-save không đổi được cờ cũ (chống giả).
      paid: !!it.paid,
      paidAt: it.paidAt || null,
      paidById: it.paidById != null ? it.paidById : null,
      paidProof: typeof it.paidProof === "string" ? it.paidProof : null,
    })),
  }));
  return out.length ? out : undefined;
}

// Tổng tiền 1 bảng nội bộ (cùng quy tắc với item báo giá; section/info không cộng).
// CHI PHÍ HCM + PHÍ KHÁCH HÀNG: CHỈ cộng hàng ĐÃ DUYỆT (approved). Hà Nội: cộng tất cả (luồng riêng).
/** Bảng HÀ NỘI cấp báo giá (`Quote.hnTables`): cùng phép chuẩn hoá, nhưng không có `category`. */
export function sanitizeHnTables(tables: any) {
  return sanitizeExtraTables(tables, { boCategory: true }) ?? [];
}

/**
 * `usesDays` (đợt 4, L64 phía máy chủ): mẫu của bảng có cột Số Ngày không — tính bằng `bangNoiBoCoNgay`.
 * `false` → KHÔNG nhân days, y như extraTableSum của web (web/src/components/ExtraTables.tsx). Dữ liệu CŨ
 * (bảng mẫu không ngày mà CSDL còn days) từng ra số khác nhau giữa màn soạn (không nhân) với Quản lý dự
 * án / danh sách của account HN (nhân). Không truyền → nhân days > 0 như trước (nơi gọi chưa có mẫu).
 * `usesShifts`: mẫu của bảng có cột SỐ CA (CINETOUR) không — `bangNoiBoCoCa`. Cùng luật với `usesDays`: `false` →
 * KHÔNG nhân shifts (bảng đổi sang mẫu thường mà hàng còn giữ số ca); không truyền → nhân shifts > 0.
 */
export function extraTableSum(t: any, usesDays?: boolean, usesShifts?: boolean) {
  const approvedOnly = t && (t.category === "hcm" || t.category === "khach");
  return (t?.items || []).reduce((acc: number, it: any) => {
    if (it.kind === "section" || it.kind === "subsection" || it.kind === "info") return acc;   // nhóm/nhóm con/info không cộng (đơn giá nhóm là tổng tự tính)
    if (approvedOnly && !it.approved) return acc;   // HCM/Phí KH: chưa duyệt → KHÔNG tính
    const qty = it.quantityExact ? Math.round((Number(it.quantity) || 0) * 10_000) / 10_000 : qtyRound(it.quantity);
    const price = Number(it.unitPrice) || 0;
    const days = usesDays !== false && it.days != null ? Number(it.days) : null;
    const shifts = usesShifts !== false && it.shifts != null ? Number(it.shifts) : null;
    const theoNgay = days && days > 0 ? qty * days : qty;   // cùng thứ tự nhân như trước khi có Số Ca
    return acc + Math.round((shifts && shifts > 0 ? theoNgay * shifts : theoNgay) * price);   // Thành Tiền làm tròn từng dòng
  }, 0);
}

/** Một mẫu cột — chỉ những gì luật chọn mẫu của bảng nội bộ / Hà Nội cần. */
export type MauBangNoiBo = { id: number; companyId: number | null; hasDays: boolean; hasShifts?: boolean };

/**
 * Bảng nội bộ / Hà Nội dùng mẫu CÓ cột Số Ngày không — ĐÚNG luật chọn mẫu của web (HnTables.mauBangHn,
 * ExtraTables.tplOf): `templateId` của bảng; thiếu, hoặc id không còn trong danh sách mẫu đang dùng, thì
 * mẫu ĐẦU của công ty báo giá; công ty không có mẫu nào thì mẫu đầu danh sách. `dsMau` phải cùng thứ
 * tự /api/meta/templates trả cho web (mẫu active, theo tên — xem dsMauBangNoiBo): lệch thứ tự là lệch
 * "mẫu đầu", lệch luôn con số. Hàm thuần — test không cần CSDL.
 */
export function mauCuaBang<T extends { id: number; companyId: number | null }>(t: any, companyId: number | null | undefined, dsMau: T[]): T | undefined {
  const cuaCty = dsMau.filter((m) => m.companyId === companyId);
  const ds = cuaCty.length ? cuaCty : dsMau;
  const id = (t?.templateId != null ? Number(t.templateId) : 0) || ds[0]?.id;
  return dsMau.find((m) => m.id === id) ?? ds[0];
}
export function bangNoiBoCoNgay(t: any, companyId: number | null | undefined, dsMau: MauBangNoiBo[]): boolean {
  return !!mauCuaBang(t, companyId, dsMau)?.hasDays;
}
/** Bảng nội bộ / Hà Nội dùng mẫu CÓ cột SỐ CA (CINETOUR) không — CÙNG luật chọn mẫu với bangNoiBoCoNgay. */
export function bangNoiBoCoCa(t: any, companyId: number | null | undefined, dsMau: MauBangNoiBo[]): boolean {
  return !!mauCuaBang(t, companyId, dsMau)?.hasShifts;
}

/** Danh sách mẫu cho bangNoiBoCoNgay — cùng truy vấn với metaService.listTemplates (web nạp qua đó). */
export async function dsMauBangNoiBo(): Promise<MauBangNoiBo[]> {
  const ds = await prisma.quoteTemplate.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, companyId: true, code: true } });
  return ds.map((m) => {
    let hasDays = false, hasShifts = false;
    try {
      const cols = (getConfig(m.code) as any)?.items?.columns;
      hasDays = !!cols?.days; hasShifts = !!cols?.shifts;
    } catch { /* mẫu chưa có config → metaService cũng trả hasDays/hasShifts: false */ }
    return { id: m.id, companyId: m.companyId, hasDays, hasShifts };
  });
}

// sheetTotals (theo ĐÚNG thứ tự sheets, từ computeQuoteTotals) → lưu materialized subtotal/sheet.
/** Lọc đúng các field được phép bê sang bản sheet mới (bỏ undefined/null để Prisma dùng mặc định). */
function pickCarry(src?: Record<string, any>) {
  if (!src) return {};
  const out: Record<string, any> = {};
  for (const f of SHEET_CARRY_FIELDS) if (src[f] != null) out[f] = src[f];
  return out;
}

/**
 * Trạng thái sống ở MỨC SHEET, do server giữ — client KHÔNG đặt được qua đường lưu thường.
 * Lưu báo giá là XOÁ SHEET rồi TẠO LẠI (updateQuote), nên các mốc này phải được BÊ SANG bản mới,
 * nếu không mỗi lần bấm Lưu là mất sạch: khách duyệt sheet, chữ ký, số hoá đơn, ngày thanh toán…
 * Mỗi phần tử của `carry` khớp theo VỊ TRÍ với `sheets` (updateQuote dò theo sheet.id, không có
 * id thì theo thứ tự) — `undefined` = sheet mới, không bê gì.
 */
export const SHEET_CARRY_FIELDS = [
  "custStatus", "custStatusAt", "custStatusById", "custNote",
  "signedAt", "signedById", "signedByName",
  "invoiceNo", "paidAt", "poNumber", "hnInvoiceNo", "invoiceLink", "docSentAt", "docReturnedAt",
  "invoiceDate", "paymentMethod", "orderClosedAt", "invoiceYear", "invoiceCompany", "invoiceDesc", "invoiceNote",
  // Số thứ tự mã sản xuất — ĐÓNG BĂNG. Lưu = xoá sheet rồi tạo lại, không bê sang là mỗi lần bấm
  // Lưu lại cấp số mới và mã trên hoá đơn trỏ sang sheet khác.
  "codeNo",
  // Phép chia sheet thành hóa đơn của kế toán (src/invoiceSplit.ts) — không bê sang là mỗi lần sale bấm Lưu, mọi
  // sheet về "chưa chia" và hóa đơn gom nhiều sheet tan ra thành từng sheet.
  "invoiceGroup", "invoiceHold",
] as const;

/**
 * CẤP SỐ THỨ TỰ MÃ cho từng sheet của MỘT lượt lưu — `QuoteSheet.codeNo`.
 *
 * Luật: sheet ĐANG CÓ giữ nguyên số đã cấp (đọc từ `carry`, tức hàng CSDL vừa khoá trong
 * transaction); sheet MỚI nhận số kế tiếp CHƯA AI DÙNG trong cùng báo giá.
 *
 * VÌ SAO KHÔNG DÙNG VỊ TRÍ: mã sản xuất "FP_A26_003_02" đi vào hoá đơn và vào
 * `PersonnelRecord.projectCode`. Nếu số suy từ chỉ số mảng thì xoá sheet thứ 2 làm sheet thứ 3
 * tụt xuống thành "_02" — một mã đã phát hành bỗng trỏ sang sheet khác, im lặng. Đóng băng số
 * thì xoá 02 để lại 01 và 03, và sheet thêm mới là 04 chứ không tái dùng 02.
 */
function capSoMaSheet(sheets: any, carry?: (Record<string, any> | undefined)[], seqDaCap = 0): number[] {
  const ds: (number | null)[] = (sheets || []).map((_s: any, i: number) => {
    const cu = carry?.[i]?.codeNo;
    return Number.isFinite(Number(cu)) && Number(cu) > 0 ? Number(cu) : null;
  });
  // MỐC XUẤT PHÁT phải là MAX(mốc nước đã lưu, số cao nhất đang còn) — không được chỉ nhìn sheet
  // ĐANG CÒN. QuoteSheet bị XOÁ CỨNG mỗi lượt lưu (không nằm trong SOFT_DELETE_MODELS, src/db.ts),
  // nên xoá sheet mang số cao nhất là số đó biến mất khỏi CSDL; `max(còn lại)+1` sẽ CẤP LẠI đúng
  // mã ấy cho sheet mới — trong khi mã cũ có thể đã in lên hoá đơn và gửi khách.
  // `Quote.sheetCodeSeq` (migration 20260908060000) giữ mốc đó và CHỈ TĂNG.
  // seqDaCap = 0 (chỗ gọi chưa truyền / báo giá mới) → hành vi y hệt bản cũ.
  let ke = Math.max(0, seqDaCap, ...ds.filter((n): n is number => n != null)) + 1;
  return ds.map((n) => (n != null ? n : ke++));
}

/** Mốc nước MỚI sau khi đã cấp — chỗ gọi ghi lại vào `Quote.sheetCodeSeq`. Chỉ tăng, không lùi. */
export function mocSoMaSheet(sheetsGhi: { codeNo?: number | null }[], seqDaCap = 0): number {
  return Math.max(0, seqDaCap, ...sheetsGhi.map((s) => Number(s?.codeNo) || 0));
}

/**
 * CHUẨN HOÁ CỘT SỐ NGÀY THEO MẪU — ở SERVER, trước khi tính tiền và trước khi ghi.
 *
 * Ba đường từng tính hệ số Số Ngày theo BA CÁCH: money.ts (nguồn của cột subtotal/vat/total đã lưu)
 * nhân `days` theo TỪNG DÒNG hễ dòng có days>0; excel.ts (file gửi khách) và lưới web chỉ nhân khi
 * TEMPLATE có cột Số Ngày (`getConfig(code).items.columns.days`); pdf.ts suy từ chính các dòng.
 * Hậu quả đo được từ code: gửi thẳng PUT /api/quotes/:id (không qua SPA) một sheet dùng mẫu KHÔNG
 * có cột Số Ngày nhưng items mang days:30 → CSDL/danh sách/QLDA/KPI doanh số ghi GẤP 30 LẦN, trong khi
 * Excel gửi khách vẫn ra số gốc — sale thổi được doanh số nội bộ mà chứng từ khách không đổi một
 * đồng; và cùng báo giá xuất PDF với Excel ra hai con số khác nhau. Lớp bảo vệ duy nhất trước đây
 * nằm ở CLIENT (QuoteEditor tự dọn `days` khi lưu/đổi mẫu). Phát hiện qua ultracode audit 2026-09-07.
 *
 * Nay: mẫu không có cột Số Ngày → ép `days = null` cho mọi hạng mục của sheet đó NGAY TRÊN PAYLOAD,
 * trước computeQuoteTotals lẫn buildSheetsCreate — nên money.ts không cần biết template mà ba đường
 * vẫn ra một số. Mẫu không tra được (id lạ / chưa có config) thì để nguyên, không đoán.
 * Tách phần thuần (`chuanHoaSoNgayTheoCoNgay`) để test không cần CSDL.
 */
export function chuanHoaSoNgayTheoCoNgay(sheets: any[], coNgay: Map<number, boolean>) {
  if (!Array.isArray(sheets)) return;
  for (const s of sheets) {
    if (coNgay.get(Number(s?.templateId)) !== false) continue;   // có ngày, hoặc không biết → giữ nguyên
    for (const it of (s?.items || [])) if (it && it.days != null) it.days = null;
  }
}
/**
 * SỐ CA — CÙNG LỚP LỖI, CÙNG CÁCH CHẶN như Số Ngày ngay trên: money.ts nhân `shifts` của TỪNG DÒNG hễ > 0, còn
 * lưới web / excel.ts chỉ nhân khi mẫu có cột Số Ca. Mẫu không có cột (mọi mẫu trừ CINETOUR) → ép `shifts = null`
 * trên payload, trước khi tính và trước khi ghi. Người dùng đổi sheet CINETOUR sang mẫu thường đã được màn soạn
 * hỏi lại nếu có Số Ca ≠ 1 (đó là thứ đổi tiền) — đây là chốt máy chủ cho mọi đường còn lại (PUT thẳng, tab cũ).
 * Mẫu không tra được → giữ nguyên, không đoán.
 */
export function chuanHoaSoCaTheoCoCa(sheets: any[], coCa: Map<number, boolean>) {
  if (!Array.isArray(sheets)) return;
  for (const s of sheets) {
    if (coCa.get(Number(s?.templateId)) !== false) continue;   // có cột Số Ca, hoặc không biết → giữ nguyên
    for (const it of (s?.items || [])) if (it && it.shifts != null) it.shifts = null;
  }
}
export async function chuanHoaSoNgayTheoMau(sheets: any[]) {
  if (!Array.isArray(sheets) || !sheets.length) return;
  const ids = [...new Set(sheets.map((s: any) => Number(s?.templateId)).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return;
  const tpls = await prisma.quoteTemplate.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } });
  const coNgay = new Map<number, boolean>(), coCa = new Map<number, boolean>();
  for (const t of tpls) {
    try {
      const cols = (getConfig(t.code) as any)?.items?.columns;
      coNgay.set(t.id, !!cols?.days);
      coCa.set(t.id, !!cols?.shifts);
    } catch { /* mẫu chưa có config → không đoán */ }
  }
  chuanHoaSoNgayTheoCoNgay(sheets, coNgay);
  chuanHoaSoCaTheoCoCa(sheets, coCa);   // cùng một lượt tra mẫu: Số Ca theo cột `shifts` của mẫu
}

/**
 * `soMaTheoViTri`: ĐÁNH LẠI mã sản xuất theo vị trí (1..n) thay vì giữ số đóng băng — chỉ dùng khi
 * người dùng kéo đổi thứ tự sheet VÀ updateQuote đã kiểm mã của báo giá chưa đi vào hoá đơn / hồ sơ
 * nhân sự (coTheDanhLaiMaSheet). Mặc định false = luật đóng băng như cũ.
 */
export function buildSheetsCreate(sheets: any, sheetTotals?: any[], carry?: (Record<string, any> | undefined)[], seqDaCap = 0, soMaTheoViTri = false) {
  const soMa = soMaTheoViTri ? (sheets || []).map((_s: any, i: number) => i + 1) : capSoMaSheet(sheets, carry, seqDaCap);
  return (sheets || []).map((s: any, sIdx: number) => ({
    templateId: Number(s.templateId),
    name: s.name?.replace(/[\r\n]+/g, " ").trim() || null,
    order: s.order != null ? Number(s.order) : sIdx + 1,
    groupSubtotal: !!s.groupSubtotal,
    showImages: !!s.showImages,   // BẬT cột "Hình ảnh" cho sheet
    hideGroupAmounts: !!s.hideGroupAmounts,   // ẨN số ở hàng nhóm/nhóm con (chữ trùng màu nền)
    // Discount ĐÃ KẸP của computeQuoteTotals (không lấy thẳng số client gửi): kẹp ở đó thì
    // cột trong CSDL luôn khớp với tổng đã chốt, không có cửa nào lưu discount > tổng sheet.
    discount: sheetTotals?.[sIdx]?.discount ?? D(0),
    subtotal: sheetTotals?.[sIdx]?.subtotal ?? D(0),   // ĐÃ trừ discount
    ...pickCarry(carry?.[sIdx]),
    // SAU pickCarry: sheet đã có số thì giữ nguyên số đó, sheet mới nhận số chưa ai dùng.
    codeNo: soMa[sIdx],
    items: {
      create: (s.items || []).map((it: any, iIdx: number) => ({
        order: it.order != null ? Number(it.order) : iIdx + 1,
        // Preserve the catalog link so an edit (which deletes+recreates sheets)
        // doesn't lose productId and break product-level reporting/history.
        productId: it.productId != null ? Number(it.productId) : null,
        kind: ["info", "sub", "section", "subsection"].includes(it.kind) ? it.kind : "item",
        label: it.label ? String(it.label).replace(/[\r\n]+/g, " ").trim().slice(0, 12) : null,
        name: (it.name || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim(),
        detail: it.detail ? String(it.detail).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim() : null,
        unit: it.unit?.replace(/[\r\n]+/g, " ").trim() || null,
        quantity: D(it.quantity),
        quantityExact: !!it.quantityExact,
        unitPrice: D(it.unitPrice),
        days: it.days != null ? D(it.days) : null,
        shifts: it.shifts != null ? D(it.shifts) : null,   // Số Ca (CINETOUR); mẫu khác đã bị ép null ở chuanHoaSoNgayTheoMau
        notes: it.notes ? String(it.notes).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim() : null,
        internalNote: it.internalNote ? String(it.internalNote).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim() : null,   // ghi chú nội bộ — KHÔNG xuất Excel
        formulas: (it.formulas && typeof it.formulas === "object" && Object.keys(it.formulas).length) ? it.formulas : undefined,
        // Cột "Hình ảnh": chỉ giữ data-URL ảnh base64 HỢP LỆ TOÀN CHUỖI (không chỉ tiền tố — kiểm tiền tố
        // để lọt markup thoát thuộc tính src="" → chèn HTML ở lưới editor). Tối đa 10 ảnh/hạng mục.
        images: (Array.isArray(it.images) && it.images.length) ? it.images.filter((x: any) => typeof x === "string" && IMAGE_DATA_URL_RE.test(x)).slice(0, 10) : undefined,
      })),
    },
    extraTables: sanitizeExtraTables(s.extraTables),
  }));
}
