import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { CONVERSATION_DI_TOKEN } from '../../../conversation.di-token';
import { ChatUserLockStatePort } from '../../ports/chat-user-lock-state.port';
import { UserLockLookupQuery } from './user-lock-lookup.query';
@QueryHandler(UserLockLookupQuery)
export class UserLockLookupQueryHandler implements IQueryHandler<
  UserLockLookupQuery,
  ReadonlySet<string>
> {
  constructor(
    @Inject(CONVERSATION_DI_TOKEN.USER_LOCK_STATE)
    private readonly states: ChatUserLockStatePort,
  ) {}
  execute({ userIds }: UserLockLookupQuery): Promise<ReadonlySet<string>> {
    return this.states.lockedUserIds(
      userIds.filter((id): id is Uuid => id !== null),
    );
  }
}
