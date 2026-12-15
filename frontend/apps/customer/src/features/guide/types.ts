// Contract shapes for the Liwa Guide (openapi: askGuide, planRouteWithAssistant, previewRoute, saveRoute).
// Mirrors the generated schema in @liwa/api-client; the customer app keeps its own transport (core/api.ts).

export type GuideLocale = 'en' | 'ar';

export interface RouteStop {
  branchId: string;
  businessId: string;
  arrivalAt: string;
  departureAt: string;
  travelSeconds?: number;
  visitMinutes: number;
  estimatedSpendMinor: number;
  reason: string;
  challengeIds?: string[];
}

export interface RoutePreview {
  id: string;
  stops: RouteStop[];
  estimatedTravelSeconds?: number;
  estimatedSpendMinor: number;
  travelEstimateStatus: 'AVAILABLE' | 'UNAVAILABLE';
  warnings: string[];
  expiresAt: string;
}

/** The planner preferences the AI read from the visitor's words (or the last ones it tried when nothing fits). */
export interface RouteUnderstanding {
  startsAt: string;
  availableMinutes: number;
  interests: string[];
  budgetMinor?: number;
  travelMode: 'DRIVING' | 'WALKING';
  maxStops?: number;
}

export interface GuideMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** A place the guide recommended, built by the server from its own data (never from the model's words). */
export interface GuidePlaceCard {
  businessId: string;
  branchId: string;
  name: { en: string; ar?: string };
  category: string;
  distanceMeters: number;
  distanceFrom: 'VISITOR' | 'AREA_CENTRE';
  openNow: boolean;
  /** English by contract: "Open now until 21:00", "Opens today 09:00–21:00", "Opens tomorrow 09:00–21:00". */
  hoursNext24h: string;
  priceFromMinor?: number | null;
  /** AI-written, in the reply language. */
  why: string;
}

export interface GuideReply {
  /** Plain text with line breaks, no markdown. AI-generated. */
  reply: string;
  places: GuidePlaceCard[];
  route: RoutePreview | null;
  followUps: string[];
  aiGenerated: true;
  model: string;
}

export interface RouteAssistantResult {
  route: RoutePreview | null;
  understood: RouteUnderstanding | null;
  summary: string;
  stopNotes: { branchId: string; note: string }[];
  followUps: string[];
  aiGenerated: true;
  model: string;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface GuideChatBody {
  regionId: string;
  locale: GuideLocale;
  messages: GuideMessage[];
  start?: Coordinates;
  /** Asked by voice: the server keeps the reply short and easy to say. */
  voice?: boolean;
}

export interface RouteAssistantBody {
  regionId: string;
  start: Coordinates;
  prompt: string;
  locale: GuideLocale;
}
