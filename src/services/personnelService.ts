// Tầng SERVICE cho domain Nhân sự (hồ sơ nhân công theo dự án). Bê NGUYÊN logic từ
// personnel.routes.ts (giữ hành vi y hệt): phân quyền theo phạm vi (canScoped/READ_ALL),
// 🔵 tính thuế (computeTax) + 🩷 tra cứu Dự án (buildProjectRef) lúc đọc, audit. Route chỉ còn:
// validate → gọi service → res. Mẫu chuẩn theo customerService.ts / quoteService.ts.
import type { Request } from "express";
import { prisma, type TxClient } from "../db.js";
import { audit } from "../audit.js";
import { can, canScoped, PERMISSIONS as P } from "../permissions.js";
import { buildProjectRef, nguoiTaoCuaMaSanXuat, computeTax, codeLabel, sheetCode, soMa, type ProjectRef } from "./projectRef.js";
import { httpError } from "../httpError.js";
import { normalizeSearch, searchTextFilter } from "../searchText.js";
import { buildContractDocx, type HangNghiemThu } from "./contractDocx.js";
import { capSoTheoThang, congTyTheoTen, KHUON_SO_THANG } from "../soChungTu.js";
import { bangNoiBoTheoSheet, bangHnTheoBaoGia } from "../bangNoiBoSql.js";
import { hangHdnsCuaBaoGia, conChoHoSo, conChoKhiAnLuong, khoaNguonHdns, type HangHdns } from "../hdnsCho.js";
import { dsMauBangNoiBo, type MauBangNoiBo } from "../quoteUtils.js";
import { storeProof, removeProof, readProofDataUrl } from "../paymentProof.js";
import { encodePiiForWrite, decodePiiOnRead, decodePiiList, idCardLookupWhere, isPiiEncryptionEnabled } from "../piiFields.js";
import { phanTrang } from "../pagination.js";
import { khoangNamVN, namVN } from "../vnTime.js";

type Action = "read" | "edit" | "delete"; // NGUYÊN TỬ: edit/delete riêng (trước gộp "manage")

// Các trường được dò khi tìm kiếm hồ sơ Nhân sự → gộp vào cột searchText (chuẩn-hóa bỏ dấu).
// KHI ĐÃ BẬT MÃ HOÁ, idCard BỊ LOẠI khỏi cột tìm kiếm. `searchText` là cột phẳng không mã hoá nằm
// ngay cạnh trong cùng bản dump — để CCCD trong đó thì mã hoá cột `idCard` chỉ còn là trang trí.
// Tra CCCD bằng-đúng vẫn chạy, qua chỉ mục mù (idCardLookupWhere).
// XUẤT cho công cụ dọn mã dự án (src/maDuAnDonDep.ts) — đổi mã sản xuất của hồ sơ thì searchText phải dựng lại bằng
// ĐÚNG công thức này, không phải một bản chép tay.
export const personnelSearchText = (r: Record<string, any>) =>
  isPiiEncryptionEnabled()
    ? normalizeSearch(r.fullName, r.projectName, r.projectNameContract, r.projectCode, r.taxCode, r.phone)
    : normalizeSearch(r.fullName, r.projectName, r.projectNameContract, r.projectCode, r.taxCode, r.phone, r.idCard);

// Tải bản ghi + 403 nếu caller không được làm `action` (read|manage) với nó (owner = createdById).
async function loadAuthorized(req: Request, action: Action) {
  // `omit` ảnh chứng từ: hàm này chỉ cần `createdById` để kiểm quyền, nhưng `findFirst` trần kéo
  // MỌI cột — gồm `paymentProof` (data-URL base64 tới ~900KB). Nó chạy ở đầu mọi đường đọc/ghi hồ
  // sơ, và riêng với `getPaymentProof` thì cột đó bị đọc HAI LẦN cho một lượt xem ảnh (ở đây rồi
  // lại ở truy vấn riêng ngay sau). Không caller nào của loadAuthorized dùng tới nó: markPayment và
  // getPaymentProof đều tự truy vấn lấy cột này. Phát hiện qua ultracode audit vòng 2.
  const rec = await prisma.personnelRecord.findFirst({ where: { id: (req.params as any).id }, omit: { paymentProof: true } });
  if (!rec) throw httpError(404, "Không tìm thấy hồ sơ nhân sự");
  if (!canScoped(req.session, "personnel", action, rec, "createdById")) {
    throw httpError(403, "Bạn không có quyền với hồ sơ này");
  }
  return rec;
}

/**
 * BA ĐƯỜNG GHI RIÊNG LẺ CỦA NHÂN SỰ TỪNG TRẢ VỀ BẢN GHI ĐÃ GIẢI MÃ CHO NGƯỜI KHÔNG ĐƯỢC ĐỌC NÓ.
 *
 * markPayment / writeNoteField (kế toán ghi chú / note) / markConfirm gác quyền ở ROUTE bằng một Ô
 * ĐỘC LẬP trong ma trận Phân quyền — `personnel:pay`, `personnel:accounting-note`,
 * `personnel:confirm` — KHÔNG nằm trong `ADMIN_ONLY_PERMISSIONS`, nên admin tích được cho BẤT KỲ
 * tài khoản nào mà KHÔNG kèm theo bất kỳ ô "Xem hồ sơ" nào (mọi vai trò MẶC ĐỊNH — accountant, hr,
 * admin — đều bundle sẵn `personnel:read:all` cùng các ô này, nên hành vi hiện tại của họ KHÔNG đổi
 * một bit nào bởi thay đổi dưới đây; chỉ cấu hình PER-USER tuỳ chỉnh mới lộ ra khác biệt).
 *
 * Trước bản vá, cả ba hàm tự `prisma.personnelRecord.findFirst({ select: {...vài cột...} })` rồi
 * `return decorate(decodePiiOnRead(...))` — BẢN GHI ĐÃ GIẢI MÃ ĐẦY ĐỦ (CCCD, số tài khoản, lương).
 * `PersonnelRecord.id` là số tăng dần đếm được → tài khoản chỉ có `personnel:pay` một mình đếm
 * 1,2,3… là moi sạch PII + lương toàn công ty qua đúng endpoint GHI, đi vòng qua mọi lớp chặn ở GET.
 *
 * CỐ Ý KHÔNG chặn cả LẦN GHI (không throw 403 khi thiếu phạm vi đọc): comment ngay tại
 * `personnel.routes.ts` (`/:id/payment`) ghi rõ "Quyền RIÊNG personnel:pay (KHÔNG cần manage,
 * KHÔNG owner-scope → kế toán đánh dấu MỌI hồ sơ)" — đó là thiết kế CÓ CHỦ Ý, không phải lỗ hổng
 * (một kế toán chỉ tích đúng ô "Đánh dấu đã thanh toán" phải đánh dấu được hồ sơ của BẤT KỲ ai).
 * Chặn theo phạm vi ĐỌC như `assertEmployeeInReadScope` (employeeService.ts) làm với PUT/DELETE sẽ
 * phá đúng khả năng đó. Cái LỘ không nằm ở việc GHI được, mà ở việc PHẢN HỒI cõng theo PII — nên chỉ
 * cắt PHẢN HỒI: có phạm vi đọc thì trả bản ghi đầy đủ như cũ (không đổi hành vi cho mọi tài khoản
 * thật); không có thì chỉ trả đúng vài trường giao dịch vừa ghi (không giải mã, không decorate).
 * Client (web/src/pages/Personnel.tsx) vốn đã KHÔNG dùng phần thân trả về của ba lời gọi này — luôn
 * `reload()` qua `listPersonnel` (đã lọc phạm vi đúng) ngay sau khi lưu — nên đổi phần thân trả về
 * không chạm gì tới UI thật.
 */
