import { Fragment, useEffect, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { api, ApiError, type AuditEntry } from "../lib/api";
import { dash, fmtDateTime } from "../lib/format";
import { useIsMobile } from "../lib/ui";
import { useTrangAnToan } from "../lib/phienBan";
import { GOI_Y_XOA_LOC } from "../lib/locDanhSach";

// Port "Nhật ký hoạt động" (renderAuditLog) — bê ĐẦY ĐỦ: lọc theo Hoạt động/Đối tượng/Khoảng
// ngày (Từ–Đến) + Xóa bộ lọc + phân trang + nhãn tiếng Việt + skeleton/empty/error. Read-only.
// Bảo mật: gate audit:view (Shell nav + /api/audit server).
// Phải phủ ĐỦ mọi mã `audit(req, "…")` mà máy chủ ghi: ô lọc "Hoạt động" là <select> dựng THUẦN từ
// bảng này (không có ô nhập tự do), nên mã thiếu ở đây = admin không có cách nào lọc ra, và cột
// Hoạt động hiện mã thô thay vì tiếng Việt (actionLabel fallback về chính `a`).
// Danh sách này trôi khỏi máy chủ một cách im lặng (thêm audit() ở src/ không làm hỏng build web/),
// nên có test khoá hai chiều: web/src/pages/w2-auditActionCoverage.test.ts — nó đọc src/ bằng
// import.meta.glob + Audit.tsx bằng ?raw rồi so, thiếu HOẶC thừa một mã đều đỏ.
// Nhóm sẵn để dropdown render <optgroup> (dò trong 82 mã — số đếm lúc viết); ACTION_LABEL phẳng suy ra từ đây (1 nguồn).
const ACTION_GROUPS: [string, [string, string][]][] = [
  ["Báo giá", [
    ["quote.create", "Tạo báo giá"], ["quote.update", "Sửa báo giá"], ["quote.delete", "Xóa báo giá"],
    ["quote.convert", "Chốt báo giá (thắng)"], ["quote.lost", "Đánh dấu không chốt"], ["quote.duplicate", "Nhân bản báo giá"],
    ["quote.reopened", "Mở lại để sửa"], ["quote.export", "Xuất Excel báo giá"], ["quote.export.pdf", "Xuất PDF báo giá"], ["quote.export.hn", "Xuất Excel phần Hà Nội"],
    ["quote.invoice", "Cập nhật hóa đơn / thanh toán"], ["quote.invoice.split", "Chia sheet thành hóa đơn"],
    ["quote.invoice.redo", "Làm lại hóa đơn (gỡ số HĐ)"], ["quote.members.update", "Cập nhật thành viên phụ trách"],
    ["quote.hn.save", "Lưu phần Hà Nội"], ["quote.hn.assign", "Giao phần Hà Nội"], ["quote.hn.submit", "Gửi duyệt phần Hà Nội"], ["quote.hn.review", "Duyệt / trả phần Hà Nội"],
    ["quote.import.preview", "Xem trước nhập từ Excel"], ["quote.import.rejected", "Từ chối tệp Excel nhập vào"],
    ["quote.sheet.customerDecision", "Khách duyệt / từ chối sheet"],
    // Các mã quote.internal.* (proof-view · ke-toan ở đây, pay / unpay ở nhóm dưới) từ 2026-10-06 đều do trang Hóa
    // đơn đầu vào ghi (kế toán, src/services/inputInvoiceService.ts). Mã GIỮ NGUYÊN để dòng nhật ký cũ (bảng nội bộ
    // ở màn soạn / tài khoản chi phí) vẫn lọc được — chỉ đổi nhãn.
    ["quote.internal.proof-view", "Xem ảnh ủy nhiệm chi / hóa đơn VAT"],
    ["quote.internal.vat", "Hóa đơn đầu vào: đưa / thay / gỡ hóa đơn VAT"],
    ["quote.internal.ke-toan", "Hóa đơn đầu vào: hình thức chi / ngày HĐ / ghi chú KT / ảnh chứng từ"],
    ["quote.list-note", "Ghi chú / màu ở danh sách báo giá"],
    ["quote.ma-du-an.don", "Dọn mã dự án (công cụ: gỡ → NHÁP / đánh lại liền số)"],
    // MƯỜI MÃ DƯỚI ĐÂY (ở đây và ở nhóm Nhân sự) TỪNG VẮNG MẶT, và bài test phủ mã vẫn XANH:
    // bộ dò của nó chỉ khớp `audit(req, "chuỗi")`, bỏ hết dạng ternary và dạng truyền qua biến.
    // Nhãn đặt theo ĐÚNG việc mà nơi gọi làm — đã đọc từng nơi gọi, không suy từ tên mã.
    ["quote.sign", "Ký duyệt sheet"], ["quote.unsign", "Gỡ ký duyệt sheet"],
    ["quote.internal.pay", "Đánh dấu ĐÃ chi (Hóa đơn đầu vào)"], ["quote.internal.unpay", "Gỡ đánh dấu đã chi (Hóa đơn đầu vào)"],
    ["quote.internal.lenh-chi", "Gửi / sửa lệnh chi từng lần (Hóa đơn đầu vào)"],
    ["quote.internal.duyet-chi", "Duyệt chi"], ["quote.internal.khong-duyet-chi", "Không duyệt chi"], ["quote.internal.bo-duyet-chi", "Rút lại lệnh duyệt chi"],
  ]],
  ["Khách hàng", [
    ["customer.create", "Thêm khách hàng"], ["customer.update", "Sửa khách hàng"], ["customer.delete", "Xóa khách hàng"],
    ["customer.note.add", "Thêm ghi chú khách hàng"],
  ]],
  ["Nhân viên (tài khoản)", [
    ["user.create", "Thêm nhân viên"], ["user.update", "Cập nhật nhân viên"], ["user.delete", "Xóa nhân viên"],
    ["user.invite", "Mời nhân viên"], ["user.invite.resend", "Gửi lại lời mời"], ["user.invite.accept", "Kích hoạt tài khoản (lời mời)"],
    ["user.invite.mfa.failed", "Nhập sai mã MFA (kích hoạt lời mời)"], ["user.invite.mfa.locked", "Khóa do sai mã MFA (kích hoạt lời mời)"],
    ["user.profile.update", "Cập nhật hồ sơ cá nhân"], ["user.memberships.retained", "Giữ phân công thành viên khi khoá tài khoản"], ["user.memberships.cleared", "Xóa phân công thành viên (xoá tài khoản)"],
    ["user.breakglass.modify", "Sửa tài khoản khẩn cấp (break-glass)"],
    ["user.mfa.reset", "Gỡ xác thực hai bước hộ (admin)"],
  ]],
  ["Nhân sự (hồ sơ) & danh bạ", [
    ["personnel.create", "Thêm hồ sơ nhân sự"], ["personnel.update", "Sửa hồ sơ nhân sự"], ["personnel.delete", "Xóa hồ sơ nhân sự"],
    ["personnel.payment-proof.view", "Xem ảnh chứng từ thanh toán (nhân sự)"], ["personnel.contract-download", "Tải hợp đồng dịch vụ (nhân sự)"],
    ["personnel.team-note", "Sửa ghi chú nội bộ (nhân sự)"], ["personnel.ma-du-an.don", "Đổi mã dự án theo công cụ dọn mã"],
    ["personnel.pay", "Đánh dấu ĐÃ thanh toán (nhân sự)"], ["personnel.unpay", "Gỡ đánh dấu đã thanh toán (nhân sự)"],
    ["personnel.confirm", "Xác nhận hồ sơ nhân sự"], ["personnel.unconfirm", "Gỡ xác nhận hồ sơ nhân sự"],
    // Hai mã này `audit()` nhận QUA BIẾN (writeNoteField), nên bộ dò tĩnh không lần ra —
    // chúng được khai tường minh ở `MA_NHAT_KY_GIAN_TIEP` trong src/audit.ts.
    ["personnel.accounting-note", "Sửa ghi chú kế toán (nhân sự)"], ["personnel.note", "Sửa ghi chú chung (nhân sự)"],
    ["employee.create", "Thêm danh bạ nhân sự"], ["employee.update", "Sửa danh bạ nhân sự"], ["employee.delete", "Xóa danh bạ nhân sự"],
    ["venue.create", "Thêm rạp (danh mục)"], ["venue.update", "Sửa rạp (danh mục)"], ["venue.delete", "Xóa rạp (danh mục)"],
    ["venue.merge", "Gộp rạp"], ["venue.tags.bulk", "Gắn / gỡ nhãn rạp hàng loạt"],
    ["venue.item.create", "Thêm hạng mục kích thước"], ["venue.item.update", "Sửa hạng mục kích thước"], ["venue.item.delete", "Xóa hạng mục kích thước"],
  ]],
  ["Đăng nhập / bảo mật", [
    ["login.success", "Đăng nhập"], ["login.token", "Đăng nhập (ứng dụng)"], ["login.failed", "Đăng nhập thất bại"],
    ["login.locked", "Tài khoản bị khóa (đăng nhập)"], ["login.mfa.failed", "Nhập sai mã MFA"], ["logout", "Đăng xuất"],
    ["password.change.success", "Đổi mật khẩu"], ["password.change.failed", "Đổi mật khẩu thất bại"],
    ["password.forgot", "Yêu cầu quên mật khẩu"], ["password.reset.by_admin", "Đặt lại mật khẩu (admin)"],
    ["mfa.enable", "Bật bảo mật 2 lớp"], ["mfa.disable", "Tắt bảo mật 2 lớp"], ["token.revoke-all", "Đăng xuất mọi thiết bị"],
  ]],
  ["Tệp / tích hợp / hệ thống / GDPR", [
    ["file.upload", "Tải tệp lên"], ["file.delete", "Xóa tệp"],
    ["file.sign-upload", "Xin URL tải tệp lên (bước 1/2)"], ["file.finalize", "Chốt tệp đã tải lên (bước 2/2)"],
    ["file.finalize.rejected", "Từ chối chốt tệp (không hợp lệ)"], ["file.sign-download", "Xin URL tải tệp về"],
    ["webhook.create", "Thêm tích hợp"], ["webhook.update", "Sửa tích hợp"], ["webhook.delete", "Xóa tích hợp"],
    ["settings.update", "Cập nhật cấu hình"], ["settings.delete", "Xóa cấu hình"],
    ["role.permissions.update", "Cập nhật quyền vai trò"], ["role.permissions.reset", "Đặt lại quyền vai trò"],
    ["admin.backup", "Sao lưu dữ liệu"], ["admin.purge", "Dọn dữ liệu"],
    ["gdpr.export", "Xuất dữ liệu cá nhân"], ["gdpr.export.by_admin", "Xuất dữ liệu cá nhân (admin)"],
    ["gdpr.delete.self", "Tự xóa dữ liệu cá nhân"], ["gdpr.delete.by_admin", "Xóa dữ liệu cá nhân (admin)"],
  ]],
];
const ACTION_LABEL: Record<string, string> = Object.fromEntries(ACTION_GROUPS.flatMap(([, opts]) => opts));
const RESOURCE_LABEL: Record<string, string> = {
  quote: "Báo giá", customer: "Khách hàng", user: "Nhân viên", personnel: "Hồ sơ nhân sự",
  employee: "Danh bạ nhân sự", file: "Tệp", webhook: "Webhook", setting: "Cấu hình", system: "Hệ thống",
  token: "Phiên đăng nhập", role: "Vai trò", venue: "Rạp (danh mục)", venueItem: "Hạng mục kích thước",
};
const actionLabel = (a: string) => ACTION_LABEL[a] ?? a;
const resourceLabel = (r: string) => RESOURCE_LABEL[r] ?? r;
// "Đối tượng" đọc-được: "Báo giá: GN26043 — …" / "Nhân sự: Nguyễn Văn A". Fallback khi không có tên:
// id số → "#225" (báo giá/hồ sơ đã xóa-cứng); id chữ → ": manager" (vd vai trò) cho gọn, không "#manager".
const targetText = (e: AuditEntry) =>
  e.targetLabel ? `${resourceLabel(e.resource)}: ${e.targetLabel}`
  : e.resource ? `${resourceLabel(e.resource)}${e.resourceId ? (/^\d+$/.test(e.resourceId) ? " #" + e.resourceId : ": " + e.resourceId) : ""}` : "—";

// CHI TIẾT thay đổi (trước → sau) — nhãn field tiếng Việt; bỏ id kỹ thuật.
const FIELD_LABEL: Record<string, string> = {
  // Tài chính / thanh toán / chứng từ
  paidAt: "Thanh toán", confirmedAt: "Xác nhận đã ký", invoiceNo: "Số hóa đơn", hnInvoiceNo: "Số HĐ (Hà Nội)",
  poNumber: "Số PO", invoiceLink: "Link hóa đơn", docSentAt: "Gửi chứng từ", docReturnedAt: "Nhận lại chứng từ",
  hasProof: "Có ảnh chứng từ", salary: "Lương",
  // Ghi chú / phân quyền / báo giá
  teamNote: "Team ghi chú", accountingNote: "Kế toán ghi chú", vatPercent: "% VAT", note: "Ghi chú",
  permissions: "Quyền", title: "Tiêu đề", status: "Trạng thái", role: "Vai trò",
  // Khoản chi của hàng nội bộ — trang Hóa đơn đầu vào (quote.internal.pay / unpay / ke-toan / proof-view ghi
  // before/after theo các khoá này; `paidById` tự ẩn như mọi …ById, `accountingNote` dùng chung nhãn ở trên).
  invoiceDate: "Ngày hóa đơn", paid: "Đã chi", paidByName: "Người đánh dấu chi", paidMethod: "Hình thức chi",
  proofId: "Ảnh chứng từ (mã)", proofSha256: "Dấu vân tay ảnh", side: "Phía bảng", rid: "Mã hàng nội bộ",
  nguon: "Nguồn dữ liệu", version: "Phiên bản khoản", ten: "Hạng mục",
  vatProofId: "Hóa đơn VAT (mã)", vatProofSha256: "Dấu vân tay hóa đơn VAT", loai: "Loại chứng từ", noiBo: "Xem từ bảng nội bộ",
  // Đổi khách hàng (danh mục) của báo giá: máy chủ ghi MÃ + TÊN ở `khachHang` (đọc được) và số id ở `customerId` (kỹ thuật — ẩn, xem diffRows).
  khachHang: "Khách hàng (danh mục)",
  suaHangDaDuyet: "Sửa hàng đã duyệt",   // người có quyền duyệt sửa thẳng hàng Chi phí HCM / Phí KH đã duyệt (quote.update)
  // Tài khoản / hồ sơ nhân sự / danh bạ (hay gặp ở user.*, personnel.*, employee.*)
  fullName: "Họ tên", displayName: "Tên hiển thị", username: "Tên đăng nhập", email: "Email", phone: "Điện thoại",
  active: "Kích hoạt", company: "Công ty", projectName: "Tên dự án", projectNameContract: "Tên hợp đồng", projectCode: "Mã dự án",
  // Mã dự án cấp lúc khách chốt (quote.convert) + công cụ dọn mã (quote.ma-du-an.don).
  projectVersion: "Phiên bản dự án", projectRootId: "Gốc dự án (id báo giá)", cachCapMa: "Cách cấp mã", viec: "Việc",
  taxCode: "Mã số thuế", idCard: "CCCD", bankName: "Ngân hàng", bankAccount: "Số tài khoản",
  laborContractNo: "Số HĐ lao động", position: "Chức vụ", department: "Phòng ban",
};
const fmtVal = (v: unknown): string => {
  if (v == null || v === "") return "(trống)";
  if (typeof v === "boolean") return v ? "Có" : "Không";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "(trống)";
  if (typeof v === "object") return JSON.stringify(v);   // object lồng → nội dung thật, KHÔNG "[object Object]"
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const d = new Date(s); if (!isNaN(d.getTime())) return fmtDateTime(s); }
  return s;
};
// Giá trị MÃ của vài khoá → chữ đọc được (máy chủ ghi mã ổn định để còn lọc / so được).
const GIA_TRI_TRUONG: Record<string, Record<string, string>> = {
  paidMethod: { "chuyen-khoan": "Chuyển khoản", "tien-mat": "Tiền mặt" },
  cachCapMa: { moi: "Mã mới theo tiền tố người tạo", "phien-ban": "Lấy lại mã dự án (phiên bản mới)", "so-bao-gia-goc": "Số báo giá của gốc (kiểu cũ)" },
  viec: { doi: "Đánh lại mã", go: "Gỡ mã → NHÁP", "lien-ket": "Đổi liên kết gốc", giu: "Giữ mã", "kieu-cu": "Giữ mã kiểu cũ" },
};
const fmtTruong = (k: string, v: unknown): string => (typeof v === "string" && GIA_TRI_TRUONG[k]?.[v]) || fmtVal(v);
// "" ≡ null ≡ undefined → KHÔNG coi là thay đổi (tránh dòng "(trống) → (trống)" vô nghĩa).
const normNullish = (x: unknown) => (x == null || x === "" ? null : x);
export function diffRows(before?: Record<string, unknown> | null, after?: Record<string, unknown> | null) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const out: { label: string; from: string; to: string }[] = [];
  // `customerId` chỉ bị ẩn khi ĐÃ có dòng `khachHang` (mã + tên) đọc được bên cạnh — các nhật ký khác mang `customerId` thì giữ như cũ.
  const coKhachHang = keys.has("khachHang");
  for (const k of keys) {
    if (k.endsWith("ById") || k === "id") continue;   // bỏ id kỹ thuật (đã có cột Đối tượng tên thật)
    if (k === "customerId" && coKhachHang) continue;
    const b = (before || {})[k], a = (after || {})[k];
    if (JSON.stringify(normNullish(b)) === JSON.stringify(normNullish(a))) continue;
    out.push({ label: FIELD_LABEL[k] || k, from: fmtTruong(k, b), to: fmtTruong(k, a) });
  }
  return out;
}
// Danh sách thay đổi "label: trước → sau" — dùng chung cho thẻ mobile lẫn dòng chi tiết desktop.
function ChangeList({ changes }: { changes: ReturnType<typeof diffRows> }) {
  return (
    <div className="au-changes">
      {changes.map((c, i) => (
        <div className="au-change" key={i}>
          <span className="au-cl">{c.label}</span><span className="au-from">{c.from}</span>
          <span className="au-arrow">→</span><span className="au-to">{c.to}</span>
        </div>
      ))}
    </div>
  );
}

