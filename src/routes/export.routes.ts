import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, requireAuth } from "../middleware.js";
import { canOnQuote, docDuocBaoGia, biLuocView, requirePermission, PERMISSIONS as P } from "../permissions.js";
import { validate, MAX_EXPORT_SHEETS, MAX_EXPORT_ITEMS } from "../validators.js";
import { buildQuoteBuffer } from "../excel.js";
import { renderQuotePdf } from "../pdf.js";
import { runExportJob, isAbortedError } from "../exportQueue.js";
import { createLimiter } from "../rateLimit.js";
import { audit } from "../audit.js";
import { tenFileXuat } from "../quoteUtils.js";
import { thanExcelHaNoi } from "../excelHaNoi.js";

// JSON-safe copy of the quote for the worker thread (normalizes Prisma Decimals →
// strings and Dates → ISO; buildQuoteBuffer/renderQuotePdf read these via Number()
// and new Date(), proven by tests/excel.test.js). Used for the worker payload; the
// inline fallback uses the original quote object.
const plain = (q: any) => JSON.parse(JSON.stringify(q));

const router = Router();
router.use(requireAuth);
const hanMucXuat = createLimiter("export", { windowMs: 60_000, max: 30 });
const idParam = z.object({ id: z.coerce.number().int().positive() });

