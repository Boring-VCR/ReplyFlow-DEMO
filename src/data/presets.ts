import {
  BusinessConfig,
  CalendarSyncConfig,
  CrmConfig,
  CrmProvider,
  IndustryKey,
  Lead,
  TwilioProvisioningConfig,
} from '../types';

export const DEFAULT_CRM_CONFIG: CrmConfig = {
  provider: 'none',
  webhookUrl: '',
  apiToken: '',
  accountOrShopId: '',
  pipelineOrStage: '',
  autoSyncOnMissedCall: true,
  autoSyncOnEscalation: true,
  autoSyncOnSecured: true,
  connectedAt: null,
};

export const DEFAULT_TWILIO_CONFIG: TwilioProvisioningConfig = {
  phoneNumber: '',
  phoneSid: '',
  messagingServiceSid: '',
  brandSid: '',
  campaignSid: '',
  tenDlcStatus: 'not_started',
  legalBusinessName: '',
  ein: '',
  vertical: 'AUTOMOTIVE',
  areaCode: '303',
  webhooksSyncedAt: null,
};

export const DEFAULT_CALENDAR_CONFIG: CalendarSyncConfig = {
  enabled: false,
  calendarId: 'primary',
  calendarSummary: 'Primary Google Calendar',
  timeZone: 'America/Denver',
  slotDurationMinutes: 60,
  lastSyncedAt: null,
};

export interface TwilioTrialTemplate {
  id:
    | 'sms_2fa'
    | 'sms_appointment_reminders'
    | 'sms_order_confirmation'
    | 'sms_delivery_updates'
    | 'sms_customer_support'
    | 'sms_marketing_promotions'
    | 'sms_event_notifications'
    | 'sms_account_alerts'
    | 'sms_feedback_surveys'
    | 'sms_internal_alerts';
  label: string;
  description: string;
}

export const TWILIO_TRIAL_SMS_TEMPLATES: TwilioTrialTemplate[] = [
  { id: 'sms_appointment_reminders', label: 'Appointment Reminders', description: 'Upcoming bookings & check-ins' },
  { id: 'sms_customer_support', label: 'Customer Support', description: 'Front-desk replies & help' },
  { id: 'sms_2fa', label: 'Two-Factor Auth (2FA)', description: 'Verification & login codes' },
  { id: 'sms_order_confirmation', label: 'Order Confirmation', description: 'Service or order receipts' },
  { id: 'sms_delivery_updates', label: 'Delivery Updates', description: 'Status & dispatch updates' },
  { id: 'sms_account_alerts', label: 'Account Alerts', description: 'Important account notices' },
  { id: 'sms_event_notifications', label: 'Event Notifications', description: 'Schedule & event notices' },
  { id: 'sms_marketing_promotions', label: 'Marketing & Promotions', description: 'Offers & announcements' },
  { id: 'sms_feedback_surveys', label: 'Feedback & Surveys', description: 'Post-visit review requests' },
  { id: 'sms_internal_alerts', label: 'Internal Alerts', description: 'Staff & admin escalations' },
];

export const INDUSTRY_OPTIONS: Array<{ key: IndustryKey; label: string }> = [
  { key: 'auto', label: 'Colorado Auto Repair' },
  { key: 'roofing', label: 'Colorado Roofing' },
  { key: 'hvac', label: 'HVAC & Plumbing' },
  { key: 'medspa', label: 'Med Spa & Aesthetics' },
  { key: 'dental', label: 'Dental & Orthodontics' },
];

export function normalizeIndustry(val?: string | null): IndustryKey {
  if (val === 'roofing' || val === 'hvac' || val === 'medspa' || val === 'dental') {
    return val;
  }
  return 'auto';
}

export interface CrmProviderMeta {
  id: Exclude<CrmProvider, 'none'>;
  name: string;
  category: 'Automation' | 'Auto Repair' | 'Roofing & Field' | 'General CRM';
  description: string;
  defaultEndpointHint: string;
  requiresAccountId: boolean;
  accountIdLabel: string;
  accountIdPlaceholder: string;
  tokenLabel: string;
  stageLabel: string;
  stagePlaceholder: string;
}

