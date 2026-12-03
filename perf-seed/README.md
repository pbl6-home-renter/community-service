# Perf seed riêng cho community-service

Bộ này thực thi yêu cầu seed dữ liệu performance test, không chạy bài performance test. Seeder chỉ ghi database của service này bằng SQL parameterized, không UPDATE/DELETE/TRUNCATE, không tạo event/outbox và không gọi API tạo building.

## Vị trí và phạm vi

Các perf seeder ở đúng module sở hữu:

- `src/modules/conversation/infrastructure/seeds/perf-dataset-create.seeder.ts` (điều phối runner gốc)
- `src/modules/conversation-member/infrastructure/seeds/conversation-member-create-perf.seeder.ts`
- `src/modules/conversation/infrastructure/seeds/conversation-create-perf.seeder.ts`
- `src/modules/issue-report/infrastructure/seeds/issue-report-create-perf.seeder.ts`
- `src/modules/message/infrastructure/seeds/message-create-perf.seeder.ts`
- `src/modules/notification/infrastructure/seeds/notification-create-perf.seeder.ts`

CLI và helper thuần hạ tầng ở `src/config/perf-seed/`. CLI chỉ chỉ định các perf seeder trong registry, theo thứ tự phụ thuộc; không chạy admin seeder hoặc contract-template seeder mặc định. Các bảng được phép ghi: `conversations`, `conversation_members`, `messages`, `notifications`, `issue_reports`. Nếu một seeder gọi bảng ngoài danh sách này, runner dừng.

`package.json`, `seed:run` hiện có và `src/shared/` được giữ nguyên. Opt-in bằng `-d src/config/perf-seed/perf-seed.data-source.cjs`: DataSource này chỉ chọn `PerfDatasetCreateSeeder`, tắt seed tracking và không chạy seed mẫu. Seeder điều phối ở module sở hữu, gọi các perf seeder trong registry theo thứ tự. Khi chạy glob mặc định, seeder điều phối trả về ngay nếu không có marker DataSource perf; các seeder bảng cũng không làm gì nếu không có session WeakMap. Chỉ đặt `PERF_SEED_MODE` không tự bật perf trên DataSource mặc định. Không khởi động Nest application, RabbitMQ consumer, email hay FCM. DataSource perf có entities/subscribers/migrations rỗng, synchronize/migrationsRun/dropSchema tắt; raw SQL không chạy entity hook.

## Lệnh chạy

Lệnh seed bằng runner gốc, chạy từ thư mục service:

```bash
npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
```

Mặc định chạy `apply`; dùng `PERF_SEED_MODE=verify` để chỉ kiểm tra dữ liệu đã có. Tham số `-d` phía sau ghi đè DataSource mặc định trong script gốc mà không sửa `package.json`. Chạy bare `npm run seed:run` giữ hành vi seed mặc định của repo và không bật perf.

Cần Node >=24.18 và dependency sẵn có trong repo. Config private mặc định `.perf-seed-private/config.json`; muốn chọn file khác thì đặt `PERF_SEED_CONFIG=/duong-dan/config.json`. `package.json` được giữ nguyên nội dung ban đầu; dùng script `seed:run` hiện có.

```bash
PERF_SEED_MODE=plan npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=check-opt-in npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=dry-run npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=apply npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=verify npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=reconcile npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
```

`plan`: kiểm tra bộ dữ liệu tất định trong bộ nhớ, không DB. `dry-run`: chỉ SELECT, không INSERT rồi rollback; đọc schema/migrations/constraints/indexes/trigger/rule thực tế, kiểm tra enum/kiểu/NULL/độ dài/CHECK, ID, email, phone và khóa tự nhiên. Chỉ `apply` có đường thực thi INSERT. `verify` so từng cột của từng hàng seed với specification sau khi PostgreSQL ép kiểu, kiểm tra không thiếu/thừa và ghi SQL proof. `reconcile` kiểm tra proof của cả ba service, cùng manifest và digest tham chiếu; thiếu proof thì không đạt.

