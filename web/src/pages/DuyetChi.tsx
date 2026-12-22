import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, isPreviewMode, type InputInvoiceRow, type KhoanChiDto, type LanChi, type Me, type QuyetDinhChi } from "../lib/api";
import { CHUNG_TU } from "../lib/gridShared";
import { smartTextMatch } from "../lib/filterText";
import { fmtDate, fmtMoney, Stat } from "../lib/format";
import { LOAI_BANG, NHAN_HINH_THUC, fmtNgayThuan, fmtSoLuong, nhanTrangThaiHang, tenBangRieng } from "../lib/khoanChi";
import { cacLan, phaiTraCua, trangThaiLan, type TrangThaiLan } from "../lib/lanChi";
import { confirmModal, promptModal, toast } from "../lib/ui";
import { vaKhoan } from "../lib/vaKhoan";
import { nhanThue, VAT_MAC_DINH } from "../../../shared/thue-chi";
import { DauVetLan, NhanLan } from "../components/CacLanChi";
import { TienDoChi } from "../components/TienDoChi";

// TRANG DUYỆT CHI — người duyệt thanh toán (quyền invoice:input:approve; chị Lan Anh 2026-12-07 "bảng duyệt chi của acc anh
// Hải", chủ repo 2026-12-22 "nhập số tiền sẽ qua 1 trang treo lệnh… người đó xem thông tin xong thì bấm duyệt, bên kế toán
// mới được thanh toán").
//   · Mỗi thẻ là MỘT LẦN CHI kế toán đã gửi, kèm đủ thông tin khoản và số này trên tổng phải trả.
//   · KHÁC với việc account duyệt hàng trong báo giá (cột "Account duyệt"): việc đó quyết định hàng có sang trang kế toán hay
//     không, làm ở màn soạn; ở đây chỉ quyết định có trả tiền lần này hay không.
//   · Duyệt ở đây KHÔNG làm tiền ra: kế toán còn phải bấm Thanh toán. Lần đã thanh toán thì quyết định khoá lại.

export type Lenh = { khoa: string; r: InputInvoiceRow; d: LanChi; lan: number; tt: TrangThaiLan };
type The = TrangThaiLan | "tat-ca";
const THE: [The, string][] = [["cho-duyet", "Chờ duyệt"], ["da-duyet", "Đã duyệt, chờ thanh toán"], ["da-chi", "Đã thanh toán"], ["tu-choi", "Không duyệt"], ["tat-ca", "Tất cả"]];
const NHAN_CHUNG_TU: Record<string, string> = Object.fromEntries(CHUNG_TU);
const TRONG: Record<The, string> = {
  "cho-duyet": "Không có lệnh chi nào đang chờ duyệt.", "da-duyet": "Không có lệnh nào đã duyệt mà chưa thanh toán.",
  "da-chi": "Chưa có lần chi nào được thanh toán.", "tu-choi": "Không có lệnh nào bị từ chối.", "tat-ca": "Kế toán chưa gửi lệnh chi nào.",
};
const KHONG: InputInvoiceRow[] = [];

/** Mọi lệnh chi trong danh sách: chờ duyệt xếp CŨ trước (chờ lâu nhất lên đầu), còn lại mới trước. Thuần (xuất ra để test). */
export function docLenh(rows: InputInvoiceRow[]): Lenh[] {
  const moc = (l: Lenh) => Date.parse(l.d.chiLuc ?? l.d.duyetLuc ?? l.d.tuChoiLuc ?? l.d.at ?? "") || 0;
  return rows.flatMap((r) => cacLan(r).map((d, i): Lenh => ({ khoa: `${r.key}#${d.id}`, r, d, lan: i + 1, tt: trangThaiLan(d) })))
    .sort((a, b) => (a.tt === "cho-duyet" && b.tt === "cho-duyet" ? moc(a) - moc(b) : a.tt === "cho-duyet" ? -1 : b.tt === "cho-duyet" ? 1 : moc(b) - moc(a)));
}

