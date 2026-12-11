# Thông báo nghiệp vụ (notification)

Tài liệu này là quy ước chung cho mọi service muốn gửi thông báo tới người dùng
(Identity, Tenancy, community, …) và cho client hiển thị chúng (fe, mobile).
Chat **không** đi qua luồng này: tin nhắn có lịch sử riêng và chỉ gửi push.

## 1. Luồng tổng quát

```mermaid
sequenceDiagram
    participant P as Service nguồn (Identity/Tenancy/...)
    participant MQ as RabbitMQ (topic exchange)
    participant C as community-service
    participant W as fe / mobile

    P->>P: Use case đổi dữ liệu + ghi outbox "notification.requested" (cùng transaction)
    P-->>MQ: Outbox relay publish (sau commit)
    MQ-->>C: Queue community.notification
    C->>C: Validate payload, inbox dedup, lưu 1 bản ghi / người nhận
    C-->>W: Socket "notification created" (best-effort)
    C-->>W: Push FCM theo notification_preferences (best-effort)
    W->>C: GET /notifications (lịch sử, cursor pagination)
```

- Bảng `notifications` là **nguồn sự thật** và là lịch sử thông báo; không có job xóa định kỳ.
  Socket/push gửi thất bại chỉ ghi log, người dùng vẫn thấy thông báo khi mở danh sách.
- Inbox (`processed_events`) và unique index `(sourceService, eventId, recipientUserId)`
  đảm bảo một event bị giao lặp chỉ tạo bản ghi một lần.

## 2. Payload `notification.requested`

Routing key và `eventType` đều là `notification.requested`. Validator:
`src/modules/notification/presentation/messaging/notification-requested.integration-event.ts`.

```json
{
  "sourceService": "tenancy-service",
  "recipientUserIds": ["<uuid>", "<uuid>"],
  "notification": {
    "type": "system",
    "title": "BUILDING_APPROVED_TITLE",
    "body": "BUILDING_APPROVED_BODY",
    "deepLink": "/buildings/<buildingId>",
    "data": {
      "messageKey": "building.approved",
      "buildingId": "<buildingId>",
      "buildingName": "Sunrise",
      "note": null
    }
  }
}
```

| Trường | Bắt buộc | Quy ước |
|---|---|---|
| `sourceService` | có | Tên service nguồn, ≤ 100 ký tự (`identity`, `tenancy-service`, `community-service`, `payment-service`). |
| `recipientUserIds` | có | UUID người nhận, ≥ 1. Thông thường không gửi cho chính người thực hiện; Payment vẫn gửi landlord theo P14-D110/D111, kể cả khi landlord là người ghi thu/điều chỉnh/hoàn. |
| `notification.type` | có | Một trong `invoice`, `issue`, `system`. Quyết định nhóm cài đặt push (`notification_preferences`). Không thêm type mới khi chưa có quyết định PM. |
| `notification.title` | có | ≤ 255 ký tự. Mã hằng số khai báo trong class constant của service nguồn (mẫu: `UserNotificationCodeConstant`, `ContractNotificationCodeConstant`), không viết câu hiển thị trong BE. Client dịch theo `messageKey`. |
| `notification.body` | có | ≤ 2000 ký tự, như `title`. |
| `notification.deepLink` | không | Đường dẫn **path** của web (không kèm origin), dùng làm dự phòng. Fe ưu tiên tự tính route từ `messageKey` + `data` theo vai trò (mục 4). |
| `notification.data.messageKey` | **có theo quy ước** | Khóa nội dung, dạng `<aggregate>.<hành động>` viết thường, ví dụ `building.approved`, `contract.member_left`. Community chỉ log warning nếu thiếu (chưa chặn). |
| `notification.data.*` | tùy `messageKey` | **Ảnh chụp đủ tham số để hiển thị lại sau này** (tên tòa, tên phòng, kỳ hóa đơn, lý do…) và các id cần để mở trang. Không dựa vào việc tra lại dữ liệu lúc hiển thị vì lịch sử có thể được xem sau nhiều tháng. |

## 3. Quy tắc cho service nguồn

1. Ghi event vào **outbox trong cùng transaction** với thay đổi nghiệp vụ (giống các domain event khác).
2. Mỗi lần gửi là một event mới có `id` riêng; không tái dùng `id` giữa hai lần thông báo khác nhau.
3. Tự xác định người nhận trong service nguồn (service đó sở hữu dữ liệu). Community chỉ lọc thêm
   cho `issue.*` (bỏ người không còn thuộc hợp đồng).