// EXCEL PHẦN HÀ NỘI — đăng ký TRƯỚC cổng quote:export bên dưới vì có cổng riêng quote:hn:fill (chủ repo 2026-12-23: "account hn chưa tải được excel của họ"). Cùng tầm nhìn với GET /quotes/:id của họ:
// là thành viên (canOnQuote read) và chỉ gồm bảng Hà Nội — thanExcelHaNoi không nhận khách / người gửi / giá bán.
router.get(
  "/hn/:id.xlsx",
  hanMucXuat,
  requirePermission(P.QUOTE_HN_FILL),
  validate({ params: idParam }),
  asyncHandler(async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const [quote, dsMau] = await Promise.all([
      prisma.quote.findFirst({
        where: { id },
        select: {
          id: true, createdById: true, quoteNumber: true, projectCode: true, projectVersion: true, status: true, title: true,
          companyId: true, hnTables: true, members: { select: { userId: true, scopes: true } },
        },
      }),
      // CÙNG thứ tự với metaService.listTemplates: bảng chưa chọn mẫu lấy "mẫu đầu" của công ty như trên web.
      prisma.quoteTemplate.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, companyId: true, code: true } }),
    ]);
    if (!quote) return res.status(404).json({ error: "Không tìm thấy báo giá" });
    if (!canOnQuote(req.session, "read", quote)) return res.status(403).json({ error: "Bạn không có quyền tải báo giá này" });
    const than = thanExcelHaNoi(quote, dsMau);
    if (!than.sheets.length) return res.status(400).json({ error: "Phần Hà Nội chưa có sheet nào để tải — nhập giá rồi bấm Lưu trước" });
    if (exportTooBig(than)) return res.status(413).json({ error: "Phần Hà Nội quá lớn để xuất một lần" });

    let buf;
    try {
      buf = await runExportJob("xlsx", plain(than), () => buildQuoteBuffer(than), { signal: tinHieuHuy(res) });
    } catch (e) {
      if (daXuLyHuy(e, res)) return;
      throw e;
    }
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="HN_${tenFileXuat({ quoteNumber: quote.quoteNumber, projectCode: quote.projectCode, status: quote.status, title: quote.title }, id, "xlsx")}"`);
    res.setHeader("Content-Length", buf.length);
    res.setHeader("Cache-Control", "no-store, private, max-age=0");
    res.end(buf);
    await audit(req, "quote.export.hn", { resource: "quote", resourceId: id });
  })
);

// Export is a distinct capability (quote:export), NOT implied by read access.
// account_hn holds quote:read:own (as an assigned member) and would otherwise pass
// the per-handler canOnQuote("read") check and download full pricing it must never
// see ("KHÔNG export"). Gate both .xlsx and .pdf on the export permission; the
// per-quote ownership check stays inside each handler to also stop IDOR.
router.use(requirePermission(P.QUOTE_EXPORT));
// Dedicated limiter + size guard: synchronous export generation is CPU/memory heavy
// and is otherwise only covered by the generic api limiter. Oversized quotes must go
// through the async BullMQ queue, not pin the event loop here.
router.use(hanMucXuat);

/**
 * TÍN HIỆU HUỶ cho một lượt xuất file. Bấm khi CLIENT BỎ ĐI, hoặc khi quá HẠN CHÓT.
 *
 * VÌ SAO CẦN: src/exportQueue.ts đã nhận `signal` từ lâu (rời hàng đợi khi huỷ, và kiểm lại ngay
 * trước khi tiêu CPU), nhưng route lại gọi `runExportJob` với BA tham số — không truyền gì. Cả
 * đường huỷ vì thế là mã chết ở production: khách bấm xuất rồi đóng tab, hệ thống vẫn xếp hàng,
 * vẫn được cấp chỗ, vẫn sinh ra một file không ai nhận, và ăn trọn một suất trong `maxActive` (3)
 * lẫn `maxPending` (20) — người còn ở lại chờ lâu hơn hoặc bị 503 oan.
 *
 * Dùng `res` chứ KHÔNG dùng `req`: với một GET không thân, luồng `req` được tiêu thụ xong ngay nên
 * `req` có thể phát "close" khi kết nối vẫn còn sống — huỷ theo đó là huỷ nhầm mọi lượt xuất.
 * `res` phát "close" khi phản hồi kết thúc HOẶC kết nối đứt giữa chừng; trường hợp đầu thì việc đã
 * xong nên `abort()` lúc đó vô hại, và nó còn dọn luôn bộ hẹn giờ.
 *
 * HẠN CHÓT là chốt thứ hai: một socket chết mà không gửi FIN (chuyện thường qua tunnel/NAT) sẽ
 * KHÔNG bao giờ phát "close", nên nếu chỉ dựa vào sự kiện đó thì chỗ vẫn bị giữ vô thời hạn. 60s
 * rộng hơn nhiều thời gian sinh file thật (worker tự timeout ở 30s) nên không cắt ngang việc đang chạy.
 */
const EXPORT_REQUEST_DEADLINE_MS = Number(process.env.EXPORT_REQUEST_DEADLINE_MS) || 60_000;
function tinHieuHuy(res: Response): AbortSignal {
  const ac = new AbortController();
  const hen = setTimeout(() => ac.abort(), EXPORT_REQUEST_DEADLINE_MS);
  (hen as unknown as { unref?: () => void }).unref?.();
  res.on("close", () => { clearTimeout(hen); ac.abort(); });
  return ac.signal;
}

/**
 * Xử lý lỗi HUỶ tách khỏi lỗi sinh file. Trả `true` nghĩa là "đã xử lý xong, người gọi dừng lại".
 * Không tách thì mọi lượt khách đóng tab sẽ nổi lên errorHandler thành log lỗi 500 giả, làm loãng
 * đúng thứ tín hiệu cần nhìn khi xuất file thật sự hỏng.
 */
function daXuLyHuy(e: unknown, res: Response): boolean {
  if (!isAbortedError(e)) return false;
  // Còn kết nối → là quá HẠN CHÓT, phải nói cho người dùng biết. Mất kết nối → không còn ai nhận.
  if (!res.headersSent && !res.writableEnded) {
    res.status(504).json({ error: "Xuất file quá hạn chờ — hệ thống đang bận, vui lòng thử lại" });
  }
  return true;
}

// Trần lấy từ validators.ts — CÙNG một cặp số với trần LƯU, để không còn báo giá nào lưu được mà
// không xuất được (xem chú thích ở chỗ khai báo). Khai lại ở đây là mở đường cho hai số trôi khỏi nhau.
function exportTooBig(quote: any) {
  const sheets = quote.sheets?.length || 0;
  const items = (quote.sheets || []).reduce((n: number, s: any) => n + (s.items?.length || 0), 0);
  return sheets > MAX_EXPORT_SHEETS || items > MAX_EXPORT_ITEMS;
}

router.get(
  "/:id.xlsx",
  validate({ params: idParam }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const quote = await prisma.quote.findFirst({
      where: { id: id as unknown as number },
      // Cột jsonb `hnTables` (bảng Hà Nội cấp báo giá, từ 2026-09-15) cũng KHÔNG vào file gửi khách
      // và cũng chứa `paidProof` base64 — omit ngang hàng `include`, cùng lý lẽ với `extraTables`.
      omit: { hnTables: true },
      include: {
        company: true,
        customer: { select: { code: true } },   // tenFileXuat cần mã KH
        members: { select: { userId: true, scopes: true } },
        sheets: {
          orderBy: { order: "asc" },
          // KHÔNG kéo cột jsonb `extraTables`: excel.ts/pdf.ts KHÔNG đọc nó (bảng nội bộ HCM/HN/Phí KH
          // cố ý không vào file gửi khách — xem src/hnWorkflow.ts), nhưng nó chứa `paidProof` là
          // ảnh base64 tới 900KB MỖI HÀNG. Kéo về là detoast + qua dây + giữ trong heap, rồi còn bị
          // nhân bản thêm: plain() JSON.parse(JSON.stringify(...)) và structured-clone sang worker.
          // Cùng cách mà gdprService.ts đã dùng. Phát hiện qua ultracode audit vòng 2.
          omit: { extraTables: true },
          include: {
            template: true,
            items: { orderBy: { order: "asc" } },
          },
        },
      },
    });
    if (!quote) return res.status(404).json({ error: "Không tìm thấy báo giá" });
    if (!docDuocBaoGia(req.session, quote)) {
      return res.status(403).json({ error: "Bạn không có quyền tải báo giá này" });
    }
    // View bị lược không được tải bản đầy đủ, kể cả khi có quote:export per-user (RBAC-06).
    if (biLuocView(req.session)) return res.status(403).json({ error: "Bạn chỉ được xem phần được giao của báo giá này" });
    if (exportTooBig(quote)) {
      return res.status(413).json({ error: "Báo giá quá lớn để xuất trực tiếp — vui lòng dùng xuất nền (async)" });
    }

    let buf;
    try {
      buf = await runExportJob("xlsx", plain(quote), () => buildQuoteBuffer(quote), { signal: tinHieuHuy(res) });
    } catch (e) {
      if (daXuLyHuy(e, res)) return;
      throw e;
    }

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${tenFileXuat(quote, id, "xlsx")}"`);
    res.setHeader("Content-Length", buf.length);
    // Per-user, auth-gated download — must NOT be cached by the CDN (Cloudflare caches
    // .xlsx by extension) or the browser, else stale/other-user files get served.
    res.setHeader("Cache-Control", "no-store, private, max-age=0");
    res.end(buf);

    await audit(req, "quote.export", { resource: "quote", resourceId: id });
  })
);

