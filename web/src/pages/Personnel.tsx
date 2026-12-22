import { useCallback, useEffect, useRef, useState, type ReactNode, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { api, ApiError, type HangHdns, type HangNghiemThu, type Me, type Personnel, type Summary, type Employee, type Project } from "../lib/api";
import { BangNghiemThu } from "../components/BangNghiemThu";
import { HdnsCho } from "../components/HdnsCho";
import { ChonNam, namHieuLuc, useNamDaNho, type MucNam } from "../components/ChonNam";
import { goiYHoSo, hangCoNoiDung } from "../lib/nghiemThu";
import { taiTep } from "../lib/taiTep";
import { INPUT_FIELDS, FIELD_BY_KEY, GROUPS, TABLE_COLS, SORTABLE, statusClass, type FieldSource, type FieldEdit } from "../lib/fields";
import { EMP_FIELDS } from "./Employees";
import { useDebouncedValue } from "../lib/query";
import { toast, confirmModal, fieldErrorsFrom, useEscClose } from "../lib/ui";
import { fmtMoney as fmtMoneyLib, fmtDate as fmtDateLib, toInputDate as toInputDateLib, fullDateToInput, inputToDdmm } from "../lib/format";

// Wrapper quanh lib/format: bảng này cần Ô TRỐNG khi null (fmtMoney lib trả "0") + nhận unknown từ r[k].
const fmtMoney = (v: unknown) => (v == null || v === "" ? "" : fmtMoneyLib(Number(v)));
const fmtDate = (v: unknown) => fmtDateLib(v == null ? null : String(v));
const toInputDate = (v: unknown) => toInputDateLib(v == null ? null : String(v));
const PAGE_SIZE = 50;
// Ảnh chứng từ chỉ được là data-URL ảnh base64, khớp TOÀN CHUỖI như server (src/validators.ts).
// POST /personnel/:id/payment mới chỉ kiểm TIỀN TỐ nên chuỗi kiểu `data:image/png;base64,AAA"><a …>`
// vẫn vào được CSDL; lọc lại ở đây để nó không bao giờ ra tới thuộc tính src.
// (Bản sao của safeImgSrc trong GridTable.tsx — CỐ Ý: GridTable nằm ở chunk tải-trễ của trang báo
//  giá, kéo cả engine lưới vào trang Nhân sự chỉ vì một regex là phình bundle chính.)
const safeImgSrc = (s: string | null | undefined) =>
  typeof s === "string" && /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(s) ? s : "";
// Ba trường PII đã mã hoá của hồ sơ (src/piiFields.ts). Hàng có bản mã hỏng (`piiLoi`, FILE-12) tới đây
// với ba trường này = null — hiện nhãn lỗi thay cho ô trống, để không ai tưởng là hồ sơ chưa nhập.
const PII_COLS = new Set(["salary", "idCard", "bankAccount"]);
const PII_LOI_TITLE = "Đã mã hoá nhưng KHÔNG giải mã được (sai hoặc thiếu khoá) — báo quản trị khôi phục khoá";
const nhanPiiLoi = () => <span className="status danger" data-testid="pii-loi-o" title={PII_LOI_TITLE}>⚠ Lỗi khoá</span>;
// Field LẤY TỪ DỰ ÁN — KHÔNG hiện ô nhập trong form, chỉ điền qua "Chọn dự án" (bắt buộc) rồi hiện "đã chọn".
const PROJECT_FIELDS = new Set(["projectName", "projectCode", "accountName", "company"]);

export function PersonnelPage({ me, query, onQuery }: { me: Me; query: string; onQuery?: (v: string) => void }) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("createdAt");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [editing, setEditing] = useState<Personnel | null | undefined>(undefined);
  const [tuHdns, setTuHdns] = useState<HangHdns | undefined>(undefined);   // hàng HĐNS đang lập hồ sơ (điền sẵn vào form thêm mới)

  // "#/personnel?q=<mã dự án>" — nút "Hồ sơ nhân sự" ở trang Hóa đơn đầu vào. Đọc MỘT lần rồi gỡ khỏi thanh địa chỉ.
  useEffect(() => {
    const q = new URLSearchParams(location.hash.split("?")[1] ?? "").get("q");
    if (!q) return;
    onQuery?.(q);
    history.replaceState(null, "", "#/personnel");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ lúc mở trang
  }, []);

  const canCreate = me.permissions.includes("personnel:create");
  // NGUYÊN TỬ: sửa / xóa RIÊNG (trước gộp "manage").
  const canEditAll = me.permissions.includes("personnel:edit:all");
  const canEditOwn = me.permissions.includes("personnel:edit:own");
  const canDeleteAll = me.permissions.includes("personnel:delete:all");
  const canDeleteOwn = me.permissions.includes("personnel:delete:own");
  const canEditRow = (r: Personnel) => canEditAll || (canEditOwn && r.createdById === me.id);
  const canDeleteRow = (r: Personnel) => canDeleteAll || (canDeleteOwn && r.createdById === me.id);
  const canPay = me.permissions.includes("personnel:pay"); // kế toán + admin: bấm đánh dấu thanh toán
  const canConfirm = me.permissions.includes("personnel:confirm"); // CHỈ admin: bấm xác nhận đã ký
  const canAccountingNote = me.permissions.includes("personnel:accounting-note"); // kế toán + admin: ghi "Kế toán ghi chú"
  // AI được SỬA-TẠI-CHỖ field này trên hồ sơ r (khớp đúng endpoint+quyền backend).
  const canEditField = (edit: FieldEdit | undefined, r: Personnel): boolean =>
    edit === "owner" ? (canEditAll || (canEditOwn && r.createdById === me.id))
    : edit === "accounting" ? canAccountingNote
    : edit === "admin" ? canEditAll
    : edit === "pay" ? canPay
    : edit === "confirm" ? canConfirm
    : false;
  const isMobile = useIsMobile();
  const [editCell, setEditCell] = useState<{ id: number; field: string } | null>(null);
  const [payFor, setPayFor] = useState<Personnel | null>(null);   // hồ sơ đang mở dialog thanh toán (+ảnh)

  // Lưu 1 cột sửa-tại-chỗ qua đúng endpoint theo quyền.
  const saveField = async (r: Personnel, field: string, value: string) => {
    setEditCell(null);
    const cur = String(r[field] ?? "");
    if (value === cur) return;            // không đổi → bỏ qua
    const v = value.trim() === "" ? null : value;
    try {
      if (field === "teamNote") await api.setTeamNote(r.id, v);
      else if (field === "accountingNote") await api.setAccountingNote(r.id, v);
      else if (field === "note") await api.setPersonnelNote(r.id, v);
      toast("Đã lưu", "success"); reload();
    } catch (ex) {
      // Nạp lại cả khi lỗi (soát chéo files#2): máy chủ có thể đã ghi rồi mới hỏng ở bước trả về —
      // không nạp lại thì ô cứ hiện giá trị cũ và người dùng ghi lại lần nữa.
      toast(ex instanceof ApiError ? ex.message : "Lưu thất bại", "error"); reload();
    }
  };

  // Tải qua TanStack Query (cache + dedupe + SSE invalidate). Ô tìm debounce 300ms như cũ.
  const debouncedQ = useDebouncedValue(query, query ? 300 : 0);
  useEffect(() => { setPage(1); }, [debouncedQ, sort, order]);
  // "Thư mục theo năm" như Quản lý dự án / Hóa đơn. Lọc ở MÁY CHỦ (trang này phân trang + cộng tổng lương ở đó).
  const [nam, ghiNam] = useNamDaNho("quanly.nhanSu.nam");
  const chonNam = (y: string) => { ghiNam(y); setPage(1); };
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["personnel", { q: debouncedQ, page, sort, order, nam }],
    queryFn: () => api.listPersonnel(debouncedQ, page, PAGE_SIZE, sort, order, nam),
    placeholderData: keepPreviousData,
  });
  const cacNam: MucNam[] = (data?.years ?? []).map((x) => ({ nam: String(x.value), dem: x.count }));
  // Năm đã nhớ không còn hồ sơ nào (xoá hết / sửa ngày làm việc) → về "Tất cả", đừng để trang trống mà không có nút nào sáng.
  const namMat = !!nam && !!data && !namHieuLuc(nam, cacNam);
  useEffect(() => { if (namMat) chonNam(""); });   // sau khi về "" thì namMat = false, không lặp
  const rows = data?.data ?? [];
  const meta = data?.meta ?? { total: 0, page: 1, pageCount: 1 };
  const summary: Summary = data?.summary ?? { salary: 0, pit: 0, taxableIncome: 0 };
  const soPiiLoi = summary.piiLoi ?? 0;
  const loading = isPending;
  const err = error ? (error instanceof ApiError ? error.message : "Lỗi tải dữ liệu") : "";
  const reload = () => { qc.invalidateQueries({ queryKey: ["personnel"] }); };

  const onDelete = async (r: Personnel) => {
    if (!(await confirmModal("Xóa hồ sơ", `Xóa hồ sơ "${r.fullName}"? Hành động này không thể hoàn tác.`, { danger: true, confirmText: "Xóa" }))) return;
    try { await api.deletePersonnel(r.id); toast("Đã xóa hồ sơ", "success"); reload(); }
    catch (ex) { toast(ex instanceof ApiError ? ex.message : "Xóa thất bại", "error"); }
  };

  // Tải HỢP ĐỒNG DỊCH VỤ (.docx) sinh từ mẫu công ty + dữ liệu hồ sơ. Fetch (không mở tab)
  // để hồ sơ thiếu dữ liệu còn hiện được thông báo lỗi rõ ràng từ server.
  const downloadContract = async (r: Personnel) => {
    try { await taiTep(`/api/personnel/${r.id}/contract`, `HD DV - ${r.fullName || r.id}.docx`); }
    catch (ex) { toast(ex instanceof Error && ex.message ? ex.message : "Không tải được hợp đồng", "error"); }
  };

  // ADMIN bấm cột "Xác nhận (C.Hồng)" → xác nhận đã ký / bỏ (lưu ngày hôm nay).
  const onToggleConfirm = async (r: Personnel) => {
    const signed = !!r.confirmedAt;
    const ok = await confirmModal(
      signed ? "Bỏ xác nhận đã ký" : "Xác nhận đã ký",
      signed ? `Bỏ xác nhận "đã ký" cho "${r.fullName}"?`
             : `Xác nhận ĐÃ KÝ cho "${r.fullName}" (ghi ngày hôm nay)?`,
      { confirmText: signed ? "Bỏ xác nhận" : "Đã ký", danger: signed },
    );
    if (!ok) return;
    try { await api.markConfirm(r.id, !signed); toast(signed ? "Đã bỏ xác nhận" : "Đã xác nhận đã ký", "success"); reload(); }
    catch (ex) { toast(ex instanceof ApiError ? ex.message : "Thao tác thất bại", "error"); reload(); }   // xem saveField
  };

  const toggleSort = (k: string) => {
    if (!SORTABLE.has(k)) return;
    if (sort === k) setOrder((o) => (o === "asc" ? "desc" : "asc"));
    else { setSort(k); setOrder("asc"); }
  };

  const srcCls = (s?: FieldSource) => (s === "formula" ? "col-formula" : s === "ref-project" ? "col-ref" : "");
  // Màu header TỪNG CỘT — khớp y file Excel gốc (hồng/vàng; các cột còn lại để trắng).
  const HDR_COLOR: Record<string, "pink" | "yellow"> = {
    taxCode: "pink", birthYear: "pink", idCard: "pink", idIssueDate: "pink", idIssuePlace: "pink",
    address: "pink", bankAccount: "pink", bankName: "pink", phone: "pink",
    salary: "yellow", pit: "yellow", taxableIncome: "yellow",
    workStart: "yellow", workEnd: "yellow", workLocation: "yellow", projectName: "yellow",
    projectCode: "yellow", teamNote: "yellow", accountName: "yellow", company: "yellow",
    projectNameContract: "yellow",
    laborContractNo: "pink", laborContractDate: "pink", salesContractNo: "pink",
    salesContractDate: "pink", purchaseOrder: "pink", preTaxAmount: "pink", accountingNote: "pink",
    payment: "yellow", confirmed: "yellow",
  };
  const hdrCls = (k: string) => (HDR_COLOR[k] ? `hdr-${HDR_COLOR[k]}` : "");
  const STT_OF = (idx: number) => (meta.page - 1) * PAGE_SIZE + idx + 1;

  const renderCell = (k: string, r: Personnel, first: boolean) => {
    const f = FIELD_BY_KEY[k];
    const v = r[k];
    const cls = [first ? "sticky-2" : "", f?.type === "money" ? "num" : "", srcCls(f?.source)].filter(Boolean).join(" ");

    // THANH TOÁN: KẾ TOÁN (canPay) bấm → mở dialog đánh dấu + UP ẢNH chứng từ. Người khác chỉ xem badge.
    if (k === "payment") {
      const paid = !!r.paidAt;
      const dateStr = paid ? fmtDate(r.paidAt) : "";
      const by = (r.paidBy as { displayName?: string } | undefined)?.displayName;
      const title = paid ? `Đã thanh toán ${dateStr}${by ? ` · ${by}` : ""}${canPay ? " — bấm để xem/sửa + ảnh" : ""}` : (canPay ? "Bấm để đánh dấu + đính ảnh chứng từ" : "Chưa thanh toán");
      const inner = paid
        ? <><span className="status ok">Đã thanh toán</span>{dateStr && <span className="pay-date">{dateStr}</span>}{r.hasPaymentProof ? <span title="Có ảnh chứng từ"> 📎</span> : null}</>
        : <span className="status danger">Chưa thanh toán</span>;
      return (
        <td key={k} className={`pay-cell ${cls}`}>
          {canPay
            ? <button type="button" className="pay-btn" onClick={() => setPayFor(r)} title={title}>{inner}</button>
            : <span title={title}>{inner}</span>}
        </td>
      );
    }

    // XÁC NHẬN (C.Hồng): nút CHỈ cho ADMIN (canConfirm) bấm → đã ký / bỏ (kèm ngày). Người khác chỉ xem.
    if (k === "confirmed") {
      const signed = !!r.confirmedAt;
      const dateStr = signed ? fmtDate(r.confirmedAt) : "";
      const by = (r.confirmedBy as { displayName?: string } | undefined)?.displayName;
      const title = signed
        ? `Đã ký ${dateStr}${by ? ` · ${by}` : ""}${canConfirm ? " — bấm để bỏ" : ""}`
        : (canConfirm ? "Bấm để xác nhận đã ký" : "Chưa ký");
      const inner = signed
        ? <><span className="status ok">Đã ký</span>{dateStr && <span className="pay-date">{dateStr}</span>}</>
        : (canConfirm ? <span className="status neutral">Xác nhận đã ký</span> : <span className="muted">—</span>);
      return (
        <td key={k} className={`pay-cell ${cls}`}>
          {canConfirm
            ? <button type="button" className="pay-btn" onClick={() => onToggleConfirm(r)} title={title}>{inner}</button>
            : <span title={title}>{inner}</span>}
        </td>
      );
    }

    // SỬA-TẠI-CHỖ theo QUYỀN: Team ghi chú (account chủ dòng) · Kế toán ghi chú (kế toán) · Note (admin).
    if (f && (f.edit === "owner" || f.edit === "accounting" || f.edit === "admin")) {
      const editable = canEditField(f.edit, r);
      const text = v == null || v === "" ? "" : String(v);
      if (editCell?.id === r.id && editCell.field === k) {
        return <td key={k} className={cls}><InlineInput initial={text} multiline={f.type === "textarea"} onDone={(val) => saveField(r, k, val)} onCancel={() => setEditCell(null)} /></td>;
      }
      return (
        <td key={k} className={cls}>
          {editable
            ? <span className="inline-edit" role="button" tabIndex={0} title="Bấm để sửa" onClick={() => setEditCell({ id: r.id, field: k })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setEditCell({ id: r.id, field: k }); } }}>{text || <span className="muted ie-add">+ ghi…</span>}</span>
            : (text || <span className="muted">—</span>)}
        </td>
      );
    }

    let content: ReactNode;
    if (r.piiLoi && PII_COLS.has(k)) content = nhanPiiLoi();
    else if (f?.type === "money") content = fmtMoney(v);
    else if (f?.type === "date") content = fmtDate(v);
    else if (f?.type === "status") content = v ? <span className={`status ${statusClass(v)}`}>{String(v)}</span> : <span className="muted">—</span>;
    else content = v == null || v === "" ? "" : String(v);
    return <td key={k} className={cls}>{content}</td>;
  };

  // GIÁ TRỊ 1 cột cho THẺ (mobile) — tái dùng đúng logic sửa-tại-chỗ/thanh toán/xác nhận theo quyền.
  const cardValue = (k: string, r: Personnel): ReactNode => {
    const f = FIELD_BY_KEY[k];
    const v = r[k];
    if (k === "payment") {
      const paid = !!r.paidAt;
      const badge = paid ? <span className="status ok">Đã TT{r.paidAt ? ` ${fmtDate(r.paidAt)}` : ""}{r.hasPaymentProof ? " 📎" : ""}</span> : <span className="status danger">Chưa TT</span>;
      return canPay ? <button type="button" className="pay-btn" onClick={() => setPayFor(r)}>{badge}</button> : badge;
    }
    if (k === "confirmed") {
      const signed = !!r.confirmedAt;
      const badge = signed ? <span className="status ok">Đã ký</span> : (canConfirm ? <span className="status neutral">Xác nhận ký</span> : <span className="muted">—</span>);
      return canConfirm ? <button type="button" className="pay-btn" onClick={() => onToggleConfirm(r)}>{badge}</button> : badge;
    }
    if (f && (f.edit === "owner" || f.edit === "accounting" || f.edit === "admin")) {
      const editable = canEditField(f.edit, r);
      const text = v == null || v === "" ? "" : String(v);
      if (editCell?.id === r.id && editCell.field === k) return <InlineInput initial={text} multiline={f.type === "textarea"} onDone={(val) => saveField(r, k, val)} onCancel={() => setEditCell(null)} />;
      return editable
        ? <span className="inline-edit" role="button" tabIndex={0} title="Bấm để sửa" onClick={() => setEditCell({ id: r.id, field: k })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setEditCell({ id: r.id, field: k }); } }}>{text || <span className="muted ie-add">+ ghi…</span>}</span>
        : (text || <span className="muted">—</span>);
    }
    if (r.piiLoi && PII_COLS.has(k)) return nhanPiiLoi();
    if (f?.type === "money") return v ? fmtMoney(v) + " đ" : <span className="muted">—</span>;
    if (f?.type === "date") return fmtDate(v) || <span className="muted">—</span>;
    return v == null || v === "" ? <span className="muted">—</span> : String(v);
  };

  return (
    <div>
      <h1>Nhân sự</h1>
      <p className="muted page-sub">Hồ sơ nhân sự theo dự án đã chốt — lương, thuế TNCN, thanh toán và ký chứng từ.</p>
      <div className="src-legend">
        <span className="chip chip-input">🟡 Nhập tay</span>
        <span className="chip chip-ref">🩷 Tự lấy từ Dự án (theo Mã dự án)</span>
        <span className="chip chip-formula">🔵 Tự tính (Thuế = Lương/9 · Thu nhập = Lương×10/9)</span>
      </div>
      <div className="toolbar">
        {/* Ô tìm dùng CHUNG state query với ô tìm sidebar (GlobalSearch) — gõ ở đâu cũng lọc như nhau. */}
        <input name="q" className="grow" type="search" aria-label="Tìm hồ sơ" placeholder="Tìm theo tên, MST, dự án…" value={query} onChange={(e) => onQuery?.(e.target.value)} />
        {!canCreate && <span className="badge">Chỉ xem</span>}
        <span className="spacer" />
        {canCreate && <button className="btn btn-primary" onClick={() => setEditing(null)}>+ Thêm hồ sơ</button>}
      </div>

      {err && <div className="err">⚠ {err} <button className="btn btn-sm" onClick={() => refetch()}>Thử lại</button></div>}

      <ChonNam cacNam={cacNam} nam={nam} chon={chonNam} tong={cacNam.reduce((s, x) => s + x.dem, 0)}
        goiY={(n) => `Hồ sơ bắt đầu làm việc trong năm ${n} (chưa nhập ngày làm việc thì tính theo ngày tạo hồ sơ)`} />

      <HdnsCho q={debouncedQ} onLap={canCreate ? (h) => { setTuHdns(h); setEditing(null); } : undefined} />

      {loading ? (
        <div className="skeleton-wrap">{Array.from({ length: 6 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div>
      ) : rows.length === 0 ? (
        <div className="empty">
          {query ? `Không tìm thấy hồ sơ khớp${nam ? ` trong năm ${nam}` : ""}.` : "Chưa có hồ sơ nào."}
          {query && nam && <div style={{ marginTop: 12 }}><button type="button" className="btn" onClick={() => chonNam("")}>Tìm ở tất cả các năm</button></div>}
          {!query && canCreate && <div style={{ marginTop: 12 }}><button className="btn btn-primary" onClick={() => setEditing(null)}>+ Thêm hồ sơ</button></div>}
        </div>
      ) : isMobile ? (
        /* MOBILE: mỗi hồ sơ 1 THẺ (label : value), sửa-tại-chỗ đúng ô theo role — không phải cuộn bảng rộng. */
        <div className="prs-cards">
          {rows.map((r, idx) => (
            <div className="prs-card" key={r.id}>
              <div className="prs-card-head">
                <strong>{STT_OF(idx)}. {r.fullName}</strong>
                <span className="prs-card-actions">
                  <button className="btn btn-sm" onClick={() => setEditing(r)}>{canEditRow(r) && !r.piiLoi ? "Sửa" : "Xem"}</button>
                  <button className="btn btn-sm" title="Tải Hợp đồng dịch vụ (.docx)" onClick={() => downloadContract(r)}>Tải HĐ</button>
                  {canDeleteRow(r) && <button className="btn btn-sm btn-danger" onClick={() => onDelete(r)}>Xóa</button>}
                </span>
              </div>
              <dl className="prs-card-body">
                {TABLE_COLS.filter((k) => k !== "fullName").map((k) => (
                  <div className="prs-crow" key={k}><dt>{FIELD_BY_KEY[k]?.label ?? k}</dt><dd>{cardValue(k, r)}</dd></div>
                ))}
                <div className="prs-crow"><dt>Người tạo</dt><dd>{r.createdBy?.displayName ?? "—"}</dd></div>
              </dl>
            </div>
          ))}
        </div>
      ) : (
        <div className="tbl-wrap">
          <table>
            <thead>
              {/* Hàng 1: STT + các cột (cột 15+16 gộp dưới 1 ô "THỜI GIAN LÀM VIỆC") */}
              <tr>
                <th rowSpan={2} scope="col" className="sticky-1 hdr-stt">STT</th>
                {TABLE_COLS.map((k, i) => {
                  if (k === "workEnd") return null;   // nằm dưới ô gộp "THỜI GIAN LÀM VIỆC" (xử lý ở workStart)
                  const f = FIELD_BY_KEY[k];
                  const color = hdrCls(k);
                  if (k === "workStart") {
                    return <th key="tglv" colSpan={2} scope="colgroup" className={["merged", color].filter(Boolean).join(" ")}>THỜI GIAN LÀM VIỆC</th>;
                  }
                  const sortable = SORTABLE.has(k);
                  const arrow = sort === k ? (order === "asc" ? " ▲" : " ▼") : "";
                  return (
                    <th key={k} rowSpan={2} scope="col" className={[i === 0 ? "sticky-2" : "", f?.type === "money" ? "num" : "", sortable ? "sortable" : "", color].filter(Boolean).join(" ")}
                        aria-sort={sortable ? (sort === k ? (order === "asc" ? "ascending" : "descending") : "none") : undefined}
                        tabIndex={sortable ? 0 : undefined}
                        onKeyDown={sortable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSort(k); } } : undefined}
                        onClick={() => toggleSort(k)} title={sortable ? "Bấm để sắp xếp" : f?.source === "ref-project" ? "Tự lấy từ Dự án theo Mã dự án" : f?.source === "formula" ? "Tự tính từ Lương" : f?.source === "action" ? (k === "confirmed" ? "Admin bấm để xác nhận đã ký (có ngày)" : "Kế toán bấm để đánh dấu đã thanh toán (có ngày)") : undefined}>
                      {f?.label ?? k}{arrow}
                    </th>
                  );
                })}
                <th rowSpan={2} scope="col">Người tạo</th>
                <th rowSpan={2} scope="col" className="actions">Thao tác</th>
              </tr>
              {/* Hàng 2: chỉ 2 cột con của "THỜI GIAN LÀM VIỆC" — sắp xếp được theo ngày */}
              <tr>
                <th scope="col" className={[hdrCls("workStart"), "sortable"].filter(Boolean).join(" ")} aria-sort={sort === "workStart" ? (order === "asc" ? "ascending" : "descending") : "none"} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSort("workStart"); } }} onClick={() => toggleSort("workStart")} title="Bấm để sắp xếp">Ngày bắt đầu{sort === "workStart" ? (order === "asc" ? " ▲" : " ▼") : ""}</th>
                <th scope="col" className={[hdrCls("workEnd"), "sortable"].filter(Boolean).join(" ")} aria-sort={sort === "workEnd" ? (order === "asc" ? "ascending" : "descending") : "none"} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSort("workEnd"); } }} onClick={() => toggleSort("workEnd")} title="Bấm để sắp xếp">Ngày kết thúc{sort === "workEnd" ? (order === "asc" ? " ▲" : " ▼") : ""}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => (
                <tr key={r.id}>
                  <td className="sticky-1 num">{STT_OF(idx)}</td>
                  {TABLE_COLS.map((k, i) => renderCell(k, r, i === 0))}
                  <td className="muted">{r.createdBy?.displayName ?? ""}</td>
                  <td className="row-actions">
                    <button className="btn btn-sm" onClick={() => setEditing(r)}>{canEditRow(r) && !r.piiLoi ? "Sửa" : "Xem"}</button>
                    <button className="btn btn-sm" title="Tải Hợp đồng dịch vụ (.docx) — điền sẵn từ hồ sơ; phiếu chi chỉ kèm khi đã thanh toán" onClick={() => downloadContract(r)}>Tải HĐ</button>
                    {/* Xóa theo quyền DELETE (khớp thẻ mobile + backend) — không dùng quyền edit. */}
                    {canDeleteRow(r) && <button className="btn btn-sm btn-danger" onClick={() => onDelete(r)}>Xóa</button>}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="sum-row">
                <td className="sticky-1" />
                {/* GHIM tổng vào ô sticky (luôn hiện) — vì cột Lương/Thuế/TN nằm xa phải, cuộn ngang mới thấy. */}
                <td className="sticky-2 sum-label">
                  <strong>Tổng (toàn bộ lọc)</strong>
                  <span className="sum-inline">Σ Lương {fmtMoney(summary.salary)} · Thuế {fmtMoney(summary.pit)} · TNCT {fmtMoney(summary.taxableIncome)}{soPiiLoi > 0 ? ` · ⚠ thiếu ${soPiiLoi} hồ sơ lỗi khoá` : ""}</span>
                </td>
                {TABLE_COLS.slice(1).map((k) => (
                  <td key={k} className={FIELD_BY_KEY[k]?.type === "money" ? "num" : ""}>
                    {k === "salary" ? <strong>{fmtMoney(summary.salary)}</strong>
                      : k === "pit" ? <strong>{fmtMoney(summary.pit)}</strong>
                      : k === "taxableIncome" ? <strong>{fmtMoney(summary.taxableIncome)}</strong>
                      : ""}
                  </td>
                ))}
                <td /><td className="actions-foot" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* TỔNG (toàn bộ lọc) — luôn hiện rõ DƯỚI bảng/thẻ, không bị cuộn ngang che như dòng tổng trong bảng.
          CHỐT pattern: .prs-total là "tổng-CUỐI-bảng" của trang này (khác .stat-row/<Stat> đầu trang ở Hóa đơn) — cố ý giữ, đừng đổi sang stat-card. */}
      {/* Tổng THIẾU (soát chéo files#1): hồ sơ có bản mã không giải mã được bị cộng như 0. Trước FILE-12
          cả trang lỗi 500 nên ai cũng biết; nay phải nói ra, nếu không số thiếu trông y như số thật. */}
      {soPiiLoi > 0 && (
        <div className="err" role="alert" data-testid="pii-loi-tong">
          ⚠ Tổng THIẾU lương của {soPiiLoi} hồ sơ có dữ liệu mã hoá KHÔNG giải mã được (sai hoặc thiếu khoá) — Σ Lương,
          Σ Thuế TNCN, Σ Thu nhập chịu thuế dưới đây chưa gồm các hồ sơ đó. Báo quản trị khôi phục khoá.
        </div>
      )}
      <div className="prs-total" role="status">
        <span><b>{meta.total}</b> hồ sơ</span>
        <span>Σ Lương: <b>{fmtMoney(summary.salary)} đ</b></span>
        <span>Σ Thuế TNCN: <b>{fmtMoney(summary.pit)} đ</b></span>
        <span>Σ Thu nhập chịu thuế: <b>{fmtMoney(summary.taxableIncome)} đ</b></span>
      </div>
      {rows.length > 0 && (
        <div className="list-foot">
          <span className="muted">Hiển thị {(meta.page - 1) * PAGE_SIZE + 1}–{(meta.page - 1) * PAGE_SIZE + rows.length} / {meta.total}</span>
          {meta.pageCount > 1 && (
            <div className="pager">
              <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Trước</button>
              <span className="muted">Trang {meta.page}/{meta.pageCount}</span>
              <button className="btn btn-sm" disabled={page >= meta.pageCount} onClick={() => setPage((p) => p + 1)}>Sau →</button>
            </div>
          )}
        </div>
      )}

      {editing !== undefined && (
        <RecordForm
          rec={editing}
          tuHdns={editing === null ? tuHdns : undefined}
          readOnly={editing !== null && !canEditRow(editing)}
          onClose={() => { setEditing(undefined); setTuHdns(undefined); }}
          onSaved={() => { setEditing(undefined); setTuHdns(undefined); reload(); }}
        />
      )}

      {payFor && <PaymentDialog rec={payFor} onClose={() => setPayFor(null)} onDone={() => { setPayFor(null); reload(); }} onLoi={reload} />}
    </div>
  );
}

