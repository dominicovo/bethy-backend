import { IsString } from 'class-validator';

export class CompleteMaintenanceDto {
  @IsString() verificationNote: string;
}
