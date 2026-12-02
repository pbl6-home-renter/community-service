import { Uuid } from 'shared/domain/value-objects/uuid.vo';

export const CHAT_CONTACT_QUERY = Symbol('CHAT_CONTACT_QUERY');

export interface ChatContactQueryPort {
  findRelatedUserIds(userId: Uuid): Promise<Uuid[]>;
}
