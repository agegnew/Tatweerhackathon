import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { installPgTypeParsers } from '../core/database/pg-types';
import { loadDotEnv } from './load-env';

/**
 * BE-039 demo seed/reset. Loads the synthetic world from docs/.../examples/demo-fixtures.json:
 * one region + passport program, four VERIFIED demo merchants with temporary branches/hours,
 * products/variants/stock, a branch-scoped cashier, a regional operator and two visitors.
 * Every row uses the fixture's fixed IDs, so seeding is idempotent (ON CONFLICT DO NOTHING). The one exception is the
 * descriptive catalog text (names, category, descriptions): re-seeding an existing database refreshes it on fixture
 * businesses still marked `is_demo` and on fixture products of those businesses, and never touches any other row.
 * Region staff grants are merged too: the fixture's explicit permissions are added to an existing fixture region
 * membership (never removed), so a re-seed picks up newly granted demo permissions.
 * Passport challenge, reward, demo wallet money and the Liwa Box campaign go through the real API instead:
 * `pnpm demo:content` (scripts/demo-content.mjs) against a running API.
 *
 *   pnpm demo:seed            insert missing demo rows
 *   pnpm demo:reset           wipe ALL application data and reseed — refuses unless APP_ENV is local/demo/test,
 *                             DEMO_FEATURES_ENABLED=true and every business/user present is a fixture row
 *                             (pass --force-local to override the last check on APP_ENV=local only).
 * Demo users sign in through the dev OTP inbox with their example.invalid email addresses.
 */

const FIXTURES = path.resolve(__dirname, '../../../docs/Liwa-Documentation-v1.0/docs/examples/demo-fixtures.json');

interface LocalizedText {
  en: string;
  ar?: string;
}

/**
 * Meet the maker: the message of each demo shop that delivers. Inserted once, so a shop's own text is never overwritten.
 * `voiceSeconds` goes with a recording at frontend/apps/customer/public/voice/makers/<businessId>.mp3, shown as a sample.
 */
const MAKER_NOTES: Array<{ businessId: string; speaker: LocalizedText; message: LocalizedText; voiceSeconds?: number }> = [
  {
    businessId: '00000000-0000-4000-8000-000000000100',
    speaker: { en: 'Hamdan, Al Hamra Dates', ar: 'حمدان، تمور الحمراء' },
    message: {
      en: 'These dates grew on our own palms, near Hamim. Thank you for taking a little of Liwa home.',
      ar: 'هذا التمر من نخيلنا قرب حميم. شكرًا لأنكم أخذتم معكم شيئًا من ليوا.',
    },
  },
  {
    businessId: '00000000-0000-4000-8000-000000000101',
    speaker: { en: 'Shamsa, Moreeb Weaves', ar: 'شمسة، نسيج المريب' },
    message: {
      en: 'I weave each piece by hand, the way my mother taught me. I hope it finds a good place in your home.',
      ar: 'أنسج كل قطعة بيدي كما علمتني أمي. أتمنى أن تجد مكانًا جميلًا في بيتكم.',
    },
  },
  {
    businessId: '00000000-0000-4000-8000-000000000102',
    speaker: { en: 'Khalifa, Liwa Gahwa', ar: 'خليفة، قهوة ليوا' },
    message: {
      en: 'We roast in small batches every morning. Make it for someone you love, and pour the first cup for your guest.',
      ar: 'نحمص القهوة كل صباح بكميات صغيرة. حضروها لمن تحبون، والفنجان الأول للضيف.',
    },
  },
  {
    businessId: '00000000-0000-4000-8000-000000000103',
    speaker: { en: 'Mouza, Mezaira Pottery', ar: 'موزة، فخار مزيرعة' },
    message: {
      en: 'Every burner is shaped by hand, so no two are the same. This one is yours.',
      ar: 'كل مبخرة نشكلها بأيدينا، ولا توجد اثنتان متشابهتان. وهذه لكم.',
    },
  },
];

