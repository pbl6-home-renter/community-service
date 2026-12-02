import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiExcludeController } from '@nestjs/swagger';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { InternalOnly } from 'shared/presentation/decorators/auth/internal-only.decorator';
import { ResponseCode } from 'shared/presentation/decorators/response-code.decorator';
import { ChatContactResponseCodeConstant } from '../constants/chat-contact-response-code.constant';
import { ChatContactListInternalQuery } from '../../../application/queries/chat-contact-list-internal/chat-contact-list-internal.query';

@ApiExcludeController()
@InternalOnly()
@Controller('internal/chat-contacts')
export class ChatContactInternalController {
  constructor(private readonly queries: QueryBus) {}

  @Get('users/:userId')
  @HttpCode(HttpStatus.OK)
  @ResponseCode(ChatContactResponseCodeConstant.CHAT_CONTACT_IDS_FETCHED)
  list(@Param('userId', ParseUUIDPipe) userId: Uuid): Promise<Uuid[]> {
    return this.queries.execute<ChatContactListInternalQuery, Uuid[]>(
      new ChatContactListInternalQuery(userId),
    );
  }
}
