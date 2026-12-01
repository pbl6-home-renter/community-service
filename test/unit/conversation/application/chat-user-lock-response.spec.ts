import { ConversationMemberEntity } from 'modules/conversation-member/domain/entities/conversation-member.entity';
import { ConversationMemberRole } from 'modules/conversation-member/domain/enums/conversation-member-role.enum';
import { ConversationMemberStatus } from 'modules/conversation-member/domain/enums/conversation-member-status.enum';
import { ConversationParticipantType } from 'modules/conversation-member/domain/enums/conversation-participant-type.enum';
import { ConversationMemberResponseDto } from 'modules/conversation/presentation/http/responses/conversation-member.response.dto';
import { generateUuid } from 'shared/domain/value-objects/uuid.vo';

jest.mock('@nestjs/swagger', () => ({ ApiProperty: () => () => undefined }));

describe('Conversation member lock state response', () => {
  it.each([
    ConversationMemberStatus.ACTIVE,
    ConversationMemberStatus.READ_ONLY,
  ])('enriches %s members without changing history boundaries', (status) => {
    const userId = generateUuid();
    const member = ConversationMemberEntity.create({
      conversationId: generateUuid(),
      userId,
      displayName: 'Member',
      participantType: ConversationParticipantType.USER,
      role: ConversationMemberRole.MEMBER,
      status,
      leftAt: status === ConversationMemberStatus.READ_ONLY ? new Date() : null,
      leftSequence: status === ConversationMemberStatus.READ_ONLY ? '5' : null,
    });
    const locked = ConversationMemberResponseDto.fromDomain(
      member,
      undefined,
      new Set([userId.toLowerCase()]),
    );
    expect(locked.isLocked).toBe(true);
    expect(locked.status).toBe(status);
    expect(locked.leftSequence).toBe(member.leftSequence);
    expect(
      ConversationMemberResponseDto.fromDomain(member, undefined, new Set())
        .isLocked,
    ).toBe(false);
    expect(member.status).toBe(status);
  });
  it('always returns false for system participants', () => {
    const member = ConversationMemberEntity.create({
      conversationId: generateUuid(),
      displayName: 'System',
      participantType: ConversationParticipantType.SYSTEM,
      systemParticipantKey: 'bot',
      role: ConversationMemberRole.SYSTEM,
    });
    expect(
      ConversationMemberResponseDto.fromDomain(
        member,
        undefined,
        new Set(['null']),
      ).isLocked,
    ).toBe(false);
  });
});
