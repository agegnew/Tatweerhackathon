import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { OutboxDispatcher } from './outbox.dispatcher';
import { OutboxSignal } from './outbox.signal';

/** Background polling loop. Runs in the worker, and in the API when RUN_OUTBOX_IN_API=true (local/demo). */
@Injectable()
export class OutboxRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('OutboxRunner');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = true;
  private unsubscribe: (() => void) | null = null;
  enabled = false;

  constructor(
    private readonly dispatcher: OutboxDispatcher,
    private readonly signal: OutboxSignal,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (this.enabled || (process.env.LIWA_PROCESS !== 'worker' && this.config.env.RUN_OUTBOX_IN_API)) this.start();
  }

  start(intervalMs = 1000): void {
    if (!this.stopped) return;
    if (!this.config.env.EXTERNAL_EFFECTS_ENABLED) {
      // Never replay a restored outbox before provider/consumer effects are reconciled (16-DEPLOYMENT §7).
      this.logger.warn('EXTERNAL_EFFECTS_ENABLED=false: outbox dispatch is not started');
      return;
    }
    this.stopped = false;
    this.unsubscribe = this.signal.subscribe(() => this.kick());
    this.timer = setInterval(() => this.kick(), intervalMs);
    this.timer.unref?.();
  }

  kick(): void {
    if (this.running || this.stopped) return;
    this.running = true;
    this.dispatcher
      .drainAll(20)
      .catch((err) => this.logger.error(`outbox drain failed: ${(err as Error).message}`))
      .finally(() => {
        this.running = false;
      });
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.unsubscribe?.();
    for (let i = 0; i < 50 && this.running; i++) await new Promise((r) => setTimeout(r, 100));
  }
}