export const CRM_PROVIDERS: CrmProviderMeta[] = [
  {
    id: 'webhook_zapier',
    name: 'Webhook / Zapier',
    category: 'Automation',
    description: 'Send structured lead JSON to any Zapier Catch Hook, Make, n8n, or custom HTTPS endpoint.',
    defaultEndpointHint: 'https://hooks.zapier.com/hooks/catch/...',
    requiresAccountId: false,
    accountIdLabel: 'Workspace / Source Tag (Optional)',
    accountIdPlaceholder: 'e.g. replyflow-front-desk',
    tokenLabel: 'Signing Secret / Bearer Token (Optional)',
    stageLabel: 'Event Routing Label',
    stagePlaceholder: 'e.g. Front Desk Recovery',
  },
  {
    id: 'tekmetric',
    name: 'Tekmetric',
    category: 'Auto Repair',
    description: 'Push missed-call motorists, vehicle details, and safety triage briefs directly into Tekmetric.',
    defaultEndpointHint: 'https://shop.tekmetric.com/api/v1/customers (or bridge webhook)',
    requiresAccountId: true,
    accountIdLabel: 'Tekmetric Shop ID',
    accountIdPlaceholder: 'e.g. 4812',
    tokenLabel: 'Tekmetric API Bearer Token',
    stageLabel: 'Service Writer Queue / Tag',
    stagePlaceholder: 'e.g. Missed Call Lead',
  },
  {
    id: 'shopmonkey',
    name: 'Shopmonkey',
    category: 'Auto Repair',
    description: 'Create customers and service requests with vehicle notes and booking windows in Shopmonkey.',
    defaultEndpointHint: 'https://api.shopmonkey.io/v3/customer (or bridge webhook)',
    requiresAccountId: false,
    accountIdLabel: 'Shopmonkey Location ID (Optional)',
    accountIdPlaceholder: 'e.g. loc_9f2a1',
    tokenLabel: 'Shopmonkey API Key / Bearer Token',
    stageLabel: 'Workflow Status',
    stagePlaceholder: 'e.g. Estimate Requested',
  },
  {
    id: 'jobber',
    name: 'Jobber',
    category: 'Roofing & Field',
    description: 'Sync storm inspection requests, property addresses, and homeowner callbacks into Jobber.',
    defaultEndpointHint: 'https://api.getjobber.com/api/graphql (or bridge webhook)',
    requiresAccountId: false,
    accountIdLabel: 'Jobber Account Tag (Optional)',
    accountIdPlaceholder: 'e.g. storm-inspections',
    tokenLabel: 'Jobber OAuth Access Token',
    stageLabel: 'Request Source / Queue',
    stagePlaceholder: 'e.g. ReplyFlow SMS Concierge',
  },
  {
    id: 'acculynx',
    name: 'AccuLynx',
    category: 'Roofing & Field',
    description: 'Route Colorado hail/wind leads, insurance carrier details, and emergency tarp alerts into AccuLynx.',
    defaultEndpointHint: 'https://api.acculynx.com/api/v2/leads (or bridge webhook)',
    requiresAccountId: false,
    accountIdLabel: 'AccuLynx Location / Office ID (Optional)',
    accountIdPlaceholder: 'e.g. denver-metro',
    tokenLabel: 'AccuLynx API Key',
    stageLabel: 'Lead Milestone / Trade',
    stagePlaceholder: 'e.g. Storm Inspection · Prospect',
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    category: 'General CRM',
    description: 'Upsert contacts and log missed-call recovery & booking notes in your HubSpot CRM pipeline.',
    defaultEndpointHint: 'https://api.hubapi.com/crm/v3/objects/contacts',
    requiresAccountId: false,
    accountIdLabel: 'Portal / Hub ID (Optional)',
    accountIdPlaceholder: 'e.g. 24910382',
    tokenLabel: 'HubSpot Private App Token',
    stageLabel: 'Lifecycle / Deal Stage',
    stagePlaceholder: 'e.g. appointmentscheduled',
  },
  {
    id: 'gohighlevel',
    name: 'GoHighLevel',
    category: 'General CRM',
    description: 'Sync contacts, tags, and opportunity pipelines directly to your GoHighLevel sub-account.',
    defaultEndpointHint: 'https://services.leadconnectorhq.com/contacts/upsert',
    requiresAccountId: true,
    accountIdLabel: 'GHL Location ID',
    accountIdPlaceholder: 'e.g. vE8k2Qx...',
    tokenLabel: 'GHL Private Integration Token',
    stageLabel: 'Pipeline / Tag',
    stagePlaceholder: 'e.g. missed-call-recovery',
  },
];

