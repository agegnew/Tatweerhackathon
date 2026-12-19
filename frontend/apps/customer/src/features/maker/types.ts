// GET /products/:id/maker (not in the public contract yet, so typed here).
import type { LocalizedText } from '@/core/format';

export interface MakerVoice {
  /** Same-origin file. */
  url: string;
  seconds: number;
  /** True until it is the family's own voice. */
  sample: boolean;
}

export interface MakerNote {
  speaker: LocalizedText;
  message: LocalizedText;
  voice: MakerVoice | null;
}

export interface ProductMaker {
  businessId: string;
  note: MakerNote | null;
}
