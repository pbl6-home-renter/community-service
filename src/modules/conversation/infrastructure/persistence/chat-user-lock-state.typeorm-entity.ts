import { Column, Entity, PrimaryColumn } from 'typeorm';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
/** One projection per Identity user, independent of membership. */
@Entity('chat_user_lock_states')
export class ChatUserLockStateTypeormEntity {
  @PrimaryColumn({ type: 'uuid' }) userId: Uuid;
  @Column({ type: 'boolean' }) isLocked: boolean;
  @Column({ type: 'timestamptz' }) occurredAt: Date;
  @Column({ type: 'uuid', nullable: true }) eventId: Uuid | null;
}