Thực hiện tuần tự trên cùng môi trường đã xác nhận:

```bash
cd /home/minhkhai/workspace/pbl6-home-renter/Identity-Service
PERF_SEED_MODE=dry-run npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=apply npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
cd /home/minhkhai/workspace/pbl6-home-renter/Tenancy-Service
PERF_SEED_MODE=dry-run npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=apply npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
cd /home/minhkhai/workspace/pbl6-home-renter/community-service
PERF_SEED_MODE=dry-run npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=apply npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=reconcile npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
PERF_SEED_MODE=api-check npm run seed:run -- -d src/config/perf-seed/perf-seed.data-source.cjs
```

Sau khi Community INSERT và đối soát SQL xong, `apply` tự chạy 15 dòng kiểm tra API. Lệnh `api-check` dùng để kiểm tra lại, không cần chạy lần nữa nếu nghiệm thu tự động đã hoàn tất. Khi seed chưa đủ, `api-check` vẫn đo public buildings/province/30 wards/rooms nhưng không login hàng loạt. Nó tạo báo cáo cho đủ 15 dòng với PASS/FAIL/NOT_RUN/INCOMPLETE rõ ràng. Tổng API giữ nguyên kỳ vọng; có dữ liệu cũ làm tổng lớn hơn thì FAIL, không tự coi tổng riêng seed là tổng API.

Nếu SQL đạt nhưng chưa kiểm tra API, trạng thái là `SEEDED_SQL_VERIFIED_API_PENDING`. Chỉ Community có thể báo `FINISHED` sau khi SQL và toàn bộ API đạt. API không đạt thì `ACCEPTANCE_INCOMPLETE`/`API_INCOMPLETE`. Adapter ném lỗi khi runner perf không thành công để `seed:run` trả mã khác 0; phiên bản typeorm-extension hiện tại trả code 2 cho lỗi thực thi, không báo thành công giả. Lỗi hoặc điều kiện INSERT thiếu thì `BLOCKED_OR_FAILED`. `PREFLIGHT_BLOCKED` nghĩa kiểm tra chỉ đọc đã xong nhưng giám sát chưa đủ; không có dữ liệu được INSERT.

## Cấu hình và bí mật

Xem `config.example.json`. File cấu hình thực nằm ở `.perf-seed-private/config.json`, được Git ignore. CLI chỉ đọc DATABASE_URL của chính service từ environment hoặc `.env` local. So fingerprint SHA256 của `host|port|username|database-path` với đích người vận hành đã xác nhận; không ghi URL, password, hash hoặc token vào báo cáo.

Ba manifest ở `perf-seed/manifest.json` phải giống byte và cùng namespace UUID v5, anchor, API base, 10 tỉnh và 30 phường. Mã lấy trực tiếp administrative-units của API đích; lưu tên province/ward trong building vì code lọc API so tên. `seedId(kind, ...keys)` tính SHA1(namespace bytes + khóa nối bằng `:`), đặt version/variant UUID v5. Ví dụ: `users:tenant:1`, `users:landlord:1`, `buildings:0`, `rooms:0:1`, `contracts:active:1`, `conversations:contract:1`. Cùng khóa có cùng ID ở cả ba service. Không đổi manifest/anchor sau khi đã ghi dữ liệu.

Mỗi service giữ bản specification độc lập, không import code hoặc đọc thư mục service khác lúc chạy. `runDirectory` chung là thư mục **artifact private bên ngoài workspace**, ví dụ `/home/minhkhai/.local/state/rentify-perf-seed/v1`; chứa proof JSON, manifest digest, khóa runner, journal, thời điểm commit và trạng thái RAM. Đây là kết quả trao đổi giữa CLI, không phải bộ seed chung hoặc phụ thuộc code ở repo khác. Khi chuyển máy, bàn giao artifact private bằng công cụ được cấp quyền và giữ quyền hạn chế. Không đưa vào Git.