export const INDUSTRY_PRESETS: Record<IndustryKey, BusinessConfig> = {
  auto: {
    id: 'preset-auto',
    industry: 'auto',
    businessName: 'Front Range Auto Care',
    personaName: 'Maya',
    ticketValue: 650,
    address: '1420 S Broadway, Denver, CO · Serving Metro Denver & Front Range',
    phone: '(303) 555-0190',
    website: 'https://frontrangeautocare.example.com',
    hoursLabel: 'Mon-Sat 7:30 AM - 6:00 PM · Closed Sundays',
    autoResumeMinutes: 45,
    openSlotsSample: ['8:30 AM', '10:00 AM', '1:30 PM', '3:30 PM'],
    quickPrompts: [
      'Do you do shocks & struts on a 2019 Subaru Outback?',
      'How much is a brake quote?',
      'Can I drop my keys off tonight?',
      "What's the status of my car?",
      'Are you open this Sunday?',
      'My car is violently shaking on I-25',
    ],
    brain: {
      services:
        'Full-service mechanical repair: check-engine diagnostics, brakes, shocks/struts & suspension, wheel alignment, oil & factory maintenance, timing belts, A/C, Subaru/AWD & hybrid/light diesel service. Excludes collision/body paint and windshield glass replacement.',
      pricingPolicy:
        'Listed flat rates: $129 full digital diagnostic scan (applied toward repair if approved), $59 synthetic oil & safety inspection, $139 4-wheel alignment. Never quote custom brake, suspension, or engine repairs over text without inspecting the vehicle first.',
      inspectionsTurnaround:
        'Same-day diagnostics and digital photo inspection reports sent to your phone before any work starts. Most routine brake and maintenance jobs finish same day; major suspension or engine jobs take 1-2 business days.',
      dropoffAccess:
        'Early-bird and after-hours Night-Owl drop box is locked right next to the main bay service door. Put your keys in the envelope provided with your name, phone number, and vehicle issue.',
      warrantiesInsurance:
        '24-month / 24,000-mile nationwide parts & labor warranty. Complimentary local shuttle or rideshare within 8 miles. We coordinate directly with most extended warranty providers (CarMax, Endurance, SilverRock).',
      escalationSafety:
        'If a driver reports violent shaking, brake pedal going to the floor, overheating, smoke, or a flashing check-engine light, instruct them to pull over safely first, flag as HOT LEAD, and escalate immediately to a service advisor.',
    },
    googlePlace: null,
    crmConfig: { ...DEFAULT_CRM_CONFIG },
    twilioConfig: { ...DEFAULT_TWILIO_CONFIG, vertical: 'AUTOMOTIVE' },
    calendarConfig: { ...DEFAULT_CALENDAR_CONFIG },
  },
  roofing: {
    id: 'preset-roofing',
    industry: 'roofing',
    businessName: 'Peakline Roofing & Storm',
    personaName: 'Elena',
    ticketValue: 1450,
    address: '7800 E Arapahoe Rd, Centennial, CO · Denver Metro, Boulder & Colorado Springs',
    phone: '(303) 555-0148',
    website: 'https://peaklineroofing.example.com',
    hoursLabel: 'Mon-Sat 7:00 AM - 6:00 PM · Closed Sundays',
    autoResumeMinutes: 45,
    openSlotsSample: ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM'],
    quickPrompts: [
      'We had hail last night, can you inspect on the 14th?',
      'Water is leaking through our ceiling right now',
      'Do you work with State Farm insurance claims?',
      'Can you give me a rough roof replacement quote over text?',
      "What's the status of my roof crew?",
      'Are you open Sunday?',
    ],
    brain: {
      services:
        'Colorado hail & wind storm inspections, active leak detection & emergency tarping, Class 4 impact-resistant shingle replacements, standing-seam metal, TPO flat roofs, gutters, and flashing. Excludes interior drywall painting.',
      pricingPolicy:
        'Free 15-point storm & leak inspection with drone photo report. Emergency roof tarping is a flat $275 (credited toward full repair). Custom roof repair or replacement quotes require on-roof measurement and cannot be estimated accurately over text.',
      inspectionsTurnaround:
        '45-minute roof, gutter, and attic inspection with same-day photo report. Active leaks prioritized same day; standard storm inspections scheduled within 24-48 hours.',
      dropoffAccess:
        'Homeowners do not need to be home for exterior roof & hail inspections as long as side yard gates are unlocked and pets are indoors. We text the photo report immediately after.',
      warrantiesInsurance:
        '10-year workmanship warranty plus manufacturer lifetime shingle coverage. Full Xactimate insurance claim documentation and on-site adjuster meet-ups for State Farm, Allstate, USAA, and Farmers.',
      escalationSafety:
        'If a caller reports active water pouring through a ceiling, sagging drywall, or downed power/weather lines near the roof, advise staying clear of the wet area/electrical hazard, flag as HOT LEAD, and escalate to the project coordinator immediately.',
    },
    googlePlace: null,
    crmConfig: { ...DEFAULT_CRM_CONFIG },
    twilioConfig: { ...DEFAULT_TWILIO_CONFIG, vertical: 'REAL_ESTATE' },
    calendarConfig: { ...DEFAULT_CALENDAR_CONFIG },
  },
  hvac: {
    id: 'preset-hvac',
    industry: 'hvac',
    businessName: 'Summit Comfort HVAC & Plumbing',
    personaName: 'Clara',
    ticketValue: 950,
    address: '3150 S Wadsworth Blvd, Lakewood, CO · Metro Denver, Littleton & Golden',
    phone: '(303) 555-0162',
    website: 'https://summitcomfortco.example.com',
    hoursLabel: 'Mon-Sat 7:00 AM - 7:00 PM · Closed Sundays (24/7 Emergency Dispatch)',
    autoResumeMinutes: 45,
    openSlotsSample: ['8:00 AM', '10:30 AM', '1:00 PM', '3:30 PM'],
    quickPrompts: [
      'Our furnace stopped blowing warm air, can you check a Lennox system?',
      'How much is an AC or furnace diagnostic visit?',
      'We smell gas near our water heater!',
      'Do you work with American Home Shield warranties?',
      "What's the status of my technician dispatch?",
      'Are you open this Sunday?',
    ],
    brain: {
      services:
        'Residential heating, cooling, and plumbing: high-efficiency furnaces, central A/C, heat pumps, tankless water heaters, burst pipe & leak repair, sump pumps, and air-quality filtration. Excludes commercial ammonia chillers and municipal street sewer excavation.',
      pricingPolicy:
        'Listed flat rates: $89 diagnostic dispatch fee (credited toward any approved repair), $129 seasonal furnace or A/C tune-up. Never quote full HVAC system replacements or major repiping over text without an on-site load and line inspection.',
      inspectionsTurnaround:
        'Same-day priority windows for no-heat, no-AC, and active plumbing leaks. Technicians send an upfront flat-rate repair menu to your phone before starting any work.',
      dropoffAccess:
        'An adult 18 or older must be on site for interior utility room access, with clear pathways around the furnace, breaker panel, and main water shutoff valve.',
      warrantiesInsurance:
        '5-year parts & labor guarantee on repairs, 10-year manufacturer equipment warranties, and 0% APR financing options. We coordinate directly with American Home Shield, Choice Home Warranty, and Fidelity.',
      escalationSafety:
        'If a caller smells gas, hears a carbon monoxide alarm, or has a burst pipe flooding the home, instruct them to evacuate immediately for gas/CO or turn off the main water shutoff if safe, flag as HOT LEAD, and escalate to emergency dispatch.',
    },
    googlePlace: null,
    crmConfig: { ...DEFAULT_CRM_CONFIG },
    twilioConfig: { ...DEFAULT_TWILIO_CONFIG, vertical: 'HOME_SERVICES' },
    calendarConfig: { ...DEFAULT_CALENDAR_CONFIG },
  },
  medspa: {
    id: 'preset-medspa',
    industry: 'medspa',
    businessName: 'Lumina Med Spa & Aesthetics',
    personaName: 'Aria',
    ticketValue: 780,
    address: '2450 E 3rd Ave, Cherry Creek, Denver, CO · Serving Denver & Cherry Creek',
    phone: '(303) 555-0185',
    website: 'https://luminamedspa.example.com',
    hoursLabel: 'Tue-Sat 9:00 AM - 6:00 PM · Closed Sundays & Mondays',
    autoResumeMinutes: 45,
    openSlotsSample: ['9:30 AM', '11:30 AM', '2:00 PM', '4:15 PM'],
    quickPrompts: [
      'Do you offer HydraFacial or Botox consultations?',
      'How much is a skin consultation or HydraFacial?',
      'I had laser yesterday and have blistering and swelling',
      'What is your parking and check-in process?',
      'Do you take Alle rewards or Cherry financing?',
      'Are you open Monday?',
    ],
    brain: {
      services:
        'Medical aesthetics & skin rejuvenation: neuromodulators (Botox/Dysport), dermal fillers, signature HydraFacial, microneedling, IPL & laser resurfacing, and medical-grade chemical peels. Excludes surgical facelifts, general plastic surgery, and dermatology pathology.',
      pricingPolicy:
        'Listed flat rates: $75 comprehensive VISIA skin consultation (100% applied toward treatment), $249 signature HydraFacial, $13/unit neuromodulators. Custom multi-syringe filler or laser package totals require an in-person clinical assessment and cannot be quoted blindly over text.',
      inspectionsTurnaround:
        '30-minute aesthetic consultations include a personalized treatment roadmap and same-day availability when openings permit. Most injectable and facial visits finish within 45-60 minutes.',
      dropoffAccess:
        'Complimentary 2-hour validated garage parking behind our Cherry Creek suite. Please arrive 10 minutes early with a clean face and avoid blood thinners or heavy sun exposure 48 hours prior.',
      warrantiesInsurance:
        'Board-certified nurse injectors and medical director oversight. We accept Alle, Aspire rewards, HSA/FSA for qualifying services, and Cherry 0% monthly payment plans. 24-hour notice required to avoid a $50 late cancellation fee.',
      escalationSafety:
        'If a guest reports post-treatment vision changes, severe pain, blanching, spreading rash, or blistering, advise seeking immediate medical attention if urgent, flag as HOT LEAD, and escalate directly to our clinical nurse lead.',
    },
    googlePlace: null,
    crmConfig: { ...DEFAULT_CRM_CONFIG },
    twilioConfig: { ...DEFAULT_TWILIO_CONFIG, vertical: 'HEALTHCARE_AND_LIFE_SCIENCES' },
    calendarConfig: { ...DEFAULT_CALENDAR_CONFIG },
  },
  dental: {
    id: 'preset-dental',
    industry: 'dental',
    businessName: 'Mile High Smile Studio',
    personaName: 'Nora',
    ticketValue: 1150,
    address: '1601 Blake St, Suite 210, Denver, CO · LoDo & Central Denver',
    phone: '(303) 555-0124',
    website: 'https://milehighsmilestudio.example.com',
    hoursLabel: 'Mon-Fri 7:30 AM - 5:00 PM · Closed Weekends',
    autoResumeMinutes: 45,
    openSlotsSample: ['8:00 AM', '10:00 AM', '1:30 PM', '3:30 PM'],
    quickPrompts: [
      'Do you offer Invisalign or same-day porcelain crowns?',
      'How much is a new patient exam and cleaning?',
      'I just knocked out a tooth and my face is swelling!',
      'Do you take Delta Dental PPO insurance?',
      "What's the status of my crown lab order?",
      'Are you open this Saturday?',
    ],
    brain: {
      services:
        'Comprehensive family, cosmetic, and restorative dentistry: preventive hygiene, digital 3D imaging, Invisalign clear aligners, same-day CEREC crowns, dental implants, teeth whitening, and emergency toothache relief. Excludes hospital-based general anesthesia surgery.',
      pricingPolicy:
        'Listed flat rates: $99 New Patient Exam, Digital X-Rays & Cleaning (uninsured welcome rate), $145 Emergency Problem-Focused Exam & X-Ray. Custom crown, root canal, implant, or Invisalign treatment totals require an X-ray and dentist exam before quoting.',
      inspectionsTurnaround:
        'Same-day emergency dental triage slots reserved daily. New-patient digital 3D scans and cleanings take 60 minutes, with transparent insurance benefit breakdowns before any treatment begins.',
      dropoffAccess:
        'Validated building garage entrance on Wazee St and step-free elevator access to Suite 210. Complete digital health intake forms via the text link before arrival to skip waiting-room paperwork.',
      warrantiesInsurance:
        'In-network with Delta Dental, Cigna, MetLife, and Aetna PPO plans, plus CareCredit and Sunbit flexible monthly financing. 5-year crown & veneer craftsmanship guarantee with routine 6-month cleanings.',
      escalationSafety:
        'If a patient reports a knocked-out permanent tooth, facial swelling affecting breathing or swallowing, fever, or uncontrolled bleeding, provide calm first-aid guidance (keep knocked-out tooth moist in milk/saline; go to ER if airway swelling), flag as HOT LEAD, and escalate immediately to our on-call clinical coordinator.',
    },
    googlePlace: null,
    crmConfig: { ...DEFAULT_CRM_CONFIG },
    twilioConfig: { ...DEFAULT_TWILIO_CONFIG, vertical: 'HEALTHCARE_AND_LIFE_SCIENCES' },
    calendarConfig: { ...DEFAULT_CALENDAR_CONFIG },
  },
};

