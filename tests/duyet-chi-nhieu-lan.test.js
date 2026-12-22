// LỆNH CHI TỪNG LẦN + DUYỆT CHI, và KẾ TOÁN XEM BÁO GIÁ ĐÃ CHỐT (chị Lan Anh 2026-12-07; chủ repo 2026-12-22).
//
// ── BÀI NÀY KHOÁ GÌ ─────────────────────────────────────────────────────────────────────────────────────
//   · Luồng: kế toán nhập số tiền (lần 1, 2, 3…) → chờ duyệt → người có invoice:input:approve đồng ý / không → kế toán bấm
//     Thanh toán, lúc đó mới là tiền ra. Chưa duyệt mà bấm thanh toán → 409, không ghi gì.
//   · Dấu duyệt gắn với SỐ TIỀN: sửa số tiền là mất dấu. Lần đã thanh toán không sửa tiền / không xoá / không đổi quyết định.
//   · Trả đủ TỔNG PHẢI TRẢ (gồm VAT) → khoản tự thành Đã chi; bỏ dấu một lần → mở lại. Mới chi một phần cũng khoá hàng (KT-4).
//   · Quyền: kế toán không tự duyệt được; người duyệt không ghi được khoản; client không đặt được dấu duyệt.
//   · quote:read:converted: đọc báo giá ĐÃ CHỐT, còn báo giá nháp, danh sách, lịch sử phiên bản và đường ghi vẫn 403.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { agentWithCsrf } from "./helpers/agent.js";
import { prisma } from "../src/db.js";
import { PERMISSIONS as P } from "../src/permissions.js";
import { docLanChi, gopLanChi, quyetLanChi, tongDaChiLan, daCoTienRa } from "../src/khoanChi.js";
import { congLanChi, tongPhaiTra, trangThaiLan } from "../shared/lan-chi.js";

const dbAvailable = await prisma.$queryRawUnsafe('SELECT 1 FROM "Quote" LIMIT 1').then(() => true).catch(() => false);
if (!dbAvailable && process.env.REQUIRE_DB_TESTS === "1") throw new Error("REQUIRE_DB_TESTS=1 nhưng không kết nối được Postgres");

const TAG = `dcnl${Date.now()}`;
const PWD = "Test1234!a";

