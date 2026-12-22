import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError, type HangHdns } from "../lib/api";
import { smartTextMatch } from "../lib/filterText";
import { fmtMoney } from "../lib/format";
import { fmtSoLuong } from "../lib/khoanChi";

const HIEN_DAU = 5;

/** Vì sao chưa bấm "Lập hồ sơ" được — null = lập được. */
export const lyDoChuaLap = (h: HangHdns): string | null =>
  !h.daChot ? "Báo giá chưa chốt nên chưa có mã dự án" : !h.rid ? "Hàng cũ chưa có mã nội bộ — nhờ quản trị chạy công cụ chuẩn hoá mã" : null;

// HĐNS CHỜ LẬP HỒ SƠ (chị Lan Anh 2026-12-07: "khi chọn HDNS sẽ nhảy thông tin qua trang Nhân sự"). Đọc thẳng từ báo giá: chọn chứng từ
// HĐNS rồi Lưu là hàng hiện ở đây; lập đủ hồ sơ (hoặc đổi chứng từ) là hàng tự rời danh sách.
export function HdnsCho({ q, onLap }: { q: string; onLap?: (h: HangHdns) => void }) {
  const { data, isPending, error, refetch } = useQuery({ queryKey: ["personnel", "hdns-cho"], queryFn: api.hdnsCho });
  const [hetCa, setHetCa] = useState(false);
  const tatCa = data?.data ?? [];
  if (isPending) return null;
  if (error) return <div className="err">⚠ Không tải được danh sách HĐNS chờ lập hồ sơ: {error instanceof ApiError ? error.message : "lỗi mạng"} <button className="btn btn-sm" onClick={() => void refetch()}>Thử lại</button></div>;
  if (!tatCa.length && !data?.truncated) return null;
  const loc = tatCa.filter((h) => smartTextMatch(q, [h.projectCode, h.projectName, h.name, h.detail, h.ns, h.accountName, h.company]));
  const hien = hetCa ? loc : loc.slice(0, HIEN_DAU);
  return (
    <details className="hdns-khoi" open>
      <summary><b>HĐNS chờ lập hồ sơ</b> <span className="badge">{tatCa.length}</span> {!tatCa.some((h) => h.conLaiAn) && <span className="muted">còn {fmtMoney(tatCa.reduce((s, h) => s + h.conLai, 0))} đ</span>}</summary>
      <p className="muted hdns-giai">Các hàng chọn chứng từ HĐNS trong báo giá mà chưa có đủ hồ sơ nhân sự.{data?.truncated ? " Danh sách quá dài nên chỉ hiện phần của các báo giá mới nhất." : ""}</p>
      {loc.length === 0 ? <p className="muted">Không có hàng nào khớp ô tìm.</p> : (
        <ul className="hdns-ds">
          {hien.map((h) => {
            const chua = lyDoChuaLap(h);
            return (
              <li key={h.key} className="hdns-hang">
                <div className="hdns-tin">
                  <span className="hdns-ma">{h.projectCode ? <strong>{h.projectCode}</strong> : <span className="status pending">Chưa chốt</span>} {h.projectName}</span>
                  <b>{h.name || "(chưa có tên hạng mục)"}{h.detail ? <span className="muted"> — {h.detail}</span> : null}</b>
                  <span className="muted">{[h.ns && `NS: ${h.ns}`, h.accountName && `Account: ${h.accountName}`, h.company].filter(Boolean).join(" · ")}</span>
                </div>
                <div className="hdns-tien">
                  <b>{fmtMoney(h.soHoSo ? h.conLai : h.amount)}</b>
                  <span className="muted">{h.conLaiAn ? `Đã có ${h.soHoSo} hồ sơ, gồm hồ sơ do người khác lập` : h.soHoSo
                    ? `Đã lập ${h.soHoSo} hồ sơ, còn thiếu số này trên ${fmtMoney(h.amount)}`
                    : `${fmtSoLuong(h.quantity)}${h.unit ? ` ${h.unit}` : ""} × ${fmtMoney(h.unitPrice)}${h.days ? ` × ${fmtSoLuong(h.days)} ngày` : ""}${h.shifts ? ` × ${fmtSoLuong(h.shifts)} ca` : ""}`}</span>
                </div>
                {onLap && (
                  <div className="hdns-viec">
                    <button type="button" className="btn btn-sm btn-primary" disabled={!!chua} aria-label={`Lập hồ sơ cho ${h.name}, ${h.projectCode || h.projectName}`} onClick={() => onLap(h)}>Lập hồ sơ</button>
                    {chua && <span className="muted">{chua}</span>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {loc.length > HIEN_DAU && <button type="button" className="btn btn-sm" onClick={() => setHetCa((v) => !v)}>{hetCa ? "Thu gọn" : `Xem cả ${loc.length} hàng`}</button>}
    </details>
  );
}