function coPhamViDocPersonnel(req: Request, rec: { createdById: number | null }): boolean {
  return !!canScoped(req.session, "personnel", "read", rec, "createdById");
}

/**
 * Giải mã bản ghi để TRẢ VỀ sau một lượt ghi tại chỗ (thanh toán, xác nhận, ghi chú) — KHÔNG ném.
 *
 * Soát chéo files#2: bốn đường này ghi CSDL + nhật ký XONG rồi mới `decodePiiOnRead` để trả về. Hàng có
 * bản mã hỏng (FILE-12 nay cho nó hiện trên danh sách, bấm được) làm lệnh giải mã ném 500 SAU khi đã
 * commit: người dùng thấy "thất bại" trong khi paidAt/ghi chú đã lưu, bấm lại là thêm object chứng từ mồ
 * côi và dòng audit trùng. Các thao tác này không đụng cột PII, nên không chặn chúng (kế toán vẫn phải
 * đánh dấu được hồ sơ); chỉ trả hàng với PII = null + cờ piiLoi, khớp đúng trạng thái đã commit.
 */
const giaiMaPhanHoiSauGhi = (rec: Record<string, any>): any => decodePiiList("PersonnelRecord", [rec])[0];

const ownerSelect = { createdBy: { select: { id: true, displayName: true, username: true } } };

/** Bảng nghiệm thu lưu dạng chuỗi JSON (để đi chung đường mã hoá PII). Chuỗi hỏng → null, không làm sập trang. */
function docNghiemThu(v: unknown): HangNghiemThu[] | null {
  if (typeof v !== "string" || !v) return null;
  try { const ds = JSON.parse(v); return Array.isArray(ds) && ds.length ? ds : null; } catch { return null; }
}
/** Thân request → dữ liệu ghi: bảng nghiệm thu thành chuỗi; trường không gửi lên thì không đụng. */
const banGhiTuThan = (b: Record<string, any>): Record<string, any> =>
  (b.acceptanceItems === undefined ? { ...b } : { ...b, acceptanceItems: b.acceptanceItems ? JSON.stringify(b.acceptanceItems) : null });

/**
 * SỐ HỢP ĐỒNG "2026/12/001-GN" (chị Lan Anh 2026-12-07). Trả số cần GHI, hoặc `undefined` khi không đổi gì:
 *   · đã có số (gõ tay hoặc cấp trước đó) → giữ nguyên, kể cả khi sửa ngày: số có thể đã in trên hợp đồng đã ký. Muốn số mới
 *     thì xoá trống ô rồi Lưu;
 *   · chưa có → cấp theo THÁNG BẮT ĐẦU của thời hạn thực hiện + mã công ty. Thiếu một trong hai thì để trống, không đoán.
 */
