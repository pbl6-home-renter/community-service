import { IssueReportCancelCommand } from 'modules/issue-report/application/commands/issue-report-cancel/issue-report-cancel.command';
import { IssueReportCancelCommandHandler } from 'modules/issue-report/application/commands/issue-report-cancel/issue-report-cancel.command.handler';
import {
  IssueContext,
  IssueContextPort,
} from 'modules/issue-report/application/ports/issue-context.port';
import { IssueReportEntity } from 'modules/issue-report/domain/entities/issue-report.entity';
import { IssueCategory } from 'modules/issue-report/domain/enums/issue-category.enum';
import { IssueUrgency } from 'modules/issue-report/domain/enums/issue-urgency.enum';
import { IssueReportForbiddenException } from 'modules/issue-report/domain/exceptions/issue-report-forbidden.exception';
import { IssueReportRepository } from 'modules/issue-report/domain/repositories/issue-report.repository';
import { OutboxRepository } from 'modules/outbox/domain/repositories/outbox.repository';
import { IUnitOfWork } from 'shared/application/ports/unit-of-work.port';
import { UserRole } from 'shared/domain/enums/user-role.enum';
import { UserStatus } from 'shared/domain/enums/user-status.enum';
import { TransactionContext } from 'shared/domain/repositories/transaction-context';
import { generateUuid } from 'shared/domain/value-objects/uuid.vo';

const tenantId = generateUuid();

function newIssue(contractId = generateUuid()) {
  return IssueReportEntity.create({
    roomId: generateUuid(),
    buildingId: generateUuid(),
    contractId,
    creatorId: tenantId,
    title: 'Broken light',
    description: null,
    category: IssueCategory.ELECTRICAL,
    urgency: IssueUrgency.MEDIUM,
  });
}

function contextOf(issue: IssueReportEntity): IssueContext {
  return {
    contractId: issue.contractId,
    roomId: issue.roomId,
    roomName: 'P101',
    buildingId: issue.buildingId,
    buildingName: 'Tòa A',
    landlordId: generateUuid(),
    contractStatus: 'active',
    participantUserIds: [tenantId],
  };
}

function setup(unlocked: IssueReportEntity, locked: IssueReportEntity) {
  const calls: string[] = [];
  const contexts = {
    byContract: jest.fn(async () => {
      calls.push('http');
      return contextOf(unlocked);
    }),
  } as unknown as IssueContextPort;
  const reports = {
    findById: jest.fn(async () => unlocked),
    findByIdForUpdate: jest.fn(async () => locked),
    save: jest.fn(async () => undefined),
  } as unknown as IssueReportRepository;
  const unitOfWork: IUnitOfWork = {
    run: (work) => {
      calls.push('transaction');
      return work({} as TransactionContext);
    },
  };
  const outbox = {
    append: jest.fn(async () => undefined),
  } as unknown as OutboxRepository;
  return {
    calls,
    reports,
    handler: new IssueReportCancelCommandHandler(
      contexts,
      reports,
      unitOfWork,
      outbox,
    ),
  };
}

const command = (issue: IssueReportEntity) =>
  new IssueReportCancelCommand(
    { id: tenantId, role: UserRole.TENANT, status: UserStatus.ACTIVE },
    issue.id,
  );

describe('IssueReportCancelCommandHandler', () => {
  it('calls Tenancy before opening the transaction', async () => {
    const issue = newIssue();
    const { handler, calls, reports } = setup(issue, issue);

    await handler.execute(command(issue));

    expect(calls).toEqual(['http', 'transaction']);
    expect(reports.save).toHaveBeenCalled();
  });

  it('forbids when the contract changed between the lookup and the lock', async () => {
    const unlocked = newIssue();
    const locked = Object.assign(Object.create(unlocked), {
      contractId: generateUuid(),
    }) as IssueReportEntity;
    const { handler, reports } = setup(unlocked, locked);

    await expect(handler.execute(command(unlocked))).rejects.toThrow(
      IssueReportForbiddenException,
    );
    expect(reports.save).not.toHaveBeenCalled();
  });
});
