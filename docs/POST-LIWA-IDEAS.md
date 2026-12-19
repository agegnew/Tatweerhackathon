# After Liwa: four ideas for review

Researched on 19 Dec 2026, with sources at the end. **All four are now built** (19 Dec 2026, branch `feat/final-polish`):

| Where | What to open |
| --- | --- |
| Visitor app | `/harvest` (Liwa's year), a shop page's "Book ahead", `/orders` → "Booked ahead", `/bookings/:id` |
| Business app | More → **Book ahead** (`/business/:id/seasons`): open an offer, tell customers it is ready, accept and photograph made-to-order pieces |
| Admin app | **Festival results** (`/admin/:regionId/awards`): enter or revoke an official result |
| Ask Liwa | "Who has the best Khalas?", "What can I book ahead?" |
| Backend | `backend/src/features/seasons/`, migration `0660_after_liwa.sql`, demo data in `backend/scripts/demo-content.mjs` §10 |

Deposits run through the AirPay simulator: no real money moves.

## The insight behind all four

Liwa's crowd comes in winter. Its harvest comes in summer.

- The Liwa International Festival drew **more than 700,000 visitors in 23 days** last winter ([WAM](https://www.wam.ae/en/article/bywhjcw-liwa-international-festival-2026-welcomes-over)).
- The Liwa Dates Festival in July drew **about 80,000**, with **465 farmers** competing ([WAM](https://www.wam.ae/en/article/c1dski4-22nd-edition-liwa-dates-festival-successfully)).

Most people who meet a Liwa farmer or maker in December are gone by the time the farm has its best produce. Each idea takes a meeting at the festival and turns it into a sale months later, on a date the farm or the maker already works to. All four build on something Liwa already does. None needs a new habit.

## What the other teams already pitch

On 19 Dec we read 43 public READMEs from Tatweer and Al Dhafra projects on GitHub.

- **18 of them promise reordering or year-round selling after the festival.** Examples: Zad, Baqi, Liwa Basket, Dhafra Share, Mahsool and Dhafra Souq.
- **Adopt a palm:** Athar, Ghars Al Dhafra, and a team whose project is also called **Liwa Box** (zaynnotfound/liwabox). The name clash is worth knowing before the final.
- **Also taken:** a shared delivery box to the cities, Ramadan bulk pledges (Liwa Iftar Pledge), a live date auction (Going Once), farm stays, university trips, and a year of occasions that includes Haq Al Laila.

None of them mentions Bishara, the date competition results, home palms, or Talli and Sadu made for an occasion. "Buy again" stays in our product, but it should not lead the pitch.

## 1. Bishara: book the first rutab in December

**What Liwa already does.** The first rutab of the season, called *tabasheer* or *bishara* ("good news"), is the most valued gift of the Emirati summer. People send it to elders, relatives and guests. A small amount can cost hundreds of dirhams, and people pay it for what it means ([Al Khaleej](https://www.alkhaleej.ae/2023-05-04/%D8%B9%D9%8A%D9%88%D9%86-%D8%A7%D9%84%D8%A5%D9%85%D8%A7%D8%B1%D8%A7%D8%AA%D9%8A%D9%8A%D9%86-%D8%AA%D8%AA%D8%B1%D9%82%D8%A8-%D8%A5%D8%B7%D9%84%D8%A7%D9%84%D8%A9-%D8%A7%D9%84%D8%B1%D8%B7%D8%A8/%D9%85%D8%AD%D8%B7%D8%A7%D8%AA/%D9%85%D9%86%D9%88%D8%B9%D8%A7%D8%AA), [Al Bayan](https://www.albayan.ae/culture-art/culture/1572938), [Kul Al Usra](https://www.kulalusra.ae/talks/spotlight/2023/07/02/6126234)). Liwa farmers even race for it. *Sharat Al Bishara* was started in 2015 by a Liwa farmer and rewards the first rutab picked, in Khalas, Khenaizi, Naghal and an open class ([Al Khaleej, 2015](https://www.alkhaleej.ae/2015-06-13/%D8%B4%D8%A8%D8%A7%D8%A8-%D8%A7%D9%84%D8%BA%D8%B1%D8%A8%D9%8A%D8%A9-%D9%8A%D9%86%D8%B8%D9%85%D9%88%D9%86-%D8%B4%D8%A7%D8%B1%D8%A9-%D8%A7%D9%84%D8%A8%D8%B4%D8%A7%D8%B1%D8%A9-%D9%84%D9%85%D9%88%D8%B3%D9%85-2015-%D9%84%D9%84%D8%B1%D8%B7%D8%A8/%D8%A3%D8%AE%D8%A8%D8%A7%D8%B1-%D9%85%D9%86-%D8%A7%D9%84%D8%A5%D9%85%D8%A7%D8%B1%D8%A7%D8%AA/%D8%A3%D8%AE%D8%A8%D8%A7%D8%B1-%D8%A7%D9%84%D8%AF%D8%A7%D8%B1), [Al Ittihad](https://www.aletihad.ae/news/%D8%A7%D9%84%D8%A5%D9%85%D8%A7%D8%B1%D8%A7%D8%AA/4497219/%D8%A7%D9%84%D9%86%D8%AE%D9%84%D8%A9---%D8%B4%D8%A7%D9%87%D8%AF-%D8%AD%D9%8A-%D9%8A%D8%AD%D9%83%D9%8A-%D8%AA%D8%B1%D8%A7%D8%AB-%D9%88%D8%AA%D8%A7%D8%B1%D9%8A%D8%AE-%D8%A7%D9%84%D8%A5%D9%85%D8%A7%D8%B1%D8%A7%D8%AA)).

**The gap.** The first rutab arrives from late May, when the winter visitors are far away ([Emarat Al Youm](https://www.emaratalyoum.com/life/four-sides/2026-05-18-1.2046846)). The early premium goes to whoever is in the market first, often Oman. Omani Naghal sells for up to AED 250/kg in May. Emirati Naghal sells for AED 15–35/kg once the season is under way ([Khaleej Times](https://www.khaleejtimes.com/uae/uae-local-favourite-rutab-dates-enter-market-prices-start-from-dh25-per-kilo), [Dubai Standard](https://www.dubaistandard.com/fresh-uae-dates-from-dh15-per-kg-a-guide-to-the-seasons-top-varieties-and-best-buys/)).

**The idea.**
- At the stall in December, the visitor books Bishara from that farm and names who receives it, for example "my mother in Al Ain, my uncle in Abu Dhabi".
- The farm sets a cap and a time window.
- When the farmer picks the first rutab, they tap **Bishara is ready**.
- The next day each person on the list gets a small basket with a card: "The first rutab of [farm], Liwa, picked on [date], from [visitor]".
- The visitor gets a passport stamp and an invitation to the Liwa Dates Festival in July.

**Who in Al Dhafra gains.** Date farm families get paid in winter, when they have costs and nothing to sell, at the best price per kilo of the year. Visitors get a gift that no supermarket sells.

**What it needs.**
- *We have:* products, campaigns with capped reservations, AirPay, follows, notifications and the passport.
- *New:* a deposit, gift recipients and a "ready" trigger.
- *Delivery:* one chilled run per Bishara day, inside the UAE only.

**Test it this week.** Ask 30 visitors at date stalls in Liwa Village and 5 farmers. It passes if at least 1 visitor in 4 books at the stated price and 3 farmers agree to a cap and a window. We can bring the numbers to the final on 25–27 Dec.

**Risks.** Ripening moves with the weather, so we promise a window, not a date. Rutab spoils fast, so delivery is next-day only.

## 2. Tanbeet: Liwa's know-how for the palm at home

**What Liwa already does.** In July 2026 the Liwa Dates Festival added a new competition, *Kharayef Al Bayt* (Home Harvest). It was launched on the directive of Sheikh Hamdan bin Zayed, the Ruler's Representative in Al Dhafra Region, to get families caring for date palms at home, not only on farms ([Khaleej Times](https://www.khaleejtimes.com/uae/farmers-compete-dh8-million-prizes-liwa-rutab-festival), [Abu Dhabi Media Office](https://www.mediaoffice.abudhabi/en/arts-culture/22nd-liwa-dates-festival-attracts-record-breaking-participation-and-visitor-numbers/)).

**The gap.** A home palm needs hand pollination (*tanbeet*) every year. Male pollen spathes appear from mid-January, and most pollination happens in February and early March ([UAE Barq](https://www.uaebarq.ae/ar/2025/01/17/%D9%85%D9%88%D8%B3%D9%85-%D8%AA%D9%84%D9%82%D9%8A%D8%AD-%D8%A7%D9%84%D9%86%D8%AE%D9%8A%D9%84-%D9%8A%D8%A8%D8%AF%D8%A3-%D9%85%D9%86%D8%AA%D8%B5%D9%81-%D9%8A%D9%86%D8%A7%D9%8A%D8%B1-%D8%A7%D9%84%D8%AC/), [Al Ittihad](https://www.aletihad.ae/article/12393/2008/%D8%B7%D9%84%D8%B9-%D8%A7%D9%84%D8%AE%D9%8A%D8%B1)).
- In reports from 2013 and 2019, a spathe sold in local markets for about AED 5–50 ([Al Ittihad, 2013](https://www.alittihad.ae/article/19782/2013), [Al Ittihad, 2019](https://www.aletihad.ae/article/13369/2019/%D8%B7%D9%8E%D9%84%D8%B9-%D8%A7%D9%84%D9%86%D8%AE%D9%84-%D8%AA%D8%A8%D8%A7%D8%B4%D9%8A%D8%B1-%D8%A7%D9%84%D8%B4%D8%AA%D8%A7%D8%A1)).
- Hand pollination takes up to half an hour per tree ([UAE University](https://www.timeshighereducation.com/research/united-arab-emirates-university/innovative-drone-technology-pushes-down-date-palm-costs-and-increases-labourer-safety)).

City families have the palm. Liwa farms have the pollen and the know-how.

**The idea.**
- A visitor with a palm at home orders a Tanbeet kit from the Liwa farm they met. It holds fresh spathes from the farm's best male palm and is sent in February.
- Ask Liwa walks them through the pollination by voice, step by step.
- The app reminds them of each stage until harvest: thinning, bagging and picking.
- In July it invites them to enter their harvest in Kharayef Al Bayt, in Liwa.

**Who in Al Dhafra gains.** Farms sell pollen from male palms, which earn little today, in the quietest weeks after the festival. The elder farmers' knowledge becomes something people pay for. The new competition gets entries from families outside Liwa.

**What it needs.**
- *We have:* products, delivery, Ask Liwa with voice, notifications, events and the passport.
- *New:* a care calendar with reminders.

**Test it this week.** Ask 30 Emirati visitors whether they have a palm at home and who pollinates it. Ask 5 farmers whether they would sell spathes. It passes if at least 1 visitor in 3 has a palm and wants help, and 3 farmers say yes.

**Risks.** Pollen must be fresh, so it ships within days of cutting. We leave offshoots out: moving palms is subject to pest-control rules we have not checked.

## 3. Champion's harvest: the competitions become the label

**What Liwa already does.** Every July, judges rank Liwa's dates in public. In 2026 there were 23 competitions and 295 prizes worth more than AED 8 million, and 465 farmers took part ([WAM](https://www.wam.ae/en/article/c1dski4-22nd-edition-liwa-dates-festival-successfully)). The varieties include Khalas, Dabbas, Fard, Khenaizi, Bumaan, Shishi and Zamli. There are also Liwa Elite Rutab and model farm awards.

**The gap.** These are the most credible quality marks for dates in the UAE, but the prize is the only money they bring. After the ceremony, no buyer can find the winning farm or buy from it.
- Most farm dates go to Al Foah at a subsidised price, up to a production ceiling. Beyond it, farmers turn to trade auctions ([Abu Dhabi Media Office](https://www.mediaoffice.abudhabi/en/economy/adafsa-and-agthia-group-announce-the-results-of-date-trading-markets-launched-to-support-uae-date-farmers/)).
- Overripe surplus has ended up as animal feed, given away or wasted ([The National](https://www.thenationalnews.com/uae/environment/2022/06/30/new-marketplace-opens-to-help-emirati-farmers-go-global-and-cut-waste/)).
- When buyers can see quality, they pay for it. At the 2017 Liwa auction some dates sold for AED 333/kg. The same year, Al Foah paid one farmer AED 6/kg ([The National](https://www.thenationalnews.com/uae/heritage/liwa-date-auction-raises-nearly-half-a-million-1.667492), [The National](https://www.thenationalnews.com/uae/heritage/uae-farmers-present-their-wares-at-the-liwa-date-auction-1.665157)).

**The idea.**
- The community admin enters the official results.
- The winning farm's page then shows a verified badge, for example "Khalas, 1st place, Liwa Dates Festival 2026", with a link to the results.
- Followers can reserve the farm's stored dates for Ramadan (about 8 Feb to 9 Mar 2027) and its next July harvest.
- Ask Liwa answers "Who has the best Khalas this year?" from the real results.

**Who in Al Dhafra gains.** Farmers who invest in quality earn from it all year, not only on prize night. The organiser's competitions keep bringing money into the region after the festival ends.

**What it needs.**
- *We have:* business verification, the community admin, reviews, reservations and Ask Liwa's tools.
- *New:* an award record per farm, variety and year, and a badge.
- *From the organiser:* the official results (Abu Dhabi Heritage Authority).

**Test it this week.** Show visitors two identical boxes of dates, one with the badge, and ask what each is worth. Our assumption to test is that the badged box earns at least 20% more.

**Risks.** A badge belongs to one farm, one variety and one year, and it expires. A farm can never claim one itself.

## 4. Made for the occasion: Talli and Sadu to order

**What Liwa already does.**
- Talli has been on UNESCO's list since 2022. Demand for it peaks before the two Eids and the summer wedding season ([UNESCO](https://ich.unesco.org/en/RL/al-talli-traditional-embroidery-skills-in-the-united-arab-emirates-01712)). Fewer young women are taking it up ([Al-Monitor](https://www.al-monitor.com/originals/2024/04/emiratis-battle-preserve-dying-art-embroidery)).
- Al Sadu has been on UNESCO's urgent safeguarding list since 2011. It is kept alive mostly by older women ([UNESCO](https://en.unesco.org/silkroad/silk-road-themes/intangible-cultural-heritage/al-sadu-traditional-weaving-skills-united-arab)). A small carpet can take up to 30 days ([Khaleej Times](https://www.khaleejtimes.com/uae/weaving-up-life-in-desert)).

**The gap.** These crafts are slow and made to order, but a stall sells finished stock. In December a visitor cannot buy what is not made yet. By the time the occasion comes, they no longer know where to find the maker.

**The idea.**
- At the stall, the visitor orders a piece for a date: Talli trim for Eid al-Fitr (around 9 March 2027), or a Sadu piece for a summer wedding.
- The maker accepts with a price and a date, and takes a deposit.
- The maker posts a photo halfway through, and the piece ships before the occasion.
- The maker's page credits apprentices, for example "made by Umm Saeed with her granddaughter".

**Who in Al Dhafra gains.** Older women artisans get work between festivals, paid upfront, with no unsold stock. Young apprentices are credited and paid, which keeps the craft going. The model already pays elsewhere: in Sougha (Khalifa Fund), about 300 artisans earn a monthly income, some up to AED 30,000 a month ([Khaleej Times](https://www.khaleejtimes.com/uae/weaving-up-life-in-desert), undated).

**What it needs.**
- *We have:* products, orders, AirPay, feed posts, follows and the passport.
- *New:* a "made to order" product with a deposit and a due date.
- *Trust:* a link to the maker's entry in the Abu Dhabi Register of Artisans, where they have one ([The National](https://thenationalnews.com/arts-culture/art/three-abu-dhabi-initiatives-launched-to-protect-emirati-cultural-heritage-1.1216428)).

**Test it this week.** Visit 5 Talli and Sadu makers in Liwa Village. Ask whether they take orders, how long a piece takes and what deposit they need. It passes if 3 accept orders for delivery before Eid.

**Risks.** Each maker can take only a few orders per occasion, so each sets a cap. The deposit is refunded if a piece is late.

## How the four fill the year

| When | What happens | Idea |
| --- | --- | --- |
| 11 Dec 2026 – 2 Jan 2027 | Liwa International Festival: meet, follow, book | All |
| Mid January – early March | Pollen spathes and tanbeet | 2 |
| About 8 Feb – 9 Mar 2027 | Ramadan: dates from champion farms | 3 |
| Around 9 Mar 2027 | Eid al-Fitr: orders delivered | 4 |
| Late May – June | First rutab: Bishara day | 1 |
| July | Liwa Dates Festival: results, home harvest, the return visit | 1, 2, 3 |
| Summer | Wedding season: Talli and Sadu | 4 |
| October | Liwa Date Festival and Auction: in 2024, 71,000 visitors and over AED 2 million in sales ([Abu Dhabi Media Office](https://www.mediaoffice.abudhabi/en/arts-culture/3rd-liwa-date-festival-and-auction-concludes-in-al-dhafra-region/)) | 3 |

The line for the judges: *"Liwa's crowd comes in December. Its harvest comes in June. We turn the meeting into the sale."*

## If we build one

Ideas 1, 3 and 4 share one new building block: a reservation with a deposit, a date the producer sets, and an optional gift recipient. Build it once for Bishara, then reuse it for champion reservations and for orders to make. Tanbeet only adds a care calendar on top of normal orders.

My recommendation is to lead the pitch with **Bishara (1)** and **Tanbeet (2)**. Both rest on something families already do and value. Tanbeet also answers a directive from Al Dhafra's own leadership.

## How we would know it works

- **Bishara:** booked in December and delivered in June, and the share of recipients who then follow the farm.
- **Tanbeet:** kits sold in February, and entries from outside Liwa in Kharayef Al Bayt.
- **Champion's harvest:** the price premium of badged dates over the same variety without a badge.
- **Made for the occasion:** orders delivered on time, deposits paid out, and apprentices credited.

## Sources to check before quoting

- Old or undated figures:
  - Al Foah's AED 6/kg and the AED 333/kg auction price (2017).
  - Pollen spathe prices (2013 and 2019).
  - The Sougha income figures (undated).
- We have not confirmed that Sharat Al Bishara still runs; it is reported from 2015.
- Ramadan and Eid dates in 2027 depend on the moon sighting.
- Liwa International Festival 2027 runs from 11 Dec 2026 to 2 Jan 2027, under the patronage of Sheikh Hamdan bin Zayed ([Abu Dhabi Media Office](https://www.mediaoffice.abudhabi/en/arts-culture/under-the-patronage-of-hamdan-bin-zayed-liwa-international-festival-2027-liwa-2027-to-take-place-in-al-dhafra-region/)).
- Scale of Al Dhafra farming: an ADAFSA survey inspected 2.35 million palms on 7,513 farms in Al Dhafra ([Zawya](https://www.zawya.com/en/world/middle-east/adafsa-implements-integrated-strategy-to-develop-date-palm-cultivation-production-in-abu-dhabi-jwaou78y)).
