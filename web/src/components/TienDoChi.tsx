import { fmtMoney } from "../lib/format";

/** Thanh "đã chi bao nhiêu trên tổng": xanh = đã chi, vàng = lần đang xét (hoặc tiền đang có lệnh). Chữ luôn kèm theo thanh. */
export function TienDoChi({ daChi, dangXet = 0, tong }: { daChi: number; dangXet?: number; tong: number }) {
  const pt = (n: number) => (tong > 0 ? Math.min(100, (n / tong) * 100) : 0);
  const a = pt(daChi), b = Math.min(100 - a, pt(dangXet));
  return (
    <div className="tien-do" role="img" aria-label={`Đã chi ${fmtMoney(daChi)}${dangXet ? `, lần này ${fmtMoney(dangXet)}` : ""} trên tổng ${fmtMoney(tong)}`}>
      <span className="tien-do-chi" style={{ width: `${a}%` }} />
      <span className="tien-do-xet" style={{ width: `${b}%` }} />
    </div>
  );
}
