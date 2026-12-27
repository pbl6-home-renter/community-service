import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { isValidUuid } from 'shared/domain/value-objects/uuid.vo';
import { InternalOnly } from 'shared/presentation/decorators/auth/internal-only.decorator';
import { Repository } from 'typeorm';
import { IssueReportTypeormEntity } from '../../../infrastructure/persistence/issue-report.typeorm-entity';

@ApiExcludeController()
@InternalOnly()
@Controller('internal/issues/counts')
export class IssueReportCountsInternalController {
  constructor(
    @InjectRepository(IssueReportTypeormEntity)
    private readonly issues: Repository<IssueReportTypeormEntity>,
  ) {}

  @Get()
  async counts(@Query('contractIds') input: string) {
    const ids =
      typeof input === 'string'
        ? [...new Set(input.toLowerCase().split(','))]
        : [];
    if (!ids.length || ids.length > 100 || !ids.every(isValidUuid)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED' });
    }
    return this.issues
      .createQueryBuilder('issue')
      .select('issue.contractId', 'contractId')
      .addSelect("count(*) FILTER (WHERE issue.status = 'open')::int", 'open')
      .addSelect(
        "count(*) FILTER (WHERE issue.urgency IN ('HIGH', 'EMERGENCY'))::int",
        'urgent',
      )
      .addSelect('count(*)::int', 'active')
      .where('issue.contractId IN (:...ids)', { ids })
      .andWhere('issue.isDeleted = false')
      .andWhere("issue.status IN ('open', 'in_progress')")
      .groupBy('issue.contractId')
      .getRawMany<{
        contractId: string;
        open: number;
        urgent: number;
        active: number;
      }>();
  }
}
