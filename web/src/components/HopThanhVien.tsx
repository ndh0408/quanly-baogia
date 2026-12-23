import { useEffect, useRef, useState } from "react";
import { api, ApiError, QUOTE_SCOPES, TEN_PHAM_VI, type AssignableUser, type QuoteMemberLite, type QuoteScope, type QuyenThanhVien } from "../lib/api";
import { smartTextMatch } from "../lib/filterText";
import { toast, useEscClose } from "../lib/ui";

// HỘP "THÀNH VIÊN PHỤ TRÁCH" (chủ báo giá / quản trị giao ai làm cùng, được sửa phần nào, có được chốt không).
//
// Chủ repo 2026-12-23: "nếu quá nhiều account thì sao, như vậy dài dòng" — bản cũ vẽ MỌI tài khoản thành một danh sách, ô quyền
// của người đã thêm nằm lẫn giữa những người chưa thêm. Nay hai phần: người ĐANG phụ trách (thẻ + quyền) và THÊM NGƯỜI (tìm +
// danh sách cuộn trong khung cố định), nên hộp cao như nhau dù công ty có 10 hay 200 tài khoản.

const VAI_TRO: Record<string, string> = { admin: "Quản trị", manager: "Account", account_hn: "Account Hà Nội", hr: "Nhân sự", accountant: "Kế toán" };
type ThanhVien = { id: number; quyen: QuyenThanhVien[]; moi?: boolean };

const vaiTro = (u?: { role?: string; title?: string | null }) => [VAI_TRO[u?.role || ""] || u?.role, u?.title].filter(Boolean).join(" · ");
/** Chữ cái đại diện: chữ đầu của TÊN (từ cuối) — tên Việt gọi theo từ cuối. */
const chuDau = (ten: string) => (ten.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).pop() || "?").charAt(0).toUpperCase();
const DaiDien = ({ ten }: { ten: string }) => <span className="tv-dd" aria-hidden="true">{chuDau(ten)}</span>;

