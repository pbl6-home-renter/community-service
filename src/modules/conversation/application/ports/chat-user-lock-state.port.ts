import { TransactionContext } from 'shared/domain/repositories/transaction-context';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
export interface ChatUserLockChange {
  id: Uuid;
  userId: Uuid;
  isLocked: boolean;
  occurredAt: Date;
}
/** Display projection only; never used to authorize chat actions (D102). */
export interface ChatUserLockStatePort {
  apply(
    change: ChatUserLockChange,
    context: TransactionContext,
  ): Promise<boolean>;
  lockedUserIds(userIds: readonly Uuid[]): Promise<ReadonlySet<string>>;
  conversationIds(userId: Uuid, context: TransactionContext): Promise<Uuid[]>;
  missingUserIds(after: Uuid | null, limit: number): Promise<Uuid[]>;
  initialize(
    userId: Uuid,
    isLocked: boolean,
    observedAt: Date,
    context: TransactionContext,
  ): Promise<boolean>;
}
