import { DataSource } from 'typeorm';
import { generateUuid } from 'shared/domain/value-objects/uuid.vo';
import type { TransactionContext } from 'shared/domain/repositories/transaction-context';
import { typeOrmBaseOptions } from 'shared/infrastructure/database/typeorm-base-options';
import { TypeOrmUnitOfWork } from 'shared/infrastructure/database/transaction/typeorm-unit-of-work';
import { InboxTypeormEntity } from 'modules/inbox/infrastructure/persistence/inbox.typeorm-entity';
import { TypeOrmInboxRepository } from 'modules/inbox/infrastructure/persistence/inbox.repository';
import { IssueNotificationRecipientsService } from 'modules/notification/application/services/issue-notification-recipients.service';
import { NotificationDeliveryService } from 'modules/notification/application/services/notification-delivery.service';
import { NotificationCategory } from 'modules/notification-preference/domain/enums/notification-category.enum';
import { TypeOrmNotificationRepository } from 'modules/notification/infrastructure/persistence/notification.repository';
import { NotificationTypeormEntity } from 'modules/notification/infrastructure/persistence/notification.typeorm-entity';
import { TypeOrmNotificationPageQuery } from 'modules/notification/infrastructure/queries/typeorm-notification-page.query';
import { NotificationListResponseDto } from 'modules/notification/presentation/http/responses/notification-list.response.dto';
import { NotificationRequestedSubscriber } from 'modules/notification/presentation/messaging/notification-requested.subscriber';
import { NotificationRequestedEventInvalidException } from 'modules/notification/domain/exceptions/notification-requested-event-invalid.exception';
import type { NotificationEntity } from 'modules/notification/domain/entities/notification.entity';
import {
  paymentEventFixture,
  paymentFixtureNames,
  type PaymentFixtureEvent,
} from '../support/payment-notification-fixtures';

jest.setTimeout(30_000);