/** Số tiền vượt tổng phải trả nếu duyệt thêm các lệnh này — cộng cả lần đã chi và đã duyệt của cùng khoản. Thuần. */
export function vuotKhiDuyet(ds: Lenh[]): { l: Lenh; vuot: number }[] {
  const theoKhoan = new Map<string, Lenh[]>();
  for (const l of ds) theoKhoan.set(l.r.key, [...(theoKhoan.get(l.r.key) ?? []), l]);
  return [...theoKhoan.values()].flatMap((nhom) => {
    const chon = new Set(nhom.map((l) => l.d.id));
    const duoc = cacLan(nhom[0].r).reduce((s, x) => s + (x.chiLuc || x.duyetLuc || chon.has(x.id) ? x.amount : 0), 0);
    const vuot = duoc - phaiTraCua(nhom[0].r);
    return vuot > 0 ? [{ l: nhom[0], vuot }] : [];
  });
}
/** Chia lượt ghi tối đa `tran` lệnh (máy chủ nhận 200), không xé lệnh của cùng một khoản ra hai lượt. Thuần. */
export function chiaLuot(ds: Lenh[], tran = 200): Lenh[][] {
  const theoKhoan = new Map<string, Lenh[]>();
  for (const l of ds) theoKhoan.set(l.r.key, [...(theoKhoan.get(l.r.key) ?? []), l]);
  const luot: Lenh[][] = [];
  for (const nhom of theoKhoan.values()) {
    const cuoi = luot.at(-1);
    if (cuoi && cuoi.length + nhom.length <= tran) cuoi.push(...nhom); else luot.push([...nhom]);
  }
  return luot;
}

