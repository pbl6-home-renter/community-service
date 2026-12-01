import { Injectable } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { ValidationException } from 'shared/domain/exceptions/validation.exception';
import { isValidUuid, Uuid } from 'shared/domain/value-objects/uuid.vo';
import { ConsumerRegistry } from 'shared/infrastructure/messaging/rabbitmq/consumer/consumer-registry';
import { ChatUserLockApplyCommand } from '../../application/commands/chat-user-lock-apply/chat-user-lock-apply.command';
import {
  CHAT_USER_LOCK_CONSUMER_NAME,
  CHAT_USER_LOCK_CONSUMER_QUEUE,
  CHAT_USER_LOCK_EVENTS,
} from './chat-user-lock-consumer.constants';
@Injectable()
export class ChatUserLockSubscriber {
  constructor(private readonly commands: CommandBus) {}
  @RabbitSubscribe({
    name: ConsumerRegistry.define({
      name: CHAT_USER_LOCK_CONSUMER_NAME,
      queue: CHAT_USER_LOCK_CONSUMER_QUEUE,
      routingKeys: CHAT_USER_LOCK_EVENTS,
    }),
  })
  async handle(event: unknown): Promise<void> {
    if (
      !this.isRecord(event) ||
      typeof event.id !== 'string' ||
      !isValidUuid(event.id) ||
      typeof event.aggregateId !== 'string' ||
      !isValidUuid(event.aggregateId) ||
      event.aggregateType !== 'User' ||
      !CHAT_USER_LOCK_EVENTS.some((type) => type === event.eventType) ||
      event.routingKey !== event.eventType ||
      typeof event.occurredAt !== 'string' ||
      !Number.isFinite(Date.parse(event.occurredAt)) ||
      !this.isRecord(event.payload) ||
      event.payload.userId !== event.aggregateId ||
      event.payload.status !==
        (event.eventType === 'user.locked' ? 'locked' : 'active')
    ) {
      throw new ValidationException('Invalid chat user lock event');
    }
    await this.commands.execute(
      new ChatUserLockApplyCommand({
        id: event.id as Uuid,
        userId: event.aggregateId as Uuid,
        isLocked: event.eventType === 'user.locked',
        occurredAt: new Date(event.occurredAt),
      }),
    );
  }
  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
