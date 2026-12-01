import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { InboxRepository } from 'modules/inbox/application/ports/inbox.repository';
import { INBOX_DI_TOKEN } from 'modules/inbox/inbox.di-token';
import { UNIT_OF_WORK_DI_TOKEN } from 'shared/application/di-tokens';
import { IUnitOfWork } from 'shared/application/ports/unit-of-work.port';
import { CONVERSATION_DI_TOKEN } from '../../../conversation.di-token';
import { ChatUserLockStatePort } from '../../ports/chat-user-lock-state.port';
import { ChatRealtimePort } from '../../ports/chat-realtime.port';
import { ChatUserLockApplyCommand } from './chat-user-lock-apply.command';
@CommandHandler(ChatUserLockApplyCommand)
export class ChatUserLockApplyCommandHandler implements ICommandHandler<
  ChatUserLockApplyCommand,
  void
> {
  constructor(
    @Inject(CONVERSATION_DI_TOKEN.USER_LOCK_STATE)
    private readonly states: ChatUserLockStatePort,
    @Inject(INBOX_DI_TOKEN.REPOSITORY) private readonly inbox: InboxRepository,
    @Inject(UNIT_OF_WORK_DI_TOKEN) private readonly unitOfWork: IUnitOfWork,
    @Inject(CONVERSATION_DI_TOKEN.CHAT_REALTIME)
    private readonly realtime: ChatRealtimePort,
  ) {}
  async execute({ change }: ChatUserLockApplyCommand): Promise<void> {
    const conversationIds = await this.unitOfWork.run(async (context) => {
      if (
        !(await this.inbox.recordIfNew(
          change.id,
          change.isLocked ? 'user.locked' : 'user.unlocked',
          context,
        ))
      )
        return [];
      if (!(await this.states.apply(change, context))) return [];
      return this.states.conversationIds(change.userId, context);
    });
    // Best effort after commit; REST resync on reconnect repairs missed signals.
    for (const conversationId of conversationIds)
      this.realtime.memberLockUpdated(conversationId, change.userId);
  }
}
