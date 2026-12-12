import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The conversation list and its activity query filter members by user_id;
 * UQ_conversation_members_user leads with conversation_id, so they scanned
 * the whole table.
 */
export class AddConversationMembersUserIndex1797048478105 implements MigrationInterface {
  name = 'AddConversationMembersUserIndex1797048478105';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "IDX_conversation_members_user_live" ON "conversation_members" ("user_id", "conversation_id") WHERE "participant_type" = 'user' AND "is_deleted" = false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_conversation_members_user_live"`,
    );
  }
}
