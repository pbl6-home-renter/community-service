import { Uuid } from 'shared/domain/value-objects/uuid.vo';
export interface ChatUserLockLookupPort {
  findLockStates(
    userIds: readonly Uuid[],
  ): Promise<ReadonlyMap<string, boolean>>;
}
