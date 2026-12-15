'use client';

// "Call me for new orders": an online order rings the owner's phone with an Arabic Fish Audio message; pressing 1
// starts preparing. Hidden when the server cannot place calls (no Twilio / Fish Audio).
import { useEffect, useState } from 'react';
import { isApiError } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Button, Field, Input, Toggle, toast } from '@liwa/ui';
import { api } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { settingsCopy } from './copy';

interface CallSettings {
  available: boolean;
  enabled: boolean;
  phoneMasked: string | null;
}

export function OrderCallCard() {
  const t = useT(settingsCopy);
  const { businessId } = useBusiness();
  const [settings, setSettings] = useState<CallSettings | null>(null);
  const [phone, setPhone] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get<{ data: CallSettings }>(`/businesses/${businessId}/order-calls`, { quiet: true })
      .then((res) => {
        if (live) setSettings(res.data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [businessId]);

  if (!settings?.available) return null;

  const message = (err: unknown) => (isApiError(err) ? err.message : t('calls.failed'));

  async function save(enabled: boolean, newPhone?: string) {
    setBusy('save');
    setProblem(null);
    try {
      const res = await api.put<{ data: CallSettings }>(`/businesses/${businessId}/order-calls`, { enabled, ...(newPhone ? { phone: newPhone } : {}) }, { quiet: true });
      setSettings(res.data);
      setEditing(false);
      setPhone('');
      toast.success(t('calls.saved'));
    } catch (err) {
      setProblem(message(err));
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy('test');
    setProblem(null);
    try {
      await api.post(`/businesses/${businessId}/order-calls/test`, undefined, { quiet: true });
      toast.success(t('calls.ringing'));
    } catch (err) {
      setProblem(message(err));
    } finally {
      setBusy(null);
    }
  }

  const hasPhone = settings.phoneMasked !== null;
  return (
    <section className={p.card} aria-labelledby="set-calls">
      <h2 id="set-calls" className={p.cardTitle}>
        {t('calls.title')}
      </h2>
      {hasPhone && !editing ? (
        <>
          <Toggle checked={settings.enabled} onChange={(v) => void save(v)} label={t('calls.toggle')} description={settings.phoneMasked ?? undefined} disabled={busy !== null} />
          <div className={p.actions}>
            <Button variant="secondary" onClick={() => void test()} loading={busy === 'test'} disabled={busy !== null}>
              {t('calls.test')}
            </Button>
            <Button variant="ghost" onClick={() => setEditing(true)} disabled={busy !== null}>
              {t('calls.change')}
            </Button>
          </div>
        </>
      ) : (
        <form
          className={p.form}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (phone.trim()) void save(true, phone.trim());
          }}
        >
          <Field label={t('calls.phone')}>
            <Input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="05X XXX XXXX" />
          </Field>
          <div className={p.actions}>
            <Button type="submit" variant="primary" loading={busy === 'save'} disabled={!phone.trim() || busy !== null}>
              {t('calls.turnOn')}
            </Button>
            {editing && (
              <Button variant="ghost" onClick={() => setEditing(false)}>
                {t('calls.cancel')}
              </Button>
            )}
          </div>
        </form>
      )}
      {problem && (
        <p className={p.muted} role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
