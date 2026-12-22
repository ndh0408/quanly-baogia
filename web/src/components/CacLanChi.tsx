import { useState } from "react";
import type { HinhThucChi, InputInvoiceRow, LanChi } from "../lib/api";
import { fmtDateTime, fmtMoney } from "../lib/format";
import { NHAN_HINH_THUC, hinhThucGoiY, laNgayHoaDon } from "../lib/khoanChi";
import { NHAN_TRANG_THAI_LAN, cacLan, congCua, phaiTraCua, trangThaiLan, type LanMoi, type NhapLan, type TrangThaiLan, type VaLan } from "../lib/lanChi";
import { nhanThue, VAT_MAC_DINH } from "../../../shared/thue-chi";
import { OTien } from "./OTien";
import { TienDoChi } from "./TienDoChi";

// PHẦN "CÁC LẦN CHI" trong hộp Khoản chi (chủ repo 2026-12-22): "10tr chi lần 1 5tr thì lần sau nhấn vào có thêm ô để nhập
// thêm, xong qua trang kia đợi lệnh duyệt… xong về trang người nhập số tiền thanh toán mới bấm thanh toán".
//   · Mỗi lần: số tiền + ngày + hình thức + ghi chú. Lưu là GỬI LỆNH — chờ người duyệt ở trang Duyệt chi.
//   · Được duyệt → nút "Thanh toán" hiện ở đúng lần đó; bấm (có hỏi lại) mới là tiền ra.
//   · Còn tiền chưa có lệnh thì luôn có SẴN một ô trống cho lần kế tiếp; "+ Thêm lần chi" cho thêm nữa.

const LOP: Record<TrangThaiLan, string> = { "cho-duyet": "pending", "tu-choi": "rejected", "da-duyet": "sent", "da-chi": "approved" };
export const NhanLan = ({ tt }: { tt: TrangThaiLan }) => <span className={`status ${LOP[tt]}`}>{NHAN_TRANG_THAI_LAN[tt]}</span>;

let dem = 0;
export const lanTrong = (chungTu: unknown): LanMoi => ({ khoa: `moi-${++dem}`, tien: 0, date: "", method: hinhThucGoiY(chungTu), note: "" });

function OChung({ khoa, tien, date, method, note, khoaTien, khoaHet, goiY, onTien, onVa, onNgayLoi }: {
  khoa: string; tien: number; date: string; method: HinhThucChi; note: string; khoaTien: boolean; khoaHet: boolean; goiY?: number;
  onTien: (v: number) => void; onVa: (v: { date?: string; method?: HinhThucChi; note?: string }) => void; onNgayLoi: (khoa: string, loi: boolean) => void;
}) {
  const [loi, setLoi] = useState("");
  return (
    <div className="lan-chi-o">
      <label className="lan-chi-tien"><span>Số tiền</span>
        <OTien name={`lanTien-${khoa}`} value={tien} disabled={khoaTien || khoaHet} onChange={onTien} placeholder={goiY ? `Còn lại ${fmtMoney(goiY)}` : "0"} />
      </label>
      <label><span>Ngày thanh toán</span>
        <input type="date" autoComplete="off" name={`lanNgay-${khoa}`} value={date} min="2000-01-01" max="2100-12-31" disabled={khoaHet}
               onChange={(e) => {
                 const v = e.currentTarget.value, l = e.currentTarget.validity?.badInput ? "Ngày chưa đủ ngày / tháng / năm." : v && !laNgayHoaDon(v) ? "Ngày phải trong 01/01/2000 – 31/12/2100." : "";
                 setLoi(l); onNgayLoi(khoa, !!l); onVa({ date: v });
               }} />
      </label>
      <label><span>Hình thức</span>
        <select autoComplete="off" name={`lanHinhThuc-${khoa}`} value={method} disabled={khoaHet} onChange={(e) => onVa({ method: e.currentTarget.value as HinhThucChi })}>
          {(Object.keys(NHAN_HINH_THUC) as HinhThucChi[]).map((k) => <option key={k} value={k}>{NHAN_HINH_THUC[k]}</option>)}
        </select>
      </label>
      <label className="lan-chi-note"><span>Ghi chú cho người duyệt</span>
        <input type="text" name={`lanGhiChu-${khoa}`} autoComplete="off" maxLength={300} value={note} disabled={khoaHet} onChange={(e) => onVa({ note: e.currentTarget.value })} />
      </label>
      {loi && <span className="field-err lan-chi-note">{loi}</span>}
    </div>
  );
}