interface Fixtures {
  regions: Array<{ id: string; slug: string; name: { en: string; ar?: string }; timezone: string }>;
  users: Array<{
    id: string;
    displayName: string;
    email: string;
    roleIntent: string;
    businessId?: string;
    branchIds?: string[];
    permissions?: string[];
    regionId?: string;
  }>;
  businesses: Array<{
    id: string;
    regionId: string;
    ownerUserId: string;
    name: LocalizedText;
    category?: string;
    description?: LocalizedText;
    status: string;
  }>;
  branches: Array<{
    id: string;
    businessId: string;
    name: string;
    kind: string;
    publicAddress: string;
    coordinates: { latitude: number; longitude: number };
    timezone: string;
    validFrom: string | null;
    validUntil: string | null;
    hours: Array<{ weekday: number; opensLocal: string; closesLocal: string; closesNextDay: boolean }>;
  }>;
  products: Array<{
    id: string;
    businessId: string;
    name: LocalizedText;
    category?: string;
    description?: LocalizedText;
    status: string;
    variant: { id: string; sku: string; label: string; priceMinor: number; unit: string };
    inventory: { branchId: string; onHand: number };
  }>;
  passportProgram: { id: string; regionId: string; name: { en: string; ar?: string }; policyVersion: number } & Record<string, unknown>;
}

const PRESERVED_TABLES = new Set(['schema_migrations', 'spatial_ref_sys']);

async function main() {
  loadDotEnv();
  installPgTypeParsers();
  const reset = process.argv.includes('--reset');
  const forceLocal = process.argv.includes('--force-local');
  const appEnv = process.env.APP_ENV ?? 'local';
  const demoEnabled = ['true', '1'].includes(process.env.DEMO_FEATURES_ENABLED ?? '');
  if (!['local', 'demo', 'test'].includes(appEnv)) throw new Error(`Refusing demo seed/reset in APP_ENV=${appEnv}`);
  if (!demoEnabled) throw new Error('Refusing demo seed/reset: DEMO_FEATURES_ENABLED must be true');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const fx = JSON.parse(fs.readFileSync(FIXTURES, 'utf8')) as Fixtures;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    if (reset) await resetData(client, fx, appEnv, forceLocal);
    const refreshed = await seed(client, fx);
    console.log(`demo seed complete (${fx.businesses.length} businesses, ${fx.products.length} products, ${fx.users.length} users)`);
    if (refreshed.businesses || refreshed.products) {
      console.log(`refreshed descriptive text of ${refreshed.businesses} existing demo business(es) and ${refreshed.products} product(s)`);
    }
    console.log('Sign in via OTP with an example.invalid email from demo-fixtures.json; codes appear in the dev OTP inbox.');
  } finally {
    await client.end();
  }
}

