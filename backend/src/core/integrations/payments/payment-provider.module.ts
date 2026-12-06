import { Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';
import { DisabledPaymentProvider, PaymentProvider } from './payment-provider';
import { SimulatorPaymentProvider } from './simulator-payment-provider';

/**
 * Selects the payment adapter from PAYMENT_PROVIDER. Only the deterministic simulator exists (D-IMPL-06);
 * parseEnv refuses it in production and refuses PAYMENT_LIVE_MODE everywhere until D-003 selects a provider.
 */
export function paymentProviderFor(config: AppConfig): PaymentProvider {
  if (config.env.PAYMENT_PROVIDER === 'simulator') {
    return new SimulatorPaymentProvider(config.env.PAYMENT_SIMULATOR_WEBHOOK_SECRET, config.env.PUBLIC_APP_BASE_URL);
  }
  return new DisabledPaymentProvider();
}

/** PaymentProvider binding, imported by the payments feature (one instance per application). */
@Module({
  providers: [{ provide: PaymentProvider, inject: [AppConfig], useFactory: paymentProviderFor }],
  exports: [PaymentProvider],
})
export class PaymentProviderModule {}
