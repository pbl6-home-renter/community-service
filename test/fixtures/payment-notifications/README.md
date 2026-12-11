# Payment notification fixtures

`events.json` contains synthetic events exported from Payment-Service commit `dd39f0d` (main on 2026-12-11). It uses the actual producer event constructors and `OutboxMessage.fromDomainEvent`, serialized with the relay's public envelope fields. Community tests consume the JSON snapshots without importing Payment implementation code.

| Fixture | Producer | Source PR | Data snapshot |
| --- | --- | --- | --- |
| `received` | `PaymentReceivedNotificationRequestedEvent` | [P14-08b / #20](https://github.com/pbl6-home-renter/payment-service/pull/20) | `payment.received`, `invoiceId`, `amount: "1250000"` |
| `refunded` | `PaymentRefundedNotificationRequestedEvent` | [P14-08e / #22](https://github.com/pbl6-home-renter/payment-service/pull/22) | `payment.refunded`, `invoiceId`, `amount: "100000"` |
| `adjustedIncrease` | `PaymentAdjustedNotificationRequestedEvent` | [P14-08f / #23](https://github.com/pbl6-home-renter/payment-service/pull/23) | `payment.adjusted`, `invoiceId`, `delta: "200000"` |
| `adjustedDecrease` | `PaymentAdjustedNotificationRequestedEvent` | [P14-08f / #23](https://github.com/pbl6-home-renter/payment-service/pull/23) | `payment.adjusted`, `invoiceId`, `delta: "-100000"` |

All fixtures share a synthetic invoice, landlord account and linked tenant account. Their outbox event UUIDs and aggregate IDs are distinct. These are not real accounts or transaction records.

Each export calls the corresponding constructor with its aggregate ID, invoice ID, landlord ID, `[tenantId]`, integer VND value and `2026-12-10T12:00:00.000Z`. Export `id`, `eventType`, `routingKey`, `aggregateType`, `aggregateId`, `payload`, `headers` and `occurredAt` from the resulting outbox message/domain event. Keep the JSON snapshots stable until the producer contract changes; do not generate a new ID on redelivery.

The adjustment producer uses `data.delta`, not `data.amount`. Its decimal string retains the sign; a positive value has no leading `+` in data, while the fallback body includes `+`. No raw webhook, bank account, receipt note, refund reason or credential is part of these snapshots.

The integration tests deliberately add duplicate recipients, reduce a snapshot to the landlord only, change delivery order, or introduce malformed envelope fields. Those mutations exercise consumer behavior; they do not change the canonical fixtures.
