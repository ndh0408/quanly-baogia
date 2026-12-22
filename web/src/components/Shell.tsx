import { useState, useEffect, useRef, useMemo, lazy, Suspense, Component, type ReactNode, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { api, type Me } from "../lib/api";
import { confirmModal, toast } from "../lib/ui";
import { xoaMoiBanNhap } from "../lib/localDraft";
import { dangXuat, phatDangXuat } from "../lib/authSync";
import { statusLabel, ROLE_LABEL, codeLabel } from "../lib/format";
import { PhienBanChanMenu } from "./PhienBan";
import { taiLaiTrang } from "../lib/phienBan";

// Chặn rời editor khi có thay đổi chưa lưu (QuoteEditor đặt cờ window.__editorDirty) — giống leaveEditorGuard SPA.
async function guardLeave(): Promise<boolean> {
  const w = window as Window & { __editorDirty?: boolean };
  if (!w.__editorDirty) return true;
  // Cờ dùng chung của màn soạn báo giá, màn Account HN và hộp Khoản chi (Hóa đơn đầu vào) — câu hỏi không nói "báo giá".
  const ok = await confirmModal("Rời khỏi mà chưa lưu?", "Bạn có thay đổi chưa lưu trên trang này. Rời đi sẽ mất các thay đổi này.", { danger: true, confirmText: "Rời, bỏ thay đổi" });
  // FE-12: chọn bỏ → báo editor xoá bản nháp cục bộ (không thì lần mở sau lại hỏi khôi phục đúng phần
  // người dùng vừa quyết định bỏ).
  if (ok) { w.__editorDirty = false; window.dispatchEvent(new Event("editor:discard")); }
  return ok;
}

// Hiển thị trong lúc tải chunk lazy (editor/wizard/HN) — skeleton giống các trang khác.
function PageFallback() {
  return <div className="skeleton-wrap">{Array.from({ length: 6 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div>;
}

// CHẶN Ở FRONTEND (defense-in-depth): trang chứa dữ liệu nhạy cảm (Nhân sự/Danh bạ: căn cước, MST,
// STK…) đã được API gác quyền, nhưng nếu gõ thẳng #/personnel không quyền thì KHÔNG được render page
// rồi mới lỗi API — hiện thẳng màn "không có quyền". Áp cho MỌI trang nav có `perm`.
function NotFound() {
  return (
    <div className="access-denied">
      <div className="ad-ico" aria-hidden="true">🧭</div>
      <h2>Không tìm thấy trang</h2>
      <p className="muted">Đường dẫn này không tồn tại. Chọn một mục ở menu bên trái.</p>
    </div>
  );
}

function AccessDenied() {
  return (
    <div className="access-denied">
      <div className="ad-ico" aria-hidden="true">🔒</div>
      <h2>Không có quyền truy cập</h2>
      <p className="muted">Tài khoản của bạn không được cấp quyền xem trang này. Liên hệ quản trị viên nếu cần.</p>
      <a className="btn btn-primary" href="#/">Về trang chính</a>
    </div>
  );
}

// LazyBoundary = ErrorBoundary + Suspense. Khi deploy bản mới lúc user đang mở app cũ rồi mở route lazy,
// chunk-hash CŨ đã bị xóa (emptyOutDir) → ChunkLoadError. Tự reload 1 lần (chặn loop qua mốc thời gian)
// để lấy bundle mới thay vì để trang hỏng. (Lỗi cố hữu của SPA code-split, không riêng PWA.)
class LazyBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err: unknown) {
    const msg = String((err as { message?: string })?.message || err);
    if (/ChunkLoadError|Loading chunk|dynamically imported module|Failed to fetch/i.test(msg)) {
      const last = Number(sessionStorage.getItem("chunkReloadAt") || 0);
      if (Date.now() - last > 10000) { // chỉ reload nếu lần trước >10s → tránh lặp vô hạn
        sessionStorage.setItem("chunkReloadAt", String(Date.now()));
        location.reload();
      }
    }
  }
  render() {
    // Không phải lỗi chunk (crash runtime) / reload bị throttle → báo lỗi THẬT + nút thử lại,
    // đừng để user nhìn skeleton nhấp nháy vô hạn.
    if (this.state.failed) {
      return (
        <div className="err">⚠ Không tải được trang.
          {/* Máy chủ đang phát bản khác thì gỡ SW trước — reload trần ở /app2/ lấy lại đúng bản cũ đang vỡ
              từ kho của SW, phải bấm hai lần (lib/phienBan.ts taiLaiTrang). */}
          <button className="btn btn-sm" onClick={() => void taiLaiTrang()}>Thử lại</button>
        </div>
      );
    }
    return <Suspense fallback={<PageFallback />}>{this.props.children}</Suspense>;
  }
}
import { PersonnelPage } from "../pages/Personnel";
import { EmployeesPage } from "../pages/Employees";
import { CustomersPage } from "../pages/Customers";
import { VenuesPage } from "../pages/Venues";
import { UsersPage } from "../pages/Users";
import { AuditPage } from "../pages/Audit";
import { PermissionsPage } from "../pages/Permissions";
import { ProfilePage } from "../pages/Profile";
import { NotificationsPage } from "../pages/Notifications";
import { DashboardPage } from "../pages/Dashboard";
import { QuoteListPage } from "../pages/QuoteList";
import { ProjectsPage } from "../pages/Projects";
import { InvoicesPage } from "../pages/Invoices";
import { InvoicesInPage } from "../pages/InvoicesIn";
import { DuyetChiPage } from "../pages/DuyetChi";
// CHỈ lấy kiểu — `import type` bị xoá khi biên dịch nên trình soạn vẫn ở chunk riêng.
import type { QuoteEditorPage as QuoteEditorThat } from "../pages/QuoteEditor";
// Lazy-load các trang NẶNG/route-riêng (editor + lưới + công thức/clipboard, wizard, view HN) → tách
// thành chunk riêng, KHÔNG vào bundle chính: HR/Account-list không phải tải editor mới mở app.
// L72 — TRÌNH SOẠN NẠP TRƯỚC, KHÔNG CHỜ KHUNG XƯƠNG. lazy() LUÔN treo ở lần dựng đầu, kể cả khi chunk
// về từ service worker sau vài ms, và React 19 giữ khung chờ tối thiểu FALLBACK_THROTTLE_MS = 300 ms rồi
// mới thay bằng trang thật (trace trên dev: bộ hẹn giờ 260 ms, luồng chính rảnh suốt khoảng đó) — mỗi
// lần mở báo giá ĐẦU TIÊN của phiên / sau F5. Nên nạp chunk TRƯỚC khi cần: mở thẳng link #/quotes/:id
// thì nạp ngay lúc tải module này (song song với /api/auth/me), còn lại thì lúc rảnh sau khi vào app
// (effect trong Shell, chỉ cho ai mở được trình soạn). Chunk đã sẵn → dựng THẲNG component, không treo.
let editorSan: typeof QuoteEditorThat | null = null;
let dangNapEditor: Promise<typeof QuoteEditorThat> | null = null;
function napEditor() {
  // Lỗi (ChunkLoadError…) thì quên promise hỏng để lần mở thật nạp lại — LazyBoundary lo phần báo lỗi.
  return (dangNapEditor ??= import("../pages/QuoteEditor").then((m) => (editorSan = m.QuoteEditorPage), (e: unknown) => { dangNapEditor = null; throw e; }));
}
const napEditorNgam = () => { napEditor().catch(() => { /* nạp trước hỏng: lúc mở thật lazy() tự nạp lại */ }); };
// NẠP THEO HASH CHỈ CHO NGƯỜI MỞ ĐƯỢC TRÌNH SOẠN (soát toàn diện đợt 3). Dòng dưới chạy lúc tải module,
// TRƯỚC khi biết `me` — bản trước nạp cho MỌI ai mở link #/quotes/:id: account HN, tài khoản chi phí
// (hai loại này có view riêng) và cả người chưa đăng nhập, tức tải ~46 kB trình soạn + ~96 kB
// ExtraTables mà không bao giờ dùng. Đợi `me` thì mất đúng cái lợi của L72 (lần dựng đầu treo lazy →
// khung chờ ≥ 300 ms), nên dựa vào GỢI Ý Shell ghi lại cho lần tải sau: người đăng nhập gần nhất trên
// trình duyệt này có mở được trình soạn đầy đủ không. Đăng xuất thì xoá gợi ý. Gợi ý sai (người khác
// đăng nhập) chỉ tốn một lượt tải thừa hoặc một lần khung chờ — không chạm quyền: chunk là JS tĩnh, cổng
// quyền vẫn ở Shell + máy chủ.
const GOI_Y_MO_SOAN = "quanly:moTrinhSoan";
const quenGoiYMoSoan = () => { try { localStorage.removeItem(GOI_Y_MO_SOAN); } catch { /* bộ nhớ bị chặn */ } };
const lanTruocMoDuocSoan = () => { try { return localStorage.getItem(GOI_Y_MO_SOAN) === "1"; } catch { return false; } };
if (typeof location !== "undefined" && /^#\/?(?:(?:quotes|redit)\/\d|rnew)/.test(location.hash) && lanTruocMoDuocSoan()) napEditorNgam();
const QuoteEditorLazy = lazy(() => napEditor().then((C) => ({ default: C })));
/** Chốt MỘT lần lúc dựng (mỗi route một lần — LazyBoundary có key): chunk sẵn → component thật, chưa →
 *  lazy. KHÔNG đổi qua lại khi đang hiển thị: đổi kiểu phần tử là React dựng lại trình soạn từ đầu,
 *  mất phần đang gõ. */
function QuoteEditorPage(props: Parameters<typeof QuoteEditorThat>[0]) {
  const [C] = useState(() => editorSan ?? QuoteEditorLazy);
  return <C {...props} />;
}
const NewQuoteWizard = lazy(() => import("../pages/NewQuoteWizard").then((m) => ({ default: m.NewQuoteWizard })));
const AccountHnView = lazy(() => import("../pages/AccountHnView").then((m) => ({ default: m.AccountHnView })));
const InternalQuoteView = lazy(() => import("../pages/InternalQuoteView").then((m) => ({ default: m.InternalQuoteView })));

// Nhãn role + trạng thái báo giá: dùng bản CHUNG ở lib/format (hết mỗi trang 1 bản dịch lệch nhau).
// Bỏ dấu + đ→d → khớp tìm KHÔNG dấu / sai dấu cho "đi tới trang".
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().trim();

const S = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const ICON: Record<string, ReactNode> = {
  personnel: <svg {...S}><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><path d="M16 5.2a3 3 0 0 1 0 5.6" /><path d="M17.5 20a5.5 5.5 0 0 0-3-4.9" /></svg>,
  employees: <svg {...S}><rect x="3" y="4.5" width="18" height="15" rx="2" /><circle cx="9" cy="10" r="2.1" /><path d="M5.6 16.5a3.4 3.4 0 0 1 6.8 0" /><line x1="14.5" y1="9" x2="18.5" y2="9" /><line x1="14.5" y1="13" x2="18.5" y2="13" /></svg>,
  dashboard: <svg {...S}><rect x="3" y="3" width="7" height="8" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="11" width="7" height="10" rx="1.5" /></svg>,
  list: <svg {...S}><line x1="8" y1="6" x2="20" y2="6" /><line x1="8" y1="12" x2="20" y2="12" /><line x1="8" y1="18" x2="20" y2="18" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg>,
  new: <svg {...S}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><line x1="12" y1="12" x2="12" y2="18" /><line x1="9" y1="15" x2="15" y2="15" /></svg>,
  customers: <svg {...S}><circle cx="12" cy="8" r="3.2" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>,
  venues: <svg {...S}><path d="M3 20V8l9-4 9 4v12" /><path d="M3 20h18" /><rect x="8" y="12" width="8" height="8" /><line x1="8" y1="16" x2="16" y2="16" /></svg>,
  notifications: <svg {...S}><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>,
  projects: <svg {...S}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  invoices: <svg {...S}><path d="M6 3h9l4 4v14l-2.5-1.5L14 21l-2.5-1.5L9 21l-2.5-1.5L4 21V5a2 2 0 0 1 2-2z" /><line x1="11.5" y1="14" x2="11.5" y2="8.5" /><polyline points="9,11 11.5,8.5 14,11" /></svg>,
  "invoices-in": <svg {...S}><path d="M6 3h9l4 4v14l-2.5-1.5L14 21l-2.5-1.5L9 21l-2.5-1.5L4 21V5a2 2 0 0 1 2-2z" /><line x1="11.5" y1="8.5" x2="11.5" y2="14" /><polyline points="9,11.5 11.5,14 14,11.5" /></svg>,
  "duyet-chi": <svg {...S}><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M8.5 12.2l2.4 2.3 4.6-4.8" /></svg>,
  users: <svg {...S}><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><path d="M16 5.2a3 3 0 0 1 0 5.6" /><path d="M17.5 20a5.5 5.5 0 0 0-3-4.9" /></svg>,
  permissions: <svg {...S}><path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6z" /></svg>,
  audit: <svg {...S}><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></svg>,
  profile: <svg {...S}><circle cx="12" cy="8" r="3.4" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>,
};

// ẨN MENU TRÁI ở màn rộng (chủ repo 2026-10-07: "thêm nút ẩn tắt cái menu" — Nhân sự, Quản lý dự án, Hóa đơn, lưới
// báo giá đang cuộn ngang trong khi menu giữ 248px). Nhớ THEO MÁY chứ không theo tài khoản: đó là sở thích của cái
// màn hình đang ngồi. Màn hẹp (≤920px) có drawer riêng (`sbOpen`) — cờ này không áp ở đó (CSS bọc trong @media màn
// rộng, phím tắt bỏ qua) để hai cơ chế không giành nhau một thanh menu.
const KHOA_AN_MENU = "quanly:anMenu";
const docAnMenu = () => { try { return localStorage.getItem(KHOA_AN_MENU) === "1"; } catch { return false; } };
const ghiAnMenu = (an: boolean) => { try { localStorage.setItem(KHOA_AN_MENU, an ? "1" : "0"); } catch { /* bộ nhớ bị chặn: chỉ nhớ tới lần tải lại */ } };
// Cùng mốc với `@media (max-width: 920px)` (drawer) của public/style.css. jsdom không có matchMedia → coi là màn rộng.
const laManHep = () => typeof window.matchMedia === "function" && window.matchMedia("(max-width: 920px)").matches;

// Đọc DOM (main.tsx đã set data-theme cả khi theo OS) — trước đây đọc localStorage nên user
// dark-theo-OS thấy icon sai và bấm lần đầu bị chuyển ngược.
const themeIcon = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "☀️" : "🌙");
function toggleTheme() {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem("theme", next); } catch { /* ignore */ }
}

// MỌI trang giờ là React thật. Cờ `ported` + nhánh iframe `/app?embed=1` ĐÃ BỎ 2026-08-26 cùng
// SPA cũ — xem docs/adr/0006-go-spa-vanilla-cu.md.
type Nav = { key: string; label: string; group: string; perm?: string | string[] };
// Nhóm theo công việc: Tổng quan dẫn đầu (tổng-quan trước), rồi cụm Báo giá, rồi cụm Nhân sự, rồi
// Thông báo. KHÔNG đổi trang đích (Shell vẫn ép HR-first cho ai có quyền HR) — chỉ sắp xếp menu.
const NAV: Nav[] = [
  { key: "dashboard", label: "Tổng quan", group: "Công việc", perm: "quote:create" },
  { key: "list", label: "Danh sách báo giá", group: "Công việc", perm: "quote:read:own" },
  { key: "new", label: "Tạo báo giá", group: "Công việc", perm: "quote:create" },
  { key: "customers", label: "Mã khách hàng", group: "Công việc", perm: "customer:read:own" },
  { key: "venues", label: "Danh mục rạp", group: "Công việc", perm: "venue:read" },
  { key: "personnel", label: "Nhân sự", group: "Công việc", perm: "personnel:read:own" },
  { key: "employees", label: "Danh bạ nhân sự", group: "Công việc", perm: "employee:read:own" },
  { key: "notifications", label: "Thông báo", group: "Công việc" },
  { key: "projects", label: "Quản lý dự án", group: "Quản trị", perm: ["quote:create", "invoice:read"] },
  // "Hóa đơn" cũ (kế toán theo dõi hoá đơn XUẤT cho khách) đổi tên thành ĐẦU RA theo yêu cầu chủ repo 2026-09-30;
  // GIỮ khoá `invoices` (link / dấu trang / Dashboard "Cần xử lý" vẫn trỏ #/invoices). Trang ĐẦU VÀO đứng ngay sau.
  { key: "invoices", label: "Hóa đơn đầu ra", group: "Quản trị", perm: "invoice:page" },
  { key: "invoices-in", label: "Hóa đơn đầu vào", group: "Quản trị", perm: "invoice:page" },
  { key: "duyet-chi", label: "Duyệt chi", group: "Quản trị", perm: "invoice:input:approve" },
  { key: "users", label: "Quản lý nhân viên", group: "Quản trị", perm: "user:manage" },
  { key: "permissions", label: "Phân quyền", group: "Quản trị", perm: "user:manage" },
  { key: "audit", label: "Nhật ký hoạt động", group: "Quản trị", perm: "audit:view" },
  { key: "profile", label: "Tài khoản", group: "Tài khoản" },
];

// Strip ?query (filters) khi khớp nav key → #/list?status=… vẫn là trang "list".
// Resolve alias namespace báo giá ngay tại đây → render đúng trang cả trước khi normalizeHash nắn URL (khỏi nháy).
const currentKey = () => {
  const raw = location.hash.replace(/^#\/?/, "").split("?")[0] || "personnel";
  return raw === "quotes/new" ? "new" : raw === "quotes" ? "list" : raw;
};

// THỐNG NHẤT namespace báo giá + redirect URL cũ/đoán về route thật (khớp #/quotes/:id = editor):
//   #/quotes/new → #/new (tạo mới) · #/quotes (không id) → #/list (danh sách).
// Trước đây #/quotes/new không khớp route nào → rơi về nhúng SPA/danh sách. Giữ ?query khi redirect.
function normalizeHash(): boolean {
  const [path, qs] = location.hash.replace(/^#\/?/, "").split("?");
  const target = path === "quotes/new" ? "new" : path === "quotes" ? "list" : null;
  if (target) { location.hash = `#/${target}${qs ? "?" + qs : ""}`; return true; }
  return false;
}

// ===== Tìm kiếm TOÀN CỤC thông minh (command palette) =====
// Đa thực thể: Trang (đi tới nhanh) + Báo giá + Khách hàng + Nhân sự — đã phân quyền ở server.
// Bàn phím: ↑↓ chọn · ↵ mở · Esc đóng · Ctrl/⌘+K focus. Bỏ qua kết quả cũ (reqId) → nhanh, không nhấp nháy.
type Hit =
  | { kind: "page"; id: string; label: string; nav: string }
  | { kind: "quote"; id: number; code: string; title: string; status: string }
  | { kind: "customer"; id: number; code: string; name: string; sub: string }
  | { kind: "personnel"; id: number; name: string; sub: string };

function GlobalSearch({ me, query, setQuery, navItems }: { me: Me; query: string; setQuery: (v: string) => void; navItems: Nav[] }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<{ quotes: Hit[]; customers: Hit[]; personnel: Hit[] }>({ quotes: [], customers: [], personnel: [] });
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);
  const blurT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hasOne = (perm: string) => me.permissions.includes(perm) || me.permissions.includes(perm.replace(/:own$/, ":all"));
  // perm có thể là 1 quyền HOẶC mảng (hiện nav nếu CÓ BẤT KỲ quyền nào) — vd Quản lý dự án: quote:create | invoice:read.
  const has = (perm?: string | string[]) => !perm || (Array.isArray(perm) ? perm.some(hasOne) : hasOne(perm));
  const canQuote = has("quote:read:own"), canCust = has("customer:read:own"), canPers = has("personnel:read:own");

  // Trang khớp (đi tới nhanh) — tức thì, không cần mạng. Chỉ các trang user thấy được.
  const pageHits: Hit[] = useMemo(() => {
    const nq = norm(query);
    if (nq.length < 1) return [];
    return navItems.filter((n) => norm(n.label).includes(nq)).slice(0, 4).map((n) => ({ kind: "page" as const, id: n.key, label: n.label, nav: n.key }));
  }, [query, navItems]);

  // Ctrl/⌘+K → focus + mở.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); inputRef.current?.focus(); inputRef.current?.select(); setOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Gọi tìm đa thực thể (debounce 200ms). reqId chặn race; cleanup huỷ timer.
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) { setRes({ quotes: [], customers: [], personnel: [] }); setLoading(false); return; }
    setLoading(true);
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      try {
        const types = [canQuote ? "quote" : "", canCust ? "customer" : ""].filter(Boolean).join(",");
        const empty = { query: q, results: {} } as Awaited<ReturnType<typeof api.search>>;
        const [s, pers] = await Promise.all([
          types ? api.search(q, types, 6) : Promise.resolve(empty),
          canPers ? api.listPersonnel(q, 1, 5).catch(() => null) : Promise.resolve(null),
        ]);
        if (id !== reqId.current) return;
        const quotes: Hit[] = (s.results.quotes || []).map((x) => ({ kind: "quote", id: x.id, code: codeLabel(x) || "—", title: x.title, status: x.status }));
        const customers: Hit[] = (s.results.customers || []).map((x) => ({ kind: "customer", id: x.id, code: x.code, name: x.name, sub: x.phone || x.email || "" }));
        const personnel: Hit[] = (pers?.data || []).slice(0, 5).map((x) => ({ kind: "personnel", id: Number(x.id), name: String(x.fullName), sub: [(x as Record<string, unknown>).projectName, (x as Record<string, unknown>).projectCode].filter(Boolean).join(" · ") }));
        setRes({ quotes, customers, personnel });
        setActive(0);
      } catch { if (id === reqId.current) setRes({ quotes: [], customers: [], personnel: [] }); }
      finally { if (id === reqId.current) setLoading(false); }
    }, 200);
    return () => clearTimeout(t);
  }, [query, open, canQuote, canCust, canPers]);

  const groups = [
    { title: "Đi tới trang", items: pageHits },
    { title: "Báo giá", items: res.quotes },
    { title: "Khách hàng", items: res.customers },
    { title: "Nhân sự", items: res.personnel },
  ].filter((g) => g.items.length > 0);
  const flat: Hit[] = groups.flatMap((g) => g.items);
  // ≥2 ký tự: luôn mở (kết quả / đang tìm / "không tìm thấy"). 1 ký tự: chỉ mở nếu có trang khớp.
  const showDrop = open && (query.trim().length >= 2 || flat.length > 0);

  const activate = async (h: Hit) => {
    if (!(await guardLeave())) return;
    setOpen(false);
    if (h.kind === "personnel") { setQuery(h.name); location.hash = "#/personnel"; return; }   // giữ query → trang Nhân sự tự lọc
    if (h.kind === "customer") { setQuery(h.code); location.hash = "#/customers"; return; }    // giữ query → trang Mã KH tự lọc theo mã
    setQuery("");
    if (h.kind === "page") location.hash = `#/${h.nav}`;
    else if (h.kind === "quote") location.hash = `#/quotes/${h.id}`;
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(Math.max(0, flat.length - 1), a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { if (flat[active]) { e.preventDefault(); activate(flat[active]); } }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };

  const renderHit = (h: Hit) => {
    if (h.kind === "page") return <><span className="gs-ico" aria-hidden="true">{ICON[h.nav]}</span><span className="gs-label">{h.label}</span><span className="gs-tag">Trang</span></>;
    if (h.kind === "quote") return <><strong className="gs-code">{h.code}</strong><span className="gs-label">{h.title}</span><span className={`status ${h.status}`}>{statusLabel(h.status)}</span></>;
    if (h.kind === "customer") return <><strong className="gs-code">{h.code}</strong><span className="gs-label">{h.name}</span>{h.sub && <span className="gs-sub">{h.sub}</span>}</>;
    return <><span className="gs-label"><strong>{h.name}</strong></span>{h.sub && <span className="gs-sub">{h.sub}</span>}</>;
  };

  let gi = -1;
  return (
    <div className="global-search" role="search"
         onBlur={() => { blurT.current = setTimeout(() => setOpen(false), 130); }}
         onFocus={() => { if (blurT.current) clearTimeout(blurT.current); if (query.trim().length >= 1) setOpen(true); }}>
      <label htmlFor="gs-input" className="sr-only">Tìm trang, nhân sự, báo giá, khách hàng</label>
      <input id="gs-input" ref={inputRef} placeholder="🔎 Tìm mọi thứ… (Ctrl+K)" value={query} autoComplete="off"
             role="combobox" aria-expanded={showDrop} aria-controls="gs-listbox" aria-autocomplete="list"
             aria-activedescendant={showDrop && flat[active] ? `gs-opt-${active}` : undefined}
             onChange={(e) => { setQuery(e.target.value); setOpen(true); }} onKeyDown={onKeyDown} />
      {showDrop && (
        <div className="global-search-results" id="gs-listbox" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {flat.length === 0 && loading && <div className="gs-row gs-empty">Đang tìm…</div>}
          {flat.length === 0 && !loading && <div className="gs-row gs-empty">Không tìm thấy “{query.trim()}”.</div>}
          {groups.map((g) => (
            <div key={g.title}>
              <div className="gs-section">{g.title}</div>
              {g.items.map((h) => {
                gi++; const i = gi; const on = i === active;
                return (
                  <div key={`${h.kind}-${"id" in h ? h.id : ""}-${i}`} id={`gs-opt-${i}`} className={`gs-row ${on ? "active" : ""}`} role="option" aria-selected={on}
                       onMouseEnter={() => setActive(i)} onClick={() => activate(h)}>{renderHit(h)}</div>
                );
              })}
            </div>
          ))}
          <div className="gs-foot"><span>↑↓ chọn</span><span>↵ mở</span><span>esc đóng</span></div>
        </div>
      )}
    </div>
  );
}

