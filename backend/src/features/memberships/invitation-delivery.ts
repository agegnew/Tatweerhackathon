export type InvitationDeliveryStatus = 'QUEUED' | 'SIMULATED' | 'SENT';

export interface InvitationMessage {
  invitationId: string;
  businessId: string;
  businessName: string;
  /** Normalized destination (E.164 phone or lowercase email). */
  destination: string;
  kind: 'PHONE' | 'EMAIL';
  /** The only copy of the raw invitation token; the database keeps its hash. */
  token: string;
  /** Business-app path the invitee opens (`/business/invite/{token}`); it posts to POST /v1/invitations/{token}/accept. */
  acceptPath: string;
  expiresAt: Date;
}

/**
 * Delivers an employee invitation to the invited verified contact (03 §7). The raw token leaves the
 * server exactly once, through this port; the API response never contains it.
 */
export abstract class InvitationDelivery {
  abstract readonly name: string;
  /** Status recorded on the invitation when delivery is handed to this adapter. */
  abstract readonly deliveryStatus: InvitationDeliveryStatus;
  abstract readonly available: boolean;
  abstract send(message: InvitationMessage): Promise<void>;
}

/**
 * Development/demo inbox (same adapter family as the dev OTP inbox; production configuration refuses
 * it). Keeps the latest messages per destination in memory so local tests and demos can accept.
 */
export class DevInboxInvitationDelivery extends InvitationDelivery {
  readonly name = 'dev-inbox';
  readonly deliveryStatus = 'SIMULATED' as const;
  readonly available = true;
  private readonly inbox = new Map<string, InvitationMessage[]>();

  async send(message: InvitationMessage): Promise<void> {
    const list = this.inbox.get(message.destination) ?? [];
    list.push(message);
    this.inbox.set(message.destination, list.slice(-10));
  }

  latest(destination: string): InvitationMessage | undefined {
    const list = this.inbox.get(destination);
    return list?.[list.length - 1];
  }
}

/** No contact-delivery provider configured: invitations are refused honestly (503), never faked. */
export class DisabledInvitationDelivery extends InvitationDelivery {
  readonly name = 'disabled';
  readonly deliveryStatus = 'QUEUED' as const;
  readonly available = false;

  async send(): Promise<void> {
    throw new Error('Invitation delivery provider is not configured');
  }
}
