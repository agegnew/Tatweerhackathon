/** Progress shown on the landing page (snapshot for Tatweer Hackathon check-in 2, 10 December 2026). */

export const SNAPSHOT_DATE = '10 Dec 2026';

export const REPOSITORY_URL = 'https://github.com/agegnew/Tatweerhackathon';

export type Stamp = { title: string; value: string; detail: string; done: boolean };

export const STAMPS: Stamp[] = [
  { title: 'Backend', value: '40 of 40', detail: 'tasks built', done: true },
  { title: 'API', value: '189 of 189', detail: 'operations live', done: true },
  { title: 'Tests', value: '600+', detail: 'automated tests passing', done: true },
  { title: 'Live demo', value: 'Online', detail: 'running on this server', done: true },
  { title: 'Frontend', value: '3 apps', detail: 'customer, business and admin set up', done: true },
  { title: 'Customer app', value: 'Live', detail: 'map, stores, checkout and the passport', done: true },
  { title: 'Merchant app', value: 'Next', detail: 'the sell screen and the QR checkout', done: false },
  { title: 'Journeys', value: '0 of 7', detail: 'end-to-end flows tested together', done: false },
  { title: 'Finals', value: '25–27 Dec', detail: 'Wedding Hall, Mezaira’a', done: false },
];

export const HOLDER_FIELDS: { label: string; value: string }[] = [
  { label: 'Holder', value: 'Liwa Community Platform' },
  { label: 'Place', value: 'Liwa, Al Dhafra, Abu Dhabi' },
  { label: 'Issued for', value: 'Tatweer Hackathon, Track 2: Community' },
  { label: 'Team', value: 'Agegnew, Nati and Simeion' },
  { label: 'Date of issue', value: '5 December 2026' },
  { label: 'Valid through', value: 'The finals, 25–27 December 2026' },
];

/** Machine-readable zone: two 44-character lines, as on a passport data page. */
export const MRZ = [
  'P<ARELIWA<<COMMUNITY<PLATFORM'.padEnd(44, '<'),
  'TATWEER2026<<TRACK2<<COMMUNITY<<ALDHAFRA'.padEnd(44, '<'),
];

export const BENEFICIARIES: { who: string; gain: string }[] = [
  {
    who: 'Family businesses and small producers',
    gain: 'Stay easy to find after the festival ends, keep the customers they met, and take repeat orders without running complex software.',
  },
  {
    who: 'Visitors',
    gain: 'Find places worth the trip, pay at the stall, collect passport stamps for real visits and purchases, and reorder from home.',
  },
  {
    who: 'Community administrators',
    gain: 'Verify businesses, run voluntary campaigns such as the Liwa Box, and see reports in aggregate, without exposing individual customers.',
  },
];

export const ROADMAP: { step: string; detail: string; done: boolean }[] = [
  { step: 'Backend and live demo', detail: 'Every API operation, payments in simulation, the passport, campaigns and reports.', done: true },
  { step: 'Customer app', detail: 'The map of Liwa’s businesses, stores, order-ahead checkout with AirPay, orders and the passport.', done: true },
  { step: 'Merchant screens', detail: 'The merchant’s sell screen, QR checkout at the stall, and order pickup.', done: false },
  { step: 'Integration journeys', detail: 'Seven end-to-end flows, from first visit to repeat order, tested through the real apps.', done: false },
  { step: 'Finals in Liwa', detail: '25–27 December 2026, Wedding Hall, Mezaira’a.', done: false },
];
