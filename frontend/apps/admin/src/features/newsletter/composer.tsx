'use client';

// /admin/[regionId]/newsletter/new: who gets it, how it arrives (no push: nobody is reachable by push yet), subject,
// message, now or later, with a live preview of the in-app title ("{region}: {subject}"). "Review" saves the draft
// (the server counts the audience only for a saved draft) and opens the review sheet to send, schedule or keep it.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { isApiError, type Newsletter, type NewsletterInput } from '@liwa/api-client';
import { pickText, useT } from '@liwa/i18n';
import { BackLink, Button, Card, ErrorState, Field, Input, Notice, PageHeader, SegmentedControl, Textarea } from '@liwa/ui';
import { adminPath, api, newIdempotencyKey } from '@/core/api';
import { toZonedIso, useWhen, zonedParts } from '@/core/format';
import { useRegion } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { NoAccess } from '@/features/programs';
import { newsletterCopy } from './copy';
import { ReviewSheet, useRegionNameEn } from './review';
import s from './newsletter.module.css';

type Channel = 'IN_APP' | 'EMAIL' | 'SMS';
type Audience = NewsletterInput['audience'];
const CHANNELS: readonly Channel[] = ['IN_APP', 'EMAIL', 'SMS'];
const AUDIENCES: readonly Audience[] = ['CONSENTED_ALL', 'CONSENTED_FOLLOWERS', 'CONSENTED_PREVIOUS_CUSTOMERS'];
const YEAR_MS = 366 * 86_400_000;

export function NewsletterComposerPage() {
  const { can } = useRegion();
  if (!can('region.marketing.manage')) return <NoAccess section="nav.newsletter" needs={['region.marketing.manage']} />;
  return <Composer />;
}