Identity tạo mật khẩu chung tại `passwordFile` và hash tại `passwordHashFile`, quyền 0600, thư mục 0700. Dùng BcryptPasswordHasher hiện tại của Identity (bcrypt cost 10), kiểm tra quy tắc mật khẩu và cặp password/hash. Tenancy/Community không cần hash để seed. Chỉ `api-check` đọc password để login; token chỉ ở bộ nhớ. Không tự nhắn Thu Phuong. Mật khẩu bàn giao hiện có tại `/home/minhkhai/.local/state/rentify-perf-seed/v1/common-password.txt`, quyền 0600; xem kết quả đặt lại mật khẩu bên dưới.

## R1–R3 và chạy lại

- Không tạo push device, invoice, email delivery hoặc outbox. Notification loại invoice chỉ là thông báo. Tài khoản `active` biểu diễn trạng thái đã xác minh theo schema hiện tại; phòng `available` là trạng thái public, không tự thêm cột `emailVerified` hoặc `ready`.
- Kiểm tra custom DB trigger/rule trước ghi và trong transaction INSERT; phát hiện thì dừng, không disable. Đếm seed-related outbox mỗi service và perf push device/email delivery tại Community. Kiểm tra log email/FCM còn phải có nguồn thực; thiếu log ghi NOT_RUN, không PASS.
- Mỗi transaction INSERT tối đa 50 hàng, tính cả bảng phụ, nghỉ >=5 giây từ commit trước (kể cả khi chuyển service/chạy lại). Không có ON CONFLICT DO NOTHING. Hàng cũ chỉ bỏ qua nếu tất cả trường được seed khớp; khóa tự nhiên trùng hoặc perf-owned ID ngoài manifest làm dừng trước ghi.
- Trước từng lô phải kiểm tra mọi queue/vhost gồm ready + unacked và DLQ về 0. RabbitMQ management cần quyền đọc toàn bộ inventory; inventory queue so với overview. Thiếu counter, queue lỗi hoặc thiếu quyền làm dừng.
- RAM >85% ghi trạng thái chờ ra `ram-state.json`; phải có mẫu mới mọi container <70% mới tiếp tục. Trạng thái giữ qua restart/chuyển service, kể cả khi nguồn RAM của host khác đang lỗi. Không lấy RAM laptop thay container production.
- Chỉ có dữ liệu giả, số điện thoại duy nhất 0900000001..0900000115, không CCCD/thông tin ngân hàng thật.

Các hàng đã commit còn nguyên nếu lỗi; chạy lại cùng manifest chỉ INSERT phần thiếu. File runner lock chặn hai CLI cùng runDirectory và advisory transaction lock DB chặn hai lô ghi đồng thời, tương thích Supabase transaction pooler. Không xóa lock/trạng thái RAM khi tiến trình đang chạy hoặc để né R2. Journal có thể thiếu commit cuối nếu crash ngay sau DB commit trước khi ghi file; đối chiếu DB là nguồn sự thật.

Tenancy `apply` yêu cầu Identity SQL proof; Community yêu cầu Identity + Tenancy. Các proof phải cùng spec digest, user-reference digest, tenancy-reference digest và có completeSQL=true. Không phát event để đồng bộ. Sau cùng `reconcile` kiểm tra cả ba proof; đối chiếu từng cột đã bảo đảm snapshot/projection/member cùng nguồn dữ liệu.

## Nguồn giám sát

`rabbitmq` trong config trỏ đến management URL và file env credential có sẵn; không cần SSH. `memoryHosts` có edge/internal, inventory tên container thực và mảng argv gọi adapter của công cụ giám sát hiện có. Adapter trả JSON:

```json
{"host":"edge","complete":true,"observedAt":"<ISO hiện tại>","containers":[{"name":"<tên thực>","running":true,"memoryPercent":42.5}]}
```