async function soHopDong(sau: Record<string, any>, truoc: { id: number; laborContractNo: string | null } | null, tx: TxClient): Promise<string | undefined> {
  const dangDung = async (so: string) => !!(await tx.personnelRecord.findFirst({
    where: { laborContractNo: so, ...(truoc ? { id: { not: truoc.id } } : {}) }, select: { id: true }, includeDeleted: true,
  } as any));
  // Soi "số đã dùng chưa" rồi mới ghi là hai bước: hai người gõ cùng một số cùng lúc (hay một người gõ, một người để máy cấp) đều
  // thấy "chưa dùng". Mọi lần cấp / nhận số theo khuôn xếp hàng qua MỘT khoá, giữ tới hết transaction.
  const xepHang = () => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('so-hop-dong-nhan-su'))`;
  const so = String(sau.laborContractNo ?? "").trim();
  if (so) {
    if (so === (truoc?.laborContractNo ?? "").trim() || !KHUON_SO_THANG.test(so)) return undefined;
    await xepHang();
    if (await dangDung(so)) {
      throw httpError(409, `Số hợp đồng ${so} đã dùng cho hồ sơ khác — để trống ô này, máy sẽ cấp số kế tiếp.`);
    }
    return undefined;
  }
  if (!sau.workStart) return undefined;
  const cty = await congTyTheoTen(sau.company, tx);
  if (cty) await xepHang();
  return cty ? capSoTheoThang({ loai: "hdns", tienTo: cty.tienTo, ngay: new Date(sau.workStart) }, tx, dangDung) : undefined;
}

// 🔵 Gắn field công thức (pit, taxableIncome) + 🩷 field tham chiếu Dự án vào bản ghi khi TRẢ VỀ.
// Các field này KHÔNG lưu DB — luôn tính/tra lúc đọc nên không bao giờ lệch với Lương/Dự án.
function decorate<T extends { salary: unknown; projectCode: string | null; paidAt?: Date | null; confirmedAt?: Date | null }>(rec: T, refMap: Map<string, ProjectRef>) {
  const { pit, taxableIncome } = computeTax(rec.salary == null ? null : Number(rec.salary));
  const ref = refMap.get((rec.projectCode ?? "").toString().trim());
  return {
    ...rec,
    pit, taxableIncome,
    acceptanceItems: docNghiemThu((rec as { acceptanceItems?: unknown }).acceptanceItems),
    salesContractNo: ref?.salesContractNo ?? null,
    salesContractDate: ref?.salesContractDate ?? null,
    purchaseOrder: ref?.purchaseOrder ?? null,
    preTaxAmount: ref?.preTaxAmount ?? null,
    // THANH TOÁN: KẾ TOÁN bấm (rec.paidAt). XÁC NHẬN: ADMIN bấm (rec.confirmedAt → "Đã ký").
    // paidAt/confirmedAt đi kèm (qua ...rec) để FE hiện ngày.
    payment: rec.paidAt ? "Đã thanh toán" : "Chưa thanh toán",
    confirmed: rec.confirmedAt ? "Đã ký" : null,
  };
}

/**
 * NĂM của một hồ sơ (chủ repo 2026-12-22: trang Nhân sự cũng chọn được năm): năm bắt đầu làm việc; chưa nhập ngày làm việc
 * thì năm tạo hồ sơ — hồ sơ nào cũng thuộc đúng một năm. `locNamHoSo` là cùng luật đó ở dạng điều kiện CSDL.
 */
const namHoSo = (r: { workStart: Date | null; createdAt: Date }) => namVN(r.workStart ?? r.createdAt);
const locNamHoSo = (nam: number) => ({ OR: [{ workStart: khoangNamVN(nam) }, { workStart: null, createdAt: khoangNamVN(nam) }] });

export async function listPersonnel(req: Request) {
  const { q, page, size, sort, order, year } = req.query as any;
  const where: Record<string, any> = {};
  // Phân quyền dữ liệu: ai KHÔNG có read:all (manager) chỉ thấy hồ sơ MÌNH tạo.
  if (!can(req.session, P.PERSONNEL_READ_ALL)) where.createdById = req.session.userId;
  // Các nút năm đếm trên MỌI hồ sơ người này được thấy, không theo ô tìm: gõ tìm thì "thư mục" không nhảy số.
  const phamVi = { ...where };
  if (year) where.AND = [locNamHoSo(year)];
  // Tìm KHÔNG dấu / sai dấu trên cột searchText (fullName+projectName+projectCode+taxCode+phone+idCard).
  if (q) {
    // Tìm theo cột chuẩn-hoá HOẶC khớp CHÍNH XÁC số CCCD qua chỉ mục mù (khi đã bật mã hoá).
    const byIdCard = idCardLookupWhere(q);
    where.OR = byIdCard ? [{ searchText: searchTextFilter(q) }, byIdCard] : [{ searchText: searchTextFilter(q) }];
  }
  // SẮP THEO LƯƠNG khi đã mã hoá (FILE-07): ORDER BY "salary" chạy trên cột THÔ, mà sau cutover
  // (PII_PLAINTEXT_CUTOVER) cột thô của mọi hồ sơ tạo/sửa sau đó là NULL → chúng dồn về một đầu theo
  // thứ tự tuỳ ý, chỉ hàng cũ còn cột thô mới được xếp. Sắp trên giá trị ĐÃ GIẢI MÃ của toàn tập lọc
  // (đúng tập 2 cột mà tổng lương bên dưới vốn đã phải quét), rồi lấy trang theo id.
  const sapTheoLuongGiaiMa = sort === "salary" && isPiiEncryptionEnabled();
  const [total, dataTheoCot, salaryRows, ngayHoSo] = await Promise.all([
    prisma.personnelRecord.count({ where }),
    sapTheoLuongGiaiMa ? Promise.resolve(null) : prisma.personnelRecord.findMany({
      where, orderBy: { [sort]: order }, skip: (page - 1) * size, take: size, include: ownerSelect,
      omit: { paymentProof: true },   // ảnh chứng từ NẶNG (base64) → KHÔNG tải ở list; lấy on-demand
    }),
    // Tổng lương PHẢI cộng trên giá trị ĐÃ GIẢI MÃ, không phải SQL SUM trên cột thô.
    //
    // ultracode audit 2026-09-09: `aggregate({_sum:{salary}})` cũ chạy thẳng trên cột `salary` thô —
    // từ khi PII_PLAINTEXT_CUTOVER bật (fc053c2), cột thô của mọi hồ sơ tạo/sửa SAU đó = NULL, và SQL
    // SUM bỏ qua NULL theo ngữ nghĩa chuẩn → tổng lương/thuế TNCN thiếu dần theo thời gian, không ai
    // báo lỗi vì phép tính vẫn "chạy được", chỉ ra số sai. Chỉ SELECT 2 cột (không phải cả hồ sơ) nên
    // rẻ ngay cả khi quét TOÀN BỘ tập lọc (không phân trang, vì tổng phải tính trên "toàn bộ lọc").
    prisma.personnelRecord.findMany({ where, select: { id: true, salary: true, salaryEnc: true } }),
    prisma.personnelRecord.findMany({ where: phamVi, select: { workStart: true, createdAt: true } }),
  ]);
  const demNam = new Map<number, number>();
  for (const r of ngayHoSo) { const n = namHoSo(r); demNam.set(n, (demNam.get(n) ?? 0) + 1); }
  const years = [...demNam.entries()].sort((a, b) => b[0] - a[0]).map(([value, count]) => ({ value, count }));
  // Giải mã tập lương MỘT lần, dùng chung cho nhánh sắp theo lương và phần cộng tổng (log lỗi của hàng
  // hỏng chỉ ghi một lần mỗi request). Qua decodePiiList (không ném): một hàng hỏng không làm sập cả
  // trang + tổng lương (FILE-12) — hàng đó tính như chưa có lương và mang cờ piiLoi.
  const luongDaGiai = decodePiiList("PersonnelRecord", salaryRows as any[]).map((r: any) => ({
    id: r.id as number,
    v: r.salary == null || r.salary === "" ? null : Number(r.salary),
    loi: !!r.piiLoi,
  }));
  let data = dataTheoCot;
  if (!data) {
    // Cùng ngữ nghĩa NULL với Postgres: ASC → NULL cuối, DESC → NULL đầu. Hoà thì theo id cho ổn định.
    const huong = order === "asc" ? 1 : -1;
    const idTrang = [...luongDaGiai]
      .sort((a, b) => {
        if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.id - b.id : (a.v == null ? 1 : -1) * huong;
        return a.v === b.v ? a.id - b.id : (a.v - b.v) * huong;
      })
      .slice((page - 1) * size, page * size)
      .map((x) => x.id);
    const hang = await prisma.personnelRecord.findMany({ where: { id: { in: idTrang } }, include: ownerSelect, omit: { paymentProof: true } });
    const theoId = new Map(hang.map((h) => [h.id, h]));
    data = idTrang.map((id) => theoId.get(id)).filter((h): h is NonNullable<typeof h> => !!h);
  }
  // 🩷 Tra cứu dữ liệu Dự án theo mã sản xuất — CHỈ cho các dòng đang hiển thị (truy vấn hẹp).
  const refMap = await buildProjectRef(data.map((r) => r.projectCode));
  // Chỉ báo "có ảnh chứng từ" mà KHÔNG tải base64 (truy vấn id hẹp).
  const proofIds = new Set((await prisma.personnelRecord.findMany({
    where: { id: { in: data.map((r) => r.id) }, OR: [{ paymentProof: { not: null } }, { paymentProofKey: { not: null } }] }, select: { id: true },
  })).map((r) => r.id));
  const decorated = decodePiiList("PersonnelRecord", data).map((r) => ({ ...decorate(r as any, refMap), hasPaymentProof: proofIds.has(r.id) }));
  // Tổng (toàn bộ lọc): Thuế TNCN = ΣLương/9, Thu nhập chịu thuế = ΣLương×10/9 (công thức đã chốt).
  const salarySum = luongDaGiai.reduce((s, r) => s + (r.v ?? 0), 0);
  const tax = computeTax(salarySum);
  // `piiLoi` = số hồ sơ trong tập lọc có bản mã không giải mã được — lương của chúng KHÔNG nằm trong
  // tổng (soát chéo files#1). Trước FILE-12 cả trang trả 500 nên người dùng biết có lỗi; sau FILE-12
  // tổng thiếu tiền mà trông như số thật. Giao diện dựa vào trường này để cảnh báo "tổng thiếu N hồ sơ".
  const summary = { salary: salarySum, pit: tax.pit ?? 0, taxableIncome: tax.taxableIncome ?? 0, piiLoi: luongDaGiai.filter((r) => r.loi).length };
  return { ...phanTrang(decorated, total, page, size), summary, years };
}

// Danh sách DỰ ÁN (báo giá ĐÃ CHỐT) để CHỌN khi tạo hồ sơ — tự điền Tên dự án / Mã dự án /
// Account / CTY. Account chỉ thấy dự án của CHÍNH MÌNH (createdById); admin/
// người có read:all thấy hết. Mỗi "mã sản xuất" (mỗi sheet, hậu tố _1/_2…) là 1 dòng chọn.
/** Trần số báo giá của ô chọn dự án (DB-12). */
export const TRAN_CHON_DU_AN = 300;

export async function listProjects(req: Request) {
  const { q } = req.query as any;
  const where: Record<string, any> = { status: "converted", deletedAt: null };
  if (!can(req.session, P.PERSONNEL_READ_ALL)) where.createdById = req.session.userId;   // Account: chỉ dự án của mình
  // + cột searchText đã chuẩn hoá của Quote (có GIN trgm) để gõ KHÔNG DẤU vẫn ra tên dự án (DB-08);
  // giữ các vế ILIKE cũ để không mất kết quả nào (vd mã sản xuất có hậu tố).
  if (q) where.OR = [
    { searchText: searchTextFilter(q) },
    { title: { contains: q, mode: "insensitive" } },
    { projectCode: { contains: q, mode: "insensitive" } },
    { quoteNumber: { contains: q, mode: "insensitive" } },
  ];
  const quotes = await prisma.quote.findMany({
    where, take: TRAN_CHON_DU_AN, orderBy: { createdAt: "desc" },
    select: {
      quoteNumber: true, projectCode: true, projectVersion: true, title: true,
      company: { select: { name: true } },
      createdBy: { select: { displayName: true } },
      sheets: { orderBy: { order: "asc" }, select: { id: true, name: true, codeNo: true } },
    },
  });
  const data: Array<Record<string, string>> = [];
  for (const qt of quotes) {
    const sheets = qt.sheets.length ? qt.sheets : [{ id: -1, name: "" } as any];
    sheets.forEach((sh: any, i: number) => {
      data.push({
        projectCode: sheetCode(qt, soMa(sh, i), sheets.length),   // = mã sản xuất (khớp tra cứu cột HĐ)
        projectName: qt.title || "",                       // Tên dự án
        accountName: qt.createdBy?.displayName || "",       // Account (người tạo báo giá)
        company: qt.company?.name || "",                   // CTY
        sheetName: sh.name || "",                           // Hạng Mục (gợi ý khi nhiều sheet)
      });
    });
  }
  // Chạm trần thì dự án cũ hơn không có trong ô chọn — báo để giao diện nhắc gõ thêm từ khoá (DB-12).
  return { data, truncated: quotes.length >= TRAN_CHON_DU_AN };
}

/**
 * MÃ DỰ ÁN GHI VÀO HỒ SƠ PHẢI THUỘC PHẠM VI NGƯỜI GHI (RBAC-03, audit 2026-09-23).
 *
 * Picker ở GET /api/personnel/projects chỉ đưa ra dự án CỦA MÌNH cho người không có read:all, nhưng
 * đường ghi nhận `projectCode` tuỳ ý — và phản hồi được `decorate` bằng buildProjectRef (không lọc
 * người dùng): số HĐ bán, PO, ngày ký, tiền trước thuế của DỰ ÁN NGƯỜI KHÁC. Mã sản xuất đoán được
 * (FE_A26_001, GN26050…), nên manager chỉ có quote:read:own vẫn đọc ngang doanh số của Account khác.
 *
 * Luật đúng bằng picker: người có personnel:read:all ghi mã nào cũng được; người khác chỉ bị chặn khi
 * mã trỏ vào dự án đã chốt của NGƯỜI KHÁC mà không trỏ vào dự án nào của chính mình. Mã không khớp
 * dự án nào (nhập tay tự do) vẫn cho — buildProjectRef không trả gì cho mã đó nên không có gì để lộ.
 */
async function assertProjectCodeInScope(req: Request, code: unknown) {
  if (typeof code !== "string" || !code.trim() || can(req.session, P.PERSONNEL_READ_ALL)) return;
  const chu = await nguoiTaoCuaMaSanXuat(code);
  if (chu.length && !chu.includes(Number(req.session.userId))) {
    throw httpError(403, "Mã dự án không thuộc dự án của bạn");
  }
}

/** Trả tối đa từng này HÀNG đang chờ; quét báo giá theo lô cho tới khi đủ, nên 500 báo giá mới đã lập xong không che mất hàng cũ còn thiếu. */
const TRAN_HDNS = 500, LO_HDNS = 200, TRAN_QUET_HDNS = 5000;
const CHON_BG_HDNS = {
  id: true, companyId: true, status: true, quoteNumber: true, projectCode: true, projectVersion: true, title: true, executionDate: true,
  company: { select: { name: true } }, createdBy: { select: { displayName: true } },
  sheets: { orderBy: [{ order: "asc" as const }, { id: "asc" as const }], select: { id: true, order: true, name: true, codeNo: true } },
};

/**
 * HÀNG HĐNS CHỜ LẬP HỒ SƠ (chị Lan Anh 2026-12-07: "khi chọn HDNS sẽ nhảy thông tin qua trang Nhân sự"). Đọc thẳng từ báo giá nên
 * chọn HĐNS rồi Lưu là hàng có mặt ngay; đổi sang chứng từ khác, hay lập đủ hồ sơ, là hàng tự rời danh sách.
 * Phạm vi báo giá CÙNG với ô chọn dự án (listProjects).
 */
export async function listHdnsCho(req: Request): Promise<{ data: HangHdns[]; truncated: boolean }> {
  const moi = can(req.session, P.PERSONNEL_READ_ALL), uid = Number(req.session.userId);
  const nhan = await prisma.$queryRaw<{ id: number }[]>`
    SELECT q.id FROM "Quote" q
     WHERE q."deletedAt" IS NULL AND q.status <> 'lost'
       AND (${moi}::boolean OR q."createdById" = ${uid})
       AND ((jsonb_typeof(q."hnTables") = 'array' AND q."hnTables" @> '[{"items":[{"chungTu":"HDNS"}]}]'::jsonb)
            OR EXISTS (SELECT 1 FROM "QuoteSheet" s
                        WHERE s."quoteId" = q.id AND jsonb_typeof(s."extraTables") = 'array'
                          AND s."extraTables" @> '[{"items":[{"chungTu":"HDNS"}]}]'::jsonb))
     ORDER BY q."quoteDate" DESC, q.id DESC
     LIMIT ${TRAN_QUET_HDNS + 1}`;
  const ids = nhan.slice(0, TRAN_QUET_HDNS).map((r) => r.id);
  if (!ids.length) return { data: [], truncated: false };
  const dsMau = await dsMauBangNoiBo();
  const data: HangHdns[] = [];
  let i = 0;
  for (; i < ids.length && data.length <= TRAN_HDNS; i += LO_HDNS) data.push(...await hangChoTheoLo(ids.slice(i, i + LO_HDNS), dsMau, moi ? null : uid));
  return { data: data.slice(0, TRAN_HDNS), truncated: nhan.length > TRAN_QUET_HDNS || i < ids.length || data.length > TRAN_HDNS };
}

/**
 * Hàng còn chờ của một lô báo giá. `chiCua` = người chỉ được đọc hồ sơ MÌNH tạo (null: đọc hết). Hàng đã có hồ sơ do người khác
 * lập thì KHÔNG trả số còn lại cho người đó: lấy tiền hàng trừ số còn lại là ra đúng lương trong hồ sơ họ không được mở.
 */
async function hangChoTheoLo(ids: number[], dsMau: MauBangNoiBo[], chiCua: number | null): Promise<HangHdns[]> {
  const [quotes, bangSheet, bangHn, daCo] = await Promise.all([
    prisma.quote.findMany({ where: { id: { in: ids } }, select: CHON_BG_HDNS }),
    bangNoiBoTheoSheet(ids),
    bangHnTheoBaoGia(ids),
    prisma.personnelRecord.findMany({ where: { sourceQuoteId: { in: ids } }, select: { id: true, createdById: true, sourceQuoteId: true, sourceSide: true, sourceRid: true, salary: true, salaryEnc: true } }),
  ]);
  // Lương đã mã hoá: cộng trên giá trị ĐÃ GIẢI MÃ (cùng lý do với tổng lương ở listPersonnel).
  const daLap = new Map<string, { so: number; tong: number }>(), coNguoiKhac = new Set<string>(), cuaToi = new Map<string, number>();
  for (const r of decodePiiList("PersonnelRecord", daCo as any[]) as any[]) {
    const k = khoaNguonHdns(r.sourceQuoteId, r.sourceSide, r.sourceRid);
    const cu = daLap.get(k) ?? { so: 0, tong: 0 };
    daLap.set(k, { so: cu.so + 1, tong: cu.tong + (Number(r.salary) || 0) });
    if (chiCua != null && r.createdById !== chiCua) coNguoiKhac.add(k);
    else cuaToi.set(k, (cuaToi.get(k) ?? 0) + (Number(r.salary) || 0));
  }
  const theoId = new Map(quotes.map((q) => [q.id, q]));
  return ids.flatMap((id) => {
    const quote = theoId.get(id);
    if (!quote) return [];
    const sheetTables = bangSheet.filter((s) => s.quoteId === id).sort((a, b) => a.order - b.order || a.sheetId - b.sheetId);
    return hangHdnsCuaBaoGia({ quote, sheetTables, bangHn: bangHn.get(id) ?? [], dsMau, daLap }).flatMap((h) => {
      if (!coNguoiKhac.has(h.key)) return conChoHoSo(h) ? [h] : [];
      return conChoKhiAnLuong(h, cuaToi.get(h.key) ?? 0) ? [{ ...h, conLai: h.amount, conLaiAn: true }] : [];
    });
  });
}

/**
 * Liên kết hồ sơ ↔ hàng báo giá: báo giá trong phạm vi người ghi, hàng CÒN mang chứng từ HĐNS, và mã dự án trên hồ sơ đúng là của hàng
 * đó (lệch thì lương của dự án này lại trừ vào số còn thiếu của dự án kia). Chạy TRONG transaction ghi hồ sơ, khoá chia sẻ hàng báo giá:
 * người khác không đổi chứng từ / xoá hàng xen giữa lúc kiểm và lúc ghi.
 */
async function kiemNguonHdns(req: Request, n: { quoteId: number; side: "sheet" | "hn"; rid: string }, maDuAn: unknown, dsMau: MauBangNoiBo[], tx: TxClient) {
  await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${n.quoteId} FOR SHARE`;
  const q = await tx.quote.findFirst({ where: { id: n.quoteId }, select: { ...CHON_BG_HDNS, createdById: true } });
  if (!q || (!can(req.session, P.PERSONNEL_READ_ALL) && q.createdById !== Number(req.session.userId))) {
    throw httpError(403, "Hàng HĐNS này không thuộc báo giá của bạn");
  }
  const hang = hangHdnsCuaBaoGia({
    quote: q, dsMau,
    sheetTables: n.side === "sheet" ? await bangNoiBoTheoSheet([q.id], tx) : [],
    bangHn: n.side === "hn" ? (await bangHnTheoBaoGia([q.id], tx)).get(q.id) ?? [] : [],
  }).find((h) => h.side === n.side && h.rid === n.rid);
  if (!hang) throw httpError(409, "Hàng này trong báo giá không còn chọn HĐNS — tải lại trang rồi thử lại.");
  if (!hang.projectCode) throw httpError(409, "Báo giá này chưa chốt nên chưa có mã dự án — chốt rồi mới lập hồ sơ từ hàng HĐNS được.");
  if (String(maDuAn ?? "").trim() !== hang.projectCode) throw httpError(409, `Hàng HĐNS này thuộc dự án ${hang.projectCode}, khác dự án đang chọn trên hồ sơ — chọn lại dự án, hoặc thêm hồ sơ mới không lấy từ hàng này.`);
  return { sourceQuoteId: n.quoteId, sourceSide: n.side, sourceRid: n.rid };
}