function TheLenh({ l, cuaToi, chon, onChon, dangGhi, onQuyet }: { l: Lenh; cuaToi: boolean; chon: boolean; onChon: (v: boolean) => void; dangGhi: boolean; onQuyet: (l: Lenh[], q: QuyetDinhChi) => void }) {
  const { r, d, lan, tt } = l;
  const tong = phaiTraCua(r);
  const daChi = cacLan(r).reduce((s, x) => s + (x.chiLuc && x.id !== d.id ? x.amount : 0), 0);
  const daDuyet = cacLan(r).reduce((s, x) => s + (trangThaiLan(x) === "da-duyet" && x.id !== d.id ? x.amount : 0), 0);
  const conSau = tong - daChi - daDuyet - d.amount;
  const khac = cacLan(r).filter((x) => x.id !== d.id);
  const hong = r.trangThaiHang !== "binh-thuong";
  const tichDuoc = tt === "cho-duyet" && !hong && !cuaToi;
  const rieng = tenBangRieng(r.category, r.tableName);
  const ten = `chi lần ${lan} — ${r.name}`;
  return (
    <li className={`dc-the${tichDuoc ? " dc-co-tich" : ""}${chon ? " dc-chon" : ""}`} data-khoa={l.khoa}>
      {tichDuoc && <div className="dc-tich">
        <input type="checkbox" name={`chon-${l.khoa}`} aria-label={`Chọn ${ten}`} checked={chon} onChange={(e) => onChon(e.currentTarget.checked)} />
      </div>}
      <div className="dc-tin">
        <div className="dc-ma"><strong>{r.sheetCode || r.quoteCode}</strong><span className="muted">{r.title}</span></div>
        <h3>{r.name || "—"}</h3>
        <div className="dc-phu">
          <span className={`extra-cat-badge cat-${r.category}`}>{LOAI_BANG[r.category] ?? r.category}</span>
          {r.chungTu && <span>{NHAN_CHUNG_TU[r.chungTu]}</span>}
          {(r.customerName || r.customerCode) && <span>Khách: {r.customerName || r.customerCode}</span>}
          {r.ns && <span>NS: {r.ns}</span>}
          {r.approvedByName && <span className="muted">Account duyệt: {r.approvedByName}{r.approvedAt ? ` · ${fmtDate(r.approvedAt)}` : ""}</span>}
        </div>
        {d.note && <p className="dc-note">“{d.note}”</p>}
        <DauVetLan d={d} />
        {hong && <p className="inv-in-hop-canh">⚠ {nhanTrangThaiHang(r.trangThaiHang)} — không duyệt chi được.</p>}
        <details className="dc-them">
          <summary>Xem chi tiết khoản</summary>
          <dl className="inv-in-hop-dau">
            {rieng && <><dt>Bảng</dt><dd>{rieng}</dd></>}
            {r.detail && <><dt>Chi tiết</dt><dd>{r.detail}</dd></>}
            <dt>Thành tiền</dt>
            <dd>{fmtMoney(r.amount)} <span className="muted">({fmtSoLuong(r.quantity)}{r.unit ? ` ${r.unit}` : ""} × {fmtMoney(r.unitPrice)}{r.days ? ` × ${fmtSoLuong(r.days)} ngày` : ""}{r.shifts ? ` × ${fmtSoLuong(r.shifts)} ca` : ""})</span></dd>
            <dt>Phải trả</dt>
            <dd>{fmtMoney(tong)}{r.chungTu === "VAT" ? <span className="muted"> (gồm {nhanThue("VAT", r.vatPercent ?? VAT_MAC_DINH)})</span> : null}</dd>
            <dt>Người soạn</dt>
            <dd>{r.createdByName || "—"}{r.companyName ? ` · ${r.companyName}` : ""}</dd>
            {r.accountingNote && <><dt>Ghi chú KT</dt><dd>{r.accountingNote}</dd></>}
            {khac.length > 0 && <><dt>Lần khác</dt><dd><ul className="dc-khac">{cacLan(r).map((x, i) => (x.id === d.id ? null : <li key={x.id}>Lần {i + 1}: {fmtMoney(x.amount)} <NhanLan tt={trangThaiLan(x)} /></li>))}</ul></dd></>}
          </dl>
        </details>
      </div>
      <div className="dc-tien">
        <span className="muted">Chi lần {lan}</span>
        <b className="dc-so">{fmtMoney(d.amount)}</b>
        <TienDoChi daChi={daChi} dangXet={daDuyet + d.amount} tong={tong} />
        <span className="dc-tren-tong">trên tổng <b>{fmtMoney(tong)}</b></span>
        <span className="muted">{daChi ? `Đã chi ${fmtMoney(daChi)} · ` : ""}{daDuyet ? `đã duyệt lần khác ${fmtMoney(daDuyet)} · ` : ""}{conSau >= 0 ? `còn lại sau lần này ${fmtMoney(conSau)}` : <span className="inv-in-hop-canh">vượt tổng {fmtMoney(-conSau)}</span>}</span>
        <span className="muted">{NHAN_HINH_THUC[d.method]}{d.date ? ` · ${tt === "da-chi" ? "ngày" : "dự kiến"} ${fmtNgayThuan(d.date)}` : ""}</span>
      </div>
      <div className="dc-viec">
        {tt !== "cho-duyet" && <NhanLan tt={tt} />}
        {cuaToi && (tt === "cho-duyet" || tt === "tu-choi") && <span className="muted">Lệnh do bạn lập — cần người khác duyệt.</span>}
        {(tt === "cho-duyet" || tt === "tu-choi") && !hong && !cuaToi && <button type="button" className="btn btn-primary" disabled={dangGhi} aria-label={`Duyệt ${ten}`} onClick={() => onQuyet([l], "duyet")}>Duyệt chi</button>}
        {tt === "cho-duyet" && <button type="button" className="btn" disabled={dangGhi} aria-label={`Không duyệt ${ten}`} onClick={() => onQuyet([l], "tu-choi")}>Không duyệt</button>}
        {tt === "da-duyet" && <button type="button" className="btn btn-sm" disabled={dangGhi} aria-label={`Rút lại lệnh duyệt ${ten}`} onClick={() => onQuyet([l], "bo-duyet")}>Rút lại duyệt</button>}
      </div>
    </li>
  );
}

