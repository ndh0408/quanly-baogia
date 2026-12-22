/**
 * TẢI một tệp server sinh ra (hợp đồng .docx…) bằng fetch — không mở tab, để lỗi của máy chủ còn hiện được thành chữ.
 *  1. <a> PHẢI nằm trong DOM trước khi click: thẻ rời không kích hoạt tải trên Firefox.
 *  2. Gỡ ở TICK SAU: gỡ ngay từng làm WebKit/Safari huỷ lượt tải vừa bấm.
 *  3. Thu hồi blob URL phải HOÃN: thu ngay là rút URL khỏi tay trình duyệt trước khi nó đọc xong → tệp hỏng.
 */
export async function taiTep(url: string, tenTep: string): Promise<void> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) {
    const than = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(than?.error || "Không tải được tệp");
  }
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = tenTep;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 0);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}
