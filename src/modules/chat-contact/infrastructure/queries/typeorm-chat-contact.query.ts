import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { ConversationParticipantType } from 'modules/conversation-member/domain/enums/conversation-participant-type.enum';
import { ConversationKind } from 'modules/conversation/domain/enums/conversation-kind.enum';
import { ChatContactQueryPort } from '../../application/ports/chat-contact-query.port';

@Injectable()
export class TypeOrmChatContactQuery implements ChatContactQueryPort {
  constructor(@InjectDataSource() private readonly source: DataSource) {}

  async findRelatedUserIds(userId: Uuid): Promise<Uuid[]> {
    // Membership history includes read_only; status is deliberately not filtered.
    const rows = await this.source
      .createQueryBuilder()
      .select('peer.user_id', 'id')
      .distinct(true)
      .from('conversation_members', 'own')
      .innerJoin(
        'conversations',
        'conversation',
        'conversation.id = own.conversation_id AND conversation.is_deleted = false',
      )
      .innerJoin(
        'conversation_members',
        'peer',
        'peer.conversation_id = conversation.id',
      )
      .where('own.user_id = :userId', { userId })
      .andWhere('own.participant_type = :participantType', {
        participantType: ConversationParticipantType.USER,
      })
      .andWhere('own.is_deleted = false')
      .andWhere('peer.participant_type = :participantType')
      .andWhere('peer.user_id IS NOT NULL')
      .andWhere('peer.user_id <> :userId')
      .andWhere('peer.is_deleted = false')
      .andWhere('conversation.kind IN (:...kinds)', {
        kinds: [ConversationKind.DIRECT, ConversationKind.GROUP],
      })
      .orderBy('peer.user_id', 'ASC')
      .getRawMany<{ id: Uuid }>();
    return rows.map((row) => row.id);
  }
}