describe("luật thuần — lệnh chi từng lần", () => {
  const kt = { id: 7, ten: "Kế toán", luc: new Date("2026-12-22T18:30:00Z") };   // 01:30 ngày 23/12 giờ VN
  const sep = { id: 9, ten: "Người duyệt", luc: new Date("2026-12-22T03:00:00Z") };
  let n = 0;
  const sinh = () => `id-${++n}`;
  const moi = (amount, them = {}) => ({ amount, method: "chuyen-khoan", ...them });
  const ma = (f) => { try { f(); return null; } catch (e) { return e.code ?? e.body?.code; } };

  it("vòng đời chờ duyệt → đã duyệt → đã chi; ngày trống thì lấy hôm nay GIỜ VN", () => {
    let ds = gopLanChi([], [moi(5_000_000)], kt, sinh);
    expect(trangThaiLan(ds[0])).toBe("cho-duyet");
    expect(ma(() => gopLanChi(ds, [{ ...moi(5_000_000), id: ds[0].id, chi: true }], kt))).toBe("chua-duyet-tt");
    ds = quyetLanChi(ds, { lanId: ds[0].id, amount: 5_000_000, quyet: "duyet" }, sep);
    expect(ds[0]).toMatchObject({ duyetBoi: "Người duyệt", duyetById: 9 });
    ds = gopLanChi(ds, [{ ...moi(5_000_000), id: ds[0].id, chi: true }], kt);
    expect(ds[0]).toMatchObject({ chiBoi: "Kế toán", date: "2026-12-23", byName: "Kế toán" });
    expect(tongDaChiLan(ds)).toBe(5_000_000);
    expect(daCoTienRa({ paid: false, paymentParts: ds })).toBe(true);
  });

  it("sửa số tiền lần ĐÃ DUYỆT → mất dấu; sửa ngày / ghi chú thì giữ dấu", () => {
    let ds = quyetLanChi(gopLanChi([], [moi(100)], kt, sinh), { lanId: `id-${n}`, amount: 100, quyet: "duyet" }, sep);
    const id = ds[0].id;
    expect(trangThaiLan(gopLanChi(ds, [{ ...moi(100, { date: "2026-12-25", note: "x" }), id }], kt)[0])).toBe("da-duyet");
    expect(trangThaiLan(gopLanChi(ds, [{ ...moi(200), id }], kt)[0])).toBe("cho-duyet");
    expect(ma(() => gopLanChi(ds, [{ ...moi(200), id, chi: true }], kt)), "đổi tiền rồi trả luôn là lách duyệt").toBe("chua-duyet-tt");
  });

  it("lần ĐÃ CHI: không sửa tiền, không xoá, không đổi quyết định; bỏ dấu đã chi rồi mới sửa được", () => {
    let ds = quyetLanChi(gopLanChi([], [moi(100)], kt, sinh), { lanId: `id-${n}`, amount: 100, quyet: "duyet" }, sep);
    const id = ds[0].id;
    ds = gopLanChi(ds, [{ ...moi(100), id, chi: true }], kt);
    expect(ma(() => gopLanChi(ds, [{ ...moi(99), id }], kt))).toBe("lan-chi-da-chi");
    expect(ma(() => gopLanChi(ds, [{ ...moi(99), id, chi: false }], kt))).toBe("lan-chi-da-chi");
    expect(ma(() => gopLanChi(ds, [], kt))).toBe("lan-chi-da-chi");
    expect(ma(() => quyetLanChi(ds, { lanId: id, amount: 100, quyet: "bo-duyet" }, sep))).toBe("lan-chi-da-chi");
    expect(trangThaiLan(gopLanChi(ds, [{ ...moi(100), id, chi: false }], kt)[0])).toBe("da-duyet");
  });

  it("KHÔNG DUYỆT kèm lý do; kế toán sửa là gửi lại lệnh; mã lạ / mã lặp → 409; phần tử hỏng bị bỏ", () => {
    let ds = quyetLanChi(gopLanChi([], [moi(100)], kt, sinh), { lanId: `id-${n}`, amount: 100, quyet: "tu-choi", lyDo: " thiếu HĐ " }, sep);
    const id = ds[0].id;
    expect(ds[0]).toMatchObject({ tuChoiLyDo: "thiếu HĐ", tuChoiBoi: "Người duyệt", duyetLuc: null });
    expect(trangThaiLan(gopLanChi(ds, [{ ...moi(100), id }], kt)[0]), "lưu mà không sửa gì thì vẫn là không duyệt").toBe("tu-choi");
    expect(trangThaiLan(gopLanChi(ds, [{ ...moi(100, { note: "đã có HĐ" }), id }], kt)[0])).toBe("cho-duyet");
    expect(ma(() => gopLanChi(ds, [{ ...moi(1), id: "la" }], kt))).toBe("khoan-chi-da-doi");
    expect(ma(() => gopLanChi(ds, [{ ...moi(100), id }, { ...moi(100), id }], kt))).toBe("khoan-chi-da-doi");
    expect(docLanChi([null, 1, { id: "a", amount: 0 }, { amount: 5 }, { id: "b", amount: 5 }]).map((d) => d.id)).toEqual(["b"]);
    expect(docLanChi("hỏng")).toEqual([]);
  });

  it("tổng phải trả theo chứng từ + cộng các lần", () => {
    expect([tongPhaiTra(10_000_000, "VAT", 8), tongPhaiTra(9_000_000, "HDNS", 8), tongPhaiTra(500, "TM", 8), tongPhaiTra(500, null, 8)]).toEqual([10_800_000, 9_000_000, 500, 500]);
    const L = "2026-12-22T00:00:00Z";
    expect(congLanChi([{ amount: 5, chiLuc: L, duyetLuc: L }, { amount: 2, duyetLuc: L }, { amount: 1 }, { amount: 90, tuChoiLuc: L }], 10))
      .toEqual({ daChi: 5, daDuyet: 2, choDuyet: 1, conLai: 2, lo: 0 });
    expect(congLanChi([{ amount: 12 }], 10)).toMatchObject({ conLai: 0, lo: 2 });
  });
});

