import { Uuid } from 'shared/domain/value-objects/uuid.vo';

export class ChatContactListInternalQuery {
  constructor(readonly userId: Uuid) {}
}
