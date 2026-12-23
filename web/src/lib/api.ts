// Typed API client cho backend Express (cùng origin → cookie session tự gửi).
import type { MauGhiChu } from "./ghiChuMau";
export type Me = {
  id: number;
  username: string;
  displayName: string;
  role: string;
  permissions: string[];
  email?: string;
  phone?: string | null;
  title?: string | null;
  senderName?: string | null;
  mfaEnabled?: boolean;
  canSign?: boolean;
};

export type Personnel = {
  id: number;
  createdById: number;
  fullName: string;
  createdBy?: { id: number; displayName: string; username?: string };
  [key: string]: unknown;
};

// Danh bạ nhân sự (10 trường cá nhân) — chọn khi tạo hồ sơ Nhân sự để tự điền.
export type Employee = {
  id: number;
  createdById: number;
  fullName: string;
  createdBy?: { id: number; displayName: string; username?: string };
  [key: string]: unknown;
};
export type EmployeeListResult = {
  data: Employee[];
  meta: { total: number; page: number; size: number; pageCount: number };
};

// Dự án ĐÃ CHỐT để chọn khi tạo hồ sơ Nhân sự (tự điền Tên dự án / Mã dự án / Account / CTY).
export type Project = {
  projectCode: string; projectName: string;
  accountName: string; company: string; sheetName: string;
};

// Một dòng của bảng chi tiết nghiệm thu trong BBNT — `unit` là "Ca" hoặc "Ngày".
export type HangNghiemThu = { name: string; unit: string; quantity: number; unitPrice: number };
// Hàng chứng từ HĐNS trong báo giá chưa lập đủ hồ sơ nhân sự (máy chủ: src/hdnsCho.ts HangHdns).
export type HangHdns = {
  key: string; quoteId: number; side: "sheet" | "hn"; rid: string | null; daChot: boolean;
  projectCode: string; projectName: string; accountName: string; company: string; sheetName: string; executionDate: string | null;
  name: string; detail: string | null; unit: string | null; ns: string | null;
  quantity: number; unitPrice: number; days: number | null; shifts: number | null; amount: number;
  daDuyet: boolean; soHoSo: number; conLai: number;
  conLaiAn?: boolean;   // có hồ sơ do người khác lập, không được xem lương → conLai = amount, không phải số thật
};

// Khách hàng (đang port admin sang React — increment 1).
export type Customer = { id: number; code: string; name: string; phone?: string | null; email?: string | null; debtDays?: number | null; [k: string]: unknown };
export type CustomerListResult = { data: Customer[]; meta: { total: number; page: number; size: number; pageCount: number } };

// Danh mục kích thước theo rạp (Venue = rạp, VenueItem = hạng mục đo sẵn).
export type Venue = {
  id: number; name: string; region: string;
  cluster?: string | null; code?: string | null; note?: string | null;
  tags?: string[];            // từ khóa nhanh do người dùng đặt
  active: boolean; itemCount?: number;
};
export type VenueItemRow = {
  id: number; venueId: number; cat: string; name: string;
  dim: string | null; w: number | null; h: number | null;
  unit: string | null; qty: number | null; note: string | null;
  sortOrder: number; active: boolean;
};
export type VenueInput = { name?: string; region?: string; cluster?: string | null; code?: string | null; tags?: string[]; note?: string | null; active?: boolean };
export type VenueItemInput = {
  cat?: string; name?: string; dim?: string | null;
  w?: number | null; h?: number | null; unit?: string | null;
  qty?: number | null; note?: string | null; active?: boolean;
};

// Người dùng (Quản lý nhân viên — increment 2). /api/users trả MẢNG (không phân trang).
export type User = {
  id: number; username: string; displayName: string; role: string;
  phone?: string | null; projectCode?: string | null; email?: string | null;
  title?: string | null;           // chức danh in dưới tên người gửi trên báo giá (USER_SELECT có từ 2026-09-17)
  senderName?: string | null;      // tên in ở ô "Người gửi" của báo giá (trống = dùng displayName)
  mfaEnabled?: boolean;            // CHỈ cờ bật/tắt — để trang Tài khoản hiện nút "Đặt lại MFA"
  active: boolean; pending: boolean; canSign?: boolean;
  permissions?: string[];          // tích quyền per-user thô ([] = theo role mặc định)
  effectivePermissions?: string[]; // quyền HIỆU LỰC (để pre-fill ma trận)
  permCustom?: boolean;            // đã tùy biến quyền riêng (khác mặc định role)
};
export type InviteResult = { user: { email: string }; inviteUrl: string; emailSent: boolean; emailSkipped?: boolean; emailError?: string | null };

// Nhật ký hoạt động (Audit — increment 3).
export type AuditEntry = { id: string; createdAt: string; action: string; resource: string; resourceId?: string | null; actor?: { displayName?: string; username?: string } | null; targetLabel?: string | null; before?: Record<string, unknown> | null; after?: Record<string, unknown> | null };
export type AuditListResult = { data: AuditEntry[]; meta: { total: number; page: number; size: number; pageCount: number } };

// Thông báo (Notifications — increment 6).
export type Notif = { id: number; title: string; body: string; link?: string | null; resource?: string | null; resourceId?: string | null; readAt?: string | null; createdAt: string };

// Ghi chú + màu ở dòng Danh sách báo giá (bảng QuoteListNote; máy chủ CHỈ trả cho view đầy đủ — hai nhánh lược
// của presentQuoteRow không có trường này). `null` = dòng chưa có ghi chú.
export type QuoteListNote = { note: string; color: MauGhiChu | null; updatedByName?: string | null; updatedAt?: string | null };
// Danh sách báo giá (increment 8). Row linh hoạt (presentQuoteRow — thường + account_hn).
export type QuoteRow = {
  shortTitle?: string | null;   // tiêu đề rút gọn — bảng hiển thị ưu tiên nó (tieuDeHienThi)
  id: number; quoteNumber?: string; projectCode?: string | null; projectVersion?: number | null;
  title: string; status: string; quoteDate: string; createdById?: number;
  createdBy?: { id: number; displayName: string } | null;
  company?: { id: number; name: string; shortName?: string } | null;
  total?: number; subtotal?: number; toCompany?: string; customerCode?: string | null; sheetCount?: number;
  hnStatus?: string | null; hnSheetCount?: number; hnTotal?: number; _accountHnRow?: boolean;
  internalRows?: number; internalPaidRows?: number; _internalRow?: boolean; // chi phí: tiến độ thanh toán nội bộ
  listNote?: QuoteListNote | null;
};
// Bộ lọc của Danh sách báo giá — đúng tên khoá của máy chủ (ListQuerySchema). Giá trị nhiều là chuỗi phẩy "a,b".
export type ListQuotesParams = {
  q?: string; status?: string; companyId?: string; creator?: string; from?: string; to?: string;
  minTotal?: string; maxTotal?: string; note?: string; noteColor?: string;
  sort?: string; order?: string; page?: number; size?: number;
};
// Số đếm cho từng nhóm lọc (GET /quotes/facets): mỗi nhóm đếm theo mọi bộ lọc KHÁC của nó; `mine` = của người xem.
export type QuoteFacets = {
  total: number; mine: number;
  status: { value: string; count: number }[];
  creators: { id: number; name: string; count: number }[];
  companies: { id: number; name: string; count: number }[];
  note: { has: number; none: number; colors: Record<string, number> };
  /** Số báo giá theo NĂM ngày báo giá (giờ VN), mới trước — bộ chọn năm. Máy chủ cũ không trả thì không có. */
  years?: { value: number; count: number }[];
};
export type QuoteListResult = { data: QuoteRow[]; meta: { total: number; page: number; size: number; pageCount: number } };