export async function createPersonnel(req: Request) {
  const { source, ...than } = req.body as Record<string, any>;
  await assertProjectCodeInScope(req, than.projectCode);
  const dsMau = source ? await dsMauBangNoiBo() : [];
  const rec = await prisma.$transaction(async (tx) => {
    const nguon = source ? await kiemNguonHdns(req, source, than.projectCode, dsMau, tx) : {};
    const ghi: Record<string, any> = { ...banGhiTuThan(than), ...nguon, createdById: req.session.userId, searchText: personnelSearchText(than) };   // người tạo = chủ sở hữu
    const so = await soHopDong(ghi, null, tx);
    if (so) ghi.laborContractNo = so;
    return tx.personnelRecord.create({ data: encodePiiForWrite("PersonnelRecord", ghi) as any, include: ownerSelect });
  });
  await audit(req, "personnel.create", { resource: "personnel", resourceId: rec.id });
  const refMap = await buildProjectRef([rec.projectCode]);
  return decorate(decodePiiOnRead("PersonnelRecord", rec) as any, refMap);
}

export async function getPersonnel(req: Request) {
  await loadAuthorized(req, "read");
  const full = await prisma.personnelRecord.findFirst({ where: { id: (req.params as any).id }, include: ownerSelect });
  if (!full) throw httpError(404, "Không tìm thấy hồ sơ nhân sự");
  const refMap = await buildProjectRef([full.projectCode]);
  return decorate(decodePiiOnRead("PersonnelRecord", full) as any, refMap);
}

