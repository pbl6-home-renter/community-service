import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ConversationMemberStatus } from 'modules/conversation-member/domain/enums/conversation-member-status.enum';
import { ConversationForbiddenException } from 'modules/conversation/domain/exceptions/conversation-forbidden.exception';
import { MessageConversationNotFoundException } from '../../../domain/exceptions/message-conversation-not-found.exception';
import { CursorPaginatedResult } from 'shared/application/pagination/cursor-paginated-result';
import {
  MessageReadModel,
  MessagePageQueryPort,
} from '../../ports/message-page-query.port';
import { MessageListQuery } from './message-list.query';
import { MESSAGE_DI_TOKEN } from '../../../message.di-token';

@QueryHandler(MessageListQuery)
export class MessageListQueryHandler implements IQueryHandler<
  MessageListQuery,
  CursorPaginatedResult<MessageReadModel>
> {
  constructor(
    @Inject(MESSAGE_DI_TOKEN.PAGE_QUERY)
    private readonly pageQuery: MessagePageQueryPort,
  ) {}

  async execute(
    query: MessageListQuery,
  ): Promise<CursorPaginatedResult<MessageReadModel>> {
    const access = await this.pageQuery.findViewerAccess(
      query.conversationId,
      query.actorUserId,
    );
    if (!access.conversationExists)
      throw new MessageConversationNotFoundException();
    if (!access.memberStatus) throw new ConversationForbiddenException();

    const visibleUpTo =
      access.memberStatus === ConversationMemberStatus.READ_ONLY
        ? access.leftSequence
        : null;
    return this.pageQuery.findPage({
      conversationId: query.conversationId,
      actorUserId: query.actorUserId,
      cursor: query.cursor,
      pageSize: query.pageSize,
      maxSequence: lowerSequence(query.maxSequence, visibleUpTo),
      afterSequence: query.afterSequence,
    });
  }
}

function lowerSequence(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return BigInt(a) <= BigInt(b) ? a : b;
}
