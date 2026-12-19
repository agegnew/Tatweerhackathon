# Liwa: new for the final submission

What we added and improved since the last check-in. Live: https://tatweer.42studio.fit (testers' link: `/demo`).

## Added

| Feature | Who uses it | What it does |
| --- | --- | --- |
| **Snap to add** | Shop owner | Take one photo of a product. Liwa's AI (Claude) fills in the name and description in English and Arabic, the type, the unit and a starting price. Every field stays editable; the price has − / + steps. The product is saved as a draft with the photo as its cover. |
| **Liwa calls the owner** | Shop owner | A new online order rings the owner's phone. A natural Arabic voice reads the order, and pressing 1 starts preparing it, so no order is missed while the owner serves at the stall. |
| **Home delivery** | Shop, visitor | A shop turns delivery on per location and sets the fee. At checkout the visitor picks pickup or delivery and gives an address, so they can keep ordering after they go home. |
| **Meet the maker** | Visitor, shop | Each product gets a printable QR sticker. Scanning it opens a page with the family's message, in English and Arabic, and an "Order again" button. |
| **Liwa's year (After Liwa)** | Visitor, shop, admin | The year after the festival: Bishara (book the first rutab), Tanbeet kits, Champion dates (festival winners on the shop page) and Made for the occasion (Talli and Sadu to order). Visitors book ahead and pay a deposit. Shops manage it in "Book ahead". The admin enters festival results. |
| **Live wall** | Region team, visitor | A big screen for the festival: the map lights up with every sale as it happens, with today's total. `/try` lets anyone buy from a demo shop and watch it light up. |
| **My Liwa story** | Visitor | A short film of the visitor's day, flying from stamp to stamp over the map, ready to share. |

## Improved

- **Liwa Box**: a new top-down tray layout.
- **Ask Liwa (voice)**: a spoken reply starts at once, with live captions, place cards and sample questions. It now also answers about festival champions and what can be booked ahead.
- **Arabic**: all demo shops, products and receipts now read in Arabic too.
- **Demo accounts**: one tap on `/demo` signs in as a visitor, an owner, a cashier or the admin.
- **Fixes from our test rounds**: map speed, route distances and phone layouts.

## Quality

- Backend: 76 test suites with 740+ tests (integration against PostgreSQL), plus new tests for Snap to add.
- Frontend: about 300 unit tests across the three apps. Every screen was checked at 360 px in English and Arabic.