// Hóa đơn ĐẦU VÀO (kế toán): mỗi HÀNG bảng nội bộ ĐÃ DUYỆT là một khoản chi cần hoá đơn đầu vào.
// Máy chủ dựng bằng src/inputInvoices.ts (HangDauVao) — không bao giờ kèm ảnh ủy nhiệm chi.
//
// PHẦN KẾ TOÁN (2026-10-06, src/khoanChi.ts KhoanChiDto): kế toán tích ĐÃ CHI + ảnh chứng từ, ghi Ngày hóa đơn + Ghi chú
// kế toán ngay trên trang này (bảng riêng InputInvoiceEntry). `paid`/`paidAt` là trạng thái HIỆU LỰC (khoản thắng cờ
// JSON cũ). `version` là mốc khoá lạc quan của RIÊNG khoản — gửi lại làm `baseVersion` khi ghi.
export type PhiaKhoanChi = "sheet" | "hn";
/** Hình thức chi (máy chủ src/khoanChi.ts HinhThucChi) — tiền mặt không có ủy nhiệm chi, ảnh phiếu chi không bắt buộc. */
export type HinhThucChi = "chuyen-khoan" | "tien-mat";
export type TrangThaiHangDauVao = "binh-thuong" | "chua-duyet" | "hn-chua-duyet" | "khong-con-hang" | "bao-gia-da-xoa";
export type AnhChungTuMeta = {
  id: number; uploadedAt: string | null; uploadedByName: string | null;
  retiredAt: string | null; retiredReason: "thay" | "go-anh" | "bo-danh-dau" | string | null; source: string;
  /** Ảnh HIỆN TẠI của khoản (của ĐÚNG loại của nó) — các ảnh còn lại đã rút vào lịch sử (không bao giờ bị xoá). */
  hienTai: boolean;
  /** 'chi' = ủy nhiệm chi, 'vat' = hóa đơn VAT. Vắng (máy chủ cũ) = 'chi'. */
  loai?: "chi" | "vat";
  /** image/… hoặc application/pdf. */
  mime?: string | null;
};
/** MỘT LẦN CHI (máy chủ src/khoanChi.ts LanChi): kế toán nhập số tiền → người duyệt đồng ý / không → kế toán bấm Thanh toán. */
export type LanChi = {
  id: string; date: string | null; amount: number; method: HinhThucChi; note: string | null;
  byId: number | null; byName: string | null; at: string | null;
  duyetLuc: string | null; duyetBoi: string | null;
  tuChoiLuc: string | null; tuChoiBoi: string | null; tuChoiLyDo: string | null;
  chiLuc: string | null; chiBoi: string | null;
};
/** Phần kế toán gửi cho một lần chi — `id` vắng = lần mới. Dấu duyệt do máy chủ giữ, gửi lên là 400. */
export type LanChiGui = { id?: string; date?: string | null; amount: number; method: HinhThucChi; note?: string | null; chi?: boolean };
export type LenhDuyet = { quoteId: number; side: PhiaKhoanChi; rid: string; baseVersion: number; lanId: string; amount: number };
export type QuyetDinhChi = "duyet" | "tu-choi" | "bo-duyet";
/** Phần kế toán của một dòng — cùng hình dạng ở GET /input-invoices và phản hồi PUT khoản chi. */
export type KhoanChiDto = {
  key: string; quoteId: number; side: PhiaKhoanChi; rid: string;
  version: number;
  paid: boolean; paidAt: string | null; paidByName: string | null; hasPaidProof: boolean;
  /** Hình thức HIỆU LỰC: null khi chưa chi; khoản cũ = 'chuyen-khoan'. Vắng (máy chủ cũ) = chuyển khoản. */
  paidMethod?: HinhThucChi | null;
  /** Hóa đơn VAT hiện tại — ĐỘC LẬP với đã chi (máy chủ cũ không gửi → coi như chưa có). */
  hasVatProof?: boolean; vatProofAt?: string | null; vatProofByName?: string | null;
  proofs: AnhChungTuMeta[];
  /** Số tiền LÚC TÍCH (null: chưa chi, hoặc khoản gieo từ cờ JSON cũ). */
  paidAmount: number | null;
  /** Đã chi mà số tiền hiện tại khác số lúc tích. */
  tienDoi: boolean;
  /** Số phải trả gồm thuế đã khác lúc đóng khoản (báo giá đổi % VAT, hàng đổi chứng từ). */
  thueDoi?: { lucChi: number; hienTai: number } | null;
  /** Các lần chi + tổng ĐÃ chi (vắng: máy chủ cũ). Rỗng mà `paid` = khoản chi từ trước khi có lệnh chi. */
  paymentParts?: LanChi[]; daChiLan?: number;
  vatPercent?: number;                 // % VAT đang áp: mức kế toán chọn, chưa chọn thì theo báo giá
  vatRieng?: boolean; vatBaoGia?: number;   // mức đang áp là do kế toán chọn riêng? · mức của báo giá
  invoiceDate: string | null;          // 'YYYY-MM-DD' — ngày thuần, không múi giờ (chỉ còn đọc: ngày hóa đơn đã ghi trước 2026-12-22)
  accountingNote: string | null;
  keToanCapNhatLuc: string | null; keToanCapNhatBoi: string | null;
  nguon: "bang" | "json-cu" | "khong";
};
/** Trạng thái CHỈ XEM một hàng (máy chủ src/khoanChi.ts khoanXemTheoRid) — không ảnh, chỉ cờ. */
export type DaChiHang = {
  rid: string; paidAt: string | null; paidByName: string | null; coAnh: boolean;
  /** Hình thức của hàng đã chi — vắng / null = chuyển khoản (cờ JSON cũ, máy chủ cũ). */
  paidMethod?: HinhThucChi | null;
  /** Vắng = true (phần tử của `sheet`/`hn` luôn là hàng ĐÃ CHI); false = hàng chưa chi mà đã có HĐ VAT (`vatChuaChi`). */
  paid?: boolean;
  /** Đã có hóa đơn VAT + lúc đưa lên. */
  coHdVat?: boolean; hdVatLuc?: string | null;
  /** Người đang xem MỞ ĐƯỢC 📎 / 🧾 của hàng này (admin, chủ, thành viên được giao vùng đó, kế toán). Vắng = không. */
  xemChungTu?: boolean;
};
export type DaChiBaoGiaResp = { quoteId: number; sheet: DaChiHang[]; hn: DaChiHang[]; vatChuaChi?: { sheet: DaChiHang[]; hn: DaChiHang[] }; mucVat?: { sheet: Record<string, number>; hn: Record<string, number> } };
/** Chứng từ HIỆN TẠI của một hàng, xem từ bảng nội bộ (GET /quotes/:id/khoan-chi/:side/:rid/anh). */
export type ChungTuNoiBo = {
  dataUrl: string; mime: string | null; loai: "chi" | "vat"; uploadedAt: string | null; uploadedByName: string | null;
  /** Hình thức hiệu lực của khoản (ảnh `chi`): tiền mặt → ảnh là PHIẾU CHI. Vắng (máy chủ cũ) / null = chuyển khoản. */
  paidMethod?: HinhThucChi | null;
};
export type InputInvoiceRow = Omit<KhoanChiDto, "key" | "rid" | "quoteId" | "side"> & {
  /** `quoteId:side:rid` khi hàng có rid duy nhất; hàng thiếu / trùng rid: khoá theo vị trí và `coTheGhi = false`. */
  key: string;
  quoteId: number; quoteCode: string; title: string; status: string;
  projectYear?: number | null;   // năm dự án (năm chốt, chưa chốt thì năm ngày báo giá) — bộ chọn năm
  customerCode: string | null; customerName: string | null; companyName: string | null; createdByName: string | null;
  sheetId: number | null; sheetName: string | null; sheetCode: string | null;   // null ở hàng Hà Nội (bảng HN thuộc cả báo giá)
  side: PhiaKhoanChi;
  category: "hcm" | "khach" | "hanoi"; tableName: string | null;
  rid: string | null; name: string; detail: string | null; unit: string | null;
  quantity: number; unitPrice: number; days: number | null; amount: number;
  shifts?: number;   // Số Ca — chỉ có khi bảng dùng mẫu CINETOUR và hàng mang số (máy chủ src/inputInvoices.ts)
  ns: string | null; chungTu: "VAT" | "HDNS" | "TM" | null; luuKho: boolean;
  approvedAt: string | null; approvedByName: string | null;
  trangThaiHang: TrangThaiHangDauVao;
  coTheGhi: boolean;
  lyDoKhoa: string | null;
};
export type InputInvoicesResp = { data: InputInvoiceRow[]; meta: { quotes: number; truncated: boolean } };
/** Thân PUT khoản chi — CHỈ trường đã đổi + `baseVersion`. `paidProof: null` = gỡ ảnh; KHÔNG BAO GIỜ gửi "". */
export type ThanKhoanChi = {
  baseVersion: number;
  paid?: boolean;
  /** Hình thức chi — gửi kèm khi tích mới, hoặc một mình khi đổi hình thức khoản đã chi. Không có `null` (bỏ tích tự xoá). */
  paidMethod?: HinhThucChi;
  paidProof?: string | null;
  /** Hóa đơn VAT: data-URL ảnh / PDF mới; `null` = gỡ (rút vào lịch sử). */
  vatProof?: string | null;
  /** CẢ danh sách lần chi sau khi sửa. */
  paymentParts?: LanChiGui[];
  /** Mức VAT của hóa đơn nhà cung cấp (chỉ hàng chứng từ VAT). */
  vatPercent?: 8 | 10 | null;          // null = theo lại báo giá
  accountingNote?: string | null;
};

