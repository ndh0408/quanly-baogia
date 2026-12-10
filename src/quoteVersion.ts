import type { TxClient } from "./db.js";

/**
 * Lược ẢNH chứng từ thanh toán (`paidProof`, base64 tới ~900.000 ký tự/ảnh) khỏi bản chụp
 * phiên bản, giữ lại cờ `hasPaidProof` — CÙNG hình dạng `stripExtraProofs` (src/quoteUtils.ts)
 * đã dùng khi gửi client, để giao diện đọc phiên bản cũ không phải xử lý hai kiểu dữ liệu.
 *
 * VÌ SAO: phiên bản chỉ để ĐỐI CHIẾU cấu trúc/giá; ảnh không bao giờ được diff, mà mỗi lần lưu
 * có ảnh hưởng giá lại đẻ một hàng QuoteVersion mang trọn bộ ảnh — nhân với RETAIN_VERSION_KEEP
 * (mặc định 100) là phình DB và phình bản sao lưu. Ảnh gốc vẫn sống ở bản HIỆN TẠI của báo giá
 * và tải được qua GET /:id/extra/:sheetId/:rid/proof.
 *
 * ⚠️ TRÙNG LẶP CÓ CHỦ Ý: `stripExtraProofs` trong src/quoteUtils.ts làm y hệt việc này cho đường
 * GỬI CLIENT nhưng KHÔNG được export (và quoteUtils kéo theo db/permissions/money, không đáng
 * import vào đây). Ràng buộc "hai bản không được trôi khỏi nhau" nay do TEST giữ, không do kỷ
 * luật con người: tests/vdb-version-snapshot-proof.test.js so kết quả của hai đường trên cùng
 * một dữ liệu vào. Thêm trường ảnh thứ hai mà chỉ sửa một bên là test ĐỎ.
 *
 * KHÁC BIỆT DUY NHẤT so với bản kia (cố ý): bảng KHÔNG có khoá `items` thì giữ nguyên, không bị
 * thêm `items: []`. Payload phiên bản là dữ liệu đem đi DIFF — bịa thêm khoá làm diffVersions báo
 * `sheets` đã đổi cho một thay đổi không hề có.
 */
function stripProofsForSnapshot(extraTables: unknown): unknown {
  if (!Array.isArray(extraTables)) return extraTables ?? null;
  return extraTables.map((t: any) => {
    if (!t || typeof t !== "object") return t;
    // `extraTables` là cột Json TỰ DO: đường ghi lại ở src/hnWorkflow.ts và lúc nhân bản báo giá
    // KHÔNG đi qua sanitizeExtraTables, nên dữ liệu lịch sử có thể có `items` là object/chuỗi.
    // `.map` trên thứ đó ném TypeError NGAY TRONG transaction lưu báo giá ⇒ 500 và mất trắng lần
    // sửa. Không phải mảng thì để nguyên, không đụng tới.
    if (!Array.isArray(t.items)) return t;
    return {
      ...t,
      items: t.items.map((it: any) => {
        if (!it || typeof it !== "object") return it;
        const { paidProof, ...rest } = it;
        return { ...rest, hasPaidProof: !!paidProof };
      }),
    };
  });
}

/**
 * Snapshot the current state of a quote (including sheets+items) into QuoteVersion.
 * Called after every mutating operation that changes price/structure.
 */
