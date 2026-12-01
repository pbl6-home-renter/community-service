import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UNIT_OF_WORK_DI_TOKEN } from 'shared/application/di-tokens';
import { IUnitOfWork } from 'shared/application/ports/unit-of-work.port';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { CONVERSATION_DI_TOKEN } from '../../../conversation.di-token';
import { ChatUserLockStatePort } from '../../ports/chat-user-lock-state.port';
import { ChatUserLockLookupPort } from '../../ports/chat-user-lock-lookup.port';
import { ChatRealtimePort } from '../../ports/chat-realtime.port';
import { ChatUserLockBackfillCommand } from './chat-user-lock-backfill.command';
@CommandHandler(ChatUserLockBackfillCommand)
export class ChatUserLockBackfillCommandHandler implements ICommandHandler<
  ChatUserLockBackfillCommand,
  number
> {
  constructor(
    @Inject(CONVERSATION_DI_TOKEN.USER_LOCK_STATE)
    private readonly states: ChatUserLockStatePort,
    @Inject(CONVERSATION_DI_TOKEN.USER_LOCK_LOOKUP)
    private readonly users: ChatUserLockLookupPort,
    @Inject(UNIT_OF_WORK_DI_TOKEN) private readonly unitOfWork: IUnitOfWork,
    @Inject(CONVERSATION_DI_TOKEN.CHAT_REALTIME)
    private readonly realtime: ChatRealtimePort,
  ) {}
  async execute(): Promise<number> {
    let after: Uuid | null = null;
    let initialized = 0;
    for (;;) {
      const userIds = await this.states.missingUserIds(after, 100);
      if (!userIds.length) return initialized;
      const observedAt = new Date();
      const snapshot = await this.users.findLockStates(userIds);
      for (const userId of userIds) {
        const isLocked = snapshot.get(userId.toLowerCase());
        if (isLocked === undefined)
          throw new Error(`Identity snapshot missing chat user ${userId}`);
        const result = await this.unitOfWork.run(async (context) => {
          const inserted = await this.states.initialize(
            userId,
            isLocked,
            observedAt,
            context,
          );
          return {
            inserted,
            conversationIds: inserted
              ? await this.states.conversationIds(userId, context)
              : [],
          };
        });
        if (result.inserted) initialized++;
        for (const conversationId of result.conversationIds)
          this.realtime.memberLockUpdated(conversationId, userId);
      }
      after = userIds[userIds.length - 1];
    }
  }
}