// Quản lý dự án (increment 9) — báo giá đã chốt, mỗi sheet 1 dòng theo dõi hoá đơn.
export type ProjectSheet = {
  id?: number; name?: string | null; codeNo?: number | null; subtotal?: number; hcm?: number; hanoi?: number; khach?: number; cty?: string | null;
  signedAt?: string | null; signedByName?: string | null; invoiceNo?: string | null; paidAt?: string | null;
  invStatus?: string; poNumber?: string | null; hnInvoiceNo?: string | null; invoiceLink?: string | null;
  docSentAt?: string | null; docReturnedAt?: string | null;
  // Trang Hóa đơn (kế toán nhập — Quản lý dự án chỉ tham chiếu)
  invoiceDate?: string | null; paymentMethod?: string | null; orderClosedAt?: string | null;
  invoiceYear?: number | null; invoiceCompany?: string | null; invoiceDesc?: string | null; invoiceNote?: string | null;
  // Ý kiến khách cho trang này (approved | rejected | null). Máy chủ cần trả kèm trong /quotes/projects —
  // thiếu thì các trang dưới coi như chưa có ý kiến (hành vi cũ). Xem trangKhachTuChoi ở lib/format.
  custStatus?: string | null;
  // Chia sheet thành hóa đơn (trang Hóa đơn đầu ra): cả báo giá null hết = chưa chia (mỗi sheet một hóa đơn).
  // invoiceGroup = số hóa đơn (1, 2…); invoiceHold = "later" (Để sau) | "skip" (Không xuất). Xem lib/hoaDonChia.
  invoiceGroup?: number | null; invoiceHold?: string | null;
};
export type ProjectQuote = {
  shortTitle?: string | null;
  id: number; title: string; status: string; vatPercent?: number; subtotal?: number; executionDate?: string | null;
  projectYear?: number | null;   // năm khách chốt (giờ VN) — bộ chọn năm ở trang Quản lý dự án
  quoteNumber?: string; projectCode?: string | null; projectVersion?: number | null; customerCode?: string | null; customerName?: string | null; customerDebtDays?: number | null; hnStatus?: string | null;
  company?: { shortName?: string; name?: string } | null; createdBy?: { displayName?: string } | null; sheets?: ProjectSheet[];
};

// Editor báo giá (increment 10).
export type EditorCompany = { id: number; name: string; shortName?: string; address?: string };
// layout.hasDetail = CÓ hiện trường Chi Tiết · reserveDetail chỉ là khe địa chỉ công thức cũ,
// không đồng nghĩa còn một cột Chi Tiết trên UI hay file Excel.
export type EditorTemplate = { id: number; code?: string; name: string; companyId?: number; layout?: { hasDays?: boolean; hasShifts?: boolean; hasDetail?: boolean; reserveDetail?: boolean; numberSubsections?: boolean } };
// PHẠM VI của "account phụ" trên MỘT báo giá. Ba khoá cuối trùng tên category của bảng nội bộ
// (QuoteSheet.extraTables[].category) — cố ý, để không phải giữ một bảng ánh xạ thứ hai.
export type QuoteScope = "main" | "hcm" | "hanoi" | "khach";
export const QUOTE_SCOPES: QuoteScope[] = ["main", "hcm", "hanoi", "khach"];
export const TEN_PHAM_VI: Record<QuoteScope, string> = { main: "Báo giá chính", hcm: "Chi phí HCM", hanoi: "Giá Hà Nội", khach: "Phí khách hàng" };
/** Quyền giao cho một thành viên = các vùng được sửa + "chot" (được bấm chốt cả báo giá — máy chủ: permissions.QUYEN_CHOT). */
export type QuyenThanhVien = QuoteScope | "chot";
export type QuoteMemberLite = { id: number; displayName?: string; username?: string; role?: string; active?: boolean; scopes?: QuyenThanhVien[] };

export type QuoteFull = {
  id: number; _new?: boolean; status: string; title?: string; shortTitle?: string | null; quoteNumber?: string; projectCode?: string | null; projectVersion?: number | null;
  companyId?: number; city?: string; quoteDate?: string; executionDate?: string | null; vatPercent?: number; discount?: number; showTotals?: boolean;
  greeting?: string; notes?: string; toCompany?: string; toContact?: string; toEmail?: string; toPhone?: string; toAddress?: string;
  fromContact?: string; fromTitle?: string; fromPhone?: string; fromAddress?: string; createdById?: number;
  members?: QuoteMemberLite[]; sheets?: unknown[]; hnTables?: unknown[]; hnRev?: string; hnStatus?: string | null; [k: string]: unknown;
};
export type QuoteVersion = { id: string; versionNo: number; total: number; createdAt: string; createdById?: number | null };

// ===== NHẬP file Excel (server: src/excelImport.ts) =====
// `formulas` ở dạng CANONICAL theo tên field ("={unitPrice:9}*2") — đổi sang chữ cột của lưới
// đang mở bằng lib/importApply.ts, nên nạp sang mẫu khác vẫn trỏ ĐÚNG ô.
export type ImportedItem = {
  kind: "item" | "sub" | "section" | "subsection" | "info";
  label?: string; name: string; detail?: string; unit?: string;
  quantity: number; quantityExact?: boolean; unitPrice: number; days?: number | null; shifts?: number | null; notes?: string; internalNote?: string;
  formulas?: Record<string, string>;
  row: number;            // hàng trong file Excel (để đối chiếu)
  warn?: string[];        // cảnh báo riêng dòng đó
};
export type ImportedSheet = {
  index: number; name: string; skipped?: string;
  headerRow?: number; firstRow?: number; lastRow?: number;
  columns?: Record<string, string>;              // field → chữ cột trong FILE
  templateCode?: string | null; templateName?: string | null; templateWhy?: string;
  hasDays: boolean; hasShifts?: boolean; numberSubs: boolean; groupSubtotal: boolean; showImages: boolean;
  items: ImportedItem[];
  totals?: { subtotal?: number | null; vatPercent?: number | null; vat?: number | null; discount?: number | null; total?: number | null };
  fromApp?: boolean;              // file do CHÍNH app xuất ra (có mã mẫu nhúng ở ô A1)
  warnings: string[];
  stats: { rows: number; items: number; sections: number; subsections: number; subs: number; infos: number; formulas: number; formulasDropped: number };
};
export type ImportResult = { sheets: ImportedSheet[]; warnings: string[] };

// Ý kiến khách theo TỪNG SHEET (khách chốt sheet này, chưa chốt sheet kia).
export type SheetDecision = {
  id: number; custStatus?: string | null; custStatusAt?: string | null; custNote?: string | null;
  custStatusBy?: { id: number; displayName: string } | null;
};
export type AssignableUser = { id: number; displayName: string; role?: string; title?: string | null; senderName?: string | null; coTheLamPhu?: boolean; /** Có quyền gửi / chốt báo giá (quote:send). Vắng = không rõ. */ coTheChot?: boolean };

// Phân quyền (Permissions — increment 4).
export type PermCatalog = {
  groups: { key: string; label: string; perms: { key: string; label: string; desc?: string }[] }[];
  editableRoles: string[];
  adminOnlyPermissions: string[]; // quyền chỉ-admin: ma trận khóa (cấp cho non-admin vô tác dụng)
  roles: { key: string; label: string; permissions: string[]; overridden?: boolean; editable?: boolean }[];
};

// Tổng quan / Analytics. overview trả counts/sums theo từng trạng thái trong KỲ → đủ dựng phễu
// + so sánh kỳ trước (gọi 2 lần). kpi.approvedAmount = ΣTotal của 'converted' (đã chốt).
export type OverviewResp = {
  period: { from: string; to: string };
  counts: Record<string, number>;   // số báo giá theo trạng thái (trong kỳ, đã phân quyền)
  sums: Record<string, number>;     // ΣTotal theo trạng thái (trong kỳ)
  kpi: { totalQuotes: number; approvedAmount: number; avgDealSize: number; conversionRate: number };
};
export type RevenuePoint = { d: string; amount: number; n: number };   // doanh số chốt theo ngày
export type TopSaleRow = { userId: number; user: { id: number; username: string; displayName: string } | null; amount: number; count: number };

// Tìm kiếm toàn cục đa thực thể (đã phân quyền ở server). KHÔNG có total báo giá ở đây (tránh lộ tiền).
export type SearchResp = {
  query: string;
  results: {
    quotes?: { id: number; quoteNumber?: string; projectCode?: string | null; title: string; toCompany?: string; status: string }[];
    customers?: { id: number; code: string; name: string; phone?: string | null; email?: string | null; status: string }[];
    products?: { id: number; sku: string; name: string; category?: string | null; basePrice: number; unit?: string | null }[];
  };
};

