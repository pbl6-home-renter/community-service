import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  CHAT_CONTACT_QUERY,
  ChatContactQueryPort,
} from '../../ports/chat-contact-query.port';
import { ChatContactListInternalQuery } from './chat-contact-list-internal.query';

@QueryHandler(ChatContactListInternalQuery)
export class ChatContactListInternalQueryHandler implements IQueryHandler<ChatContactListInternalQuery> {
  constructor(
    @Inject(CHAT_CONTACT_QUERY) private readonly contacts: ChatContactQueryPort,
  ) {}

  execute(query: ChatContactListInternalQuery) {
    return this.contacts.findRelatedUserIds(query.userId);
  }
}
