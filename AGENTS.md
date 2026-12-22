# QuanLY — hướng dẫn kỹ thuật (canonical)

Đây là **nguồn duy nhất** cho quy ước làm việc trên repo này. Mọi trợ lý AI và
mọi lập trình viên đọc file này. `CLAUDE.md` chỉ chứa phần riêng của công cụ
Claude Code và trỏ ngược về đây.

**Trả lời bằng tiếng Việt.**

## Hệ thống này là gì

Hệ quản lý nội bộ **đang chạy production** tại `gianguyen.cloud`: báo giá, hồ sơ
nhân sự, theo dõi dự án cho hai công ty (Gia Nguyễn + Colorfull). Brownfield, một
lập trình viên. Node 24 + TypeScript + Express + Prisma + Postgres + Redis, deploy
Docker bằng `deploy.sh` lên VM tại chỗ (Coolify có trên host nhưng không quản stack này).
Node: MỘT major cho mọi nơi — `.nvmrc`, `engines`, `ARG NODE_IMAGE` (ghim digest) và `@types/node`
cùng major; `npm run verify` chặn khi máy chạy Node khác major. Frontend là **React 19 + Vite** ở `web/src`. SPA vanilla cũ
(`public/js`) đã **gỡ hẳn 2026-08-26** — xem
[docs/adr/0006-go-spa-vanilla-cu.md](docs/adr/0006-go-spa-vanilla-cu.md).

Đây là dữ liệu thật của một doanh nghiệp thật. Mọi thay đổi phải giả định là có
người đang dùng ngay lúc này.

## Đọc trước khi sửa

| Việc | Đọc |
|---|---|
| Hiểu hệ thống | [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) |
| Đụng vào auth/quyền | [docs/architecture/SECURITY_MODEL.md](docs/architecture/SECURITY_MODEL.md) |
| Dựng môi trường | [docs/development/SETUP.md](docs/development/SETUP.md) |
| Viết test | [docs/development/TESTING.md](docs/development/TESTING.md) |
| Deploy | [docs/operations/DEPLOYMENT.md](docs/operations/DEPLOYMENT.md) |

## Quy ước bất di bất dịch

- **Đừng đề xuất multi-tenancy/RLS.** Hai công ty dùng chung nhân viên và chung
  dữ liệu; `Company` chỉ là nhãn pháp nhân để xuất hoá đơn.
- **`projectCode` của nhân viên chỉ là PHẦN CHỮ** (`FP_A`) — **năm do hệ thống tự thêm**
  (`nextProjectCode`: `FP_A` + 2026 → `FP_A26_001`, bộ đếm khoá theo (prefix, năm) nên tự
  reset về `001` mỗi đầu năm). Ô nhập tự bóc `_NNN` và 2 số năm ở cuối. Vẫn **không có FK**
  và không có ràng buộc unique — hai người đặt trùng prefix là hợp lệ và sẽ DÙNG CHUNG bộ đếm.
  (Trước 2026-09-07 cột này free-format hoàn toàn và quản trị gõ tay cả năm vào — xem
  migration `20260907120000_project_code_year`.)
- **Mã dự án của BÁO GIÁ chỉ cấp lúc KHÁCH CHỐT** (`src/maDuAn.ts`, trong transaction của `markConverted`;
  chốt hỏng không tiêu số). Tạo mới / Nhân bản / Bản mới → `Quote.projectCode` null, hiển thị `NHÁP <số BG>`
  (`codeLabel` cần biết `status`; đã chốt mà không mã thì vẫn là số BG — trang Nhân sự tra bằng chuỗi đó). "Bản
  mới" nhớ gốc ở `Quote.projectRootId`, chốt thì lấy lại mã dự án + phiên bản kế. Đừng cấp lại mã ở đường tạo.
- **zod v4**: cú pháp v3 (`invalid_type_error`, `errorMap`) bị **bỏ qua âm thầm**,
  làm lọt thông báo tiếng Anh ra giao diện. Dùng tham số `error`.
- **Tiền dùng `Decimal`**, không dùng float JS. Đổi sang `Number` là mất chính xác.
- **Frontend chỉ có MỘT**: `web/src`. Vite băm nội dung vào tên file asset nên
  không còn phải bump `?v=` bằng tay như SPA cũ.
