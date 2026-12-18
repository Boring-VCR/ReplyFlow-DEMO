import { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Building2,
  CalendarCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Lock,
  Phone,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react';
import { getTierCapabilities } from '../data/plans';
import {
  DEFAULT_CALENDAR_CONFIG,
  DEFAULT_TWILIO_CONFIG,
  INDUSTRY_OPTIONS,
  normalizeIndustry,
  TWILIO_TRIAL_SMS_TEMPLATES,
} from '../data/presets';
import {
  BusinessConfig,
  CrmConfig,
  CrmSyncLog,
  DripSchedulePreset,
  GooglePlaceInfo,
  IndustryKey,
  LiveAutomationSettings,
  PaidTier,
  SubscriptionTier,
} from '../types';
import { CalendarSyncPanel } from './CalendarSyncPanel';
import { CrmOnboardingPanel } from './CrmOnboardingPanel';
import { GoogleBusinessLookup } from './GoogleBusinessLookup';
import { TwilioOnboardingPanel } from './TwilioOnboardingPanel';

interface BusinessSetupProps {
  config: BusinessConfig;
  autoResumeMinutes: number;
  liveAutomation: LiveAutomationSettings;
  syncLogs: CrmSyncLog[];
  isSignedIn: boolean;
  userEmail: string | null;
  entitlementToken: string | null;
  tier: SubscriptionTier;
  isPreviewMode: boolean;
  usedSlots: number;
  onUpdateLiveAutomation: (next: LiveAutomationSettings) => void;
  onSaveConfig: (nextConfig: BusinessConfig, nextAutoResume: number) => Promise<void> | void;
  onResetDefaults: () => void;
  onStartNewBusiness: (templateIndustry: IndustryKey) => void;
  onTestCrmConnection: (
    crmDraft: CrmConfig,
    businessName: string
  ) => Promise<{ ok: boolean; status: number; message: string }>;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

type SetupStep = 1 | 2 | 3 | 4;

const TIMER_OPTIONS = [
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes (Default)' },
  { value: 60, label: '60 minutes' },
  { value: 75, label: '75 minutes' },
  { value: 90, label: '90 minutes' },
  { value: 105, label: '105 minutes' },
  { value: 120, label: '120 minutes (2 hrs)' },
  { value: 180, label: '3 hours' },
  { value: 360, label: '6 hours' },
  { value: 720, label: '12 hours' },
  { value: 1440, label: '24 hours' },
  { value: 0, label: 'Permanent Manual Only' },
];

export function BusinessSetup({
  config,
  autoResumeMinutes,
  liveAutomation,
  syncLogs,
  isSignedIn,
  userEmail,
  entitlementToken,
  tier,
  isPreviewMode,
  usedSlots,
  onUpdateLiveAutomation,
  onSaveConfig,
  onResetDefaults,
  onStartNewBusiness,
  onTestCrmConnection,
  onRequireUpgrade,
}: BusinessSetupProps) {
  const [step, setStep] = useState<SetupStep>(1);
  const [draft, setDraft] = useState<BusinessConfig>(config);
  const [draftResume, setDraftResume] = useState<number>(autoResumeMinutes);
  const [savedFlag, setSavedFlag] = useState(false);
  const [saveError, setSaveError] = useState<{ summary: string; details?: string } | null>(null);
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const caps = getTierCapabilities(tier);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  useEffect(() => {
    setDraftResume(autoResumeMinutes);
  }, [autoResumeMinutes]);

  const hasUnsavedChanges = useMemo(() => {
    return (
      draftResume !== autoResumeMinutes ||
      JSON.stringify(draft) !== JSON.stringify(config)
    );
  }, [draft, config, draftResume, autoResumeMinutes]);

  const stepStatus = useMemo(() => {
    const identityDone = Boolean(draft.businessName.trim() && draft.hoursLabel.trim());
    const brainDone = Boolean(
      draft.brain.services.trim() && draft.brain.pricingPolicy.trim()
    );
    const phoneDone = Boolean(draft.twilioConfig?.phoneNumber?.trim());
    const integrationsDone = Boolean(
      draft.crmConfig.provider !== 'none' || draft.calendarConfig?.enabled
    );
    return {
      1: identityDone,
      2: brainDone,
      3: phoneDone,
      4: integrationsDone,
    };
  }, [draft]);

  const steps: Array<{
    id: SetupStep;
    title: string;
    subtitle: string;
    icon: typeof Building2;
    done: boolean;
  }> = [
    {
      id: 1,
      title: 'Business Identity',
      subtitle: 'Details & hours',
      icon: Building2,
      done: stepStatus[1],
    },
    {
      id: 2,
      title: 'AI Front-Desk Brain',
      subtitle: 'Policies & rules',
      icon: Brain,
      done: stepStatus[2],
    },
    {
      id: 3,
      title: 'Live Phone & SMS',
      subtitle: 'Twilio & Trial drips',
      icon: Phone,
      done: stepStatus[3],
    },
    {
      id: 4,
      title: 'CRM, Calendar & Save',
      subtitle: 'Sync & review',
      icon: CalendarCheck,
      done: stepStatus[4],
    },
  ];

  const handleSave = async () => {
    if (isPreviewMode) {
      onRequireUpgrade(
        'Sign in with Google and complete the $299 onboarding checkout to save business profiles.',
        'starter'
      );
      return;
    }
    setSaveError(null);
    setShowErrorDetails(false);
    setIsSaving(true);
    try {
      await onSaveConfig(draft, draftResume);
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 3000);
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err);
      try {
        const parsed = JSON.parse(raw) as {
          error?: string;
          operationType?: string;
          path?: string;
          diagnostics?: Record<string, unknown>;
        };
        const summary = `Could not save changes to the cloud (${parsed.error || 'please try again'}).`;
        const detailsObj = {
          operation: parsed.operationType || 'write',
          path: parsed.path || '',
          error: parsed.error || raw,
          ...(parsed.diagnostics ? { diagnostics: parsed.diagnostics } : {}),
        };
        setSaveError({
          summary,
          details: JSON.stringify(detailsObj, null, 2),
        });
      } catch {
        setSaveError({ summary: 'Could not save changes to the cloud.', details: raw });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyGooglePlace = (info: GooglePlaceInfo, parsedHours: string) => {
    setDraft((prev) => ({
      ...prev,
      businessName: info.displayName || prev.businessName,
      address: info.formattedAddress || prev.address,
      phone: info.phone || prev.phone,
      website: info.websiteUri || prev.website,
      hoursLabel: parsedHours || prev.hoursLabel,
      googlePlace: info,
    }));
  };

  const updateAutomationField = <K extends keyof LiveAutomationSettings>(
    key: K,
    value: LiveAutomationSettings[K]
  ) => {
    onUpdateLiveAutomation({
      ...liveAutomation,
      [key]: value,
    });
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-white">
              Guided Business Setup Wizard
            </h2>
            {hasUnsavedChanges && !isPreviewMode && (
              <span className="text-xs font-medium text-amber-300">
                Unsaved changes
              </span>
            )}
            {savedFlag && (
              <span className="text-xs font-medium text-emerald-400">
                {isSignedIn ? 'Saved to Cloud' : 'Saved Locally'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            {isSignedIn
              ? 'Walk through all 4 steps to attach your live Twilio number, Trial templates, auto-drips, CRM, and Google Calendar.'
              : 'Sign in with Google above to persist multiple businesses and live connections to the cloud.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (isPreviewMode) {
                onRequireUpgrade('Complete sign-in and $299 onboarding to add a business location.', 'starter');
                return;
              }
              if (usedSlots >= caps.maxLocations) {
                const nextTier: PaidTier = tier === 'starter' ? 'growth' : 'pro';
                onRequireUpgrade(
                  `Location limit reached (${usedSlots} / ${caps.maxLocations}). Upgrade to add more business locations.`,
                  nextTier
                );
                return;
              }
              onStartNewBusiness(normalizeIndustry(draft.industry));
              setStep(1);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-indigo-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPreviewMode || usedSlots >= caps.maxLocations ? (
              <Lock className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            New Location ({caps.isPaid ? `${usedSlots}/${caps.maxLocations}` : 'Locked'})
          </button>
          <button
            type="button"
            onClick={() => {
              if (isPreviewMode) {
                onRequireUpgrade('Sign in and complete $299 onboarding to modify presets.', 'starter');
                return;
              }
              onResetDefaults();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Preset
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPreviewMode ? <Lock className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {isSaving ? 'Saving...' : isPreviewMode ? 'Save · Onboarding Required' : 'Save Front-Desk Profile'}
          </button>
        </div>
      </div>

      {saveError && (
        <div className="bg-rose-950/35 border border-rose-500/40 rounded-lg px-4 py-3 text-xs text-rose-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{saveError.summary}</span>
            {saveError.details && (
              <button
                type="button"
                onClick={() => setShowErrorDetails((prev) => !prev)}
                className="text-[11px] font-medium text-rose-200 underline hover:text-white cursor-pointer whitespace-nowrap"
              >
                {showErrorDetails ? 'Hide technical details' : 'Show technical details'}
              </button>
            )}
          </div>
          {showErrorDetails && saveError.details && (
            <pre className="bg-slate-950/80 border border-rose-500/30 rounded-md p-2.5 text-[11px] text-rose-200/90 font-mono overflow-x-auto whitespace-pre-wrap break-words leading-relaxed">
              {saveError.details}
            </pre>
          )}
        </div>
      )}

      {/* Horizontal 4-Step Wizard Progress Navigation */}
      <nav aria-label="Setup Steps" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {steps.map((item) => {
          const Icon = item.icon;
          const isCurrent = step === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStep(item.id)}
              className={`text-left rounded-xl border px-3.5 py-3 transition-colors flex items-start gap-3 cursor-pointer ${
                isCurrent
                  ? 'bg-indigo-600/15 border-indigo-500/70 text-white'
                  : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:bg-slate-800/60'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold mt-0.5 ${
                  item.done
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : isCurrent
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {item.done ? <Check className="w-3.5 h-3.5" /> : item.id}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs font-semibold truncate">
                  <Icon className="w-3.5 h-3.5 shrink-0 text-indigo-400" />
                  {item.title}
                </span>
                <span className="block text-[11px] text-slate-400 mt-0.5 truncate">
                  {item.subtitle}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Step 1: Business Identity & Google Lookup */}
      {step === 1 && (
        <div className="space-y-5">
          {caps.allowGoogleLookup ? (
            <GoogleBusinessLookup
              linkedPlace={draft.googlePlace}
              onApplyPlace={handleApplyGooglePlace}
              onClearPlace={() => setDraft((prev) => ({ ...prev, googlePlace: null }))}
            />
          ) : (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                  Google Business Profile Auto-Fill
                </div>
                <p className="text-xs text-slate-400">
                  Automatically import hours, address, phone, and website from Google Places. Unlocked on Growth ($249/mo) and Concierge Pro ($499/mo).
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onRequireUpgrade('Google Business Profile Auto-Fill requires Growth ($249/mo).', 'growth')
                }
                className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Upgrade to Growth
              </button>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-indigo-400 shrink-0" />
              <h3 className="text-sm font-semibold text-white">Core Business Identity &amp; Hours</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label htmlFor="cfg-business-name" className="block text-xs text-slate-400 mb-1.5">
                  Business Name
                </label>
                <input
                  id="cfg-business-name"
                  type="text"
                  value={draft.businessName}
                  onChange={(e) => setDraft({ ...draft, businessName: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cfg-persona-name" className="block text-xs text-slate-400 mb-1.5">
                  Front-Desk Agent Name {!caps.allowCustomBrain && '· Pro'}
                </label>
                <input
                  id="cfg-persona-name"
                  type="text"
                  readOnly={!caps.allowCustomBrain}
                  value={draft.personaName}
                  onChange={(e) => setDraft({ ...draft, personaName: e.target.value })}
                  className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                    caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                  }`}
                />
              </div>

              <div>
                <label htmlFor="cfg-phone" className="block text-xs text-slate-400 mb-1.5">
                  Main Business Phone
                </label>
                <input
                  id="cfg-phone"
                  type="tel"
                  readOnly={isPreviewMode}
                  value={draft.phone}
                  onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                  placeholder="(303) 555-0190"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 font-mono text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cfg-ticket-value" className="block text-xs text-slate-400 mb-1.5">
                  Average Job Value ($) {!caps.allowCustomBrain && '· Pro'}
                </label>
                <input
                  id="cfg-ticket-value"
                  type="number"
                  min={50}
                  step={50}
                  readOnly={!caps.allowCustomBrain}
                  value={draft.ticketValue}
                  onChange={(e) => setDraft({ ...draft, ticketValue: Number(e.target.value) || 0 })}
                  className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 font-mono text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                    caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                  }`}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="cfg-address" className="block text-xs text-slate-400 mb-1.5">
                  Shop / Office Address &amp; Service Area
                </label>
                <input
                  id="cfg-address"
                  type="text"
                  readOnly={isPreviewMode}
                  value={draft.address}
                  onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cfg-website" className="block text-xs text-slate-400 mb-1.5">
                  Business Website
                </label>
                <input
                  id="cfg-website"
                  type="url"
                  readOnly={isPreviewMode}
                  value={draft.website}
                  onChange={(e) => setDraft({ ...draft, website: e.target.value })}
                  placeholder="https://..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cfg-industry" className="block text-xs text-slate-400 mb-1.5">
                  Business Vertical
                </label>
                <select
                  id="cfg-industry"
                  value={normalizeIndustry(draft.industry)}
                  onChange={(e) => {
                    const chosen = normalizeIndustry(e.target.value);
                    if (!caps.allowedIndustries.includes(chosen)) {
                      onRequireUpgrade(
                        `${chosen.toUpperCase()} vertical templates require Growth ($249/mo) or Concierge Pro ($499/mo).`,
                        'growth'
                      );
                      return;
                    }
                    setDraft({ ...draft, industry: chosen });
                  }}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {INDUSTRY_OPTIONS.map((opt) => {
                    const allowed = caps.allowedIndustries.includes(opt.key);
                    return (
                      <option key={opt.key} value={opt.key}>
                        {allowed ? opt.label : `${opt.label} (Growth+)`}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="md:col-span-4">
                <label htmlFor="cfg-hours" className="block text-xs text-slate-400 mb-1.5">
                  Operating Hours &amp; Closed Days (Used automatically for after-hours SMS replies)
                </label>
                <input
                  id="cfg-hours"
                  type="text"
                  readOnly={isPreviewMode}
                  value={draft.hoursLabel}
                  onChange={(e) => setDraft({ ...draft, hoursLabel: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: AI Front-Desk Brain */}
      {step === 2 && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Front-Desk Knowledge Brain (6 Core Domains)</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {caps.allowCustomBrain
                  ? 'Customize the policy, pricing, access, and safety rules used by live SMS and simulator replies.'
                  : 'Verified template policies are locked on Preview, Small Business Pro, and Growth. Upgrade to Concierge Pro ($499/mo) to customize.'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div>
                <label htmlFor="cfg-auto-resume" className="block text-[11px] text-slate-400 mb-1">
                  Human Auto-Resume Timer
                </label>
                <select
                  id="cfg-auto-resume"
                  disabled={isPreviewMode}
                  value={draftResume}
                  onChange={(e) => setDraftResume(Number(e.target.value))}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {TIMER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              {!caps.allowCustomBrain && (
                <button
                  type="button"
                  onClick={() =>
                    onRequireUpgrade(
                      'Custom 6-pillar Policy & Safety Brain editing requires Concierge Pro ($499/mo).',
                      'pro'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-950 hover:bg-slate-800 text-amber-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer mt-4"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Unlock Pro Editor
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="cfg-services" className="block text-xs font-medium text-indigo-300 mb-1.5">
                1. Services Offered, Specialties &amp; Exclusions
              </label>
              <textarea
                id="cfg-services"
                rows={4}
                readOnly={!caps.allowCustomBrain}
                value={draft.brain.services}
                onChange={(e) => setDraft({ ...draft, brain: { ...draft.brain, services: e.target.value } })}
                className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                }`}
              />
            </div>

            <div>
              <label htmlFor="cfg-pricing" className="block text-xs font-medium text-indigo-300 mb-1.5">
                2. Pricing Policy &amp; Listed Flat Rates
              </label>
              <textarea
                id="cfg-pricing"
                rows={4}
                readOnly={!caps.allowCustomBrain}
                value={draft.brain.pricingPolicy}
                onChange={(e) => setDraft({ ...draft, brain: { ...draft.brain, pricingPolicy: e.target.value } })}
                className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                }`}
              />
            </div>

            <div>
              <label htmlFor="cfg-inspections" className="block text-xs font-medium text-indigo-300 mb-1.5">
                3. Inspections, Quotes &amp; Turnaround Times
              </label>
              <textarea
                id="cfg-inspections"
                rows={4}
                readOnly={!caps.allowCustomBrain}
                value={draft.brain.inspectionsTurnaround}
                onChange={(e) =>
                  setDraft({ ...draft, brain: { ...draft.brain, inspectionsTurnaround: e.target.value } })
                }
                className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                }`}
              />
            </div>

            <div>
              <label htmlFor="cfg-dropoff" className="block text-xs font-medium text-indigo-300 mb-1.5">
                4. Drop-Off, Property Access &amp; Key Box
              </label>
              <textarea
                id="cfg-dropoff"
                rows={4}
                readOnly={!caps.allowCustomBrain}
                value={draft.brain.dropoffAccess}
                onChange={(e) => setDraft({ ...draft, brain: { ...draft.brain, dropoffAccess: e.target.value } })}
                className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                }`}
              />
            </div>

            <div>
              <label htmlFor="cfg-warranties" className="block text-xs font-medium text-indigo-300 mb-1.5">
                5. Loaners, Shuttles, Warranties &amp; Insurance
              </label>
              <textarea
                id="cfg-warranties"
                rows={4}
                readOnly={!caps.allowCustomBrain}
                value={draft.brain.warrantiesInsurance}
                onChange={(e) =>
                  setDraft({ ...draft, brain: { ...draft.brain, warrantiesInsurance: e.target.value } })
                }
                className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                }`}
              />
            </div>

            <div>
              <label htmlFor="cfg-escalation" className="block text-xs font-medium text-indigo-300 mb-1.5">
                6. Escalation &amp; Safety Triage Rules
              </label>
              <textarea
                id="cfg-escalation"
                rows={4}
                readOnly={!caps.allowCustomBrain}
                value={draft.brain.escalationSafety}
                onChange={(e) =>
                  setDraft({ ...draft, brain: { ...draft.brain, escalationSafety: e.target.value } })
                }
                className={`w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  caps.allowCustomBrain ? 'text-slate-100' : 'text-slate-400 opacity-75 cursor-not-allowed'
                }`}
              />
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Live Phone, Twilio Trial Templates & Automatic Drip Rules */}
      {step === 3 && (
        <div className="space-y-5">
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Live Recovery, Trial Templates &amp; Auto-Drip Schedule
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Used automatically when Twilio handles missed calls and real-timer silent follow-up drips.
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={liveAutomation.useTrialTemplates}
                  onChange={(e) =>
                    updateAutomationField('useTrialTemplates', e.target.checked)
                  }
                  className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                />
                Use Twilio Trial Templates
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="auto-missed-tpl" className="block text-xs text-slate-400 mb-1.5">
                  Missed-Call Recovery Template
                </label>
                <select
                  id="auto-missed-tpl"
                  disabled={!liveAutomation.useTrialTemplates}
                  value={liveAutomation.missedCallTemplate}
                  onChange={(e) =>
                    updateAutomationField('missedCallTemplate', e.target.value)
                  }
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 disabled:opacity-50 font-mono"
                >
                  {TWILIO_TRIAL_SMS_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.id}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="auto-drip-tpl" className="block text-xs text-slate-400 mb-1.5">
                  Auto-Drip Follow-Up Template
                </label>
                <select
                  id="auto-drip-tpl"
                  disabled={!liveAutomation.useTrialTemplates}
                  value={liveAutomation.dripTemplate}
                  onChange={(e) => updateAutomationField('dripTemplate', e.target.value)}
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 disabled:opacity-50 font-mono"
                >
                  {TWILIO_TRIAL_SMS_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.id}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="auto-drip-preset" className="block text-xs text-slate-400 mb-1.5">
                  Silent Drip Timer Speed
                </label>
                <select
                  id="auto-drip-preset"
                  value={liveAutomation.dripPreset}
                  onChange={(e) =>
                    updateAutomationField(
                      'dripPreset',
                      e.target.value as DripSchedulePreset
                    )
                  }
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100"
                >
                  <option value="production">Production (15 min / 24 hrs)</option>
                  <option value="test_fast">Fast Live Test (1 min / 2 min)</option>
                </select>
              </div>
            </div>
          </div>

          <TwilioOnboardingPanel
            tier={tier}
            allowTwilioProvisioning={caps.allowTwilioProvisioning}
            entitlementToken={entitlementToken}
            businessId={draft.id}
            businessName={draft.businessName}
            personaName={draft.personaName}
            industry={normalizeIndustry(draft.industry)}
            hoursLabel={draft.hoursLabel}
            servicesSummary={draft.brain.services}
            twilioConfig={draft.twilioConfig || DEFAULT_TWILIO_CONFIG}
            onChange={(nextTw) => setDraft((prev) => ({ ...prev, twilioConfig: nextTw }))}
            onRequireUpgrade={onRequireUpgrade}
          />
        </div>
      )}

      {/* Step 4: CRM, Google Calendar & Final Cloud Save */}
      {step === 4 && (
        <div className="space-y-5">
          <CrmOnboardingPanel
            tier={tier}
            businessName={draft.businessName}
            crmConfig={draft.crmConfig}
            syncLogs={syncLogs}
            onChange={(nextCrm) => setDraft((prev) => ({ ...prev, crmConfig: nextCrm }))}
            onTestConnection={(crmDraft) => onTestCrmConnection(crmDraft, draft.businessName)}
            onRequireUpgrade={onRequireUpgrade}
          />

          <div className="space-y-3">
            <CalendarSyncPanel
              tier={tier}
              allowCalendarSync={caps.allowCalendarSync}
              userEmail={userEmail}
              hoursLabel={draft.hoursLabel}
              calendarConfig={draft.calendarConfig || DEFAULT_CALENDAR_CONFIG}
              onChange={(nextCal) => setDraft((prev) => ({ ...prev, calendarConfig: nextCal }))}
              onRequireUpgrade={onRequireUpgrade}
            />

            <label className="bg-slate-950/70 border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-white">
                  Auto-Push Confirmed Live SMS Bookings to Google Calendar
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  When a real customer confirms an appointment over SMS and Google Calendar is connected in this session, ReplyFlow creates the event automatically.
                </div>
              </div>
              <input
                type="checkbox"
                checked={liveAutomation.autoSyncBookingsToCalendar}
                onChange={(e) =>
                  updateAutomationField('autoSyncBookingsToCalendar', e.target.checked)
                }
                className="rounded border-slate-700 bg-slate-900 text-indigo-500 focus:ring-indigo-500 shrink-0"
              />
            </label>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-white">Ready to Save Profile to Cloud</div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400">
                <span className={stepStatus[1] ? 'text-emerald-400' : 'text-amber-300'}>
                  {stepStatus[1] ? '✓ Identity set' : '• Complete identity'}
                </span>
                <span className={stepStatus[2] ? 'text-emerald-400' : 'text-amber-300'}>
                  {stepStatus[2] ? '✓ Brain configured' : '• Review AI brain'}
                </span>
                <span className={stepStatus[3] ? 'text-emerald-400' : 'text-slate-400'}>
                  {stepStatus[3]
                    ? `✓ Twilio ${draft.twilioConfig?.phoneNumber}`
                    : '• No Twilio number attached'}
                </span>
                <span className={stepStatus[4] ? 'text-emerald-400' : 'text-slate-400'}>
                  {stepStatus[4] ? '✓ CRM/Calendar active' : '• CRM/Calendar optional'}
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold px-5 py-2.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {isSaving ? 'Saving to Cloud...' : 'Save & Activate Front-Desk Profile'}
            </button>
          </div>
        </div>
      )}

      {/* Wizard Footer Controls */}
      <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-4">
        <button
          type="button"
          disabled={step === 1}
          onClick={() => setStep((prev) => Math.max(1, prev - 1) as SetupStep)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 disabled:opacity-40 text-slate-200 border border-slate-800 transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Back
        </button>

        <span className="text-xs text-slate-500 font-mono">
          Step {step} of 4
        </span>

        {step < 4 ? (
          <button
            type="button"
            onClick={() => setStep((prev) => Math.min(4, prev + 1) as SetupStep)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
          >
            Next Step
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {isSaving ? 'Saving...' : 'Save to Cloud'}
          </button>
        )}
      </div>
    </div>
  );
}