export function HopThanhVien({ quoteId, createdById, current, onClose, onSaved }: {
  quoteId: number; createdById?: number; current: QuoteMemberLite[]; onClose: () => void; onSaved: (members: QuoteMemberLite[]) => void;
}) {
  useEscClose(onClose);
  const [users, setUsers] = useState<AssignableUser[] | null>(null);
  // `quyen` RỖNG là giá trị hợp lệ (chỉ xem) — đừng rút gọn thành `m.scopes || [...]`: mỗi lần mở hộp lại âm thầm mở lại quyền sửa.
  const [ds, setDs] = useState<ThanhVien[]>(() => (current || []).filter((m) => m.id !== createdById).map((m) => ({ id: m.id, quyen: m.scopes ?? [...QUOTE_SCOPES] })));
  const [tim, setTim] = useState("");
  const [saving, setSaving] = useState(false);
  const oTim = useRef<HTMLInputElement>(null);
  useEffect(() => { api.assignableUsers().then((r) => setUsers(r.data)).catch(() => setUsers([])); }, []);

  const theoId = new Map((users ?? []).map((u) => [u.id, u]));
  // Thành viên không còn trong danh sách chọn được = tài khoản đã khoá: vẫn phải hiện để chủ thấy và gỡ được (phân công không tự mất).
  const nguoi = (id: number) => {
    const u = theoId.get(id), m = (current || []).find((x) => x.id === id);
    return { ten: u?.displayName || m?.displayName || m?.username || `#${id}`, vai: vaiTro(u ?? m), khoa: users !== null && !u, coTheChot: u?.coTheChot !== false };
  };
  const sua = (id: number, f: (q: QuyenThanhVien[]) => QuyenThanhVien[]) => setDs((s) => s.map((t) => (t.id === id ? { ...t, quyen: f(t.quyen) } : t)));
  // Chốt ghi ý kiến khách từng trang nên cần "Báo giá chính": bật chốt là bật luôn vùng đó, tắt vùng đó thì mất quyền chốt (máy chủ cũng đòi).
  const doiVung = (id: number, c: QuoteScope) => sua(id, (cu) => {
    const vung: QuyenThanhVien[] = QUOTE_SCOPES.filter((x) => (x === c ? !cu.includes(c) : cu.includes(x)));
    return vung.includes("main") && cu.includes("chot") ? [...vung, "chot"] : vung;
  });
  const doiChot = (id: number) => sua(id, (cu) => (cu.includes("chot") ? cu.filter((x) => x !== "chot") : [...QUOTE_SCOPES.filter((x) => x === "main" || cu.includes(x)), "chot"]));
  // Người mới: đủ 4 vùng sửa như trước nay, quyền chốt thì phải bật tay. Đứng đầu danh sách để thấy ngay.
  const them = (id: number) => { setDs((s) => [{ id, quyen: [...QUOTE_SCOPES], moi: true }, ...s]); setTim(""); oTim.current?.focus(); };

  const chuaThem = (users ?? []).filter((u) => u.id !== createdById && !ds.some((t) => t.id === u.id) && smartTextMatch(tim, [u.displayName, vaiTro(u)]));
  const themDuoc = chuaThem.filter((u) => u.coTheLamPhu !== false);
  // Thêm tài khoản KHÔNG có quyền xem báo giá là vô tác dụng (tư cách thành viên không tự cấp quyền) → không mời chọn; tìm tên thì nói lý do.
  const khongDuoc = chuaThem.filter((u) => u.coTheLamPhu === false);

  // Tìm trúng người ĐÃ có trong danh sách bên kia: nói vậy, đừng "không tìm thấy" (người dùng tưởng tài khoản mất).
  const daCo = tim.trim() ? [...(createdById != null ? [createdById] : []), ...ds.map((t) => t.id)].map(nguoi).filter((n) => smartTextMatch(tim, [n.ten, n.vai])) : [];

  const luu = async () => {
    setSaving(true);
    try {
      const r = await api.setMembers(quoteId, ds.map((t) => ({ userId: t.id, scopes: t.quyen })));
      toast("Đã lưu thành viên", "success");
      onSaved(r.members);
    } catch (ex) { toast(ex instanceof ApiError ? ex.message : "Lỗi", "error"); setSaving(false); }
  };

  const chu = createdById != null ? nguoi(createdById) : null;
  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal tv-hop" role="dialog" aria-modal="true" aria-label="Thành viên phụ trách">
        <div className="modal-head"><h3>Thành viên phụ trách</h3><button className="icon-btn" onClick={onClose} aria-label="Đóng">✕</button></div>
        <div className="modal-body tv-than">
          <section className="tv-cot" aria-label="Đang phụ trách">
            <h4>Đang phụ trách <span className="tv-dem">{ds.length + (chu ? 1 : 0)}</span></h4>
            <p className="muted tv-loi">Ai được thêm đều xem được cả báo giá, chỉ sửa được phần đang bật. Báo giá và mã dự án luôn theo người tạo.</p>
            <ul className="tv-ds">
              {ds.map((t) => { const n = nguoi(t.id); return (
                <li key={t.id} className="tv-the">
                  <div className="tv-dau">
                    <DaiDien ten={n.ten} />
                    <span className="tv-ten"><strong>{n.ten}</strong><span className="muted">{n.vai}{n.khoa ? " · tài khoản đã khoá" : ""}</span></span>
                    {t.moi && <span className="tv-moi">Mới thêm</span>}
                    <button type="button" className="tv-go" onClick={() => setDs((s) => s.filter((x) => x.id !== t.id))} aria-label={`Gỡ ${n.ten}`} title="Gỡ khỏi báo giá này">✕</button>
                  </div>
                  <div className="tv-quyen" role="group" aria-label={`Phần ${n.ten} được sửa`}>
                    <span className="tv-nhan">{t.quyen.length ? "Được sửa" : "Chỉ xem"}</span>
                    <div className="tv-nut">{QUOTE_SCOPES.map((c) => <button key={c} type="button" className="tv-q" aria-pressed={t.quyen.includes(c)} onClick={() => doiVung(t.id, c)}>{TEN_PHAM_VI[c]}</button>)}</div>
                  </div>
                  <div className="tv-quyen">
                    <span className="tv-nhan">Chốt</span>
                    <div className="tv-nut"><button type="button" className="tv-q tv-chot" aria-pressed={t.quyen.includes("chot")} disabled={!n.coTheChot && !t.quyen.includes("chot")} onClick={() => doiChot(t.id)}
                      title={n.coTheChot ? "Người này bấm được \"Khách chốt cả báo giá\". Chốt rồi KHÔNG hoàn tác được." : "Tài khoản này chưa có quyền gửi / chốt báo giá — nhờ quản trị cấp trước"}>
                      Được chốt báo giá để ra mã</button>
                    {!n.coTheChot && <span className="muted tv-vi">tài khoản chưa có quyền chốt</span>}</div>
                  </div>
                </li>); })}
              {chu && <li className="tv-the tv-chu"><div className="tv-dau"><DaiDien ten={chu.ten} /><span className="tv-ten"><strong>{chu.ten}</strong><span className="muted">Người tạo · đủ mọi quyền</span></span></div></li>}
            </ul>
          </section>
          <section className="tv-cot tv-cot-them" aria-label="Thêm người">
            <h4>Thêm người</h4>
            <input ref={oTim} name="timThanhVien" type="search" className="tv-tim" placeholder="Tìm tên hoặc vai trò…" aria-label="Tìm người để thêm" autoComplete="off" value={tim}
              onChange={(e) => setTim(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && tim.trim() && themDuoc[0]) { e.preventDefault(); them(themDuoc[0].id); } }} />
            {!users ? <div className="skeleton-wrap">{Array.from({ length: 4 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div> : (
              <ul className="tv-chon">
                {themDuoc.map((u) => <li key={u.id}><button type="button" onClick={() => them(u.id)} aria-label={`Thêm ${u.displayName}`}>
                  <DaiDien ten={u.displayName} /><span className="tv-ten"><strong>{u.displayName}</strong><span className="muted">{vaiTro(u)}</span></span><span className="tv-cong" aria-hidden="true">+</span></button></li>)}
                {tim.trim() !== "" && khongDuoc.map((u) => <li key={u.id} className="tv-khong"><DaiDien ten={u.displayName} /><span className="tv-ten"><strong>{u.displayName}</strong><span className="muted">Chưa có quyền xem báo giá — nhờ quản trị cấp trước</span></span></li>)}
                {!themDuoc.length && !(tim.trim() && khongDuoc.length) && <li className="muted tv-trong">{daCo.length ? `${daCo.map((n) => n.ten).join(", ")} đang phụ trách rồi.` : tim.trim() ? "Không tìm thấy ai khớp." : "Đã thêm hết mọi người."}</li>}
              </ul>
            )}
            {!tim.trim() && khongDuoc.length > 0 && <p className="muted tv-loi">{khongDuoc.length} tài khoản chưa có quyền xem báo giá nên không hiện ở đây.</p>}
          </section>
        </div>
        <div className="modal-foot"><button className="btn" onClick={onClose}>Hủy</button><button className="btn btn-primary" onClick={luu} disabled={saving}>{saving ? "Đang lưu…" : "Lưu"}</button></div>
      </div>
    </div>
  );
}
