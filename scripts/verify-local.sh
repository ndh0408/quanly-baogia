#!/usr/bin/env bash
# ============================================================================
# verify-local.sh — CHẠY TOÀN BỘ CỔNG KIỂM NGAY TRÊN MÁY NÀY.
#
#   bash scripts/verify-local.sh          # chạy hết
#   bash scripts/verify-local.sh --nhanh  # bỏ qua TEST WEB + BUILD WEB (vòng lặp sửa nhanh).
#                                         # Build BACKEND vẫn chạy ở [2b] — bước test [4/13] phụ
#                                         # thuộc dist/, bỏ nó là cổng kiểm mã của lần build trước.
#
# ── VÌ SAO TỒN TẠI ─────────────────────────────────────────────────────────
# ĐÂY LÀ CI CỦA REPO (chủ repo chốt 2026-09-23): GitHub Actions không dùng — tài khoản bị khoá vì
# billing, và .github/workflows/ci.yml nay chỉ chạy tay. Mọi câu kiểu "cứ đẩy lên, CI sẽ bắt" đều
# SAI ở repo này: cổng duy nhất thật sự chạy là cổng bạn gõ tay. File này gom đúng những gì
# ci.yml khai, để một lệnh là đủ — và khi chạy ĐỦ trên cây SẠCH thì ghi DẤU XANH cho commit HEAD mà
# `deploy.sh prod` đòi (xem cuối tệp).
#
# ── ĐIỂM KHÁC BIỆT QUAN TRỌNG SO VỚI `npm run test:run` ────────────────────
# Đặt REQUIRE_DB_TESTS=1. Không có nó, các bài đụng CSDL hoặc KHO OBJECT tự BỎ QUA khi
# thiếu hạ tầng — và một bài bỏ qua trông y hệt một bài xanh trong dòng tổng kết. Với
# REQUIRE_DB_TESTS=1 thì thiếu hạ tầng là ĐỎ kèm câu nói rõ thiếu cái gì.
# ============================================================================
set -uo pipefail
cd "$(dirname "$0")/.."

NHANH=0
[ "${1:-}" = "--nhanh" ] && NHANH=1

# ── Hạ tầng: BẮT BUỘC, không có thì dừng ngay chứ không chạy rồi bỏ qua âm thầm ──────
: "${DATABASE_URL:=postgresql://quanly:quanly_pwd@127.0.0.1:5432/quanly_test?schema=public}"
: "${REDIS_URL:=redis://127.0.0.1:6379}"
: "${S3_ENDPOINT:=http://127.0.0.1:9000}"
: "${S3_ACCESS_KEY:=minioadmin}"
: "${S3_SECRET_KEY:=minioadmin}"
: "${S3_BUCKET:=quanly-test}"
: "${S3_REGION:=us-east-1}"
: "${S3_FORCE_PATH_STYLE:=true}"
: "${SESSION_SECRET:=verify-local-secret-can-it-nhat-32-ky-tu-de-qua-zod}"
: "${PII_ENC_KEY:=verify-local-pii-key-16+}"
: "${NODE_ENV:=test}"
export DATABASE_URL REDIS_URL S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY S3_BUCKET S3_REGION \
       S3_FORCE_PATH_STYLE SESSION_SECRET PII_ENC_KEY NODE_ENV
export REQUIRE_DB_TESTS=1
# Pool CSDL của MỖI tiến trình test. Mặc định của ứng dụng là 20 (DB_POOL_MAX) — đúng cho một
# tiến trình web phục vụ nhiều người, SAI cho vitest: nó chạy hàng chục tiến trình song song và
# mỗi tiến trình dựng pool riêng. ĐO ĐƯỢC: 20 → đỉnh 95 kết nối, 5 → đỉnh 87. Hạ ở đây là thắt
# đầu ỨNG DỤNG; nới max_connections=300 trong docker-compose.yml là thắt đầu MÁY CHỦ. Cần cả hai:
# chỉ nới trần thì mỗi lần thêm bài test lại bò lên, chỉ hạ pool thì vẫn sát trần 100.
export DB_POOL_MAX=${DB_POOL_MAX:-5}
export SESSION_POOL_MAX=${SESSION_POOL_MAX:-2}

# ══ CHỐT CHẶN: KHÔNG BAO GIỜ CHẠY LÊN HẠ TẦNG THẬT ══════════════════════════════════
# Mấy dòng `: "${VAR:=...}"` ở trên chỉ đặt mặc định KHI BIẾN CHƯA CÓ. Ai đang export
# DATABASE_URL của production trong shell (chuyện thường ngày: vừa chạy `prisma studio`, vừa soi
# một truy vấn, vừa deploy) rồi gõ `npm run verify` sẽ chạy TOÀN BỘ những thứ sau lên production:
#   · `prisma migrate deploy`          — thao tác schema THẬT
#   · 165 file test                    — tạo/xoá bản ghi, nhiều file gọi deleteMany
#   · `hangDoi.obliterate({force:true})` (tests/hq3-*) — XOÁ SẠCH hàng đợi xuất file
# Không có bước nào hỏi lại. Đây là mất dữ liệu, không phải bất tiện.
#
# Nên: đòi hạ tầng phải TRÔNG NHƯ hạ tầng test. Hai điều kiện độc lập cho CSDL (máy chủ cục bộ VÀ
# tên CSDL có chữ "test"), vì mỗi cái một mình đều hụt:
#   · chỉ kiểm host → tunnel SSH tới prod qua 127.0.0.1 lọt;
#   · chỉ kiểm tên  → một CSDL tên "quanly_test" trên máy chủ prod lọt.
#
# Cửa thoát có CHỦ Ý: VERIFY_CHO_PHEP_HA_TANG_LA=1. Ai thật sự cần (chạy trong container CI riêng
# với DB tên khác) thì gõ tường minh — và họ đã phải đọc tới đây để biết tên biến.
la_may_cuc_bo() {
  case "$1" in
    *@127.0.0.1:*|*@localhost:*|*@\[::1\]:*|*//127.0.0.1:*|*//localhost:*|*//\[::1\]:*) return 0 ;;
    *) return 1 ;;
  esac
}
if [ "${VERIFY_CHO_PHEP_HA_TANG_LA:-0}" != "1" ]; then
  loi=""
  la_may_cuc_bo "$DATABASE_URL" || loi="$loi\n  · DATABASE_URL KHÔNG trỏ tới máy cục bộ"
  case "$DATABASE_URL" in *test*) : ;; *) loi="$loi\n  · DATABASE_URL không có chữ \"test\" — bộ test sẽ GHI VÀ XOÁ trên CSDL này" ;; esac
  la_may_cuc_bo "$REDIS_URL" || loi="$loi\n  · REDIS_URL KHÔNG trỏ tới máy cục bộ (bộ test gọi obliterate — xoá sạch hàng đợi)"
  la_may_cuc_bo "$S3_ENDPOINT" || loi="$loi\n  · S3_ENDPOINT KHÔNG trỏ tới máy cục bộ"
  case "$S3_BUCKET" in *test*) : ;; *) loi="$loi\n  · S3_BUCKET không có chữ \"test\"" ;; esac
  if [ -n "$loi" ]; then
    printf '\n\033[31m╔══ DỪNG: hạ tầng KHÔNG trông như hạ tầng test ══╗\033[0m\n'
    printf '\033[31m%b\033[0m\n' "$loi"
    printf '\nLượt chạy này sẽ `prisma migrate deploy`, chạy 165 file test có ghi/xoá, và
