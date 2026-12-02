import { ChatMessagePushNotifier } from 'modules/message/application/services/chat-message-push-notifier';
import { MessageEntity } from 'modules/message/domain/entities/message.entity';
import { MessageType } from 'modules/message/domain/enums/message-type.enum';
import { NotificationCategory } from 'modules/notification-preference/domain/enums/notification-category.enum';
import { Uuid, generateUuid } from 'shared/domain/value-objects/uuid.vo';

it('chat targets peers, carries display/navigation/dedup data and creates no business inbox contract', async () => {
  const actor = generateUuid(),
    peer = generateUuid();
  const members = {
    findActiveUserMembers: jest
      .fn()
      .mockResolvedValue([
        { userId: actor },
        { userId: peer },
        { userId: null },
      ]),
  };
  const send = jest.fn();
  const message = MessageEntity.create({
    conversationId: generateUuid(),
    senderMemberId: generateUuid(),
    senderNameSnapshot: 'Sender',
    type: MessageType.TEXT,
    content: 'Hello',
    sequence: '1',
  });
  await new ChatMessagePushNotifier(members as never, { send }).notify(
    message,
    actor,
  );
  expect(send).toHaveBeenCalledWith(NotificationCategory.CHAT, [
    {
      userId: peer,
      message: {
        title: 'Sender',
        body: 'Hello',
        data: {
          messageId: message.id,
          conversationId: message.conversationId,
          senderName: 'Sender',
          preview: 'Hello',
          deepLink: `/conversations/${message.conversationId}`,
        },
      },
    },
  ]);
});

it('does not push to the actor when the JWT user ID uses uppercase UUID letters', async () => {
  const actor = 'abcdefab-abcd-4abc-8abc-abcdefabcdef' as Uuid;
  const peer = generateUuid();
  const members = {
    findActiveUserMembers: jest
      .fn()
      .mockResolvedValue([{ userId: actor }, { userId: peer }]),
  };
  const send = jest.fn();
  const message = MessageEntity.create({
    conversationId: generateUuid(),
    senderMemberId: generateUuid(),
    senderNameSnapshot: 'Sender',
    type: MessageType.TEXT,
    content: 'Hello',
    sequence: '1',
  });
  await new ChatMessagePushNotifier(members as never, { send }).notify(
    message,
    actor.toUpperCase() as Uuid,
  );
  expect(send).toHaveBeenCalledWith(NotificationCategory.CHAT, [
    expect.objectContaining({ userId: peer }),
  ]);
});