- **Prettier KHÔNG đụng `.ts/.tsx/.js`** (xem `lint-staged.config.mjs`). House
  style dùng one-liner có chủ đích; để prettier bung dòng là diff khổng lồ và
  conflict với nhánh song song. Chỉ format `{json,css,yml,yaml}`.
- Test tích hợp không chạy được trên máy Windows của tác giả — dùng
  `bash test-on-dev.sh` (chạy trên VM dev).

## TUYỆT ĐỐI không phá

Đây là hành vi production đã được người dùng dựa vào. Sửa mà không có test hồi
quy là làm hỏng công việc của người khác.

- Engine lưới báo giá: **clipboard** (copy/cut/paste bằng sự kiện trình duyệt,
  KHÔNG bắt phím), **phân tích RFC-4180**, **IME tiếng Việt** (Enter để chốt từ
  trong OpenKey/Unikey không được nhảy ô), **Ctrl+Z/Y**, chọn nhiều ô, fill-down.
- **Round-trip Excel**: dán lại bảng do chính app xuất ra phải dựng lại đúng cấp
  nhóm / nhóm con / dòng con / dòng thông tin.
- **Mẫu Excel**: xuất ra phải là **file của công ty** — logo, phông, viền, ô gộp,
  vùng in. Đó là lý do `src/xlsxStitcher.ts` ghép XML thay vì sinh workbook mới.
- **Công thức**: `=5x3`, `=SUM(H3:H8)`, tham chiếu ô, `$` tuyệt đối.
- **Bảng nội bộ** (chi phí HCM / báo giá HN / phí khách) **không được** lọt vào
  file Excel gửi khách.
- **Dữ liệu kế toán hàng nội bộ** (trang Hóa đơn đầu vào: đã chi + ảnh chứng từ, ngày HĐ, ghi chú
  KT) nằm ở bảng `InputInvoiceEntry` / `InputInvoiceProof`: **đường Lưu báo giá không ghi** hai bảng
  đó (chỉ `src/services/inputInvoiceService.ts` và công cụ `src/khoanChiBackfill.ts` ghi); hàng
  **ĐÃ CHI không xoá được qua đường Lưu** (xoá hàng / bảng / trang → 400 `hang-da-chi`); ảnh chứng
  từ (cả hóa đơn VAT — `InputInvoiceProof.loai = 'vat'`, độc lập với đã chi) **không bao giờ bị xoá** — thay / gỡ / bỏ tích chỉ RÚT (`retiredAt`), FK `RESTRICT`; đường Lưu
  viết mới phải **khoá `Quote` (FOR NO KEY UPDATE) trước khi đọc khoản** — kế toán ghi dưới `Quote FOR
  SHARE`, đọc trước khi khoá là có khe đua — và gọi **`chuanHoaRidTrung` trên bản CSDL TRƯỚC mọi
  reconcile** (rid trùng / dính khoảng trắng trong dữ liệu cũ làm cờ + ảnh dời hàng hoặc rơi im) cùng
  chốt `hangVetThieuRid` (hàng đã trả thiếu rid → 400 `hang-da-chi-thieu-ma`). Bản đồ `prior` của
  reconcile lấy bản ĐẦU khi trùng. Bất biến KT-1…KT-8: chú thích đầu `src/khoanChi.ts` và
  `src/services/inputInvoiceService.ts`.
- **Tiền RA đi qua ba dấu** (từ 2026-12-22, `InputInvoiceEntry.paymentParts`): kế toán lập lệnh → người có
  `invoice:input:approve` duyệt ở trang Duyệt chi → kế toán bấm Thanh toán. Máy chủ chặn thanh toán lần chưa duyệt và chặn
  người lập tự duyệt (trừ quản trị) — đừng thêm đường ghi `paid` nào đi tắt qua hai chốt này. Duyệt HÀNG trong báo giá là việc khác.

## Chốt chặn — đừng vô hiệu hoá

⚠️ **CI của repo này LÀ `scripts/verify-local.sh` (`npm run verify`), chạy trên máy dev. KHÔNG
dùng GitHub Actions** (chủ repo chốt 2026-09-23). Tài khoản GitHub bị khoá vì billing nên mọi lượt
Actions từng kích hoạt đều hỏng sau 2–3 giây; `.github/workflows/ci.yml` nay chỉ chạy tay
(`workflow_dispatch`) và được giữ làm mô tả cổng. Mọi câu kiểu "cứ đẩy lên, CI sẽ bắt" đều SAI ở đây.

