// Ask Liwa (the AI guide) and the AI pieces Plan my day uses. Other features and the app layer import from here only.
//
// Composition (app/(site)/layout.tsx, owned by design):
//   <GuideProvider>
//     <SiteShell topbarActions={<AskLiwaLauncher variant="topbar" />} overlay={<AskLiwa />} …>{children}</SiteShell>
//   </GuideProvider>
export { AskLiwa, AskLiwaAbout, AskLiwaLauncher, isLauncherHidden } from './launcher';
export { GuidePanel } from './guide-panel';
export { GuideProvider, useGuide } from './guide-provider';
export type { GuideContextValue, GuideEntry, OpenOptions } from './guide-provider';
export { isAiDown, markAiDown, useAiAvailability, useAiDown, useAiEnabled } from './ai-status';
export { AI_TIMEOUT_MS, AiCallError, askGuide, classify, detectLocale, planWithAssistant, trimConversation } from './client';
export type { AiFailure } from './client';
export { dirFor, displayText, placeNames } from './format';
export {
  centreOf,
  clearPlanResult,
  handOffPlan,
  isPreviewExpired,
  isWalkingRoute,
  LIWA_CENTRE,
  loadPlanResult,
  PLAN_HANDOFF_EVENT,
  savePlanResult,
} from './route-plan';
export type { PlanAi, PlanResult, PlanStart } from './route-plan';
export type {
  GuideLocale,
  GuideMessage,
  GuidePlaceCard,
  GuideReply,
  RouteAssistantResult,
  RoutePreview,
  RouteStop,
  RouteUnderstanding,
} from './types';