describe('P14-08d Payment notifications through the Community consumer (PostgreSQL)', () => {
  let database: DataSource;
  let notifications: TypeOrmNotificationRepository;
  let inbox: TypeOrmInboxRepository;
  let unitOfWork: TypeOrmUnitOfWork;
  let subscriber: NotificationRequestedSubscriber;
  const realtime = {
    notificationCreated: jest.fn(),
    notificationReadStateUpdated: jest.fn(),
  };
  const push = { send: jest.fn(async () => undefined) };
  const contexts = {
    byRoom: jest.fn(),
    byContract: jest.fn(),
    visibleContracts: jest.fn(),
  };

  beforeAll(async () => {
    const url = process.env.P14_COMMUNITY_PAYMENT_TEST_DATABASE_URL;
    if (
      !url ||
      new URL(url).pathname !== '/p14_community_payment_notifications_test'
    ) {
      throw new Error(
        'Use a disposable p14_community_payment_notifications_test database',
      );
    }
    database = await new DataSource({
      ...typeOrmBaseOptions,
      url,
      migrationsRun: true,
    }).initialize();
    notifications = new TypeOrmNotificationRepository(
      database.getRepository(NotificationTypeormEntity),
    );
    inbox = new TypeOrmInboxRepository(
      database.getRepository(InboxTypeormEntity),
    );
    unitOfWork = new TypeOrmUnitOfWork(database);
    subscriber = new NotificationRequestedSubscriber(
      inbox,
      notifications,
      unitOfWork,
      new NotificationDeliveryService(realtime, push),
      new IssueNotificationRecipientsService(contexts),
    );
  });

  beforeEach(async () => {
    await database.query('TRUNCATE notifications, processed_events');
    jest.clearAllMocks();
  });
  afterAll(async () => {
    await database?.destroy();
  });
  afterEach(() => {
    // Producer recipients are a snapshot. Late events must not depend on live Tenancy.
    expect(contexts.byRoom).not.toHaveBeenCalled();
    expect(contexts.byContract).not.toHaveBeenCalled();
    expect(contexts.visibleContracts).not.toHaveBeenCalled();
  });

  const rows = () => database.getRepository(NotificationTypeormEntity).find();
  const inboxCount = () => database.getRepository(InboxTypeormEntity).count();

  it.each(paymentFixtureNames)(
    '%s keeps both recipients, invoice navigation, signed value and content in inbox/Socket/FCM',
    async (name) => {
      const event = paymentEventFixture(name);
      const snapshot = event.payload.notification;
      const valueField =
        snapshot.data?.messageKey === 'payment.adjusted' ? 'delta' : 'amount';
      expect(Object.keys(event.payload).sort()).toEqual([
        'notification',
        'recipientUserIds',
        'sourceService',
      ]);
      expect(Object.keys(snapshot.data ?? {}).sort()).toEqual(
        [valueField, 'invoiceId', 'messageKey'].sort(),
      );
      await subscriber.handle(event);
      const stored = await rows();
      expect(await inboxCount()).toBe(1);
      expect(stored).toHaveLength(2);
      expect(new Set(stored.map((row) => row.recipientUserId))).toEqual(
        new Set(event.payload.recipientUserIds),
      );
      for (const row of stored) {
        expect(row).toMatchObject({
          eventId: event.id,
          sourceService: 'payment-service',
          ...snapshot,
        });
        const pages = new TypeOrmNotificationPageQuery(
          database.getRepository(NotificationTypeormEntity),
        );
        const page = await pages.findPage({
          userId: row.recipientUserId,
          pageSize: 20,
        });
        expect(page.data).toHaveLength(1);
        expect(
          NotificationListResponseDto.fromDomain(page.data[0]),
        ).toMatchObject({ eventId: event.id, ...snapshot });
        expect(realtime.notificationCreated).toHaveBeenCalledWith(
          row.recipientUserId,
          expect.objectContaining(snapshot),
        );
      }
      expect(push.send).toHaveBeenCalledTimes(1);
      expect(push.send).toHaveBeenCalledWith(
        NotificationCategory.INVOICE,
        expect.arrayContaining(
          event.payload.recipientUserIds.map((userId) => ({
            userId,
            message: {
              title: snapshot.title,
              body: snapshot.body,
              data: {
                ...snapshot.data,
                notificationId: expect.any(String),
                type: 'invoice',
                title: snapshot.title,
                body: snapshot.body,
                deepLink: snapshot.deepLink,
              },
            },
          })),
        ),
      );
    },
  );

  it.each(paymentFixtureNames)(
    '%s survives concurrent and sequential redelivery without repeating inbox, Socket or FCM',
    async (name) => {
      const event = paymentEventFixture(name);
      await Promise.all(
        Array.from({ length: 5 }, () =>
          subscriber.handle(structuredClone(event)),
        ),
      );
      const ids = (await rows()).map((row) => row.id).sort();
      await subscriber.handle(event);
      expect(await inboxCount()).toBe(1);
      expect((await rows()).map((row) => row.id).sort()).toEqual(ids);
      expect(ids).toHaveLength(2);
      expect(realtime.notificationCreated).toHaveBeenCalledTimes(2);
      expect(push.send).toHaveBeenCalledTimes(1);
    },
  );

  it.each(paymentFixtureNames)(
    '%s sends a duplicated recipient only one notification',
    async (name) => {
      const event = paymentEventFixture(name);
      event.payload.recipientUserIds.push(...event.payload.recipientUserIds);
      await subscriber.handle(event);
      expect(await rows()).toHaveLength(2);
      expect(realtime.notificationCreated).toHaveBeenCalledTimes(2);
    },
  );

  it.each(paymentFixtureNames)(
    '%s supports tenants without linked accounts using the landlord-only producer snapshot',
    async (name) => {
      const event = paymentEventFixture(name);
      event.payload.recipientUserIds = [event.payload.recipientUserIds[0]];
      await subscriber.handle(event);
      expect(await rows()).toMatchObject([
        { recipientUserId: event.payload.recipientUserIds[0] },
      ]);
      expect(realtime.notificationCreated).toHaveBeenCalledTimes(1);
    },
  );

  it.each(paymentFixtureNames)(
    '%s rolls back the first recipient and inbox if the second write fails, then succeeds on retry',
    async (name) => {
      const event = paymentEventFixture(name);
      const save = notifications.save.bind(notifications);
      let writes = 0;
      const failure = jest
        .spyOn(notifications, 'save')
        .mockImplementation(async (notification, context) => {
          if (++writes === 2) throw new Error('temporary persistence failure');
          return save(notification, context);
        });
      try {
        await expect(subscriber.handle(event)).rejects.toThrow(
          'temporary persistence failure',
        );
      } finally {
        failure.mockRestore();
      }
      expect(await rows()).toHaveLength(0);
      expect(await inboxCount()).toBe(0);
      expect(realtime.notificationCreated).not.toHaveBeenCalled();
      expect(push.send).not.toHaveBeenCalled();
      await subscriber.handle(event);
      expect(await rows()).toHaveLength(2);
      expect(await inboxCount()).toBe(1);
    },
  );

  it('propagates an inbox failure without persisting notifications or invoking delivery', async () => {
    const event = paymentEventFixture('received');
    const failure = jest
      .spyOn(inbox, 'recordIfNew')
      .mockRejectedValueOnce(new Error('inbox unavailable'));
    try {
      await expect(subscriber.handle(event)).rejects.toThrow(
        'inbox unavailable',
      );
    } finally {
      failure.mockRestore();
    }
    expect(await rows()).toHaveLength(0);
    expect(await inboxCount()).toBe(0);
    expect(push.send).not.toHaveBeenCalled();
    await subscriber.handle(event);
    expect(await rows()).toHaveLength(2);
  });

  it('exposes no partial state to a second database connection and delivers only after commit', async () => {
    const event = paymentEventFixture('refunded');
    const visibleAtDelivery: Promise<[number, number]>[] = [];
    const save = notifications.save.bind(notifications);
    const visibility = jest
      .spyOn(notifications, 'save')
      .mockImplementation(
        async (
          notification: NotificationEntity,
          context?: TransactionContext,
        ) => {
          await save(notification, context);
          expect(await rows()).toHaveLength(0);
          expect(await inboxCount()).toBe(0);
          expect(realtime.notificationCreated).not.toHaveBeenCalled();
        },
      );
    realtime.notificationCreated.mockImplementation(() => {
      // Inspect outside the Socket callback: delivery intentionally catches errors.
      visibleAtDelivery.push(
        Promise.all([
          database.getRepository(NotificationTypeormEntity).count(),
          inboxCount(),
        ]),
      );
    });
    try {
      await subscriber.handle(event);
    } finally {
      visibility.mockRestore();
      realtime.notificationCreated.mockReset();
    }
    expect(await rows()).toHaveLength(2);
    expect(await inboxCount()).toBe(1);
    expect(await Promise.all(visibleAtDelivery)).toEqual([
      [2, 1],
      [2, 1],
    ]);
  });

  it('retains each late snapshot even when events for one invoice arrive in reverse time order', async () => {
    const received = {
      ...paymentEventFixture('received'),
      occurredAt: '2026-12-01T01:00:00.000Z',
    };
    const adjusted = {
      ...paymentEventFixture('adjustedIncrease'),
      occurredAt: '2026-12-02T01:00:00.000Z',
    };
    const refund = {
      ...paymentEventFixture('refunded'),
      occurredAt: '2026-12-03T01:00:00.000Z',
    };
    for (const event of [refund, adjusted, received])
      await subscriber.handle(event);
    expect(await inboxCount()).toBe(3);
    const stored = await rows();
    expect(stored).toHaveLength(6);
    for (const event of [received, adjusted, refund]) {
      expect(stored.filter((row) => row.eventId === event.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ data: event.payload.notification.data }),
        ]),
      );
    }
  });

  it('does not deduplicate different receipt events with otherwise identical content', async () => {
    const first = paymentEventFixture('received');
    const second = {
      ...structuredClone(first),
      id: generateUuid(),
      aggregateId: generateUuid(),
    };
    await subscriber.handle(first);
    await subscriber.handle(second);
    expect(await inboxCount()).toBe(2);
    expect(await rows()).toHaveLength(4);
  });

  it.each(['id', 'recipients', 'snapshot'] as const)(
    'rejects malformed %s before claiming an inbox ID so a corrected retry can succeed',
    async (field) => {
      const valid = paymentEventFixture('received');
      const invalid =
        field === 'id'
          ? {
              ...structuredClone(valid),
              id: 'invalid' as PaymentFixtureEvent['id'],
            }
          : structuredClone(valid);
      if (field === 'recipients') invalid.payload.recipientUserIds = [];
      if (field === 'snapshot') invalid.payload.notification.title = '';
      await expect(subscriber.handle(invalid)).rejects.toBeInstanceOf(
        NotificationRequestedEventInvalidException,
      );
      expect(await inboxCount()).toBe(0);
      expect(await rows()).toHaveLength(0);
      await subscriber.handle(valid);
      expect(await rows()).toHaveLength(2);
    },
  );
});