GitHub vẫn là **nơi lưu trữ mã**: push đầy đủ lên origin sau mỗi lượt làm việc — mã đang chạy
production không được chỉ nằm trên một laptop.

`npm run verify` chạy ĐỦ trên cây SẠCH thì ghi **dấu xanh** cho commit HEAD (trong
`.git/quanly-verify/`, không vào git). `bash deploy.sh prod` **từ chối** commit không có dấu xanh
hoặc cây bẩn (khẩn cấp: `DEPLOY_KHAN_CAP="<lý do>"`, lý do vào `RELEASES.log`); `staging` chỉ cảnh
báo; commit chưa có trên origin chỉ cảnh báo.

Cái giá của việc đó không phải giả định: lượt chạy thật đầu tiên của job `security` (2026-08-27)
lộ ra `.gitleaks.toml` viết allowlist bằng cú pháp gitleaks BỎ QUA, và `.trivyignore.yaml` ghi ID
thiếu tiền tố — hai chốt mà repo tưởng mình đang có.

Mỗi cái dưới đây ra đời từ một lỗi có thật.

| Chốt | Bắt gì |
|---|---|
| `scripts/ci/endpoint-inventory.mjs --check` | Endpoint mới chưa vào ma trận phân quyền = **chưa ai soát quyền** |
| `scripts/ci/check-runtime-command.sh` | Docker/Compose/Helm/k8s khởi động lệch nhau (đã từng làm mọi pod chết vòng lặp) |
| `scripts/ci/smoke-dist.sh` | Artifact production không boot được, hoặc đường dẫn tài nguyên sai sau khi biên dịch. Chạy `node dist/server.js` + `node dist/worker.js` THẬT ở `NODE_ENV=production`, không cần docker (bước `[10b/13]`, vài giây, nên chạy cả ở `--nhanh`). Năm khẳng định KHÔNG có ở `smoke-image.sh`: `/api/health`, `/style.css` trả `200` (đúng thứ vỡ khi `rootDir`/`outDir` sai), `/metrics` đòi token, `/api/auth/login` trả `401` chứ không phải `5xx`, worker thoát êm khi nhận `SIGTERM` |
| `scripts/ci/smoke-image.sh` | Image production: boot, `/livez` + `/readyz`, SPA phục vụ được, phông PDF, prisma CLI, không có mã nguồn/đồ nghề test, **0 dòng stack trong log khởi động**. `scripts/ci/docker-smoke.sh` dựng image từ cây làm việc rồi gọi nó — **mọi khẳng định về image nằm ở `smoke-image.sh`**, đừng nhân đôi |
| `scripts/ci/ui-smoke.mjs` | Chromium thật, 20 bước đi hết luồng người dùng: đăng nhập → danh sách → sửa ô → **Lưu** → tải lại + đọc lại số đã lưu → **mất tab giữa chừng: khôi phục bản nháp cục bộ** → **tạo báo giá qua wizard 3 bước** → lưu bản mới → **xuất Excel** (kiểm cả byte "PK" của gói OOXML) → **đăng xuất** → **kiểm quyền** bằng tài khoản `account_hn` (menu, hash gõ thẳng, và 403 ở MÁY CHỦ) → **account HN gõ giá rồi bấm Lưu MỘT lần, đòi CSDL phải đổi** (bắt lớp lỗi mà chỉ layout THẬT mới lộ: nút xê 28px khi ô mất focus → `mouseup` trượt khỏi nút → không có `click`) → **đổi 22 cỡ cửa sổ (360px … 3840px) rồi đo hình học thanh nút dưới đáy màn soạn: không nút nào đè nhau, không nút nào tràn ra ngoài thanh, Lưu luôn nằm trong màn hình** (CI chạy 1440×900 nên lỗi chỉ lộ ở laptop thấp 720–768px phải tự dựng các cỡ đó) → 0 lỗi console. Không tầng nào dưới nó thấy lớp lỗi này: tầng component chạy jsdom (dựng lại DOM trong tiến trình, không tải asset, không thi hành CSP, không có mạng), chỉ E2E mới nạp bundle ĐÃ BUILD qua Express thật |
| `scripts/ci/check-web-bundle.mjs` | Bundle giao cho người dùng là **bản DEV của React**. Vite quyết dev-hay-prod theo `NODE_ENV` của máy đang build, mà chính `verify-local.sh` export `NODE_ENV=test` — nên trước 2026-08-27 `npm run verify` đẻ ra bundle dev (984.802 byte thay vì 630.482) rồi đem đi smoke |
| `scripts/ci/check-helm.mjs` | Chart render ra manifest hỏng: tag di động, mật khẩu rỗng, `secretKeyRef` trỏ khoá không tồn tại. `helm lint` KHÔNG render nên không thấy gì |
| `scripts/ci/check-alerts.mjs` | Quy tắc cảnh báo sai **logic** (`promtool test rules`) hoặc trỏ vào metric đã đổi tên. Bước `[A4]` soi luôn PromQL trong bảng điều khiển Grafana — panel trỏ vào metric đã chết vẽ đường 0 và người trực đọc thành "hệ thống đang yên" |
| `scripts/db/explain-hot-paths.mjs` | Truy vấn nóng QUÉT TUẦN TỰ bảng lớn. Dựng 5.000 dòng thật, nghe câu SQL Prisma THẬT SỰ chạy rồi `EXPLAIN ANALYZE` nó. Đã tìm ra một index thiếu thật (trang Mã khách hàng sắp theo `createdAt` mà không có index nào phục vụ) |
| `scripts/ci/security-scan.sh` | Bí mật trong mã **và trong lịch sử git**, lỗ hổng HIGH/CRITICAL có bản vá, mẫu nguy hiểm (semgrep), SBOM |
| `scripts/ci/check-line-refs.mjs` | Chú thích trỏ `file:dòng` vào hư không (số dòng trôi mỗi lần ai đó thêm dòng) |
| `scripts/ci/check-doc-numbers.mjs --check` | **Con số trong tài liệu trôi khỏi mã nguồn.** `check-line-refs` chỉ kiểm tham chiếu `file:dòng` có trỏ vào chỗ có thật — nó KHÔNG nhìn con số. Cổng này đo chín đại lượng từ mã nguồn (quy tắc cảnh báo, nhóm quy tắc, bài `promtool`, bước ui-smoke, metric, endpoint, ADR, tệp test backend, tệp test web) rồi đối chiếu với mọi tài liệu trong cây, và in kèm lệnh shell để tự đo lại. **Viết số vào tài liệu thì đọc quy ước ngay dưới bảng trước** |
| `scripts/ci/check-architecture.mjs` | Ranh giới tầng nhoè đi: route chạm thẳng Prisma, service tự trả HTTP, phụ thuộc ngược chiều, vòng import. 7 khoản nợ hiện có được KHAI kèm lý do — file mới thì ĐỎ ([ADR 0008](docs/adr/0008-khong-doi-cay-thu-muc-sang-modules.md)) |
| `scripts/ci/check-shell-strict.mjs` | Script shell thiếu `set -euo pipefail` — lỗi giữa chừng đi tiếp im lặng (đã từng nuốt trọn một lượt migration hỏng) |
| `scripts/ci/check-deps.mjs` | Phụ thuộc lệch giữa `package.json` và `package-lock.json`, hoặc gói chỉ-dev lọt vào `dependencies` |
| `scripts/ci/repo-stats.mjs --check` | README công bố số liệu sai (đã từng ghi hai số model mâu thuẫn nhau) |
| `scripts/ci/gen-changelog.mjs --check` | `CHANGELOG.md` lệch khỏi lịch sử `git log` — sửa tay hoặc quên sinh lại sau khi commit (sinh lại: `npm run check:changelog`) |
| `tests/env-example.test.js` | `.env.example` thiếu biến mà production BẮT BUỘC phải có |
| `REQUIRE_DB_TESTS=1` | Cổng xanh trong khi test tích hợp lặng lẽ bỏ qua |