// Theo dõi màn hình hẹp (≤ 820px) → đổi sang dạng THẺ (responsive).
function useIsMobile() {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 820px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 820px)");
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return m;
}

// Ô nhập sửa-tại-chỗ: tự focus, Enter/blur = lưu, Escape = hủy (textarea: Ctrl/Cmd+Enter = lưu).
function InlineInput({ initial, multiline, onDone, onCancel }: { initial: string; multiline?: boolean; onDone: (v: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select?.(); }, []);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onCancel(); }
    else if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); onDone(v); }
  };
  return multiline
    ? <textarea name="giaTri" ref={ref as Ref<HTMLTextAreaElement>} className="inline-edit-input" rows={2} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => onDone(v)} onKeyDown={onKeyDown} />
    : <input name="giaTri" ref={ref as Ref<HTMLInputElement>} className="inline-edit-input" type="text" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => onDone(v)} onKeyDown={onKeyDown} />;
}

// Nén ảnh phía client: resize ≤ 1280px + JPEG 0.7 → data URL nhỏ (~50–200KB) để lưu base64 (S3 chưa bật).
function compressImage(file: File, maxDim = 1280, quality = 0.7): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (Math.max(width, height) > maxDim) { const s = maxDim / Math.max(width, height); width = Math.round(width * s); height = Math.round(height * s); }
      const c = document.createElement("canvas"); c.width = width; c.height = height;
      const ctx = c.getContext("2d");
      if (!ctx) return reject(new Error("canvas"));
      ctx.drawImage(img, 0, 0, width, height);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Ảnh không đọc được")); };
    img.src = url;
  });
}

