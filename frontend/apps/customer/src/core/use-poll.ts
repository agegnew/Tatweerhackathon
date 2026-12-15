// One polling hook for the whole customer app (checkout status, order status, check-in confirmation…).
// Pauses while the tab is hidden, never overlaps requests, refetches on `online`. See @liwa/utils/hooks for options.
export { usePoll } from '@liwa/utils/hooks';
export type { PollOptions, PollState } from '@liwa/utils/hooks';