export function createInitialLeads(
  industry: IndustryKey,
  businessOverride?: Partial<BusinessConfig>
): Lead[] {
  const now = Date.now();
  const baseCfg = INDUSTRY_PRESETS[industry];
  const businessName = businessOverride?.businessName || baseCfg.businessName;
  const persona = businessOverride?.personaName || baseCfg.personaName;
  const businessId = businessOverride?.id || baseCfg.id || `preset-${industry}`;

  if (industry === 'roofing') {
    return [
      {
        id: `ld-${businessId}-1`,
        businessId,
        name: 'Hannah Gallagher',
        phone: '(303) 555-0142',
        channel: 'Missed Call -> SMS',
        stage: 'silent_drip_1',
        stageLabel: 'Silent Drip #1 (Instant SMS Sent)',
        summary: 'Missed call after storm inquiry; instant SMS sent, awaiting reply.',
        secured: false,
        hotLead: false,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 8 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Hannah, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-2`,
        businessId,
        name: 'Marcus Delgado',
        phone: '(720) 555-0188',
        channel: 'Missed Call -> SMS',
        stage: 'engaged',
        stageLabel: 'Inspection Scheduled (Tue 11:00 AM)',
        summary: 'Active ridge vent leak inspection booked; photo report requested.',
        secured: true,
        hotLead: true,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 52 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Marcus, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
          {
            sender: 'customer',
            text: 'Noticing water spots near our hallway vent after last night rain. Can someone inspect Tuesday morning?',
          },
          {
            sender: persona,
            text: 'We can definitely inspect that for you. For Tuesday, we have openings at 9:00 AM or 11:00 AM. Which time works better?',
          },
          {
            sender: 'customer',
            text: '11:00 AM works great.',
          },
          {
            sender: persona,
            text: `You're all set! I've got you down for Tuesday at 11:00 AM at ${businessName}. Just make sure side gates are unlocked if you step out.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-3`,
        businessId,
        name: 'Keller Property Mgmt',
        phone: '(303) 555-0100',
        channel: 'Missed Call · Non-SMS Line',
        stage: 'callback_needed',
        stageLabel: 'Non-SMS Line · Callback Needed',
        summary: 'Landline detected; automated SMS skipped and flagged for coordinator callback.',
        secured: false,
        hotLead: true,
        nonSmsLine: true,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 24 * 60 * 1000,
        missedCount: 2,
        messages: [
          {
            sender: persona,
            text: `[Non-SMS Line Alert] Missed call from Keller Property Mgmt ((303) 555-0100). Automated SMS skipped; flagged HOT LEAD for callback.`,
          },
        ],
      },
    ];
  }

  if (industry === 'hvac') {
    return [
      {
        id: `ld-${businessId}-1`,
        businessId,
        name: 'Grant Mercer',
        phone: '(303) 555-0164',
        channel: 'Missed Call -> SMS',
        stage: 'silent_drip_1',
        stageLabel: 'Silent Drip #1 (Instant SMS Sent)',
        summary: 'Missed call during morning dispatch rush; awaiting homeowner reply.',
        secured: false,
        hotLead: false,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 7 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Grant, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-2`,
        businessId,
        name: 'Diane Kowalczyk',
        phone: '(720) 555-0117',
        channel: 'Missed Call -> SMS',
        stage: 'secured',
        stageLabel: 'Tech Dispatch Secured (Tomorrow 8:00 AM)',
        summary: 'Lennox furnace igniter check booked; $89 diagnostic fee confirmed.',
        secured: true,
        hotLead: true,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 35 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Diane, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
          {
            sender: 'customer',
            text: 'Our Lennox furnace keeps clicking and not lighting. Can someone come out tomorrow morning?',
          },
          {
            sender: persona,
            text: 'We can certainly get a technician out to check your Lennox furnace. For Tomorrow, we have windows at 8:00 AM or 1:00 PM. Which works better?',
          },
          {
            sender: 'customer',
            text: '8:00 AM please.',
          },
          {
            sender: persona,
            text: `You're all set! I have reserved Tomorrow at 8:00 AM with ${businessName}.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-3`,
        businessId,
        name: 'Redwood HOA Maintenance',
        phone: '(303) 555-0100',
        channel: 'Missed Call · Non-SMS Line',
        stage: 'callback_needed',
        stageLabel: 'Non-SMS Line · Callback Needed',
        summary: 'Office landline detected; automated SMS skipped and flagged for dispatch callback.',
        secured: false,
        hotLead: true,
        nonSmsLine: true,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 21 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `[Non-SMS Line Alert] Missed call from Redwood HOA Maintenance ((303) 555-0100). Automated SMS skipped; flagged HOT LEAD for callback.`,
          },
        ],
      },
    ];
  }

  if (industry === 'medspa') {
    return [
      {
        id: `ld-${businessId}-1`,
        businessId,
        name: 'Camille Laurent',
        phone: '(303) 555-0151',
        channel: 'Missed Call -> SMS',
        stage: 'silent_drip_1',
        stageLabel: 'Silent Drip #1 (Instant SMS Sent)',
        summary: 'Missed call while aesthetician was in suite; instant recovery SMS sent.',
        secured: false,
        hotLead: false,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 9 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Camille, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-2`,
        businessId,
        name: 'Sienna Brooks',
        phone: '(720) 555-0192',
        channel: 'Missed Call -> SMS',
        stage: 'secured',
        stageLabel: 'Consultation Booked (Thu 2:00 PM)',
        summary: 'Signature HydraFacial + VISIA skin consult secured for Thursday 2:00 PM.',
        secured: true,
        hotLead: true,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 44 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Sienna, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
          {
            sender: 'customer',
            text: 'Looking to book a HydraFacial before an event this weekend. Any openings Thursday afternoon?',
          },
          {
            sender: persona,
            text: 'We would love to pamper you! For Thursday, we have 2:00 PM or 4:15 PM available. Which time suits you best?',
          },
          {
            sender: 'customer',
            text: '2:00 PM is ideal.',
          },
          {
            sender: persona,
            text: `You're all set! I've reserved Thursday at 2:00 PM at ${businessName} with complimentary validated parking behind our Cherry Creek suite.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-3`,
        businessId,
        name: 'Cherry Creek Concierge Desk',
        phone: '(303) 555-0100',
        channel: 'Missed Call · Non-SMS Line',
        stage: 'callback_needed',
        stageLabel: 'Non-SMS Line · Callback Needed',
        summary: 'Hotel concierge landline detected; flagged for aesthetic coordinator callback.',
        secured: false,
        hotLead: true,
        nonSmsLine: true,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 28 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `[Non-SMS Line Alert] Missed call from Cherry Creek Concierge Desk ((303) 555-0100). Automated SMS skipped; flagged HOT LEAD for callback.`,
          },
        ],
      },
    ];
  }

  if (industry === 'dental') {
    return [
      {
        id: `ld-${businessId}-1`,
        businessId,
        name: 'Lucas Navarro',
        phone: '(303) 555-0133',
        channel: 'Missed Call -> SMS',
        stage: 'silent_drip_1',
        stageLabel: 'Silent Drip #1 (Instant SMS Sent)',
        summary: 'Missed call during morning check-in rush; awaiting patient reply.',
        secured: false,
        hotLead: false,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 5 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Lucas, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-2`,
        businessId,
        name: 'Tessa Whitaker',
        phone: '(720) 555-0171',
        channel: 'Missed Call -> SMS',
        stage: 'secured',
        stageLabel: 'New Patient Exam Booked (Fri 10:00 AM)',
        summary: 'Delta Dental PPO verified; new-patient exam & digital X-rays booked.',
        secured: true,
        hotLead: true,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 48 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `Hey Tessa, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
          },
          {
            sender: 'customer',
            text: 'Do you take Delta Dental PPO for a new patient exam and cleaning Friday?',
          },
          {
            sender: persona,
            text: 'Yes, we are in-network with Delta Dental PPO! For Friday, we have 10:00 AM or 1:30 PM available. Which works better?',
          },
          {
            sender: 'customer',
            text: '10:00 AM works great.',
          },
          {
            sender: persona,
            text: `You're all set! We have you reserved for Friday at 10:00 AM at ${businessName}.`,
          },
        ],
      },
      {
        id: `ld-${businessId}-3`,
        businessId,
        name: 'LoDo Pediatric Referral',
        phone: '(303) 555-0100',
        channel: 'Missed Call · Non-SMS Line',
        stage: 'callback_needed',
        stageLabel: 'Non-SMS Line · Callback Needed',
        summary: 'Clinic landline detected; flagged HOT LEAD for patient coordinator callback.',
        secured: false,
        hotLead: true,
        nonSmsLine: true,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: now - 26 * 60 * 1000,
        missedCount: 1,
        messages: [
          {
            sender: persona,
            text: `[Non-SMS Line Alert] Missed call from LoDo Pediatric Referral ((303) 555-0100). Automated SMS skipped; flagged HOT LEAD for callback.`,
          },
        ],
      },
    ];
  }

  return [
    {
      id: `ld-${businessId}-1`,
      businessId,
      name: 'Devon Alvarez',
      phone: '(303) 555-0174',
      channel: 'Missed Call -> SMS',
      stage: 'silent_drip_1',
      stageLabel: 'Silent Drip #1 (Instant SMS Sent)',
      summary: 'Missed call during morning bay rush; awaiting customer reply.',
      secured: false,
      hotLead: false,
      nonSmsLine: false,
      optedOut: false,
      humanLocked: false,
      lastActor: 'bot',
      handoffNote: '',
      lastCallAt: now - 6 * 60 * 1000,
      missedCount: 1,
      messages: [
        {
          sender: persona,
          text: `Hey Devon, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
        },
      ],
    },
    {
      id: `ld-${businessId}-2`,
      businessId,
      name: 'Rachel Lindqvist',
      phone: '(720) 555-0139',
      channel: 'Missed Call -> SMS',
      stage: 'secured',
      stageLabel: 'Slot Secured (Tomorrow 8:30 AM)',
      summary: '2019 Subaru Outback brake squeal & alignment check booked for 8:30 AM.',
      secured: true,
      hotLead: true,
      nonSmsLine: false,
      optedOut: false,
      humanLocked: false,
      lastActor: 'bot',
      handoffNote: '',
      lastCallAt: now - 40 * 60 * 1000,
      missedCount: 1,
      messages: [
        {
          sender: persona,
          text: `Hey Rachel, sorry we missed your call at ${businessName}! This is ${persona} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`,
        },
        {
          sender: 'customer',
          text: 'My 2019 Subaru Outback brakes started squealing this morning. Can I bring it in tomorrow?',
        },
        {
          sender: persona,
          text: 'Yes, we can definitely check the brakes on your 2019 Subaru Outback! For Tomorrow, we have openings at 8:30 AM or 1:30 PM. Which works better?',
        },
        {
          sender: 'customer',
          text: '8:30 AM please.',
        },
        {
          sender: persona,
          text: `You're all set! I've got you down for Tomorrow at 8:30 AM at ${businessName}.`,
        },
      ],
    },
    {
      id: `ld-${businessId}-3`,
      businessId,
      name: 'Oakridge Fleet Office',
      phone: '(303) 555-0100',
      channel: 'Missed Call · Non-SMS Line',
      stage: 'callback_needed',
      stageLabel: 'Non-SMS Line · Callback Needed',
      summary: 'Office landline detected; SMS skipped and flagged HOT LEAD for service advisor.',
      secured: false,
      hotLead: true,
      nonSmsLine: true,
      optedOut: false,
      humanLocked: false,
      lastActor: 'bot',
      handoffNote: '',
      lastCallAt: now - 19 * 60 * 1000,
      missedCount: 2,
      messages: [
        {
          sender: persona,
          text: `[Non-SMS Line Alert] Missed call from Oakridge Fleet Office ((303) 555-0100). Automated SMS skipped; flagged HOT LEAD for callback.`,
        },
      ],
    },
  ];
}