'
    printf 'obliterate hàng đợi. Trên hạ tầng thật thì đó là MẤT DỮ LIỆU.\n\n'
    printf 'Nhiều khả năng shell của bạn đang còn export biến của môi trường khác. Kiểm:\n'
    printf '  env | grep -E "DATABASE_URL|REDIS_URL|S3_"\n\n'
    printf 'Cách chạy sạch:  env -u DATABASE_URL -u REDIS_URL -u S3_ENDPOINT -u S3_BUCKET npm run verify\n'
    printf 'Thật sự cố ý:    VERIFY_CHO_PHEP_HA_TANG_LA=1 npm run verify\n\n'
    exit 1
  fi
fi
# Chạy RIÊNG chốt trên rồi thoát — để tests/x4-verify-chan-ha-tang-that.test.js kiểm được cả hai
# chiều trong tích tắc, thay vì phải chạy trọn 4 phút cổng để biết chốt còn sống.
[ "${1:-}" = "--kiem-hatang" ] && { printf 'hạ tầng trông như hạ tầng test\n'; exit 0; }

do=0
# ── ĐIỀU KIỆN CỦA DẤU XANH, CHỤP LÚC BẮT ĐẦU (soát chéo ops#3 + ops#5) ──────────────────────
# BO_QUA: bước nào bị BỎ QUA vì máy thiếu công cụ (docker, playwright) thì ghi vào đây. Bỏ qua ≠ đỏ
# (vẫn in vàng, `do` không đổi), nhưng cũng KHÔNG phải "chạy ĐỦ" — dấu xanh không được ghi.
# SHA_DAU/BAN_DAU: dấu phải gắn với commit và cây LÚC BẮT ĐẦU. Chụp ở cuối thì một commit B chen vào
# giữa lượt (hoặc cây bẩn lúc đầu rồi bị stash) sẽ nhận dấu dù chưa từng qua đủ các bước.
BO_QUA=()
SHA_DAU="$(git rev-parse HEAD 2>/dev/null)"
BAN_DAU="$(git status --porcelain 2>/dev/null)"
buoc() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }
ket()  { if [ "$1" -eq 0 ]; then printf '  \033[32m✓ %s\033[0m\n' "$2"; else printf '  \033[31m✗ %s\033[0m\n' "$2"; do=1; fi; }

buoc "[0/13] Hạ tầng"
# ── KIỂM ĐÚNG MÁY CHỦ ĐANG ĐƯỢC CẤU HÌNH, KHÔNG PHẢI MÁY CHỦ MẶC ĐỊNH ──────
# Bản trước gọi `pg_isready -q` và `redis-cli ping` TRẦN. Cả hai lệnh đó dùng mặc định của CHÍNH
# CHÚNG (localhost:5432, localhost:6379), KHÔNG đọc DATABASE_URL/REDIS_URL. Nên nếu ai đó trỏ
# DATABASE_URL sang cổng 5433 (một instance Postgres thứ hai — chuyện thường khi thử phiên bản
# mới), bước này báo XANH cho instance 5432 rồi bước [1/13] chết vì không nối được 5433, kèm một
# thông báo của Prisma không hề nhắc tới hạ tầng.
# `node -e` để bóc host/port: URL kết nối có mật khẩu chứa ký tự đặc biệt, tách bằng sed là sai.
doc_url() { node -e 'const u=new URL(process.argv[1]);process.stdout.write((u.hostname||"127.0.0.1")+" "+(u.port||process.argv[2]))' "$1" "$2" 2>/dev/null; }
read -r PG_HOST PG_PORT <<<"$(doc_url "$DATABASE_URL" 5432)"
read -r RD_HOST RD_PORT <<<"$(doc_url "$REDIS_URL" 6379)"
# `--noproxy '*'`: máy dev đặt HTTPS_PROXY thì curl tới 127.0.0.1 trả 000 và ta chẩn đoán nhầm.
pg_isready -q -h "${PG_HOST:-127.0.0.1}" -p "${PG_PORT:-5432}" 2>/dev/null
ket $? "Postgres tại ${PG_HOST:-?}:${PG_PORT:-?} (nếu đỏ: pg_ctlcluster 16 main start)"
redis-cli -h "${RD_HOST:-127.0.0.1}" -p "${RD_PORT:-6379}" ping >/dev/null 2>&1
ket $? "Redis tại ${RD_HOST:-?}:${RD_PORT:-?} (nếu đỏ: redis-server --daemonize yes)"
curl -fsS --noproxy '*' -o /dev/null "$S3_ENDPOINT/minio/health/live" 2>/dev/null
ket $? "Kho object tại $S3_ENDPOINT (nếu đỏ: minio server /tmp/minio-data --address :9000)"
# Node của máy PHẢI cùng major với production (audit 2026-09-22, DEP-04 / INFRA-12). Trước đây máy
# này chạy Node 24 còn image production là node:22 — toàn bộ test kiểm một runtime KHÁC thứ đang
# chạy thật, mà không dòng nào nói ra. .nvmrc, `engines`, Dockerfile (ARG NODE_IMAGE) và @types/node
# nay cùng một major — tests/ops-deps-node.test.js khoá điều đó; ở đây khoá MÁY đang chạy cổng.
NODE_CAN="$(tr -d '[:space:]' < .nvmrc 2>/dev/null)"
NODE_DANG="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)"
[ -n "$NODE_CAN" ] && [ "$NODE_DANG" = "$NODE_CAN" ]
ket $? "Node của máy (v${NODE_DANG:-?}) cùng major với .nvmrc/production (v${NODE_CAN:-?}) — đổi bằng nvm/fnm/volta"
[ "$do" -eq 0 ] || { printf '\n\033[31mDỪNG: thiếu hạ tầng. Chạy tiếp cũng chỉ ra một dòng "skipped" trông như xanh.\033[0m\n'; exit 1; }