// Dialog THANH TOÁN: kế toán đánh dấu đã/bỏ + đính/xem ẢNH chứng từ (nén client, lưu base64).
export function PaymentDialog({ rec, onClose, onDone, onLoi }: { rec: Personnel; onClose: () => void; onDone: () => void; onLoi?: () => void }) {
  const paid = !!rec.paidAt;
  const [proof, setProof] = useState<string | null>(null);     // ảnh MỚI chọn (base64)
  const [existing, setExisting] = useState<string | null>(null); // ảnh ĐÃ CÓ (tải on-demand)
  // Ba trạng thái TÁCH BẠCH cho ảnh đã có: đang tải / lỗi tải / thật sự không có. Trước đây catch
  // nuốt im lặng nên tải hỏng (mạng chập chờn, ảnh nặng, 500 giải mã) rơi vào đúng nhánh "Chưa có
  // ảnh chứng từ" — nói NGƯỢC với cái kẹp giấy 📎 vừa hiện ở bảng, và kế toán đi kết luận sai về
  // một chứng từ TIỀN. Phát hiện qua ultracode audit 2026-09-07.
  const [proofLoading, setProofLoading] = useState(false);
  const [proofErr, setProofErr] = useState("");
  const [proofTry, setProofTry] = useState(0);
  const [busy, setBusy] = useState(false);
  useEscClose(onClose); // ESC đóng — đồng bộ hành xử với RecordForm
  useEffect(() => {
    if (!rec.hasPaymentProof) return;
    let alive = true;
    setProofLoading(true); setProofErr("");
    api.getPaymentProof(rec.id)
      .then((r) => { if (alive) setExisting(r.paymentProof); })
      .catch((ex) => { if (alive) setProofErr(ex instanceof ApiError ? ex.message : "Không tải được ảnh chứng từ"); })
      .finally(() => { if (alive) setProofLoading(false); });
    return () => { alive = false; };
  }, [rec, proofTry]);
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (!file.type.startsWith("image/")) { toast("Chỉ chọn ảnh (png/jpg/webp)", "error"); return; }
    try { setProof(await compressImage(file)); } catch { toast("Ảnh không hợp lệ", "error"); }
  };
  const mark = async (markPaid: boolean) => {
    setBusy(true);
    try { await api.markPayment(rec.id, markPaid, markPaid ? (proof || undefined) : undefined); toast(markPaid ? "Đã đánh dấu thanh toán" : "Đã bỏ đánh dấu", "success"); onDone(); }
    // Lỗi: hộp thoại GIỮ NGUYÊN (còn ảnh vừa chọn để thử lại) nhưng danh sách phía sau nạp lại — máy
    // chủ có thể đã ghi paidAt rồi mới hỏng ở bước trả về (soát chéo files#2).
    catch (ex) { toast(ex instanceof ApiError ? ex.message : "Thao tác thất bại", "error"); setBusy(false); onLoi?.(); }
  };
  const shown = proof || existing;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-sm" role="dialog" aria-modal="true" aria-label="Thanh toán" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h3>Thanh toán — {rec.fullName}</h3><button className="x" onClick={onClose} aria-label="Đóng">✕</button></div>
        <div className="modal-body">
          <p className="muted" style={{ marginTop: 0 }}>{paid ? `Trạng thái: ĐÃ thanh toán${(rec.paidBy as { displayName?: string } | undefined)?.displayName ? ` · ${(rec.paidBy as { displayName?: string }).displayName}` : ""}.` : "Trạng thái: CHƯA thanh toán."}</p>
          {!paid && <label className="full"><span>Ảnh chứng từ (tùy chọn — sẽ nén tự động)</span><input name="anhChungTu" type="file" accept="image/png,image/jpeg,image/webp" onChange={onFile} /></label>}
          {shown && <div className="pay-proof"><img src={safeImgSrc(shown)} alt="ảnh chứng từ thanh toán" /></div>}
          {!shown && proofLoading && <div className="skeleton-wrap" aria-busy="true"><div className="skeleton-row" /><div className="skeleton-row" /></div>}
          {!shown && !proofLoading && proofErr && (
            <p className="err" role="alert">{proofErr} <button type="button" className="btn btn-sm" onClick={() => setProofTry((n) => n + 1)}>Thử lại</button></p>
          )}
          {paid && !shown && !proofLoading && !proofErr && !rec.hasPaymentProof && <p className="muted">Chưa có ảnh chứng từ.</p>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Đóng</button>
          {paid
            // Hỏi lại trước khi bỏ: nút đỏ nằm ngay trong hộp thoại, một cú bấm lỡ tay là hồ sơ về
            // "Chưa thanh toán" và rời khỏi ảnh chứng từ (FILE-01). Ảnh vẫn còn trong kho, nhưng giao
            // diện không còn đường nào mở lại nó.
            ? <button className="btn btn-danger" disabled={busy} onClick={async () => { if (await confirmModal("Bỏ đánh dấu thanh toán", `Bỏ đánh dấu ĐÃ thanh toán cho "${rec.fullName}"? Ảnh chứng từ sẽ không còn gắn với hồ sơ này.`, { danger: true, confirmText: "Bỏ đánh dấu" })) mark(false); }}>{busy ? "…" : "Bỏ đánh dấu"}</button>
            : <button className="btn btn-primary" disabled={busy} onClick={() => mark(true)}>{busy ? "Đang lưu…" : "Đánh dấu đã thanh toán"}</button>}
        </div>
      </div>
    </div>
  );
}

