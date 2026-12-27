import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { IsUuid } from 'shared/presentation/validators/is-uuid.decorator';
import { IssueUrgency } from '../../../domain/enums/issue-urgency.enum';
import { IssueCategory } from '../../../domain/enums/issue-category.enum';
import { IssueStatus } from '../../../domain/enums/issue-status.enum';

export class IssueReportListFilterRequestDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUuid()
  roomId?: Uuid;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUuid()
  buildingId?: Uuid;
  @ApiPropertyOptional({ enum: IssueStatus })
  @IsOptional()
  @IsEnum(IssueStatus)
  status?: IssueStatus;
  @ApiPropertyOptional({ enum: IssueUrgency })
  @IsOptional()
  @IsEnum(IssueUrgency)
  urgency?: IssueUrgency;
  @ApiPropertyOptional({ enum: IssueCategory })
  @IsOptional()
  @IsEnum(IssueCategory)
  category?: IssueCategory;
}