# ── CÂY PHỤ THUỘC PHẢI KHỚP LOCKFILE ──────────────────────────────────────
# Không cổng nào từng kiểm chuyện này. Sửa `package.json` mà quên `npm install` thì lockfile lệch,
# và MỌI bước sau chạy trên bộ thư viện KHÁC với bộ mà `npm ci` sẽ cài trên máy khác / trong Docker
# — tức cổng xanh nói về một cây phụ thuộc không ai khác có.
# `npm ci --dry-run` làm đúng phép so đó mà KHÔNG xoá node_modules (npm ci thật xoá sạch rồi cài
# lại, mất hàng chục giây mỗi lượt verify — một cổng chậm là một cổng bị bỏ chạy).
buoc "[0b/13] Cây phụ thuộc khớp package-lock.json"
npm ci --dry-run >/dev/null 2>&1;                                   ket $? "npm ci --dry-run (nếu đỏ: chạy \`npm install\` để đồng bộ lockfile)"

buoc "[1/13] Prisma client + migrate"
npx prisma generate >/dev/null 2>&1;                                ket $? "prisma generate"
npx prisma migrate deploy >/dev/null 2>&1;                          ket $? "prisma migrate deploy"

# ── BÀI ĐO PHẢI CHẠY RIÊNG, VÀ PHẢI CHẠY TRƯỚC ─────────────────────────────
# tests/b2-update-quote-no-image-read.test.js có 2 bài đọc `pg_statio_all_tables` — bộ đếm TOÀN
# CSDL, không phải của riêng một bài. Chạy song song với 161 file khác thì bài khác cũng đụng cùng
# bảng và con số nhảy → đỏ vì lý do sai. Nên chúng nằm sau cờ DO_TOAST_MEASURE=1.
# Không có CI thì một bài opt-in là một bài KHÔNG BAO GIỜ CHẠY Ở ĐÂU — nên chạy ngay ở đây.
#
# VỊ TRÍ LÀ CÓ CHỦ Ý: TRƯỚC bước [4/13], không phải sau. Đặt sau bộ đầy đủ thì vẫn đỏ (đã thử):
# Postgres dồn thống kê theo lô, nên hoạt động của 161 file vừa chạy còn đang chảy về
# pg_statio_all_tables trong lúc bài này đo. Chạy ở đây, ngay sau `migrate deploy`, CSDL còn yên.
# ĐỪNG chuyển xuống dưới cho "gọn nhóm test" — đó đúng là cách làm nó đỏ lại.
buoc "[1b/13] Bài đo TOAST (chạy riêng, CSDL còn yên)"
# HAI LỆNH RIÊNG, KHÔNG GỘP MỘT LỆNH. Cả hai file đều đọc ảnh hạng mục của CHÍNH bảng QuoteItem;
# gộp lại thì vitest chạy chúng SONG SONG và chúng tự nhiễu nhau — đúng nguồn nhiễu mà cờ này sinh
# ra để tránh. ĐÃ THỬ: gộp một lệnh → db3 đỏ với "TOAST nhảy 3637 block" (ngưỡng 100).
# ── BỎ QUA ÂM THẦM Ở ĐÂY LÀ MẤT SẠCH Ý NGHĨA CỦA BƯỚC NÀY ─────────────────
# Hai bài đo nằm sau `it.runIf(DO_TOAST)`. Nếu cờ không tới nơi — ai đó sửa dòng lệnh, hoặc biến
# bị nuốt bởi một lớp bọc — thì vitest BỎ QUA chúng và THOÁT 0, còn bước này in ✓.
# ĐO ĐƯỢC: chạy đúng file này KHÔNG có cờ → "5 passed, 2 skipped", exit 0.
# Nên đừng chỉ tin mã thoát: đọc báo cáo JSON và đòi KHÔNG bài nào bị bỏ qua.
do_toast() {
  local file="$1" nhan="$2" bc; bc="$(mktemp)"
  DO_TOAST_MEASURE=1 npx vitest run "$file" --reporter=json --outputFile="$bc"
  local ma=$?
  if [ $ma -eq 0 ]; then
    node -e '
      // `readFileSync` + JSON.parse, KHÔNG `require`: file báo cáo do `mktemp` tạo không có đuôi
      // .json và `require` từ chối nạp nó ("Cannot find module").
      const d = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
      const b = d.testResults.flatMap((r) => r.assertionResults);
      const boQua = b.filter((t) => t.status === "skipped");
      const dat = b.filter((t) => t.status === "passed");
      if (boQua.length) {
        console.error(`  ${boQua.length}/${b.length} bài BỊ BỎ QUA — cờ DO_TOAST_MEASURE không tới nơi:`);
        for (const t of boQua) console.error(`    · ${t.title}`);
        process.exit(1);
      }
      if (dat.length === 0) { console.error("  KHÔNG bài nào chạy"); process.exit(1); }
    ' "$bc" || ma=1
  else
    # ── VÌ SAO PHẢI IN LẠI Ở ĐÂY ──────────────────────────────────────────
    # `--reporter=json --outputFile` làm vitest KHÔNG in gì ra màn hình, kể cả khi bài ĐỎ: nó chỉ
    # in đúng một dòng "JSON report written to ...". Nên khi bước này hỏng, log verify trước đây
    # chỉ có "✗ vitest đo TOAST — b2" và TUYỆT ĐỐI không có lý do — muốn biết vì sao thì phải chạy
    # tay lại từ đầu, mà đây lại đúng là bài chỉ đỏ TRONG ngữ cảnh verify. Báo cáo JSON đã nằm sẵn
    # trong tay, chỉ việc moi `failureMessages` ra thay vì bắt người đọc đoán.
    node -e '
      const fs = require("node:fs");
      let d;
      try { d = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); }
      catch { console.error("    (không đọc được báo cáo JSON — vitest chết trước khi kịp ghi)"); process.exit(0); }
      const hong = d.testResults.flatMap((r) => r.assertionResults).filter((t) => t.status === "failed");
      if (!hong.length) {
        // KHÔNG bài nào đỏ mà vitest vẫn thoát khác 0 = file HỎNG LÚC NẠP: vitest báo suite thất
        // bại nhưng không khẳng định nào kịp chạy, nên assertionResults RỖNG. Thông điệp thật nằm
        // ở cấp SUITE. Bản trước chỉ in một dòng "xem lỗi lúc nạp file" rồi thôi — đúng kiểu gợi ý
        // mà không đưa manh mối, và tôi đã mất một lượt verify vì nó.
        console.error("    (không bài nào ĐỎ — file hỏng lúc NẠP, thông điệp ở cấp suite:)");
        for (const r of d.testResults) {
          if (r.message) console.error("      " + String(r.message).split("\n").slice(0, 12).join("\n      "));
          if (r.status && r.status !== "passed") console.error("      suite " + (r.name || "?") + " → " + r.status);
        }
      }
      for (const t of hong) {
        console.error("    ✗ " + t.title);
        for (const m of t.failureMessages || [])
          console.error("      " + m.split("\n").slice(0, 8).join("\n      "));
      }
    ' "$bc"
  fi
  rm -f "$bc"
  ket $ma "$nhan"
}
do_toast tests/b2-update-quote-no-image-read.test.js "vitest đo TOAST — b2 (không bài nào bị bỏ qua)"
do_toast tests/db3-snapshot-no-images.test.js       "vitest đo TOAST — db3 (không bài nào bị bỏ qua)"

