import { Uuid } from 'shared/domain/value-objects/uuid.vo';
export class UserLockLookupQuery {
  constructor(readonly userIds: readonly (Uuid | null)[]) {}
}