// `piiLoi` = số hồ sơ trong tập lọc có bản mã không giải mã được — lương của chúng KHÔNG nằm trong tổng
// (soát chéo files#1). Tuỳ chọn: máy chủ cũ không gửi trường này.
export type Summary = { salary: number; pit: number; taxableIncome: number; piiLoi?: number };
export type ListResult = {
  data: Personnel[];
  meta: { total: number; page: number; size: number; pageCount: number };
  summary: Summary;
  /** Số hồ sơ theo năm (mọi hồ sơ được thấy, không theo ô tìm / năm đang chọn). Tuỳ chọn: máy chủ cũ không gửi. */
  years?: { value: number; count: number }[];
};

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

// CHẾ ĐỘ XEM THỬ (sandbox): admin trải nghiệm app với quyền của 1 tài khoản. Mọi GHI bị chặn → KHÔNG đụng data thật.
let __preview = false;
export function setPreviewMode(on: boolean) { __preview = on; }
export function isPreviewMode() { return __preview; }

// ─── Mã chống giả mạo (CSRF) ────────────────────────────────────────────────
//
// Máy chủ đòi header X-CSRF-Token cho MỌI thao tác ghi được xác thực bằng phiên cookie (xem
// csrfGuard trong src/app.ts). Ở đây giữ một bản nhớ tạm và CHỦ ĐỘNG THỬ LẠI MỘT LẦN khi máy chủ
// báo mã thiếu/không hợp lệ.
//
// Vì sao phải có thử-lại chứ không chỉ lấy token một lần lúc khởi động:
//   • lúc deploy, người đang đăng nhập có phiên tạo TRƯỚC khi tính năng này tồn tại → chưa có bí mật;
//   • đăng nhập gọi session.regenerate() nên bí mật cũ bị bỏ, phải lấy lại;
//   • phiên hết hạn rồi đăng nhập lại ở tab khác cũng làm mã trong tay lỗi thời.
// Không có thử-lại thì cả ba tình huống trên đều hiện ra thành lỗi 403 khó hiểu giữa lúc làm việc.
let csrfToken: string | null = null;
let csrfInFlight: Promise<string | null> | null = null;

async function layCsrf(force = false): Promise<string | null> {
  if (csrfToken && !force) return csrfToken;
  if (csrfInFlight) return csrfInFlight;
  csrfInFlight = fetch("/api/csrf-token", { credentials: "include" })
    .then((r) => (r.ok ? r.json() : null))
    .then((b) => { csrfToken = b?.token ?? null; return csrfToken; })
    .catch(() => null)
    .finally(() => { csrfInFlight = null; });
  return csrfInFlight;
}

/** Đăng nhập/đăng xuất làm mới phiên → mã cũ hết giá trị. */
export function resetCsrfToken() { csrfToken = null; }

const CAN_GHI = (m: string) => m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
const LA_LOI_CSRF = (b: unknown) =>
  !!b && typeof b === "object" && typeof (b as { code?: unknown }).code === "string" &&
  ((b as { code: string }).code === "csrf_token_missing" || (b as { code: string }).code === "csrf_token_invalid");

/**
 * `im401`: lời gọi NỀN (không do người dùng bấm) — gặp 401 thì KHÔNG bắn "auth:expired".
 *
 * Nhịp tim presence chạy mỗi 30 giây (QuoteEditor.tsx). Không có cờ này thì một phiên hết hạn lúc
 * 3 giờ sáng, hay một lần khoá tài khoản, sẽ tự bắn sự kiện mất-phiên GIỮA LÚC người dùng đang gõ
 * báo giá — dù họ không hề thao tác gì. Người dùng chỉ cần biết mình mất phiên vào ĐÚNG lúc họ làm
 * một việc thật (bấm Lưu, mở trang), và lúc đó lớp phủ đăng nhập lại giữ nguyên dữ liệu cho họ.
 */
export type ReqOpts = RequestInit & { im401?: boolean };

/**
 * Thân phản hồi → JSON, KHÔNG BAO GIỜ ném.
 *
 * `JSON.parse` trần ở đây ném `SyntaxError` khi thân không phải JSON — và thân không phải JSON là
 * chuyện BÌNH THƯỜNG ở production: nginx/Coolify trả trang HTML cho 502/504/413, và trang bảo trì
 * cũng là HTML. Lỗi ném ra ở đúng dòng này nên nó nhảy qua HẾT phần xử lý phía sau: nhánh thử lại
 * mã CSRF (403), nhánh mất phiên (401), và cả việc dựng `ApiError` có `status`. Chỗ gọi chỉ bắt
 * `ex instanceof ApiError` nên người dùng nhận đúng một câu "Có lỗi xảy ra" cho mọi sự cố hạ tầng.
 *
 * Nay: parse hỏng → dựng một thân giả có khoá `error` tiếng Việt nói rõ đây là lỗi máy chủ/hạ tầng,
 * và mọi nhánh phía sau chạy tiếp bình thường.
 */
function docThan(t: string, r: Response): unknown {
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return { error: r.ok ? "Máy chủ trả dữ liệu không đọc được — thử lại sau ít phút." : `Máy chủ lỗi ${r.status} — thử lại sau ít phút.` };
  }
}

// LỆNH GHI ĐANG BAY. Dải "Có bản mới" (lib/phienBan.ts) chờ số này về 0 rồi mới tải lại trang, và
// không tự tải khi nó > 0: trang Hóa đơn lưu ô khi blur — chuyển tab vừa bắn lệnh PUT vừa kích hoạt
// lượt tự tải, tải lại trước khi PUT kịp đi là số vừa gõ mất im lặng (soát 2026-09-24). Nhịp tim NỀN
// (im401 — presence) không tính: nó chạy suốt và mất một nhịp không mất gì.
let lenhGhiDangBay = 0;
export const soLenhGhiDangBay = () => lenhGhiDangBay;

// PHIÊN ĐÃ MẤT — lớp phủ "Phiên đăng nhập đã hết" (App.tsx) đang mở. Lúc đó MỌI lời gọi người-dùng tới
// máy chủ chắc chắn 401, nên CHẶN NGAY TẠI TRÌNH DUYỆT, không gửi đi: đo được 2026-09-24 trên máy thử,
// trang Danh sách đứng sau lớp phủ bị kích dựng lại liên tục (nghi do tự dịch trang của trình duyệt) và
// mỗi lần gọi /api/quotes + thử lại — ~2 request/giây tới khi tải lại trang. Chặn ở đây thì kẻ kích là
// gì cũng không còn lượt gọi nào. VẪN để lọt: /auth/* (đăng nhập lại, dò phiên) và lời gọi NỀN im401
// (nhịp tim presence) — một nhịp tim thành công là bằng chứng phiên còn sống và tự đóng lớp phủ
// (401 muộn đua với lượt đăng nhập lại — xem chú thích "auth:ok" trong reqGoc).
let phienDaMat = false;
export const laPhienDaMat = () => phienDaMat;
const baoMatPhien = () => { phienDaMat = true; resetCsrfToken(); window.dispatchEvent(new Event("auth:expired")); };
const baoPhienSong = () => { phienDaMat = false; window.dispatchEvent(new Event("auth:ok")); };
/** Tab KHÁC vừa đăng nhập lại CÙNG người (lib/authSync.ts) → phiên chung đã sống lại: gỡ chặn ở tab này. */
export const phienSongLai = () => { phienDaMat = false; };
/**
 * 401 vì gõ SAI mật khẩu / mã xác nhận khi đang đăng nhập (máy chủ gắn `code: "xac_nhan_sai"` —
 * src/httpError.ts loiXacNhanSai): phiên vẫn sống, KHÔNG được bật lớp phủ hay chặn lời gọi (diễn tập
 * 2026-09-25: gõ sai mật khẩu lúc bật MFA / đổi mật khẩu là cả tab bị chặn tới khi đăng nhập lại).
 */
const laXacNhanSai = (b: unknown) => !!b && typeof b === "object" && (b as { code?: unknown }).code === "xac_nhan_sai";

async function req<T>(path: string, opts: ReqOpts = {}): Promise<T> {
  if (!CAN_GHI((opts.method || "GET").toUpperCase()) || opts.im401) return reqGoc<T>(path, opts);
  lenhGhiDangBay++;
  try { return await reqGoc<T>(path, opts); } finally { lenhGhiDangBay--; }
}