buoc "[2/13] Typecheck"
npx tsc --noEmit -p tsconfig.json;                                  ket $? "tsc (backend)"
(cd web && npx tsc --noEmit -p tsconfig.json);                      ket $? "tsc (web)"

# ── BUILD PHẢI ĐỨNG TRƯỚC TEST ──────────────────────────────────────────────
# tests/pii-rotate-safety.test.js chạy `node dist/tools/piiRotate.js` — một artifact BIÊN DỊCH.
# Trước đây build nằm CHUNG với bước build web, tức SAU test: bộ test kiểm dist/ của LẦN CHẠY TRƯỚC.
# ĐO ĐƯỢC: xoá sạch src/tools/piiRotate.ts còn đúng `export {};` rồi chạy file test đó →
# 8/9 bài VẪN XANH (chỉ bài đọc thẳng mã nguồn là đỏ). Bốn bài chạy `node dist/...` không hề biết
# mã nguồn đã biến mất.
# Đây là hình dạng tệ nhất của lỗi ngầm: cổng nói XANH về một thứ nó không hề kiểm.
# `tsc -p tsconfig.build.json` mất vài giây — rẻ hơn nhiều so với một cổng nói dối.
# Chạy CẢ ở chế độ --nhanh, vì bước [4/13] luôn chạy và nó phụ thuộc dist/.
buoc "[2b/13] Build backend (dist/) — PHẢI trước test, xem chú thích"
# `build:clean` chứ không phải `build`: `tsc` GHI ĐÈ đầu ra nhưng KHÔNG XOÁ file mồ côi. Đổi tên
# hay gỡ một file trong src/ thì bản .js cũ nằm lại trong dist/ mãi mãi — và nó vẫn `import` được,
# nên một module đã bị xoá vẫn chạy được ở máy này trong khi Docker (build từ đầu) thì không có nó.
# Đó là cổng xanh cho một artifact chỉ tồn tại trên máy của một người.
npm run build:clean >/dev/null;                                     ket $? "build backend (dist/ dọn sạch trước khi dựng)"

buoc "[3/13] Lint + format"
npx eslint .;                                                       ket $? "eslint"
npx prettier --check "**/*.{json,css,yml,yaml}" >/dev/null;         ket $? "prettier"

buoc "[4/13] Test backend (REQUIRE_DB_TESTS=1 — bỏ qua = ĐỎ)"
npx vitest run;                                                     ket $? "vitest backend"

# ── [4b] BÀI XOAY KHOÁ PII — CHẠY RIÊNG, CSDL PHẢI YÊN ─────────────────────
# `tests/pii-rotate-backfill.test.js` bị LOẠI khỏi lượt chung ở vitest.config.js. Lý do đầy đủ
# nằm ở đó; tóm tắt: nó đổi khoá PII rồi chạy một script QUÉT TOÀN BẢNG, nên bất kỳ bài nào chạy
# song song tạo bản ghi bằng khoá chuẩn cũng làm nó đỏ. Cùng khuôn với bước [1b] phía trên.
#
# ĐỪNG bỏ bước này cho nhanh: đây là cổng DUY NHẤT kiểm việc xoay khoá mã hoá dữ liệu nhân sự —
# gỡ khoá cũ ra mà vẫn đọc được, và chỉ mục mù được tính lại.
# BỎ QUA ÂM THẦM Ở ĐÂY LÀ MẤT SẠCH Ý NGHĨA — cùng bài học với do_toast phía trên: file này bị
# vitest.config.js loại khỏi lượt chung, và nếu cờ PII_ROTATE_TEST không tới nơi thì vitest loại
# nó LUÔN CẢ KHI được gọi đích danh, chạy rỗng rồi thoát 0. Nên đừng chỉ tin mã thoát: đọc báo
# cáo JSON và đòi CÓ bài đã chạy.
buoc "[4b/13] Xoay khoá PII (chạy riêng, CSDL còn yên)"
bc_pii="$(mktemp)"
PII_ROTATE_TEST=1 npx vitest run tests/pii-rotate-backfill.test.js --reporter=json --outputFile="$bc_pii"
ma_pii=$?
if [ $ma_pii -eq 0 ]; then
  node -e '
    const d = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    const b = d.testResults.flatMap((r) => r.assertionResults);
    const dat = b.filter((t) => t.status === "passed");
    if (dat.length === 0) {
      console.error("  KHÔNG bài nào chạy — cờ PII_ROTATE_TEST không tới nơi, cổng xoay khoá PII đang RỖNG");
      process.exit(1);
    }
    console.log(`  (${dat.length} bài xoay khoá PII đã chạy thật)`);
  ' "$bc_pii" || ma_pii=1
