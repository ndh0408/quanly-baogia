import { Fragment, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Me, type PermCatalog, type User } from "../lib/api";
import { errMsg } from "../lib/format";
import { toast, confirmModal } from "../lib/ui";
import { GOI_Y_XOA_LOC } from "../lib/locDanhSach";

// "Phân quyền" — (1) ma trận Vai trò × Khả năng SỬA ĐƯỢC (phân quyền ĐỘNG): admin tick/bỏ quyền cho
// từng vai trò rồi Lưu; 'admin' KHÓA (luôn đủ quyền). (2) gán vai trò cho từng nhân viên.
// Bảo mật: gate user:manage (server); 'admin' không sửa được; không đổi vai trò của chính mình.
export function PermissionsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["permissions"],
    queryFn: async () => {
      const [c, u] = await Promise.all([api.permissionsCatalog(), api.listUsers()]);
      return { cat: c, users: u };
    },
  });
  const cat = data?.cat ?? null;
  const users = data?.users ?? [];
  const loading = isPending;
  const err = error ? errMsg(error, "Lỗi tải dữ liệu") : "";

  // Bản nháp quyền đang sửa (theo vai trò) — seed từ catalog, cho tick/bỏ trước khi Lưu.
  const [draft, setDraft] = useState<Record<string, Set<string>>>({});
  const [busyRole, setBusyRole] = useState<string | null>(null);
  const [q, setQ] = useState(""); // lọc nhanh bảng nhân viên theo tên/username
  useEffect(() => {
    if (!cat) return;
    // Merge thay vì ghi đè: giữ nguyên tick chưa lưu (role đang dirty), chỉ reseed role không dirty
    // — tránh mất tick khi refetch sau Lưu 1 role khác / invalidate nền.
    setDraft((d) =>
      Object.fromEntries(cat.roles.map((r) => {
        const cur = d[r.key];
        const orig = new Set(r.permissions);
        const dirty = cur != null && (cur.size !== orig.size || [...cur].some((p) => !orig.has(p)));
        return [r.key, dirty ? cur : orig];
      })));
  }, [cat]);

  const editableSet = new Set(cat?.editableRoles ?? []);
  const adminOnly = new Set(cat?.adminOnlyPermissions ?? []); // quyền chỉ-admin: KHÓA, không tick được
  const toggle = (role: string, perm: string) => {
    if (!editableSet.has(role) || adminOnly.has(perm)) return;
    setDraft((d) => {
      const s = new Set(d[role] ?? []);
      if (s.has(perm)) s.delete(perm); else s.add(perm);
      return { ...d, [role]: s };
    });
  };
  const isDirty = (role: string) => {
    const orig = new Set(cat?.roles.find((r) => r.key === role)?.permissions ?? []);
    const cur = draft[role] ?? new Set<string>();
    return orig.size !== cur.size || [...cur].some((p) => !orig.has(p));
  };
  const save = async (role: string) => {
    setBusyRole(role);
    try {
      await api.setRolePermissions(role, [...(draft[role] ?? [])]);
      toast(`Đã lưu quyền vai trò "${role}"`, "success");
      await refetch();
    } catch (ex) { toast(errMsg(ex, "Lỗi lưu quyền"), "error"); }
    finally { setBusyRole(null); }
  };
  const reset = async (role: string) => {
    if (!(await confirmModal("Đặt lại mặc định", `Khôi phục quyền vai trò "${role}" về mặc định gốc? Mọi tùy chỉnh sẽ mất.`, { danger: true, confirmText: "Đặt lại" }))) return;
    setBusyRole(role);
    try { await api.resetRolePermissions(role); toast("Đã đặt lại về mặc định", "success"); await refetch(); }
    catch (ex) { toast(errMsg(ex, "Lỗi"), "error"); }
    finally { setBusyRole(null); }
  };

  const onChangeRole = async (u: User, role: string, el: HTMLSelectElement) => {
    const label = cat?.roles.find((r) => r.key === role)?.label ?? role;
    if (!(await confirmModal("Đổi vai trò", `Đổi vai trò của "${u.displayName}" thành "${label}"?`))) {
      el.value = u.role; // hủy → trả select về giá trị cũ
      return;
    }
    // NÂNG LÊN QUẢN TRỊ thì gửi kèm `permissions: []` — y hệt modal Sửa ở trang Quản lý nhân viên khi
    // bật cờ Quản trị (máy chủ giữ `[]` cho admin, không chèn phần tử canh gác). Chỉ gửi `{ role }` là
    // để lại bản chụp cũ trên một tài khoản admin: vô hình khi họ còn là admin (toàn quyền), rồi SỐNG
    // LẠI nguyên vẹn ngày họ bị hạ vai trò (soát chéo rbac#12). Đổi giữa các vai trò thường thì vẫn
    // CHỈ gửi `{ role }` — không được xoá bộ quyền người khác đã tuỳ biến chỉ vì đổi nhãn vai trò.
    const lenQuanTri = role === "admin";
    try {
      await api.updateUser(u.id, lenQuanTri ? { role, permissions: [] } : { role });
      toast("Đã cập nhật vai trò", "success");
      qc.setQueryData(["permissions"], (old: { cat: PermCatalog; users: User[] } | undefined) =>
        old ? { ...old, users: old.users.map((x) => x.id === u.id ? { ...x, role, ...(lenQuanTri ? { permCustom: false } : {}) } : x) } : old);
    }
    catch (ex) { toast(errMsg(ex, "Lỗi"), "error"); qc.invalidateQueries({ queryKey: ["permissions"] }); }
  };

  if (err) return <div><h1>Phân quyền</h1><div className="err">⚠ {err} <button className="btn btn-sm" onClick={() => refetch()}>Thử lại</button></div></div>;
  if (loading || !cat) return <div><h1>Phân quyền</h1><div className="skeleton-wrap">{Array.from({ length: 6 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div></div>;

  // "Tùy chỉnh" = cột permissions KHÁC RỖNG **và vai trò không phải admin**. `permCustom` của máy chủ
  // (listUsers) không xét vai trò, còn resolveUserPermissions trả TOÀN QUYỀN cho admin, bỏ qua cột
  // permissions — gắn nhãn Tùy chỉnh cho admin là nói ngược trang Quản lý nhân viên (ghi "Quản trị")
  // và đếm sai vào banner lẫn cột Quản trị (soát chéo rbac#12). MỘT hàm cho cả ba chỗ dùng.
  const laTuyChinh = (u: User) => u.role !== "admin" && !!u.permCustom;
  const soTuyChinh = users.filter(laTuyChinh).length;
  const demVaiTro = (role: string) => {
    const cung = users.filter((u) => u.role === role);
    const tuyChinh = cung.filter(laTuyChinh).length;
    return { theo: cung.length - tuyChinh, tuyChinh };
  };
  const qn = q.trim().toLowerCase();
  const shownUsers = qn
    ? users.filter((u) => u.displayName.toLowerCase().includes(qn) || u.username.toLowerCase().includes(qn))
    : users;

  return (
    <div>
      <h1>Phân quyền</h1>
      <p className="muted page-sub">
        Tick/bỏ quyền cho từng vai trò rồi bấm <b>Lưu</b> (có hiệu lực ngay cho người đang đăng nhập <b>theo vai trò đó</b>). Vai trò <b>admin</b> luôn đủ quyền — không sửa được.
      </p>
      {/* FE-08: máy chủ (src/permissions.ts) BỎ QUA vai trò của tài khoản đã có bộ quyền riêng. Trang này
          trước đây không nói gì về chuyện đó — admin bỏ một quyền khỏi vai trò và tin là đã thu hồi,
          trong khi người "Tùy chỉnh" vẫn giữ nguyên. */}
      {soTuyChinh > 0 && (
        <div className="err" role="note" style={{ background: "var(--warn-bg)", color: "var(--text)", borderColor: "var(--warn-border)" }}>
          <span>⚠ {soTuyChinh} tài khoản đang dùng quyền <b>Tùy chỉnh</b> (đặt riêng ở trang Quản lý nhân viên) — đổi quyền của vai trò ở bảng trên KHÔNG có tác dụng với họ; đổi vai trò cũng vậy, trừ khi nâng lên <b>Quản trị</b> (toàn quyền). Xem cột "Nguồn quyền" bên dưới; muốn đưa ai về theo vai trò: trang Quản lý nhân viên → <b>Sửa</b> → <b>Về theo vai trò</b>.</span>
        </div>
      )}

      <div className="list-wrap">
        <table className="perm-matrix">
          <thead>
            <tr>
              <th scope="col">Quyền</th>
              {cat.roles.map((r) => (
                <th scope="col" key={r.key}>
                  <div className="role-head">
                    <span>{r.label}{r.overridden && <span className="rh-pill" title="Đang khác mặc định gốc" style={{ marginLeft: 4 }}>tùy chỉnh</span>}</span>
                    <span className="rh-pill">{r.key}</span>
                    <span className="muted" style={{ fontSize: 11 }} title="Người theo vai trò này / người cùng vai trò nhưng quyền Tùy chỉnh (không bị bảng này ảnh hưởng)">{demVaiTro(r.key).theo} theo vai trò · {demVaiTro(r.key).tuyChinh} tùy chỉnh</span>
                    {/* .rh-nut (styles.css) dồn hàng nút / nhãn khoá xuống ĐÁY ô tiêu đề → nút Lưu mọi cột cùng một hàng dù chữ
                        phía trên xuống dòng nhiều ít khác nhau. Lề trên đặt bằng CSS, không inline (inline thắng margin-top: auto). */}
                    {editableSet.has(r.key) ? (
                      <div className="rh-nut">
                        <button className="btn btn-sm" disabled={!isDirty(r.key) || busyRole === r.key} onClick={() => save(r.key)}>{busyRole === r.key ? "Đang lưu…" : "Lưu"}</button>
                        {r.overridden && <button className="btn btn-sm" disabled={busyRole === r.key} onClick={() => reset(r.key)} title="Đặt lại về mặc định" aria-label="Đặt lại về mặc định">↺</button>}
                      </div>
                    ) : <div className="rh-nut"><span className="rh-pill" style={{ opacity: 0.7 }}>khóa</span></div>}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cat.groups.map((g) => (
              <Fragment key={g.label}>
                <tr className="perm-group-row"><td colSpan={cat.roles.length + 1}>{g.label}</td></tr>
                {g.perms.map((p) => (
                  <tr key={p.key}>
                    <td className="col-perm">{p.label} <span className="muted">{p.key}</span>{adminOnly.has(p.key) && <span className="muted" title="Chỉ admin — không cấp động được cho vai trò khác"> 🔒</span>}</td>
                    {cat.roles.map((r) => {
                      const editable = editableSet.has(r.key) && !adminOnly.has(p.key); // admin-only → khóa
                      const checked = (draft[r.key] ?? new Set()).has(p.key);
                      return (
                        <td className="col-role" key={r.key}>
                          {editable
                            ? <input name={`${r.key}.${p.key}`} type="checkbox" checked={checked} onChange={() => toggle(r.key, p.key)} aria-label={`${r.label} – ${p.label}`} />
                            : (checked ? <span className="perm-yes" title="Có quyền" aria-label="Có quyền">✓</span> : <span className="perm-no" title="Không có quyền" aria-label="Không có quyền">–</span>)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 26 }}>Gán vai trò nhân viên</h3>
      <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "8px 0" }}>
        <input name="q" type="search" className="perm-user-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên hoặc username…" aria-label="Tìm nhân viên" />
        <button className="btn btn-sm btn-ghost" disabled={!q} onClick={() => setQ("")} title={GOI_Y_XOA_LOC}>Xóa bộ lọc</button>
      </div>
      <div className="list-wrap">
        <table className="list-table">
          <thead><tr><th scope="col">Nhân viên</th><th scope="col">Username</th><th scope="col">Vai trò</th><th scope="col">Nguồn quyền</th><th scope="col">Trạng thái</th></tr></thead>
          <tbody>
            {shownUsers.length === 0 && (
              <tr><td colSpan={5} className="muted">{q ? "Không có nhân viên khớp bộ lọc" : "Chưa có nhân viên"}</td></tr>
            )}
            {shownUsers.map((u) => (
              <tr key={u.id}>
                <td>{u.displayName}</td>
                <td>{u.username}</td>
                <td>
                  <select name="role" className="perm-user-role" value={u.role} disabled={u.id === me.id} aria-label={`Vai trò của ${u.displayName}`}
                          title={u.id === me.id ? "Không thể đổi vai trò của chính bạn" : undefined}
                          onChange={(e) => onChangeRole(u, e.target.value, e.target)}>
                    {cat.roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </select>
                </td>
                <td>{u.role === "admin"
                  ? <span className="muted" title="Vai trò Quản trị luôn đủ quyền — không theo ma trận, không có bộ quyền riêng">Toàn quyền (Quản trị)</span>
                  : laTuyChinh(u)
                  ? <span className="status draft" title="Bộ quyền đặt riêng ở trang Quản lý nhân viên — ma trận vai trò phía trên KHÔNG áp cho người này. Đưa về: Quản lý nhân viên → Sửa → Về theo vai trò">Tùy chỉnh — không theo vai trò</span>
                  : <span className="muted">Theo vai trò</span>}</td>
                <td>{u.active ? <span className="status approved">Hoạt động</span> : <span className="status rejected">Khóa</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shownUsers.length > 0 && (
        <div className="list-foot">
          <span className="muted">{q ? `Hiển thị ${shownUsers.length} / ${users.length} nhân viên` : `Tổng ${users.length} nhân viên`}</span>
        </div>
      )}
    </div>
  );
}
