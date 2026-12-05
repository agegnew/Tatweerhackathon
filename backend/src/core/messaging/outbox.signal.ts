import { Injectable } from '@nestjs/common';

/** In-process wake-up hint for the dispatcher after a commit; polling remains the source of progress. */
@Injectable()
export class OutboxSignal {
  private listeners: Array<() => void> = [];
  notify(): void {
    for (const l of this.listeners) l();
  }
  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }
}