/**
 * Xử lý sự kiện `open` của EventSource — NỐI LẠI thì kéo lại dữ liệu (RT-09).
 *
 * Máy chủ không ghi `id:` và không có Last-Event-ID, nên sự kiện `changed`/`notification` phát
 * trong khoảng đứt (deploy, hết tuổi thọ 30 phút của luồng, rớt mạng, đóng luồng khi đổi mật khẩu)
 * mất hẳn: danh sách và badge đứng yên tới lần tương tác kế. Lần `open` ĐẦU là bắt tay bình thường
 * (trang vừa tự tải dữ liệu) — không làm gì; từ lần thứ hai trở đi coi như vừa lỡ sự kiện: làm mới
 * badge và bắn `realtime:changed` để trang đang mở tự tải lại. Chi phí: một lượt tải mỗi lần nối lại.
 */
export function taoXuLyMoSse(lamMoi: { refreshBadge: () => void; batSuKienDoi: () => void }) {
  let daMo = false;
  return () => {
    if (daMo) { lamMoi.refreshBadge(); lamMoi.batSuKienDoi(); }
    daMo = true;
  };
}

export function Shell({ me, onMe, onPreview }: { me: Me; onMe: (m: Me) => void; onPreview?: (perms: string[], label: string) => void }) {
  const [key, setKey] = useState(currentKey());
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState(themeIcon());
  const [sbOpen, setSbOpen] = useState(false); // drawer mobile
  const [unread, setUnread] = useState(0);
  const [anMenu, setAnMenu] = useState(docAnMenu);   // menu trái ẩn (màn rộng) — xem KHOA_AN_MENU
  const timSauKhiHien = useRef(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerWasOpen = useRef(false);
  // Drawer mobile: mở → focus ô tìm trong sidebar; đóng → trả focus về nút ☰ (không cướp focus lúc mount).
  useEffect(() => {
    if (sbOpen) { drawerWasOpen.current = true; document.getElementById("gs-input")?.focus(); }
    else if (drawerWasOpen.current) { drawerWasOpen.current = false; menuBtnRef.current?.focus(); }
  }, [sbOpen]);

  // Ctrl/⌘+B ẩn/hiện menu — không chỗ nào khác trong app dùng B (kể cả lưới báo giá), và là phím quen của VS Code.
  // Ctrl/⌘+K lúc menu đang ẩn: ô tìm nằm TRONG menu, display:none thì focus() của GlobalSearch trượt im — nên hiện
  // menu ra rồi mới đặt con trỏ vào ô tìm (effect dưới).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing || laManHep()) return;
      const k = e.key.toLowerCase();
      if (k === "b" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) setAnMenu(!anMenu); }
      else if (k === "k" && anMenu) { timSauKhiHien.current = true; setAnMenu(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anMenu]);
  useEffect(() => {
    ghiAnMenu(anMenu);
    if (anMenu || !timSauKhiHien.current) return;
    timSauKhiHien.current = false;
    const o = document.getElementById("gs-input") as HTMLInputElement | null;
    o?.focus(); o?.select();
  }, [anMenu]);

  const refreshBadge = () => { api.unreadCount().then((r) => setUnread(r.count || 0)).catch(() => {}); };

  useEffect(() => {
    // Trang đích: GIỮ Nhân sự làm cửa vào (chủ đích HR-first của app "Quản Lý") cho ai CÓ quyền HR;
    // ai KHÔNG có (vd account_hn) thì rơi về nav đầu tiên có quyền → không bị ép vào trang 403.
    if (!location.hash) {
      const canHr = me.permissions.includes("personnel:read:own") || me.permissions.includes("personnel:read:all");
      const first = NAV.find((n) => has(n.perm));
      location.hash = "#/" + (canHr ? "personnel" : (first?.key || "list"));
    } else { normalizeHash(); }   // URL ban đầu là #/quotes/new… → nắn về route thật ngay khi mở
    refreshBadge();
    // Redirect (normalizeHash) sẽ bắn hashchange lần nữa → lần đó path đã chuẩn, chạy tiếp setKey.
    // GUARD back/forward trình duyệt: hash đổi khi editor còn dirty → hỏi; từ chối thì trả hash cũ
    // (lần hashchange do trả-lại có hash === prevHash nên không hỏi lặp).
    const prevHash = { v: location.hash };
    const on = async () => {
      const w = window as Window & { __editorDirty?: boolean };
      if (w.__editorDirty && location.hash !== prevHash.v) {
        const back = prevHash.v;
        if (!(await guardLeave())) { location.hash = back; return; }
      }
      prevHash.v = location.hash;
      if (normalizeHash()) return; setKey(currentKey()); setSbOpen(false); refreshBadge();
    };
    window.addEventListener("hashchange", on);
    // Esc đóng drawer mobile (Ctrl/⌘+K focus ô tìm do GlobalSearch tự xử lý).
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSbOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("hashchange", on); window.removeEventListener("keydown", onKey); };
  }, []);

  // SSE realtime (như SPA startSSE): thông báo→badge+refresh list; đổi quyền→pull /me; KHÓA/XÓA tài
  // khoản→ép ĐĂNG XUẤT ngay (bảo mật phiên); thay đổi dữ liệu→bắn event cho trang đang mở.
  useEffect(() => {
    let es: EventSource | null = null;
    let hen: number | null = null;
    let lan = 0;
    let song = true;
    // Ngoài `noi()`: phải nhớ qua các lần dựng EventSource mới (nối lại do lùi dần) — xem taoXuLyMoSse.
    const khiMo = taoXuLyMoSse({ refreshBadge, batSuKienDoi: () => window.dispatchEvent(new Event("realtime:changed")) });

    // NỐI LẠI KHI BẮT TAY HỎNG — không có lớp này thì mất realtime là mất VĨNH VIỄN cho tab đó.
    //
    // EventSource chỉ tự nối lại khi một kết nối ĐANG MỞ bị đứt. Nếu phản hồi đầu tiên không phải
    // 200 thì theo đặc tả nó "fail the connection": readyState = CLOSED, bắn `error`, và DỪNG HẲN.
    // Máy chủ có đúng đường trả non-200 như vậy: trần `SSE_MAX_PER_USER` trả 429 (src/sse.ts) khi
    // một người mở quá nhiều tab, hoặc khi kết nối nửa-chết chưa kịp đóng còn tồn đọng sau một lần
    // rớt mạng. Tab đó im lặng mất badge thông báo, mất tự làm mới danh sách, mất "X đang sửa", và
    // mất cả `session:revoked` (khoá/xoá tài khoản → ép đăng xuất) cho tới khi người dùng F5.
    // Không có thông báo nào trên giao diện, nên không ai biết mà F5.
    //
    // Lùi dần 2s → 4s → 8s… trần 60s: đủ nhanh để tab tồn đọng sống lại sau khi kết nối cũ hết
    // hạn, đủ chậm để mười tab đang chạm trần không quay thành một vòng thử lại dồn dập.
    const noi = () => {
      if (!song) return;
      try {
        es = new EventSource("/api/stream/events");
        es.addEventListener("open", () => { lan = 0; khiMo(); });   // nối được thì quên lịch sử lùi; nối LẠI thì kéo lại dữ liệu
        es.addEventListener("notification", () => { refreshBadge(); window.dispatchEvent(new Event("realtime:notification")); });
        // FE-18: chuyển tiếp payload {entity, action} để RealtimeBridge chỉ làm tươi query liên quan.
        es.addEventListener("changed", (ev) => { let detail: unknown = null; try { detail = JSON.parse((ev as MessageEvent).data); } catch { /* payload lạ → làm tươi tất cả */ } window.dispatchEvent(new CustomEvent("realtime:changed", { detail })); });
        es.addEventListener("presence", (e) => { try { window.dispatchEvent(new CustomEvent("realtime:presence", { detail: JSON.parse((e as MessageEvent).data) })); } catch { /* ignore */ } });
        es.addEventListener("session:refresh", () => { api.me().then((m) => onMe(m)).catch(() => { /* ignore */ }); });
        // Phiên bị thu hồi (khoá tài khoản / gỡ MFA / đổi mật khẩu) — dọn luôn bản nháp cục bộ,
        // cùng lý do như nút Đăng xuất bên dưới (máy dùng chung).
        es.addEventListener("session:revoked", async () => { song = false; try { await api.logout(); } catch { /* ignore */ } xoaMoiBanNhap(); quenGoiYMoSoan(); location.reload(); });
        es.onerror = () => {
          // CLOSED = bắt tay hỏng (429/401/5xx) → trình duyệt sẽ KHÔNG tự thử lại, ta phải tự hẹn.
          // CONNECTING = đứt giữa chừng → trình duyệt tự lo, đừng dựng thêm kết nối thứ hai.
          if (!song || !es || es.readyState !== EventSource.CLOSED) return;
          es.close(); es = null;
          const cho = Math.min(60_000, 2000 * 2 ** Math.min(lan++, 5));
          hen = window.setTimeout(noi, cho);
        };
      } catch { /* ignore */ }
    };
    noi();

    return () => { song = false; if (hen) clearTimeout(hen); es?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasOne = (perm: string) => me.permissions.includes(perm) || me.permissions.includes(perm.replace(/:own$/, ":all"));
  const has = (perm?: string | string[]) => !perm || (Array.isArray(perm) ? perm.some(hasOne) : hasOne(perm));
  const visible = NAV.filter((n) => has(n.perm));
  const groups = [...new Set(visible.map((n) => n.group))];
  const active = NAV.find((n) => n.key === key);
  // Trang nav có `perm` mà tài khoản KHÔNG có → chặn render (dù gõ thẳng hash). API vẫn là chốt chặn cuối.
  const denied = !!(active?.perm && !has(active.perm));
  const onTheme = () => { toggleTheme(); setTheme(themeIcon()); };
  // #/quotes/:id (SỬA báo giá đã có) → React editor; account_hn → AccountHnView; tài khoản chi phí →
  // InternalQuoteView; #/new (TẠO mới) → NewQuoteWizard. #/redit + #/rnew là alias test → luôn React.
  const isAccountHn = me.permissions.includes("quote:hn:fill"); // người ĐIỀN HN (theo quyền, không role cứng) → view lược HN
  // Tài khoản "chi phí" (quote:internal:view) → mở báo giá CHỈ thấy bảng nội bộ (server lược). account_hn ưu tiên.
  const isInternalViewer = me.permissions.includes("quote:internal:view") && !isAccountHn;
  const reditM = key.match(/^redit\/(\d+)$/);
  const quotesM = key.match(/^quotes\/(\d+)$/);
  const isNewEditor = key === "rnew";
  // #/redit/:id là ALIAS của #/quotes/:id → phải chịu CÙNG cổng quyền. Trước đây nhánh redit lấy id
  // vô điều kiện, nên account_hn / tài khoản chi phí gõ alias là lách được view rút gọn, vào thẳng
  // trình soạn đầy đủ. (Chưa rò dữ liệu vì server đã lược ở presentQuote — nhưng đó là may, không phải cổng.)
  const anyQuoteM = reditM || quotesM;
  const editId = anyQuoteM && !isAccountHn && !isInternalViewer ? Number(anyQuoteM[1]) : undefined;
  const isEditor = isNewEditor || editId !== undefined;
  // #/rnew và #/redit/:id KHÔNG nằm trong mảng NAV → `denied` ở trên luôn false, nên trước đây gõ
  // thẳng hash là vào ngay trình soạn mở khoá kèm nút Lưu. Gác riêng cho nhánh này: tạo mới cần
  // quote:create, mở sửa cần quote:read:own. (hasOne đã tự chấp nhận bản :all.) Server vẫn là chốt cuối.
  // Kế toán (quote:read:converted) xem được báo giá KHÁCH ĐÃ CHỐT; báo giá nháp thì máy chủ 403 và trình soạn báo lỗi.
  const editorDenied = isEditor && !has(isNewEditor ? "quote:create" : ["quote:read:own", "quote:read:converted"]);
  // Tạo báo giá mới → wizard React. account_hn / tài khoản chi phí KHÔNG có quote:create nên rơi
  // xuống nhánh trang thường và bị `denied` chặn — TRƯỚC ĐÂY chúng rơi vào iframe `/app?embed=1#/new`,
  // là đường DUY NHẤT còn phụ thuộc SPA cũ (bỏ qua luôn cả cổng `denied`).
  const isWizard = key === "new" && !isAccountHn && !isInternalViewer;
  const hnEditId = isAccountHn && anyQuoteM ? Number(anyQuoteM[1]) : undefined;   // account_hn mở BG → view điền HN React
  const internalViewId = isInternalViewer && anyQuoteM ? Number(anyQuoteM[1]) : undefined;   // chi phí mở BG → view chỉ-nội-bộ
  // L72: nạp trước chunk trình soạn lúc rảnh — báo giá đầu tiên mở từ Danh sách không phải chờ khung
  // xương. Chỉ cho ai mở được trình soạn (account HN / tài khoản chi phí có view riêng).
  const moDuocTrinhSoan = has("quote:read:own") && !isAccountHn && !isInternalViewer;
  useEffect(() => { try { localStorage.setItem(GOI_Y_MO_SOAN, moDuocTrinhSoan ? "1" : "0"); } catch { /* bộ nhớ bị chặn: lần sau không nạp trước */ } }, [moDuocTrinhSoan]);
  useEffect(() => {
    if (!moDuocTrinhSoan || editorSan) return;
    const w: Partial<Pick<Window, "requestIdleCallback" | "cancelIdleCallback">> = window;
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(napEditorNgam, { timeout: 5000 }); return () => w.cancelIdleCallback?.(id); }
    const hen = window.setTimeout(napEditorNgam, 2000);   // Safari chưa có requestIdleCallback
    return () => clearTimeout(hen);
  }, [moDuocTrinhSoan]);

  return (
    <>
      <a href="#main" className="skip-link">Bỏ qua tới nội dung</a>
      <div className={`shell${anMenu ? " sb-thu-gon" : ""}`}>
        <header className="mobile-topbar" role="banner">
          <button ref={menuBtnRef} className="icon-btn" aria-label="Mở menu" aria-expanded={sbOpen} onClick={() => setSbOpen(true)}>☰</button>
          <span className="mt-title">{active?.label ?? (isEditor || quotesM ? "Báo giá" : "Quản Lý")}</span>
          <button className="icon-btn" aria-label="Đổi giao diện sáng/tối" onClick={onTheme}>{theme}</button>
        </header>
        <div className={`sidebar-backdrop${sbOpen ? " show" : ""}`} onClick={() => setSbOpen(false)} />
        <aside className={`sidebar${sbOpen ? " open" : ""}${anMenu ? " thu-gon" : ""}`} id="sidebar">
          {/* MỘT nút cho cả hai chiều: menu hiện → mấu tròn trên mép phải menu (đầu menu không còn chỗ cho nút thứ ba —
              đo: thêm 34px là tên công ty bị cắt); menu ẩn → nút ☰ trên dải 48px còn lại. Cùng phần tử nên tiêu điểm
              bàn phím ở lại trên nút sau khi bấm. Màn hẹp giấu nút này (drawer có ☰ riêng ở thanh đầu trang). */}
          <button type="button" className="sb-an-hien" aria-expanded={!anMenu} aria-keyshortcuts="Control+B Meta+B"
                  aria-label={anMenu ? `Hiện menu${unread > 0 ? ` — ${unread} thông báo chưa đọc` : ""}` : "Ẩn menu"}
                  title={anMenu ? "Hiện menu (Ctrl+B)" : "Ẩn menu cho bảng rộng thêm (Ctrl+B)"} onClick={() => setAnMenu(!anMenu)}>
            {anMenu ? "☰" : "«"}
            {anMenu && unread > 0 && <span className="sb-an-hien-cham" aria-hidden="true" />}
          </button>
          <div className="sb-head">
            <div className="sb-brand">
              <div className="sb-logo" aria-hidden="true">GN</div>
              <div className="sb-brand-chu"><h2>Quản Lý</h2><div className="org" title="Gia Nguyễn · nội bộ">Gia Nguyễn · nội bộ</div></div>
            </div>
            <button className="icon-btn" aria-label="Đổi giao diện sáng/tối" title="Sáng / Tối" onClick={onTheme}>{theme}</button>
          </div>
          <GlobalSearch me={me} query={query} setQuery={setQuery} navItems={visible} />
          <nav className="menu" aria-label="Điều hướng chính">
            {groups.map((g, gi) => (
              <div key={g}>
                <div className={`nav-group-label ${gi === 0 ? "first" : ""}`}>{g}</div>
                {visible.filter((n) => n.group === g).map((n) => (
                  <a key={n.key} className={key === n.key ? "active" : ""} href={`#/${n.key}`} {...(key === n.key ? { "aria-current": "page" as const } : {})}
                     onClick={async (e) => { e.preventDefault(); if (await guardLeave()) location.hash = `#/${n.key}`; }}>
                    {ICON[n.key]}<span title={n.label}>{n.label}</span>
                    {n.key === "notifications" && unread > 0 && <span className="badge-num" aria-label={`${unread} chưa đọc`}>{unread}</span>}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          {/* Username thường là EMAIL — chữ liền không ngắt được, bản trước tràn khỏi menu sang trang. Cắt bằng … (CSS),
              đủ chữ ở title khi rê chuột. */}
          <div className="who">
            <strong className="who-ten" title={me.displayName}>{me.displayName}</strong>
            <span className="who-tk" title={`@${me.username}`}>@{me.username}</span>
            <span className="role-pill" title={ROLE_LABEL[me.role] ?? me.role}>{ROLE_LABEL[me.role] ?? me.role}</span>
            <PhienBanChanMenu />
            {/* FE-05: chỉ nạp lại khi máy chủ đã huỷ phiên — lỗi mạng thì nói thật là CHƯA thoát. */}
            <button className="logout" onClick={async () => { if (!(await guardLeave())) return; if (!(await dangXuat(() => api.logout()))) { toast("Chưa đăng xuất được — kiểm tra mạng rồi thử lại", "error"); return; } xoaMoiBanNhap(); quenGoiYMoSoan(); phatDangXuat(); location.reload(); }}>Đăng xuất</button>
          </div>
        </aside>
        {isWizard ? (
          // Chặn quyền CẢ nhánh wizard (trước đây gõ thẳng #/new không có quote:create vẫn render rồi mới lỗi API).
          <main className="main" id="main" tabIndex={-1}>{denied ? <AccessDenied /> : <LazyBoundary key={key}><NewQuoteWizard me={me} /></LazyBoundary>}</main>
        ) : hnEditId !== undefined ? (
          <main className="main" id="main" tabIndex={-1}><LazyBoundary key={key}><AccountHnView quoteId={hnEditId} meId={me.id} /></LazyBoundary></main>
        ) : internalViewId !== undefined ? (
          <main className="main" id="main" tabIndex={-1}><LazyBoundary key={key}><InternalQuoteView quoteId={internalViewId} me={me} /></LazyBoundary></main>
        ) : isEditor ? (
          <main className="main" id="main" tabIndex={-1}>
            {editorDenied ? <AccessDenied /> : <LazyBoundary key={key}><QuoteEditorPage me={me} isNew={isNewEditor} quoteId={editId} /></LazyBoundary>}
          </main>
        ) : (
          <main className="main" id="main" tabIndex={-1}>
            {/* FE-16: lỗi render của MỘT trang chỉ khoá trang đó. `key={key}` dựng lại ranh giới lỗi mỗi khi
                đổi route — trước đây lỗi ở trang thường làm ErrorBoundary cấp App thay CẢ app (phải F5), còn
                LazyBoundary không key thì giữ failed=true sang route lazy kế tiếp cùng vị trí cây. */}
            <LazyBoundary key={key}>
            {denied ? <AccessDenied />
              : key === "dashboard" ? <DashboardPage me={me} />
              : key === "list" ? <QuoteListPage me={me} />
              : key === "customers" ? <CustomersPage me={me} query={query} />
              : key === "venues" ? <VenuesPage me={me} />
              : key === "users" ? <UsersPage me={me} onPreview={onPreview} />
              : key === "audit" ? <AuditPage />
              : key === "permissions" ? <PermissionsPage me={me} />
              : key === "projects" ? <ProjectsPage me={me} />
              : key === "invoices" ? <InvoicesPage me={me} />
              : key === "invoices-in" ? <InvoicesInPage me={me} />
              : key === "duyet-chi" ? <DuyetChiPage me={me} />
              : key === "profile" ? <ProfilePage me={me} onMe={onMe} />
              : key === "notifications" ? <NotificationsPage onBadge={refreshBadge} />
              : key === "employees" ? <EmployeesPage me={me} query={query} onQuery={setQuery} />
              : key === "new" ? <AccessDenied />
              : key === "personnel" ? <PersonnelPage me={me} query={query} onQuery={setQuery} />
              // FE-14: hash lạ (#/abc, gõ sai, link cũ) trước đây rơi vào trang Nhân sự mà KHÔNG qua cổng
              // quyền (key không có trong NAV → denied=false) → người không có quyền nhân sự thấy lỗi 403.
              : <NotFound />}
            </LazyBoundary>
          </main>
        )}
      </div>
    </>
  );
}
