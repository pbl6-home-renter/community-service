import { ConversationMemberStatus } from 'modules/conversation-member/domain/enums/conversation-member-status.enum';

/** Whether the conversation exists and how the caller is a member of it. */
export interface MessageViewerAccess {
  conversationExists: boolean;
  /** Null when the caller is not a live member of the conversation. */
  memberStatus: ConversationMemberStatus | null;
  /** Set only for read-only members: the last sequence they may see. */
  leftSequence: string | null;
}
