import {
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
} from 'class-validator';
import {
  PROJECT_CATEGORIES,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
} from '../schemas/project.schema';
import type {
  ProjectCategory,
  ProjectPriority,
  ProjectStatus,
} from '../schemas/project.schema';

export class CreateProjectDto {
  @IsString() name: string;
  @IsIn(PROJECT_CATEGORIES) category: ProjectCategory;
  @IsString() description: string;
  @IsOptional() @IsIn(PROJECT_STATUSES) status?: ProjectStatus;
  @IsIn(PROJECT_PRIORITIES) priority: ProjectPriority;
  @IsDateString() dueDate: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsMongoId({ each: true })
  memberIds?: string[];
}
