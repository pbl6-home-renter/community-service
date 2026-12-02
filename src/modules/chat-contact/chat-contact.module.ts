import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { CHAT_CONTACT_QUERY } from './application/ports/chat-contact-query.port';
import { ChatContactListInternalQueryHandler } from './application/queries/chat-contact-list-internal/chat-contact-list-internal.query.handler';
import { TypeOrmChatContactQuery } from './infrastructure/queries/typeorm-chat-contact.query';
import { ChatContactInternalController } from './presentation/http/controllers/chat-contact-internal.controller';

@Module({
  imports: [CqrsModule],
  controllers: [ChatContactInternalController],
  providers: [
    ChatContactListInternalQueryHandler,
    { provide: CHAT_CONTACT_QUERY, useClass: TypeOrmChatContactQuery },
  ],
})
export class ChatContactModule {}