async function reqGoc<T>(path: string, opts: ReqOpts = {}): Promise<T> {
  const method = (opts.method || "GET").toUpperCase();
  // ĐĂNG XUẤT luôn đi thật: làm giả nó lúc xem thử là máy chủ KHÔNG huỷ phiên mà tab này vẫn phát
  // "đã đăng xuất" cho mọi tab khác (tải lại hết) — diễn tập 2026-09-25.
  if (__preview && method !== "GET" && method !== "HEAD" && path !== "/auth/logout") {
    // XEM THỬ (sandbox): KHÔNG gửi lên server → trả "thành công giả" để thao tác chạy mượt, lưu TẠM ở client,
    // KHÔNG đụng dữ liệu thật. Thoát xem thử là mất hết. Echo body + id giả cho UI hiển thị như đã lưu.
    window.dispatchEvent(new Event("preview:write"));
    let payload: Record<string, unknown> = {};
    try { payload = opts.body ? JSON.parse(opts.body as string) : {}; } catch { /* ignore */ }
    return { ok: true, id: 900000000 + Math.floor(Math.random() * 1e8), _preview: true, ...payload } as T;
  }
  if (phienDaMat && !opts.im401 && !path.startsWith("/auth/")) {
    throw new ApiError("Phiên đăng nhập đã hết — đăng nhập lại để tiếp tục.", 401, { error: "Phiên đăng nhập đã hết", chanTaiMay: true });
  }
  // Báo giá lớn (50 trang × vài trăm dòng) nặng vài MB mỗi lần Lưu. Gói JSON nén rất tốt (~10 lần)
  // nên với thân lớn thì nén trước khi gửi — mạng văn phòng chậm hay 4G đỡ hẳn, và không phải cứ
  // nâng trần mãi khi báo giá to dần. Thân nhỏ thì gửi thẳng, nén chỉ tổ tốn công.
  // Trình duyệt cũ không có CompressionStream → tự động gửi như cũ.
  let thanGui = opts.body;
  const headers: Record<string, string> = { "Content-Type": "application/json", ...((opts.headers as Record<string, string>) ?? {}) };
  if (typeof thanGui === "string" && thanGui.length > 256 * 1024 && typeof CompressionStream === "function") {
    try {
      const nen = new Response(new Blob([thanGui]).stream().pipeThrough(new CompressionStream("gzip")));
      thanGui = (await nen.arrayBuffer()) as unknown as BodyInit;
      headers["Content-Encoding"] = "gzip";
    } catch { /* nén hỏng → gửi nguyên văn, không để mất dữ liệu */ }
  }
  const goi = async (token: string | null) => {
    const h = { ...headers };
    if (token) h["X-CSRF-Token"] = token;
    const r = await fetch("/api" + path, { credentials: "include", ...opts, headers: h, body: thanGui });
    const t = await r.text();
    return { r, body: docThan(t, r) };
  };

  let { r: res, body } = await goi(CAN_GHI(method) ? await layCsrf() : null);

  // 403 vì mã CSRF → lấy mã MỚI và thử lại ĐÚNG MỘT LẦN. Xem giải thích ở layCsrf().
  if (res.status === 403 && CAN_GHI(method) && LA_LOI_CSRF(body)) {
    ({ r: res, body } = await goi(await layCsrf(true)));
  }

  if (!res.ok) {
    // Mất phiên giữa chừng → báo App mở LỚP PHỦ đăng nhập lại (App lắng nghe "auth:expired").
    // Lời gọi nền (im401) chỉ dọn mã CSRF rồi im — xem chú thích ở ReqOpts.
    if (res.status === 401 && !laXacNhanSai(body)) { if (opts.im401) resetCsrfToken(); else baoMatPhien(); }
    const msg = (body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : null) ?? `Lỗi ${res.status}`;
    throw new ApiError(msg, res.status, body);
  }
  // Bất kỳ lời gọi nào THÀNH CÔNG là bằng chứng phiên vẫn sống → báo App đóng lớp phủ nếu đang mở.
  //
  // VÌ SAO CẦN: hai request gần như đồng thời có thể ĐUA NHAU quanh một lượt đăng nhập lại. Một
  // request NỀN bắn đi lúc phiên cũ sắp chết có thể về 401 SAU KHI request đăng nhập lại đã thành
  // công (đã đổi cookie phiên) — tự nhiên do độ trễ mạng, không phải lỗi logic ở đâu cả. 401 muộn
  // đó chạy `auth:expired` như bình thường, bật lại đúng lớp phủ mà người dùng vừa đóng bằng cách
  // đăng nhập lại — họ thấy "Phiên đăng nhập đã hết" ngay sau khi vừa đăng nhập thành công.
  //
  // Đăng nhập TỰ NÓ cũng là một lời gọi thành công nên sự kiện này bắn cả ở đó — khỏi cần gọi hai
  // nơi. Cho phép cả lời gọi NỀN (`im401`) bắn sự kiện này: một nhịp tim presence thành công cũng
  // là bằng chứng hợp lệ, dù 401 của chính nó bị im lặng.
  baoPhienSong();
  return body as T;
}

/**
 * Gửi FILE (multipart). KHÔNG tự đặt Content-Type — trình duyệt phải tự thêm boundary.
 * Không đi qua chặn "xem thử" như `req` vì endpoint nhập Excel CHỈ ĐỌC file, không ghi DB.
 */
async function reqForm<T>(path: string, form: FormData): Promise<T> {
  if (phienDaMat) throw new ApiError("Phiên đăng nhập đã hết — đăng nhập lại để tiếp tục.", 401, { error: "Phiên đăng nhập đã hết", chanTaiMay: true });
  const goi = async (token: string | null) => {
    // KHÔNG đặt Content-Type — trình duyệt phải tự thêm boundary. Chỉ thêm header CSRF.
    const headers: Record<string, string> = {};
    if (token) headers["X-CSRF-Token"] = token;
    const r = await fetch("/api" + path, { method: "POST", credentials: "include", headers, body: form });
    const t = await r.text();
    return { r, body: docThan(t, r) };
  };
  let { r: res, body } = await goi(await layCsrf());
  if (res.status === 403 && LA_LOI_CSRF(body)) ({ r: res, body } = await goi(await layCsrf(true)));
  if (!res.ok) {
    if (res.status === 401 && !laXacNhanSai(body)) baoMatPhien();
    const msg = (body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : null) ?? `Lỗi ${res.status}`;
    throw new ApiError(msg, res.status, body);
  }
  baoPhienSong(); // xem chú thích ở req() — cùng lý do, cùng cơ chế
  return body as T;
}

