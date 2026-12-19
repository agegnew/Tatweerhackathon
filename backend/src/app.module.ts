import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { AdminModule } from './features/admin/admin.module';
import { AirpayModule } from './features/airpay/airpay.module';
import { AnalyticsModule } from './features/analytics/analytics.module';
import { AuthModule } from './features/auth/auth.module';
import { BusinessesModule } from './features/businesses/businesses.module';
import { CampaignsModule } from './features/campaigns/campaigns.module';
import { ChallengesModule } from './features/challenges/challenges.module';
import { ContentAssistModule } from './features/content-assist/content-assist.module';
import { DemoWalletModule } from './features/demo-wallet/demo-wallet.module';
import { DiscoveryModule } from './features/discovery/discovery.module';
import { EventsModule } from './features/events/events.module';
import { FollowsModule } from './features/follows/follows.module';
import { InventoryModule } from './features/inventory/inventory.module';
import { LiveLiwaModule } from './features/live-liwa/live-liwa.module';
import { MediaModule } from './features/media/media.module';
import { InvitationsModule } from './features/memberships/invitations.module';
import { MembershipsModule } from './features/memberships/memberships.module';
import { ModerationModule } from './features/moderation/moderation.module';
import { NotificationsModule } from './features/notifications/notifications.module';
import { OffersModule } from './features/offers/offers.module';
import { OnlineOrdersModule } from './features/online-orders/online-orders.module';
import { OrdersModule } from './features/orders/orders.module';
import { PassportModule } from './features/passport/passport.module';
import { PaymentsModule } from './features/payments/payments.module';
import { ProductsModule } from './features/products/products.module';
import { RealtimeModule } from './features/realtime/realtime.module';
import { RefundsModule } from './features/refunds/refunds.module';
import { RegionsModule } from './features/regions/regions.module';
import { ReviewsModule } from './features/reviews/reviews.module';
import { RewardsModule } from './features/rewards/rewards.module';
import { RoutesModule } from './features/routes/routes.module';
import { SupportModule } from './features/support/support.module';
import { UsersModule } from './features/users/users.module';
import { VisitsModule } from './features/visits/visits.module';
import { LiwaBoxModule } from './features/liwa-box/liwa-box.module';
import { BoxEconomicsModule } from './features/box-economics/box-economics.module';
import { SettlementsModule } from './features/settlements/settlements.module';
import { GuideModule } from './features/guide/guide.module';
import { VoiceModule } from './features/voice/voice.module';
import { OrderCallsModule } from './features/order-calls/order-calls.module';
import { SeasonsModule } from './features/seasons/seasons.module';
import { MakerNotesModule } from './features/maker-notes/maker-notes.module';

/**
 * Modular monolith root. Each feature module owns its tables and exposes application services;
 * features never import another feature's repository (10-REPOSITORY-STRUCTURE §4).
 * FEATURE MODULES: keep this list alphabetical within each milestone block to ease merges.
 */
@Module({
  imports: [
    CoreModule,
    // M0 — identity and access
    AuthModule,
    MembershipsModule,
    RegionsModule,
    UsersModule,
    // M1 — merchant onboarding, invitations, administration and moderation (BE-004/BE-005/BE-035)
    AdminModule,
    BusinessesModule,
    InvitationsModule,
    ModerationModule,
    SupportModule,
    // P1 — follows, communication consent and notifications (BE-026, BE-027)
    FollowsModule,
    NotificationsModule,
    // M1 — catalog, inventory and media (BE-006/BE-007/BE-008)
    InventoryModule,
    MediaModule,
    ProductsModule,
    // M2 — sale loop: AirPay checkout, payments/reconciliation, orders/receipts, realtime tickets (BE-010..BE-013, BE-015)
    AirpayModule,
    OrdersModule,
    PaymentsModule,
    RealtimeModule,
    // M2 — cancellations, refunds and compensation (BE-020)
    RefundsModule,
    // M3 — loyalty passport and reviews
    PassportModule,
    ReviewsModule,
    // P1 — versioned challenges, funded rewards, visit/experience verification (BE-017, BE-018, BE-021)
    ChallengesModule,
    RewardsModule,
    VisitsModule,
    // Discovery and routes (BE-009, BE-023)
    DiscoveryModule,
    RoutesModule,
    // P1 — Live Liwa posts/feed and Return to Liwa events (BE-024, BE-028)
    EventsModule,
    LiveLiwaModule,
    // P1 — merchant offers / pricing eligibility and after-visit single-merchant online ordering (BE-022, BE-025)
    OffersModule,
    OnlineOrdersModule,
    // P2 — community campaign proposals and merchant consent (BE-029)
    CampaignsModule,
    // P2 — AirPay demo wallet adapter (BE-033)
    DemoWalletModule,
    // P2 optional — merchant listing and translation drafts (BE-040)
    ContentAssistModule,
    // P2 — Liwa Box checkout and merchant child orders (BE-031)
    LiwaBoxModule,
    // P2 - internal business and community reporting (BE-034)
    AnalyticsModule,
    // P2 - box economics (BE-030)
    BoxEconomicsModule,
    // P2 - settlement statements and payout simulation (BE-032)
    SettlementsModule,
    // Liwa Guide: AI chat guide and AI route assistant (optional, off by default)
    GuideModule,
    VoiceModule,
    OrderCallsModule,
    // After Liwa: book ahead with a deposit (Bishara, Tanbeet, champion dates, made to order) and verified awards
    SeasonsModule,
    // After the trip - Meet the maker: the message behind a product sticker
    MakerNotesModule,
  ],
})
export class AppModule {}