export async function updatePersonnel(req: Request) {
  const before = await loadAuthorized(req, "edit");   // hr/accountant không có edit → 403
  // Chỉ kiểm khi mã ĐỔI: hồ sơ cũ đã mang sẵn mã (ghi trước bản vá) vẫn sửa được các trường khác.
  if (req.body.projectCode !== undefined && req.body.projectCode !== before.projectCode) {
    await assertProjectCodeInScope(req, req.body.projectCode);
  }
  // searchText tính trên giá trị SẼ ghi (merge bản TƯƠI + body) → update phần lẻ không làm stale index.
  // Bản tươi đọc TRONG transaction sau khi khoá hàng (DB-10): hai lượt sửa song song khác trường không
  // còn làm cột tìm kiếm thiếu thay đổi của lượt kia. PII giải mã trước khi ghép (bản thô có thể NULL).
  const id = Number((req.params as any).id);
  const rec = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PersonnelRecord" WHERE id = ${id} FOR UPDATE`;
    const tuoi = await tx.personnelRecord.findFirst({ where: { id }, omit: { paymentProof: true } });
    // Bản mã hỏng (piiLoi ở danh sách) → 409 kèm lời giải thích, cùng nếp updateEmployee. Lỗi vẫn ném
    // TRƯỚC lệnh ghi như cũ (không mất byte nào), chỉ đổi "Lỗi server" 500 thành thông báo hiểu được.
    let cu: Record<string, any>;
    try {
      cu = decodePiiOnRead("PersonnelRecord", (tuoi ?? before) as any) as Record<string, any>;
    } catch (e) {
      if (!(e as { piiIntegrity?: boolean })?.piiIntegrity) throw e;
      throw httpError(409, "Hồ sơ này có CCCD/số tài khoản/lương đã mã hoá nhưng KHÔNG giải mã được (sai hoặc thiếu khoá) — không sửa được để khỏi xoá mất dữ liệu. Báo quản trị khôi phục khoá.");
    }
    const merged = { ...cu, ...req.body };
    // Chuyển hồ sơ sang dự án khác: nó thôi là hồ sơ của hàng HĐNS cũ — giữ liên kết thì lương dự án này vẫn trừ vào hàng của dự án kia.
    const ma = (v: unknown) => String(v ?? "").trim();
    const roiNguon = cu.sourceQuoteId != null && ma(merged.projectCode) !== ma(cu.projectCode);
    const so = await soHopDong(merged, { id, laborContractNo: cu.laborContractNo ?? null }, tx);
    return tx.personnelRecord.update({
      where: { id },
      data: encodePiiForWrite("PersonnelRecord", { ...banGhiTuThan(req.body), ...(so ? { laborContractNo: so } : {}), ...(roiNguon ? { sourceQuoteId: null, sourceSide: null, sourceRid: null } : {}), searchText: personnelSearchText(merged) }) as any,
      include: ownerSelect,
    });
  });
  await audit(req, "personnel.update", { resource: "personnel", resourceId: rec.id });
  const refMap = await buildProjectRef([rec.projectCode]);
  return decorate(decodePiiOnRead("PersonnelRecord", rec) as any, refMap);
}

