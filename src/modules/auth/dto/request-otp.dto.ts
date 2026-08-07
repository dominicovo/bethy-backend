import { IsEmail, IsIn } from 'class-validator';

export class RequestOtpDto {
  @IsEmail() email: string;
  @IsIn(['signup', 'reset']) purpose: 'signup' | 'reset';
}
