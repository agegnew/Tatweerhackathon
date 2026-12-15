// Liwa Box (FE-036/037 customer slice): the campaign list, the builder (choose → price check → hold → pay), the box
// order page, the Explore card and the pieces cust-pay composes into the orders pages.
export { BoxListPage } from './box-list-page';
export { BoxBuilderPage } from './box-builder-page';
export { BoxOrderPage } from './box-order-page';
export { BoxCard, BuildBoxLink } from './box-card';
export { BoxOrderBanner, BoxOrderRow } from './box-orders';
export { foldBoxOrders, type BoxOrderGroupRow, type FoldedOrder } from './fold';
export { boxStatus, addBlockReason, type BlockReason, type BoxStatus } from './rules';
export type { BoxQuote, Campaign, EligibleProduct, OrderGroup, Selection } from './types';
