'use client';

// /business/design — the @liwa/ui component gallery (FE-002 verification, design §4.8). Static sample data only, no API
// calls of its own. Public, noindex, not linked from the navigation.
import { useState, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import {
  Avatar,
  Badge,
  Banner,
  BrandMark,
  Button,
  Card,
  Checkbox,
  ConfirmSheet,
  CountBadge,
  Countdown,
  DataTable,
  DateText,
  DemoBadge,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  MetricCard,
  MetricGrid,
  MoneyText,
  Notice,
  ProgressSteps,
  QrCode,
  QuantityStepper,
  SearchField,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Spinner,
  StatusChip,
  TabPanel,
  Tabs,
  Textarea,
  Toggle,
  TONES,
  toast,
  type Column,
} from '@liwa/ui';
import type { StatusEnum } from '@liwa/i18n';
import { IconBag, IconPlus, IconSearch } from '@liwa/ui/icons';
import { LanguageButton } from '@/core/shell/language-button';
import { galleryCopy } from './copy';
import g from './gallery.module.css';

const SWATCHES = [
  '--canvas',
  '--surface',
  '--surface-sunk',
  '--ink',
  '--muted',
  '--line-strong',
  '--green',
  '--green-soft',
  '--danger',
  '--danger-soft',
  '--amber',
  '--info',
] as const;

interface ProductRow {
  id: string;
  key: 'p1' | 'p2' | 'p3' | 'p4' | 'p5';
  stock: number;
  minor: number;
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
}

const ROWS: ProductRow[] = [
  { id: '1', key: 'p1', stock: 24, minor: 4500, status: 'ACTIVE' },
  { id: '2', key: 'p2', stock: 8, minor: 12000, status: 'ACTIVE' },
  { id: '3', key: 'p3', stock: 3, minor: 6500, status: 'DRAFT' },
  { id: '4', key: 'p4', stock: 0, minor: 3000, status: 'ARCHIVED' },
  { id: '5', key: 'p5', stock: 15, minor: 2500, status: 'ACTIVE' },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={g.section} aria-labelledby={`g-${id}`}>
      <h2 id={`g-${id}`} className={g.sectionTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Gallery() {
  const t = useT(galleryCopy);
  const [large, setLarge] = useState(false);
  const [sheet, setSheet] = useState<'s' | 'm' | 'l' | null>(null);
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [toggle, setToggle] = useState(true);
  const [seg, setSeg] = useState<'today' | 'week'>('today');
  const [tab, setTab] = useState<'open' | 'ready' | 'done'>('open');
  const [qty, setQty] = useState(2);
  // A code that expires 10 minutes after the page opened.
  const [until] = useState(() => new Date(Date.now() + 10 * 60_000).toISOString());

  const columns: Column<ProductRow>[] = [
    { key: 'name', header: t('sample.product'), render: (r) => t(`sample.products.${r.key}`) },
    { key: 'stock', header: t('sample.stock'), numeric: true, render: (r) => r.stock },
    { key: 'price', header: t('sample.price'), numeric: true, render: (r) => <MoneyText minor={r.minor} /> },
    { key: 'status', header: '', headerHidden: true, render: (r) => <StatusChip family="Product" value={r.status} size="s" /> },
  ];

  return (
    <div className={g.page} data-large={large ? '' : undefined}>
      <header className={g.header}>
        <BrandMark app="business" />
        <div className={g.headerEnd}>
          <Toggle checked={large} onChange={setLarge} label={t('largeText')} />
          <LanguageButton />
        </div>
      </header>

      <main id="main" className={g.main}>
        <div className={g.intro}>
          <h1 className={g.title}>{t('title')}</h1>
          <p className={g.muted}>{t('intro')}</p>
          <p className={g.small}>{t('motion')}</p>
        </div>

        <Section id="tokens" title={t('sections.tokens')}>
          <ul className={g.swatches}>
            {SWATCHES.map((v) => (
              <li key={v} className={g.swatch}>
                <span className={g.chip} style={{ background: `var(${v})` }} aria-hidden="true" />
                <code dir="ltr">{v}</code>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="type" title={t('sections.type')}>
          <Card>
            <p className={g.display}>{t('sample.heading')}</p>
            <p>{t('sample.body')}</p>
            <p className={g.muted}>{t('sample.body')}</p>
            <p lang="ar" dir="rtl" className={g.display}>
              ليوا
            </p>
          </Card>
        </Section>

        <Section id="buttons" title={t('sections.buttons')}>
          {(['l', 'm', 's'] as const).map((size) => (
            <div key={size} className={g.row}>
              <Button variant="primary" size={size} iconStart={<IconPlus size={18} />}>
                {t('sample.primary')}
              </Button>
              <Button variant="secondary" size={size}>
                {t('sample.secondary')}
              </Button>
              <Button variant="green" size={size}>
                {t('sample.green')}
              </Button>
              <Button variant="danger" size={size}>
                {t('sample.danger')}
              </Button>
              <Button variant="ghost" size={size}>
                {t('sample.ghost')}
              </Button>
            </div>
          ))}
          <div className={g.row}>
            <Button variant="primary" loading loadingLabel={t('sample.loading')}>
              {t('sample.primary')}
            </Button>
            <Button variant="secondary" disabled>
              {t('sample.secondary')}
            </Button>
            <IconButton label={t('sample.search')}>
              <IconSearch size={20} />
            </IconButton>
            <IconButton label={t('sample.secondary')} size="s">
              <IconPlus size={18} />
            </IconButton>
          </div>
          <Button variant="primary" size="l" block>
            {t('sample.primary')}
          </Button>
        </Section>

        <Section id="fields" title={t('sections.fields')}>
          <div className={g.grid2}>
            <Field label={t('sample.name')} hint={t('sample.nameHint')} required>
              <Input defaultValue={t('sample.heading')} />
            </Field>
            <Field label={t('sample.email')} error={t('sample.emailError')}>
              <Input type="email" defaultValue="palm@" dir="ltr" />
            </Field>
            <Field label={t('sample.category')} optional>
              <Select
                placeholder={t('sample.categoryPick')}
                defaultValue=""
                options={[
                  { value: 'DATES_AND_HONEY', label: t('sample.dates') },
                  { value: 'CRAFTS', label: t('sample.crafts') },
                ]}
              />
            </Field>
            <Field label={t('sample.name')}>
              <Input disabled defaultValue={t('sample.heading')} />
            </Field>
          </div>
          <Field label={t('sample.notes')} optional>
            <Textarea maxLength={200} showCount rows={3} />
          </Field>
          <SearchField label={t('sample.search')} placeholder={t('sample.search')} />
          <Checkbox label={t('sample.remember')} defaultChecked />
          <Toggle checked={toggle} onChange={setToggle} label={t('sample.open')} description={t('sample.openHint')} />
          <div className={g.row}>
            <span className={g.small}>{t('sample.quantity')}</span>
            <QuantityStepper value={qty} onChange={setQty} min={1} max={9} name={t('sample.quantity')} />
          </div>
        </Section>

        <Section id="tones" title={t('sections.tones')}>
          {(Object.keys(TONES) as StatusEnum[]).map((family) => (
            <div key={family} className={g.row}>
              <span className={g.family} dir="ltr">
                {family}
              </span>
              {Object.keys(TONES[family]).map((value) => (
                <StatusChip key={value} family={family} value={value} />
              ))}
            </div>
          ))}
          <div className={g.row}>
            {(['neutral', 'ink', 'green', 'info', 'amber', 'outline'] as const).map((tone) => (
              <Badge key={tone} tone={tone}>
                {tone}
              </Badge>
            ))}
            <DemoBadge />
            <CountBadge count={3} label="3" />
            <Avatar name="Demo Owner" />
          </div>
        </Section>

        <Section id="feedback" title={t('sections.feedback')}>
          <Notice tone="pending" title={t('sample.noticeTitle')}>
            {t('sample.notice')}
          </Notice>
          <Banner tone="info">{t('sample.bannerInfo')}</Banner>
          <Banner tone="success">{t('sample.bannerSuccess')}</Banner>
          <Banner tone="pending">{t('sample.bannerPending')}</Banner>
          <Banner tone="danger" action={<Button size="s">{t('sample.ghost')}</Button>}>
            {t('sample.bannerDanger')}
          </Banner>
          <ErrorState error={new TypeError('Failed to fetch')} onRetry={() => toast.info(t('sample.toastText'))} />
          <EmptyState icon={<IconBag size={26} />} title={t('sample.emptyTitle')} body={t('sample.emptyBody')} action={<Button>{t('sample.primary')}</Button>} />
          <div className={g.stack}>
            <Skeleton height={20} width="60%" />
            <Skeleton height={56} />
            <Spinner label={t('sample.loading')} />
          </div>
          <div>
            <Button variant="secondary" onClick={() => toast.success(t('sample.toastText'))}>
              {t('sample.toast')}
            </Button>
          </div>
        </Section>

        <Section id="overlays" title={t('sections.overlays')}>
          <div className={g.row}>
            {(['s', 'm', 'l'] as const).map((size) => (
              <Button key={size} variant="secondary" onClick={() => setSheet(size)}>
                {t('sample.openSheet')} ({size})
              </Button>
            ))}
            <Button variant="secondary" onClick={() => setDialog(true)}>
              {t('sample.openDialog')}
            </Button>
            <Button variant="danger" onClick={() => setConfirm(true)}>
              {t('sample.openConfirm')}
            </Button>
          </div>
          <Sheet
            open={sheet !== null}
            onClose={() => setSheet(null)}
            size={sheet ?? 'm'}
            title={t('sample.sheetTitle')}
            description={t('sample.sheetBody')}
            footer={
              <Button variant="primary" block onClick={() => setSheet(null)}>
                {t('sample.primary')}
              </Button>
            }
          >
            <Field label={t('sample.name')}>
              <Input data-autofocus />
            </Field>
          </Sheet>
          <Dialog open={dialog} onClose={() => setDialog(false)} title={t('sample.sheetTitle')}>
            <p>{t('sample.sheetBody')}</p>
          </Dialog>
          <ConfirmSheet
            open={confirm}
            onClose={() => setConfirm(false)}
            title={t('sample.confirmTitle')}
            body={t('sample.confirmBody')}
            confirmLabel={t('sample.confirmCta')}
            tone="danger"
            onConfirm={() => setConfirm(false)}
          />
        </Section>

        <Section id="lists" title={t('sections.lists')}>
          <DataTable columns={columns} rows={ROWS} rowKey={(r) => r.id} caption={t('sample.tableCaption')} />
          <MetricGrid>
            <MetricCard label={t('sample.metricSales')} value={<MoneyText minor={48500} />} sub={t('sample.metricSub')} />
            <MetricCard label={t('sample.metricOrders')} value="7" badge={<DemoBadge />} />
            <MetricCard label={t('sample.metricSales')} value="" loading />
          </MetricGrid>
        </Section>

        <Section id="data" title={t('sections.data')}>
          <dl className={g.dl}>
            <div>
              <dt>MoneyText 20000</dt>
              <dd>
                <MoneyText minor={20000} />
              </dd>
            </div>
            <div>
              <dt dir="ltr">2026-12-25T19:59:59Z</dt>
              <dd>
                <DateText value="2026-12-25T19:59:59Z" format="dateTime" />
              </dd>
            </div>
            <div>
              <dt dir="ltr">2026-12-25T20:00:00Z</dt>
              <dd>
                <DateText value="2026-12-25T20:00:00Z" format="dateTime" />
              </dd>
            </div>
            <div>
              <dt>{t('sample.countdown')}</dt>
              <dd>
                <Countdown until={until} />
              </dd>
            </div>
          </dl>
          <div className={g.qr}>
            <QrCode value="https://example.invalid/businesses/demo" size={180} label={t('sample.qr')} />
          </div>
        </Section>

        <Section id="navigation" title={t('sections.navigation')}>
          <SegmentedControl
            label={t('sample.segLabel')}
            value={seg}
            onChange={setSeg}
            options={[
              { value: 'today', label: t('sample.segToday') },
              { value: 'week', label: t('sample.segWeek') },
            ]}
          />
          <Tabs
            id="gallery-tabs"
            label={t('sample.tabsLabel')}
            value={tab}
            onChange={setTab}
            items={[
              { value: 'open', label: t('sample.tabOpen'), badge: <CountBadge count={3} label="3" /> },
              { value: 'ready', label: t('sample.tabReady') },
              { value: 'done', label: t('sample.tabDone') },
            ]}
          />
          <TabPanel tabsId="gallery-tabs" value={tab} active>
            <p className={g.muted}>{t('sample.tabPanel')}</p>
          </TabPanel>
          <ProgressSteps
            label={t('sample.steps')}
            current={1}
            steps={[
              { key: 'about', label: t('sample.stepAbout') },
              { key: 'shop', label: t('sample.stepShop') },
              { key: 'done', label: t('sample.stepDone') },
            ]}
          />
        </Section>
      </main>
    </div>
  );
}
