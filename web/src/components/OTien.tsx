import { useLayoutEffect, useRef, type InputHTMLAttributes } from "react";
import { fmtMoney } from "../lib/format";

/**
 * Ô SỐ TIỀN nguyên đồng: gõ tới đâu chấm hàng nghìn tới đó, dán "5.000.000 đ" cũng nhận. `value` = 0 hiện ô trống.
 * Con trỏ giữ theo SỐ CHỮ SỐ đứng trước nó — chấm hàng nghìn thêm vào không đẩy con trỏ ra cuối khi sửa giữa số.
 */
export function OTien({ value, onChange, ...p }: { value: number; onChange: (v: number) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">) {
  const ref = useRef<HTMLInputElement>(null);
  const soChuSo = useRef<number | null>(null);
  const hien = value > 0 ? fmtMoney(value) : "";
  useLayoutEffect(() => {
    const o = ref.current, n = soChuSo.current;
    soChuSo.current = null;
    if (!o || n == null || document.activeElement !== o) return;
    let i = 0, dem = 0;
    while (i < hien.length && dem < n) { if (/\d/.test(hien[i])) dem++; i++; }
    o.setSelectionRange(i, i);
  }, [hien]);
  return (
    <input {...p} ref={ref} type="text" inputMode="numeric" autoComplete="off" value={hien}
           onChange={(e) => {
             const o = e.currentTarget;
             soChuSo.current = o.value.slice(0, o.selectionStart ?? o.value.length).replace(/\D/g, "").length;
             onChange(Number(o.value.replace(/\D/g, "").slice(0, 12)) || 0);
           }} />
  );
}