describe.runIf(dbAvailable)("lệnh chi từng lần + duyệt chi — máy chủ", () => {
  let app, companyId, templateId, q, qNhap;
  let admin, ketoan, duyet, haiQuyen;
  const phien = new Map();
  const dn = async (u) => {
    if (!phien.has(u.id)) {
      const a = agentWithCsrf(app);
      expect((await a.post("/api/auth/login").send({ username: u.username, password: PWD })).status).toBe(200);
      phien.set(u.id, a);
    }
    return phien.get(u.id);
  };
  const user = (ten, role, permissions) => bcrypt.hash(PWD, 4).then((passwordHash) => prisma.user.create({
    data: { username: `${TAG}-${ten}`, displayName: `${TAG} ${ten}`, role, passwordHash, ...(permissions ? { permissions } : {}) },
  }));
  const hang = (rid, name, chungTu, unitPrice = 10_000_000, them = {}) => ({ kind: "item", rid, name, quantity: 1, unitPrice, chungTu, approved: true, approvedAt: "2026-09-20T03:00:00.000Z", approvedBy: null, ...them });
  const khoan = (rid) => prisma.inputInvoiceEntry.findUnique({ where: { quoteId_side_rid: { quoteId: q.id, side: "sheet", rid } } });
  const ghi = async (rid, body, u = ketoan) => {
    const e = await khoan(rid);
    return (await dn(u)).put(`/api/quotes/input-invoices/${q.id}/sheet/${rid}`).send({ baseVersion: e?.version ?? 0, ...body });
  };
  /** Danh sách lần chi hiện tại ở dạng client gửi lại, cho phép vá từng lần. */
  const guiLai = (row, va = {}) => row.paymentParts.map((d, i) => ({ id: d.id, date: d.date, amount: d.amount, method: d.method, note: d.note, ...(va[i] ?? {}) }));
  const quyet = async (rid, quyetDinh, { lan = 0, amount, u = duyet, lyDo } = {}) => {
    const e = await khoan(rid);
    const d = e.paymentParts[lan];
    return (await dn(u)).put("/api/quotes/input-invoices/duyet-chi").send({ quyet: quyetDinh, ...(lyDo ? { lyDo } : {}), khoan: [{ quoteId: q.id, side: "sheet", rid, baseVersion: e.version, lanId: d.id, amount: amount ?? d.amount }] });
  };
  const trong = (r, st = 200) => { expect(r.status, JSON.stringify(r.body)).toBe(st); return r.body; };
  const thongBao = (u) => prisma.notification.findMany({ where: { userId: u.id }, orderBy: { id: "asc" }, select: { title: true, body: true, link: true } });

  beforeAll(async () => {
    app = (await import("../src/app.js")).createApp();
    [haiQuyen, admin, ketoan, duyet] = await Promise.all([user("haiquyen", "accountant", [P.INVOICE_PAGE, P.INVOICE_INPUT_PAY, P.INVOICE_INPUT_APPROVE]), user("admin", "admin"), user("ketoan", "accountant"), user("duyet", "accountant", [P.INVOICE_INPUT_APPROVE])]);
    companyId = (await prisma.company.create({ data: { code: `${TAG}CO`, name: "Cty thử", address: "1 Thử", quotePrefix: `D${`${Date.now()}`.slice(-6)}` } })).id;
    templateId = (await prisma.quoteTemplate.create({ data: { companyId, name: "Mẫu thử", code: `${TAG}k`, filePath: "templates/GN_KhongNgay.xlsx" } })).id;
    const tao = (ten, status, items) => prisma.quote.create({ data: {
      quoteNumber: `${TAG}-${ten}`, projectCode: `${TAG}_${ten}`, title: `${TAG} ${ten}`, searchText: TAG, toCompany: "Khách", companyId, status, vatPercent: 8,
      fromContact: "x", fromAddress: "x", city: "TP. Hồ Chí Minh", quoteDate: new Date(), createdById: admin.id,
      sheets: { create: [{ templateId, order: 1, name: "Trang 1", codeNo: 1, extraTables: [{ category: "hcm", name: "Chi phí HCM", items }] }] },
    } });
    q = await tao("q", "converted", [
      hang("tm", "Thuê bàn ghế", "TM"), hang("vat", "Thuê xe", "VAT"), hang("sai", "In ấn", "TM"), hang("mot", "Nước uống", "TM", 300_000),
      hang("vuot", "Vượt tổng", "TM"), hang("vat10", "Xe 10%", "VAT"), hang("tu", "Tự duyệt", "TM"), hang("trai", "Cờ trái nhau", "TM", 1_000_000), hang("khonglenh", "Chưa có lệnh", "TM"),
      hang("chua", "Chưa duyệt", "TM", 100, { approved: false }), hang("cu", "Đã chi từ trước", "TM", 700_000), hang("cuvat", "Đã chi từ trước, có VAT", "VAT", 1_000_000), hang("ghim", "Ghim mức", "VAT", 1_000_000), hang("anh", "Có chứng từ", "VAT", 1_000_000), hang("doibg", "Báo giá đổi VAT", "VAT", 1_000_000), hang("ma10", "Chọn VAT 10% trong báo giá", "VAT10", 1_000_000),
    ]);
    qNhap = await tao("nhap", "draft", [hang("n", "Nháp", "TM")]);
    await prisma.inputInvoiceEntry.create({ data: { quoteId: q.id, side: "sheet", rid: "cu", paid: true, paidAt: new Date("2026-11-01"), paidByName: "KT cũ", rowSnapshot: {}, paidSnapshot: { amount: 700_000 }, version: 1 } });
    await prisma.inputInvoiceEntry.create({ data: { quoteId: q.id, side: "sheet", rid: "cuvat", paid: true, paidAt: new Date("2026-11-01"), paidByName: "KT cũ", rowSnapshot: {}, paidSnapshot: { amount: 1_000_000 }, version: 1 } });
  }, 60_000);

  afterAll(async () => {
    const ids = (await prisma.quote.findMany({ where: { title: { startsWith: TAG } }, includeDeleted: true, select: { id: true } })).map((x) => x.id);
    const userIds = [admin, ketoan, duyet, haiQuyen].filter(Boolean).map((u) => u.id);
    await prisma.inputInvoiceProof.deleteMany({ where: { entry: { quoteId: { in: ids } } } }).catch(() => {});
    await prisma.inputInvoiceEntry.deleteMany({ where: { quoteId: { in: ids } } }).catch(() => {});
    await prisma.auditEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { resource: "quote", resourceId: { in: ids.map(String) } }] } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { resource: "quote", resourceId: { in: ids.map(String) } }] } }).catch(() => {});
    await prisma.quoteVersion.deleteMany({ where: { quoteId: { in: ids } } }).catch(() => {});
    await prisma.quote.deleteMany({ where: { id: { in: ids } }, hardDelete: true }).catch(() => {});
    await prisma.quoteTemplate.deleteMany({ where: { code: { startsWith: TAG } }, hardDelete: true }).catch(() => {});
    await prisma.company.deleteMany({ where: { code: { startsWith: TAG } }, hardDelete: true }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { username: { startsWith: TAG } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { username: { startsWith: TAG } }, hardDelete: true }).catch(() => {});
  });

  it("10 triệu: chi lần 1 5tr → chờ duyệt → duyệt → thanh toán; lần 2 5tr nữa → khoản thành ĐÃ CHI", async () => {
    let { row } = trong(await ghi("tm", { paymentParts: [{ amount: 5_000_000, method: "chuyen-khoan", note: "cọc" }] }));
    expect(row).toMatchObject({ paid: false, daChiLan: 0, version: 1 });
    expect(trangThaiLan(row.paymentParts[0])).toBe("cho-duyet");
    expect((await thongBao(duyet)).at(-1)).toMatchObject({ title: "Lệnh chi chờ duyệt: Thuê bàn ghế", link: "#/duyet-chi" });

    // Chưa duyệt mà bấm Thanh toán → 409, không ghi gì; kế toán tự duyệt → 403.
    expect(trong(await ghi("tm", { paymentParts: guiLai(row, [{ chi: true }]) }), 409).code).toBe("chua-duyet-tt");
    expect(trong(await ghi("tm", { paid: true }), 409).code).toBe("chua-duyet-tt");
    trong(await quyet("tm", "duyet", { u: ketoan }), 403);
    expect(await khoan("tm")).toMatchObject({ version: 1, paid: false });

    const d = trong(await quyet("tm", "duyet"));
    expect(d.loi).toEqual([]);
    row = d.ok[0];
    expect(row.paymentParts[0]).toMatchObject({ duyetBoi: `${TAG} duyet`, chiLuc: null });
    expect((await thongBao(ketoan)).at(-1)).toMatchObject({ title: "Đã duyệt chi lần 1: Thuê bàn ghế", link: "#/invoices-in" });

    row = trong(await ghi("tm", { paymentParts: guiLai(row, [{ chi: true }]) })).row;
    expect(row).toMatchObject({ paid: false, daChiLan: 5_000_000 });
    expect(row.paymentParts[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Mới chi một phần đã khoá hàng: người soạn xoá hàng khỏi báo giá → 400.
    const ad = await dn(admin);
    const bg = trong(await ad.get(`/api/quotes/${q.id}`));
    const sheets = bg.sheets.map((s) => ({ ...s, extraTables: s.extraTables.map((t) => ({ ...t, items: t.items.filter((x) => x.rid !== "tm") })) }));
    const xoa = await ad.put(`/api/quotes/${q.id}`).send({ ...bg, sheets, baseUpdatedAt: bg.updatedAt });
    expect(xoa.status, JSON.stringify(xoa.body)).toBe(400);
    expect(JSON.stringify(xoa.body)).toContain("Thuê bàn ghế");

    // Lần 2: thêm dòng, không đụng lần 1.
    row = trong(await ghi("tm", { paymentParts: [...guiLai(row), { amount: 5_000_000, method: "tien-mat" }] })).row;
    expect(row.paymentParts.map(trangThaiLan)).toEqual(["da-chi", "cho-duyet"]);
    trong(await quyet("tm", "duyet", { lan: 1 }));
    row = { ...row, paymentParts: (await khoan("tm")).paymentParts };
    row = trong(await ghi("tm", { paymentParts: guiLai(row, { 1: { chi: true } }) })).row;
    expect(row).toMatchObject({ paid: true, daChiLan: 10_000_000, paidAmount: 10_000_000, paidMethod: "tien-mat", tienDoi: false });

    // Bỏ dấu thanh toán lần 2 → khoản mở lại, lần 1 vẫn là đã chi.
    row = trong(await ghi("tm", { paymentParts: guiLai(row, { 1: { chi: false } }) })).row;
    expect(row).toMatchObject({ paid: false, daChiLan: 5_000_000 });
    expect(row.paymentParts.map(trangThaiLan)).toEqual(["da-chi", "da-duyet"]);
    const nk = await prisma.auditEvent.findMany({ where: { resource: "quote", resourceId: String(q.id), action: { startsWith: "quote.internal." } }, orderBy: { id: "asc" }, select: { action: true } });
    expect(nk.map((x) => x.action.replace("quote.internal.", ""))).toEqual(["lenh-chi", "duyet-chi", "pay", "lenh-chi", "duyet-chi", "pay", "unpay"]);
  });

  it("chứng từ VAT: trả đủ phần trước thuế chưa đóng khoản; đủ gồm VAT mới đóng — kế toán vẫn tự chốt được", async () => {
    let { row } = trong(await ghi("vat", { paymentParts: [{ amount: 10_000_000, method: "chuyen-khoan" }] }));
    trong(await quyet("vat", "duyet"));
    row = trong(await ghi("vat", { paymentParts: guiLai(row, [{ chi: true }]) })).row;
    expect(row.paid, "10tr / 10,8tr").toBe(false);
    row = trong(await ghi("vat", { paid: true })).row;
    expect(row).toMatchObject({ paid: true, daChiLan: 10_000_000 });
    row = trong(await ghi("vat", { paid: false })).row;
    expect(row).toMatchObject({ paid: false, daChiLan: 0 });
    expect(row.paymentParts.map(trangThaiLan), "bỏ tích cả khoản: lệnh duyệt vẫn còn").toEqual(["da-duyet"]);
  });

  it("KHÔNG DUYỆT kèm lý do → kế toán nhận thông báo, sửa số tiền là gửi lại; số tiền cũ người duyệt đang nhìn → không duyệt nhầm", async () => {
    let { row } = trong(await ghi("sai", { paymentParts: [{ amount: 50_000_000, method: "chuyen-khoan" }] }));
    trong(await quyet("sai", "tu-choi", { lyDo: "dư một số 0" }));
    expect((await thongBao(ketoan)).at(-1)).toMatchObject({ title: "Không duyệt chi lần 1: In ấn", body: "50.000.000 — dư một số 0" });
    row = trong(await ghi("sai", { paymentParts: guiLai(row, [{ amount: 5_000_000 }]) })).row;
    expect(trangThaiLan(row.paymentParts[0])).toBe("cho-duyet");
    const sai = trong(await quyet("sai", "duyet", { amount: 50_000_000 }));
    expect(sai.ok).toEqual([]);
    expect(sai.loi[0].message).toContain("5.000.000");
    trong(await quyet("sai", "duyet"));
    trong(await quyet("sai", "bo-duyet"));
    expect(trangThaiLan((await khoan("sai")).paymentParts[0])).toBe("cho-duyet");
  });

  it("duyệt nhiều lệnh một lượt: lệnh hỏng trả ở `loi`, lệnh khác vẫn ghi; tích Đã chi cả khoản = trả lần đã duyệt", async () => {
    trong(await ghi("mot", { paymentParts: [{ amount: 300_000, method: "chuyen-khoan" }] }));
    const [a, b] = [await khoan("mot"), await khoan("sai")];
    const lenh = (e, them = {}) => ({ quoteId: q.id, side: "sheet", rid: e.rid, baseVersion: e.version, lanId: e.paymentParts[0].id, amount: e.paymentParts[0].amount, ...them });
    const r = trong(await (await dn(duyet)).put("/api/quotes/input-invoices/duyet-chi").send({ quyet: "duyet", khoan: [lenh(a), lenh(b, { baseVersion: 0 })] }));
    expect(r.ok.map((x) => x.rid)).toEqual(["mot"]);
    expect(r.loi).toHaveLength(1);
    const { row } = trong(await ghi("mot", { paid: true, paidMethod: "tien-mat" }));
    expect(row).toMatchObject({ paid: true, daChiLan: 300_000 });
    expect(row.paymentParts[0]).toMatchObject({ method: "tien-mat", chiBoi: `${TAG} ketoan` });
  });

  it("chặn: hàng chưa được account duyệt, khoản đã chi từ trước, client tự đặt dấu duyệt, số tiền vô lý; người duyệt không ghi được khoản", async () => {
    expect(trong(await ghi("chua", { paymentParts: [{ amount: 1, method: "tien-mat" }] }), 409).code).toBe("hang-chua-duyet");
    expect(trong(await ghi("cu", { paymentParts: [{ amount: 1, method: "tien-mat" }] }), 409).code).toBe("khoan-da-chi");
    for (const d of [{ duyetLuc: "2026-12-22T00:00:00Z" }, { amount: 0 }, { amount: -5 }, { amount: 1.5 }, { date: "2026-02-30" }, { method: "vang" }]) {
      trong(await ghi("sai", { paymentParts: [{ amount: 1, method: "tien-mat", ...d }] }), 400);
    }
    trong(await ghi("sai", { paymentParts: [] }, duyet), 403);
    const ds = trong(await (await dn(duyet)).get("/api/quotes/input-invoices"));
    expect(ds.data.find((x) => x.quoteId === q.id && x.rid === "sai")).toMatchObject({ vatPercent: 8, title: `${TAG} q` });
  });

  it("duyệt VƯỢT tổng phải trả: từ chối cả lượt, không ghi gì; người duyệt xác nhận thì ghi", async () => {
    trong(await ghi("vuot", { paymentParts: [{ amount: 7_000_000, method: "chuyen-khoan" }, { amount: 7_000_000, method: "chuyen-khoan" }] }));
    const gui = async (them = {}) => { const e = await khoan("vuot"); return trong(await (await dn(duyet)).put("/api/quotes/input-invoices/duyet-chi").send({ quyet: "duyet", ...them, khoan: e.paymentParts.map((d) => ({ quoteId: q.id, side: "sheet", rid: "vuot", baseVersion: e.version, lanId: d.id, amount: d.amount })) })); };
    const r = await gui();
    expect(r.ok).toEqual([]);
    expect(r.loi).toHaveLength(2);
    expect(r.loi[0].message).toContain("14.000.000");
    expect((await khoan("vuot")).paymentParts.map(trangThaiLan)).toEqual(["cho-duyet", "cho-duyet"]);
    expect((await gui({ choVuot: true })).loi).toEqual([]);
  });

  it("KHÔNG TỰ DUYỆT lệnh mình lập, kể cả khi mình chỉ sửa số tiền; người khác duyệt được, admin được miễn", async () => {
    trong(await ghi("tu", { paymentParts: [{ amount: 1_000_000, method: "tien-mat" }] }, haiQuyen));
    const r = trong(await quyet("tu", "duyet", { u: haiQuyen }));
    expect(r.ok).toEqual([]);
    expect(r.loi[0].message).toContain("chính bạn lập");
    trong(await quyet("tu", "tu-choi", { u: haiQuyen }));   // tự rút lệnh của mình thì được
    let row = { paymentParts: (await khoan("tu")).paymentParts };
    row = trong(await ghi("tu", { paymentParts: guiLai(row, [{ amount: 2_000_000 }]) })).row;   // kế toán đổi số → lệnh là của kế toán
    expect(row.paymentParts[0].byName).toBe(`${TAG} ketoan`);
    expect(trong(await quyet("tu", "duyet", { u: haiQuyen })).loi).toEqual([]);
    trong(await ghi("tu", { paymentParts: [...guiLai({ paymentParts: (await khoan("tu")).paymentParts }), { amount: 1_000_000, method: "tien-mat" }] }, admin));
    expect(trong(await quyet("tu", "duyet", { u: admin, lan: 1 })).loi).toEqual([]);
  });

  it("MỨC VAT 8% / 10%: chỉ hàng VAT; đổi mức là đổi số phải trả — đã đóng ở 8% thì mở lại, trả thêm mới đóng; báo giá thấy cùng mức", async () => {
    expect(trong(await ghi("sai", { vatPercent: 10 }), 409).code).toBe("khong-phai-vat");
    trong(await ghi("vat10", { vatPercent: 5 }), 400);
    trong(await ghi("vat10", { vatPercent: 10 }, duyet), 403);
    let { row } = trong(await ghi("vat10", { paymentParts: [{ amount: 10_800_000, method: "chuyen-khoan" }] }));
    expect(row.vatPercent, "chưa chọn thì theo báo giá").toBe(8);
    trong(await quyet("vat10", "duyet"));
    row = trong(await ghi("vat10", { paymentParts: guiLai(row, [{ chi: true }]) })).row;
    expect(row.paid).toBe(true);
    row = trong(await ghi("vat10", { vatPercent: 10 })).row;
    expect(row).toMatchObject({ vatPercent: 10, paid: false, daChiLan: 10_800_000 });
    row = trong(await ghi("vat10", { paymentParts: [...guiLai(row), { amount: 200_000, method: "chuyen-khoan" }] })).row;
    trong(await quyet("vat10", "duyet", { lan: 1 }));
    row = trong(await ghi("vat10", { paymentParts: guiLai(row, { 1: { chi: true } }) })).row;
    expect(row).toMatchObject({ paid: true, daChiLan: 11_000_000 });
    const kt = await dn(ketoan);
    expect(trong(await kt.get(`/api/quotes/${q.id}/khoan-chi`)).mucVat).toEqual({ sheet: { vat10: 10 }, hn: {} });
    expect(trong(await kt.get("/api/quotes/input-invoices")).data.find((x) => x.quoteId === q.id && x.rid === "vat10").vatPercent).toBe(10);
  });

  it("mức VAT: khoản đã chi từ trước (không ghi các lần) không đổi được; mức chọn riêng bỏ được để theo lại báo giá", async () => {
    expect(trong(await ghi("cuvat", { vatPercent: 10 }), 409).code).toBe("khoan-da-chi");
    expect(await khoan("cuvat")).toMatchObject({ paid: true, vatPercent: null });
    expect(trong(await ghi("ghim", { vatPercent: 10 })).row).toMatchObject({ vatPercent: 10, vatRieng: true, vatBaoGia: 8 });
    expect(trong(await ghi("ghim", { vatPercent: null })).row).toMatchObject({ vatPercent: 8, vatRieng: false });
    expect((await khoan("ghim")).vatPercent).toBeNull();
  });

  it("đã trả đủ ở 8%: đổi mức kèm `paid: true` không giữ được cờ đã chi khi thiếu phần thuế; báo giá đổi % VAT thì trang báo, xác nhận là hết", async () => {
    let { row } = trong(await ghi("doibg", { paymentParts: [{ amount: 1_080_000, method: "chuyen-khoan" }] }));
    trong(await quyet("doibg", "duyet"));
    row = trong(await ghi("doibg", { paymentParts: guiLai(row, [{ chi: true }]) })).row;
    expect(row).toMatchObject({ paid: true, tienDoi: false, thueDoi: null });
    expect(trong(await ghi("doibg", { vatPercent: 10, paid: true }), 409).code).toBe("chua-chi-du");
    expect(await khoan("doibg")).toMatchObject({ paid: true, vatPercent: null });
    const doc = async () => trong(await (await dn(ketoan)).get("/api/quotes/input-invoices")).data.find((x) => x.quoteId === q.id && x.rid === "doibg");
    await prisma.quote.update({ where: { id: q.id }, data: { vatPercent: 10 } });
    try {
      expect(await doc()).toMatchObject({ paid: true, tienDoi: true, thueDoi: { lucChi: 1_080_000, hienTai: 1_100_000 } });
      expect(trong(await ghi("doibg", { paid: true })).row).toMatchObject({ paid: true, tienDoi: false, thueDoi: null });
      expect(trong(await ghi("doibg", { vatPercent: 8 })).row, "kế toán tự ghim lại 8%: không nhắc lại như thay đổi từ bên ngoài").toMatchObject({ paid: true, tienDoi: false });
    } finally { await prisma.quote.update({ where: { id: q.id }, data: { vatPercent: 8 } }); }
    expect((await doc()).tienDoi, "khoản đã ghim mức riêng thì báo giá đổi % không ảnh hưởng").toBe(false);
  });

  it("người soạn chọn VAT 10% ngay trong báo giá (VAT chung 8%): trần chi, số phải trả theo 10%; đổi lại 8% sau khi trả thì trang báo; kế toán chọn riêng thì thắng", async () => {
    const doc = async () => trong(await (await dn(ketoan)).get("/api/quotes/input-invoices")).data.find((x) => x.quoteId === q.id && x.rid === "ma10");
    expect(await doc(), "trang kế toán nhận LOẠI chứng từ và mức riêng ra").toMatchObject({ chungTu: "VAT", vatPercent: 10, vatRieng: false, vatBaoGia: 10 });
    let { row } = trong(await ghi("ma10", { paymentParts: [{ amount: 1_100_001, method: "chuyen-khoan" }] }));
    expect(trong(await quyet("ma10", "duyet")).loi[0].message, "duyệt quá số phải trả (tính ở 10%) là bị chặn").toContain("1.100.000");
    row = trong(await ghi("ma10", { paymentParts: guiLai(row, [{ amount: 1_100_000 }]) })).row;
    trong(await quyet("ma10", "duyet"));
    row = trong(await ghi("ma10", { paymentParts: guiLai(row, [{ chi: true }]) })).row;
    expect(row).toMatchObject({ paid: true, daChiLan: 1_100_000, tienDoi: false, thueDoi: null });
    const [sh] = (await prisma.quote.findUnique({ where: { id: q.id }, include: { sheets: true } })).sheets;
    const doiMa = (ma) => prisma.quoteSheet.update({ where: { id: sh.id }, data: { extraTables: sh.extraTables.map((t) => ({ ...t, items: t.items.map((it) => (it.rid === "ma10" ? { ...it, chungTu: ma } : it)) })) } });
    await doiMa("VAT8");
    try {
      expect(await doc()).toMatchObject({ paid: true, vatPercent: 8, tienDoi: true, thueDoi: { lucChi: 1_100_000, hienTai: 1_080_000 } });
      expect(trong(await ghi("ma10", { vatPercent: 10 })).row, "mức kế toán chọn riêng đè mức của hàng").toMatchObject({ vatPercent: 10, vatRieng: true, vatBaoGia: 8, paid: true, thueDoi: null });
    } finally { await doiMa("VAT10"); }
  });

  it("gửi `paid: false` kèm lần thanh toán đủ tiền: cờ cả khoản không trái với các lần", async () => {
    let { row } = trong(await ghi("trai", { paymentParts: [{ amount: 1_000_000, method: "tien-mat" }] }));
    trong(await quyet("trai", "duyet"));
    row = trong(await ghi("trai", { paid: false, paymentParts: guiLai(row, [{ chi: true }]) })).row;
    expect(row).toMatchObject({ paid: true, daChiLan: 1_000_000 });
  });

  it("người CHỈ có quyền duyệt chi không nhận những khoản chưa có lệnh; kế toán vẫn nhận đủ", async () => {
    const rid = async (u) => trong(await (await dn(u)).get("/api/quotes/input-invoices")).data.filter((x) => x.quoteId === q.id).map((x) => x.rid);
    expect(await rid(ketoan)).toContain("khonglenh");
    const cua = await rid(duyet);
    expect(cua).toContain("vuot");
    expect(cua).not.toContain("khonglenh");
  });

  it("lịch sử chứng từ: kế toán thấy; người CHỈ duyệt chi không nhận ở danh sách, ở phản hồi duyệt, và không tải được ảnh", async () => {
    trong(await ghi("anh", { paymentParts: [{ amount: 500_000, method: "chuyen-khoan" }] }));
    const e = await khoan("anh");
    const tep = (loai) => prisma.inputInvoiceProof.create({ data: { entryId: e.id, loai, dataUrl: "data:image/png;base64,iVBORw0KGgo=", mime: "image/png", size: 8, uploadedByName: "KT thử" } });
    const [chi, vat] = [await tep("chi"), await tep("vat")];
    await prisma.inputInvoiceEntry.update({ where: { id: e.id }, data: { currentProofId: chi.id, currentVatProofId: vat.id } });
    const doc = async (u) => trong(await (await dn(u)).get("/api/quotes/input-invoices")).data.find((x) => x.quoteId === q.id && x.rid === "anh");
    const cuaKt = await doc(ketoan);
    expect(cuaKt.proofs).toHaveLength(2);
    expect(cuaKt.vatProofByName).toBe("KT thử");
    const AN = { proofs: [], vatProofAt: null, vatProofByName: null };
    expect(await doc(duyet)).toMatchObject(AN);
    const { ok } = trong(await quyet("anh", "duyet"));
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject(AN);
    expect(JSON.stringify(ok)).not.toContain("KT thử");
    trong(await (await dn(duyet)).get(`/api/quotes/input-invoices/${q.id}/sheet/anh/proof`), 403);
  });

  it("quote:read:converted — kế toán đọc báo giá ĐÃ CHỐT; báo giá nháp, danh sách, lịch sử phiên bản, đường ghi vẫn 403", async () => {
    const kt = await dn(ketoan);
    const bg = trong(await kt.get(`/api/quotes/${q.id}`));
    expect(bg.sheets[0].extraTables[0].items[0].name).toBe("Thuê bàn ghế");
    trong(await kt.get(`/api/quotes/${q.id}/khoan-chi`));
    trong(await kt.get(`/api/quotes/${qNhap.id}`), 403);
    trong(await kt.get(`/api/quotes/${qNhap.id}/khoan-chi`), 403);
    trong(await kt.get("/api/quotes"), 403);
    trong(await kt.get(`/api/quotes/${q.id}/versions`), 403);
    trong(await kt.put(`/api/quotes/${q.id}`).send({ ...bg, baseUpdatedAt: bg.updatedAt }), 403);
    trong(await kt.delete(`/api/quotes/${qNhap.id}`), 403);
    trong(await (await dn(duyet)).get(`/api/quotes/${q.id}`), 403);
  });
});