export async function deletePersonnel(req: Request) {
  await loadAuthorized(req, "delete");
  await prisma.personnelRecord.delete({ where: { id: (req.params as any).id } });   // soft delete (db.js middleware)
  await audit(req, "personnel.delete", { resource: "personnel", resourceId: (req.params as any).id });
  return { ok: true };
}

// KẾ TOÁN (hoặc admin) đánh dấu ĐÃ / BỎ thanh toán cho 1 hồ sơ — lưu NGÀY + người đánh dấu.
export async function markPayment(req: Request) {
  const id = (req.params as any).id;
  // Lấy TRẠNG THÁI CŨ để ghi before/after vào audit — thao tác TÀI CHÍNH cần truy vết.
  const before = await prisma.personnelRecord.findFirst({ where: { id }, select: { id: true, createdById: true, paidAt: true, paidById: true, paymentProof: true, paymentProofKey: true, paymentProofSha256: true } });
  if (!before) throw httpError(404, "Không tìm thấy hồ sơ nhân sự");
  const coQuyenDoc = coPhamViDocPersonnel(req, before);   // quyết định HÌNH DẠNG phản hồi — xem chú thích ở hàm này
  const paid = (req.body as any).paid as boolean;
  // Ảnh chứng từ. GHI MỚI luôn vào KHO OBJECT — cột base64 cũ chỉ còn để ĐỌC bản ghi chưa chuyển.
  const proof = (req.body as any).paymentProof as string | undefined;
  const data: Record<string, unknown> = {};
  const clearProofCols = {
    paymentProof: null, paymentProofKey: null, paymentProofMime: null,
    paymentProofSize: null, paymentProofSha256: null, paymentProofUploadedAt: null,
  };
  // ẢNH CŨ KHÔNG BỊ XOÁ KHỎI KHO — cả khi thay ảnh lẫn khi "Bỏ đánh dấu" (FILE-01, FILE-03).
  //
  // Bản trước gọi `removeProof(before.paymentProofKey)` ở ba nhánh, và gọi TRƯỚC `update`:
  //   · kho object là bản DUY NHẤT của ảnh (cột base64 bị null khi ghi mới; MinIO một ổ không có
  //     versioning) → một cú bấm "Bỏ đánh dấu" là mất vĩnh viễn chứng từ uỷ nhiệm chi;
  //   · `update` hỏng sau khi đã xoá (statement_timeout, pool cạn, hồ sơ vừa bị xoá mềm) → hàng
  //     vẫn trỏ khoá cũ ĐÃ bị xoá, còn ảnh mới thành mồ côi: mất cả hai.
  // Nay: CSDL là nguồn sự thật và được ghi TRƯỚC; object cũ nằm lại (khoá ghi vào audit để truy
  // lại). Object không còn hàng nào trỏ tới là việc của một job dọn riêng, không phải của thao tác
  // tài chính này. Chỉ object MỚI vừa PUT mới bị dọn — và chỉ khi CSDL từ chối nó.
  let anhMoi: string | null = null;
  if (paid) {
    data.paidAt = new Date();
    data.paidById = req.session.userId;
    if (proof !== undefined) {
      if (proof) {
        const meta = await storeProof(id, proof);
        anhMoi = meta.paymentProofKey;
        // Ảnh MỚI luôn vào kho; đồng thời XOÁ cột base64 để hàng này không còn giữ hai bản.
        Object.assign(data, meta, { paymentProof: null });
      } else {
        Object.assign(data, clearProofCols);
      }
    }
  } else {
    Object.assign(data, { paidAt: null, paidById: null }, clearProofCols);
  }
  let rec;
  try {
    rec = await prisma.personnelRecord.update({
      where: { id }, data,
      include: { ...ownerSelect, paidBy: { select: { id: true, displayName: true } } },
      omit: { paymentProof: true },   // không trả base64 về client
    });
  } catch (e) {
    await removeProof(anhMoi);   // CSDL không nhận → ảnh vừa PUT không ai trỏ tới
    throw e;
  }
  const newProof = paid
    ? (proof !== undefined ? (proof || null) : (before.paymentProofKey || before.paymentProof))
    : null;
  await audit(req, paid ? "personnel.pay" : "personnel.unpay", {
    resource: "personnel", resourceId: id,
    // hasProof phải xét CẢ khoá kho object: mọi ảnh ghi sau khi có storeProof có cột base64 = null,
    // nên `!!before.paymentProof` luôn ra false và nhật ký nói "trước đó không có ảnh" (FILE-02).
    // proofKey/proofSha256 là thứ duy nhất để tìm lại đúng object sau khi hàng đã bị null cột.
    before: { paidAt: before.paidAt, paidById: before.paidById, hasProof: !!(before.paymentProofKey || before.paymentProof), proofKey: before.paymentProofKey ?? null, proofSha256: before.paymentProofSha256 ?? null },
    after: { paidAt: rec.paidAt, paidById: rec.paidById, hasProof: !!newProof, proofKey: rec.paymentProofKey ?? null },   // không lưu base64
  });
  if (!coQuyenDoc) {
    // KHÔNG decorate/decodePiiOnRead: người không đọc được hồ sơ này chỉ nhận đúng vài trường giao
    // dịch vừa ghi, không kèm CCCD/số tài khoản/lương. Xem chú thích ở coPhamViDocPersonnel.
    return { id: rec.id, paidAt: rec.paidAt, paidById: rec.paidById, payment: rec.paidAt ? "Đã thanh toán" : "Chưa thanh toán", hasPaymentProof: !!newProof };
  }
  const refMap = await buildProjectRef([rec.projectCode]);
  return { ...decorate(giaiMaPhanHoiSauGhi(rec), refMap), hasPaymentProof: !!newProof };
}

