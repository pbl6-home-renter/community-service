# P14-08d — Community payment notification verification

Date: 2026-12-11. Branch: `feature/p14-08d-community-payment-notifications`.

Consumer/database verification is complete and ready for review. Live RabbitMQ transport verification remains pending because the configured broker is unreachable. The user explicitly authorized proceeding with this limitation recorded.

## Implementation

The existing `NotificationRequestedSubscriber`, inbox repository and notification transaction already support the merged Payment producers. No production consumer/mapper change, new queue, schema migration or HTTP/OpenAPI change was necessary. This task adds producer snapshots, a PostgreSQL integration runner and regression coverage, and documents the payment message keys and actor-recipient exception.

The fixtures were exported from Payment-Service `dd39f0d`, including merged PRs [#20](https://github.com/pbl6-home-renter/payment-service/pull/20), [#22](https://github.com/pbl6-home-renter/payment-service/pull/22) and [#23](https://github.com/pbl6-home-renter/payment-service/pull/23). Revert PR #24 closed without merging. The fixture provenance is recorded in [test/fixtures/payment-notifications/README.md](../test/fixtures/payment-notifications/README.md); tests import JSON snapshots, not another service's code.

| Snapshot | Key | Preserved value |
| --- | --- | --- |
| Received payment | `payment.received` | `amount: "1250000"` |
| Excess refund | `payment.refunded` | `amount: "100000"` |
| Increased manual receipt | `payment.adjusted` | `delta: "200000"` |
| Decreased manual receipt | `payment.adjusted` | `delta: "-100000"` |

All use `sourceService: payment-service`, notification type `invoice`, distinct event UUIDs and `/invoices/{invoiceId}`. Community preserves the signed decimal strings and producer title/body/data snapshots. It does not translate client text or re-query Tenancy for late Payment events. Landlord remains a recipient even when the landlord performed the operation (P14-D110/D111).

## Results

| Check | Result |
| --- | --- |
| `npm run build` | Passed |
| `npm run lint` | Passed |
| Unit TypeScript check | Passed |
| Integration TypeScript check | Passed |
| Unit regression suite | 34 suites / 147 tests passed |
| PostgreSQL integration suite | 1 suite / 27 tests passed |
| RabbitMQ TCP connection | Timed out after approximately 3 seconds |
| AMQP delivery, broker retry/redelivery | Not run; pending connectivity |
| Actual Web Socket/FCM delivery and UI translation | Not run; tests inspect the real delivery service's adapter payloads |

The integration tests use the actual subscriber, validator, TypeORM repositories, unit of work, notification history query, response DTO and delivery service. All existing Community migrations were applied to a dedicated local UTF-8 PostgreSQL database named `p14_community_payment_notifications_test`. Deployed databases from `.env` were not modified. Socket and push adapters are test collectors, so no real users or devices receive the synthetic events.

The 27 passing cases cover:

- Four producer snapshots: exactly two recipient rows, correct source/key/value/deep link, history DTO, Socket payload and invoice-category push payload.
- Concurrent and sequential delivery of the same UUID: one inbox row, one notification per account, no repeated Socket/push payloads.
- Duplicate recipients and landlord-only snapshots when a tenant has no linked account.
- Failure on the second recipient write: the first recipient and inbox roll back; no delivery occurs; retry of the same UUID succeeds.
- Inbox persistence failure: the exception propagates and a corrected retry succeeds.
- No partially committed inbox/notification visible from another database connection; delivery observes both committed recipient rows.
- Reverse-time delivery of events for one invoice: every distinct event retains its original snapshot.
- Distinct receipt event IDs with identical content remain separate notifications.
- Invalid event ID, empty recipients or invalid notification snapshot: rejected before claiming the inbox ID, permitting a corrected retry.

Payload checks restrict the canonical producer fixture keys to the public envelope and `{messageKey, invoiceId, amount|delta}`. No bank account number, raw webhook, token, receipt note or refund reason appears in these fixture snapshots, persisted data, history DTO or delivery payloads. This verifies the merged producer contract; it does not introduce a new sanitizer for arbitrary producer fields.

## RabbitMQ limitation

The connection check at **2026-12-11 20:05 UTC+07** timed out against the configured broker's TCP port 5672. No AMQP authentication or publication was attempted after TCP failed. No broker was stopped or reconfigured.

The passing PostgreSQL tests call `subscriber.handle(event)` directly, including concurrent/sequential re-delivery and injected persistence failures. They prove application rollback and exception propagation, but do not prove RabbitMQ bindings, confirms, ack/nack, retry queues, redelivery after a disconnect or network recovery. Do not report broker replay or end-to-end delivery as passed.

Once a dedicated test broker is reachable, run the real Community queue/subscriber with a disposable database and isolated test topology. Publish the same frozen event ID repeatedly, inject a persistence failure and confirm retry, then verify one inbox row and one notification per recipient. Confirm real Web/FCM behavior separately. Record that result and reviewer acceptance before marking the task Done.

## Reproduce

Create a disposable UTF-8 PostgreSQL database named `p14_community_payment_notifications_test`. The integration suite validates the database name, runs existing migrations and truncates `notifications`/`processed_events` between cases. Never use a shared or deployed database URL.

```powershell
$env:P14_COMMUNITY_PAYMENT_TEST_DATABASE_URL = 'postgresql://USER:PASSWORD@127.0.0.1:5432/p14_community_payment_notifications_test'
npm run build
npm run lint
npx tsc --project test/tsconfig.json --noEmit
npx tsc --project test/tsconfig.integration.json --noEmit
npm test -- --runInBand
npm run test:integration
```

The integration configuration uses real Nest decorators instead of the unit suite's decorator stubs. Its script enables Node's VM modules for the installed Nest ESM dependencies. It requires no change to `.env` and does not initialize RabbitMQ or FCM.

Local run artifacts are in the workspace's `outputs/p14-08d/`: `unit-result.json`, `integration-result.json`, `rabbitmq-connectivity.json` and `postgres.log`. These contain test results/connectivity metadata, not `.env` credentials, and are not part of the service commit.