4. Không đưa dữ liệu nhạy cảm (số tài khoản, token, số điện thoại đầy đủ) vào `title`, `body`, `data`.

## 4. Hiển thị phía client

Locked recipients may read and mark their own notifications and read their notification preferences. Connections with a `status=locked` token join only the notification Socket room, not the regular user or conversation rooms. Tokens issued before the lock can retain `status=active` for up to 15 minutes. Other business actions, including updating notification preferences, remain blocked for locked-status tokens (P12-D99).

- **fe**: registry `src/features/notifications/utils/notification-registry.ts` ánh xạ
  `messageKey → { i18n title/body, tham số, route theo vai trò }`. `messageKey` chưa có trong
  registry thì hiển thị `title`/`body` như server gửi.
  Thứ tự chọn trang khi bấm: route của registry → `deepLink` (cùng origin) → `/notifications`.
- **mobile**: dịch `messageKey` và tham số snapshot thuộc task tích hợp Chat contacts/Android FCM này. Backend vẫn lưu mã `title`/`body`; client chịu trách nhiệm dịch và tạo local notification từ data-only, kể cả khi app ở background.

## 5. Danh sách `messageKey`

| `messageKey` | Service nguồn | `type` | Người nhận | `data` (ngoài `messageKey`) | Trạng thái |
|---|---|---|---|---|---|
| `issue.created` / `issue.updated` / `issue.cancelled` | community-service | `issue` | Landlord + thành viên hợp đồng (trừ người thao tác) | `issueId`, `contractId` | Đã có |
| `match_request.created` / `.accepted` / `.rejected` / `.withdrawn` | tenancy-service (community dựng nội dung) | `system` | Bên còn lại | `matchRequestId`, `actorUserId`, `actorDisplayName`, `status` | Đã có |
| `invoice.issued` | tenancy-service | `invoice` | Tenant của hợp đồng | `invoiceId`, `contractId`, `period` | Đã có `messageKey` trong InvoiceNotificationRequestedEvent; trừ landlord thao tác |
| `user.locked` / `user.unlocked` | identity | `system` | Người bị khóa / mở khóa | `userId`, `status`, `eventType`, `lockedAt` | Đã có (P12-02) |
| `contract.suspended`, `contract.lock_decision_required`, `contract.restored`, `contract.terminated_by_lock` | tenancy-service | `system` | Theo luồng khóa landlord | `contractId`, … | Đã bị P13-D101 thay thế; không còn producer hiện hành, chỉ giữ lịch sử cũ |
| `building.approved` / `building.rejected` | tenancy-service | `system` | Landlord của tòa | `buildingId`, `buildingName`, `note` | Đã có |
| `building.pending_review` | tenancy-service | `system` | Admin | `buildingId`, `buildingName`, `landlordName` | Đã có (P12-05) |
| `invoice.voided` | tenancy-service | `invoice` | Tenant của hợp đồng | `invoiceId`, `period`, `reason` | Đã có |
| `payment.received` | payment-service | `invoice` | Landlord + tenant có account | `invoiceId`, `amount` (chuỗi số nguyên VND dương) | Producer P14-08b; kiểm consumer tại P14-08d |
| `payment.refunded` | payment-service | `invoice` | Landlord + tenant có account | `invoiceId`, `amount` (chuỗi số nguyên VND dương đã hoàn) | Producer P14-08e; kiểm consumer tại P14-08d |
| `payment.adjusted` | payment-service | `invoice` | Landlord + tenant có account | `invoiceId`, `delta` (chuỗi số nguyên VND có dấu, khác 0) | Producer P14-08f; kiểm consumer tại P14-08d |
| `contract.activated`, `contract.checked_out` | tenancy-service | `system` | Tenant và thành viên hợp đồng | `contractId`, `contractCode`, `roomName`, `buildingName`, … | Đã có, trừ landlord thao tác |
| `contract.member_added`, `contract.member_linked`, `contract.member_left` | tenancy-service | `system` | Theo từng sự kiện | `contractId`, `contractCode`, `memberName`, … | Đã có, lọc actor ở producer; auto-link gửi landlord của hợp đồng |

Khi thêm hoặc đổi một `messageKey`, cập nhật bảng này trong cùng PR.

### Payment snapshots (P14-08d)

