import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';

const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
export type VoiceLang = 'en' | 'ar';

/**
 * Fish Audio text-to-speech: the only voice Liwa uses (owner rule: never the browser's or Twilio's default voice).
 * The key stays on the server. `fetchImpl` is replaceable so tests never reach the network.
 */
@Injectable()
export class FishAudio {
  fetchImpl: typeof fetch = (...args) => fetch(...args);

  constructor(private readonly config: AppConfig) {}

  get available(): boolean {
    const env = this.config.env;
    return env.FISH_AUDIO_API_KEY.trim() !== '' && env.EXTERNAL_EFFECTS_ENABLED;
  }

  /** Starts a synthesis and returns Fish Audio's streaming response (MP3). Throws on network error or abort. */
  request(text: string, lang: VoiceLang, signal: AbortSignal): Promise<Response> {
    const env = this.config.env;
    const voice = lang === 'ar' ? env.FISH_AUDIO_VOICE_AR : env.FISH_AUDIO_VOICE_EN;
    return this.fetchImpl(FISH_TTS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.FISH_AUDIO_API_KEY.trim()}`, 'Content-Type': 'application/json', model: env.FISH_AUDIO_MODEL },
      body: JSON.stringify({ text, format: 'mp3', mp3_bitrate: 64, latency: 'balanced', normalize: true, reference_id: voice }),
      signal,
    });
  }

  /** The whole MP3 (phone calls play a finished file). Null when voice is off, Fish refuses, or it is too slow. */
  async buffer(text: string, lang: VoiceLang, timeoutMs: number): Promise<Buffer | null> {
    if (!this.available || !text.trim()) return null;
    try {
      const res = await this.request(text.slice(0, 1200), lang, AbortSignal.timeout(timeoutMs));
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 0 ? buf : null;
    } catch {
      return null;
    }
  }
}