Mẫu không quá 30 giây; complete phải là toàn bộ container chạy trên host. Helper `src/config/perf-seed/perf-seed-memory.cli.ts` dùng docker ps + docker stats và đối chiếu inventory; chạy trên **host triển khai thật** qua transport đã được cấp quyền, ví dụ `node dist/config/perf-seed/perf-seed-memory.cli.js edge`. Không mặc định SSH, không đổi quyền hoặc cấu hình server.

`deliveryLogCommand` nhận environment `PERF_SEED_LOG_FROM`/`PERF_SEED_LOG_TO`, đọc log email/FCM thực đủ khung thời gian bắt đầu seed đến hết kiểm tra. Trả:

```json
{"from":"<PERF_SEED_LOG_FROM>","to":"<PERF_SEED_LOG_TO>","complete":true,"emailSent":0,"fcmSent":0}
```

Không dùng JSON mẫu như bằng chứng thật. Adapter không đầy đủ hoặc phát hiện gửi thì nghiệm thu không đạt. Nguồn log không thay đổi cấu hình gửi của người dùng cũ.

## Báo cáo và kiểm tra

`reports/plan-latest.json` kiểm tra specification; `reports/check-opt-in-latest.json` kiểm tra default-off; `reports/dry-run-latest.json` là số DB ban đầu, seed có sẵn khớp, số dự kiến thiếu, số INSERT và kết quả R2. `reports/verify-latest.json`/`apply-progress.json` ghi số seed thực cuối, so sánh từng hàng và digest sau xác minh. Schema đầy đủ ở `.perf-seed-private/schema-latest.json`; không log dữ liệu cá nhân cũ. `reports/api-check-latest.json` chứa đủ 15 tiêu chí khi chạy api-check; Community apply cũng ghi chúng trong apply-latest.json. Đọc riêng số thuộc seed và totalItems cả dữ liệu cũ.

`planValidate` kiểm tra từng landlord/tenant/building/conversation: phân bổ địa lý và sở hữu, 24/4 phòng, active room/contract, lịch sử, member/projection/snapshot, profile vacancy, chat contexts/sequence/sender, unread từng loại, baseline và tăng chỉ số, issue references/category/urgency. SQL so từng cột trong DB với kế hoạch đã qua validator, không nghiệm thu bằng COUNT tổng.

750 meter readings dùng 5 phòng active/landlord × 5 kỳ × 2 loại; bốn phòng 06..10, phòng thứ năm 07..11 để có đủ phạm vi 06..11, mỗi phòng/loại đúng một baseline. Tất cả 1.400 phòng còn lại available, các tòa approved, hợp đồng lịch sử ở phòng khác, maxOccupancy=3 giúp 100 roommate profiles discoverable (API local loại người gọi nên dự kiến 99).

Build/lint bằng `npm run build`, `npm run lint`; format chỉ các file mới. Không thêm migration, sửa src/shared hoặc cài dependency mới. Các kiểm tra fixture RAM chỉ kiểm tra logic offline, không dùng làm nguồn giám sát cho INSERT.

## Trạng thái bàn giao lần này

**Đã seed đủ cả ba database, đối soát SQL thành công và đặt lại mật khẩu chung theo yêu cầu người dùng. Chưa hoàn tất toàn bộ nghiệm thu API.** `reconcile` trả `CROSS_SERVICE_SQL_VERIFIED`. Số bên dưới chỉ thuộc manifest seed; dữ liệu cũ được giữ nguyên.

| Dữ liệu | Yêu cầu | Thực tế SQL |
|---|---:|---:|
| Tài khoản perf | 115 | 115 |
| Tòa nhà | 300 | 300 |
| Phòng | 1500 | 1500 |
| Hợp đồng (tổng / active) | 120 / 100 | 120 / 100 |
| Hồ sơ ở ghép | 100 | 100 |
| Hội thoại | 215 | 215 |
| Tin nhắn | 21500 | 21500 |
| Thông báo | 5000 | 5000 |
| Chỉ số điện nước | 750 | 750 |
| Sự cố | 300 | 300 |

