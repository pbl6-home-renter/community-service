import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ConversationForbiddenException } from 'modules/conversation/domain/exceptions/conversation-forbidden.exception';
import { CursorPaginatedResult } from 'shared/application/pagination/cursor-paginated-result';
import { MessageConversationNotFoundException } from '../../../domain/exceptions/message-conversation-not-found.exception';
import { MESSAGE_DI_TOKEN } from '../../../message.di-token';
import {
  MessagePageQueryPort,
  MessageSearchReadModel,
} from '../../ports/message-page-query.port';
import { MessageSearchQuery } from './message-search.query';

/**
 * Searches one conversation. The adapter applies the same visibility rule as
 * the history list (read-only members up to their leftSequence).
 */
@QueryHandler(MessageSearchQuery)
export class MessageSearchQueryHandler implements IQueryHandler<
  MessageSearchQuery,
  CursorPaginatedResult<MessageSearchReadModel>
> {
  constructor(
    @Inject(MESSAGE_DI_TOKEN.PAGE_QUERY)
    private readonly pageQuery: MessagePageQueryPort,
  ) {}

  async execute(
    query: MessageSearchQuery,
  ): Promise<CursorPaginatedResult<MessageSearchReadModel>> {
    const access = await this.pageQuery.findViewerAccess(
      query.conversationId,
      query.actorUserId,
    );
    if (!access.conversationExists)
      throw new MessageConversationNotFoundException();
    if (!access.memberStatus) throw new ConversationForbiddenException();

    return this.pageQuery.search({
      conversationId: query.conversationId,
      actorUserId: query.actorUserId,
      keyword: query.keyword,
      cursor: query.cursor,
      pageSize: query.pageSize,
    });
  }
}