else
  node -e '
    const fs = require("node:fs");
    let d; try { d = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { process.exit(0); }
    for (const t of d.testResults.flatMap((r) => r.assertionResults)) {
      if (t.status === "failed") {
        console.error("    ✗ " + t.title);
        for (const m of t.failureMessages || []) console.error("      " + m.split("\n").slice(0, 8).join("\n      "));
      }
    }
  ' "$bc_pii"
fi
rm -f "$bc_pii"
ket $ma_pii "vitest xoay khoá PII"

buoc "[5/13] EXPLAIN ANALYZE đường nóng (dựng 5.000 dòng thật rồi đo)"
# Cần dist/ (bước [2b]) vì nó nghe câu SQL của CHÍNH client ứng dụng — xem chú thích trong script.
# Vì sao là CỔNG chứ không phải báo cáo: truy vấn mất index không HỎNG, nó chỉ CHẬM DẦN theo số
# dòng, và không ai để ý cho tới lúc trang khách hàng mất vài giây. Cổng này bắt lúc mới 5.000 dòng
# thử, tức trước khi dữ liệu thật chạm tới đó. (Đã tìm ra một index thiếu thật: xem
# prisma/migrations/20260827140000_customer_sort_indexes.)
node scripts/db/explain-hot-paths.mjs >/dev/null;                   ket $? "explain-hot-paths (không quét tuần tự bảng lớn)"

if [ "$NHANH" -eq 0 ]; then
  buoc "[6/13] Test web"
  (cd web && npx vitest run);                                       ket $? "vitest web"
  buoc "[7/13] Build web (backend đã dựng ở [2b])"
  (cd web && npx vite build >/dev/null);                            ket $? "build web"
  # NGAY SAU khi build, không để sang bước khác: file này export NODE_ENV=test cho cả lượt chạy, mà
  # Vite đọc đúng biến đó để quyết dev-hay-prod. Trước đợt này `npm run verify` đẻ ra bundle DEV rồi
  # đem đi smoke ở [11] — smoke xanh trên một bản không người dùng nào chạy, và <StrictMode> của bản
  # dev còn làm hỏng bàn giao bản nháp Wizard → trình soạn.
  node scripts/ci/check-web-bundle.mjs >/dev/null;                  ket $? "check-web-bundle (bundle là bản production)"
else
  buoc "[6-7/13] Bỏ qua test web + build WEB (--nhanh; build backend đã chạy ở [2b])"
fi

buoc "[8/13] Cổng số liệu / phân quyền"
node scripts/ci/endpoint-inventory.mjs --check >/dev/null;          ket $? "endpoint-inventory --check (khớp từng dòng ma trận)"
node scripts/ci/endpoint-inventory.mjs --check-guards >/dev/null;   ket $? "endpoint-inventory --check-guards"
# Anh em thứ ba của hai dòng trên. Nó CHỈ được gọi ở .github/workflows/ci.yml:157 — nơi không bao
# giờ chạy. Đường cục bộ vẫn tồn tại gián tiếp (tests/b8-endpoint-write-authz.test.js gọi thẳng ba
# hàm xuất khẩu của cổng trên cây thật, ở bước [4/13]), nhưng một cổng được gọi qua bài test là
# một cổng phụ thuộc vào việc bài test đó còn sống. Gọi thẳng thì rẻ và không có tầng trung gian.
node scripts/ci/endpoint-inventory.mjs --check-write-authz >/dev/null; ket $? "endpoint-inventory --check-write-authz (route GHI phải khai quyền)"
node scripts/ci/repo-stats.mjs --check >/dev/null;                  ket $? "repo-stats --check (số liệu README)"
# Cùng dạng mồ côi: ci.yml:194 là nơi DUY NHẤT gọi cổng này. Gác trôi schema
# (tests/vdb-schema-index-drift.test.js) coi một `DROP COLUMN` viết trong migration là HỢP LỆ —
# schema và CSDL vẫn khớp, chỉ dữ liệu là mất. Đây là ưu tiên số một của repo (không mất dữ liệu),
# nên nó không được phép sống nhờ một workflow không chạy.
node scripts/ci/check-destructive-sql.mjs --check >/dev/null;       ket $? "check-destructive-sql (SQL huỷ dữ liệu phải khai kèm lý do)"
# Chú thích trỏ "file:dòng" trôi mỗi lần ai đó thêm dòng vào file ĐÍCH, và không có gì báo.
# Đã lặp lại nhiều vòng trong repo này — mỗi vòng rà tay một lượt, rồi chính lượt rà đó làm
# trôi tiếp. Cổng CỐ Ý HẸP: chỉ đỏ khi tham chiếu trỏ vào chỗ KHÔNG THỂ là đích (dòng trống /
# dấu đóng lẻ / quá cuối file). Phần mờ (trỏ vào dòng chú thích) chỉ được liệt kê, không làm
# đỏ — một cổng hay báo động giả sẽ bị người ta tắt, lúc đó còn tệ hơn không có cổng nào.
node scripts/ci/check-line-refs.mjs --check >/dev/null;            ket $? "check-line-refs (chú thích trỏ file:dòng)"
# check-line-refs chỉ kiểm tham chiếu file:dòng CÓ TỒN TẠI — nó không nhìn CON SỐ. Cổng dưới đây
# đo 9 con số từ mã nguồn (quy tắc cảnh báo, nhóm, bài promtool, bước ui-smoke, metric, endpoint,
# ADR, tệp test backend/web) rồi đối chiếu với mọi tài liệu. Số LỊCH SỬ có quy ước khai riêng để
# không bị báo oan — xem chú thích đầu scripts/ci/check-doc-numbers.mjs.
node scripts/ci/check-doc-numbers.mjs --check >/dev/null;          ket $? "check-doc-numbers (số liệu tài liệu; chi tiết: npm run docnum)"
# Ranh giới tầng (routes → services → Prisma) — ADR 0001 khai nó, ADR 0008 giải thích vì sao khoá
# bằng cổng thay vì đổi cây thư mục. Thư mục là cách SẮP XẾP; thứ giữ ranh giới là phép kiểm chạy được.
node scripts/ci/check-architecture.mjs >/dev/null;                  ket $? "check-architecture (ranh giới tầng)"
# CHANGELOG.md sinh từ `git log`, không viết tay (§34: không ghi số liệu dễ trôi bằng tay). Cổng
# này bắt lúc nó lệch khỏi lịch sử — tức lúc ai đó sửa tay hoặc quên sinh lại sau khi commit.
node scripts/ci/gen-changelog.mjs --check >/dev/null;              ket $? "changelog khớp lịch sử git (sinh lại: npm run changelog)"

buoc "[9/13] Hạ tầng triển khai"
bash scripts/ci/check-runtime-command.sh >/dev/null;                ket $? "mọi đường triển khai dùng chung artifact dist/"
# §38: mọi script shell phải có `-u` + `pipefail`; bỏ `-e` thì phải khai kèm lý do.
# `pipefail` mới là thứ đắt giá: migration-rehearsal-inner.sh từng chạy
# `prisma migrate deploy | grep | tail` — mã thoát lấy từ `tail`, LUÔN 0, migration hỏng bị nuốt
# và bài diễn tập báo ĐẠT.
node scripts/ci/check-shell-strict.mjs --check >/dev/null;          ket $? "script shell bật chế độ nghiêm (chi tiết: npm run check:shell)"
if command -v helm >/dev/null 2>&1; then
  helm lint infra/helm/quanly >/dev/null;                           ket $? "helm lint (cú pháp + Chart.yaml)"
  # `helm lint` KHÔNG render template — nó không thấy được `node src/server.js` trong args, không
  # thấy `image.tag=latest`, không thấy secretKeyRef trỏ vào khoá không tồn tại. Bước dưới render
  # THẬT rồi soi bản render. Xem đầu scripts/ci/check-helm.mjs.
  node scripts/ci/check-helm.mjs >/dev/null 2>&1;                   ket $? "check-helm (render + 4 bất biến; chi tiết: npm run check:helm)"
else
  printf '  \033[33m— helm không có trên máy này, bỏ qua cổng chart\033[0m\n'
fi
# ci.yml:283 chạy kubeconform trên 11 tệp infra/k8s/*.yaml — và CHỈ ở đó. `check-helm.mjs` có gọi
# kubeconform nhưng chỉ trên bản RENDER của chart Helm; các manifest THÔ trong infra/k8s/ chưa từng
# được kiểm schema ở bất kỳ đường nào chạy được. Dùng GLOB chứ không chép lại danh sách 11 tệp: một
# danh sách chép tay là một danh sách sẽ trôi (tests/ht3-k8s-drain-and-grace.test.js đang phải canh
# đúng chuyện đó cho ci.yml). Glob còn phủ rộng hơn — bắt cả tệp mới thêm mà ci.yml chưa kịp khai.
if command -v kubeconform >/dev/null 2>&1; then
  kq="$(kubeconform -strict -ignore-missing-schemas -summary infra/k8s/*.yaml 2>&1 || true)"
  # `Invalid` và `Errors` LÀ HAI CHUYỆN KHÁC HẲN — cùng lý do đã ghi ở scripts/ci/check-helm.mjs:
  # kubeconform tải schema qua mạng, máy offline cho `Valid: 0, Invalid: 0, Errors: N` tức KHÔNG
  # manifest nào sai, chỉ là không kiểm được. Nhập hai thứ làm một thì cổng đỏ mỗi lần mạng chập,
  # và một cổng hay báo động giả thì sớm muộn bị tắt.
  case "$kq" in *"Invalid: 0,"*) : ;; *) false ;; esac
  ket $? "kubeconform infra/k8s/ — $(printf '%s' "$kq" | tail -1)"