export async function snapshotQuoteVersion(tx: TxClient, quoteId: number, actorId: number | null | undefined, reason: string | null) {
  const q = await tx.quote.findFirst({
    where: { id: quoteId },
    include: {
      sheets: {
        orderBy: { order: "asc" },
        include: {
          // `select` LIỆT KÊ ĐÚNG các cột payload dùng (bên dưới) — CỐ Ý không dùng `include`.
          // `include` lấy mọi cột của QuoteItem, kể cả `images` (mảng data-URL base64, tối đa 10
          // ảnh/hạng mục) mà payload không hề chép vào. Đo được: một báo giá 12 hạng mục có ảnh
          // làm lần đọc này giải TOAST 612 block rồi vứt — TRONG transaction lưu báo giá, tức kéo
          // dài đúng transaction đang giữ khoá hàng Quote + toàn bộ QuoteSheet.
          // Thêm trường vào payload thì PHẢI thêm vào đây, nếu không nó im lặng thành undefined.
          items: {
            orderBy: { order: "asc" },
            select: {
              order: true, kind: true, productId: true, name: true, detail: true, unit: true,
              quantity: true, quantityExact: true, unitPrice: true, days: true, shifts: true,
              notes: true, internalNote: true, formulas: true,
            },
          },
          template: { select: { code: true, name: true } },
        },
      },
    },
  });
  if (!q) return null;

  const versionNo = (q.currentVersion ?? 0);
  const payload = {
    reason: reason || null,
    quoteNumber: q.quoteNumber,
    title: q.title,
    toCompany: q.toCompany,
    toContact: q.toContact,
    toEmail: q.toEmail,
    toPhone: q.toPhone,
    toAddress: q.toAddress,
    customerId: q.customerId,
    companyId: q.companyId,
    fromContact: q.fromContact,
    fromPhone: q.fromPhone,
    fromTitle: q.fromTitle,
    fromAddress: q.fromAddress,
    city: q.city,
    quoteDate: q.quoteDate,
    executionDate: q.executionDate,
    greeting: q.greeting,
    vatPercent: q.vatPercent.toString(),
    notes: q.notes,
    status: q.status,
    showTotals: q.showTotals,
    subtotal: q.subtotal.toString(),
    vat: q.vat.toString(),
    // discount is price-affecting and triggers a version bump — it MUST be in the
    // snapshot or diffVersions can never show a discount change, and stored
    // subtotal+vat won't reconcile to total. (customerLogo is intentionally NOT
    // snapshotted: it's a large base64 blob and would bloat every version row.)
    // Nay là Σ discount các sheet; số của TỪNG sheet nằm trong `sheets[].discount` bên dưới.
    discount: q.discount.toString(),
    total: q.total.toString(),
    // Bảng Hà Nội cấp báo giá (từ 2026-09-15). Thiếu dòng này thì lịch sử phiên bản mất sạch phần
    // HN — và `diffVersions` không bao giờ hiện được thay đổi giá HN. Cắt ảnh chứng từ y như
    // extraTables của sheet (cùng hàm, để hai bản không trôi khỏi nhau).
    hnTables: stripProofsForSnapshot((q as { hnTables?: unknown }).hnTables),
    hnStatus: q.hnStatus,
    sheets: q.sheets.map((s) => ({
      templateCode: s.template?.code,
      templateName: s.template?.name,
      name: s.name,
      order: s.order,
      groupSubtotal: s.groupSubtotal,
      showImages: s.showImages,
      hideGroupAmounts: s.hideGroupAmounts,
      // Discount RIÊNG của sheet: đổi nó là đổi tiền → phải nằm trong snapshot, nếu không
      // diffVersions không bao giờ chỉ ra được vì sao tổng đổi.
      discount: s.discount?.toString() ?? "0",
      // KHÔNG chép ẢNH base64 vào snapshot phiên bản (item.images ở dòng item, paidProof trong
      // extraTables): ảnh nặng, mỗi lần lưu tạo snapshot → phình DB. Phiên bản chỉ lưu cấu trúc/giá
      // để đối chiếu; ảnh sống ở bản HIỆN TẠI của báo giá.
      extraTables: stripProofsForSnapshot(s.extraTables),
      items: s.items.map((it) => ({
        order: it.order,
        kind: it.kind,
        productId: it.productId,
        name: it.name,
        detail: it.detail,
        unit: it.unit,
        quantity: it.quantity.toString(),
        quantityExact: it.quantityExact,
        unitPrice: it.unitPrice.toString(),
        days: it.days?.toString() ?? null,
        // Số Ca (CINETOUR): chỉ có khoá khi dòng mang số — ảnh chụp phiên bản của mọi báo giá khác y như trước.
        ...(it.shifts != null ? { shifts: it.shifts.toString() } : {}),
        notes: it.notes,
        internalNote: it.internalNote,
        formulas: it.formulas,
      })),
    })),
  };
  // Upsert: cosmetic edits don't bump currentVersion, so the same versionNo may be
  // snapshotted again — refresh that revision's snapshot instead of violating the
  // (quoteId, versionNo) unique constraint.
  return tx.quoteVersion.upsert({
    where: { quoteId_versionNo: { quoteId, versionNo } },
    create: {
      quoteId,
      versionNo,
      payload,
      total: q.total,
      createdById: actorId ?? null,
    },
    update: {
      payload,
      total: q.total,
      createdById: actorId ?? null,
    },
  });
}