function Composer() {
  const t = useT(newsletterCopy);
  const w = useWhen();
  const router = useRouter();
  const { regionId, region, zone } = useRegion();
  const regionName = pickText(region?.name, w.locale).text;
  const regionEn = useRegionNameEn();
  const [audience, setAudience] = useState<Audience>('CONSENTED_ALL');
  const [channel, setChannel] = useState<Channel>('IN_APP');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [date, setDate] = useState(() => zonedParts(new Date(Date.now() + 86_400_000).toISOString(), zone).date);
  const [time, setTime] = useState('10:00');
  const [errors, setErrors] = useState<{ subject?: string; body?: string; when?: string }>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [draft, setDraft] = useState<Newsletter | null>(null);
  const createKey = useRef<{ body: string; key: string } | null>(null);

  async function reviewDraft() {
    const found: typeof errors = {};
    const subj = subject.trim();
    const text = body.trim();
    if (!subj || subj.length > 300) found.subject = t('composer.check.subject');
    if (!text || text.length > 10_000) found.body = t('composer.check.message');
    let sendAt: string | undefined;
    if (when === 'later') {
      const iso = toZonedIso(date, time, zone);
      const at = iso ? Date.parse(iso) : NaN;
      if (!iso || !(at > Date.now()) || at > Date.now() + YEAR_MS) found.when = t('composer.check.when');
      else sendAt = iso;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const input: NewsletterInput = { channel, subject: subj, body: text, audience, ...(sendAt ? { sendAt } : {}) };
    const json = JSON.stringify(input);
    if (!createKey.current || createKey.current.body !== json) createKey.current = { body: json, key: newIdempotencyKey() };
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.requestMeta<{ data: Newsletter }>('POST', adminPath(regionId, 'newsletters'), { body: input, idempotencyKey: createKey.current.key });
      setDraft(res.body.data);
    } catch (err) {
      if (isApiError(err) && err.code === 'VALIDATION_ERROR') {
        const fe = err.fieldErrors;
        const mapped: typeof errors = {};
        if (fe.subject) mapped.subject = t('composer.check.subject');
        if (fe.body) mapped.body = t('composer.check.message');
        if (fe.sendAt) mapped.when = err.details.some((d) => d.code === 'too_far') ? t('errors.tooFar') : t('composer.check.when');
        if (Object.keys(mapped).length > 0) {
          setErrors(mapped);
          return;
        }
      }
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  const primary = (
    <Button variant="primary" size="l" block loading={busy} loadingLabel={t('composer.creating')} onClick={() => void reviewDraft()}>
      {t('composer.reviewButton')}
    </Button>
  );
  return (
    <div className={`${u.page} ${u.pageWide}`}>
      <BackLink href={`/${regionId}/newsletter`}>{t('composer.back')}</BackLink>
      <PageHeader title={t('composer.title')} />
      <div className={u.split}>
        <form
          className={u.stackLoose}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void reviewDraft();
          }}
        >
          <Card as="section" pad>
            <fieldset className={u.fieldset}>
              <legend className={u.h3}>{t('composer.who')}</legend>
              <p className={`${u.small} ${u.muted}`}>{t('composer.whoHint', { region: regionName })}</p>
              <div className={u.choiceList}>
                {AUDIENCES.map((a) => (
                  <label key={a} className={u.radioRow}>
                    <input type="radio" name="nl-audience" value={a} checked={audience === a} onChange={() => setAudience(a)} />
                    <span className={u.radioText}>{t(`audience.${a}`, { region: regionName })}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Card>
          <Card as="section" pad>
            <fieldset className={u.fieldset}>
              <legend className={u.h3}>{t('composer.how')}</legend>
              <div className={u.choiceList}>
                {CHANNELS.map((c) => (
                  <label key={c} className={u.radioRow}>
                    <input type="radio" name="nl-channel" value={c} checked={channel === c} onChange={() => setChannel(c)} />
                    <span className={u.radioText}>
                      <span>{t(`channel.${c}`)}</span>
                      <span className={u.radioHint}>{t(`channelHint.${c}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Card>
          <Card as="section" pad>
            <div className={u.formGrid}>
              <Field label={t('composer.subject')} hint={t('composer.subjectHint')} error={errors.subject}>
                <Input value={subject} maxLength={300} autoComplete="off" enterKeyHint="next" invalid={!!errors.subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>
              <Field label={t('composer.message')} error={errors.body}>
                <Textarea value={body} maxLength={10_000} rows={6} showCount invalid={!!errors.body} onChange={(e) => setBody(e.target.value)} />
              </Field>
            </div>
          </Card>
          <Card as="section" pad>
            <div className={u.formGrid}>
              <SegmentedControl<'now' | 'later'>
                label={t('composer.when')}
                value={when}
                onChange={setWhen}
                options={[
                  { value: 'now', label: t('composer.now') },
                  { value: 'later', label: t('composer.later') },
                ]}
              />
              {when === 'later' && (
                <div className={u.twoCols}>
                  <Field label={t('composer.date')} hint={t('composer.whenHint')} error={errors.when}>
                    <Input type="date" value={date} invalid={!!errors.when} onChange={(e) => setDate(e.target.value)} />
                  </Field>
                  <Field label={t('composer.time')}>
                    <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                  </Field>
                </div>
              )}
            </div>
          </Card>
          {failure !== null && <ErrorState error={failure} />}
          {Object.keys(errors).length > 0 && (
            <Notice tone="danger" live>
              {errors.subject ?? errors.body ?? errors.when}
            </Notice>
          )}
          <div className={`${u.formActions} ${u.desktopOnly}`}>{primary}</div>
        </form>
        <aside className={u.sticky}>
          <section className={s.previewCard} aria-labelledby="nl-preview">
            <h2 id="nl-preview" className={`${u.caption} ${u.muted}`}>
              {t('composer.preview')} · {t(`channel.${channel}`)}
            </h2>
            <div className={s.preview}>
              <p className={s.previewTitle}>
                <bdi>{t('composer.previewTitle', { region: regionEn, subject: subject.trim() || t('composer.previewEmpty') })}</bdi>
              </p>
              {body.trim() && <p className={s.previewBody}>{body}</p>}
            </div>
          </section>
        </aside>
      </div>
      <div className={u.actionBar} data-action-bar>
        {primary}
      </div>
      <ReviewSheet
        newsletter={draft}
        onClose={() => router.push(`/${regionId}/newsletter`)}
        onDone={() => router.push(`/${regionId}/newsletter`)}
      />
    </div>
  );
}