else
  printf '  \033[33m— kubeconform không có trên máy này, bỏ qua kiểm schema infra/k8s/\033[0m\n'
fi
# Quy tắc cảnh báo Prometheus: cú pháp, LOGIC (promtool test rules trên chuỗi số liệu giả), và
# tên metric có thật trong src/observability.ts. Lớp thứ hai là lớp duy nhất bắt được lỗi logic —
# đã kiểm ngược: rút gọn biểu thức SSE thành `sse_backplane_up == 0` thì `check rules` vẫn SUCCESS
# còn `test rules` ĐỎ. Không có promtool thì hai lớp đầu tự bỏ qua, lớp thứ ba vẫn chạy.
node scripts/ci/check-alerts.mjs >/dev/null 2>&1;                   ket $? "check-alerts (chi tiết: npm run check:alerts)"

buoc "[10/13] Phụ thuộc"
# CỔNG CỨNG. Trước đây chỉ là cảnh báo vì advisory GHSA-ggr8-5vv4-36mx đi theo `deepmerge-ts@7.1.5`
# mà `@prisma/config` GHIM CHÍNH XÁC, và `npm audit fix --force` thì tụt prisma về 6.12 (phá vỡ).
# Từng đóng bằng `overrides: { "deepmerge-ts": "^8.0.2" }` (gỡ 2026-11-25 khi prisma 7.10.1 tự ghim 8.0.2); nay `effect` cùng
# cảnh ngộ được ghim `^3.22.5` (prisma ghim chính xác 3.20.0, dính ReDoS). Lý do KHÔNG nằm trong
# package.json (npm từ chối khoá chú thích bên trong `overrides` — đã thử, lỗi "Override without
# name") mà ở docs/REMAINING_RISKS.md, mục "Ghim phụ thuộc bằng overrides".
#
# ⚠️ CỔNG NÀY KHÔNG BẮT ĐƯỢC VIỆC GỠ OVERRIDE. `npm audit` đọc cây ĐÃ CÀI, không đọc `overrides`.
# Gỡ dòng đó khỏi package.json mà chưa `npm install` thì ở đây vẫn xanh. Thứ bắt được là
# tests/x2-override-effect.test.js, chạy ở bước [4/13].
npm audit --omit=dev --audit-level=high >/dev/null 2>&1;             ket $? "npm audit (production)"
# §37: phụ thuộc RUNTIME phải có người dùng. `tests/ch3-npm-manifest.test.js` đã gác chiều DEV;
# chiều runtime thì chưa có gì gác. Mỗi gói thừa là bề mặt tấn công thừa + một mục nữa trong SBOM.
node scripts/ci/check-deps.mjs --check >/dev/null;                  ket $? "phụ thuộc runtime đều có người dùng (chi tiết: npm run check:deps)"