### Cổng chỉ sống trong `ci.yml` là cổng KHÔNG AI CHẠY

Actions không dùng, nên một bước chỉ được khai trong `.github/workflows/ci.yml` không phải chốt —
nó là ghi chú. Lượt rà 2026-08-31 tìm thấy bốn bước như vậy (thêm quét image ngày 2026-09-23); tất cả nay có đường cục bộ:

| Từng mồ côi | Nay chạy ở | Ghi chú |
|---|---|---|
| `endpoint-inventory.mjs --check-write-authz` (`.github/workflows/ci.yml:157`) | `[8/13]` | Đường gián tiếp vẫn có từ trước (`tests/b8-endpoint-write-authz.test.js` gọi thẳng hàm xuất khẩu của cổng), nhưng một cổng chạy nhờ bài test là một cổng phụ thuộc bài test đó còn sống |
| `check-destructive-sql.mjs --check` (`.github/workflows/ci.yml:194`) | `[8/13]` | Gác trôi schema coi `DROP COLUMN` viết trong migration là HỢP LỆ — schema khớp CSDL, chỉ dữ liệu là mất |
| `smoke-dist.sh` (`.github/workflows/ci.yml:217`) | `[10b/13]` | Lượt chạy tay đầu tiên lộ ngay lỗi: script gán `PORT` mà không `export`, nên tiến trình con bind cổng `3000` còn script gõ cửa `3999`. CI không thấy vì khối `env:` của bước đã export sẵn |
| `kubeconform` trên `infra/k8s/` (`.github/workflows/ci.yml:283`) | `[9/13]` | `check-helm.mjs` chỉ chạy kubeconform trên bản RENDER của chart; manifest thô trong `infra/k8s/` chưa từng được kiểm schema. Bản cục bộ dùng **glob** chứ không chép lại danh sách tệp — danh sách chép tay là danh sách sẽ trôi |
| `trivy` quét **IMAGE** (`.github/workflows/ci.yml:377`) | `[11/13]` qua `scripts/ci/docker-smoke.sh` bước `[D3]` | Từ audit 2026-09-22 (INFRA-11). Cổng cứng cho gói OS + `node_modules` của ứng dụng; npm đi kèm ảnh node chỉ CẢNH BÁO (lỗ nằm trong ảnh gốc — nâng `NODE_IMAGE` khi có bản vá). Máy không cài trivy thì bước báo vàng "bỏ qua" |

