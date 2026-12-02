import { DataSource } from 'typeorm';
import { TypeOrmChatContactQuery } from 'modules/chat-contact/infrastructure/queries/typeorm-chat-contact.query';
import { ChatContactListInternalQueryHandler } from 'modules/chat-contact/application/queries/chat-contact-list-internal/chat-contact-list-internal.query.handler';
import { ChatContactListInternalQuery } from 'modules/chat-contact/application/queries/chat-contact-list-internal/chat-contact-list-internal.query';
import { generateUuid } from 'shared/domain/value-objects/uuid.vo';

jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
}));

it('reads direct and group history including read_only, excludes system/caller, and has no page cap', async () => {
  const caller = generateUuid(),
    peer = generateUuid();
  const source = new DataSource({ type: 'postgres' });
  const builder = source.createQueryBuilder();
  jest.spyOn(source, 'createQueryBuilder').mockReturnValue(builder);
  jest.spyOn(builder, 'getRawMany').mockResolvedValue([{ id: peer }]);
  const handler = new ChatContactListInternalQueryHandler(
    new TypeOrmChatContactQuery(source),
  );
  expect(
    await handler.execute(new ChatContactListInternalQuery(caller)),
  ).toEqual([peer]);
  const [sql, parameters] = builder.getQueryAndParameters();
  expect(parameters).toEqual([caller, 'user', 'direct', 'group']);
  expect(sql).toContain('conversation.kind IN (');
  expect(sql).toContain('own.participant_type =');
  expect(sql).toContain('peer.participant_type =');
  expect(sql).toContain('peer.user_id <>');
  expect(sql).toContain('SELECT DISTINCT');
  expect(sql).not.toMatch(/status|LIMIT|notifications/);
  expect(sql).toContain('own.is_deleted = false');
  expect(sql).toContain('peer.is_deleted = false');
  expect(sql).toContain('ORDER BY peer.user_id ASC');
});
