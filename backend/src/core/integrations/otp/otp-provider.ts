export interface OtpDelivery {
  /** Normalized destination, e.g. +971501234567 or user@example.com. */
  destination: string;
  kind: 'PHONE' | 'EMAIL';
  code: string;
  purpose: 'LOGIN' | 'LINK_IDENTITY' | 'STEP_UP';
  expiresAt: Date;
}

/** OtpProvider adapter (09-SYSTEM-ARCHITECTURE §5). Generic responses; never reveals account existence. */
export abstract class OtpProvider {
  abstract readonly name: string;
  abstract send(delivery: OtpDelivery): Promise<{ providerReference: string }>;
}

/**
 * Development inbox: keeps the latest code per destination in memory so local tests and demos can
 * sign in without SMS/email. Refused in production by configuration validation (parseEnv).
 */
export class DevInboxOtpProvider extends OtpProvider {
  readonly name = 'dev-inbox';
  private readonly inbox = new Map<string, OtpDelivery[]>();

  async send(delivery: OtpDelivery): Promise<{ providerReference: string }> {
    const list = this.inbox.get(delivery.destination) ?? [];
    list.push(delivery);
    this.inbox.set(delivery.destination, list.slice(-10));
    return { providerReference: `dev-${Date.now()}` };
  }

  latest(destination: string): OtpDelivery | undefined {
    const list = this.inbox.get(destination);
    return list?.[list.length - 1];
  }
}

export class DisabledOtpProvider extends OtpProvider {
  readonly name = 'disabled';
  async send(): Promise<{ providerReference: string }> {
    throw new Error('OTP delivery provider is not configured');
  }
}