Ngoài 29.900 bản ghi chính có 750 bản ghi phụ cần thiết: 15 landlord profiles, 100 tenant projections, 120 contract members, 515 conversation members; tổng cộng 30.650 bản ghi mới. Hợp đồng đếm SQL thực tế: 100 active, 10 draft, 5 expired, 5 terminated. Các bảng được đếm theo ID manifest và so từng trường với kế hoạch đã kiểm tra bất biến; không chỉ so tổng.

Báo cáo thực thi của service này: `reports/apply-latest.json`. Báo cáo tổng hợp: `reports/handoff.json`. Community đã tiếp tục an toàn qua các lần ngắt; số `insertedThisRun` chỉ là lần apply cuối, không phải toàn bộ số đã seed.

API công khai sau seed: 319 tòa = 300 seed + 19 cũ; Đà Nẵng 125 = 120 seed + 5 cũ; 1.406 phòng công khai = 1.400 seed + 6 cũ. Đã kiểm tra cả 30 phường, một số có dữ liệu cũ làm tổng lớn hơn 10. Vì giữ nguyên kỳ vọng nghiệm thu, dòng 2–4 ghi FAIL, không đổi số lượng seed hoặc xóa dữ liệu cũ. Báo cáo API hiện tại ở `community-service/perf-seed/reports/api-check-latest.json`, được trích từ kiểm tra tự động trong apply, không phải một lượt gọi API mới.

Người dùng đã cho phép và yêu cầu đặt lại mật khẩu chung cho toàn bộ tài khoản vừa seed. Đã UPDATE riêng `users.password` của đúng 115 tài khoản perf (100 tenant, 15 landlord), theo ba lô 50/50/15 và nghỉ ít nhất 5 giây. Bcrypt xác minh 115/115 mật khẩu; các trường khác và 41 tài khoản cũ giữ nguyên. Hai lần đăng nhập đại diện tenant/landlord đều trả HTTP 200. Mật khẩu được lưu bền vững ở `/home/minhkhai/.local/state/rentify-perf-seed/v1/common-password.txt`, quyền 0600; không ghi giá trị mật khẩu, hash hoặc token vào repository. Xem `Identity-Service/perf-seed/reports/password-reset-latest.json` và `password-login-check-latest.json`. Bộ nghiệm thu đầy đủ 115 login và các API cần token chưa được chạy lại; báo cáo API tự động cũ là lịch sử trước reset.

SQL xác nhận seed outbox, perf push devices và email deliveries đều 0. Chưa có nguồn log gửi email/FCM đầy đủ nên dòng 14 còn NOT_RUN. Queue/RAM được miễn theo xác nhận người dùng, dòng 15 là WAIVED; vẫn giữ batch tối đa 50, nghỉ ít nhất 5 giây. Các tiến trình seed đã kết thúc. Mã nguồn và báo cáo được bàn giao qua nhánh `feat/perf-test-seed` của từng repo; mật khẩu nằm trong file private và đã gửi trực tiếp cho người yêu cầu trong chat.

## Điều chỉnh theo xác nhận mới của người dùng

Ngày 03/12/2026, người dùng xác nhận bỏ **riêng giám sát queue/RAM** cho lần seed này. Xem `monitoring-waiver.json`. Cấu hình private ghi nhận xác nhận, gắn với digest manifest hiện tại; mặc định các lần chạy không có xác nhận này vẫn yêu cầu đầy đủ R2.

Trong lần này, report ghi `WAIVED_NOT_CHECKED` cho queue/RAM và `WAIVED` cho nghiệm thu số 15, không ghi số liệu giám sát giả hoặc PASS. Giữ nguyên INSERT-only, lô <=50 hàng, nghỉ >=5 giây, R1/R3, kiểm tra trigger/outbox/push/email, đối soát SQL và API. Thiếu log email/FCM vẫn được báo riêng tại dòng 14.

Ngoại lệ đã được người dùng cho phép sau seed: đặt lại riêng `users.password` của đúng 115 tài khoản perf; các quy tắc INSERT-only khác không thay đổi.
