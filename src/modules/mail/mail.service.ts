import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class MailService {
  private resendClient?: Resend;

  constructor(private config: ConfigService) {}

  // Constructed lazily (rather than in the constructor) so that modules which
  // transitively depend on MailService can still boot when RESEND_API_KEY is
  // unset (e.g. local dev before Resend is configured, or CI) — the Resend
  // SDK throws immediately if no key is available at construction time.
  private get resend(): Resend {
    if (!this.resendClient) {
      this.resendClient = new Resend(this.config.get<string>('resend.apiKey'));
    }
    return this.resendClient;
  }

  async sendOtpEmail(to: string, code: string): Promise<void> {
    await this.resend.emails.send({
      from: this.config.get<string>('resend.fromEmail')!,
      to,
      subject: 'Your Bethy verification code',
      html: `<p>Your verification code is <strong>${code}</strong>. It expires in 10 minutes.</p>`,
    });
  }

  async sendInviteEmail(to: string, inviteUrl: string): Promise<void> {
    await this.resend.emails.send({
      from: this.config.get<string>('resend.fromEmail')!,
      to,
      subject: "You've been invited to Bethy",
      html: `<p>You've been invited to join a team on Bethy. <a href="${inviteUrl}">Accept your invite</a>.</p>`,
    });
  }
}