Ba event Payment dùng subscriber chung và queue `community.notification`; không cần consumer, type hoặc kênh push mới. Community giữ nguyên `title`, `body`, `deepLink` và `data` của producer. Producer Payment cung cấp fallback tiếng Anh từ `PaymentNotificationConstant`; client dịch theo `messageKey` nếu đã đăng ký. Translation registry của Web/Mobile thuộc repo client, không phải mapper dịch tại Community.

Deep link của cả ba event là `/invoices/{invoiceId}`. `payment.adjusted` dùng `data.delta`, giữ dấu âm/dương; không đổi sang trị tuyệt đối hoặc gộp với `amount`. Contract P14-02 cũ liệt kê chung `amount`; các fixture P14-08f đã merge và task P14-08f xác định `delta` cho điều chỉnh. Community lưu `data` nguyên dạng, không đổi schema HTTP.

Producer chỉ gửi account IDs đã liên kết. Tenant không có account không xuất hiện trong `recipientUserIds`, nhưng landlord vẫn nhận; mảng người nhận rỗng là envelope không hợp lệ. Community không tra lại Tenancy để lọc snapshot Payment, nên event đến trễ vẫn được lưu. Receipt, adjustment và refund khác nhau có event UUID riêng; redelivery giữ nguyên UUID.

Lỗi ghi inbox/notification được ném ra, rollback cùng transaction và đi vào cơ chế retry của RabbitMQ. Socket/FCM chỉ chạy sau commit và là best-effort; mất push không làm mất bản ghi trong lịch sử. Fixture và biên bản P14-08d: `test/fixtures/payment-notifications/` và [p14-08d-verification.md](p14-08d-verification.md). Kết quả consumer/PostgreSQL không thay thế kiểm thử transport RabbitMQ.

## 6. Checklist thêm một thông báo mới

- [ ] Service nguồn: event `notification.requested` theo mục 2, ghi outbox cùng transaction.
- [ ] Unit test payload: có `messageKey`, đủ tham số, `title`/`body` lấy từ class constant, đúng người nhận.
- [ ] fe: thêm mục vào registry + key i18n `vi`/`en` trong `notifications.json`.
- [ ] Cập nhật bảng mục 5 của tài liệu này.
- [ ] Chạy tay: thao tác → có bản ghi trong `notifications` → toast trên web → bấm mở đúng trang
      → F5 lại `/notifications` vẫn hiển thị đúng cả `vi` và `en`.

## 7. Android FCM HTTP v1 (data-only)

Đường gửi hiện có sử dụng OAuth service account và `projects/{projectId}/messages:send`.
Mỗi message chỉ có `token`, `android: { "priority": "high" }`, `data`; **không có** khối `notification`.
Client phải tạo thông báo hiển thị từ data và quản lý channel/quyền Android.

Payload nghiệp vụ (mọi giá trị bên trong `data` đều là chuỗi):

```json
{
  "message": {
    "token": "<device-token>",
    "android": { "priority": "high" },
    "data": {
      "notificationId": "<notifications.id>",
      "type": "invoice",
      "title": "INVOICE_ISSUED_TITLE",
      "body": "INVOICE_ISSUED_BODY",
      "messageKey": "invoice.issued",
      "deepLink": "/invoices/<invoiceId>",
      "invoiceId": "<invoiceId>",
      "contractId": "<contractId>",
      "period": "2026-12"
    }
  }
}
```

- `notificationId`, `type` (`invoice|issue|system`), `title`, `body` bắt buộc; title/body đúng mã đã lưu inbox.
  `messageKey` lấy từ data của producer hiện hành. Event cũ thiếu key vẫn chỉ warning, không bị từ chối.
- `notification.data` được trải phẳng: object/array dùng JSON.stringify, số/boolean thành chuỗi;
  bỏ khóa null/undefined. Client parse JSON cho các tham số phức tạp.
- Dữ liệu mở rộng không ghi đè `notificationId`, `type`, `title`, `body`, `deepLink` của inbox.
  Khi inbox không có deepLink, extension cũng không được chèn deepLink giả.
- Giữ lọc reserved keys `from`, `notification`, `message_type`, `collapse_key` và prefix `google`, `gcm`.
- Danh mục push: invoice→invoice, issue→issue, system→**system**, chat→chat.
  System **vẫn tôn trọng pushEnabled của category system**; thiếu preference mặc định enabled.
  Tắt push không xóa/ẩn inbox hoặc ngăn Socket sync.
