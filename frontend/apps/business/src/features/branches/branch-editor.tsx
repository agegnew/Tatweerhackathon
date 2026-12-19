'use client';

// The location editor (biz-core §3.7): name, type, public address, pin, dates, opening hours, visibility, and special
// days for an existing location. New → POST (Idempotency-Key); edit → PATCH with If-Match and the FULL body (it is a
// replacement: hours and dates are always sent). 412 opens the conflict sheet; nothing is retried automatically.
import { useState } from 'react';
import type { Branch } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, ConfirmSheet, ErrorState, Field, Input, Notice, Sheet, Textarea, toast } from '@liwa/ui';
import { zoneOffset } from '@liwa/utils';
import { api, errorCode, errorStatus, fieldErrorsOf, isConflict, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { ConflictSheet, type ConflictRow } from '@/core/conflict-sheet';
import { useCoreT } from '@/core/labels';
import p from '@/core/page.module.css';
import { branchesCopy } from './copy';
import { HomeDelivery } from './home-delivery';
import { HoursEditor } from './hours-editor';
import { checkHours, dayLine, defaultDays, sameHours, toApi, toDays, type DayHours } from './hours';
import { MapPicker, validCoordinates, type LatLng } from './map-picker';
import { SpecialDays } from './special-days';
import b from './branches.module.css';

type Kind = Branch['kind'];
type Visibility = Branch['status'];

interface Form {
  name: string;
  kind: Kind;
  address: string;
  coords: LatLng | null;
  from: string; // datetime-local value, UAE time
  until: string;
  days: DayHours[];
  status: Visibility;
}

type ErrKey = 'name' | 'address' | 'pin' | 'dates' | 'hours';

/** ISO instant → "YYYY-MM-DDTHH:mm" in the zone (for <input type="datetime-local">). */
export function toLocalInput(iso: string | undefined, timeZone: string): string {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** "YYYY-MM-DDTHH:mm" in the zone → ISO with the zone's offset ("2026-12-20T09:00:00+04:00"). */
export function fromLocalInput(value: string, timeZone: string): string {
  return `${value}:00${zoneOffset(timeZone, Date.parse(`${value.slice(0, 10)}T12:00:00Z`))}`;
}

function formOf(branch: Branch | null, timezone: string): Form {
  if (!branch) {
    return { name: '', kind: 'PERMANENT', address: '', coords: null, from: '', until: '', days: defaultDays(), status: 'ACTIVE' };
  }
  return {
    name: branch.name,
    kind: branch.kind,
    address: branch.publicAddress,
    coords: { latitude: branch.coordinates.latitude, longitude: branch.coordinates.longitude },
    from: toLocalInput(branch.validFrom, timezone),
    until: toLocalInput(branch.validUntil, timezone),
    days: toDays(branch.hours),
    status: branch.status,
  };
}

function bodyOf(f: Form, timezone: string) {
  return {
    name: f.name.trim(),
    kind: f.kind,
    publicAddress: f.address.trim(),
    coordinates: { latitude: f.coords!.latitude, longitude: f.coords!.longitude },
    timezone,
    hours: toApi(f.days),
    status: f.status,
    ...(f.from && f.until ? { validFrom: fromLocalInput(f.from, timezone), validUntil: fromLocalInput(f.until, timezone) } : {}),
  };
}

function sameForm(a: Form, c: Form): boolean {
  return (
    a.name.trim() === c.name.trim() &&
    a.kind === c.kind &&
    a.address.trim() === c.address.trim() &&
    a.coords?.latitude === c.coords?.latitude &&
    a.coords?.longitude === c.coords?.longitude &&
    a.from === c.from &&
    a.until === c.until &&
    a.status === c.status &&
    sameHours(toApi(a.days), toApi(c.days))
  );
}

export function BranchEditor({ branch, timezone, onClose }: { branch: Branch | null; timezone: string; onClose: () => void }) {
  const t = useT(branchesCopy);
  const tc = useCoreT();
  const fmt = useFormat();
  const biz = useBusiness();
  const { businessId, status: businessStatus } = biz;
  const isNew = branch === null;
  const intent = useIntentKey();
  const [baseline, setBaseline] = useState<{ version: number; form: Form }>(() => ({ version: branch?.version ?? 0, form: formOf(branch, timezone) }));
  const [form, setForm] = useState<Form>(() => formOf(branch, timezone));
  const [errors, setErrors] = useState<Partial<Record<ErrKey, string>>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Branch | null>(null);
  const [leaving, setLeaving] = useState(false);
  const readOnly = businessStatus === 'ARCHIVED';
  const dirty = !sameForm(form, baseline.form);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  function validate(): boolean {
    const e: Partial<Record<ErrKey, string>> = {};
    if (!form.name.trim()) e.name = t('editor.errors.name');
    if (!form.address.trim()) e.address = t('editor.errors.address');
    if (!validCoordinates(form.coords)) e.pin = t('editor.errors.pin');
    if (form.kind === 'TEMPORARY' && (!form.from || !form.until)) e.dates = t('editor.errors.datesRequired');
    else if (!!form.from !== !!form.until) e.dates = t('editor.errors.datesHalf');
    else if (form.from && form.until && form.until <= form.from) e.dates = t('editor.errors.datesOrder');
    else if (isNew && form.until && Date.parse(fromLocalInput(form.until, timezone)) <= Date.now()) e.dates = t('editor.errors.datesPast');
    const hours = checkHours(form.days);
    if (hours.tooMany || Object.keys(hours.byDay).length > 0) e.hours = t('editor.errors.hours');
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function save(version: number) {
    setBusy(true);
    setFailure(null);
    const body = bodyOf(form, timezone);
    try {
      const res = isNew
        ? await api.post<{ data: Branch }>(`/businesses/${businessId}/branches`, body, { idempotencyKey: intent.keyFor(body) })
        : await api.patch<{ data: Branch }>(`/businesses/${businessId}/branches/${branch.id}`, body, { ifMatch: version });
      intent.reset();
      biz.upsertBranch(res.data);
      toast.success(isNew ? t('editor.created') : tc('common.savedPublic'));
      setConflict(null);
      onClose();
    } catch (err) {
      const code = errorCode(err);
      if (!isNew && isConflict(err)) {
        try {
          const list = (await api.get<{ data: Branch[] }>(`/businesses/${businessId}/management/branches`, { query: { limit: 100 } })).data;
          const theirs = list.find((x) => x.id === branch.id);
          if (theirs) {
            biz.upsertBranch(theirs);
            setConflict(theirs);
          } else setFailure(err);
        } catch {
          setFailure(err);
        }
      } else if (errorStatus(err) === 404) {
        setFailure(new Error(t('editor.errors.gone')));
        void biz.reloadBranches();
      } else {
        const fields = fieldErrorsOf(err);
        const e: Partial<Record<ErrKey, string>> = {};
        if (fields.name) e.name = t('editor.errors.name');
        if (fields.publicAddress) e.address = t('editor.errors.address');
        if (fields['coordinates.latitude'] || fields['coordinates.longitude'] || fields.coordinates) e.pin = t('editor.errors.pin');
        if (fields.validUntil || fields.validFrom) e.dates = fields.validUntil?.code === 'invalid_window' ? t('editor.errors.datesOrder') : t('editor.errors.datesRequired');
        if (code === 'INVALID_VALIDITY_WINDOW') e.dates = t('editor.errors.datesPast');
        if (Object.keys(fields).some((k) => k.startsWith('hours'))) e.hours = t('editor.errors.hours');
        setErrors(e);
        if (Object.keys(e).length === 0) setFailure(err);
      }
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (!validate()) return;
    void save(baseline.version);
  }

  function requestClose() {
    if (dirty && !busy) setLeaving(true);
    else onClose();
  }

  const failureTitle =
    errorCode(failure) === 'PERMISSION_DENIED'
      ? t('editor.errors.scope')
      : errorCode(failure) === 'BUSINESS_NOT_EDITABLE'
        ? t('editor.errors.archived')
        : failure instanceof Error && !('status' in failure)
          ? failure.message
          : undefined;

  const conflictRows: ConflictRow[] = conflict
    ? (() => {
        const theirs = formOf(conflict, timezone);
        const rows: ConflictRow[] = [];
        const add = (label: string, a: string, c: string) => {
          if (a !== c) rows.push({ label, theirs: a, yours: c });
        };
        const coords = (f: Form) => (f.coords ? `${f.coords.latitude}, ${f.coords.longitude}` : '');
        const dates = (f: Form) =>
          f.from && f.until ? `${fmt.dateTime(fromLocalInput(f.from, timezone))} – ${fmt.dateTime(fromLocalInput(f.until, timezone))}` : '';
        const hours = (f: Form) =>
          f.days.map((d) => `${tc(`weekdayShort.d${d.weekday}` as 'weekdayShort.d0')} ${dayLine(d, t('hoursEditor.closed'), fmt.wallTime)}`).join('\n');
        add(t('conflict.name'), theirs.name, form.name);
        add(t('conflict.kind'), tc(`branchKind.${theirs.kind}`), tc(`branchKind.${form.kind}`));
        add(t('conflict.address'), theirs.address, form.address);
        add(t('conflict.pin'), coords(theirs), coords(form));
        add(t('conflict.dates'), dates(theirs), dates(form));
        add(t('conflict.hours'), hours(theirs), hours(form));
        add(t('conflict.visibility'), tc(`branchStatus.${theirs.status}`), tc(`branchStatus.${form.status}`));
        return rows;
      })()
    : [];

  return (
    <>
      <Sheet
        open
        onClose={requestClose}
        title={isNew ? t('editor.newTitle') : t('editor.editTitle')}
        size="l"
        footer={
          readOnly ? undefined : (
            <Button variant="primary" size="l" block loading={busy} loadingLabel={t('editor.saving')} onClick={submit} disabled={!isNew && !dirty}>
              {t('editor.save')}
            </Button>
          )
        }
      >
        <div className={p.stack}>
          {readOnly && <Notice tone="danger">{t('readOnlyArchived')}</Notice>}
          <Field label={t('editor.name')} error={errors.name} required>
            <Input
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              maxLength={200}
              placeholder={t('editor.namePlaceholder')}
              dir="auto"
              disabled={readOnly}
              data-autofocus
            />
          </Field>
          <RadioGroup
            legend={t('editor.kind')}
            name="branch-kind"
            value={form.kind}
            onChange={(kind) => set({ kind })}
            disabled={readOnly}
            options={(['PERMANENT', 'TEMPORARY', 'PICKUP'] as const).map((k) => ({ value: k, label: tc(`branchKind.${k}`), hint: t(`editor.kindHint.${k}`) }))}
          />
          <Field label={t('editor.address')} hint={t('editor.addressHint')} error={errors.address} required>
            <Textarea value={form.address} onChange={(e) => set({ address: e.target.value })} maxLength={1000} rows={2} dir="auto" disabled={readOnly} />
          </Field>

          <div className={p.stackTight}>
            <span className={p.legend}>{t('editor.pin')}</span>
            <p className={`${p.small} ${p.muted}`}>{t('editor.pinHint')}</p>
            <MapPicker value={form.coords} onChange={(coords) => set({ coords })} disabled={readOnly} />
            {errors.pin && (
              <p className={`${p.small} ${p.danger}`} role="alert">
                {errors.pin}
              </p>
            )}
          </div>

          <div className={p.stackTight}>
            <span className={p.legend}>{t('editor.dates')}</span>
            <p className={`${p.small} ${p.muted}`}>{form.kind === 'TEMPORARY' ? t('editor.datesTemporary') : t('editor.datesOptional')}</p>
            <div className={p.grid2}>
              <Field label={t('editor.from')}>
                <Input type="datetime-local" value={form.from} onChange={(e) => set({ from: e.target.value })} disabled={readOnly} />
              </Field>
              <Field label={t('editor.until')}>
                <Input type="datetime-local" value={form.until} min={form.from || undefined} onChange={(e) => set({ until: e.target.value })} disabled={readOnly} />
              </Field>
            </div>
            <div className={p.rowBetween}>
              <span className={`${p.small} ${p.muted}`}>{t('editor.timeNote')}</span>
              {(form.from || form.until) && !readOnly && (
                <Button type="button" variant="ghost" size="s" onClick={() => set({ from: '', until: '' })}>
                  {t('editor.clearDates')}
                </Button>
              )}
            </div>
            {errors.dates && (
              <p className={`${p.small} ${p.danger}`} role="alert">
                {errors.dates}
              </p>
            )}
          </div>

          <div className={p.stackTight}>
            <span className={p.legend}>{t('editor.hours')}</span>
            <HoursEditor days={form.days} onChange={(days) => set({ days })} disabled={readOnly} />
            {errors.hours && (
              <p className={`${p.small} ${p.danger}`} role="alert">
                {errors.hours}
              </p>
            )}
          </div>

          <RadioGroup
            legend={t('editor.visibility')}
            name="branch-visibility"
            value={form.status}
            onChange={(status) => set({ status })}
            disabled={readOnly}
            options={(['ACTIVE', 'HIDDEN', 'CLOSED'] as const).map((v) => ({ value: v, label: tc(`branchStatus.${v}`), hint: t(`editor.visibilityHint.${v}`) }))}
          />

          {failure !== null && <ErrorState error={failure} title={failureTitle} fieldErrorsShown />}

          {!isNew && !readOnly && (
            <>
              <div className={b.special}>
                <HomeDelivery branchId={branch.id} />
              </div>
              <div className={b.special}>
                <SpecialDays branchId={branch.id} timezone={timezone} />
              </div>
            </>
          )}
        </div>
      </Sheet>

      <ConflictSheet
        open={conflict !== null}
        rows={conflictRows}
        busy={busy}
        onClose={() => setConflict(null)}
        onKeepTheirs={() => {
          if (!conflict) return;
          const theirs = formOf(conflict, timezone);
          setBaseline({ version: conflict.version, form: theirs });
          setForm(theirs);
          setConflict(null);
        }}
        onUseMine={() => {
          if (!conflict) return;
          setBaseline((x) => ({ ...x, version: conflict.version }));
          void save(conflict.version);
        }}
      />

      <ConfirmSheet
        open={leaving}
        onClose={() => setLeaving(false)}
        title={tc('common.unsavedTitle')}
        body={tc('common.unsavedBody')}
        confirmLabel={tc('common.leave')}
        cancelLabel={tc('common.keepEditing')}
        tone="danger"
        onConfirm={() => {
          setLeaving(false);
          onClose();
        }}
      />
    </>
  );
}

/** Choices with one line of explanation each: clearer than a segmented control on a phone (labels never truncate). */
function RadioGroup<V extends string>({
  legend,
  name,
  value,
  onChange,
  options,
  disabled,
}: {
  legend: string;
  name: string;
  value: V;
  onChange: (value: V) => void;
  options: ReadonlyArray<{ value: V; label: string; hint: string }>;
  disabled?: boolean;
}) {
  return (
    <fieldset className={p.radioList}>
      <legend className={p.legend}>{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className={p.radio}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={disabled} onChange={() => onChange(o.value)} />
          <span>
            <strong className={b.radioTitle}>{o.label}</strong>
            <span className={`${p.small} ${p.muted} ${b.radioHint}`}>{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