// Dropdown options = mọi nhãn (như SPA build từ ACTION_LABEL/RESOURCE_LABEL); hoạt động render theo nhóm.
const RESOURCE_OPTS = Object.entries(RESOURCE_LABEL);
const PAGE_SIZE = 50;

export function AuditPage() {
  const [action, setAction] = useState("");
  const [resource, setResource] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);   // dòng đang mở "Chi tiết"
  // Dải "Có bản mới" (lib/phienBan.ts): chỉ xem — nhưng bộ lọc / trang / dòng đang mở chỉ nằm trong state,
  // tải lại là về mặc định. Chỉ khai an toàn khi chưa lọc gì (soát vòng 2).
  useTrangAnToan(() => !action && !resource && !from && !to && page === 1 && !openId);
  const isMobile = useIsMobile();

  useEffect(() => { setPage(1); setOpenId(null); }, [action, resource, from, to]);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["audit", { action, resource, from, to, page }],
    queryFn: () => api.listAudit({ action, resource, from, to, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const rows = data?.data ?? [];
  const meta = data?.meta ?? { total: 0, page: 1, pageCount: 1 };
  const loading = isPending;
  const err = error ? (error instanceof ApiError ? error.message : "Lỗi tải dữ liệu") : "";

  const hasFilter = !!(action || resource || from || to);
  const clear = () => { setAction(""); setResource(""); setFrom(""); setTo(""); };

  return (
    <div>
      <h1>Nhật ký hoạt động</h1>
      <p className="muted page-sub">Lịch sử ai đã làm gì trong hệ thống.</p>
      <div className="toolbar">
        <select name="action" className="au-loc" aria-label="Lọc theo hoạt động" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Tất cả hoạt động</option>
          {ACTION_GROUPS.map(([g, opts]) => (
            <optgroup key={g} label={g}>
              {opts.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </optgroup>
          ))}
        </select>
        <select name="resource" aria-label="Lọc theo đối tượng" value={resource} onChange={(e) => setResource(e.target.value)}>
          <option value="">Tất cả đối tượng</option>
          {RESOURCE_OPTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="inline-field">Từ <input name="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline-field">Đến <input name="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn btn-sm btn-ghost" type="button" onClick={clear} disabled={!hasFilter} title={GOI_Y_XOA_LOC}>Xóa bộ lọc</button>
      </div>

      {err && <div className="err">⚠ {err} <button className="btn btn-sm" onClick={() => refetch()}>Thử lại</button></div>}

      {loading ? (
        <div className="skeleton-wrap">{Array.from({ length: 6 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div>
      ) : rows.length === 0 ? (
        <div className="empty">{hasFilter ? "Không có hoạt động khớp bộ lọc." : "Chưa có hoạt động nào."}</div>
      ) : isMobile ? (
        /* MOBILE: thẻ — ai · làm gì · đối tượng (tên) · chi tiết mở-rộng. */
        <div className="au-cards">
          {rows.map((e) => {
            const changes = diffRows(e.before, e.after);
            const open = openId === e.id;
            return (
              <div className="au-card" key={e.id}>
                <div className="au-card-top"><strong>{actionLabel(e.action)}</strong><span className="muted">{fmtDateTime(e.createdAt)}</span></div>
                <div className="au-card-meta"><span>👤 {e.actor?.displayName || e.actor?.username || "Hệ thống"}</span><span>🎯 {targetText(e)}</span></div>
                {changes.length > 0 && (<>
                  <button className="btn btn-sm btn-ghost au-more" type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>{open ? "▾ Ẩn chi tiết" : "▸ Xem chi tiết"}</button>
                  {open && <ChangeList changes={changes} />}
                </>)}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="list-wrap">
          <table className="list-table audit-table">
            <thead><tr><th scope="col">Thời gian</th><th scope="col">Người thực hiện</th><th scope="col">Hoạt động</th><th scope="col">Đối tượng</th><th scope="col" aria-label="Chi tiết" /></tr></thead>
            <tbody>
              {rows.map((e) => {
                const changes = diffRows(e.before, e.after);
                const canOpen = changes.length > 0;
                const open = openId === e.id;
                return (
                  <Fragment key={e.id}>
                    {/* a11y: <tr> giữ nguyên role=row (KHÔNG role=button — phá ngữ nghĩa bảng với screen reader);
                        chuột vẫn bấm cả dòng (onClick), bàn phím/SR dùng <button> thật ở cột cuối. */}
                    <tr className={canOpen ? "au-clickable" : undefined}
                      onClick={() => canOpen && setOpenId(open ? null : e.id)}>
                      <td className="au-time">{fmtDateTime(e.createdAt)}</td>
                      <td>{e.actor?.displayName || e.actor?.username || "Hệ thống"}</td>
                      <td>{actionLabel(e.action)}</td>
                      <td>{targetText(e)}</td>
                      {/* Dòng có thay đổi → nút mở/đóng; dòng không có chi tiết → "—" muted cho cột đều, không trống lỗ chỗ. */}
                      <td className="au-toggle">
                        {canOpen ? (
                          <button className="btn btn-sm btn-ghost" type="button" aria-expanded={open}
                            onClick={(ev) => { ev.stopPropagation(); setOpenId(open ? null : e.id); }}>
                            {open ? "▾ Ẩn" : "▸ Chi tiết"}
                          </button>
                        ) : dash}
                      </td>
                    </tr>
                    {open && canOpen && (
                      <tr className="au-detail"><td colSpan={5}>
                        <ChangeList changes={changes} />
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && (
        <div className="list-foot">
          <span className="muted">Hiển thị {(meta.page - 1) * PAGE_SIZE + 1}–{(meta.page - 1) * PAGE_SIZE + rows.length} / {meta.total}</span>
          {(meta.pageCount || 1) > 1 && (
            <div className="pager">
              <button className="btn btn-sm" disabled={page <= 1} onClick={() => { setOpenId(null); setPage((p) => p - 1); }}>← Trước</button>
              <span className="muted">Trang {meta.page}/{meta.pageCount || 1}</span>
              <button className="btn btn-sm" disabled={page >= (meta.pageCount || 1)} onClick={() => { setOpenId(null); setPage((p) => p + 1); }}>Sau →</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
