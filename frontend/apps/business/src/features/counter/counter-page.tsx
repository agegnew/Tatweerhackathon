'use client';

// /business/[businessId]/counter (biz-sell §2.5, FE-021, FE-024): scan or type the code on the customer's phone to
// redeem a reward or add a visit / experience stamp, and hand over ready pickups. Tabs follow the role's
// permissions; a code of another kind switches tab. After a result the camera pauses until "Scan next", so one code
// is never submitted twice. A repeated reward confirm is shown as "already redeemed", never as a second success.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { Branch } from '@liwa/api-client';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Banner, Button, ConfirmSheet, ErrorState, Field, Input, PageHeader, SegmentedControl, Select, Sheet } from '@liwa/ui';
import { IconAlert, IconCheckCircle, IconChevronDown, IconStore } from '@liwa/ui/icons';
import type { ProofPurpose } from '@liwa/utils';
import { api, errorStatus, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { readBiz, writeBiz } from '@/core/storage';
import { NoAccess } from '@/core/shell/no-access';
import { isDefinitive, useActionErrorText } from '@/features/orders';
import { classifyCode, type Classified, type ScanTab } from './classify';
import { counterCopy } from './copy';
import { dubaiSlot, occurrenceKey, rememberName, slug, type SessionChoice } from './keys';
import { PickupsTab } from './pickups-tab';
import { QrScanner } from './qr-scanner';
import s from './counter.module.css';

type Tab = ScanTab | 'pickups';
type Pending = Extract<Classified, { ok: true }>;
type Result = { tone: 'success' | 'danger'; text?: string; error?: unknown };

const SCAN_TABS: readonly ScanTab[] = ['reward', 'visit', 'experience'];
const SESSIONS: readonly SessionChoice[] = ['now', 'morning', 'afternoon', 'evening', 'custom'];

export function CounterPage() {
  const biz = useBusiness();
  const allowed: Record<ScanTab, boolean> = {
    reward: biz.can('rewards.redeem'),
    visit: biz.can('visits.verify'),
    experience: biz.can('experiences.verify'),
  };
  const pickups = biz.can('orders.fulfill') && biz.can('orders.read');
  const tabs: Tab[] = [...SCAN_TABS.filter((k) => allowed[k]), ...(pickups ? (['pickups'] as const) : [])];
  if (tabs.length === 0) return <NoAccess kind="section" section="counter" />;
  return <Counter tabs={tabs} allowed={allowed} />;
}

function Counter({ tabs, allowed }: { tabs: Tab[]; allowed: Record<ScanTab, boolean> }) {
  const t = useT(counterCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const { businessId } = biz;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const errText = useActionErrorText();
  const { keyFor, reset } = useIntentKey();

  const fromUrl = params.get('tab') as Tab | null;
  const tab: Tab = fromUrl && tabs.includes(fromUrl) ? fromUrl : tabs[0];
  const setTab = (next: Tab) => {
    const qs = new URLSearchParams(params.toString());
    if (next === tabs[0]) qs.delete('tab');
    else qs.set('tab', next);
    const str = qs.toString();
    router.replace(str ? `${pathname}?${str}` : pathname, { scroll: false });
  };

  const branches = useMemo(() => biz.branches.filter((b) => b.status === 'ACTIVE'), [biz.branches]);
  const branchId = biz.activeBranchId && branches.some((b) => b.id === biz.activeBranchId) ? biz.activeBranchId : (branches[0]?.id ?? null);
  const branch = branches.find((b) => b.id === branchId) ?? null;
  const [branchSheet, setBranchSheet] = useState(false);

  const [pending, setPending] = useState<Pending | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [confirmError, setConfirmError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cameraOff, setCameraOff] = useState(false);
  const [cameraTry, setCameraTry] = useState(0);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState('');
  const [bareAs, setBareAs] = useState<ProofPurpose>(tab === 'experience' ? 'EXPERIENCE' : 'VISIT');
  const [rewardTitle, setRewardTitle] = useState<string | null>(null);

  const [names, setNames] = useState<string[]>(() => {
    try {
      const v = JSON.parse(readBiz(`${businessId}.experiences`, 'local') ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 8) : [];
    } catch {
      return [];
    }
  });
  const [expName, setExpName] = useState(() => names[0] ?? '');
  const [session, setSession] = useState<SessionChoice>('now');
  const [customSession, setCustomSession] = useState('');

  const scanTab: ScanTab = tab === 'pickups' ? 'visit' : tab;
  const bareTyped = manualText.trim() !== '' && !/^LIWA/i.test(manualText.trim());
  const bareChoices = (['VISIT', 'EXPERIENCE'] as const).filter((p) => allowed[p === 'VISIT' ? 'visit' : 'experience']);
  const bareType: ProofPurpose | undefined = bareChoices.length > 1 ? bareAs : bareChoices[0];

  function handleCode(raw: string, manual = false) {
    setNotice(null);
    setConfirmError(null);
    const c = classifyCode(raw, scanTab, businessId, allowed, manual && bareTyped && tab !== 'reward' ? bareType : undefined);
    if (!c.ok) {
      setResult({ tone: 'danger', text: t(c.reason) });
      return;
    }
    if (c.tab !== tab) {
      setTab(c.tab);
      setNotice(t('switched', { tab: t(`tabs.${c.tab}`) }));
    }
    if (c.tab !== 'reward' && !branchId) {
      setResult({ tone: 'danger', text: t('noBranch') });
      return;
    }
    setRewardTitle(null);
    setPending(c);
    if (c.tab === 'reward') void loadRewardTitle(c.redemptionId);
  }

  /** What the reward is (backend addition B8); quietly absent on servers without it. */
  async function loadRewardTitle(redemptionId: string) {
    try {
      const res = await api.get<{ data: { reward?: { title?: { en?: string; ar?: string } } } }>(
        `/businesses/${businessId}/reward-redemptions/${redemptionId}`,
        { quiet: true },
      );
      const title = res.data.reward?.title;
      setRewardTitle(title ? pickText(title, locale).text || null : null);
    } catch {
      setRewardTitle(null);
    }
  }

  const sessionKey = occurrenceKey(session, customSession);
  const expKey = slug(expName);
  const sessionReady = session !== 'custom' || customSession.trim().length > 0;

  async function confirm() {
    if (!pending) return;
    setConfirmError(null);
    try {
      if (pending.tab === 'reward') {
        const body = { redemptionToken: pending.token };
        await api.post(`/businesses/${businessId}/reward-redemptions/${pending.redemptionId}/confirm`, body, {
          idempotencyKey: keyFor({ id: pending.redemptionId, ...body }),
        });
        reset();
        setResult({ tone: 'success', text: t('reward.done') });
      } else if (pending.tab === 'visit') {
        const body = { branchId, visitorProof: pending.token };
        const res = await api.post<{ data: { localDate?: string } }>(`/businesses/${businessId}/visits`, body, { idempotencyKey: keyFor(body) });
        reset();
        const date = res.data.localDate ? f.date(`${res.data.localDate}T12:00:00+04:00`) : f.date(new Date());
        setResult({ tone: 'success', text: t('visit.done', { date }) });
      } else {
        const body = { branchId, visitorProof: pending.token, experienceKey: expKey, occurrenceKey: sessionKey };
        await api.post(`/businesses/${businessId}/experience-attendances`, body, { idempotencyKey: keyFor(body) });
        reset();
        const next = rememberName(names, expName);
        setNames(next);
        writeBiz(`${businessId}.experiences`, JSON.stringify(next), 'local');
        setResult({ tone: 'success', text: t('experience.done') });
      }
      setPending(null);
    } catch (err) {
      if (!isDefinitive(err)) {
        // No answer: keep the sheet open; the retry replays with the same key.
        setConfirmError(err);
        return;
      }
      reset();
      const text =
        errorStatus(err) === 404
          ? pending.tab === 'reward'
            ? t('reward.notFound')
            : t('visit.notFound')
          : errText(err);
      setPending(null);
      setResult({ tone: 'danger', text, error: text ? undefined : err });
    }
  }

  function scanNext() {
    setResult(null);
    setPending(null);
    setNotice(null);
    setManualText('');
    setConfirmError(null);
  }

  const confirmTitle = !pending
    ? ''
    : pending.tab === 'reward'
      ? t('reward.confirmTitle')
      : pending.tab === 'visit'
        ? t('visit.confirmTitle', { branch: branch?.name ?? '' })
        : t('experience.confirmTitle');

  const sessionLabel = (choice: SessionChoice) =>
    choice === 'now' ? t('experience.sessionNow', { time: `${dubaiSlot().hour}:00` }) : t(`experience.${choice}`);

  const confirmBody = !pending
    ? undefined
    : pending.tab === 'reward'
      ? rewardTitle
        ? `${t('reward.named', { title: rewardTitle })}. ${t('reward.checkPhone')}`
        : t('reward.checkPhone')
      : pending.tab === 'visit'
        ? t('visit.body')
        : expName.trim() && sessionReady
          ? t('experience.body', {
              experience: expName.trim(),
              session: session === 'custom' ? customSession.trim() : sessionLabel(session),
              branch: branch?.name ?? '',
            })
          : t('experience.nameFirst');

  return (
    <div className={s.page}>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={tab !== 'reward' && branch ? <BranchButton branch={branch} many={branches.length > 1} onOpen={() => setBranchSheet(true)} /> : undefined}
      />

      {tabs.length > 1 && (
        <SegmentedControl<Tab>
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => {
            setTab(v);
            if (v === 'visit') setBareAs('VISIT');
            if (v === 'experience') setBareAs('EXPERIENCE');
            scanNext();
          }}
          options={tabs.map((v) => ({ value: v, label: t(`tabs.${v}`) }))}
        />
      )}

      {notice && (
        <p className={s.notice} role="status">
          {notice}
        </p>
      )}

      {tab === 'pickups' ? (
        <PickupsTab branchId={branches.length > 1 ? branchId : null} branchName={branch?.name ?? null} />
      ) : (
        <>
          {tab !== 'reward' && !branch && <Banner tone="danger">{t('noBranch')}</Banner>}

          {tab === 'experience' && (
            <div className={s.fields}>
              <Field label={t('experience.name')} hint={t('experience.nameHint')}>
                <Input
                  value={expName}
                  onChange={(e) => setExpName(e.target.value)}
                  maxLength={100}
                  autoComplete="off"
                  enterKeyHint="done"
                  list="counter-experiences"
                />
              </Field>
              <datalist id="counter-experiences">
                {names.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <Field label={t('experience.session')}>
                <Select
                  value={session}
                  onChange={(e) => setSession(e.target.value as SessionChoice)}
                  options={SESSIONS.map((c) => ({ value: c, label: sessionLabel(c) }))}
                />
              </Field>
              {session === 'custom' && (
                <Field label={t('experience.customLabel')} hint={t('experience.customHint')}>
                  <Input value={customSession} onChange={(e) => setCustomSession(e.target.value)} maxLength={80} autoComplete="off" enterKeyHint="done" />
                </Field>
              )}
            </div>
          )}

          {result ? (
            <div className={s.result} data-tone={result.tone} role="status" aria-live="polite">
              <span className={s.resultIcon} aria-hidden="true">
                {result.tone === 'success' ? <IconCheckCircle size={32} /> : <IconAlert size={32} />}
              </span>
              {result.text ? <p className={s.resultText}>{result.text}</p> : <ErrorState error={result.error} />}
              <Button variant="primary" size="l" block onClick={scanNext}>
                {t('next')}
              </Button>
            </div>
          ) : (
            <div className={s.scanArea}>
              <strong>{t('scan')}</strong>
              {!cameraOff ? (
                <QrScanner
                  key={cameraTry}
                  active={!pending}
                  onCode={(text) => handleCode(text)}
                  onUnavailable={() => {
                    setCameraOff(true);
                    setManualOpen(true);
                  }}
                />
              ) : (
                <>
                  <p className={s.help}>{t('cameraOff')}</p>
                  <Button
                    variant="secondary"
                    size="m"
                    onClick={() => {
                      setCameraOff(false);
                      setCameraTry((n) => n + 1);
                    }}
                  >
                    {t('cameraRetry')}
                  </Button>
                </>
              )}
              <p className={s.help}>{t(`scanHelp.${tab}`)}</p>
              <Button variant="ghost" size="m" aria-expanded={manualOpen} onClick={() => setManualOpen((v) => !v)}>
                {manualOpen ? t('hideTyping') : t('typeInstead')}
              </Button>
              {manualOpen && (
                <form
                  className={s.manual}
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (manualText.trim()) handleCode(manualText, true);
                  }}
                >
                  <Field label={t('code')} hint={t('codeHint')}>
                    <Input
                      className={s.codeInput}
                      value={manualText}
                      onChange={(e) => setManualText(e.target.value)}
                      autoCapitalize="off"
                      autoCorrect="off"
                      autoComplete="off"
                      spellCheck={false}
                      enterKeyHint="go"
                      dir="ltr"
                      maxLength={1024}
                    />
                  </Field>
                  {bareTyped && tab !== 'reward' && bareChoices.length > 1 && (
                    <fieldset className={s.radioList}>
                      <legend>{t('codeType')}</legend>
                      {bareChoices.map((c) => (
                        <label key={c} className={s.radioRow}>
                          <input type="radio" name="bare-type" checked={bareAs === c} onChange={() => setBareAs(c)} />
                          <span>{t(`tabs.${c === 'VISIT' ? 'visit' : 'experience'}`)}</span>
                          <span />
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <Button type="submit" variant="primary" size="l" block disabled={!manualText.trim()}>
                    {t('use')}
                  </Button>
                </form>
              )}
            </div>
          )}
        </>
      )}

      <ConfirmSheet
        open={pending !== null}
        onClose={() => {
          setPending(null);
          setConfirmError(null);
        }}
        title={confirmTitle}
        body={confirmBody}
        tone="green"
        confirmLabel={pending?.tab === 'reward' ? t('reward.confirm') : pending?.tab === 'visit' ? t('visit.confirm') : t('experience.confirm')}
        confirmDisabled={pending?.tab === 'experience' && (!expKey || !sessionReady)}
        onConfirm={confirm}
        error={confirmError ? <ErrorState error={confirmError} title={isApiError(confirmError) ? errText(confirmError) : undefined} /> : undefined}
      />

      <Sheet open={branchSheet} onClose={() => setBranchSheet(false)} title={t('chooseBranch')} variant="bottom" size="s">
        <div className={s.radioList} role="radiogroup" aria-label={t('chooseBranch')}>
          {branches.map((b) => (
            <label key={b.id} className={s.radioRow}>
              <input
                type="radio"
                name="counter-branch"
                checked={b.id === branchId}
                onChange={() => {
                  biz.setActiveBranchId(b.id);
                  setBranchSheet(false);
                }}
              />
              <span dir="auto">{b.name}</span>
              {b.isOpenNow === false ? <span className={s.pill}>{t('closedNow')}</span> : <span />}
            </label>
          ))}
        </div>
      </Sheet>
    </div>
  );
}

function BranchButton({ branch, many, onOpen }: { branch: Branch; many: boolean; onOpen: () => void }) {
  const t = useT(counterCopy);
  const content = (
    <>
      <IconStore size={18} aria-hidden="true" />
      <span className={s.branchName} dir="auto">
        {branch.name}
      </span>
      {branch.isOpenNow === false && <span className={s.pill}>{t('closedNow')}</span>}
      {many && <IconChevronDown size={16} aria-hidden="true" />}
    </>
  );
  return many ? (
    <button type="button" className={s.branchButton} onClick={onOpen} aria-haspopup="dialog" aria-label={`${t('branch')}: ${branch.name}`}>
      {content}
    </button>
  ) : (
    <span className={s.branchButton} data-static="">
      {content}
    </span>
  );
}
