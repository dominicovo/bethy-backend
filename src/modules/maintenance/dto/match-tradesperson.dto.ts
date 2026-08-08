import { IsDateString, IsMongoId, IsNumber, Min } from 'class-validator';

export class MatchTradespersonDto {
  @IsMongoId() tradespersonId: string;
  @IsDateString() scheduledAt: string;
  @IsNumber() @Min(0) feeEstimate: number;
}
