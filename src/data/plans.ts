import { CrmProvider, IndustryKey, PaidTier, SubscriptionTier } from '../types';

export const ONBOARDING_FEE_USD = 299;

export interface PlanDefinition {
  id: PaidTier;
  name: string;
  audience: string;
  monthlyPriceUsd: number;
  monthlyPriceCents: number;
  recommended?: boolean;
  maxLocations: number;
  allowedIndustries: IndustryKey[];
  allowGeminiAi: boolean;
  allowGoogleLookup: boolean;
  allowCalendarSync: boolean;
  allowTwilioProvisioning: boolean;
  allowQuoteRevival: boolean;
  allowedCrms: Exclude<CrmProvider, 'none'>[];
  allowAutoCrmSync: boolean;
  allowCustomBrain: boolean;
  highlights: string[];
}

export const PLAN_DEFINITIONS: Record<PaidTier, PlanDefinition> = {
  starter: {
    id: 'starter',
    name: 'Small Business Pro',
    audience: 'For single-location shops',
    monthlyPriceUsd: 99,
    monthlyPriceCents: 9900,
    maxLocations: 1,
    allowedIndustries: ['auto', 'roofing'],
    allowGeminiAi: false,
    allowGoogleLookup: false,
    allowCalendarSync: false,
    allowTwilioProvisioning: false,
    allowQuoteRevival: false,
    allowedCrms: [],
    allowAutoCrmSync: false,
    allowCustomBrain: false,
    highlights: [
      '1 business location slot',
      '2 core templates (Auto Repair & Roofing)',
      'Built-in luxury concierge Rule Engine',
      'Missed-call SMS capture & $0 silent drips',
      'Shared Inbox with human handoff timer',
    ],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    audience: 'For growing service teams',
    monthlyPriceUsd: 249,
    monthlyPriceCents: 24900,
    recommended: true,
    maxLocations: 3,
    allowedIndustries: ['auto', 'roofing', 'hvac', 'medspa', 'dental'],
    allowGeminiAi: true,
    allowGoogleLookup: true,
    allowCalendarSync: true,
    allowTwilioProvisioning: false,
    allowQuoteRevival: true,
    allowedCrms: ['webhook_zapier', 'hubspot', 'gohighlevel'],
    allowAutoCrmSync: false,
    allowCustomBrain: false,
    highlights: [
      'Up to 3 business location slots',
      'All 5 industry templates (+ HVAC, Med Spa, Dental)',
      'Gemini AI Front-Desk Concierge unlocked',
      'Google Business Lookup & Google Calendar booking sync',
      'Core CRMs (Zapier/Webhook, HubSpot, GoHighLevel)',
      'Dormant Quote Revival campaigns',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Concierge Pro',
    audience: 'For multi-location operators',
    monthlyPriceUsd: 499,
    monthlyPriceCents: 49900,
    maxLocations: 10,
    allowedIndustries: ['auto', 'roofing', 'hvac', 'medspa', 'dental'],
    allowGeminiAi: true,
    allowGoogleLookup: true,
    allowCalendarSync: true,
    allowTwilioProvisioning: true,
    allowQuoteRevival: true,
    allowedCrms: [
      'webhook_zapier',
      'tekmetric',
      'shopmonkey',
      'jobber',
      'acculynx',
      'hubspot',
      'gohighlevel',
    ],
    allowAutoCrmSync: true,
    allowCustomBrain: true,
    highlights: [
      'Up to 10 business location slots',
      'Live Twilio numbers, A2P 10DLC & Voice/SMS webhooks',
      'All 7 CRMs (+ Tekmetric, Shopmonkey, Jobber, AccuLynx)',
      'Automatic CRM sync, Google Calendar & audit log',
      'Full 6-pillar Front-Desk Policy & Safety Brain editor',
    ],
  },
};

export const PLAN_LIST: PlanDefinition[] = [
  PLAN_DEFINITIONS.starter,
  PLAN_DEFINITIONS.growth,
  PLAN_DEFINITIONS.pro,
];

export interface ComparisonRow {
  feature: string;
  preview: string;
  starter: string;
  growth: string;
  pro: string;
}

export const PLAN_COMPARISON_ROWS: ComparisonRow[] = [
  {
    feature: 'Monthly Subscription',
    preview: '$0 (Read-Only)',
    starter: '$99 / mo',
    growth: '$249 / mo',
    pro: '$499 / mo',
  },
  {
    feature: 'One-Time Onboarding',
    preview: 'Required to activate',
    starter: '$299 once',
    growth: '$299 once',
    pro: '$299 once',
  },
  {
    feature: 'Business Locations',
    preview: 'Sample only',
    starter: '1 location',
    growth: 'Up to 3 locations',
    pro: 'Up to 10 locations',
  },
  {
    feature: 'Industry Templates',
    preview: 'Sample view',
    starter: '2 (Auto, Roofing)',
    growth: 'All 5 verticals',
    pro: 'All 5 verticals',
  },
  {
    feature: 'Front-Desk SMS Engine',
    preview: 'Sample playback',
    starter: 'Rule Engine only',
    growth: 'Gemini AI + Rules',
    pro: 'Gemini AI + Rules',
  },
  {
    feature: 'Google Business Lookup',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Included',
    pro: 'Included',
  },
  {
    feature: 'Google Calendar Live Booking',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Included',
    pro: 'Included',
  },
  {
    feature: 'Twilio Numbers & A2P 10DLC',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Locked',
    pro: 'Full Provisioning',
  },
  {
    feature: 'Dormant Quote Revival',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Included',
    pro: 'Included',
  },
  {
    feature: 'CRM Connectors',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Zapier, HubSpot, GHL',
    pro: 'All 7 Vertical CRMs',
  },
  {
    feature: 'Auto CRM Sync & Audit Log',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Manual push only',
    pro: 'Auto-triggers + Log',
  },
  {
    feature: 'Custom 6-Pillar Policy Brain',
    preview: 'Locked',
    starter: 'Locked',
    growth: 'Template locked',
    pro: 'Full custom editor',
  },
];

export function isPaidTier(tier: SubscriptionTier | undefined | null): tier is PaidTier {
  return tier === 'starter' || tier === 'growth' || tier === 'pro';
}

export function getTierCapabilities(tier: SubscriptionTier): {
  isPaid: boolean;
  maxLocations: number;
  allowedIndustries: IndustryKey[];
  allowGeminiAi: boolean;
  allowGoogleLookup: boolean;
  allowCalendarSync: boolean;
  allowTwilioProvisioning: boolean;
  allowQuoteRevival: boolean;
  allowedCrms: Exclude<CrmProvider, 'none'>[];
  allowAutoCrmSync: boolean;
  allowCustomBrain: boolean;
} {
  if (!isPaidTier(tier)) {
    return {
      isPaid: false,
      maxLocations: 0,
      allowedIndustries: ['auto'],
      allowGeminiAi: false,
      allowGoogleLookup: false,
      allowCalendarSync: false,
      allowTwilioProvisioning: false,
      allowQuoteRevival: false,
      allowedCrms: [],
      allowAutoCrmSync: false,
      allowCustomBrain: false,
    };
  }
  const def = PLAN_DEFINITIONS[tier];
  return {
    isPaid: true,
    maxLocations: def.maxLocations,
    allowedIndustries: def.allowedIndustries,
    allowGeminiAi: def.allowGeminiAi,
    allowGoogleLookup: def.allowGoogleLookup,
    allowCalendarSync: def.allowCalendarSync,
    allowTwilioProvisioning: def.allowTwilioProvisioning,
    allowQuoteRevival: def.allowQuoteRevival,
    allowedCrms: def.allowedCrms,
    allowAutoCrmSync: def.allowAutoCrmSync,
    allowCustomBrain: def.allowCustomBrain,
  };
}