// Ghép ?from=&to=(&extra) từ các tham số ISO không bắt buộc — dùng cho mọi endpoint analytics theo kỳ.
function periodQS(from?: string, to?: string, extra?: Record<string, string>): string {
  const sp = new URLSearchParams(extra);
  if (from) sp.set("from", from);
  if (to) sp.set("to", to);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const api = {
  // `opts` để chỗ gọi truyền `im401` được. LẦN DÒ LÚC KHỞI ĐỘNG (App.tsx) PHẢI truyền cờ đó: mở
  // app khi chưa đăng nhập thì 401 ở đây là chuyện BÌNH THƯỜNG, không phải "mất phiên giữa chừng".
  // Mặc định (gọi `api.me()` trần) vẫn bắn "auth:expired" như cũ — đó là đường người dùng chủ động
  // kiểm tra phiên, và web/src/lib/api401.test.ts chốt đúng hành vi đó.
  me: (opts?: ReqOpts) => req<Me>("/auth/me", opts),
  // resetCsrfToken() SAU khi đổi phiên: server gọi session.regenerate() nên bí mật CSRF cũ chết theo.
  // Chú thích ở resetCsrfToken khẳng định điều này từ đầu nhưng KHÔNG chỗ nào gọi — mã cũ nằm lại
  // trong biến module, lần GHI kế tiếp ăn 403 rồi mới lấy mã mới và thử lại. Đường thử-lại đó cứu
  // được tính đúng đắn, nhưng nó gửi LẠI nguyên thân request: ngay sau khi đăng nhập lại qua lớp
  // phủ mất-phiên, việc đầu tiên người dùng làm thường là bấm Lưu một báo giá vài MB — tức tải lên
  // hai lần trên mạng văn phòng chậm. Dọn mã ngay tại chỗ đổi phiên thì không tốn vòng nào.
  login: async (username: string, password: string, mfaToken?: string) => {
    const m = await req<Me>("/auth/login", { method: "POST", body: JSON.stringify({ username, password, ...(mfaToken ? { mfaToken } : {}) }) });
    resetCsrfToken();
    return m;
  },
  logout: async () => { const r = await req("/auth/logout", { method: "POST" }); resetCsrfToken(); return r; },
  forgotPassword: (email: string) => req<unknown>("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),
  // `datLaiMatKhau` phân biệt hai công dụng của CÙNG một đường: tài khoản CHƯA kích hoạt = nhận lời
  // mời lần đầu (phải khai hồ sơ), tài khoản ĐÃ kích hoạt = quên mật khẩu (chỉ đổi mật khẩu).
  getInvite: (token: string) => req<{ email: string; displayName?: string; datLaiMatKhau?: boolean }>(`/auth/invite/${encodeURIComponent(token)}`),
  // `mfaToken` TUỲ CHỌN: đường này kiêm luôn "đặt lại mật khẩu", và tài khoản đã bật MFA phải trình
  // mã thứ hai ở đây (server trả 401 { error, mfaRequired: true } — đúng hình dạng của /login).
  // Không có tham số này thì người bật MFA mà quên mật khẩu KHÔNG còn đường phục hồi nào.
  acceptInvite: async (data: { token: string; displayName?: string; senderName?: string; phone?: string; title?: string; password: string; mfaToken?: string }) => {
    const m = await req<Me>("/auth/accept-invite", { method: "POST", body: JSON.stringify(data) });
    resetCsrfToken();   // kích hoạt lời mời cũng đăng nhập luôn → phiên mới, mã cũ chết
    return m;
  },
  searchQuotes: (q: string) => req<{ results: { quotes?: { id: number; quoteNumber?: string; projectCode?: string | null; title: string; status: string }[] } }>(`/search?q=${encodeURIComponent(q)}&types=quote&limit=8`),
  listPersonnel: (q = "", page = 1, size = 50, sort = "createdAt", order: "asc" | "desc" = "desc", year = "") =>
    req<ListResult>(`/personnel?${new URLSearchParams({ q, page: String(page), size: String(size), sort, order, ...(year ? { year } : {}) })}`),
  createPersonnel: (data: Record<string, unknown>) => req<Personnel>("/personnel", { method: "POST", body: JSON.stringify(data) }),
  updatePersonnel: (id: number, data: Record<string, unknown>) => req<Personnel>(`/personnel/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deletePersonnel: (id: number) => req<{ ok: boolean }>(`/personnel/${id}`, { method: "DELETE" }),
  // Kế toán đánh dấu đã/chưa thanh toán (lưu ngày) + ẢNH chứng từ (base64 data URL, tùy chọn).
  markPayment: (id: number, paid: boolean, paymentProof?: string) =>
    req<Personnel>(`/personnel/${id}/payment`, { method: "POST", body: JSON.stringify({ paid, ...(paymentProof ? { paymentProof } : {}) }) }),
  // Admin xác nhận đã/chưa ký (lưu ngày)
  markConfirm: (id: number, confirmed: boolean) => req<Personnel>(`/personnel/${id}/confirm`, { method: "POST", body: JSON.stringify({ confirmed }) }),
  // Sửa-tại-chỗ 1 cột theo QUYỀN (mỗi cái 1 endpoint gác đúng role).
  setTeamNote: (id: number, value: string | null) => req<Personnel>(`/personnel/${id}/team-note`, { method: "POST", body: JSON.stringify({ value }) }),
  setAccountingNote: (id: number, value: string | null) => req<Personnel>(`/personnel/${id}/accounting-note`, { method: "POST", body: JSON.stringify({ value }) }),
  setPersonnelNote: (id: number, value: string | null) => req<Personnel>(`/personnel/${id}/note`, { method: "POST", body: JSON.stringify({ value }) }),
  getPaymentProof: (id: number) => req<{ paymentProof: string }>(`/personnel/${id}/payment-proof`),
  hdnsCho: () => req<{ data: HangHdns[]; truncated: boolean }>("/personnel/hdns-cho"),
  // Danh bạ nhân sự
  listEmployees: (q = "", page = 1, size = 50, sort = "fullName", order: "asc" | "desc" = "asc") =>
    req<EmployeeListResult>(`/employees?${new URLSearchParams({ q, page: String(page), size: String(size), sort, order })}`),
  createEmployee: (data: Record<string, unknown>) => req<Employee>("/employees", { method: "POST", body: JSON.stringify(data) }),
  updateEmployee: (id: number, data: Record<string, unknown>) => req<Employee>(`/employees/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteEmployee: (id: number) => req<{ ok: boolean }>(`/employees/${id}`, { method: "DELETE" }),
  // Dự án đã chốt (của mình) — để chọn khi tạo hồ sơ Nhân sự
  listProjects: (q = "") => req<{ data: Project[] }>(`/personnel/projects?${new URLSearchParams({ q })}`),
  // Khách hàng (admin → React, increment 1). Server tự cô lập theo ownerId.
  listCustomers: (q = "", page = 1, size = 20, sort = "createdAt", order: "asc" | "desc" = "desc") =>
    req<CustomerListResult>(`/customers?${new URLSearchParams({ q, page: String(page), size: String(size), sort, order })}`),
  getCustomer: (id: number) => req<Customer>(`/customers/${id}`),
  createCustomer: (data: { name: string; code?: string; debtDays?: number | null }) => req<Customer>("/customers", { method: "POST", body: JSON.stringify(data) }),
  updateCustomer: (id: number, data: { name: string; debtDays?: number | null }) => req<Customer>(`/customers/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteCustomer: (id: number) => req<{ ok: boolean }>(`/customers/${id}`, { method: "DELETE" }),
  // Danh mục kích thước theo rạp (nguồn gợi ý hạng mục khi tạo báo giá).
  // full=1 → kèm luôn hạng mục của từng rạp (trang quản lý tải 1 lần rồi lọc tại client).
  listVenues: (q = "", full = false) =>
    req<{ data: (Venue & { items?: VenueItemRow[] })[] }>(`/venues?${new URLSearchParams(full ? { q, full: "1" } : { q })}`),
  listVenueTags: () => req<{ data: { tag: string; count: number }[] }>("/venues/tags"),
  bulkVenueTags: (venueIds: number[], add: string[], remove: string[]) =>
    req<{ ok: boolean; updated: number }>("/venues/tags/bulk", { method: "POST", body: JSON.stringify({ venueIds, add, remove }) }),
  getVenue: (id: number) => req<Venue & { items: VenueItemRow[] }>(`/venues/${id}`),
  createVenue: (data: VenueInput) => req<Venue>("/venues", { method: "POST", body: JSON.stringify(data) }),
  updateVenue: (id: number, data: VenueInput) => req<Venue>(`/venues/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteVenue: (id: number) => req<{ ok: boolean; removedItems: number }>(`/venues/${id}`, { method: "DELETE" }),
  mergeVenue: (id: number, intoId: number) =>
    req<{ ok: boolean; movedItems: number; removedDuplicates: number; into: { id: number; name: string } }>(`/venues/${id}/merge`, { method: "POST", body: JSON.stringify({ intoId }) }),
  createVenueItem: (venueId: number, data: VenueItemInput) => req<VenueItemRow>(`/venues/${venueId}/items`, { method: "POST", body: JSON.stringify(data) }),
  updateVenueItem: (itemId: number, data: VenueItemInput) => req<VenueItemRow>(`/venues/items/${itemId}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteVenueItem: (itemId: number) => req<{ ok: boolean }>(`/venues/items/${itemId}`, { method: "DELETE" }),
  // Quản lý nhân viên (increment 2) — gate user:manage (Shell nav đã lọc).
  listUsers: () => req<User[]>("/users"),
  inviteUser: (data: { email: string; displayName: string; role: string; projectCode: string | null; senderName?: string; permissions?: string[] }) =>
    req<InviteResult>("/users/invite", { method: "POST", body: JSON.stringify(data) }),
  resendInvite: (id: number) => req<{ inviteUrl: string; emailSent: boolean; emailSkipped?: boolean; emailError?: string | null }>(`/users/${id}/resend-invite`, { method: "POST" }),
  /* Gỡ xác thực hai bước của MỘT người. Endpoint đã có từ trước nhưng KHÔNG hàm client nào gọi,
     nên giao diện không có nút — nhân viên mất điện thoại hoặc xoá app Authenticator là KHÔNG
     đăng nhập được nữa, và admin phải gọi API bằng tay hoặc sửa thẳng CSDL. */
  resetMfa: (id: number) => req<{ ok: true }>(`/users/${id}/mfa-reset`, { method: "POST" }),
  updateUser: (id: number, data: Record<string, unknown>) => req<User>(`/users/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteUser: (id: number) => req<{ ok: boolean }>(`/users/${id}`, { method: "DELETE" }),
  // Nhật ký hoạt động (increment 3) — gate audit:view (Shell nav + server).
  listAudit: (p: { action?: string; resource?: string; from?: string; to?: string; page?: number; size?: number }) => {
    const sp = new URLSearchParams();
    if (p.action) sp.set("action", p.action);
    if (p.resource) sp.set("resource", p.resource);
    if (p.from) sp.set("from", p.from);
    if (p.to) sp.set("to", p.to);
    sp.set("page", String(p.page ?? 1));
    sp.set("size", String(p.size ?? 50));
    return req<AuditListResult>(`/audit?${sp}`);
  },
  // Phân quyền (increment 4) — gate user:manage.
  permissionsCatalog: () => req<PermCatalog>("/permissions/catalog"),
  // Phân quyền động: đặt/đặt-lại quyền cho 1 vai trò (admin only; 'admin' không sửa được).
  setRolePermissions: (role: string, permissions: string[]) =>
    req<{ role: string; permissions: string[]; overridden: boolean }>(`/permissions/roles/${encodeURIComponent(role)}`, { method: "PUT", body: JSON.stringify({ permissions }) }),
  resetRolePermissions: (role: string) =>
    req<{ role: string; permissions: string[]; overridden: boolean }>(`/permissions/roles/${encodeURIComponent(role)}`, { method: "DELETE" }),
  // Tài khoản (Profile — increment 5).
  updateProfile: (data: { displayName: string; senderName: string; phone: string; title: string }) =>
    req<Me>("/auth/profile", { method: "POST", body: JSON.stringify(data) }),
  changePassword: (oldPassword: string, newPassword: string) =>
    req<unknown>("/auth/change-password", { method: "POST", body: JSON.stringify({ oldPassword, newPassword }) }),
  mfaSetup: () => req<{ qr: string; secret: string }>("/mfa/setup", { method: "POST" }),
  mfaEnable: (data: { secret: string; token: string; password: string }) =>
    req<{ backupCodes: string[] }>("/mfa/enable", { method: "POST", body: JSON.stringify(data) }),
  mfaDisable: (data: { password: string; token: string }) =>
    req<unknown>("/mfa/disable", { method: "POST", body: JSON.stringify(data) }),
  // Tổng quan / Analytics (increment 7) — đều nhận from/to (ISO) theo kỳ đã chọn.
  analyticsOverview: (from?: string, to?: string) => req<OverviewResp>(`/analytics/overview${periodQS(from, to)}`),
  analyticsFunnel: (from?: string, to?: string) => req<{ data: { status: string; count: number }[] }>(`/analytics/funnel${periodQS(from, to)}`),
  analyticsRevenueByDay: (from?: string, to?: string) => req<{ data: RevenuePoint[] }>(`/analytics/revenue-by-day${periodQS(from, to)}`),
  analyticsTopSales: (limit = 10, from?: string, to?: string) => req<{ data: TopSaleRow[] }>(`/analytics/top-sales${periodQS(from, to, { limit: String(limit) })}`),
  // Tìm kiếm toàn cục đa thực thể (báo giá + khách hàng + …) — KHÔNG dấu, đã phân quyền ở server.
  search: (q: string, types = "quote,customer", limit = 6) =>
    req<SearchResp>(`/search?${new URLSearchParams({ q, types, limit: String(limit) })}`),
  // Danh sách báo giá (increment 8).
  listQuotes: (p: ListQuotesParams) => {
    const sp = new URLSearchParams();
    for (const k of ["q", "status", "companyId", "creator", "from", "to", "minTotal", "maxTotal", "note", "noteColor"] as const) if (p[k]) sp.set(k, p[k]!);
    sp.set("sort", p.sort || "createdAt"); sp.set("order", p.order || "desc");
    sp.set("page", String(p.page ?? 1)); sp.set("size", String(p.size ?? 20));
    return req<QuoteListResult>(`/quotes?${sp}`);
  },
  // Số đếm cho bộ lọc — cùng bộ lọc với danh sách, không phân trang/sắp xếp. View lược (account HN / xem nội bộ) bị 403.
  quoteFacets: (p: Omit<ListQuotesParams, "sort" | "order" | "page" | "size">) => {
    const sp = new URLSearchParams();
    for (const k of ["q", "status", "companyId", "creator", "from", "to", "minTotal", "maxTotal", "note", "noteColor"] as const) if (p[k]) sp.set(k, p[k]!);
    return req<QuoteFacets>(`/quotes/facets?${sp}`);
  },
  duplicateQuote: (id: number, sameProject = false) =>
    req<QuoteRow>(`/quotes/${id}/duplicate`, { method: "POST", body: JSON.stringify(sameProject ? { sameProject: true } : {}) }),
  deleteQuote: (id: number) => req<{ ok: boolean }>(`/quotes/${id}`, { method: "DELETE" }),
  // Ghi chú + màu ở dòng danh sách. Trường vắng = giữ nguyên; `color: null` gỡ màu; `note: ""` xoá chữ.
  setQuoteListNote: (id: number, body: { note?: string; color?: MauGhiChu | null }) =>
    req<{ quoteId: number; note: string; color: MauGhiChu | null; updatedByName: string | null; updatedAt: string | null }>(`/quotes/${id}/list-note`, { method: "PUT", body: JSON.stringify(body) }),
  // Quản lý dự án (increment 9) — báo giá đã chốt + theo dõi hoá đơn/ký.
  quoteProjects: () => req<{ data: ProjectQuote[] }>("/quotes/projects"),
  // Hóa đơn ĐẦU VÀO — hàng bảng nội bộ đã duyệt (quyền invoice:page).
  inputInvoices: () => req<InputInvoicesResp>("/quotes/input-invoices"),
  // Khoản chi của một hàng (kế toán): tích ĐÃ CHI + ảnh (invoice:input:pay), Ngày HĐ + ghi chú (invoice:edit).
  // Định vị bằng (báo giá, phía, rid) — rid do client giữ nguyên văn nên phải encodeURIComponent.
  ghiKhoanChi: (quoteId: number, side: PhiaKhoanChi, rid: string, body: ThanKhoanChi) =>
    req<{ row: KhoanChiDto }>(`/quotes/input-invoices/${quoteId}/${side}/${encodeURIComponent(rid)}`, { method: "PUT", body: JSON.stringify(body) }),
  // Người duyệt thanh toán (invoice:input:approve) đồng ý / không / rút lại, nhiều lệnh một lượt; lệnh hỏng trả ở `loi`.
  duyetChi: (body: { quyet: QuyetDinhChi; lyDo?: string | null; choVuot?: boolean; khoan: LenhDuyet[] }) =>
    req<{ ok: KhoanChiDto[]; loi: { key: string; lanId: string; message: string }[] }>("/quotes/input-invoices/duyet-chi", { method: "PUT", body: JSON.stringify(body) }),
  // Ảnh ủy nhiệm chi / hóa đơn VAT theo yêu cầu (invoice:input:pay). `proofId` mở một tệp cũ đã rút vào lịch sử; vắng thì
  // bản HIỆN TẠI của `loai`.
  anhKhoanChi: (quoteId: number, side: PhiaKhoanChi, rid: string, proofId?: number, loai: "chi" | "vat" = "chi") =>
    req<{ paidProof: string | null; proofId: number | null; retiredAt: string | null; nguon: "bang" | "json-cu"; loai?: "chi" | "vat"; mime?: string | null }>(
      `/quotes/input-invoices/${quoteId}/${side}/${encodeURIComponent(rid)}/proof${proofId != null ? `?proofId=${proofId}` : loai === "vat" ? "?loai=vat" : ""}`),
  // Chứng từ HIỆN TẠI của một hàng, xem TỪ BẢNG NỘI BỘ (người đang xem hàng đó) — chỉ xem, có nhật ký.
  chungTuNoiBo: (quoteId: number, side: PhiaKhoanChi, rid: string, loai: "chi" | "vat") =>
    req<ChungTuNoiBo>(`/quotes/${quoteId}/khoan-chi/${side}/${encodeURIComponent(rid)}/anh?loai=${loai}`),
  updateSheetInvoice: (sheetId: number, field: string, val: string | null) =>
    req<unknown>(`/quotes/sheets/${sheetId}/invoice`, { method: "PUT", body: JSON.stringify({ [field]: val }) }),
  // Ô TÍCH chứng từ gửi đi / trả về: chỉ gửi đã tích hay chưa — MÁY CHỦ đóng dấu thời điểm và trả lại (null khi bỏ tích).
  tichChungTu: (sheetId: number, o: "docSent" | "docReturned", tich: boolean) =>
    req<{ docSentAt: string | null; docReturnedAt: string | null }>(`/quotes/sheets/${sheetId}/invoice`, { method: "PUT", body: JSON.stringify({ [o]: tich }) }),
  // Chia sheet thành hóa đơn (kế toán, invoice:edit): liệt kê ĐỦ sheet của báo giá; mọi phần tử {group:null, hold:null} = bỏ chia.
  chiaHoaDon: (quoteId: number, sheets: { sheetId: number; group: number | null; hold: "later" | "skip" | null }[]) =>
    req<{ sheets: { sheetId: number; group: number | null; hold: string | null }[] }>(`/quotes/${quoteId}/invoice-split`, { method: "PUT", body: JSON.stringify({ sheets }) }),
  // Làm lại hóa đơn: gỡ số HĐ + ngày + link khỏi mọi sheet của hóa đơn chứa `sheetId` (giữ ngày thu tiền).
  lamLaiHoaDon: (quoteId: number, sheetId: number) =>
    req<{ sheetIds: number[]; invoiceNo: string[] }>(`/quotes/${quoteId}/invoice-redo`, { method: "POST", body: JSON.stringify({ sheetId }) }),
  signSheet: (sheetId: number, signed: boolean) =>
    req<unknown>(`/quotes/sheets/${sheetId}/sign`, { method: "POST", body: JSON.stringify({ signed }) }),
  // (markExtraPay / getExtraProof / markHnPay / getHnProof ĐÃ GỠ 2026-10-06 cùng bốn route /pay · /proof theo báo giá:
  // tích đã chi + ảnh chứng từ nay ở trang Hóa đơn đầu vào — ghiKhoanChi / anhKhoanChi ở trên.)
  // Thông báo (increment 6).
  listNotifications: () => req<{ data: Notif[] }>("/notifications?size=50"),
  markNotifRead: (id: number) => req<unknown>(`/notifications/${id}/read`, { method: "POST" }),
  markAllNotifsRead: () => req<unknown>("/notifications/read-all", { method: "POST" }),
  unreadCount: () => req<{ count: number }>("/notifications/unread-count").catch(() => ({ count: 0 })),
  // Editor báo giá (increment 10) — catalog + CRUD + chuyển trạng thái + phiên bản + thành viên.
  metaCompanies: () => req<EditorCompany[]>("/meta/companies"),
  metaTemplates: () => req<EditorTemplate[]>("/meta/templates"),
  getQuote: (id: number) => req<QuoteFull>(`/quotes/${id}`),
  /** ĐÃ CHI từng hàng bảng nội bộ (chỉ xem) — cột "Thanh toán" ở màn soạn / Account HN / màn chỉ-xem nội bộ. */
  quoteDaChi: (id: number) => req<DaChiBaoGiaResp>(`/quotes/${id}/khoan-chi`),
  createQuote: (payload: unknown) => req<QuoteFull>("/quotes", { method: "POST", body: JSON.stringify(payload) }),
  updateQuote: (id: number, payload: unknown) => req<QuoteFull>(`/quotes/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  // Presence: báo editor đang mở/heartbeat/đóng 1 báo giá → trả danh sách người đang sửa (gồm cả mình).
  // im401: nhịp tim nền, KHÔNG được tự kéo lớp phủ mất-phiên lên giữa lúc người dùng đang gõ.
  presence: (quoteId: number, action: "open" | "heartbeat" | "close") =>
    req<{ editing: { id: number; name: string }[] }>("/stream/presence", { method: "POST", body: JSON.stringify({ quoteId, action }), im401: true }),
  // `invoiceSplit` (tuỳ chọn): phép chia sheet → hóa đơn chọn trong hộp chốt — máy chủ áp CÙNG transaction với việc chốt.
  markConverted: (id: number, invoiceSplit?: { sheetId: number; group: number | null; hold: "later" | "skip" | null }[]) =>
    req<QuoteFull>(`/quotes/${id}/mark-converted`, invoiceSplit ? { method: "POST", body: JSON.stringify({ invoiceSplit }) } : { method: "POST" }),
  markLost: (id: number, reason: string) => req<QuoteFull>(`/quotes/${id}/mark-lost`, { method: "POST", body: JSON.stringify({ reason }) }),
  // NHẬP file Excel: server chỉ ĐỌC file rồi trả dữ liệu lưới để xem trước — không ghi gì.
  // Ghi thật vẫn đi qua Lưu báo giá (updateQuote) như thường.
  importExcel: (file: File, quoteId?: number) => {
    const form = new FormData();
    form.append("file", file);
    if (quoteId) form.append("quoteId", String(quoteId));
    return reqForm<ImportResult>("/quotes/import-excel", form);
  },
  // Khách duyệt / không duyệt TỪNG SHEET ("" = gỡ đánh dấu).
  sheetCustomerDecision: (sheetId: number, status: "approved" | "rejected" | "", note?: string) =>
    req<SheetDecision>(`/quotes/sheets/${sheetId}/customer-decision`, { method: "POST", body: JSON.stringify({ status, note }) }),
  quoteVersions: (id: number) => req<{ data: QuoteVersion[] }>(`/quotes/${id}/versions`),

  // ── XUẤT NỀN ────────────────────────────────────────────────────────────────
  // Đường xuất ĐỒNG BỘ (/api/export/:id.xlsx) từ chối từ MAX_EXPORT_ITEMS dòng và trả 413. Hai
  // route dưới đây là lối thoát: xếp việc vào hàng đợi rồi hỏi kết quả. Backend đã có từ trước
  // (src/routes/jobs.routes.ts) nhưng KHÔNG client nào gọi — người dùng lưu được báo giá 60.000
  // dòng rồi mới phát hiện không tải về được. Xem web/src/lib/exportQuote.ts để biết luồng.
  exportAsync: (quoteId: number, format: "xlsx" | "pdf") =>
    req<{ jobId: string; queue: string; format: string }>(`/quotes/${quoteId}/export`, {
      method: "POST", body: JSON.stringify({ format }),
    }),
  jobStatus: (queue: string, id: string) =>
    req<{
      id: string; state: string; progress: unknown;
      returnvalue: { url?: string; key?: string; size?: number; filename?: string } | null;
      failedReason: string | null;
    }>(`/jobs/${encodeURIComponent(queue)}/${encodeURIComponent(id)}`),
  versionDiff: (id: number, a: number, b: number) => req<{ from: number; to: number; changes: { key: string; before: unknown; after: unknown }[] }>(`/quotes/${id}/versions/${a}/diff/${b}`),
  assignableUsers: () => req<{ data: AssignableUser[] }>("/quotes/assignable-users"),
  // Gửi CẢ HAI khoá: `members` (có phạm vi) cho server mới, `memberIds` để server cũ — hoặc một
  // bản triển khai đang chạy song song — vẫn hiểu được danh sách người.
  setMembers: (id: number, members: { userId: number; scopes: QuyenThanhVien[] }[]) =>
    req<{ members: QuoteMemberLite[] }>(`/quotes/${id}/members`, { method: "PUT", body: JSON.stringify({ members, memberIds: members.map((m) => m.userId) }) }),
  // Luồng HN (giao/duyệt phần Hà Nội cho Account HN) — increment 10 stage 5.
  hnAccounts: () => req<{ data: { id: number; displayName?: string; username?: string }[] }>("/quotes/hn/accounts"),
  hnAssign: (id: number, accountId: number) => req<unknown>(`/quotes/${id}/hn/assign`, { method: "POST", body: JSON.stringify({ accountId }) }),
  /** Duyệt / trả / bỏ duyệt hàng Hà Nội (2026-10-06 — theo HÀNG). `rids` vắng = mọi hàng đang chờ (bỏ duyệt bắt buộc chọn). */
  hnReview: (id: number, decision: "approve" | "reject" | "unapprove", note?: string, rids?: string[]) => req<unknown>(`/quotes/${id}/hn/review`, { method: "POST", body: JSON.stringify({ decision, note, ...(rids?.length ? { rids } : {}) }) }),
  // Bảng HN nay PHẲNG (cấp báo giá) + mốc khoá lạc quan thay cho phép suy đoán "trang đã chết".
  //
  // `baseHnRev` là mốc THẬT: chuỗi ĐỤC lấy nguyên từ GET rồi gửi trả, chỉ đổi khi BẢNG HÀ NỘI
  // đổi. `baseUpdatedAt` đổi mỗi lần CHỦ báo giá lưu bất cứ thứ gì, nên nếu chốt 409 bằng nó thì
  // chủ bấm Lưu một cái là account HN mất trắng phần vừa gõ (màn đó không có bản nháp cục bộ).
  // Vẫn gửi kèm `baseUpdatedAt` để máy chủ CHƯA vá còn mốc mà dùng.
  saveHn: (id: number, hnTables: unknown[], baseUpdatedAt?: string, baseHnRev?: string) =>
    req<unknown>(`/quotes/${id}/hn`, { method: "PUT", body: JSON.stringify({
      hnTables,
      ...(baseUpdatedAt ? { baseUpdatedAt } : {}),
      ...(baseHnRev ? { baseHnRev } : {}),
    }) }),
  /** Account HN gửi duyệt — `rids` = đúng các hàng đó; vắng = mọi hàng đang làm / bị trả. */
  submitHn: (id: number, rids?: string[]) => req<unknown>(`/quotes/${id}/hn/submit`, { method: "POST", body: JSON.stringify(rids?.length ? { rids } : {}) }),
};