# ── [10b/13] ARTIFACT dist/ CHẠY THẬT — KHÔNG CẦN DOCKER ───────────────────
# `scripts/ci/smoke-dist.sh` trước đợt này CHỈ được gọi ở .github/workflows/ci.yml:217, tức KHÔNG
# BAO GIỜ chạy — trong khi AGENTS.md, docs/operations/DEPLOYMENT.md và docs/adr/0002 đều khai nó là
# chốt đang gác.
#
# GIỮ chứ không xoá, vì nó KHÔNG trùng [11/13]: `smoke-image.sh` không kiểm `/api/health`, không
# kiểm `/style.css` (đúng thứ vỡ khi rootDir/outDir sai — xem bảng trong DEPLOYMENT.md), không kiểm
# cổng token của `/metrics`, không kiểm `/api/auth/login` trả 401 chứ không phải 5xx, và không kiểm
# worker thoát êm khi nhận SIGTERM. Năm khẳng định đó chỉ có ở đây.
# ĐO ĐƯỢC: 4,5 giây và không cần docker — rẻ hơn [11/13] cả chục lần, nên chạy CẢ ở --nhanh.
#
# TRUYỀN env TƯỜNG MINH thay vì để thừa hưởng: file này export NODE_ENV=test cho cả lượt chạy, mà
# artifact phải được kiểm ở ĐÚNG nhánh production — JWT_SECRET / MFA_ENC_KEY / APP_BASE_URL chỉ là
# bắt buộc ở nhánh đó (src/config.ts). Giá trị là rác dùng một lần, giống hệt khối `env:` của ci.yml.
buoc "[10b/13] Artifact production dist/ chạy thật (không cần docker)"
env NODE_ENV=production PORT="${SMOKE_DIST_PORT:-3999}" \
    APP_BASE_URL="http://localhost:${SMOKE_DIST_PORT:-3999}" \
    SESSION_SECRET=smoke-session-secret-long-enough-for-the-validator \
    JWT_SECRET=smoke-jwt-secret-different-from-session-and-long-enough \
    MFA_ENC_KEY=smoke-mfa-encryption-key-for-ci-only \
    METRICS_TOKEN=smoke-metrics-token \
    bash scripts/ci/smoke-dist.sh >/dev/null 2>&1
ket $? "smoke-dist (chi tiết: bash scripts/ci/smoke-dist.sh)"

# ── [11/13] ARTIFACT ĐƯỢC TRIỂN KHAI, KHÔNG PHẢI MÃ NGUỒN ──────────────────
# Mọi bước tới [10/13] đều kiểm MÃ NGUỒN. [10b/13] là bước đầu tiên chạm vào THỨ THẬT SỰ CHẠY, và
# bước này đi xa thêm một tầng: [10b] chạy artifact trần trên máy, còn ở đây artifact nằm TRONG
# image — nơi lộ ra lớp lỗi mà chạy trần không thấy (thiếu file chưa được COPY, thiếu phông, sai
# quyền, chạy bằng root, gói dev lọt vào bản production).
# Khoảng trống đó đã nuốt những lỗi chỉ lộ ra lúc pod khởi động: Helm gọi `node src/server.js`
# (file không có trong image), `postinstall` gọi script chưa được COPY vào, fonts/*.ttf bị
# .gitignore loại nên PDF production mất dấu tiếng Việt. Cả ba đều XANH ở mọi cổng đọc mã nguồn.
#
# BỎ QUA Ở --nhanh: dựng image mất ~70 giây khi chưa có cache. Vòng lặp sửa nhanh không chịu nổi,
# mà một cổng chậm quá thì người ta ngừng chạy — lúc đó còn tệ hơn không có.
if [ "$NHANH" -eq 0 ]; then
  buoc "[11/13] Image production (dựng + chạy thật)"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    # Cùng lý do đã ghi ở [13]: nuốt output thì cổng đỏ mà không nói gì, và người đọc chỉ còn cách
    # đoán rồi chạy lại vài phút. ĐÃ TỐN THẬT: cổng này đỏ trong verify nhưng XANH khi chạy riêng
    # (EXIT=0) nhiều lượt liền, và không có cách nào biết là "máy hết RAM giết tiến trình con" hay
    # "image dựng hỏng" ngoài việc chạy lại.
    log_ds="$(mktemp)"
    bash scripts/ci/docker-smoke.sh > "$log_ds" 2>&1
    ma_ds=$?
  if [ $ma_ds -ne 0 ]; then
    printf '\033[31m  ── 25 dòng cuối của docker-smoke ──\033[0m\n'
    tail -25 "$log_ds" | sed 's/^/  /'
  fi
  rm -f "$log_ds"
    ket $ma_ds "docker-smoke (chạy riêng để xem chi tiết: bash scripts/ci/docker-smoke.sh)"
  else
    printf '  \033[33m— docker không dùng được trên máy này, bỏ qua smoke image\033[0m\n'
    BO_QUA+=("[11] smoke image — docker không chạy")
  fi
else
  buoc "[11/13] Bỏ qua smoke image (--nhanh)"
fi

# ── [12/13] GIAO DIỆN THẬT TRONG TRÌNH DUYỆT THẬT ──────────────────────────
# 187 bài vitest của web/ chạy trên jsdom với component MOUNT LẺ — không bài nào nạp bundle ĐÃ
# BUILD qua Express thật. Bước này mở Chromium, đăng nhập, mở trình soạn, GÕ vào ô đơn giá và đòi
# Thành Tiền tính đúng; rồi chốt "không lỗi console, không request hỏng" suốt lượt chạy.
# Kiểm ngược đã đo: cộng 1 đồng vào `lineAmount` (shared/quote-math.ts) thì bước này ĐỎ.
#
# Phụ thuộc [7/13] (build web) nên phải đứng SAU nó, và bỏ qua ở --nhanh vì --nhanh không build web
# → sẽ kiểm bundle của lần build trước, đúng cái bẫy mà chú thích ở [2b] nói tới.
if [ "$NHANH" -eq 0 ]; then
  buoc "[12/13] Smoke giao diện (Chromium thật)"
  if node -e 'import("playwright").then(()=>process.exit(0),()=>process.exit(1))' 2>/dev/null; then
    # Cùng lý do đã ghi ở [11] và [13]: nuốt output thì cổng đỏ mà không nói gì. ĐÃ TỐN THẬT —
    # cổng này đỏ trong verify nhưng XANH khi chạy riêng (EXIT=0), và bước này in RẤT nhiều dòng
    # khẳng định nên "chạy lại để xem" là vài phút mỗi lần.
    log_ui="$(mktemp)"
    node scripts/ci/ui-smoke.mjs > "$log_ui" 2>&1
    ma_ui=$?
    if [ $ma_ui -ne 0 ]; then
      printf '\033[31m  ── 25 dòng cuối của ui-smoke ──\033[0m\n'
      tail -25 "$log_ui" | sed 's/^/  /'
    fi
    rm -f "$log_ui"
    ket $ma_ui "ui-smoke (chạy riêng để xem chi tiết: npm run smoke:ui)"
  else
    printf '  \033[33m— gói playwright chưa cài, bỏ qua smoke giao diện (npm ci)\033[0m\n'
    BO_QUA+=("[12] smoke giao diện — thiếu playwright")
  fi
else
  buoc "[12/13] Bỏ qua smoke giao diện (--nhanh)"
fi

