import { Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';
import { DisabledPaymentProvider, PaymentProvider, PausedPaymentProvider } from './payment-provider';
import { SimulatorPaymentProvider } from './simulator-payment-provider';

/**
 * Selects the payment adapter from PAYMENT_PROVIDER. Only the deterministic simulator exists (D-IMPL-06);
 * parseEnv refuses it in production and refuses PAYMENT_LIVE_MODE everywhere until D-003 selects a provider.
 */
export function paymentProviderFor(config: AppConfig): PaymentProvider {
  const provider =
    config.env.PAYMENT_PROVIDER === 'simulator'
      ? new SimulatorPaymentProvider(config.env.PAYMENT_SIMULATOR_WEBHOOK_SECRET, config.env.PUBLIC_APP_BASE_URL)
      : new DisabledPaymentProvider();
  // A restored/quarantined environment may read provider truth but must not start new charges or refunds (BE-037).
  return config.env.EXTERNAL_EFFECTS_ENABLED ? provider : new PausedPaymentProvider(provider);
}

/** PaymentProvider binding, imported by the payments feature (one instance per application). */
@Module({
  providers: [{ provide: PaymentProvider, inject: [AppConfig], useFactory: paymentProviderFor }],
  exports: [PaymentProvider],
})
export class PaymentProviderModule {}