function RecordForm({ rec, tuHdns, readOnly: readOnlyTheoQuyen, onClose, onSaved }: {
  rec: Personnel | null; tuHdns?: HangHdns; readOnly: boolean; onClose: () => void; onSaved: () => void;
}) {
  const [goiY] = useState(() => (tuHdns && !rec ? goiYHoSo(tuHdns) : null));   // điền sẵn từ hàng HĐNS của báo giá
  // Hồ sơ có bản mã PII hỏng (piiLoi — lương/CCCD/STK tới đây = null) chỉ được XEM, cùng nếp EmployeeForm:
  // gửi lại form là gửi ba ô trống đè lên bản mã (máy chủ chặn 409; đây là lớp thứ hai để người dùng hiểu vì sao).
  const readOnly = readOnlyTheoQuyen || !!rec?.piiLoi;
  const buildInitial = () => {
    const init: Record<string, string> = {};
    for (const f of INPUT_FIELDS) {
      const v = rec ? rec[f.key] : "";
      init[f.key] = f.type === "date" ? toInputDate(v) : v == null ? "" : String(v);
    }
    return { ...init, ...goiY?.form };
  };
  const [nghiemThu, setNghiemThu] = useState<HangNghiemThu[]>(() => (rec ? (rec.acceptanceItems as HangNghiemThu[] | null) ?? [] : goiY?.nghiemThu ?? []));
  const [form, setForm] = useState<Record<string, string>>(buildInitial);
  const [err, setErr] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const set = (k: string, v: string) => { dirty.current = true; setForm((s) => ({ ...s, [k]: v })); setFieldErrors((fe) => (fe[k] ? { ...fe, [k]: "" } : fe)); };

  // Đóng có bảo vệ: nếu đã sửa mà chưa lưu → hỏi trước khi bỏ (chống mất dữ liệu khi
  // bấm nền / Đóng / Escape).
  const guardedClose = useCallback(async () => {
    if (dirty.current && !readOnly && !(await confirmModal("Bỏ thay đổi?", "Bạn có thay đổi chưa lưu. Đóng và bỏ hết?", { danger: true, confirmText: "Đóng, bỏ thay đổi" }))) return;
    onClose();
  }, [readOnly, onClose]);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") void guardedClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [guardedClose]);

  // Đổi sang dự án khác thì hồ sơ không còn là của hàng HĐNS này (máy chủ từ chối liên kết lệch dự án).
  const conNguonHdns = !!tuHdns && form.projectCode === tuHdns.projectCode;
  const save = async () => {
    setErr(""); setFieldErrors({}); setSaving(true);
    try {
      const gui = { ...form, acceptanceItems: nghiemThu.filter(hangCoNoiDung) };
      const kq = rec ? await api.updatePersonnel(rec.id, gui)
        : await api.createPersonnel(tuHdns?.rid && conNguonHdns ? { ...gui, source: { quoteId: tuHdns.quoteId, side: tuHdns.side, rid: tuHdns.rid } } : gui);
      const soMoi = !form.laborContractNo.trim() && kq?.laborContractNo ? ` — số hợp đồng ${String(kq.laborContractNo)}` : "";
      toast((rec ? "Đã lưu thay đổi" : "Đã thêm hồ sơ") + soMoi, "success");
      onSaved();
    } catch (ex) {
      const fe = fieldErrorsFrom(ex);
      setFieldErrors(fe);
      setErr(Object.keys(fe).length ? "Vui lòng kiểm tra các ô được tô đỏ." : (ex instanceof ApiError ? ex.message : "Lưu thất bại"));
      setSaving(false);
    }
  };

  const title = rec ? (readOnly ? "Xem hồ sơ" : "Sửa hồ sơ") : "Thêm hồ sơ";

  return (
    <div className="modal-backdrop" onClick={() => void guardedClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="pf-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 id="pf-title">{title}</h3>
          <button className="x" onClick={() => void guardedClose()} aria-label="Đóng">✕</button>
        </div>
        <div className="modal-body">
          {rec?.piiLoi ? (
            <div className="err" role="alert" data-testid="pii-loi">
              ⚠️ Lương / CCCD / số tài khoản của hồ sơ này đã mã hoá nhưng KHÔNG giải mã được (sai hoặc thiếu khoá). Hồ
              sơ tạm chỉ xem được để khỏi xoá mất dữ liệu — báo quản trị khôi phục khoá rồi sửa lại.
            </div>
          ) : null}
          {tuHdns && !conNguonHdns && <p className="hdns-nguon">Đã đổi dự án nên hồ sơ này không tính cho hàng HĐNS <b>{tuHdns.name}</b> của {tuHdns.projectCode} nữa.</p>}
          {tuHdns && conNguonHdns && <p className="hdns-nguon">Lập từ hàng HĐNS: <b>{tuHdns.name}</b> — {fmtMoney(tuHdns.amount)} đ{tuHdns.soHoSo ? ` (đã có ${tuHdns.soHoSo} hồ sơ${tuHdns.conLaiAn ? "" : `, còn ${fmtMoney(tuHdns.conLai)} đ`})` : ""}. Các ô dưới đã điền sẵn, sửa lại được.</p>}
          {/* Chọn DỰ ÁN (BẮT BUỘC) — hiện cả khi tạo/sửa/xem. Chọn xong hiện "✓ đã chọn"; KHÔNG hiện ô riêng cho Tên/Mã dự án·Account·CTY (tự điền ngầm). */}
          <ProjectPicker
            selected={{ projectCode: form.projectCode, projectName: form.projectName, accountName: form.accountName, company: form.company }}
            readOnly={readOnly}
            onPick={(p) => { dirty.current = true; setForm((s) => ({ ...s, projectName: p.projectName, projectCode: p.projectCode, accountName: p.accountName, company: p.company, projectNameContract: p.projectName })); toast(`Đã chọn dự án "${p.projectCode}"`, "success"); }}
            onClear={() => { dirty.current = true; setForm((s) => ({ ...s, projectName: "", projectCode: "", accountName: "", company: "", projectNameContract: "" })); }}
          />
          {!rec && !readOnly && (
            <EmployeePicker onPick={(emp) => {
              dirty.current = true;
              setForm((s) => {
                const next = { ...s };
                for (const f of EMP_FIELDS) {
                  const v = emp[f.key];
                  next[f.key] = f.type === "date" ? toInputDate(v) : (v == null ? "" : String(v));
                }
                return next;
              });
              toast(`Đã điền thông tin của "${emp.fullName}"`, "success");
            }} />
          )}
          {GROUPS.filter((g) => INPUT_FIELDS.some((f) => f.group === g && !PROJECT_FIELDS.has(f.key))).map((g, gi) => (
            <fieldset key={g}>
              <legend>{g}</legend>
              <div className="grid">
                {INPUT_FIELDS.filter((f) => f.group === g && !PROJECT_FIELDS.has(f.key)).map((f, idx) => {
                  const isMoney = f.type === "money" || f.type === "number";
                  const isFirst = gi === 0 && idx === 0;
                  const fErr = fieldErrors[f.key];
                  const moneyVal = isMoney && form[f.key] !== "" && !isNaN(Number(form[f.key])) ? Number(form[f.key]) : null;
                  return (
                    <label key={f.key} className={f.type === "textarea" ? "full" : ""}>
                      <span>{f.label}{f.key === "fullName" && <b className="req"> *</b>}{f.type === "money" && <em className="unit"> (đ)</em>}</span>
                      {f.type === "textarea" ? (
                        <textarea autoComplete="off" name={f.key} value={form[f.key]} disabled={readOnly} aria-invalid={fErr ? true : undefined} onChange={(e) => set(f.key, e.target.value)} />
                      ) : f.key === "birthYear" ? (
                        // NGÀY SINH: lịch chọn ngày (đủ dd/mm/yyyy cho hợp đồng). Trường DB là text —
                        // dữ liệu cũ chỉ có năm ("1995") giữ nguyên nếu không chọn lại (input trống + nhắc).
                        <>
                          <input autoComplete="off" name={f.key} type="date" value={fullDateToInput(form[f.key])} disabled={readOnly} aria-invalid={fErr ? true : undefined}
                            onChange={(e) => set(f.key, inputToDdmm(e.target.value))} />
                          {form[f.key] && !fullDateToInput(form[f.key]) && (
                            <em className="unit">Đang lưu: “{form[f.key]}” (chỉ năm) — chọn ngày để có đủ ngày/tháng/năm in hợp đồng.</em>
                          )}
                        </>
                      ) : (
                        <input
                          ref={isFirst ? firstRef : undefined}
                          name={f.key} autoComplete="off"
                          type={f.type === "date" ? "date" : isMoney ? "number" : "text"}
                          placeholder={f.ph}
                          {...(isMoney ? { min: "0", step: "1000", inputMode: "numeric" as const } : {})}
                          value={form[f.key]} disabled={readOnly} aria-invalid={fErr ? true : undefined} onChange={(e) => set(f.key, e.target.value)}
                        />
                      )}
                      {moneyVal != null && <small className="muted">= {moneyVal.toLocaleString("vi-VN")} đ</small>}
                      {fErr && <div className="field-err">{fErr}</div>}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <BangNghiemThu ds={nghiemThu} luong={Number(form.salary) || 0} readOnly={readOnly} loi={fieldErrors.acceptanceItems}
                         onDoi={(ds) => { dirty.current = true; setNghiemThu(ds); setFieldErrors((fe) => (fe.acceptanceItems ? { ...fe, acceptanceItems: "" } : fe)); }}
                         onLayTong={(tong) => set("salary", String(tong))} />
        </div>
        {err && <div className="err">⚠ {err}</div>}
        <div className="modal-foot">
          {!readOnly && !form.projectCode && <span className="foot-hint">⚠ Cần chọn dự án trước khi lưu</span>}
          <button className="btn" onClick={() => void guardedClose()}>Đóng</button>
          {!readOnly && (
            <button className="btn btn-primary" disabled={saving || !form.fullName.trim() || !form.projectCode} onClick={save}>
              {saving ? "Đang lưu…" : "Lưu"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Ô tìm + chọn người từ Danh bạ nhân sự → tự điền 10 trường cá nhân vào form (chỉ khi THÊM mới).
function EmployeePicker({ onPick }: { onPick: (emp: Employee) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Employee[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!q.trim()) { setResults([]); setOpen(false); return; }
    const t = setTimeout(async () => {
      try { const res = await api.listEmployees(q, 1, 8); setResults(res.data); setOpen(true); } catch { /* ignore */ }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <fieldset className="emp-picker-fs">
      <legend>Chọn từ danh bạ (tự điền)</legend>
      <div className="emp-picker">
        <input name="timDanhBa" type="search" aria-label="Tìm người trong danh bạ" placeholder="🔎 Gõ tên / MST / SĐT để chọn người có sẵn…" value={q}
               onChange={(e) => setQ(e.target.value)} onFocus={() => results.length > 0 && setOpen(true)}
               onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
               onBlur={() => { window.setTimeout(() => setOpen(false), 150); }} />
        {open && results.length > 0 && (
          <div className="emp-picker-list">
            {results.map((e) => (
              <button type="button" key={e.id} className="emp-picker-item"
                      onClick={() => { onPick(e); setQ(""); setResults([]); setOpen(false); }}>
                <strong>{e.fullName}</strong>
                <span className="muted">{[e.taxCode, e.phone, e.idCard].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        )}
        {q.trim() && open && results.length === 0 && <div className="emp-picker-empty muted">Không có ai khớp — cứ nhập tay bên dưới.</div>}
      </div>
    </fieldset>
  );
}

// Chọn DỰ ÁN đã chốt (BẮT BUỘC). Chọn xong → hiện "✓ đã chọn" và lấy tên dự án làm
// tên hợp đồng BAN ĐẦU; người dùng vẫn sửa tên hợp đồng tùy ý trong nhóm Hợp đồng.
function ProjectPicker({ selected, onPick, onClear, readOnly }: {
  selected: { projectCode: string; projectName: string; accountName: string; company: string };
  onPick: (p: Project) => void; onClear: () => void; readOnly: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Project[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const has = !!selected.projectCode;
  useEffect(() => {
    if (has) return;   // đã chọn rồi thì không cần tải danh sách
    const t = setTimeout(async () => {
      try { const res = await api.listProjects(q); setResults(res.data); setLoaded(true); } catch { /* ignore */ }
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, has]);

  // ĐÃ CHỌN → hiện thẻ xác nhận (không có ô nhập nào cho dự án).
  if (has) {
    return (
      <fieldset className="emp-picker-fs proj-fs">
        <legend>Dự án {!readOnly && <b className="req">*</b>}</legend>
        <div className="proj-chosen">
          <div className="proj-chosen-info">
            <span className="proj-chosen-badge">✓ Đã chọn</span>
            <strong>{selected.projectCode}</strong>{selected.projectName ? ` — ${selected.projectName}` : ""}
            {(selected.accountName || selected.company) && (
              <div className="muted">{[selected.accountName, selected.company].filter(Boolean).join(" · ")}</div>
            )}
          </div>
          {!readOnly && <button type="button" className="btn btn-sm" onClick={onClear}>Đổi dự án</button>}
        </div>
      </fieldset>
    );
  }
  // CHƯA CHỌN + xem (readOnly) → không có dự án.
  if (readOnly) {
    return (
      <fieldset className="emp-picker-fs proj-fs">
        <legend>Dự án</legend>
        <div className="muted" style={{ padding: "4px 2px" }}>(chưa gắn dự án)</div>
      </fieldset>
    );
  }
  // CHƯA CHỌN + tạo/sửa → ô tìm (bắt buộc chọn).
  return (
    <fieldset className="emp-picker-fs proj-fs proj-fs-required">
      <legend>Chọn dự án đã chốt <b className="req">* bắt buộc</b></legend>
      <div className="emp-picker">
        <input name="timDuAn" type="search" aria-label="Tìm dự án đã chốt" placeholder="🔎 Gõ tên / mã dự án để chọn (chỉ dự án đã chốt của bạn)…" value={q}
               onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)}
               onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
               onBlur={() => { window.setTimeout(() => setOpen(false), 150); }} />
        {open && results.length > 0 && (
          <div className="emp-picker-list">
            {results.map((p, i) => (
              <button type="button" key={p.projectCode + "#" + i} className="emp-picker-item"
                      onClick={() => { onPick(p); setQ(""); setOpen(false); }}>
                <strong>{p.projectCode} — {p.projectName || "(không tên)"}</strong>
                <span className="muted">{[p.sheetName, p.company, p.accountName].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        )}
        {open && loaded && results.length === 0 && <div className="emp-picker-empty muted">Chưa có dự án đã chốt nào của bạn khớp.</div>}
      </div>
    </fieldset>
  );
}
