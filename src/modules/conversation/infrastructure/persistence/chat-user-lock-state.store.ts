import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { TransactionContext } from 'shared/domain/repositories/transaction-context';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { TypeOrmTransactionContext } from 'shared/infrastructure/database/transaction/typeorm-transaction-context';
import {
  ChatUserLockChange,
  ChatUserLockStatePort,
} from '../../application/ports/chat-user-lock-state.port';
@Injectable()
export class TypeOrmChatUserLockStateStore implements ChatUserLockStatePort {
  constructor(private readonly dataSource: DataSource) {}
  async apply(
    change: ChatUserLockChange,
    context: TransactionContext,
  ): Promise<boolean> {
    const rows: { user_id: Uuid }[] = await this.manager(context).query(
      `INSERT INTO chat_user_lock_states (user_id, is_locked, occurred_at, event_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET is_locked = EXCLUDED.is_locked, occurred_at = EXCLUDED.occurred_at, event_id = EXCLUDED.event_id
       WHERE EXCLUDED.occurred_at > chat_user_lock_states.occurred_at
          OR (EXCLUDED.occurred_at = chat_user_lock_states.occurred_at
              AND (chat_user_lock_states.event_id IS NULL OR EXCLUDED.event_id > chat_user_lock_states.event_id)) RETURNING user_id`,
      [change.userId, change.isLocked, change.occurredAt, change.id],
    );
    return rows.length > 0;
  }
  async lockedUserIds(userIds: readonly Uuid[]): Promise<ReadonlySet<string>> {
    if (!userIds.length) return new Set();
    const rows: { user_id: Uuid }[] = await this.dataSource.query(
      'SELECT user_id FROM chat_user_lock_states WHERE user_id = ANY($1::uuid[]) AND is_locked = true',
      [[...new Set(userIds)]],
    );
    return new Set(rows.map((row) => row.user_id.toLowerCase()));
  }
  async conversationIds(
    userId: Uuid,
    context: TransactionContext,
  ): Promise<Uuid[]> {
    const rows: { conversation_id: Uuid }[] = await this.manager(context).query(
      `SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id = $1 AND participant_type = 'user' AND is_deleted = false`,
      [userId],
    );
    return rows.map((row) => row.conversation_id);
  }
  async missingUserIds(after: Uuid | null, limit: number): Promise<Uuid[]> {
    const rows: { user_id: Uuid }[] = await this.dataSource.query(
      `SELECT DISTINCT m.user_id FROM conversation_members m LEFT JOIN chat_user_lock_states s ON s.user_id = m.user_id
       WHERE m.user_id IS NOT NULL AND m.participant_type = 'user' AND m.is_deleted = false
         AND s.user_id IS NULL AND ($1::uuid IS NULL OR m.user_id > $1::uuid) ORDER BY m.user_id LIMIT $2`,
      [after, limit],
    );
    return rows.map((row) => row.user_id);
  }
  async initialize(
    userId: Uuid,
    isLocked: boolean,
    observedAt: Date,
    context: TransactionContext,
  ): Promise<boolean> {
    const rows: { user_id: Uuid }[] = await this.manager(context).query(
      `INSERT INTO chat_user_lock_states (user_id, is_locked, occurred_at, event_id)
       VALUES ($1, $2, $3, NULL) ON CONFLICT (user_id) DO NOTHING RETURNING user_id`,
      [userId, isLocked, observedAt],
    );
    return rows.length > 0;
  }
  private manager(context: TransactionContext): EntityManager {
    if (!(context instanceof TypeOrmTransactionContext))
      throw new Error('Chat lock projection requires a TypeORM transaction');
    return context.manager;
  }
}