// Lấy ảnh chứng từ thanh toán (base64) on-demand — gác theo quyền XEM hồ sơ (read own/all).
export async function getPaymentProof(req: Request) {
  // Quyền bám vào BẢN GHI NGHIỆP VỤ (ai đọc được hồ sơ thì đọc được chứng từ), không bám vào người
  // đã tải ảnh lên — kế toán tải lên nhưng người xem hồ sơ cũng phải xem được.
  await loadAuthorized(req, "read");
  const rec = await prisma.personnelRecord.findFirst({
    where: { id: (req.params as any).id },
    // `id` được chọn CHỈ để hàng audit bên dưới có resourceId — thiếu nó thì nhật ký ghi null và
    // không truy được về hồ sơ nào.
    select: { id: true, paymentProof: true, paymentProofKey: true, paymentProofMime: true },
  });
  if (!rec || (!rec.paymentProofKey && !rec.paymentProof)) throw httpError(404, "Chưa có ảnh chứng từ");
  const dataUrl = await readProofDataUrl(rec);   // ưu tiên kho object, rơi về base64 nếu chưa chuyển
  if (!dataUrl) throw httpError(404, "Chưa có ảnh chứng từ");
  // Ảnh uỷ nhiệm chi (tên + số tài khoản + số tiền) — khi có tranh chấp chi trả, câu hỏi đầu tiên là
  // "ai đã mở, lúc nào". `downloadContract` ngay bên dưới và `markPayment` đều đã ghi; chỗ này bị sót.
  // CỐ Ý không đưa data-URL vào before/after: bảng AuditEvent KHÔNG mã hoá, ghi ảnh vào đó là nhân
  // bản lại đúng thứ mà storeProof vừa dời khỏi CSDL.
  await audit(req, "personnel.payment-proof.view", { resource: "personnel", resourceId: rec.id });
  return { paymentProof: dataUrl };
}

