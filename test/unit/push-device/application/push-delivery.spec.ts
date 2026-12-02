import { PushDeliveryService } from 'modules/push-device/application/services/push-delivery.service';
import { TypeOrmPushDeliveryTargetQuery } from 'modules/push-device/infrastructure/queries/typeorm-push-delivery-target.query';
import { NotificationCategory } from 'modules/notification-preference/domain/enums/notification-category.enum';
import { Uuid, generateUuid } from 'shared/domain/value-objects/uuid.vo';
import { Logger } from '@nestjs/common';

jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));
const userId = generateUuid(),
  other = generateUuid(),
  deviceId = generateUuid();
const message = { title: 'title', body: 'body', data: {} };

describe('Push preferences and failure isolation', () => {
  it.each(Object.values(NotificationCategory))(
    'respects %s preference; missing preference defaults to enabled',
    async (category) => {
      const find = jest.fn().mockResolvedValue([
        { id: deviceId, userId, token: 'hidden' },
        { id: generateUuid(), userId: other, token: 'other' },
      ]);
      const findByUserIds = jest
        .fn()
        .mockResolvedValue([{ userId, pushEnabled: false }]);
      const query = new TypeOrmPushDeliveryTargetQuery(
        { find } as never,
        { findByUserIds } as never,
      );
      expect(await query.findEnabledTargets([userId, other], category)).toEqual(
        [expect.objectContaining({ userId: other })],
      );
      expect(findByUserIds).toHaveBeenCalledWith([userId, other], category);
      expect(find.mock.calls[0][0].where).toEqual(
        expect.objectContaining({
          isDeleted: false,
          revokedAt: expect.anything(),
        }),
      );
    },
  );
  it('revokes only invalid tokens and continues when another device fails', async () => {
    const revokeDevice = jest.fn();
    const targets = {
      findEnabledTargets: jest.fn().mockResolvedValue([
        { deviceId, userId, token: 'dead' },
        { deviceId: generateUuid(), userId, token: 'broken' },
      ]),
      revokeDevice,
    };
    const sender = {
      isEnabled: () => true,
      send: jest
        .fn()
        .mockResolvedValueOnce('invalid-token')
        .mockRejectedValueOnce(
          new Error('secret token private-key access-token'),
        ),
    };
    const warn = jest.spyOn(Logger.prototype, 'warn');
    await expect(
      new PushDeliveryService(targets, sender).send(
        NotificationCategory.SYSTEM,
        [{ userId, message }],
      ),
    ).resolves.toBeUndefined();
    expect(revokeDevice).toHaveBeenCalledTimes(1);
    expect(revokeDevice).toHaveBeenCalledWith(deviceId, expect.any(Date));
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(
      /secret token|private-key|access-token/,
    );
    warn.mockRestore();
  });
  it('isolates lookup failure and skips disabled FCM', async () => {
    const targets = {
      findEnabledTargets: jest.fn().mockRejectedValue(new Error('lookup')),
      revokeDevice: jest.fn(),
    };
    const sender = { isEnabled: jest.fn(() => true), send: jest.fn() };
    await expect(
      new PushDeliveryService(targets, sender).send(NotificationCategory.CHAT, [
        { userId, message },
      ]),
    ).resolves.toBeUndefined();
    expect(sender.send).not.toHaveBeenCalled();
    targets.findEnabledTargets.mockClear();
    sender.isEnabled.mockReturnValue(false);
    await new PushDeliveryService(targets, sender).send(
      NotificationCategory.CHAT,
      [{ userId, message }],
    );
    expect(targets.findEnabledTargets).not.toHaveBeenCalled();
  });
});

it('matches device owner IDs to uppercase recipient UUIDs without losing the message', async () => {
  const recipient = 'abcdefab-abcd-4abc-8abc-abcdefabcdef' as Uuid;
  const targets = {
    findEnabledTargets: jest
      .fn()
      .mockResolvedValue([{ deviceId, userId: recipient, token: 'device' }]),
    revokeDevice: jest.fn(),
  };
  const sender = {
    isEnabled: () => true,
    send: jest.fn().mockResolvedValue('sent'),
  };
  await new PushDeliveryService(targets, sender).send(
    NotificationCategory.SYSTEM,
    [{ userId: recipient.toUpperCase() as Uuid, message }],
  );
  expect(sender.send).toHaveBeenCalledWith('device', message);
  expect(targets.findEnabledTargets).toHaveBeenCalledWith(
    [recipient],
    NotificationCategory.SYSTEM,
  );
});
