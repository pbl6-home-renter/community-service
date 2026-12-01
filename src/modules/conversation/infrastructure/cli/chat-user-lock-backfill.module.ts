import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiConfigService } from 'shared/infrastructure/config/api-config.service';
import { createDataSourceOptions } from 'shared/infrastructure/database/data-source-options';
import { TypeOrmUnitOfWork } from 'shared/infrastructure/database/transaction/typeorm-unit-of-work';
import { InternalHttpClient } from 'shared/infrastructure/http/internal-http-client.service';
import {
  INTERNAL_HTTP_DI_TOKEN,
  UNIT_OF_WORK_DI_TOKEN,
} from 'shared/application/di-tokens';
import { CONVERSATION_DI_TOKEN } from '../../conversation.di-token';
import { TypeOrmChatUserLockStateStore } from '../persistence/chat-user-lock-state.store';
import { IdentityChatUserLockLookupService } from '../services/identity-chat-user-lock-lookup.service';
import { ChatUserLockBackfillCommandHandler } from '../../application/commands/chat-user-lock-backfill/chat-user-lock-backfill.command.handler';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    HttpModule.register({ timeout: 10000 }),
    TypeOrmModule.forRoot(createDataSourceOptions()),
  ],
  providers: [
    ApiConfigService,
    TypeOrmChatUserLockStateStore,
    IdentityChatUserLockLookupService,
    ChatUserLockBackfillCommandHandler,
    { provide: INTERNAL_HTTP_DI_TOKEN.CLIENT, useClass: InternalHttpClient },
    { provide: UNIT_OF_WORK_DI_TOKEN, useClass: TypeOrmUnitOfWork },
    {
      provide: CONVERSATION_DI_TOKEN.USER_LOCK_STATE,
      useExisting: TypeOrmChatUserLockStateStore,
    },
    {
      provide: CONVERSATION_DI_TOKEN.USER_LOCK_LOOKUP,
      useExisting: IdentityChatUserLockLookupService,
    },
    // Maintenance is run before opening traffic; clients resync from REST on reconnect.
    {
      provide: CONVERSATION_DI_TOKEN.CHAT_REALTIME,
      useValue: { memberLockUpdated: () => undefined },
    },
  ],
})
export class ChatUserLockBackfillModule {}