Ba thứ dưới đây **chỉ có trong `ci.yml`** (không ai chạy). Đừng tính chúng là chốt của repo này:

| Chỉ có ở CI | Vì sao chưa nối vào máy | Rủi ro còn lại |
|---|---|---|
| SBOM của **image** (`.github/workflows/ci.yml:458`) và `provenance`/`sbom` đính kèm digest (`.github/workflows/ci.yml:434`) | Bước `[S4]` của `security-scan.sh` sinh SBOM từ `npm sbom --omit=dev` — chỉ cây phụ thuộc npm, không có gói OS | CVE mới công bố thì không tra được image đang chạy chứa gói OS bản nào |
| `npm --prefix web ci` (nằm trong `npm run web:build`) | `verify-local.sh` chỉ chạy `npx vite build` trong `web/`; bước `[0b/13]` kiểm lockfile gốc chứ **không** kiểm `web/package-lock.json` | Sửa `web/package.json` mà quên `npm install` thì bundle cục bộ dựng trên cây phụ thuộc khác với bản Docker dựng |
| Toàn bộ job `build-image` (đăng nhập ghcr, đẩy digest, tag `type=sha`) | Cần registry và `GITHUB_TOKEN`; không tái hiện được trên máy | Chỉ ảnh hưởng đường phát hành, không ảnh hưởng cây mã |

**Thêm một bước vào `ci.yml` thì thêm luôn vào `scripts/verify-local.sh`** — nếu không nối được thì
ghi vào bảng thứ hai ở trên kèm lý do. Im lặng bỏ qua là cách một repo tích lại chốt giả.

### Viết số vào tài liệu — quy ước khai SỐ LỊCH SỬ

`check-doc-numbers` soi **mọi** con số trong tài liệu, kể cả con số bạn cố ý viết về quá khứ
("trước đợt vá là 14 metric"). Repo này GIỮ những con số đó — chúng là bản ghi, không phải lỗi.
Nên trước khi viết, phải biết cách khai, nếu không cổng sẽ chặn bạn mà bạn không hiểu vì sao.

