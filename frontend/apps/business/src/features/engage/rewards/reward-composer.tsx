'use client';

// Passport reward composer: /offers/rewards/new and /offers/rewards/[rewardId] (biz-engage §3.2.3). Drafts are
// editable; an active, paused or ended reward is shown read-only (visitors keep the terms they earned). The body
// always names this business as the only place to redeem.
import { useRouter } from 'next/navigation';
import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, Field, Input, Notice, PageHeader, StatusChip, Textarea, toast } from '@liwa/ui';
import { IconGift } from '@liwa/ui/icons';
import { isForbidden, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import {
  activateReward,
  createReward,
  fetchCatalog,
  fetchChallenges,
  fetchRewards,
  updateRewardDraft,
  type CatalogProduct,
  type Challenge,
  type Reward,
  type RewardInput,
} from '../shared/api';
import { currentTime, useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { codeOf, detailsOf, useProblem, type Problem } from '../shared/errors';
import { REWARD_TONE, rewardState } from '../shared/states';
import { BilingualFields, ChoiceTiles, NotVerifiedNote, ProblemText, RadioRows, StepCard, sharedStyles as sh, useBeforeUnload } from '../shared/ui';
import { OfferComposerSkeleton } from '../offers/offer-composer';
import { rewardsCopy } from './copy';
import {
  REWARD_KINDS,
  emptyRewardForm,
  fundableChallenges,
  rewardToForm,
  validateReward,
  type RewardErrorKey,
  type RewardErrors,
  type RewardField,
  type RewardForm,
  type RewardKindChoice,
} from './reward-form';
import { useChallengeRule } from './rewards-list';

export function RewardComposerPage({ rewardId }: { rewardId?: string }) {
  const t = useT(rewardsCopy);
  const biz = useBusiness();
  const now = useClock();
  const canRead = biz.canAny('rewards.read', 'rewards.manage');
  const rewards = useBusinessQuery(canRead && rewardId ? ['engage', 'rewards'] : null, (signal) => fetchRewards(biz.businessId, signal));
  const challenges = useBusinessQuery(canRead ? ['engage', 'challenges', biz.regionId] : null, (signal) =>
    fetchChallenges(biz.businessId, biz.regionId, signal),
  );
  const canCatalog = biz.can('products.read');
  const catalog = useBusinessQuery(canCatalog ? ['engage', 'catalog'] : null, (signal) => fetchCatalog(biz.businessId, signal));
  const listHref = `/${biz.businessId}/offers?tab=rewards`;
  const back = <BackLink href={listHref}>{t('composer.back')}</BackLink>;

  if (!canRead || (rewards.error && isForbidden(rewards.error))) return <NoAccess kind="section" section="offers" />;
  if (rewards.error && !rewards.data) {
    return (
      <div className={sh.composer}>
        <PageHeader back={back} title={t('composer.editTitle')} />
        <ErrorState error={rewards.error} onRetry={rewards.reload} />
      </div>
    );
  }
  if (now === null || rewards.loading || challenges.loading || (rewardId && !rewards.data)) return <OfferComposerSkeleton />;

  const existing = rewardId ? rewards.data?.find((r) => r.id === rewardId) : undefined;
  if (rewardId && !existing) {
    return (
      <div className={sh.composer}>
        <PageHeader back={back} title={t('composer.editTitle')} />
        <EmptyState
          icon={<IconGift size={26} />}
          title={t('composer.notFoundTitle')}
          body={t('composer.notFoundBody')}
          action={
            <ButtonLink href={listHref} variant="primary">
              {t('composer.back')}
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const fundable = fundableChallenges(challenges.data?.regional ?? [], challenges.data?.shop ?? [], biz.businessId, now);
  // A stored reward keeps showing its challenge even after that challenge closed.
  const all = [...(challenges.data?.regional ?? []), ...(challenges.data?.shop ?? [])];
  const linked = existing?.challengeId ? all.find((c) => c.id === existing.challengeId) : undefined;
  const options = linked && !fundable.some((c) => c.id === linked.id) ? [linked, ...fundable] : fundable;
  const initial = existing ? rewardToForm(existing) : emptyRewardForm(now, fundable.length === 1 ? fundable[0].id : '');

  return (
    <RewardEditor
      key={existing ? `${existing.id}:${existing.status}` : 'new'}
      initial={initial}
      reward={existing ?? null}
      now={now}
      challenges={options}
      shopChallengeIds={new Set((challenges.data?.shop ?? []).map((c) => c.id))}
      challengesError={challenges.error}
      catalog={catalog.data}
      canCatalog={canCatalog}
      listHref={listHref}
    />
  );
}

const STEP_OF: Record<RewardField, string> = {
  challengeId: 'reward-earned',
  percent: 'reward-what',
  amount: 'reward-what',
  minSpend: 'reward-what',
  variantIds: 'reward-what',
  instructions: 'reward-redeem',
  quantity: 'reward-how-many',
  validUntil: 'reward-how-many',
  funding: 'reward-funding',
  titleEn: 'reward-name',
  titleAr: 'reward-name',
};
const FIELD_ORDER = Object.keys(STEP_OF) as RewardField[];

interface EditorProps {
  initial: RewardForm;
  reward: Reward | null;
  now: number;
  challenges: Challenge[];
  shopChallengeIds: Set<string>;
  challengesError: unknown;
  catalog: CatalogProduct[] | undefined;
  canCatalog: boolean;
  listHref: string;
}

function RewardEditor({ initial, reward, now, challenges, shopChallengeIds, challengesError, catalog, canCatalog, listHref }: EditorProps) {
  const t = useT(rewardsCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const router = useRouter();
  const biz = useBusiness();
  const problemOf = useProblem();
  const ruleOf = useChallengeRule();
  const createKey = useIntentKey();
  const activateKey = useIntentKey();

  const [form, setForm] = useState<RewardForm>(initial);
  const [current, setCurrent] = useState<Reward | null>(reward);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const [attempt, setAttempt] = useState<'draft' | 'activate' | null>(null);
  const [serverErrors, setServerErrors] = useState<RewardErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<'draft' | 'activate' | null>(null);
  const [leaving, setLeaving] = useState(false);

  const state = current ? rewardState(current, now) : 'DRAFT';
  const canManage = biz.can('rewards.manage');
  const readOnly = !canManage || state !== 'DRAFT';
  const dirty = JSON.stringify(form) !== baseline;
  useBeforeUnload(dirty && !readOnly);

  const checked = validateReward(form, biz.businessId, now, { activate: attempt === 'activate' });
  const errors: RewardErrors = { ...serverErrors, ...(attempt ? checked.errors : {}) };
  const err = (field: RewardField) => (errors[field] ? t(`err.${errors[field]}` as `err.${RewardErrorKey}`) : undefined);

  function set<K extends keyof RewardForm>(key: K, value: RewardForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setServerErrors({});
    setProblem(null);
  }

  const products = useMemo(() => {
    const rows: Array<{ id: string; name: string; lang: string; price: number }> = [];
    for (const pr of catalog ?? []) {
      if (pr.status !== 'ACTIVE') continue;
      const name = pickText(pr.name, locale);
      for (const v of pr.variants) {
        if (v.active === false) continue;
        rows.push({ id: v.id, name: pr.variants.length > 1 && v.label ? `${name.text} · ${v.label}` : name.text, lang: name.lang, price: v.priceMinor });
      }
    }
    return rows;
  }, [catalog, locale]);

  function scrollToFirst(errs: RewardErrors) {
    const field = FIELD_ORDER.find((k) => errs[k]);
    if (!field) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(STEP_OF[field])?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  async function submit(activate: boolean) {
    setAttempt(activate ? 'activate' : 'draft');
    setProblem(null);
    setServerErrors({});
    const res = validateReward(form, biz.businessId, currentTime(), { activate });
    if (!res.input) {
      setProblem({ text: t('err.fixFields') });
      scrollToFirst(res.errors);
      return;
    }
    await save(res.input, activate);
  }

  async function save(input: RewardInput, activate: boolean) {
    setBusy(activate ? 'activate' : 'draft');
    let saved = current;
    try {
      if (!saved) {
        saved = await createReward(biz.businessId, input, createKey.keyFor(input));
        createKey.reset();
        setCurrent(saved);
        window.history.replaceState(null, '', window.location.pathname.replace(/\/new\/?$/, `/${saved.id}`));
      } else if (dirty) {
        saved = await updateRewardDraft(biz.businessId, saved.id, input);
        setCurrent(saved);
      }
      setBaseline(JSON.stringify(form));
      if (activate) {
        const active = await activateReward(biz.businessId, saved.id, activateKey.keyFor({ activate: saved.id }));
        activateKey.reset();
        setCurrent(active);
        toast.success(t('toast.activated'));
        router.push(listHref);
        return;
      }
      toast.success(t('toast.draftSaved'));
    } catch (e) {
      const code = codeOf(e);
      const mapped: RewardErrors = {};
      for (const d of detailsOf(e)) {
        const field = typeof d.field === 'string' ? d.field : '';
        if (field === 'validUntil') mapped.validUntil = 'validUntil';
        else if (field === 'challengeId') mapped.challengeId = 'badChallenge';
        else if (field === 'fundingReference') mapped.funding = 'funding';
        else if (field.startsWith('terms.eligibleVariantIds')) mapped.variantIds = 'products';
        else if (field.startsWith('terms.redemptionInstructions')) mapped.instructions = 'instructions';
        else if (field === 'quantityCap') mapped.quantity = 'quantity';
        else if (field.startsWith('title')) mapped.titleEn = 'title';
      }
      if (code === 'UNFUNDED_REWARD') mapped.funding = 'funding';
      if (code === 'INVALID_REWARD_TERMS' && Object.keys(mapped).length === 0) {
        if (form.kind === 'DISCOUNT') mapped[form.discountType === 'PERCENT' ? 'percent' : 'amount'] = 'percentOrAmount';
        else if (form.kind === 'PRODUCT') mapped.variantIds = 'products';
      }
      if (Object.keys(mapped).length) {
        setServerErrors(mapped);
        setProblem({ text: t('err.fixFields') });
        scrollToFirst(mapped);
        return;
      }
      setProblem(
        problemOf(e, {
          REWARD_CAPACITY_EXHAUSTED: t('err.exhausted', { cap: input.quantityCap }),
          REWARD_NOT_DRAFT: t('composer.notDraft'),
          INELIGIBLE: t('err.badChallenge'),
        }),
      );
    } finally {
      setBusy(null);
    }
  }

  function onBack(e: MouseEvent<HTMLAnchorElement>) {
    if (!dirty || readOnly) return;
    e.preventDefault();
    setLeaving(true);
  }

  const title = !current ? t('composer.newTitle') : readOnly ? t('composer.viewTitle') : t('composer.editTitle');
  let bar: ReactNode = null;
  if (canManage && state === 'DRAFT') {
    bar = (
      <>
        <Button variant="secondary" size="l" loading={busy === 'draft'} disabled={busy !== null} onClick={() => void submit(false)}>
          {current ? t('btn.save') : t('btn.saveDraft')}
        </Button>
        <Button variant="primary" size="l" loading={busy === 'activate'} disabled={busy !== null || !biz.isVerified} onClick={() => void submit(true)}>
          {t('btn.activate')}
        </Button>
      </>
    );
  }

  return (
    <div className={p.form} data-action-bar={bar ? '' : undefined}>
      <PageHeader
        back={
          <BackLink href={listHref} onClick={onBack}>
            {t('composer.back')}
          </BackLink>
        }
        title={title}
        badges={current ? <StatusChip tone={REWARD_TONE[state]} label={t(`state.${state}`)} /> : undefined}
      />
      {!canManage && <Notice tone="info">{t('composer.readOnly')}</Notice>}
      {canManage && state !== 'DRAFT' && <Notice tone="info">{t('composer.notDraft')}</Notice>}
      {canManage && !readOnly && <NotVerifiedNote />}

      <fieldset className={sh.bareFieldset} disabled={readOnly}>
        <div className={sh.column}>
          <StepCard n={1} title={t('step.earnedBy')} id="reward-earned">
            {challenges.length === 0 ? (
              <p className={challengesError ? sh.dangerText : sh.note}>{challengesError ? t('challenge.failed') : t('challenge.none')}</p>
            ) : (
              <RadioRows
                legend={<span className="liwa-sr-only">{t('challenge.label')}</span>}
                value={form.challengeId || null}
                onChange={(v) => set('challengeId', v)}
                options={challenges.map((c) => ({
                  value: c.id,
                  label: `${pickText(c.title, locale).text} ${shopChallengeIds.has(c.id) ? t('shopChallenge') : t('liwaChallenge')}`,
                  help: `${ruleOf(c)} · ${t('challenge.dates', { start: f.date(c.startsAt), end: f.date(c.endsAt) })}`,
                }))}
                hint={t('challenge.help')}
                error={err('challengeId')}
              />
            )}
          </StepCard>

          <StepCard n={2} title={t('step.what')} id="reward-what">
            <ChoiceTiles<RewardKindChoice>
              legend={<span className="liwa-sr-only">{t('step.what')}</span>}
              value={form.kind}
              onChange={(k) => set('kind', k)}
              options={REWARD_KINDS.map((k) => ({ value: k, title: t(`kind.${k}`), body: t(`kindBody.${k}`) }))}
            />
            {form.kind === 'DISCOUNT' && (
              <>
                <RadioRows<'PERCENT' | 'AMOUNT'>
                  legend={<span className="liwa-sr-only">{t('kind.DISCOUNT')}</span>}
                  value={form.discountType}
                  onChange={(v) => set('discountType', v)}
                  options={[
                    { value: 'PERCENT', label: t('discountType.PERCENT') },
                    { value: 'AMOUNT', label: t('discountType.AMOUNT') },
                  ]}
                />
                <div className={sh.grid2}>
                  {form.discountType === 'PERCENT' ? (
                    <Field label={t('field.percent')} error={err('percent')}>
                      <Input value={form.percent} onChange={(e) => set('percent', e.target.value)} inputMode="decimal" autoComplete="off" dir="ltr" enterKeyHint="next" />
                    </Field>
                  ) : (
                    <Field label={t('field.amount')} error={err('amount')}>
                      <Input value={form.amount} onChange={(e) => set('amount', e.target.value)} inputMode="decimal" autoComplete="off" dir="ltr" enterKeyHint="next" />
                    </Field>
                  )}
                  <Field label={t('field.minSpend')} hint={t('field.minSpendHint')} error={err('minSpend')} optional>
                    <Input value={form.minSpend} onChange={(e) => set('minSpend', e.target.value)} inputMode="decimal" autoComplete="off" dir="ltr" enterKeyHint="next" />
                  </Field>
                </div>
              </>
            )}
            {form.kind === 'PRODUCT' &&
              (!canCatalog || products.length === 0 ? (
                <p className={sh.dangerText}>{err('variantIds') ?? t('err.products')}</p>
              ) : (
                <>
                  <p className={sh.hint}>{t('field.products')}</p>
                  <ul className={sh.checklist} aria-label={t('field.products')}>
                    {products.map((row) => (
                      <li key={row.id}>
                        <label className={sh.checkRow}>
                          <input
                            type="checkbox"
                            checked={form.variantIds.includes(row.id)}
                            onChange={(e) =>
                              set('variantIds', e.target.checked ? [...form.variantIds, row.id] : form.variantIds.filter((x) => x !== row.id))
                            }
                          />
                          <span className={sh.checkName} lang={row.lang} dir="auto">
                            {row.name}
                          </span>
                          <span className={sh.checkMeta}>{f.money(row.price)}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  {err('variantIds') && <p className={sh.fieldError}>{err('variantIds')}</p>}
                </>
              ))}
          </StepCard>

          <StepCard n={3} title={t('step.redeem')} id="reward-redeem">
            <Field label={t('field.instructions')} hint={t('field.instructionsHint')} error={err('instructions')}>
              <Textarea value={form.instructions} onChange={(e) => set('instructions', e.target.value)} maxLength={2000} rows={3} dir="auto" enterKeyHint="enter" />
            </Field>
          </StepCard>

          <StepCard n={4} title={t('step.howMany')} id="reward-how-many">
            <div className={sh.grid2}>
              <Field label={t('field.quantity')} error={err('quantity')}>
                <Input value={form.quantity} onChange={(e) => set('quantity', e.target.value)} inputMode="numeric" autoComplete="off" dir="ltr" enterKeyHint="next" />
              </Field>
              <Field label={t('field.validUntil')} hint={t('field.validHint')} error={err('validUntil')}>
                <Input type="date" value={form.validUntil} onChange={(e) => set('validUntil', e.target.value)} dir="ltr" className={sh.dateInput} />
              </Field>
            </div>
          </StepCard>

          <StepCard n={5} title={t('step.funding')} id="reward-funding">
            <Field label={t('field.funding')} hint={t('field.fundingHint')} error={err('funding')}>
              <Input value={form.funding} onChange={(e) => set('funding', e.target.value)} maxLength={200} autoComplete="off" dir="auto" enterKeyHint="next" />
            </Field>
          </StepCard>

          <StepCard n={6} title={t('step.name')} id="reward-name">
            <BilingualFields
              labelEn={te('text.titleEn')}
              labelAr={te('text.titleAr')}
              en={form.titleEn}
              ar={form.titleAr}
              showAr={form.showAr}
              onEn={(v) => set('titleEn', v)}
              onAr={(v) => set('titleAr', v)}
              onShowAr={(v) => set('showAr', v)}
              errorEn={err('titleEn')}
              errorAr={err('titleAr')}
              max={4000}
              soft={80}
              disabled={readOnly}
            />
          </StepCard>
        </div>
      </fieldset>

      {bar && (
        <div className={p.actionBar}>
          {problem && (
            <div className={p.actionBarText}>
              <ProblemText problem={problem} />
            </div>
          )}
          {bar}
        </div>
      )}

      <ConfirmSheet
        open={leaving}
        onClose={() => setLeaving(false)}
        title={te('common.unsavedTitle')}
        body={te('common.unsavedBody')}
        confirmLabel={te('common.leave')}
        cancelLabel={te('common.keepEditing')}
        tone="danger"
        onConfirm={() => {
          setLeaving(false);
          router.push(listHref);
        }}
      />
    </div>
  );
}
