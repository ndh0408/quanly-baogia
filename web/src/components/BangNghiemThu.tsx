import type { HangNghiemThu } from "../lib/api";
import { fmtMoney } from "../lib/format";
import { DON_VI_NGHIEM_THU, tienHang, tongNghiemThu } from "../lib/nghiemThu";
import { OTien } from "./OTien";

// BẢNG CHI TIẾT trong Biên bản nghiệm thu của hợp đồng dịch vụ (chị Lan Anh 2026-12-07: "thêm bảng chi tiết có chọn lựa theo ca/ngày
// trong phần BBNT"). Mỗi dòng tính theo CA hoặc theo NGÀY. Để trống thì BBNT in như cũ, không có bảng.
export function BangNghiemThu({ ds, luong, readOnly, loi, onDoi, onLayTong }: {
  ds: HangNghiemThu[]; luong: number; readOnly: boolean; loi?: string;
  onDoi: (ds: HangNghiemThu[]) => void; onLayTong: (tong: number) => void;
}) {
  const va = (i: number, v: Partial<HangNghiemThu>) => onDoi(ds.map((h, j) => (j === i ? { ...h, ...v } : h)));
  const tong = tongNghiemThu(ds);
  const lech = ds.length > 0 && tong !== luong;
  return (
    <fieldset className="nt-fs">
      <legend>Chi tiết nghiệm thu (in trong BBNT)</legend>
      {ds.length === 0
        ? <p className="muted nt-trong">{readOnly ? "Chưa có bảng chi tiết." : "Chưa có dòng nào — BBNT sẽ chỉ ghi tổng thù lao."}</p>
        : (
          <ol className="nt-ds">
            {ds.map((h, i) => (
              <li key={i} className="nt-hang">
                <label className="nt-ten"><span>Nội dung công việc</span>
                  <input name={`ntTen-${i}`} autoComplete="off" maxLength={300} value={h.name} disabled={readOnly} onChange={(e) => va(i, { name: e.target.value })} /></label>
                <label><span>Tính theo</span>
                  <select name={`ntDvt-${i}`} autoComplete="off" value={h.unit} disabled={readOnly} onChange={(e) => va(i, { unit: e.target.value })}>
                    {[...new Set<string>([...DON_VI_NGHIEM_THU, h.unit])].filter(Boolean).map((u) => <option key={u} value={u}>{u}</option>)}
                  </select></label>
                <label><span>Số {h.unit.toLocaleLowerCase("vi")}</span>
                  <input name={`ntSl-${i}`} autoComplete="off" type="number" min="0" step="any" inputMode="decimal" value={h.quantity || ""} disabled={readOnly} onChange={(e) => va(i, { quantity: Math.max(0, Number(e.target.value) || 0) })} /></label>
                <label><span>Đơn giá (đ)</span>
                  <OTien name={`ntGia-${i}`} value={h.unitPrice} disabled={readOnly} onChange={(v) => va(i, { unitPrice: v })} /></label>
                <span className="nt-tien"><span>Thành tiền</span><b>{fmtMoney(tienHang(h))}</b></span>
                {!readOnly && <button type="button" className="btn btn-sm btn-ghost nt-xoa" aria-label={`Xóa dòng ${i + 1}${h.name ? `: ${h.name}` : ""}`} onClick={() => onDoi(ds.filter((_, j) => j !== i))}>Xóa</button>}
              </li>
            ))}
          </ol>
        )}
      {ds.length > 0 && <p className="nt-tong">Tổng cộng <b>{fmtMoney(tong)}</b></p>}
      {lech && (
        <p className="nt-lech" role="status">
          ⚠ Tổng bảng {fmtMoney(tong)} khác Lương {fmtMoney(luong)} — hợp đồng sẽ in hai số khác nhau.
          {!readOnly && tong > 0 && <button type="button" className="btn btn-sm" onClick={() => onLayTong(tong)}>Lấy {fmtMoney(tong)} làm Lương</button>}
        </p>
      )}
      {loi && <div className="field-err">{loi}</div>}
      {!readOnly && ds.length < 50 && <button type="button" className="btn btn-sm" onClick={() => onDoi([...ds, { name: "", unit: ds.at(-1)?.unit ?? "Ngày", quantity: 1, unitPrice: 0 }])}>+ Thêm dòng</button>}
    </fieldset>
  );
}