# ── [13/13] BỐN CỔNG BẢO MẬT ────────────────────────────────────────────────
# `.github/workflows/ci.yml` job `security` đã khai đủ gitleaks + trivy + semgrep + SBOM từ lâu,
# nhưng tài khoản GitHub không bật Actions nên nó CHƯA BAO GIỜ CHẠY. Lượt chạy thật đầu tiên
# (2026-08-27) cho ra hai lỗi im lặng: `.gitleaks.toml` viết allowlist bằng cú pháp `[[allowlists]]`
# mà gitleaks v8.21.2 BỎ QUA, và `.trivyignore.yaml` ghi ID thiếu tiền tố `AVD-` nên miễn trừ vô
# tác dụng. Cả hai đều là "repo tưởng mình có chốt".
# Mất ~25 giây khi image và cache đã có sẵn.
if [ "$NHANH" -eq 0 ]; then
  buoc "[13/13] Bảo mật (gitleaks · trivy · semgrep · SBOM)"
  # ── ĐỪNG NUỐT LÝ DO ───────────────────────────────────────────────────────
  # `>/dev/null 2>&1` làm bước này in đúng một dòng "✗ security-scan" và KHÔNG một chữ nào về
  # nguyên nhân — cùng khiếm khuyết đã phải vá ở `do_toast` phía trên. Hậu quả đã đo: cổng này đỏ
  # BA lượt verify liên tiếp trong khi `npm run scan` chạy riêng thì XANH TOÀN BỘ, và không có
  # cách nào biết đó là "trivy hết giờ vì máy đang bận" hay "có lỗ hổng thật" ngoài việc chạy lại
  # cả hai mươi phút. Giữ `/dev/null` cho ca XANH (bốn bước con in rất dài), ca ĐỎ thì in ra.
  # Không docker thì security-scan.sh tự lùi về CHỈ SBOM (bỏ gitleaks/trivy/semgrep) mà vẫn thoát 0 —
  # giữ nguyên hành vi đó cho `npm run scan` chạy riêng, nhưng ở đây ghi nhận là BỎ QUA (ops#3).
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 \
    || BO_QUA+=("[13] gitleaks/trivy/semgrep — docker không chạy, chỉ còn SBOM")
  log_bm="$(mktemp)"
  bash scripts/ci/security-scan.sh > "$log_bm" 2>&1
  ma_bm=$?
  if [ $ma_bm -ne 0 ]; then
    printf '\033[31m  ── 30 dòng cuối của npm run scan ──\033[0m\n'
    tail -30 "$log_bm" | sed 's/^/  /'
  fi
  rm -f "$log_bm"
  ket $ma_bm "security-scan (chi tiết: npm run scan)"
else
  buoc "[13/13] Bỏ qua cổng bảo mật (--nhanh)"
fi

if [ "$do" -eq 0 ]; then
  printf '\n\033[32m✅ TẤT CẢ CỔNG XANH\033[0m\n'
  # ── DẤU XANH CHO deploy.sh (audit 2026-09-22, INFRA-04; chủ repo chốt 2026-09-23: CI = verify-local)
  # GitHub Actions không dùng, nên đây là nơi DUY NHẤT nối "commit X đã qua đủ cổng" với lượt deploy
  # commit X. `deploy.sh prod` từ chối commit không có dấu (có cờ khẩn cấp), staging chỉ cảnh báo.
  # Chỉ ghi khi: chạy ĐỦ (không --nhanh — --nhanh bỏ test web, smoke image, smoke UI, quét bảo mật)
  # VÀ cây làm việc SẠCH — cổng chạy trên cây làm việc, còn deploy ship `git archive <commit>`; cây
  # bẩn thì thứ vừa kiểm KHÔNG phải thứ sẽ ship.
  # Nằm trong thư mục git chung (--git-common-dir) chứ không trong cây: không commit nhầm được, và mọi
  # worktree cùng thấy.
  # Soát chéo ops#3: bước bị BỎ QUA (docker/playwright không có) cũng là "chưa chạy đủ".
  # Soát chéo ops#5: dấu ghi cho commit LÚC BẮT ĐẦU, và chỉ khi cây sạch cả lúc đầu lẫn lúc cuối và HEAD
  # không đổi giữa lượt.
  SHA_CUOI="$(git rev-parse HEAD 2>/dev/null)"
  if [ "$NHANH" -eq 1 ]; then
    printf '  (--nhanh: KHÔNG ghi dấu xanh cho deploy.sh prod — chạy đủ npm run verify)\n'
  elif [ ${#BO_QUA[@]} -gt 0 ]; then
    printf '  \033[33mKHÔNG ghi dấu xanh — các cổng sau CHƯA CHẠY trên máy này:\033[0m\n'
    printf '  \033[33m  · %s\033[0m\n' "${BO_QUA[@]}"
    printf '  \033[33m  Bật Docker Desktop (hoặc npm ci) rồi chạy lại; thật sự khẩn thì DEPLOY_KHAN_CAP.\033[0m\n'
  elif [ -n "$BAN_DAU" ]; then
    printf '  \033[33m(cây làm việc BẨN lúc bắt đầu: KHÔNG ghi dấu xanh — thứ vừa kiểm không phải một commit; commit hết rồi chạy lại)\033[0m\n'
  elif [ -z "$SHA_DAU" ] || [ "$SHA_CUOI" != "$SHA_DAU" ]; then
    printf '  \033[33m(HEAD đổi trong lúc verify (%s → %s): KHÔNG ghi dấu xanh — chạy lại trên commit mới)\033[0m\n' "${SHA_DAU:0:9}" "${SHA_CUOI:0:9}"
  elif [ -n "$(git status --porcelain 2>/dev/null)" ]; then
    printf '  \033[33m(cây làm việc BẨN lúc kết thúc: KHÔNG ghi dấu xanh — commit hết rồi chạy lại để deploy.sh prod nhận)\033[0m\n'
  else
    SHA_XANH="$SHA_DAU"
    THU_MUC_DAU="${QUANLY_VERIFY_DIR:-$(git rev-parse --git-common-dir 2>/dev/null)/quanly-verify}"
    if mkdir -p "$THU_MUC_DAU" 2>/dev/null && \
       printf 'sha=%s\nluc=%s\nnode=%s\nmay=%s\n' "$SHA_XANH" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(node -v)" "$(hostname)" > "$THU_MUC_DAU/ok-$SHA_XANH"; then
      printf '  dấu xanh: %s (deploy.sh prod đọc dấu này)\n' "$THU_MUC_DAU/ok-$SHA_XANH"
    fi
  fi
else
  printf '\n\033[31m❌ CÓ CỔNG ĐỎ — xem các dòng ✗ ở trên\033[0m\n'
fi
exit "$do"