async function resetData(client: Client, fx: Fixtures, appEnv: string, forceLocal: boolean) {
  const demoBusinesses = new Set(fx.businesses.map((b) => b.id));
  const demoUsers = new Set(fx.users.map((u) => u.id));
  const foreignBiz = (await client.query('SELECT id FROM businesses')).rows.filter((r) => !demoBusinesses.has(r.id));
  const foreignUsers = (await client.query('SELECT id FROM users')).rows.filter((r) => !demoUsers.has(r.id));
  if ((foreignBiz.length || foreignUsers.length) && !(forceLocal && appEnv === 'local')) {
    throw new Error(
      `Refusing reset: database contains ${foreignBiz.length} non-demo business(es) and ${foreignUsers.length} non-demo user(s). ` +
        'Use --force-local only on a disposable local database.',
    );
  }
  const tables = (
    await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)
  ).rows
    .map((r) => r.tablename as string)
    .filter((t) => !PRESERVED_TABLES.has(t));
  await client.query(`TRUNCATE ${tables.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
  console.log(`reset: truncated ${tables.length} tables`);
}

/** Seeds missing rows; returns how many existing fixture businesses/products had their descriptive text refreshed. */
async function seed(client: Client, fx: Fixtures): Promise<{ businesses: number; products: number }> {
  const refreshed = { businesses: 0, products: 0 };
  await client.query('BEGIN');
  try {
    for (const r of fx.regions) {
      await client.query(
        `INSERT INTO regions(id, slug, name_en, name_ar, timezone) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar`,
        [r.id, r.slug, r.name.en, r.name.ar ?? null, r.timezone],
      );
    }
    const pp = fx.passportProgram;
    const { id: _id, regionId: _r, name: _n, policyVersion: _v, ...policy } = pp;
    await client.query(
      `INSERT INTO passport_programs(id, region_id, name_en, name_ar, policy_version, policy, active)
       VALUES ($1,$2,$3,$4,$5,$6,true) ON CONFLICT (id) DO UPDATE SET name_en = EXCLUDED.name_en`,
      [pp.id, pp.regionId, pp.name.en, pp.name.ar ?? null, pp.policyVersion, JSON.stringify(policy)],
    );
    for (const u of fx.users) {
      await client.query(
        `INSERT INTO users(id, display_name, locale, terms_version, terms_accepted_at) VALUES ($1,$2,'en','demo-2026-12', now())
         ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
        [u.id, u.displayName],
      );
      await client.query(
        `INSERT INTO user_identities(user_id, kind, normalized_identifier, verified_at) VALUES ($1,'EMAIL',$2, now())
         ON CONFLICT (kind, normalized_identifier) DO NOTHING`,
        [u.id, u.email.toLowerCase()],
      );
    }
    for (const b of fx.businesses) {
      // Descriptive text is refreshed on re-seed, but only on a fixture business that is still a demo business.
      const r = await client.query(
        `INSERT INTO businesses(id, region_id, owner_user_id, slug, name_en, name_ar, description_en, description_ar, category, status,
                                public_contact, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'{}',true)
         ON CONFLICT (id) DO UPDATE
           SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, description_en = EXCLUDED.description_en,
               description_ar = EXCLUDED.description_ar, category = EXCLUDED.category, version = businesses.version + 1, updated_at = now()
         WHERE businesses.is_demo
           AND (businesses.name_en, businesses.name_ar, businesses.description_en, businesses.description_ar, businesses.category)
               IS DISTINCT FROM (EXCLUDED.name_en, EXCLUDED.name_ar, EXCLUDED.description_en, EXCLUDED.description_ar, EXCLUDED.category)
         RETURNING (xmax = 0) AS inserted`,
        [
          b.id,
          b.regionId,
          b.ownerUserId,
          b.name.en.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          b.name.en,
          b.name.ar ?? null,
          b.description?.en ?? 'Synthetic demonstration merchant — not a real business.',
          b.description?.ar ?? null,
          b.category ?? 'LOCAL_GOODS',
          b.status,
        ],
      );
      if (r.rows[0] && !r.rows[0].inserted) refreshed.businesses += 1;
      await client.query(
        `INSERT INTO business_memberships(business_id, user_id, role, all_branches) VALUES ($1,$2,'OWNER',true)
         ON CONFLICT (business_id, user_id) DO NOTHING`,
        [b.id, b.ownerUserId],
      );
    }
    for (const br of fx.branches) {
      const biz = fx.businesses.find((b) => b.id === br.businessId)!;
      await client.query(
        `INSERT INTO branches(id, business_id, region_id, name, kind, public_address, location, timezone, valid_from, valid_until)
         VALUES ($1,$2,$3,$4,$5,$6, ST_SetSRID(ST_MakePoint($7,$8),4326)::geography, $9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, public_address = EXCLUDED.public_address`,
        [
          br.id,
          br.businessId,
          biz.regionId,
          br.name,
          br.kind,
          br.publicAddress,
          br.coordinates.longitude,
          br.coordinates.latitude,
          br.timezone,
          br.validFrom,
          br.validUntil,
        ],
      );
      for (const h of br.hours) {
        await client.query(
          `INSERT INTO branch_hours(branch_id, weekday, opens_local, closes_local, closes_next_day) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (branch_id, weekday, opens_local) DO NOTHING`,
          [br.id, h.weekday, h.opensLocal, h.closesLocal, h.closesNextDay],
        );
      }
    }
    for (const p of fx.products) {
      // Same rule for products: only the fixture product of its own fixture business, and only while that is a demo business.
      const r = await client.query(
        `INSERT INTO products(id, business_id, name_en, name_ar, description_en, description_ar, category, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE
           SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, description_en = EXCLUDED.description_en,
               description_ar = EXCLUDED.description_ar, category = EXCLUDED.category, version = products.version + 1, updated_at = now()
         WHERE products.business_id = EXCLUDED.business_id
           AND EXISTS (SELECT 1 FROM businesses b WHERE b.id = products.business_id AND b.is_demo)
           AND (products.name_en, products.name_ar, products.description_en, products.description_ar, products.category)
               IS DISTINCT FROM (EXCLUDED.name_en, EXCLUDED.name_ar, EXCLUDED.description_en, EXCLUDED.description_ar, EXCLUDED.category)
         RETURNING (xmax = 0) AS inserted`,
        [
          p.id,
          p.businessId,
          p.name.en,
          p.name.ar ?? null,
          p.description?.en ?? 'Synthetic demonstration product.',
          p.description?.ar ?? null,
          p.category ?? 'LOCAL_GOODS',
          p.status,
        ],
      );
      if (r.rows[0] && !r.rows[0].inserted) refreshed.products += 1;
      await client.query(
        `INSERT INTO product_variants(id, business_id, product_id, sku, label, price_minor, unit) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [p.variant.id, p.businessId, p.id, p.variant.sku, p.variant.label, p.variant.priceMinor, p.variant.unit],
      );
      const inv = await client.query(
        `INSERT INTO inventory_balances(business_id, branch_id, variant_id, on_hand) VALUES ($1,$2,$3,$4)
         ON CONFLICT (branch_id, variant_id) DO NOTHING RETURNING id`,
        [p.businessId, p.inventory.branchId, p.variant.id, p.inventory.onHand],
      );
      if (inv.rows[0]) {
        await client.query(
          `INSERT INTO inventory_movements(inventory_id, kind, quantity_delta, source_key, reason) VALUES ($1,'INITIAL',$2,$3,'demo seed')
           ON CONFLICT (source_key) DO NOTHING`,
          [inv.rows[0].id, p.inventory.onHand, `demo-seed:${p.variant.id}`],
        );
      }
    }
    for (const n of MAKER_NOTES) {
      await client.query(
        `INSERT INTO maker_notes(business_id, speaker_en, speaker_ar, message_en, message_ar, voice_path, voice_seconds)
         SELECT b.id, $2, $3, $4, $5, $6, $7 FROM businesses b WHERE b.id = $1 AND b.is_demo
         ON CONFLICT (business_id) DO UPDATE SET voice_path = EXCLUDED.voice_path, voice_seconds = EXCLUDED.voice_seconds, updated_at = now()
          WHERE maker_notes.voice_sample AND maker_notes.voice_path IS DISTINCT FROM EXCLUDED.voice_path`,
        [
          n.businessId,
          n.speaker.en,
          n.speaker.ar ?? null,
          n.message.en,
          n.message.ar ?? null,
          n.voiceSeconds ? `/voice/makers/${n.businessId}.mp3` : null,
          n.voiceSeconds ?? null,
        ],
      );
    }
    for (const u of fx.users) {
      if (u.roleIntent === 'STAFF' && u.businessId) {
        const m = await client.query(
          `INSERT INTO business_memberships(business_id, user_id, role, permissions, all_branches) VALUES ($1,$2,'STAFF',$3,false)
           ON CONFLICT (business_id, user_id) DO NOTHING RETURNING id`,
          [u.businessId, u.id, u.permissions ?? []],
        );
        for (const branchId of m.rows[0] ? (u.branchIds ?? []) : []) {
          await client.query(
            `INSERT INTO membership_branches(membership_id, branch_id, business_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
            [m.rows[0].id, branchId, u.businessId],
          );
        }
      }
      if (u.roleIntent === 'COMMUNITY_ADMIN' && u.regionId) {
        // Merge (union, sorted) so a re-seed adds grants that were added to the fixture later; nothing is revoked here.
        await client.query(
          `INSERT INTO region_memberships(region_id, user_id, role, permissions) VALUES ($1,$2,'COMMUNITY_ADMIN',$3)
           ON CONFLICT (region_id, user_id) DO UPDATE
             SET permissions = ARRAY(SELECT DISTINCT p FROM unnest(region_memberships.permissions || EXCLUDED.permissions) AS p ORDER BY p),
                 updated_at = now()
           WHERE NOT (EXCLUDED.permissions <@ region_memberships.permissions)`,
          [u.regionId, u.id, u.permissions ?? []],
        );
      }
    }
    await client.query('COMMIT');
    return refreshed;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
