import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateChatUserLockStates1796111151055 implements MigrationInterface {
  name = 'CreateChatUserLockStates1796111151055';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "chat_user_lock_states" ("user_id" uuid NOT NULL, "is_locked" boolean NOT NULL, "occurred_at" TIMESTAMP WITH TIME ZONE NOT NULL, "event_id" uuid, CONSTRAINT "PK_6cb1c7419c8590a44c558d93ad8" PRIMARY KEY ("user_id"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "chat_user_lock_states"`);
  }
}
