// What a scanned or typed counter code asks for (biz-sell §2.5, §4.5). Pure; unit-tested.
import { parseCounterCode, type ProofPurpose } from '@liwa/utils';

export type ScanTab = 'reward' | 'visit' | 'experience';

export type Classified =
  | { ok: true; tab: 'reward'; redemptionId: string; token: string }
  | { ok: true; tab: 'visit' | 'experience'; token: string }
  | { ok: false; reason: 'notLiwa' | 'otherBusiness' | 'checkinOff' | 'noPermission' | 'wholeReward' };

const BARE_TOKEN = /^[A-Za-z0-9_-]{32,256}$/;

/**
 * @param raw        the scanned text or what the person typed
 * @param current    the tab the person is on (a bare token is read for this tab, or for `bareAs`)
 * @param allowed    which scan tabs the member's role may use
 * @param bareAs     the type chosen for a bare token (radio under the manual field)
 */
export function classifyCode(
  raw: string,
  current: ScanTab,
  businessId: string,
  allowed: Record<ScanTab, boolean>,
  bareAs?: ProofPurpose,
): Classified {
  const text = raw.trim();
  const code = parseCounterCode(text);
  if (!code) {
    if (!BARE_TOKEN.test(text)) return { ok: false, reason: 'notLiwa' };
    const tab: ScanTab | null = bareAs ? (bareAs === 'VISIT' ? 'visit' : 'experience') : current === 'reward' ? null : current;
    if (!tab) return { ok: false, reason: 'wholeReward' };
    if (!allowed[tab]) return { ok: false, reason: 'noPermission' };
    return { ok: true, tab, token: text };
  }
  if (code.kind === 'CHECKIN') return { ok: false, reason: 'checkinOff' };
  if (code.kind === 'REDEEM') {
    if (code.businessId !== businessId.toLowerCase()) return { ok: false, reason: 'otherBusiness' };
    if (!allowed.reward) return { ok: false, reason: 'noPermission' };
    return { ok: true, tab: 'reward', redemptionId: code.redemptionId, token: code.token };
  }
  const tab: ScanTab = code.purpose === 'VISIT' ? 'visit' : 'experience';
  if (!allowed[tab]) return { ok: false, reason: 'noPermission' };
  return { ok: true, tab, token: code.token };
}