router.get(
  "/:id.pdf",
  validate({ params: idParam }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const quote = await prisma.quote.findFirst({
      where: { id: id as unknown as number },
      // Cột jsonb `hnTables` (bảng Hà Nội cấp báo giá, từ 2026-09-15) cũng KHÔNG vào file gửi khách
      // và cũng chứa `paidProof` base64 — omit ngang hàng `include`, cùng lý lẽ với `extraTables`.
      omit: { hnTables: true },
      include: {
        company: true,
        customer: { select: { code: true } },   // tenFileXuat cần mã KH
        members: { select: { userId: true, scopes: true } },
        sheets: {
          orderBy: { order: "asc" },
          omit: { extraTables: true },   // xem chú thích ở nhánh .xlsx phía trên
          include: { template: true, items: { orderBy: { order: "asc" } } },
        },
      },
    });
    if (!quote) return res.status(404).json({ error: "Không tìm thấy báo giá" });
    if (!docDuocBaoGia(req.session, quote)) {
      return res.status(403).json({ error: "Bạn không có quyền tải báo giá này" });
    }
    // View bị lược không được tải bản đầy đủ, kể cả khi có quote:export per-user (RBAC-06).
    if (biLuocView(req.session)) return res.status(403).json({ error: "Bạn chỉ được xem phần được giao của báo giá này" });
    if (exportTooBig(quote)) {
      return res.status(413).json({ error: "Báo giá quá lớn để xuất trực tiếp — vui lòng dùng xuất nền (async)" });
    }

    const pdfQuote = {
      ...quote,
      subtotal: Number(quote.subtotal),
      vat: Number(quote.vat),
      total: Number(quote.total),
      vatPercent: Number(quote.vatPercent),
    };
    let buf;
    try {
      buf = await runExportJob("pdf", plain(pdfQuote), () => renderQuotePdf(pdfQuote), { signal: tinHieuHuy(res) });
    } catch (e) {
      if (daXuLyHuy(e, res)) return;
      throw e;
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${tenFileXuat(quote, id, "pdf")}"`);
    res.setHeader("Content-Length", buf.length);
    res.setHeader("Cache-Control", "no-store, private, max-age=0");   // per-user — never cache at CDN/browser
    res.end(buf);
    await audit(req, "quote.export.pdf", { resource: "quote", resourceId: id });
  })
);

export default router;
