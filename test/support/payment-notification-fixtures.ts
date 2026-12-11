import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IntegrationEvent } from 'shared/application/messaging/integration-event';
import type { NotificationRequestedPayload } from 'modules/notification/presentation/messaging/notification-requested.integration-event';

export const paymentFixtureNames = [
  'received',
  'refunded',
  'adjustedIncrease',
  'adjustedDecrease',
] as const;

export type PaymentFixtureName = (typeof paymentFixtureNames)[number];
export type PaymentFixtureEvent = IntegrationEvent & {
  payload: NotificationRequestedPayload;
};

const fixtures = JSON.parse(
  readFileSync(
    join(__dirname, '../fixtures/payment-notifications/events.json'),
    'utf8',
  ),
) as Record<PaymentFixtureName, PaymentFixtureEvent>;

/** Frozen producer snapshots; tests never import another service's implementation. */
export function paymentEventFixture(
  name: PaymentFixtureName,
): PaymentFixtureEvent {
  return structuredClone(fixtures[name]);
}