/** Compute a shallow diff between two version payloads. Returns array of changed keys with old/new. */
/**
 * "KHÔNG CÓ" và "RỖNG" là MỘT khi so hai phiên bản.
 *
 * Bản ghi phiên bản lưu trong CSDL là ảnh chụp tại thời điểm lưu, nên ảnh chụp TRƯỚC một lần
 * thêm trường sẽ không có khoá đó (`undefined`), còn ảnh chụp SAU có `null` hoặc `[]`.
 * `JSON.stringify(undefined)` ra `undefined` còn `JSON.stringify(null)` ra `"null"` → khác nhau,
 * nên mọi lần so một phiên bản cũ với một phiên bản mới đều báo trường đó "đã đổi" dù người dùng
 * không hề đụng vào. ĐO ĐƯỢC ở đợt thêm `hnTables`/`hnStatus` (2026-09-15): mọi báo giá cũ đều
 * hiện hai dòng thay đổi ma. Nhiễu kiểu đó làm người ta thôi đọc bảng so sánh — mà bảng so sánh
 * là thứ duy nhất trả lời được "ai đổi giá lúc nào".
 *
 * Gộp `undefined`/`null`/`[]`/`{}` về một giá trị. Không giấu thay đổi thật: một trường đi từ
 * rỗng sang CÓ nội dung vẫn hiện, chỉ bỏ đúng cặp rỗng↔vắng mặt.
 */
function khongCoHayRong(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

/**
 * Cùng họ lỗi với `khongCoHayRong` nhưng nằm SÂU trong khoá: ba cột của BẢNG NỘI BỘ (NS · Lưu kho · Chứng
 * từ, 4e24308). `sanitizeExtraTables` / `sanitizeHnTables` dựng lại từng hàng và từ đợt đó ghi
 * `ns: null, luuKho: false, chungTu: null` vào MỌI hàng, còn ảnh chụp phiên bản lưu trước đợt không có ba
 * khoá. So nguyên JSON thì mọi báo giá có bảng nội bộ hiện "sheets" / "hnTables" ĐÃ ĐỔI ở lần so đầu tiên
 * qua mốc đó, dù không ai đụng vào — `khongCoHayRong` chỉ gộp được ở cấp khoá ngoài cùng.
 *
 * Bỏ ba khoá khi chúng mang GIÁ TRỊ MẶC ĐỊNH (vắng mặt ≡ mặc định) ở mọi hàng của mọi bảng nội bộ — bảng
 * theo trang (`sheets[].extraTables[].items[]`) lẫn bảng Hà Nội cấp báo giá (`hnTables[].items[]`) — rồi
 * mới so. Giá trị thật (NS có chữ, đã lưu kho, có chứng từ) giữ nguyên khoá nên thay đổi thật vẫn hiện.
 * Chỉ dùng để SO; `before` / `after` trả về vẫn là dữ liệu gốc của phiên bản.
 */
const laMacDinhNoiBo: Record<string, (v: unknown) => boolean> = {
  ns: (v) => v == null || (typeof v === "string" && v.trim() === ""),
  luuKho: (v) => v == null || v === false,
  chungTu: (v) => v == null || v === "",
};
function boMacDinhNoiBo(tables: unknown): unknown {
  if (!Array.isArray(tables)) return tables;
  return tables.map((t: any) => {
    // Cột Json tự do (xem stripProofsForSnapshot): bảng / hàng lạ hình dạng thì để nguyên, không đoán.
    if (!t || typeof t !== "object" || !Array.isArray(t.items)) return t;
    return {
      ...t,
      items: t.items.map((it: any) => {
        if (!it || typeof it !== "object") return it;
        const gon = { ...it };
        for (const [k, macDinh] of Object.entries(laMacDinhNoiBo)) if (macDinh(gon[k])) delete gon[k];
        return gon;
      }),
    };
  });
}
function deSoPhienBan(k: string, v: unknown): unknown {
  if (k === "hnTables") return boMacDinhNoiBo(v);
  if (k === "sheets" && Array.isArray(v)) {
    return v.map((s: any) => (s && typeof s === "object" && Array.isArray(s.extraTables) ? { ...s, extraTables: boMacDinhNoiBo(s.extraTables) } : s));
  }
  return v;
}

export function diffVersions(a: any, b: any) {
  const out: { key: string; before: unknown; after: unknown }[] = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (khongCoHayRong(a?.[k]) && khongCoHayRong(b?.[k])) continue;
    if (JSON.stringify(deSoPhienBan(k, a?.[k])) !== JSON.stringify(deSoPhienBan(k, b?.[k]))) {
      out.push({ key: k, before: a?.[k] ?? null, after: b?.[k] ?? null });
    }
  }
  return out;
}
