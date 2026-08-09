import {
  IsBoolean,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
} from 'class-validator';
import type { MessageLabel } from '../schemas/message.schema';

const MESSAGE_LABELS: MessageLabel[] = [
  'Project',
  'Client',
  'Meeting',
  'GitHub',
  'Update',
  'Strategy',
];

export class CreateMessageDto {
  @IsMongoId()
  toUserId: string;

  @IsString()
  subject: string;

  @IsString()
  body: string;

  @IsOptional()
  @IsIn(MESSAGE_LABELS)
  label?: MessageLabel;

  @IsOptional()
  @IsBoolean()
  draft?: boolean;
}
