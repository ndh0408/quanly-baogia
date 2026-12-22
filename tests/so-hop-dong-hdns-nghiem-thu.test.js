// SỐ HỢP ĐỒNG THEO THÁNG · HĐNS CHỜ LẬP HỒ SƠ · BẢNG NGHIỆM THU THEO CA/NGÀY (chị Lan Anh 2026-12-07).
//
// ── BÀI NÀY KHOÁ GÌ ─────────────────────────────────────────────────────────────────────────────────────
//   · Số "2026/12/001-GN": theo THÁNG BẮT ĐẦU của thời hạn thực hiện, mỗi công ty một dãy, về 001 khi sang tháng; lưu cùng lúc
//     không trùng số; đã có số thì sửa ngày cũng không đổi; gõ tay trùng số đã dùng → 409, không ghi gì.
//   · Chọn chứng từ HĐNS trong báo giá → hàng hiện ở trang Nhân sự; lập đủ hồ sơ là rời danh sách; người khác không thấy hàng
//     của báo giá không phải của mình, và không gắn được hồ sơ vào hàng đó.
//   · Bảng nghiệm thu: lưu mã hoá, đọc lại đúng, in vào BBNT; không có bảng thì in như cũ.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import JSZip from "jszip";
import { agentWithCsrf } from "./helpers/agent.js";
import { prisma } from "../src/db.js";
import { config } from "../src/config.js";
import { hangHdnsCuaBaoGia, conChoHoSo } from "../src/hdnsCho.js";
import { buildContractDocx } from "../src/services/contractDocx.js";

const dbAvailable = await prisma.$queryRawUnsafe('SELECT 1 FROM "Quote" LIMIT 1').then(() => true).catch(() => false);
if (!dbAvailable && process.env.REQUIRE_DB_TESTS === "1") throw new Error("REQUIRE_DB_TESTS=1 nhưng không kết nối được Postgres");

