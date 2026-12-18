export type IndustryKey = 'auto' | 'roofing' | 'hvac' | 'medspa' | 'dental';

export type PaidTier = 'starter' | 'growth' | 'pro';
export type SubscriptionTier = 'preview' | PaidTier;

export type ViewTab = 'command' | 'inbox' | 'simulator' | 'setup' | 'billing' | 'analytics';

export interface SubscriptionState {
  tier: SubscriptionTier;
  onboardingPaid: boolean;
  onboardingFeeCents: number;
  monthlyPriceCents: number;
  status: 'preview' | 'active' | 'canceled';
  receiptId: string | null;
  entitlementToken: string | null;
  tokenVersion: number;
  billingName?: string;
  cardLast4?: string;
  activatedAtMs?: number;
  canceledAtMs?: number | null;
  cancelReason?: string;
  lastVerifiedWriteAtMs?: number;
  isAdminDemo?: boolean;
}

export interface SubscriptionWriteVerification {
  verified: boolean;
  path: string;
  status: 'active' | 'canceled';
  tokenVersion: number;
  verifiedAtMs: number;
}

export type EngineMode = 'ai' | 'rules';

export type UrgencyLevel = 'Critical Safety' | 'Priority' | 'Standard' | 'Closed / Opted Out';

export type LeadStage =
  | 'silent_drip_1'
  | 'silent_drip_2'
  | 'silent_drip_3'
  | 'callback_needed'
  | 'quote_revival'
  | 'secured'
  | 'engaged';

export type CrmProvider =
  | 'none'
  | 'webhook_zapier'
  | 'tekmetric'
  | 'shopmonkey'
  | 'jobber'
  | 'acculynx'
  | 'hubspot'
  | 'gohighlevel';

export type CrmSyncEventType =
  | 'connection_test'
  | 'missed_call'
  | 'escalation'
  | 'slot_secured'
  | 'manual_push';

export interface GooglePlaceInfo {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  phone: string;
  websiteUri: string;
  weekdayDescriptions: string[];
  mapsUri: string;
}

export interface CrmConfig {
  provider: CrmProvider;
  webhookUrl: string;
  apiToken: string;
  accountOrShopId: string;
  pipelineOrStage: string;
  autoSyncOnMissedCall: boolean;
  autoSyncOnEscalation: boolean;
  autoSyncOnSecured: boolean;
  connectedAt: number | null;
}

export interface CrmSyncLog {
  id: string;
  businessId: string;
  leadId: string;
  provider: Exclude<CrmProvider, 'none'>;
  eventType: CrmSyncEventType;
  status: 'success' | 'error';
  httpStatus: number;
  message: string;
  isTest: boolean;
  createdAtMs: number;
}

export type TenDlcStatus =
  | 'not_started'
  | 'brand_pending'
  | 'brand_verified'
  | 'campaign_pending'
  | 'verified'
  | 'failed';

export interface TwilioProvisioningConfig {
  phoneNumber: string;
  phoneSid: string;
  messagingServiceSid: string;
  brandSid: string;
  campaignSid: string;
  tenDlcStatus: TenDlcStatus;
  legalBusinessName: string;
  ein: string;
  vertical: string;
  areaCode: string;
  webhooksSyncedAt: number | null;
}

export type DripSchedulePreset = 'test_fast' | 'production';

export interface LiveAutomationSettings {
  useTrialTemplates: boolean;
  missedCallTemplate: string;
  dripTemplate: string;
  dripPreset: DripSchedulePreset;
  autoSyncBookingsToCalendar: boolean;
}

export interface TwilioWebhookEvent {
  id: string;
  kind:
    | 'voice_missed_call'
    | 'inbound_sms'
    | 'outbound_sms'
    | 'opt_out'
    | 'opt_in'
    | 'drip_auto_sent';
  from: string;
  to: string;
  body: string;
  replySent: string;
  twilioSid?: string;
  businessId?: string;
  businessName?: string;
  stage?: LeadStage;
  bookingDetected?: boolean;
  suggestedSlot?: string;
  createdAtMs: number;
}

export interface CalendarSyncConfig {
  enabled: boolean;
  calendarId: string;
  calendarSummary: string;
  timeZone: string;
  slotDurationMinutes: number;
  lastSyncedAt: number | null;
}

export interface CalendarSlotOption {
  dateLabel: string;
  isoDate: string;
  timeLabel: string;
  startIso: string;
  endIso: string;
}

export interface AdminAnalyticsRecord {
  id: string;
  businessName: string;
  ownerEmail: string;
  industry: IndustryKey;
  tier: PaidTier;
  status: 'active' | 'canceled';
  monthlyPriceCents: number;
  onboardingFeeCents: number;
  startedAtMs: number;
  canceledAtMs: number | null;
  cancelReason: string;
  isMockSeed: boolean;
}

export interface ThreadMessage {
  sender: string;
  text: string;
  timestamp?: string;
}

export interface Lead {
  id: string;
  businessId?: string;
  name: string;
  phone: string;
  channel: string;
  stage: LeadStage;
  stageLabel: string;
  summary: string;
  secured: boolean;
  hotLead: boolean;
  nonSmsLine: boolean;
  optedOut: boolean;
  humanLocked: boolean;
  lastActor: 'bot' | 'staff' | 'customer';
  handoffNote: string;
  lastCallAt: number | null;
  missedCount: number;
  messages: ThreadMessage[];
  lastCrmSyncStatus?: 'synced' | 'failed' | 'pending';
  lastCrmSyncAt?: number;
  lastCrmSyncProvider?: string;
  calendarEventId?: string;
  calendarEventUrl?: string;
}

export interface FrontDeskBrain {
  services: string;
  pricingPolicy: string;
  inspectionsTurnaround: string;
  dropoffAccess: string;
  warrantiesInsurance: string;
  escalationSafety: string;
}

export interface BusinessConfig {
  id?: string;
  slotIndex?: number;
  industry?: IndustryKey;
  businessName: string;
  personaName: string;
  ticketValue: number;
  address: string;
  phone: string;
  website: string;
  hoursLabel: string;
  autoResumeMinutes?: number;
  openSlotsSample: string[];
  quickPrompts: string[];
  brain: FrontDeskBrain;
  googlePlace: GooglePlaceInfo | null;
  crmConfig: CrmConfig;
  twilioConfig?: TwilioProvisioningConfig;
  calendarConfig?: CalendarSyncConfig;
}

export interface SimState {
  optedOut: boolean;
  hasActiveBooking: boolean;
  customerName: string | null;
  issue: string | null;
  detail: string | null;
  serviceAddress: string | null;
  insuranceOrWarranty: string | null;
  timePref: string | null;
  callbackPhone: string | null;
  routingDestination: string;
  urgencyLevel: UrgencyLevel;
  policyMatched: string | null;
  documentedNotes: string[];
  hotLead: boolean;
  escalated: boolean;
  secured: boolean;
  resolved: boolean;
  turnCount: number;
  lastBotReply: string;
  messages: ThreadMessage[];
}

export interface GeminiFrontDeskResponse {
  reply: string;
  customerName?: string;
  issue: string;
  vehicleOrDetail: string;
  serviceAddress?: string;
  insuranceOrWarranty?: string;
  timePreference: string;
  callbackPhone: string;
  routingDestination?: string;
  urgencyLevel?: UrgencyLevel;
  policyMatched?: string;
  intakeNote?: string;
  hotLead: boolean;
  escalateToHuman: boolean;
  slotSecured: boolean;
}
