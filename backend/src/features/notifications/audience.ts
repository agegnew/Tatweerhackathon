import { Audience, Channel, purposeOf, Sender, senderColumn, senderId } from './model';

/**
 * Consented-audience SQL for one sender/channel/audience (BR-040, 14-SECURITY §8). Membership always starts
 * from a CURRENT granted consent for exactly this sender, channel and purpose; follows and previous purchases
 * only narrow it, never widen it. Active channel suppressions, inactive accounts and recipients with no
 * reachable destination on the channel are excluded.
 *
 * Read-only projections: `follows` (BE-026, this workstream), `orders` (completed purchases),
 * `businesses` (region of a business), `user_identities` (destination existence) and `users` (status).
 *
 * Returns rows `(consent_id, user_id)`; `params` start at `$<first>`.
 */
export function audienceQuery(sender: Sender, channel: Channel, audience: Audience, first = 1): { sql: string; params: unknown[] } {
  const p = (i: number) => `$${first + i}`;
  const params: unknown[] = [senderId(sender), channel, purposeOf(sender)];
  const col = senderColumn(sender);

  let destination: string;
  switch (channel) {
    case 'IN_APP':
      destination = 'TRUE';
      break;
    case 'EMAIL':
      destination = `EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = c.user_id AND i.kind = 'EMAIL')`;
      break;
    case 'SMS':
      destination = `EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = c.user_id AND i.kind = 'PHONE')`;
      break;
    default:
      // No push endpoints are registered in this baseline: nobody is reachable by PUSH.
      destination = 'FALSE';
  }

  let narrowing = 'TRUE';
  if (audience === 'CONSENTED_FOLLOWERS') {
    narrowing =
      sender.kind === 'BUSINESS'
        ? `EXISTS (SELECT 1 FROM follows f WHERE f.user_id = c.user_id AND f.business_id = c.business_id)`
        : `EXISTS (SELECT 1 FROM follows f JOIN businesses b ON b.id = f.business_id
                    WHERE f.user_id = c.user_id AND b.region_id = c.region_id)`;
  } else if (audience === 'CONSENTED_PREVIOUS_CUSTOMERS') {
    narrowing =
      sender.kind === 'BUSINESS'
        ? `EXISTS (SELECT 1 FROM orders o WHERE o.customer_user_id = c.user_id AND o.business_id = c.business_id
                    AND o.status = 'COMPLETED')`
        : `EXISTS (SELECT 1 FROM orders o JOIN businesses b ON b.id = o.business_id
                    WHERE o.customer_user_id = c.user_id AND b.region_id = c.region_id AND o.status = 'COMPLETED')`;
  }

  const sql = `SELECT c.id AS consent_id, c.user_id
                 FROM communication_consents c
                 JOIN users u ON u.id = c.user_id AND u.status = 'ACTIVE'
                WHERE c.${col} = ${p(0)}::uuid AND c.channel = ${p(1)} AND c.purpose = ${p(2)} AND c.granted
                  AND NOT EXISTS (SELECT 1 FROM notification_suppressions s
                                   WHERE s.user_id = c.user_id AND s.channel = c.channel AND s.active)
                  AND ${destination}
                  AND ${narrowing}`;
  return { sql, params };
}
