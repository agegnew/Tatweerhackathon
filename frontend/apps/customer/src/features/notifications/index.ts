// Messages and consent (FE-030/FE-031): the inbox, message settings, unsubscribe, the unread signals for the shell,
// and the news switches other screens reuse (store sheet, after a review, /saved, the events page).
export { NotificationsBell, NotificationsDot, UnreadBadge } from './bell';
export { useConsents, type ConsentsApi } from './consents-store';
export { COMMS_POLICY_VERSION } from './copy';
export { InboxPage } from './inbox-page';
export { EmptyState, SignInPrompt, usePaged } from './kit';
export { NewsSheet, type NewsSheetProps } from './news-sheet';
export { NewsSwitches, useNewsSummary, useOfferedChannels, type NewsSwitchesProps } from './news-switches';
export { resolveActionPath } from './action-path';
export { SettingsPage } from './settings-page';
export { notifyNotificationsChanged, useUnreadCount } from './unread-store';
export { UnsubscribePage } from './unsubscribe-page';
export type { Channel, Sender } from './types';