export function DuyetChiPage({ me }: { me: Pick<Me, "id" | "role"> }) {
  const qc = useQueryClient();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ["inputInvoices"], queryFn: api.inputInvoices });
  const [the, setThe] = useState<The>("cho-duyet");
  const [q, setQ] = useState("");
  const [chon, setChon] = useState<ReadonlySet<string>>(new Set());
  const [dangGhi, setDangGhi] = useState(false);
  const tatCa = useMemo(() => docLenh(data?.data ?? KHONG), [data]);
  const dem = useMemo(() => { const m = new Map<The, { n: number; tien: number }>(); for (const l of tatCa) for (const k of [l.tt, "tat-ca"] as The[]) { const c = m.get(k) ?? { n: 0, tien: 0 }; m.set(k, { n: c.n + 1, tien: c.tien + l.d.amount }); } return m; }, [tatCa]);
  const hien = useMemo(() => tatCa.filter((l) => (the === "tat-ca" || l.tt === the) && smartTextMatch(q, [
    l.r.sheetCode, l.r.quoteCode, l.r.title, l.r.name, l.r.detail, l.r.ns, l.r.customerName, l.r.customerCode, l.r.companyName, l.d.byName, l.d.note, l.d.amount, fmtMoney(l.d.amount),
  ])), [tatCa, the, q]);
  // Người lập lệnh không tự duyệt lệnh của mình (máy chủ: 409 tu-duyet); quản trị được miễn.
  const cuaToi = (l: Lenh) => me.role !== "admin" && l.d.byId === me.id;
  // Lệnh đã chọn mà nay không còn chờ duyệt (người khác duyệt trước, kế toán xoá) tự rơi khỏi lựa chọn.
  const choDuoc = hien.filter((l) => l.tt === "cho-duyet" && l.r.trangThaiHang === "binh-thuong" && !!l.r.rid && !cuaToi(l));
  const dangChon = choDuoc.filter((l) => chon.has(l.khoa));
  const err = error ? (error instanceof ApiError ? error.message : "Lỗi tải dữ liệu") : "";

  const quyet = async (ds: Lenh[], qd: QuyetDinhChi) => {
    if (dangGhi || !ds.length) return;
    const tien = ds.reduce((s, l) => s + l.d.amount, 0);
    let lyDo: string | null = null;
    const vuot = qd === "duyet" ? vuotKhiDuyet(ds) : [];
    if (qd === "tu-choi") {
      lyDo = await promptModal(ds.length > 1 ? `Không duyệt ${ds.length} lệnh chi` : `Không duyệt chi lần ${ds[0].lan}`, "Lý do (kế toán sẽ thấy) — để trống cũng được:", { placeholder: "VD: thiếu hóa đơn, sai số tiền…", confirmText: "Không duyệt" });
      if (lyDo === null) return;
    } else if (vuot.length) {
      const ke = vuot.slice(0, 3).map(({ l, vuot: v }) => `"${l.r.name}" vượt ${fmtMoney(v)} đ`).join(", ") + (vuot.length > 3 ? ` và ${vuot.length - 3} khoản khác` : "");
      if (!(await confirmModal("Chi vượt số phải trả", `Cộng các lần đã chi và đã duyệt: ${ke}. Vẫn duyệt ${ds.length > 1 ? `${ds.length} lệnh, tổng` : "lệnh"} ${fmtMoney(tien)} đ?`, { danger: true, confirmText: "Vẫn duyệt" }))) return;
    } else if (qd === "duyet" && ds.length > 1 && !(await confirmModal(`Duyệt chi ${ds.length} lệnh`, `Tổng ${fmtMoney(tien)} đ. Kế toán sẽ thanh toán được ngay sau khi duyệt.`, { confirmText: `Duyệt ${ds.length} lệnh` }))) return;
    setDangGhi(true);
    try {
      const kq: { ok: KhoanChiDto[]; loi: { message: string }[] } = { ok: [], loi: [] };
      for (const luot of chiaLuot(ds)) {
        const x = await api.duyetChi({ quyet: qd, ...(lyDo ? { lyDo: lyDo.slice(0, 300) } : {}), ...(vuot.length ? { choVuot: true } : {}), khoan: luot.map((l) => ({ quoteId: l.r.quoteId, side: l.r.side, rid: l.r.rid!, baseVersion: l.r.version, lanId: l.d.id, amount: l.d.amount })) });
        if (isPreviewMode()) { toast("Đang xem thử quyền — thay đổi KHÔNG được ghi vào dữ liệu thật.", "info"); return; }
        vaKhoan(qc, x.ok);
        kq.ok.push(...x.ok); kq.loi.push(...x.loi);
      }
      setChon(new Set());
      const xong = ds.length - kq.loi.length;
      if (xong) toast(qd === "duyet" ? `Đã duyệt chi ${xong} lệnh — kế toán thanh toán được rồi` : qd === "tu-choi" ? `Đã trả lại ${xong} lệnh` : "Đã rút lại lệnh duyệt", "success");
      if (kq.loi.length) { toast(`${kq.loi.length} lệnh chưa ghi được: ${kq.loi[0].message}`, "error"); void refetch(); }
    } catch (ex) {
      toast(ex instanceof ApiError ? ex.message : "Không ghi được — kiểm tra mạng rồi thử lại.", "error");
    } finally {
      setDangGhi(false);
    }
  };

  const cho = dem.get("cho-duyet"), duyet = dem.get("da-duyet"), chi = dem.get("da-chi");
  return (
    <div className="dc-trang">
      <h1>Duyệt chi</h1>
      <p className="muted">Lệnh chi kế toán gửi từ trang Hóa đơn đầu vào. Duyệt xong thì kế toán mới thanh toán được; tiền chỉ tính là đã ra khi kế toán bấm Thanh toán.</p>
      {err && <div className="err">⚠ {err} <button className="btn btn-sm" onClick={() => void refetch()}>Thử lại</button></div>}
      {isPending ? <div className="skeleton-wrap">{Array.from({ length: 5 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div> : err && !data ? null : (
        <>
          <div className="stat-row">
            <Stat label={`Chờ duyệt · ${cho?.n ?? 0} lệnh`} value={fmtMoney(cho?.tien)} active={the === "cho-duyet"} onClick={() => setThe("cho-duyet")} />
            <Stat label={`Đã duyệt, chờ thanh toán · ${duyet?.n ?? 0} lệnh`} value={fmtMoney(duyet?.tien)} active={the === "da-duyet"} onClick={() => setThe("da-duyet")} />
            <Stat label={`Đã thanh toán · ${chi?.n ?? 0} lần`} value={fmtMoney(chi?.tien)} tone="ok" active={the === "da-chi"} onClick={() => setThe("da-chi")} />
          </div>
          <div className="toolbar dc-loc">
            <select name="tinhTrangLenh" value={the} onChange={(e) => setThe(e.target.value as The)} aria-label="Lọc theo tình trạng lệnh">
              {THE.map(([k, nhan]) => <option key={k} value={k}>{nhan} ({dem.get(k)?.n ?? 0})</option>)}
            </select>
            <input className="grow" type="search" name="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm không dấu: mã / tên dự án, hạng mục, khách, số tiền…" aria-label="Tìm lệnh chi" />
            {choDuoc.length > 1 && <label className="dc-tat-ca"><input type="checkbox" name="chonTatCa" checked={dangChon.length === choDuoc.length} onChange={(e) => setChon(e.currentTarget.checked ? new Set(choDuoc.map((l) => l.khoa)) : new Set())} /> Chọn cả {choDuoc.length} lệnh</label>}
          </div>
          {hien.length === 0
            ? <div className="empty">{q ? "Không có lệnh nào khớp ô tìm." : TRONG[the]}</div>
            : <ul className="dc-ds">{hien.map((l) => <TheLenh key={l.khoa} l={l} cuaToi={cuaToi(l)} chon={chon.has(l.khoa)} dangGhi={dangGhi} onQuyet={(ds, qd) => void quyet(ds, qd)}
                onChon={(v) => setChon((s) => { const m = new Set(s); if (v) m.add(l.khoa); else m.delete(l.khoa); return m; })} />)}</ul>}
          {dangChon.length > 0 && (
            <div className="dc-thanh" role="region" aria-label="Các lệnh đang chọn">
              <span>Đã chọn <b>{dangChon.length}</b> lệnh · <b>{fmtMoney(dangChon.reduce((s, l) => s + l.d.amount, 0))}</b></span>
              <button type="button" className="btn" disabled={dangGhi} onClick={() => void quyet(dangChon, "tu-choi")}>Không duyệt</button>
              <button type="button" className="btn btn-primary" disabled={dangGhi} onClick={() => void quyet(dangChon, "duyet")}>{dangGhi ? "Đang ghi…" : `Duyệt chi ${dangChon.length} lệnh`}</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
