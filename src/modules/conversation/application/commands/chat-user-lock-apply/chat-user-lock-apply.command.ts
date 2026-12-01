import { ChatUserLockChange } from '../../ports/chat-user-lock-state.port';
export class ChatUserLockApplyCommand {
  constructor(readonly change: ChatUserLockChange) {}
}