- Recipients do producer xác định, trừ actor ở issue, matching, invoice và contract lifecycle/member hiện hành.
  Không suy actor từ title/body ở delivery. Account lock/unlock gửi người bị tác động; auto-link gửi landlord khi tenant được liên kết.
- Lưu notifications và dedup event trong transaction; chỉ gửi Socket/push sau commit. Lỗi FCM không rollback inbox,
  không retry push qua event đã dedup. Best-effort không bảo đảm mọi push đến thiết bị.
- Thu hồi device khi Google trả `UNREGISTERED`, hoặc `INVALID_ARGUMENT` có field violation `message.token`.
  `INVALID_ARGUMENT` chung/payload, OAuth/config, permission, network/timeout không được thu hồi token.
- Log device ID và chặng/status HTTP đã kiểm soát; không log token, private key, OAuth access token hoặc raw provider error.

Chat có lịch sử riêng, **không tạo notifications inbox**, không bắt buộc notificationId/messageKey nghiệp vụ:

```json
{
  "message": {
    "token": "<device-token>",
    "android": { "priority": "high" },
    "data": {
      "title": "Tên người gửi",
      "body": "Nội dung xem trước",
      "messageId": "<messageId>",
      "conversationId": "<conversationId>",
      "senderName": "Tên người gửi",
      "preview": "Nội dung xem trước",
      "deepLink": "/conversations/<conversationId>"
    }
  }
}
```

Giữ messageId để chống trùng Socket/FCM và conversationId để mở hội thoại. Ảnh/video/file có preview biểu tượng;
bot reminder có thêm `messageCode`, `messageParameters` (JSON). Sender không nhận push của chính mình;
chỉ active user members nhận chat push. Retry cùng clientMessageId trả message cũ, không gửi push lại.

## 8. Bàn giao deploy và mobile

- Deploy Community/Tenancy với `GET /internal/chat-contacts/users/:userId` trước khi bật Identity contacts.
  Hai endpoint chỉ dùng X-Service-Token nội bộ và trả toàn bộ ID, không public qua Gateway.
- Identity cần `COMMUNITY_SERVICE_URL`, `TENANCY_SERVICE_URL`; các service cần SERVICE_TOKEN thống nhất,
  kết nối nội bộ và database/migrations hiện hành. Không có migration mới trong task này.
- Community cần FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY đúng service account có quyền gửi FCM HTTP v1.
  Không lưu service-account JSON trong repo. Credential phải được cấu hình qua cơ chế triển khai hiện có.
- Mobile gọi `GET /api/v1/users/contacts?q=&pageNo=1&pageSize=20`; q trống chỉ có người liên quan,
  q tên/email tìm toàn hệ thống, ưu tiên người liên quan. Item: id/name/avatarUrl; envelope như directory.
- Xóa fallback directory cho màn contacts, dữ liệu contacts giả, fallback thành danh bạ rỗng khi peer lỗi,
  và giả định push phải có khối notification/nested data. Hiển thị lỗi/retry khi backend trả SERVICE_UNAVAILABLE.
- Mobile dịch messageKey trong task này; không đổi mã title/body ở backend. Parse data object/array từ JSON strings.
  Với event lịch sử thiếu messageKey, dùng chính sách nội dung dự phòng có kiểm soát và vẫn mở inbox được.
- Business dedup theo notificationId, chat theo messageId; một thông báo hiển thị khi cùng sự kiện tới Socket và FCM.
  Điều hướng nghiệp vụ theo messageKey + ID và vai trò, deepLink dự phòng; chat mở conversationId.
- Thử Android thật: foreground/background/process killed, quyền notification/channel, đổi token/logout-login,
  chat direct/group/retry cùng clientMessageId, invoice/issue/system, preference on/off từng category,
  actor không nhận push, token hết hiệu lực, lỗi network/config không thu hồi nhầm, inbox còn nguyên khi push lỗi.
  Dùng network/service logs an toàn để xác nhận payload và delivery; test mock không chứng minh Android đã nhận push.
- Đề xuất tracker ngoài phạm vi: tách trạng thái backend triển khai xong, deploy cấu hình, mobile xóa fallback/dịch messageKey,
  và nghiệm thu Android thật. Không đánh dấu task tổng đã nghiệm thu chỉ từ test/build backend.
