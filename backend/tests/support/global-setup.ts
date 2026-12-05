import './env';
import { ensureTemplate } from './test-db';

export default async function globalSetup(): Promise<void> {
  await ensureTemplate();
}