// TẢI HỢP ĐỒNG DỊCH VỤ (.docx) từ mẫu công ty — gác theo quyền XEM hồ sơ (owner-scope như read).
//
// PHẢI giải mã trước khi đưa cho buildContractDocx — ultracode audit 2026-09-09 bắt được: đây là
// hàm DUY NHẤT trong file này quên gọi decodePiiOnRead (mọi hàm khác đều có). Từ khi
// PII_PLAINTEXT_CUTOVER bật trên production (fc053c2), cột thô của MỌI hồ sơ tạo/sửa sau đó = NULL
// — contractDocx.ts đọc thẳng `rec.salary`/`rec.idCard` nên hợp đồng xuất ra thiếu Lương, CCCD hiện
// dấu chấm che. Đo trên production 2026-09-09: PersonnelRecord đang 0 dòng nên CHƯA ai bị ảnh hưởng
// thật, nhưng sẽ vỡ ngay hồ sơ đầu tiên. Xem tests/pii-contract-decode.test.js.
export async function downloadContract(req: Request) {
  const rec = decodePiiOnRead("PersonnelRecord", await loadAuthorized(req, "read"))!;
  const out = await buildContractDocx({ ...rec, acceptanceItems: docNghiemThu(rec.acceptanceItems) }, { congTy: await congTyTheoTen(rec.company) });
  await audit(req, "personnel.contract-download", { resource: "personnel", resourceId: rec.id });
  return out;
}

// ── SỬA-TẠI-CHỖ 1 cột theo QUYỀN (ô trên bảng/thẻ). authz: route gác quyền; teamNote thêm owner-check. ──
const oneFieldValue = (req: Request) => (((req.body as any).value ?? null) as string | null);

// TEAM GHI CHÚ — chỉ ACCOUNT sở hữu dòng (hoặc admin). loadAuthorized 'edit' = owner/admin (edit:own/all).
export async function writeTeamNote(req: Request) {
  const before = await loadAuthorized(req, "edit");
  const value = oneFieldValue(req);
  const rec = await prisma.personnelRecord.update({ where: { id: before.id }, data: { teamNote: value }, include: ownerSelect, omit: { paymentProof: true } });
  await audit(req, "personnel.team-note", { resource: "personnel", resourceId: rec.id, before: { teamNote: before.teamNote }, after: { teamNote: value } });
  const refMap = await buildProjectRef([rec.projectCode]);
  return decorate(giaiMaPhanHoiSauGhi(rec), refMap);
}
// KẾ TOÁN GHI CHÚ (route gác personnel:accounting-note) + NOTE (route gác personnel:manage:all = admin).
export async function writeAccountingNote(req: Request) { return writeNoteField(req, "accountingNote", "personnel.accounting-note"); }
export async function writeNote(req: Request) { return writeNoteField(req, "note", "personnel.note"); }
async function writeNoteField(req: Request, field: "accountingNote" | "note", action: string) {
  const id = (req.params as any).id;
  const before = await prisma.personnelRecord.findFirst({ where: { id }, select: { id: true, createdById: true, accountingNote: true, note: true } });
  if (!before) throw httpError(404, "Không tìm thấy hồ sơ nhân sự");
  const coQuyenDoc = coPhamViDocPersonnel(req, before);
  const value = oneFieldValue(req);
  const rec = await prisma.personnelRecord.update({ where: { id }, data: { [field]: value }, include: ownerSelect, omit: { paymentProof: true } });
  await audit(req, action, { resource: "personnel", resourceId: id, before: { [field]: before[field] }, after: { [field]: value } });
  if (!coQuyenDoc) return { id: rec.id, [field]: (rec as any)[field] };   // xem chú thích ở coPhamViDocPersonnel
  const refMap = await buildProjectRef([rec.projectCode]);
  return decorate(giaiMaPhanHoiSauGhi(rec), refMap);
}

// ADMIN xác nhận "đã ký" / BỎ xác nhận cho 1 hồ sơ — lưu NGÀY + người.
export async function markConfirm(req: Request) {
  const id = (req.params as any).id;
  // Lấy TRẠNG THÁI CŨ (confirmedAt/confirmedById) để ghi before/after vào audit — thao tác ký/xác-nhận cần truy vết.
  const before = await prisma.personnelRecord.findFirst({ where: { id }, select: { id: true, createdById: true, confirmedAt: true, confirmedById: true } });
  if (!before) throw httpError(404, "Không tìm thấy hồ sơ nhân sự");
  const coQuyenDoc = coPhamViDocPersonnel(req, before);
  const confirmed = (req.body as any).confirmed as boolean;
  const rec = await prisma.personnelRecord.update({
    where: { id },
    data: confirmed ? { confirmedAt: new Date(), confirmedById: req.session.userId } : { confirmedAt: null, confirmedById: null },
    // `omit` này BỊ SÓT so với ba đường ghi anh em (markPayment dòng ~235, writeTeamNote, writeNoteField):
    // không có nó, mỗi lượt bấm "Xác nhận đã ký" kéo về và trả cho client NGUYÊN ảnh chứng từ base64
    // (tới ~900KB/hồ sơ) — dữ liệu client không dùng và người bấm xác nhận không cần thấy.
    omit: { paymentProof: true },
    include: { ...ownerSelect, confirmedBy: { select: { id: true, displayName: true } } },
  });
  await audit(req, confirmed ? "personnel.confirm" : "personnel.unconfirm", {
    resource: "personnel", resourceId: id,
    before: { confirmedAt: before.confirmedAt, confirmedById: before.confirmedById },
    after: { confirmedAt: rec.confirmedAt, confirmedById: rec.confirmedById },
  });
  if (!coQuyenDoc) {
    // Xem chú thích ở coPhamViDocPersonnel.
    return { id: rec.id, confirmedAt: rec.confirmedAt, confirmedById: rec.confirmedById, confirmed: rec.confirmedAt ? "Đã ký" : null };
  }
  const refMap = await buildProjectRef([rec.projectCode]);
  return decorate(giaiMaPhanHoiSauGhi(rec), refMap);
}
