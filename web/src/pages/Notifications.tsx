import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Notif } from "../lib/api";
import { errMsg, fmtDateTime } from "../lib/format";
import { toast } from "../lib/ui";
import { useTrangAnToan } from "../lib/phienBan";

// Port "Thông báo" (renderNotifications) — bê ĐẦY ĐỦ: danh sách thẻ thông báo (đã/chưa đọc) +
// lọc Tất cả/Chưa đọc + "Đánh dấu đã đọc tất cả" + bấm 1 thông báo → đánh dấu đã đọc + deep-link
// sang báo giá (#/quotes/:id → editor) + giờ + empty/skeleton/error. Báo Shell refresh badge sau khi đọc.
// Nhãn thân thiện thay token thô ("quote"…) ở cuối mỗi dòng. Loại không map → ẩn (không hiện token thô).
const RESOURCE_LABEL: Record<string, string> = {
  quote: "Báo giá", customer: "Khách hàng", personnel: "Nhân sự", employee: "Danh bạ nhân sự", user: "Tài khoản",
};
// ĐÍCH của một thông báo. Máy chủ gửi `link` ("#/duyet-chi", "/#/quotes/5"…): đi đúng chỗ đó — trước đây trang này bỏ qua `link`
// và luôn mở báo giá, nên người CHỈ có quyền duyệt chi bấm "Lệnh chi chờ duyệt" là gặp trang không có quyền. Chỉ nhận đường dẫn
// trong app (#/…); CHỈ thông báo cũ không có link mới suy từ báo giá — có link mà lạ thì không đoán.
const NHAN_DICH: [RegExp, string, string][] = [
  [/^#\/duyet-chi$/, "Mở Duyệt chi", "Duyệt chi"],
  [/^#\/invoices-in$/, "Mở Hóa đơn đầu vào", "Hóa đơn đầu vào"],
  [/^#\/quotes\/[1-9]\d*$/, "Mở báo giá", "Báo giá"],
];
function dichThongBao(n: Notif): { hash: string; nhan: string; the: string } | null {
  const link = (n.link || "").replace(/^\//, "");
  const hash = link || (n.resource === "quote" && n.resourceId ? `#/quotes/${n.resourceId}` : "");
  const m = NHAN_DICH.find(([re]) => re.test(hash));
  return m ? { hash, nhan: m[1], the: m[2] } : null;
}
// Khử TRÙNG LẶP: cùng resource+resourceId+title+body → chỉ giữ bản mới nhất (list đã sắp mới→cũ).
// Chặn tận gốc ở backend (notify() bỏ qua bản giống chưa đọc <5'), đây là lưới an toàn cho bản cũ đã lỡ tạo.
function dedupNotifs(list: Notif[]): Notif[] {
  const seen = new Set<string>();
  const out: Notif[] = [];
  for (const n of list) {
    const key = `${n.resource ?? ""}|${n.resourceId ?? ""}|${n.title}|${n.body}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}

export function NotificationsPage({ onBadge }: { onBadge?: () => void }) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState(""); // "" = tất cả · "unread" = chưa đọc (lọc client-side)
  // Dải "Có bản mới" (lib/phienBan.ts): chỉ xem — nhưng bộ lọc chỉ nằm trong state, tải lại là về "Tất
  // cả". Chỉ khai an toàn khi chưa lọc (như Nhật ký, soát vòng 3).
  useTrangAnToan(() => !filter);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.listNotifications(),
  });
  const rows = dedupNotifs(data?.data ?? []);
  const unread = rows.filter((n) => !n.readAt).length;
  const shown = filter === "unread" ? rows.filter((n) => !n.readAt) : rows;
  const loading = isPending;
  const err = error ? errMsg(error) : "";

  // Cập nhật LIVE khi có thông báo mới (SSE qua Shell) hoặc quay lại tab.
  useEffect(() => {
    const on = () => { qc.invalidateQueries({ queryKey: ["notifications"] }); };
    window.addEventListener("realtime:notification", on);
    window.addEventListener("focus", on);
    return () => { window.removeEventListener("realtime:notification", on); window.removeEventListener("focus", on); };
  }, [qc]);

  const markAll = async () => {
    try { await api.markAllNotifsRead(); toast("Đã đánh dấu tất cả là đã đọc", "success"); onBadge?.(); qc.invalidateQueries({ queryKey: ["notifications"] }); }
    catch (ex) { toast(errMsg(ex, "Lỗi"), "error"); }
  };
  const onClick = async (n: Notif) => {
    if (!n.readAt) {
      try { await api.markNotifRead(n.id); } catch { /* ignore */ }
      qc.setQueryData<{ data: Notif[] }>(["notifications"], (old) =>
        old ? { ...old, data: old.data.map((x) => x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x) } : old);
      onBadge?.();
    }
    const dich = dichThongBao(n);
    if (dich) location.hash = dich.hash;
  };

  return (
    <div>
      <h1>Thông báo</h1>
      <p className="muted page-sub">Bấm 1 thông báo để đánh dấu đã đọc — thông báo có mũi tên sẽ mở thẳng trang cần xử lý.</p>
      <div className="toolbar">
        <select name="filter" aria-label="Lọc thông báo" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">Tất cả</option>
          <option value="unread">Chưa đọc</option>
        </select>
        {!loading && rows.length > 0 && (
          <span className="muted">{unread > 0 ? `${unread} chưa đọc / ${rows.length} thông báo` : `${rows.length} thông báo — đã đọc hết`}</span>
        )}
        <span className="spacer" />
        <button className="btn" onClick={markAll} disabled={loading || unread === 0}>Đánh dấu đã đọc tất cả</button>
      </div>
      {err && <div className="err">⚠ {err} <button className="btn btn-sm" onClick={() => refetch()}>Thử lại</button></div>}
      {loading ? (
        <div className="skeleton-wrap">{Array.from({ length: 4 }).map((_, i) => <div className="skeleton-row" key={i} />)}</div>
      ) : shown.length === 0 ? (
        // Khi query LỖI: chỉ hiện banner .err ở trên, KHÔNG hiện "Không có thông báo nào" gây hiểu nhầm.
        err ? null : <div className="empty">{filter === "unread" && rows.length > 0 ? "Không có thông báo chưa đọc." : "Không có thông báo nào."}</div>
      ) : (
        <>
          {shown.map((n) => {
            const dich = dichThongBao(n);
            const the = dich?.the ?? (n.resource ? RESOURCE_LABEL[n.resource] : undefined);
            return (
              <div key={n.id} className={`notif ${n.readAt ? "" : "unread"}`} role="button" tabIndex={0}
                   aria-label={`${n.title}${!n.readAt ? " — chưa đọc" : ""}`}
                   title={dich ? dich.nhan : (!n.readAt ? "Đánh dấu đã đọc" : undefined)}
                   onClick={() => onClick(n)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(n); } }}>
                <div className="notif-title">{n.title}</div>
                {/* Chuẩn đơn vị tiền toàn app là "đ" — backend cũ ghi " VND" trong body, thay khi render. */}
                <div className="notif-body">{(n.body || "").replace(/\bVND\b/g, "đ")}</div>
                <div className="notif-meta">
                  <span>{fmtDateTime(n.createdAt)}</span>
                  {the && <span className="notif-tag">{the}</span>}
                  {dich && <span className="muted">{dich.nhan} →</span>}
                </div>
              </div>
            );
          })}
          {/* Backend cắt 50 bản mới nhất (chưa có phân trang) — nói rõ để user biết danh sách bị giới hạn. */}
          <div className="list-foot">
            <span className="muted">
              {filter === "unread"
                ? `Hiển thị ${shown.length} chưa đọc / ${rows.length} thông báo gần nhất`
                : `Hiển thị ${rows.length} thông báo gần nhất`}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