/** Dòng "ai làm gì lúc nào" của một lần — dùng cả ở trang Duyệt chi. */
export function DauVetLan({ d }: { d: LanChi }) {
  const dong = [
    d.byName || d.at ? `Gửi lệnh: ${d.byName || "—"}${d.at ? ` · ${fmtDateTime(d.at)}` : ""}` : "",
    d.duyetLuc ? `Duyệt: ${d.duyetBoi || "—"} · ${fmtDateTime(d.duyetLuc)}` : "",
    d.tuChoiLuc ? `Không duyệt: ${d.tuChoiBoi || "—"} · ${fmtDateTime(d.tuChoiLuc)}` : "",
    d.chiLuc ? `Thanh toán: ${d.chiBoi || "—"} · ${fmtDateTime(d.chiLuc)}` : "",
  ].filter(Boolean);
  return (
    <>
      {d.tuChoiLuc && d.tuChoiLyDo && <p className="lan-chi-lydo">Lý do không duyệt: {d.tuChoiLyDo}</p>}
      {dong.length > 0 && <p className="inv-in-hop-meta">{dong.join(" — ")}</p>}
    </>
  );
}

export function CacLanChi({ row, nhap, ghiDuoc, themDuoc, dangLuu, onNhap, onNgayLoi, onThanhToan, onBoThanhToan }: {
  row: InputInvoiceRow;
  nhap: NhapLan;
  /** Có quyền trả tiền và khoản ghi được. */
  ghiDuoc: boolean;
  /** Hàng còn trong báo giá và đang được account duyệt — máy chủ chỉ nhận lệnh mới khi đó. */
  themDuoc: boolean;
  dangLuu: boolean;
  onNhap: (f: (n: NhapLan) => NhapLan) => void;
  onNgayLoi: (khoa: string, loi: boolean) => void;
  onThanhToan: (d: LanChi, lan: number) => void;
  onBoThanhToan: (d: LanChi, lan: number) => void;
}) {
  const ds = cacLan(row);
  const xoa = new Set(nhap.xoa ?? []);
  const tong = phaiTraCua(row), c = congCua(row);
  const them = nhap.them ?? [];
  const guiMoi = them.reduce((s, m) => s + m.tien, 0)
    + ds.reduce((s, d) => { const t = nhap.sua?.[d.id]?.tien; const cu = trangThaiLan(d) === "tu-choi" ? 0 : d.amount; return s + (xoa.has(d.id) ? -cu : t != null ? t - cu : 0); }, 0);
  const daDat = c.daChi + c.daDuyet + c.choDuyet + guiMoi;
  const conLai = Math.max(0, tong - daDat), lo = Math.max(0, daDat - tong);
  const va = (id: string, v: VaLan) => onNhap((n) => ({ ...n, sua: { ...n.sua, [id]: { ...n.sua?.[id], ...v } } }));
  const vaMoi = (khoa: string, v: Partial<LanMoi>) => onNhap((n) => ({ ...n, them: (n.them ?? []).map((m) => (m.khoa === khoa ? { ...m, ...v } : m)) }));

  return (
    <section className="lan-chi" aria-label="Các lần chi">
      <div className="lan-chi-dau">
        <span className="inv-in-hop-nhan">Các lần chi</span>
        <span><b>{fmtMoney(c.daChi)}</b> <span className="muted">/ {fmtMoney(tong)}{row.chungTu === "VAT" ? ` (gồm ${nhanThue("VAT", row.vatPercent ?? VAT_MAC_DINH)})` : ""}</span></span>
      </div>
      <TienDoChi daChi={c.daChi} dangXet={c.daDuyet + c.choDuyet} tong={tong} />
      <p className="inv-in-hop-meta">Đã chi {fmtMoney(c.daChi)}{c.daDuyet ? ` · đã duyệt chờ thanh toán ${fmtMoney(c.daDuyet)}` : ""}{c.choDuyet ? ` · chờ duyệt ${fmtMoney(c.choDuyet)}` : ""} · còn lại <b>{fmtMoney(conLai)}</b></p>
      {lo > 0 && <p className="inv-in-hop-canh" role="status">⚠ Tổng các lần chi vượt số phải trả {fmtMoney(lo)} — kiểm lại số tiền.</p>}

      <ol className="lan-chi-ds">
        {ds.map((d, i) => {
          const tt = trangThaiLan(d), v = nhap.sua?.[d.id] ?? {}, lan = i + 1;
          if (xoa.has(d.id)) {
            return (
              <li key={d.id} className="lan-chi-the lan-chi-xoa">
                <span>Chi lần {lan} · {fmtMoney(d.amount)} — sẽ xoá khi Lưu.</span>
                <button type="button" className="btn btn-sm" onClick={() => onNhap((n) => ({ ...n, xoa: (n.xoa ?? []).filter((x) => x !== d.id) }))}>Giữ lại</button>
              </li>
            );
          }
          const doiTien = v.tien != null && v.tien !== d.amount;
          return (
            <li key={d.id} className="lan-chi-the" data-lan={lan} data-trang-thai={tt}>
              <div className="lan-chi-dau"><b>Chi lần {lan}</b><NhanLan tt={tt} /></div>
              <OChung khoa={d.id} tien={v.tien ?? d.amount} date={v.date ?? d.date ?? ""} method={v.method ?? d.method} note={v.note ?? d.note ?? ""}
                      khoaTien={tt === "da-chi"} khoaHet={!ghiDuoc} onTien={(tien) => va(d.id, { tien })} onVa={(x) => va(d.id, x)} onNgayLoi={onNgayLoi} />
              {doiTien && tt === "da-duyet" && <p className="inv-in-hop-canh">Đổi số tiền thì phải duyệt lại từ đầu.</p>}
              <DauVetLan d={d} />
              {ghiDuoc && (
                <div className="inv-in-hop-hang">
                  {tt === "da-duyet" && !doiTien && themDuoc && <button type="button" className="btn btn-primary" disabled={dangLuu} onClick={() => onThanhToan(d, lan)}>Thanh toán {fmtMoney(d.amount)}</button>}
                  {tt === "da-chi"
                    ? <button type="button" className="btn btn-sm btn-ghost" disabled={dangLuu} onClick={() => onBoThanhToan(d, lan)}>Bỏ đánh dấu đã thanh toán</button>
                    : <button type="button" className="btn btn-sm btn-ghost" onClick={() => onNhap((n) => ({ ...n, xoa: [...(n.xoa ?? []), d.id] }))}>Xoá lệnh</button>}
                </div>
              )}
            </li>
          );
        })}
        {ghiDuoc && themDuoc && them.map((m, i) => (
          <li key={m.khoa} className="lan-chi-the lan-chi-moi" data-lan={ds.length + i + 1}>
            <div className="lan-chi-dau">
              <b>Chi lần {ds.length + i + 1}</b>
              {!m.tien && conLai > 0
                ? <button type="button" className="btn btn-sm" onClick={() => vaMoi(m.khoa, { tien: conLai })}>Điền số còn lại {fmtMoney(conLai)}</button>
                : <span className="muted">Lưu để gửi duyệt</span>}
            </div>
            <OChung khoa={m.khoa} tien={m.tien} date={m.date} method={m.method} note={m.note} khoaTien={false} khoaHet={false} goiY={conLai}
                    onTien={(tien) => vaMoi(m.khoa, { tien })} onVa={(x) => vaMoi(m.khoa, x)} onNgayLoi={onNgayLoi} />
            {(i > 0 || conLai <= 0) && !m.tien && (
              <div className="inv-in-hop-hang"><button type="button" className="btn btn-sm btn-ghost" onClick={() => { onNgayLoi(m.khoa, false); onNhap((n) => ({ ...n, them: (n.them ?? []).filter((x) => x.khoa !== m.khoa) })); }}>Bỏ ô này</button></div>
            )}
          </li>
        ))}
      </ol>
      {ghiDuoc && themDuoc && ds.length + them.length < 200 && <button type="button" className="btn btn-sm lan-chi-them" onClick={() => onNhap((n) => ({ ...n, them: [...(n.them ?? []), lanTrong(row.chungTu)] }))}>+ Thêm lần chi</button>}
    </section>
  );
}