Ba cách khai một con số lịch sử, dùng cách nào cũng được:

1. **Mốc bằng lời** — đặt một cụm như `trước đợt` · `trước đó` · `trước đây` · `từng ghi` ·
   `từng là` · `bản trước` · `bản cũ` · `ảnh chụp` · `số của mốc` · `lúc Phase` · `đã đo lúc`
   vào **trước** con số, trong cùng đoạn văn. Mốc làm mờ mọi con số đứng SAU nó.
2. **Nhãn tường minh** `<!-- so-lich-su -->` trên chính dòng đó, hoặc dòng ngay trước.
3. **Dạng tỉ lệ `N/M`** — "8/8 ADR", "137/137 endpoint". Đây là lời khai "đã xử lý N trong M
   của LÚC ĐÓ", nên cổng bỏ qua cả cụm.

Hai hệ quả dễ vấp:

- **Mốc chỉ về PHÍA TRƯỚC.** Số hiện tại đứng TRƯỚC mốc vẫn bị soi — đó là chủ ý, vì người ta
  hay viết "hiện có 17 quy tắc; trước đợt 2026-08-27 là 14". Nếu bạn đặt số hiện tại SAU một
  mốc, nó sẽ bị bỏ qua và **cổng mất răng ở đúng chỗ đó**.
- **Đoạn văn cắt tại dòng trống, dòng bảng `|`, tiêu đề `#`, mục danh sách.** Một mốc trong ô
  bảng chỉ mờ đúng hàng đó, không lan xuống cả bảng. Ngược lại: viết một mốc trong văn xuôi vì
  lý do KHÔNG liên quan tới số liệu ("Trước đây chúng tôi dùng Grafana Cloud") vẫn làm mờ mọi
  con số sau nó trong cùng đoạn. Muốn giữ răng thì đặt số hiện tại TRƯỚC mốc, hoặc tách đoạn.

Không khai được vì con số thật sự sai? Thì **sửa con số**, đừng khai lịch sử để cho qua. Chạy
`npm run docnum` để xem toàn bộ số đo cùng lệnh shell tương đương của từng đại lượng.

## Trước khi coi là xong

```bash
npm run verify          # 13 bước — chạy HẾT, khoảng 9 phút
npm run verify:nhanh    # vòng lặp sửa nhanh: bỏ test/build web, smoke image, smoke giao diện, quét bảo mật
```

`verify` cần Postgres + Redis + MinIO cục bộ (nó tự kiểm và **dừng ngay** nếu thiếu — một dòng
"skipped" trông y hệt một dòng xanh). Nó cũng **từ chối chạy** nếu `DATABASE_URL`/`REDIS_URL`/
`S3_*` không trông như hạ tầng test: bộ test có `deleteMany` và `obliterate`, chạy nhầm lên
production là mất dữ liệu chứ không phải bất tiện.

Chạy riêng từng cổng khi cần: `npm run check:helm` · `npm run check:alerts` · `npm run check:refs`
· `npm run smoke:image` · `npm run smoke:ui` · `npm run scan` · `npm run sbom`

## Cách làm việc mong đợi

- **Đọc mã trước khi kết luận.** Tài liệu audit cũ trong `docs/archive/` là LỊCH
  SỬ — nhiều phát hiện đã được sửa. Đừng vá lại thứ đã vá.
- **Tái hiện lỗi trước khi sửa.** "Có vẻ sai" không đủ; phải chỉ ra được đầu vào
  nào cho ra kết quả sai nào.
- **Test cùng commit với bản sửa**, và test đó phải ĐỎ trên mã cũ. Một test không
  bao giờ đỏ được thì không bảo vệ gì.
- **Nói đúng mức độ.** Lỗi tiềm ẩn không với tới được thì ghi là tiềm ẩn, đừng
  gọi là sự cố đang xảy ra.
- **Migration phải an toàn**: production dùng `prisma migrate deploy`, KHÔNG dùng
  `db push` (nó xoá được cột và dữ liệu). Thay đổi đụng dữ liệu thì diễn tập
  trước bằng `scripts/db/migration-rehearsal.sh`.
- **Comment giải thích VÌ SAO**, không mô tả CÁI GÌ. Cái gì thì đọc code cũng ra.