const TAG = `shd${Date.now()}`;
const PWD = "Test1234!a";
/** Chữ trong tệp .docx: mỗi đoạn văn một dòng. */
const chuDocx = async (buffer) => {
  const xml = await (await JSZip.loadAsync(buffer)).file("word/document.xml").async("string");
  return xml.split("</w:p>").map((p) => [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("")).join("\n");
};

describe("luật thuần — hàng HĐNS của báo giá + tệp Word", () => {
  const bg = { id: 5, companyId: 1, status: "converted", projectCode: "GN26005", projectVersion: 1, title: "Hội nghị", executionDate: "2026-12-10T00:00:00Z", company: { name: "Cty A" }, createdBy: { displayName: "Lan" }, sheets: [{ id: 11, order: 1, name: "T1", codeNo: 1 }] };
  const hang = (rid, them) => ({ kind: "item", rid, name: `Việc ${rid}`, quantity: 1, unitPrice: 1_000_000, chungTu: "HDNS", ...them });

  it("chỉ lấy hàng HĐNS; dòng con mượn tên dòng trên; báo giá chưa chốt không có mã dự án; hàng lập đủ tiền rời danh sách", () => {
    const tables = [{ category: "hcm", items: [hang("a"), { ...hang("b"), kind: "sub", name: "" }, hang("c", { chungTu: "VAT" }), { kind: "section", name: "Nhóm", chungTu: "HDNS" }] }];
    const chay = (quote, daLap) => hangHdnsCuaBaoGia({ quote, sheetTables: [{ sheetId: 11, tables }], bangHn: [], dsMau: [], daLap });
    const ds = chay(bg);
    expect(ds.map((h) => [h.rid, h.name, h.amount])).toEqual([["a", "Việc a", 1_000_000], ["b", "Việc a", 1_000_000]]);
    expect(ds[0]).toMatchObject({ daChot: true, executionDate: "2026-12-10", projectName: "Hội nghị", company: "Cty A", soHoSo: 0, conLai: 1_000_000 });
    expect(ds[0].projectCode).toContain("GN26005");
    expect(chay({ ...bg, status: "sent" })[0]).toMatchObject({ daChot: false, projectCode: "" });
    const con = chay(bg, new Map([["5:sheet:a", { so: 2, tong: 600_000 }], ["5:sheet:b", { so: 1, tong: 1_000_000 }]]));
    expect(con[0]).toMatchObject({ soHoSo: 2, conLai: 400_000 });
    expect(con.filter(conChoHoSo).map((h) => h.rid)).toEqual(["a"]);
  });

  const hoSo = { id: 1, fullName: "Nguyễn Văn A", salary: 3_000_000, workStart: new Date("2026-12-10"), workEnd: new Date("2026-12-12"), projectNameContract: "Dựng gian hàng", laborContractNo: "2026/12/001-GN", paidAt: null };
  const GN = { name: "Công ty Gia Nguyễn", tienTo: "GN" }, CLF = { name: "Công ty TNHH Colorfull", tienTo: "CLF" };

  it("BBNT có bảng theo Ca / Ngày khi có dòng, không có dòng thì không có bảng; ký tự lạ không làm hỏng tệp", async () => {
    const co = await chuDocx((await buildContractDocx({ ...hoSo, acceptanceItems: [{ name: "Trực <quầy> & hậu cần", unit: "Ca", quantity: 2, unitPrice: 1_000_000 }, { name: "Giám sát", unit: "Ngày", quantity: 1, unitPrice: 1_000_000 }] }, { congTy: GN })).buffer);
    for (const x of ["Trực &lt;quầy&gt; &amp; hậu cần", "Ca", "Ngày", "2,000,000"]) expect(co).toContain(x);
    expect(co).not.toContain("{{");
    const khong = await chuDocx((await buildContractDocx({ ...hoSo, acceptanceItems: null }, { congTy: GN })).buffer);
    expect(khong).not.toContain("Trực");
    expect(khong).not.toContain("{{");
  });

  it("hợp đồng Colorfull KHÔNG mang tên / địa chỉ / mã số thuế / người đại diện của Gia Nguyễn; số mới in nguyên, không nối đuôi cũ", async () => {
    const gn = await chuDocx((await buildContractDocx(hoSo, { congTy: GN })).buffer);
    const clf = await chuDocx((await buildContractDocx({ ...hoSo, laborContractNo: "2026/12/001-CLF" }, { congTy: CLF })).buffer);
    expect(gn).toMatch(/GIA NGUY[ỄÊ]N/i);
    expect(clf).not.toMatch(/GIA NGUY[ỄÊ]N/i);
    expect(clf).toMatch(/COLORFULL/i);
    const mst = /Mã số thuế\s*:?\s*([\d-]{10,})/i.exec(gn)?.[1];
    expect(mst, "mẫu Gia Nguyễn phải có mã số thuế để bài này có nghĩa").toBeTruthy();
    expect(clf).not.toContain(mst);
    expect(gn).toContain("2026/12/001-GN");
    expect(gn).not.toContain("2026/12/001-GN/HĐDV");
    expect(await chuDocx((await buildContractDocx({ ...hoSo, laborContractNo: "12" }, { congTy: GN })).buffer), "số cũ gõ tay in như trước").toContain("12/HĐDV");
  });
});

describe.runIf(dbAvailable)("máy chủ", () => {
  let app, admin, lan, cty, cty2, q;
  const duoi = `${Date.now()}`.slice(-6);
  const phien = new Map(), phu = [];   // phu: báo giá dựng thêm trong bài, dọn ở afterAll
  const dn = async (u) => {
    if (!phien.has(u.id)) {
      const a = agentWithCsrf(app);
      expect((await a.post("/api/auth/login").send({ username: u.username, password: PWD })).status).toBe(200);
      phien.set(u.id, a);
    }
    return phien.get(u.id);
  };
  const trong = (r, st = 200) => { expect(r.status, JSON.stringify(r.body)).toBe(st); return r.body; };
  const user = (ten, role) => bcrypt.hash(PWD, 4).then((passwordHash) => prisma.user.create({ data: { username: `${TAG}-${ten}`, displayName: `${TAG} ${ten}`, role, passwordHash } }));
  const hoSo = (them = {}) => ({ fullName: `${TAG} Người`, projectCode: `${TAG}_01`, company: cty.name, salary: 1_000_000, workStart: "2031-05-10", ...them });
  const tao = async (them, u = admin) => (await dn(u)).post("/api/personnel").send(hoSo(them));

  beforeAll(async () => {
    app = (await import("../src/app.js")).createApp();
    [admin, lan] = await Promise.all([user("admin", "admin"), user("lan", "manager")]);
    const c = (m, so) => prisma.company.create({ data: { code: `${TAG}${m}`, name: `${TAG} Cty ${m}`, address: "1 Thử", quotePrefix: `${m}${so}` } });
    [cty, cty2] = await Promise.all([c("X", duoi), c("Y", duoi)]);
    const mau = await prisma.quoteTemplate.create({ data: { companyId: cty.id, name: "Mẫu", code: `${TAG}k`, filePath: "templates/GN_KhongNgay.xlsx" } });
    const hang = (rid, them) => ({ kind: "item", rid, name: `Việc ${rid}`, quantity: 1, unitPrice: 2_000_000, approved: true, approvedAt: "2026-09-20T03:00:00.000Z", approvedBy: null, ...them });
    q = await prisma.quote.create({ data: {
      quoteNumber: `${TAG}-q`, projectCode: TAG, title: `${TAG} dự án`, searchText: TAG, toCompany: "Khách", companyId: cty.id, status: "converted", vatPercent: 8,
      fromContact: "x", fromAddress: "x", city: "TP. Hồ Chí Minh", quoteDate: new Date("2031-05-01"), createdById: admin.id,
      sheets: { create: [{ templateId: mau.id, order: 1, name: "T1", codeNo: 1, extraTables: [{ category: "hcm", name: "Chi phí HCM", items: [hang("ns", { chungTu: "HDNS" }), hang("xe", { chungTu: "TM" })] }] }] },
    } });
  }, 60_000);

  afterAll(async () => {
    const userIds = [admin, lan].filter(Boolean).map((u) => u.id), ctyIds = [cty, cty2].filter(Boolean);
    const tienTo = ctyIds.map((c) => c.quotePrefix);
    await prisma.personnelRecord.deleteMany({ where: { createdById: { in: userIds } }, hardDelete: true }).catch(() => {});
    await prisma.documentCounter.deleteMany({ where: { prefix: { in: tienTo } } }).catch(() => {});
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: userIds } } }).catch(() => {});
    if (q) await prisma.quote.deleteMany({ where: { id: { in: [q.id, ...phu] } }, hardDelete: true }).catch(() => {});
    await prisma.quoteTemplate.deleteMany({ where: { code: { startsWith: TAG } }, hardDelete: true }).catch(() => {});
    await prisma.company.deleteMany({ where: { code: { startsWith: TAG } }, hardDelete: true }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { username: { startsWith: TAG } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { username: { startsWith: TAG } }, hardDelete: true }).catch(() => {});
  });

  it("số hợp đồng: theo tháng bắt đầu + công ty, sang tháng về 001, sửa ngày giữ số, thiếu ngày hoặc công ty lạ thì để trống", async () => {
    const X = cty.quotePrefix, Y = cty2.quotePrefix;
    const a = trong(await tao({ workStart: "2031-03-10" }), 201);
    expect(a.laborContractNo).toBe(`2031/03/001-${X}`);
    expect(trong(await tao({ workStart: "2031-03-31" }), 201).laborContractNo).toBe(`2031/03/002-${X}`);
    expect(trong(await tao({ workStart: "2031-04-01" }), 201).laborContractNo).toBe(`2031/04/001-${X}`);
    expect(trong(await tao({ workStart: "2031-03-10", company: cty2.name }), 201).laborContractNo).toBe(`2031/03/001-${Y}`);
    const ad = await dn(admin);
    expect(trong(await ad.put(`/api/personnel/${a.id}`).send({ workStart: "2031-04-20" })).laborContractNo, "số có thể đã in trên hợp đồng đã ký").toBe(`2031/03/001-${X}`);
    const trongNgay = trong(await tao({ workStart: null }), 201);
    expect(trongNgay.laborContractNo).toBeNull();
    expect(trong(await ad.put(`/api/personnel/${trongNgay.id}`).send({ workStart: "2031-04-20" })).laborContractNo, "điền ngày sau thì cấp lúc đó").toBe(`2031/04/002-${X}`);
    expect(trong(await tao({ company: "Công ty không có" }), 201).laborContractNo).toBeNull();
  });

  it("số gõ tay: số cũ giữ nguyên; trùng số đã cấp → 409, không ghi; số gõ trước thì máy nhảy qua", async () => {
    const X = cty.quotePrefix;
    expect(trong(await tao({ laborContractNo: "05/HĐ" }), 201).laborContractNo).toBe("05/HĐ");
    expect(trong(await tao({ workStart: "2031-06-01", laborContractNo: `2031/06/001-${X}` }), 201).laborContractNo).toBe(`2031/06/001-${X}`);
    const truoc = await prisma.personnelRecord.count({ where: { createdById: admin.id } });
    trong(await tao({ laborContractNo: `2031/06/001-${X}` }), 409);
    expect(await prisma.personnelRecord.count({ where: { createdById: admin.id } })).toBe(truoc);
    expect(trong(await tao({ workStart: "2031-06-09" }), 201).laborContractNo).toBe(`2031/06/002-${X}`);
  });

  it("8 người lưu cùng lúc: 8 số khác nhau, liền nhau", async () => {
    await dn(admin);
    const ds = await Promise.all(Array.from({ length: 8 }, () => tao({ workStart: "2031-07-01" })));
    expect(ds.map((r) => trong(r, 201).laborContractNo).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `2031/07/00${i + 1}-${cty.quotePrefix}`));
  });

  it("5 người cùng gõ MỘT số, 3 người để máy cấp: chỉ một người giữ được số đó, không số nào trùng", async () => {
    const X = cty.quotePrefix, so = `2031/08/001-${X}`;
    await dn(admin);
    const ds = await Promise.all([...Array.from({ length: 5 }, () => tao({ workStart: "2031-08-01", laborContractNo: so })), ...Array.from({ length: 3 }, () => tao({ workStart: "2031-08-01" }))]);
    const duoc = ds.filter((r) => r.status === 201).map((r) => r.body.laborContractNo);
    expect(new Set(duoc).size, duoc.join()).toBe(duoc.length);
    expect(duoc.filter((x) => x === so)).toHaveLength(1);
    expect(ds.slice(5).map((r) => r.status), "người để máy cấp luôn lưu được").toEqual([201, 201, 201]);
    expect(ds.slice(0, 5).filter((r) => r.status === 409).length).toBeGreaterThanOrEqual(4);
    expect(await prisma.personnelRecord.count({ where: { laborContractNo: so } })).toBe(1);
  });

  it("bảng nghiệm thu: đọc lại đúng, cột trong CSDL là bản mã hoá, xoá trắng được, sửa ô khác không mất; sai dữ liệu → 400", async () => {
    const bang = [{ name: "Trực quầy bí mật", unit: "Ca", quantity: 2, unitPrice: 500_000 }];
    const r = trong(await tao({ acceptanceItems: bang }), 201);
    expect(r.acceptanceItems).toEqual(bang);
    const ad = await dn(admin);
    trong(await ad.put(`/api/personnel/${r.id}`).send({ workLocation: "Q1" }));
    expect(trong(await ad.get(`/api/personnel/${r.id}`)).acceptanceItems).toEqual(bang);
    const [tho] = await prisma.$queryRaw`SELECT "acceptanceItems", "acceptanceItemsEnc" FROM "PersonnelRecord" WHERE id = ${r.id}`;
    if (config.PII_ENC_KEY) {
      expect(tho.acceptanceItemsEnc).toBeTruthy();
      expect(tho.acceptanceItemsEnc).not.toContain("bí mật");
    }
    trong(await ad.put(`/api/personnel/${r.id}`).send({ acceptanceItems: [{ ...bang[0], quantity: -1 }] }), 400);
    trong(await ad.put(`/api/personnel/${r.id}`).send({ acceptanceItems: [{ ...bang[0], quantity: 1.125 }] }), 400);   // bản in chỉ có hai số lẻ
    trong(await ad.put(`/api/personnel/${r.id}`).send({ acceptanceItems: [{ ...bang[0], name: "" }] }), 400);
    expect(trong(await ad.put(`/api/personnel/${r.id}`).send({ acceptanceItems: [{ ...bang[0], quantity: 1.15 }] })).acceptanceItems[0].quantity).toBe(1.15);
    expect(trong(await ad.put(`/api/personnel/${r.id}`).send({ acceptanceItems: [] })).acceptanceItems).toBeNull();
  });

  it("HĐNS: hàng hiện ở trang Nhân sự, lập đủ tiền thì rời; người không sở hữu báo giá không thấy và không gắn được", async () => {
    const nguon = { quoteId: q.id, side: "sheet", rid: "ns" }, projectCode = TAG;
    const cho = async (u) => trong(await (await dn(u)).get("/api/personnel/hdns-cho")).data.filter((h) => h.quoteId === q.id);
    expect((await cho(admin)).map((h) => [h.rid, h.amount, h.soHoSo])).toEqual([["ns", 2_000_000, 0]]);
    expect(await cho(lan), "account chỉ thấy báo giá mình tạo").toEqual([]);
    expect((await cho(admin))[0].projectCode).toBe(projectCode);
    trong(await tao({ source: nguon, projectCode: `${TAG}_TU_DO` }, lan), 403);
    trong(await tao({ source: { ...nguon, rid: "xe" }, projectCode }), 409);   // hàng tiền mặt, không phải HĐNS
    expect(trong(await tao({ source: nguon, projectCode: "DU_AN_KHAC" }), 409).error).toContain(projectCode);   // lương dự án khác không được trừ vào hàng này
    trong(await tao({ source: nguon, projectCode, salary: 1_500_000 }), 201);
    expect((await cho(admin))[0]).toMatchObject({ soHoSo: 1, conLai: 500_000 });
    trong(await tao({ source: nguon, projectCode, salary: 500_000 }), 201);
    expect(await cho(admin)).toEqual([]);
  });

  it("account KHÔNG suy ra được lương trong hồ sơ người khác lập cho hàng của mình; người đọc được hết vẫn thấy số còn lại thật", async () => {
    const [mau] = await prisma.quoteTemplate.findMany({ where: { code: `${TAG}k` } });
    const qLan = await prisma.quote.create({ data: {
      quoteNumber: `${TAG}-lan`, projectCode: `${TAG}L`, title: `${TAG} của Lan`, searchText: TAG, toCompany: "Khách", companyId: cty.id, status: "converted", vatPercent: 8,
      fromContact: "x", fromAddress: "x", city: "TP. Hồ Chí Minh", quoteDate: new Date("2031-05-02"), createdById: lan.id,
      sheets: { create: [{ templateId: mau.id, order: 1, name: "T1", codeNo: 1, extraTables: [{ category: "hcm", name: "Chi phí HCM", items: [{ kind: "item", rid: "pg", name: "PG", quantity: 4, unitPrice: 2_500_000, chungTu: "HDNS" }] }] }] },
    } });
    phu.push(qLan.id);
    const source = { quoteId: qLan.id, side: "sheet", rid: "pg" };
    const cho = async (u) => trong(await (await dn(u)).get("/api/personnel/hdns-cho")).data.find((h) => h.quoteId === qLan.id);
    trong(await tao({ source, projectCode: `${TAG}L`, salary: 2_000_000 }, lan), 201);
    expect(await cho(lan), "hồ sơ của chính mình thì thấy đủ").toMatchObject({ soHoSo: 1, conLai: 8_000_000 });
    trong(await tao({ source, projectCode: `${TAG}L`, salary: 3_456_000 }), 201);
    const h = await cho(lan);
    expect(h).toMatchObject({ soHoSo: 2, conLai: 10_000_000, conLaiAn: true });
    expect(JSON.stringify(h)).not.toMatch(/3456000|4544000/);
    expect(await cho(admin)).toMatchObject({ conLai: 4_544_000 });
    // Đẩy tổng thật vượt số tiền của hàng bằng hồ sơ của CHÍNH Lan: hàng không được biến mất (nếu biến mất là dò ra lương người kia).
    const cuaLan = (await prisma.personnelRecord.findMany({ where: { sourceQuoteId: qLan.id, createdById: lan.id }, select: { id: true } }))[0];
    trong(await (await dn(lan)).put(`/api/personnel/${cuaLan.id}`).send({ salary: 7_000_000 }));
    expect(await cho(admin)).toBeUndefined();
    expect(await cho(lan), "không đổi gì theo lương bị ẩn").toMatchObject({ soHoSo: 2, conLai: 10_000_000, conLaiAn: true });
    trong(await tao({ source, projectCode: `${TAG}L`, salary: 1 }), 201);
    trong(await tao({ source, projectCode: `${TAG}L`, salary: 1 }), 201);
    expect(await cho(lan), "đủ 4 hồ sơ cho 4 người thì rời danh sách").toBeUndefined();
  });

  it("chuyển hồ sơ sang dự án khác: thôi trừ vào hàng HĐNS cũ; sửa trường khác thì vẫn giữ liên kết", async () => {
    const qB = phu[0];   // báo giá của Lan ở bài trên, còn nguyên hàng "pg"
    const source = { quoteId: qB, side: "sheet", rid: "pg" };
    const r = trong(await tao({ source, projectCode: `${TAG}L`, salary: 5 }), 201);
    const nguon = () => prisma.personnelRecord.findUnique({ where: { id: r.id }, select: { sourceQuoteId: true, sourceSide: true, sourceRid: true } });
    const ad = await dn(admin);
    trong(await ad.put(`/api/personnel/${r.id}`).send({ phone: "0900000000", projectCode: `${TAG}L` }));
    expect(await nguon()).toEqual({ sourceQuoteId: qB, sourceSide: "sheet", sourceRid: "pg" });
    trong(await ad.put(`/api/personnel/${r.id}`).send({ projectCode: TAG }));
    expect(await nguon()).toEqual({ sourceQuoteId: null, sourceSide: null, sourceRid: null });
  });

  it("501 báo giá mới hơn đã lập xong không che mất hàng cũ còn thiếu", async () => {
    const [mau] = await prisma.quoteTemplate.findMany({ where: { code: `${TAG}k` } });
    const goc = { toCompany: "Khách", companyId: cty.id, status: "converted", vatPercent: 8, fromContact: "x", fromAddress: "x", city: "TP. Hồ Chí Minh", createdById: lan.id, searchText: TAG };
    const ds = await prisma.quote.createManyAndReturn({ select: { id: true, title: true }, data: Array.from({ length: 502 }, (_, i) => ({ ...goc, quoteNumber: `${TAG}-n${i}`, projectCode: `${TAG}N${i}`, title: `${TAG} n${i}`, quoteDate: new Date(i === 0 ? "2030-01-01" : "2032-01-01") })) });
    phu.push(...ds.map((x) => x.id));
    const cu = ds.find((x) => x.title === `${TAG} n0`).id;
    await prisma.quoteSheet.createMany({ data: ds.map((x) => ({ quoteId: x.id, templateId: mau.id, order: 1, name: "T1", codeNo: 1, extraTables: [{ category: "hcm", items: [{ kind: "item", rid: "r", name: "PG", quantity: 1, unitPrice: 100, chungTu: "HDNS" }] }] })) });
    const mauHoSo = trong(await tao({ salary: 100 }, lan), 201);
    const { id: _bo, ...cot } = (await prisma.$queryRaw`SELECT * FROM "PersonnelRecord" WHERE id = ${mauHoSo.id}`)[0];
    await prisma.personnelRecord.createMany({ data: ds.filter((x) => x.id !== cu).map((x) => ({ fullName: `${TAG} n`, createdById: lan.id, salary: cot.salary, salaryEnc: cot.salaryEnc, sourceQuoteId: x.id, sourceSide: "sheet", sourceRid: "r" })) });
    const r = trong(await (await dn(lan)).get("/api/personnel/hdns-cho"));
    expect(r.data.map((h) => h.quoteId)).toContain(cu);
    expect(r.data.some((h) => ds.some((x) => x.id === h.quoteId && x.id !== cu))).toBe(false);
    expect(r.truncated).toBe(false);
  }, 60_000);
});
