import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConversationMemberRepository } from 'modules/conversation-member/domain/repositories/conversation-member.repository';
import { NotificationCategory } from 'modules/notification-preference/domain/enums/notification-category.enum';
import { PUSH_DEVICE_DI_TOKEN } from 'modules/push-device/push-device.di-token';
import { PushDeliveryPort } from 'modules/push-device/application/ports/push-delivery.port';
import { MessageEntity } from '../../domain/entities/message.entity';
import { MessageType } from '../../domain/enums/message-type.enum';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { CONVERSATION_MEMBER_DI_TOKEN } from 'modules/conversation-member/conversation-member.di-token';
import { BOT_REMINDER_FALLBACK_TEXT } from '../../domain/constants/bot-reminder-message-code.constant';

const PREVIEW_MAX_LENGTH = 140;
const ATTACHMENT_PREVIEWS: Partial<Record<MessageType, string>> = {
  [MessageType.IMAGE]: '📷',
  [MessageType.VIDEO]: '🎬',
  [MessageType.FILE]: '📎',
};

@Injectable()
export class ChatMessagePushNotifier {
  private readonly logger = new Logger(ChatMessagePushNotifier.name);

  constructor(
    @Inject(CONVERSATION_MEMBER_DI_TOKEN.REPOSITORY)
    private readonly members: ConversationMemberRepository,
    @Inject(PUSH_DEVICE_DI_TOKEN.DELIVERY)
    private readonly pushDelivery: PushDeliveryPort,
  ) {}

  async notify(message: MessageEntity, senderUserId: Uuid): Promise<void> {
    try {
      const members = await this.members.findActiveUserMembers(
        message.conversationId,
      );
      // Array.from splits by code point so an emoji is never cut in half.
      const reminder =
        message.type === MessageType.BOT &&
        message.payload?.action === 'bot_reminder'
          ? message.payload
          : null;
      const preview =
        (reminder ? BOT_REMINDER_FALLBACK_TEXT : undefined) ??
        ATTACHMENT_PREVIEWS[message.type] ??
        Array.from(message.content ?? '')
          .slice(0, PREVIEW_MAX_LENGTH)
          .join('');
      const pushMessage = {
        title: message.senderNameSnapshot,
        body: preview,
        data: {
          messageId: message.id,
          conversationId: message.conversationId,
          senderName: message.senderNameSnapshot,
          preview,
          deepLink: `/conversations/${message.conversationId}`,
          ...(reminder
            ? {
                messageCode: reminder.messageCode,
                messageParameters: JSON.stringify(reminder.parameters),
              }
            : {}),
        },
      };
      await this.pushDelivery.send(
        NotificationCategory.CHAT,
        members
          .map((member) => member.userId)
          .filter(
            (userId): userId is Uuid =>
              userId !== null &&
              userId.toLowerCase() !== senderUserId.toLowerCase(),
          )
          .map((userId) => ({ userId, message: pushMessage })),
      );
    } catch (error) {
      this.logger.warn(
        `Chat push delivery failed for message ${message.id}: ${String(error)}`,
      );
    }
  }
}
