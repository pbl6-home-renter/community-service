import type { SeedPlan } from './perf-seed-specification';
import type { PerfConfig } from './perf-seed-runtime';
import type { DataSource } from 'typeorm';
import { ConversationCreatePerfSeeder } from 'modules/conversation/infrastructure/seeds/conversation-create-perf.seeder';
import { ConversationMemberCreatePerfSeeder } from 'modules/conversation-member/infrastructure/seeds/conversation-member-create-perf.seeder';
import { MessageCreatePerfSeeder } from 'modules/message/infrastructure/seeds/message-create-perf.seeder';
import { NotificationCreatePerfSeeder } from 'modules/notification/infrastructure/seeds/notification-create-perf.seeder';
import { IssueReportCreatePerfSeeder } from 'modules/issue-report/infrastructure/seeds/issue-report-create-perf.seeder';

export const serviceName: string = 'community';
export const ownedTables = [
  'conversations',
  'conversation_members',
  'messages',
  'notifications',
  'issue_reports',
];
export const perfSeeders: { run(source: DataSource): Promise<void> }[] = [
  new ConversationCreatePerfSeeder(),
  new ConversationMemberCreatePerfSeeder(),
  new MessageCreatePerfSeeder(),
  new NotificationCreatePerfSeeder(),
  new IssueReportCreatePerfSeeder(),
];

export async function passwordPrepare(
  _plan: SeedPlan,
  _config: PerfConfig,
  _source: DataSource,
): Promise<void> {
  // Password material belongs exclusively to Identity.
}
