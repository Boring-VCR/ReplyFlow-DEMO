import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  Cloud,
  CreditCard,
  Inbox,
  Lock,
  LogIn,
  LogOut,
  MessageSquare,
  PhoneMissed,
  RefreshCw,
  Settings,
  Shield,
} from 'lucide-react';
import { AdminAnalyticsView } from './components/AdminAnalyticsView';
import { BusinessSetup } from './components/BusinessSetup';
import { CalendarBookingModal } from './components/CalendarBookingModal';
import { CommandCenter } from './components/CommandCenter';
import { LandingView } from './components/LandingView';
import { PlansBillingView } from './components/PlansBillingView';
import { SharedInbox } from './components/SharedInbox';
import { SmsSimulator } from './components/SmsSimulator';
import { getTierCapabilities, PLAN_DEFINITIONS } from './data/plans';
import {
  createInitialLeads,
  DEFAULT_CALENDAR_CONFIG,
  DEFAULT_CRM_CONFIG,
  DEFAULT_TWILIO_CONFIG,
  INDUSTRY_OPTIONS,
  INDUSTRY_PRESETS,
  normalizeIndustry,
} from './data/presets';
import {
  auth,
  deleteLeadFromCloud,
  fetchBusinessLeads,
  fetchCrmSyncLogs,
  fetchOwnerBusinesses,
  fetchOwnerSubscription,
  logCrmSyncToCloud,
  sanitizeFirestoreId,
  saveBusinessToCloud,
  saveLeadToCloud,
  saveOwnerSubscriptionToCloud,
  signInWithGooglePopup,
  signOutAccount,
  verifyOwnerSubscriptionWriteFromServer,
} from './firebase';
import {
  BusinessConfig,
  CrmConfig,
  CrmSyncEventType,
  CrmSyncLog,
  EngineMode,
  GeminiFrontDeskResponse,
  IndustryKey,
  Lead,
  LiveAutomationSettings,
  PaidTier,
  SimState,
  SubscriptionState,
  SubscriptionTier,
  SubscriptionWriteVerification,
  TwilioWebhookEvent,
  ViewTab,
} from './types';
import {
  buildOfflineSafetyNetReply,
  checkHardCompliance,
  mergeDocumentedNotes,
  resolveDynamicDateInfo,
  SMS_COMPLIANCE_FOOTER,
  stripEmDashes,
} from './utils/frontDeskEngine';
import {
  clearCalendarAccessToken,
  createCalendarBookingEvent,
  CreatedCalendarEventResult,
  hasCalendarAccessToken,
} from './utils/googleCalendar';

const DEFAULT_SUBSCRIPTION: SubscriptionState = {
  tier: 'preview',
  onboardingPaid: false,
  onboardingFeeCents: 0,
  monthlyPriceCents: 0,
  status: 'preview',
  receiptId: null,
  entitlementToken: null,
  tokenVersion: 0,
};

const STORAGE_CONFIG_PREFIX = 'replyflow_config_v2_';
const STORAGE_RESUME_KEY = 'replyflow_auto_resume_v2';

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function loadSavedConfig(industry: IndustryKey): BusinessConfig {
  try {
    const raw = localStorage.getItem(`${STORAGE_CONFIG_PREFIX}${industry}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BusinessConfig>;
      const base = INDUSTRY_PRESETS[industry];
      return {
        ...base,
        ...parsed,
        phone: parsed.phone ?? base.phone,
        website: parsed.website ?? base.website,
        googlePlace: parsed.googlePlace ?? null,
        crmConfig: {
          ...DEFAULT_CRM_CONFIG,
          ...(parsed.crmConfig || {}),
        },
        twilioConfig: {
          ...DEFAULT_TWILIO_CONFIG,
          ...(parsed.twilioConfig || {}),
        },
        calendarConfig: {
          ...DEFAULT_CALENDAR_CONFIG,
          ...(parsed.calendarConfig || {}),
        },
        brain: {
          ...base.brain,
          ...(parsed.brain || {}),
        },
      };
    }
  } catch {
    // Fall back to preset defaults if storage is unavailable
  }
  return INDUSTRY_PRESETS[industry];
}

function createFreshSimState(cfg: BusinessConfig): SimState {
  const persona = cfg.personaName || 'Maya';
  return {
    optedOut: false,
    hasActiveBooking: false,
    customerName: null,
    issue: null,
    detail: null,
    serviceAddress: null,
    insuranceOrWarranty: null,
    timePref: null,
    callbackPhone: null,
    routingDestination: 'Front-Desk AI Concierge',
    urgencyLevel: 'Standard',
    policyMatched: null,
    documentedNotes: [],
    hotLead: false,
    escalated: false,
    secured: false,
    resolved: false,
    turnCount: 0,
    lastBotReply: '',
    messages: [
      {
        sender: persona,
        text: `Hey! Sorry we missed your call at ${cfg.businessName}, this is ${persona} at the front desk. How can I help you out today? ${SMS_COMPLIANCE_FOOTER}`,
      },
    ],
  };
}

function ReplyFlowWorkspace() {
  const [industry, setIndustry] = useState<IndustryKey>('auto');
  const [activeTab, setActiveTab] = useState<ViewTab>('command');
  const [config, setConfig] = useState<BusinessConfig>(() => loadSavedConfig('auto'));
  const [leads, setLeads] = useState<Lead[]>(() => createInitialLeads('auto'));
  const [activeInboxId, setActiveInboxId] = useState<string>(() => createInitialLeads('auto')[0]?.id || '');
  const [autoResumeMinutes, setAutoResumeMinutes] = useState<number>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_RESUME_KEY);
      if (stored !== null) {
        const parsed = Number(stored);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
      }
    } catch {
      // Ignore storage error
    }
    return 45;
  });

  const [afterHoursMode, setAfterHoursMode] = useState(false);
  const [statusBanner, setStatusBanner] = useState('Ready');
  const [simState, setSimState] = useState<SimState>(() => createFreshSimState(loadSavedConfig('auto')));

  const [engineMode, setEngineMode] = useState<EngineMode>('rules');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [isSimSending, setIsSimSending] = useState(false);
  const [simApiError, setSimApiError] = useState<string | null>(null);

  // Google Maps Demo Quota Defense
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  // Firebase Auth, Subscription & Cloud Multi-Business State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [enteredSamplePreview, setEnteredSamplePreview] = useState(false);
  const [isStripeReturning] = useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('stripe_session_id') || params.get('stripe_canceled'));
  });
  const [subscription, setSubscription] = useState<SubscriptionState>(DEFAULT_SUBSCRIPTION);
  const [hadCloudSubscription, setHadCloudSubscription] = useState(false);
  const [upgradeBannerReason, setUpgradeBannerReason] = useState<string | null>(null);
  const [preferredTier, setPreferredTier] = useState<PaidTier | null>(null);
  const [cloudBusinesses, setCloudBusinesses] = useState<BusinessConfig[]>([]);
  const [syncLogs, setSyncLogs] = useState<CrmSyncLog[]>([]);
  const [isAdminVerified, setIsAdminVerified] = useState(false);
  const [isAdminSwitching, setIsAdminSwitching] = useState(false);
  const [writeVerification, setWriteVerification] = useState<SubscriptionWriteVerification | null>(
    null
  );
  const [bookingTarget, setBookingTarget] = useState<{
    source: 'inbox' | 'sim';
    leadId?: string;
    customerName: string;
    phone: string;
    summary: string;
    timeLabel?: string | null;
  } | null>(null);

  const [liveAutomation, setLiveAutomation] = useState<LiveAutomationSettings>(() => {
    try {
      const raw = localStorage.getItem('replyflow_live_automation_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LiveAutomationSettings>;
        return {
          useTrialTemplates: parsed.useTrialTemplates ?? true,
          missedCallTemplate: parsed.missedCallTemplate || 'sms_appointment_reminders',
          dripTemplate: parsed.dripTemplate || 'sms_event_notifications',
          dripPreset: parsed.dripPreset === 'test_fast' ? 'test_fast' : 'production',
          autoSyncBookingsToCalendar: parsed.autoSyncBookingsToCalendar ?? true,
        };
      }
    } catch {
      // Ignore storage error
    }
    return {
      useTrialTemplates: true,
      missedCallTemplate: 'sms_appointment_reminders',
      dripTemplate: 'sms_event_notifications',
      dripPreset: 'production',
      autoSyncBookingsToCalendar: true,
    };
  });
  const [liveDripStatus, setLiveDripStatus] = useState<{
    queuedCount: number;
    nextRunAtMs: number | null;
  }>({ queuedCount: 0, nextRunAtMs: null });

  const syncedTwilioEventIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = localStorage.getItem('replyflow_synced_tw_events_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) {
          syncedTwilioEventIdsRef.current = new Set(parsed.slice(-200));
        }
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  const handleUpdateLiveAutomation = useCallback((next: LiveAutomationSettings) => {
    setLiveAutomation(next);
    try {
      localStorage.setItem('replyflow_live_automation_v1', JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  }, []);

  const isAdminUser =
    isAdminVerified && Boolean(user?.email && user.email.toLowerCase() === 'coateschase40@gmail.com');
  const isPreviewMode =
    !user ||
    !subscription.onboardingPaid ||
    subscription.status === 'canceled' ||
    subscription.tier === 'preview';
  const activeTier = isPreviewMode ? 'preview' : subscription.tier;
  const tierCaps = useMemo(() => getTierCapabilities(activeTier), [activeTier]);

  const requireUpgrade = useCallback((reason: string, requiredTier?: PaidTier) => {
    setUpgradeBannerReason(reason);
    setPreferredTier(requiredTier || null);
    setActiveTab('billing');
  }, []);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const isCloudBusiness = useMemo(
    () => Boolean(user && config.id && cloudBusinesses.some((b) => b.id === config.id)),
    [user, config.id, cloudBusinesses]
  );

  // Load owner's verified subscription & cloud businesses when authenticated
  useEffect(() => {
    if (!authReady || !user) {
      setIsAdminVerified(false);
      setSubscription(DEFAULT_SUBSCRIPTION);
      setHadCloudSubscription(false);
      setCloudBusinesses([]);
      setSyncLogs([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const [cloudSub, serverStatusRes, businesses] = await Promise.all([
          fetchOwnerSubscription(user.uid),
          fetch('/api/billing/status', {
            headers: { Authorization: `Bearer ${idToken}` },
          }).then((r) =>
            r.ok
              ? (r.json() as Promise<SubscriptionState & { isAdmin?: boolean }>)
              : null
          ),
          fetchOwnerBusinesses(user.uid),
        ]);
        if (cancelled) return;

        setIsAdminVerified(Boolean(serverStatusRes?.isAdmin));
        setHadCloudSubscription(Boolean(cloudSub));

        let resolvedSub: SubscriptionState = DEFAULT_SUBSCRIPTION;
        if (serverStatusRes && serverStatusRes.status === 'canceled') {
          resolvedSub = serverStatusRes;
        } else if (serverStatusRes && serverStatusRes.onboardingPaid && serverStatusRes.entitlementToken) {
          resolvedSub = serverStatusRes;
          if (serverStatusRes.isAdminDemo && cloudSub && (cloudSub.tokenVersion ?? 0) >= (serverStatusRes.tokenVersion ?? 1)) {
            const bumpRes = await fetch('/api/admin/demo-tier', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                targetTier: serverStatusRes.tier,
                currentVersion: cloudSub.tokenVersion,
              }),
            });
            if (bumpRes.ok) {
              resolvedSub = (await bumpRes.json()) as SubscriptionState & { isAdmin?: boolean };
            }
          }
          if (
            resolvedSub.isAdminDemo &&
            (!cloudSub ||
              cloudSub.status !== 'active' ||
              cloudSub.tier !== resolvedSub.tier ||
              (cloudSub.tokenVersion ?? 0) < (resolvedSub.tokenVersion ?? 1))
          ) {
            try {
              const verified = await saveOwnerSubscriptionToCloud(resolvedSub, !cloudSub);
              if (!cancelled) {
                setHadCloudSubscription(true);
                setWriteVerification(verified);
              }
            } catch (syncErr) {
              console.warn('Initial Admin Demo subscription Firestore sync deferred:', syncErr);
            }
          }
        } else if (cloudSub?.status === 'canceled') {
          resolvedSub = cloudSub;
        } else if (cloudSub?.entitlementToken && !(serverStatusRes?.isAdmin && serverStatusRes.status === 'preview')) {
          const verifyRes = await fetch('/api/billing/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ entitlementToken: cloudSub.entitlementToken }),
          });
          if (verifyRes.ok) {
            resolvedSub = cloudSub;
          }
        }
        if (cancelled) return;

        setSubscription(resolvedSub);
        if (cloudSub) {
          const serverCheck = await verifyOwnerSubscriptionWriteFromServer(user.uid);
          if (!cancelled && serverCheck) setWriteVerification(serverCheck);
        }

        const isActiveSub = resolvedSub.onboardingPaid && resolvedSub.status === 'active';
        const caps = getTierCapabilities(isActiveSub ? resolvedSub.tier : 'preview');
        if (!caps.allowGeminiAi) {
          setEngineMode('rules');
        }

        setCloudBusinesses(businesses);
        if (businesses.length > 0 && isActiveSub) {
          const first = businesses[0];
          const [bizLeads, bizLogs] = await Promise.all([
            fetchBusinessLeads(user.uid, first.id!),
            fetchCrmSyncLogs(user.uid, first.id!),
          ]);
          if (cancelled) return;
          const resolvedIndustry = normalizeIndustry(first.industry);
          setIndustry(resolvedIndustry);
          setConfig({ ...first, industry: resolvedIndustry });
          if (typeof first.autoResumeMinutes === 'number') {
            setAutoResumeMinutes(first.autoResumeMinutes);
          }
          const resolvedLeads =
            bizLeads.length > 0
              ? bizLeads
              : createInitialLeads(resolvedIndustry, first);
          setLeads(resolvedLeads);
          setActiveInboxId(resolvedLeads[0]?.id || '');
          setSyncLogs(bizLogs);
          setSimState(createFreshSimState(first));
          setStatusBanner(`Loaded ${first.businessName} from Cloud`);

          if (caps.allowTwilioProvisioning && resolvedSub.entitlementToken && first.twilioConfig?.phoneNumber) {
            void fetch('/api/twilio/routing-sync', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
                'X-ReplyFlow-Entitlement': resolvedSub.entitlementToken,
              },
              body: JSON.stringify({
                phoneNumber: first.twilioConfig.phoneNumber,
                businessId: first.id,
                businessName: first.businessName,
                personaName: first.personaName,
                industry: resolvedIndustry,
                hoursLabel: first.hoursLabel,
                servicesSummary: first.brain.services,
                useTrialTemplates: liveAutomation.useTrialTemplates,
                missedCallTemplate: liveAutomation.missedCallTemplate,
                dripTemplate: liveAutomation.dripTemplate,
                dripPreset: liveAutomation.dripPreset,
              }),
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Error loading account state:', err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/status')
      .then((res) => res.json())
      .then((data: { aiAvailable?: boolean }) => {
        if (!mounted) return;
        const available = Boolean(data?.aiAvailable);
        setAiAvailable(available);
        setEngineMode(available && tierCaps.allowGeminiAi ? 'ai' : 'rules');
      })
      .catch(() => {
        if (mounted) {
          setAiAvailable(false);
          setEngineMode('rules');
        }
      });
    return () => {
      mounted = false;
    };
  }, [tierCaps.allowGeminiAi]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGooglePopup();
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    }
  };

  const handleSignOut = async () => {
    clearCalendarAccessToken();
    await signOutAccount();
    const fallback = loadSavedConfig('auto');
    const initial = createInitialLeads('auto', fallback);
    setIsAdminVerified(false);
    setSubscription(DEFAULT_SUBSCRIPTION);
    setWriteVerification(null);
    setHadCloudSubscription(false);
    setIndustry('auto');
    setConfig(fallback);
    setLeads(initial);
    setActiveInboxId(initial[0]?.id || '');
    setSyncLogs([]);
    setEngineMode('rules');
    setEnteredSamplePreview(false);
    if (activeTab === 'analytics') setActiveTab('command');
    setStatusBanner('Signed out');
  };

  const handleVerifyLiveSubscriptionWrite = async () => {
    if (!user) return;
    const serverCheck = await verifyOwnerSubscriptionWriteFromServer(user.uid);
    setWriteVerification(serverCheck);
    setStatusBanner(
      serverCheck
        ? `Verified Firestore write (${serverCheck.path} · status=${serverCheck.status} · v${serverCheck.tokenVersion})`
        : 'No Firestore subscription record found yet'
    );
  };

  const handleAdminDemoSwitch = async (targetTier: SubscriptionTier) => {
    if (!user || !isAdminUser) return;
    setIsAdminSwitching(true);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/admin/demo-tier', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          targetTier,
          currentVersion: subscription.tokenVersion,
        }),
      });
      const data = (await resp.json()) as SubscriptionState & { error?: string };
      if (!resp.ok) {
        setStatusBanner(data.error || 'Admin demo tier switch failed');
        return;
      }

      if (targetTier !== 'preview' && data.entitlementToken) {
        try {
          const verified = await saveOwnerSubscriptionToCloud(data, !hadCloudSubscription);
          setHadCloudSubscription(true);
          setWriteVerification(verified);
        } catch {
          // Keep live server session active
        }
      }

      setSubscription(data);
      setUpgradeBannerReason(null);
      setPreferredTier(null);

      const newCaps = getTierCapabilities(targetTier);
      setEngineMode(newCaps.allowGeminiAi && aiAvailable ? 'ai' : 'rules');

      if (!newCaps.allowedIndustries.includes(industry)) {
        const nextConfig = loadSavedConfig('auto');
        const nextLeads = createInitialLeads('auto', nextConfig);
        setIndustry('auto');
        setConfig(nextConfig);
        setLeads(nextLeads);
        setActiveInboxId(nextLeads[0]?.id || '');
        setSimState(createFreshSimState(nextConfig));
      }

      setStatusBanner(
        targetTier === 'preview'
          ? 'Admin Demo: Viewing Read-Only Sample Preview'
          : `Admin Demo: Switched to ${PLAN_DEFINITIONS[targetTier].name}`
      );
    } finally {
      setIsAdminSwitching(false);
    }
  };

  const handleResetDemoWorkspace = () => {
    const freshLeads = createInitialLeads(industry, config);
    setLeads(freshLeads);
    setActiveInboxId(freshLeads[0]?.id || '');
    setSimState(createFreshSimState(config));
    setSimApiError(null);
    setSyncLogs([]);
    setStatusBanner(`Admin Demo: Reset ${config.businessName} leads & SMS thread`);
  };

  const handleBillingCheckout = async (payload: {
    targetTier: PaidTier;
    billingName: string;
    cardLast4: string;
  }): Promise<{ ok: boolean; message: string }> => {
    if (!user) {
      return { ok: false, message: 'Sign in with Google first.' };
    }
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          ...payload,
          currentEntitlementToken: subscription.entitlementToken,
        }),
      });
      const data = (await resp.json()) as SubscriptionState & {
        error?: string;
        totalChargedTodayCents?: number;
      };
      if (!resp.ok || !data.entitlementToken) {
        return { ok: false, message: data.error || 'Checkout authorization failed.' };
      }

      const verified = await saveOwnerSubscriptionToCloud(data, !hadCloudSubscription);
      setHadCloudSubscription(true);
      setWriteVerification(verified);
      setSubscription(data);
      setUpgradeBannerReason(null);
      setPreferredTier(null);

      const newCaps = getTierCapabilities(data.tier);
      if (newCaps.allowGeminiAi && aiAvailable) {
        setEngineMode('ai');
      } else {
        setEngineMode('rules');
      }

      const plan = PLAN_DEFINITIONS[data.tier as PaidTier];
      const totalUsd = Math.round((data.totalChargedTodayCents ?? plan.monthlyPriceCents) / 100);
      setStatusBanner(`${plan.name} active · Firestore v${verified.tokenVersion} verified`);
      return {
        ok: true,
        message: `${plan.name} plan activated ($${totalUsd} authorized). Receipt ${data.receiptId} verified on Cloud Firestore.`,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to complete billing checkout.',
      };
    }
  };

  const handleCancelSubscription = async (
    cancelReason: string
  ): Promise<{ ok: boolean; message: string }> => {
    if (!user) {
      return { ok: false, message: 'Sign in with Google first.' };
    }
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/billing/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          cancelReason,
          currentEntitlementToken: subscription.entitlementToken,
          tier: subscription.tier,
        }),
      });
      const data = (await resp.json()) as SubscriptionState & { error?: string };
      if (!resp.ok || data.status !== 'canceled') {
        return { ok: false, message: data.error || 'Unable to cancel subscription.' };
      }

      const verified = await saveOwnerSubscriptionToCloud(data, !hadCloudSubscription);
      setHadCloudSubscription(true);
      setWriteVerification(verified);
      setSubscription(data);
      setEngineMode('rules');
      setStatusBanner(
        `Subscription canceled (Firestore v${verified.tokenVersion} verified · token revoked)`
      );
      return {
        ok: true,
        message: `Subscription canceled and verified in Cloud Firestore (${verified.path}, tokenVersion=${verified.tokenVersion}).`,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to write cancellation to Firestore.',
      };
    }
  };

  // Verify returning Stripe Checkout Session (?stripe_session_id=...)
  useEffect(() => {
    if (!authReady || !user) return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('stripe_session_id');
    const canceled = params.get('stripe_canceled');
    if (!sessionId && !canceled) return;

    const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
    window.history.replaceState({}, '', cleanUrl);

    if (canceled) {
      setActiveTab('billing');
      setStatusBanner('Stripe Checkout canceled; no charges were made');
      return;
    }
    if (!sessionId) return;

    let cancelled = false;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const resp = await fetch(`/api/billing/stripe/session/${encodeURIComponent(sessionId)}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = (await resp.json()) as SubscriptionState & { error?: string };
        if (cancelled) return;
        if (!resp.ok || !data.entitlementToken) {
          setStatusBanner(data.error || 'Could not verify Stripe Checkout session.');
          setActiveTab('billing');
          return;
        }
        const verified = await saveOwnerSubscriptionToCloud(data, !hadCloudSubscription);
        if (cancelled) return;
        setHadCloudSubscription(true);
        setWriteVerification(verified);
        setSubscription(data);
        setUpgradeBannerReason(null);
        setPreferredTier(null);
        const newCaps = getTierCapabilities(data.tier);
        setEngineMode(newCaps.allowGeminiAi && aiAvailable ? 'ai' : 'rules');
        setActiveTab('billing');
        setStatusBanner(
          `Stripe payment verified · ${PLAN_DEFINITIONS[data.tier as PaidTier].name} active`
        );
      } catch {
        if (!cancelled) {
          setStatusBanner('Unable to verify Stripe payment right now.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user, hadCloudSubscription, aiAvailable]);

  const handleStartStripeCheckout = async (
    targetTier: PaidTier
  ): Promise<{ ok: boolean; url?: string; message: string }> => {
    if (!user) {
      return { ok: false, message: 'Sign in with Google first.' };
    }
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/billing/stripe/checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          targetTier,
          currentEntitlementToken: subscription.entitlementToken,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; url?: string; error?: string; mode?: string };
      if (!resp.ok || !data.url) {
        return { ok: false, message: data.error || 'Unable to create Stripe Checkout session.' };
      }
      return {
        ok: true,
        url: data.url,
        message: `Stripe ${data.mode === 'live' ? 'Live' : 'Test'} Checkout session ready. Click below to complete payment securely on Stripe.`,
      };
    } catch {
      return { ok: false, message: 'Network error while contacting Stripe billing endpoint.' };
    }
  };

  const handleOpenStripePortal = async (): Promise<{
    ok: boolean;
    url?: string;
    message: string;
  }> => {
    if (!user) {
      return { ok: false, message: 'Sign in with Google first.' };
    }
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/billing/stripe/portal-session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await resp.json()) as { ok?: boolean; url?: string; error?: string };
      if (!resp.ok || !data.url) {
        return { ok: false, message: data.error || 'Unable to open Stripe Billing Portal.' };
      }
      return {
        ok: true,
        url: data.url,
        message: 'Stripe Billing Portal session ready. Click below to manage payment methods or invoices.',
      };
    } catch {
      return { ok: false, message: 'Network error while opening Stripe Billing Portal.' };
    }
  };

  const handleSwitcherChange = async (value: string) => {
    setSimApiError(null);
    if (value === 'new:business') {
      if (isPreviewMode) {
        requireUpgrade('Sign in and complete the $299 onboarding checkout to add your business.', 'starter');
        return;
      }
      if (cloudBusinesses.length >= tierCaps.maxLocations) {
        const nextTier: PaidTier = activeTier === 'starter' ? 'growth' : 'pro';
        requireUpgrade(
          `Your plan includes ${tierCaps.maxLocations} location slot${tierCaps.maxLocations === 1 ? '' : 's'}. Upgrade to add more.`,
          nextTier
        );
        return;
      }
      handleStartNewBusiness(industry);
      return;
    }

    if (value.startsWith('preset:')) {
      const nextIndustry = normalizeIndustry(value.replace('preset:', ''));
      if (!tierCaps.allowedIndustries.includes(nextIndustry)) {
        requireUpgrade(
          `The ${nextIndustry.toUpperCase()} template unlocks on Growth ($249/mo) or Concierge Pro ($499/mo).`,
          'growth'
        );
        return;
      }
      const nextConfig = loadSavedConfig(nextIndustry);
      const nextLeads = createInitialLeads(nextIndustry, nextConfig);
      setIndustry(nextIndustry);
      setConfig(nextConfig);
      setLeads(nextLeads);
      setActiveInboxId(nextLeads[0]?.id || '');
      setSimState(createFreshSimState(nextConfig));
      setSyncLogs([]);
      setStatusBanner(`Switched to ${nextConfig.businessName}`);
      return;
    }

    const found = cloudBusinesses.find((b) => b.id === value);
    if (found && user) {
      const resolvedIndustry = normalizeIndustry(found.industry);
      setIndustry(resolvedIndustry);
      setConfig({ ...found, industry: resolvedIndustry });
      if (typeof found.autoResumeMinutes === 'number') {
        setAutoResumeMinutes(found.autoResumeMinutes);
      }
      const [bizLeads, bizLogs] = await Promise.all([
        fetchBusinessLeads(user.uid, found.id!),
        fetchCrmSyncLogs(user.uid, found.id!),
      ]);
      const resolvedLeads =
        bizLeads.length > 0
          ? bizLeads
          : createInitialLeads(resolvedIndustry, found);
      setLeads(resolvedLeads);
      setActiveInboxId(resolvedLeads[0]?.id || '');
      setSyncLogs(bizLogs);
      setSimState(createFreshSimState(found));
      setStatusBanner(`Switched to ${found.businessName}`);
    }
  };

  const handleStartNewBusiness = (templateIndustry: IndustryKey) => {
    const base = INDUSTRY_PRESETS[templateIndustry];
    const newDraft: BusinessConfig = {
      ...base,
      id: `biz-${Date.now()}`,
      businessName: 'New Local Business',
      address: '',
      phone: '',
      website: '',
      hoursLabel: 'Mon-Fri 8:00 AM - 5:00 PM · Closed Weekends',
      googlePlace: null,
      crmConfig: { ...DEFAULT_CRM_CONFIG },
      twilioConfig: { ...DEFAULT_TWILIO_CONFIG },
      calendarConfig: { ...DEFAULT_CALENDAR_CONFIG },
    };
    setIndustry(templateIndustry);
    setConfig(newDraft);
    setLeads(createInitialLeads(templateIndustry, newDraft));
    setSyncLogs([]);
    setSimState(createFreshSimState(newDraft));
    setActiveTab('setup');
    setStatusBanner('Onboarding new business — search Google Places or attach a CRM below');
  };

  const persistLeadIfCloud = useCallback(
    (lead: Lead, isNew: boolean) => {
      if (isCloudBusiness && config.id) {
        void saveLeadToCloud(lead, config.id, isNew);
      }
    },
    [isCloudBusiness, config.id]
  );

  const dispatchCrmSync = useCallback(
    async (
      lead: Lead,
      eventType: CrmSyncEventType,
      crmOverride?: CrmConfig,
      businessNameOverride?: string
    ): Promise<{ ok: boolean; status: number; message: string }> => {
      const crm = crmOverride || config.crmConfig;
      if (!crm || crm.provider === 'none') {
        return { ok: false, status: 400, message: 'No CRM provider selected.' };
      }

      if (!user || isPreviewMode || !subscription.entitlementToken) {
        return {
          ok: false,
          status: 401,
          message: 'Complete Google Sign-In and Growth+ subscription checkout to run live CRM syncs.',
        };
      }

      const idToken = await user.getIdToken();
      const resp = await fetch('/api/crm/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-ReplyFlow-Entitlement': subscription.entitlementToken,
        },
        body: JSON.stringify({
          provider: crm.provider,
          webhookUrl: crm.webhookUrl,
          apiToken: crm.apiToken,
          accountOrShopId: crm.accountOrShopId,
          pipelineOrStage: crm.pipelineOrStage,
          eventType,
          isTest: eventType === 'connection_test',
          businessName: businessNameOverride || config.businessName,
          lead: {
            id: lead.id,
            name: lead.name,
            phone: lead.phone,
            channel: lead.channel,
            stage: lead.stage,
            stageLabel: lead.stageLabel,
            summary: lead.summary,
            hotLead: lead.hotLead,
            secured: lead.secured,
            handoffNote: lead.handoffNote,
          },
        }),
      });

      const data = (await resp.json()) as { ok?: boolean; status?: number; message?: string };
      const result = {
        ok: Boolean(data.ok),
        status: data.status ?? resp.status,
        message: data.message || (resp.ok ? 'Delivered to CRM' : 'CRM sync failed'),
      };

      const logEntry: Omit<CrmSyncLog, 'id' | 'createdAtMs'> = {
        businessId: config.id || `preset-${industry}`,
        leadId: lead.id,
        provider: crm.provider,
        eventType,
        status: result.ok ? 'success' : 'error',
        httpStatus: result.status,
        message: result.message,
        isTest: eventType === 'connection_test',
      };

      if (isCloudBusiness && config.id) {
        const savedLog = await logCrmSyncToCloud(logEntry);
        if (savedLog) {
          setSyncLogs((prev) => [savedLog, ...prev].slice(0, 20));
        }
      } else {
        setSyncLogs((prev) =>
          [
            { ...logEntry, id: `local-sync-${Date.now()}`, createdAtMs: Date.now() },
            ...prev,
          ].slice(0, 20)
        );
      }

      if (eventType !== 'connection_test') {
        const syncStatus = result.ok ? 'synced' : 'failed';
        const syncAt = Date.now();
        setLeads((prev) =>
          prev.map((l) => {
            if (l.id !== lead.id) return l;
            const updated: Lead = {
              ...l,
              lastCrmSyncStatus: syncStatus,
              lastCrmSyncAt: syncAt,
              lastCrmSyncProvider: crm.provider,
            };
            persistLeadIfCloud(updated, false);
            return updated;
          })
        );
      }

      return result;
    },
    [config.businessName, config.crmConfig, config.id, industry, isCloudBusiness, isPreviewMode, persistLeadIfCloud, subscription.entitlementToken, user]
  );

  const handleTestCrmConnection = useCallback(
    async (crmDraft: CrmConfig, draftBusinessName: string) => {
      const sampleLead: Lead = {
        id: 'test-connection',
        businessId: config.id || `preset-${industry}`,
        name: 'ReplyFlow Test Lead',
        phone: '(303) 555-0199',
        channel: 'Connection Test',
        stage: 'engaged',
        stageLabel: 'Onboarding Verification',
        summary: `Onboarding CRM test ping from ${draftBusinessName}.`,
        secured: false,
        hotLead: true,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: 'CRM onboarding test ping',
        lastCallAt: Date.now(),
        missedCount: 1,
        messages: [{ sender: config.personaName, text: 'CRM connection test payload' }],
      };
      return dispatchCrmSync(sampleLead, 'connection_test', crmDraft, draftBusinessName);
    },
    [config.id, config.personaName, dispatchCrmSync, industry]
  );

  const simulateMissedCall = useCallback(
    (forceNonSms = false) => {
      if (isPreviewMode) {
        requireUpgrade('Sign in and complete the $299 onboarding checkout to simulate missed calls.', 'starter');
        return;
      }
      const now = Date.now();
      const persona = config.personaName || 'Maya';
      let createdForCrm: Lead | null = null;

      setLeads((prev) => {
        const phone = forceNonSms
          ? '(303) 555-0100'
          : `(303) 555-01${String(10 + prev.length).slice(-2)}`;
        const existing = prev.find((l) => l.phone === phone);

        if (existing && existing.lastCallAt && now - existing.lastCallAt < 15 * 60 * 1000) {
          setActiveInboxId(existing.id);
          setStatusBanner(`Grouped repeat call within 15m for ${existing.name}`);
          return prev.map((l) => {
            if (l.id !== existing.id) return l;
            const updated: Lead = {
              ...l,
              missedCount: (l.missedCount || 1) + 1,
              lastCallAt: now,
              hotLead: true,
              summary: `Duplicate call within 15m (${(l.missedCount || 1) + 1} calls), grouped without extra SMS.`,
            };
            persistLeadIfCloud(updated, false);
            return updated;
          });
        }

        const names = ['Jordan Patel', 'Cassidy Bennett', 'Trevor Ortiz', 'Megan Callahan'];
        const name = names[prev.length % names.length];
        const digits = phone.replace(/\D/g, '');
        const isNonSms =
          forceNonSms || digits.endsWith('0000') || /^1?(800|888|877|866|855|844|833)/.test(digits);

        const newLead: Lead = {
          id: `ld-${now}`,
          businessId: config.id,
          name,
          phone,
          channel: isNonSms ? 'Missed Call · Non-SMS Line' : 'Missed Call -> SMS',
          stage: isNonSms ? 'callback_needed' : 'silent_drip_1',
          stageLabel: isNonSms
            ? 'Non-SMS Line · Callback Needed'
            : afterHoursMode
            ? 'After-Hours Recovery Sent'
            : 'Silent Drip #1 (Instant SMS Sent)',
          summary: isNonSms
            ? 'Non-SMS line detected; flagged Hot Lead for staff callback.'
            : `Missed call (${afterHoursMode ? 'After-Hours' : 'Open Hours'}); awaiting reply.`,
          secured: false,
          hotLead: Boolean(isNonSms),
          nonSmsLine: Boolean(isNonSms),
          optedOut: false,
          humanLocked: false,
          lastActor: 'bot',
          handoffNote: '',
          lastCallAt: now,
          missedCount: 1,
          messages: [
            {
              sender: persona,
              text: isNonSms
                ? `[Non-SMS Line Alert] Missed call from ${name} (${phone}). Automated SMS skipped; flagged Hot Lead for callback.`
                : afterHoursMode
                ? `Hey ${name}, sorry we missed your call at ${config.businessName}! This is ${persona} at the front desk. We're closed for the evening (${config.hoursLabel}), so text back what you need and we'll follow up first thing when we open. ${SMS_COMPLIANCE_FOOTER}`
                : `Hey ${name}, sorry we missed your call at ${config.businessName}! This is ${persona} at the front desk. How can I help you out today? ${SMS_COMPLIANCE_FOOTER}`,
            },
          ],
        };

        createdForCrm = newLead;
        persistLeadIfCloud(newLead, true);
        setActiveInboxId(newLead.id);
        setStatusBanner(
          isNonSms
            ? `Non-SMS line flagged for callback (${name})`
            : `Instant recovery SMS sent to ${name}`
        );
        return [newLead, ...prev];
      });

      if (
        createdForCrm &&
        user &&
        tierCaps.allowAutoCrmSync &&
        config.crmConfig.provider !== 'none' &&
        config.crmConfig.autoSyncOnMissedCall
      ) {
        void dispatchCrmSync(createdForCrm, 'missed_call');
      }
    },
    [
      afterHoursMode,
      config.businessName,
      config.crmConfig.autoSyncOnMissedCall,
      config.crmConfig.provider,
      config.hoursLabel,
      config.id,
      config.personaName,
      dispatchCrmSync,
      persistLeadIfCloud,
      user,
    ]
  );

  const simulateRepeatCall = useCallback(
    (leadId: string) => {
      if (isPreviewMode) {
        requireUpgrade('Sign in and complete the $299 onboarding checkout to run workflow actions.', 'starter');
        return;
      }
      const now = Date.now();
      setLeads((prev) =>
        prev.map((lead) => {
          if (lead.id !== leadId) return lead;
          const within15m = Boolean(lead.lastCallAt && now - lead.lastCallAt < 15 * 60 * 1000);
          const nextCount = (lead.missedCount || 1) + 1;
          setStatusBanner(
            within15m
              ? `15m cooldown active: grouped call #${nextCount} for ${lead.name}`
              : `Logged new missed call for ${lead.name}`
          );
          const updated: Lead = {
            ...lead,
            missedCount: nextCount,
            lastCallAt: now,
            hotLead: true,
            summary: within15m
              ? `Duplicate call within 15m (${nextCount} calls), grouped without sending extra SMS.`
              : `Repeat caller (${nextCount} total calls); flagged Hot Lead.`,
          };
          persistLeadIfCloud(updated, false);
          return updated;
        })
      );
    },
    [persistLeadIfCloud]
  );

  const advanceSilentDrips = useCallback(() => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete the $299 onboarding checkout to advance drips.', 'starter');
      return;
    }
    const persona = config.personaName || 'Maya';
    let changed = 0;

    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.optedOut || lead.secured || lead.nonSmsLine || lead.humanLocked) {
          return lead;
        }
        if (lead.stage === 'silent_drip_1') {
          changed++;
          const updated: Lead = {
            ...lead,
            stage: 'silent_drip_2',
            stageLabel: 'Silent Drip #2 (+15m Check-In)',
            lastActor: 'bot',
            summary: 'Sent $0 template +15m check-in; awaiting customer response.',
            messages: [
              ...lead.messages,
              {
                sender: persona,
                text: `Hey ${lead.name.split(' ')[0]}, just checking back in from ${config.businessName}. Still need help getting this taken care of? Reply whenever you have a sec.`,
              },
            ],
          };
          persistLeadIfCloud(updated, false);
          return updated;
        }
        if (lead.stage === 'silent_drip_2' || lead.stage === 'quote_revival') {
          changed++;
          const updated: Lead = {
            ...lead,
            stage: 'silent_drip_3',
            stageLabel: 'Silent Drip #3 (Next-Open Follow-Up)',
            lastActor: 'bot',
            summary: 'Sent $0 template next-open follow-up.',
            messages: [
              ...lead.messages,
              {
                sender: persona,
                text: `Following up from ${config.businessName}. We still have openings available if you'd like to get on the schedule.`,
              },
            ],
          };
          persistLeadIfCloud(updated, false);
          return updated;
        }
        return lead;
      })
    );

    setStatusBanner(
      changed > 0
        ? `Advanced ${changed} silent lead${changed === 1 ? '' : 's'} with $0 templates`
        : 'No eligible silent drips to advance'
    );
  }, [config.businessName, config.personaName, persistLeadIfCloud]);

  const reviveDormantQuotes = useCallback(() => {
    if (isPreviewMode || !tierCaps.allowQuoteRevival) {
      requireUpgrade('Dormant Quote Revival unlocks on Growth ($249/mo) or Concierge Pro ($499/mo).', 'growth');
      return;
    }
    const now = Date.now();
    const persona = config.personaName || 'Maya';
    const quoteNames = ['Cole Henderson', 'Nadia Kowalski', 'Derek Vance', 'Priya Subramanian'];

    setLeads((prev) => {
      const name = quoteNames[prev.length % quoteNames.length];
      const newQuoteLead: Lead = {
        id: `ld-quote-${now}`,
        businessId: config.id,
        name,
        phone: `(720) 555-01${String(40 + prev.length).slice(-2)}`,
        channel: 'Dormant Quote Revival',
        stage: 'quote_revival',
        stageLabel: 'Quote Revival Sent',
        summary: `Unbooked $${config.ticketValue.toLocaleString()} estimate from 14 days ago; revival SMS sent.`,
        secured: false,
        hotLead: false,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: false,
        lastActor: 'bot',
        handoffNote: '',
        lastCallAt: null,
        missedCount: 0,
        messages: [
          {
            sender: persona,
            text: `Hi ${name}, it's ${persona} at ${config.businessName} checking in on your $${config.ticketValue} quote. Ready whenever you'd like to get it scheduled! ${SMS_COMPLIANCE_FOOTER}`,
          },
        ],
      };
      persistLeadIfCloud(newQuoteLead, true);
      setActiveInboxId(newQuoteLead.id);
      setStatusBanner(`Sent dormant quote revival SMS to ${name}`);
      return [newQuoteLead, ...prev];
    });
  }, [config.businessName, config.id, config.personaName, config.ticketValue, persistLeadIfCloud]);

  const handleToggleHumanControl = (leadId: string, handoffNote: string) => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete the $299 onboarding checkout to manage inbox threads.', 'starter');
      return;
    }
    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.id !== leadId) return lead;
        const nextLocked = !lead.humanLocked;
        setStatusBanner(
          nextLocked
            ? `Human took control of ${lead.name}`
            : `AI automation resumed for ${lead.name}`
        );
        const updated: Lead = {
          ...lead,
          humanLocked: nextLocked,
          handoffNote: nextLocked ? lead.handoffNote : handoffNote.trim() || lead.handoffNote,
        };
        persistLeadIfCloud(updated, false);
        return updated;
      })
    );
  };

  const handleChangeAutoResume = (minutes: number) => {
    setAutoResumeMinutes(minutes);
    try {
      localStorage.setItem(STORAGE_RESUME_KEY, String(minutes));
    } catch {
      // Ignore storage error
    }
  };

  const handleSendAdvisorReply = async (
    leadId: string,
    text: string,
    sendLiveSms?: boolean,
    trialTemplate?: string
  ) => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete the $299 onboarding checkout to reply to leads.', 'starter');
      return;
    }
    const targetLead = leads.find((l) => l.id === leadId);
    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.id !== leadId) return lead;
        const updated: Lead = {
          ...lead,
          humanLocked: true,
          lastActor: 'staff',
          summary: 'Staff replied manually; AI paused for human control.',
          messages: [...lead.messages, { sender: 'staff', text, timestamp: formatNowTime() }],
        };
        persistLeadIfCloud(updated, false);
        return updated;
      })
    );

    if (
      sendLiveSms &&
      targetLead &&
      user &&
      tierCaps.allowTwilioProvisioning &&
      subscription.entitlementToken &&
      config.twilioConfig?.phoneNumber
    ) {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/twilio/sms/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken,
          },
          body: JSON.stringify({
            to: targetLead.phone,
            from: config.twilioConfig.phoneNumber,
            messagingServiceSid: config.twilioConfig.messagingServiceSid,
            tenDlcStatus: config.twilioConfig.tenDlcStatus,
            body: trialTemplate || text,
            ...(trialTemplate ? { trialTemplate } : {}),
            businessName: config.businessName,
          }),
        });
        const data = (await res.json()) as { sid?: string; error?: string };
        if (res.ok && data.sid) {
          setStatusBanner(`Live SMS sent via Twilio (${data.sid}); thread locked to Human In Control`);
          return;
        }
        setStatusBanner(`Saved to thread, Twilio SMS failed: ${data.error || 'carrier error'}`);
        return;
      } catch {
        setStatusBanner('Saved to thread, but could not reach Twilio SMS relay');
        return;
      }
    }

    setStatusBanner('Staff reply sent; thread locked to Human In Control');
  };

  const handleStartNewSmsThread = async (payload: {
    phone: string;
    name: string;
    message: string;
    sendLiveSms: boolean;
    trialTemplate?: string;
  }) => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete $299 onboarding to start new SMS threads.', 'starter');
      return;
    }
    const digits = payload.phone.replace(/\D/g, '');
    const leadId = sanitizeFirestoreId(`twilio_${digits || Date.now()}`);
    const nowMs = Date.now();
    const nowTime = formatNowTime();
    const existing = leads.find((l) => l.id === leadId || l.phone.replace(/\D/g, '') === digits);

    if (existing) {
      setLeads((prev) =>
        prev.map((l) => {
          if (l.id !== existing.id) return l;
          const updated: Lead = {
            ...l,
            humanLocked: true,
            lastActor: 'staff',
            summary: payload.message.slice(0, 140),
            messages: [
              ...l.messages,
              { sender: 'staff', text: payload.message, timestamp: nowTime },
            ],
          };
          persistLeadIfCloud(updated, false);
          return updated;
        })
      );
      setActiveInboxId(existing.id);
    } else {
      const created: Lead = {
        id: leadId,
        businessId: config.id,
        name: payload.name || payload.phone,
        phone: payload.phone,
        channel: payload.sendLiveSms ? 'Live Outbound SMS' : 'Manual SMS Thread',
        stage: 'engaged',
        stageLabel: 'Outbound Staff SMS',
        summary: payload.message.slice(0, 140),
        secured: false,
        hotLead: false,
        nonSmsLine: false,
        optedOut: false,
        humanLocked: true,
        lastActor: 'staff',
        handoffNote: '',
        lastCallAt: nowMs,
        missedCount: 0,
        messages: [{ sender: 'staff', text: payload.message, timestamp: nowTime }],
      };
      setLeads((prev) => [created, ...prev]);
      persistLeadIfCloud(created, true);
      setActiveInboxId(created.id);
    }

    if (
      payload.sendLiveSms &&
      user &&
      tierCaps.allowTwilioProvisioning &&
      subscription.entitlementToken &&
      config.twilioConfig?.phoneNumber
    ) {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/twilio/sms/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken,
          },
          body: JSON.stringify({
            to: payload.phone,
            from: config.twilioConfig.phoneNumber,
            messagingServiceSid: config.twilioConfig.messagingServiceSid,
            tenDlcStatus: config.twilioConfig.tenDlcStatus,
            body: payload.trialTemplate || payload.message,
            ...(payload.trialTemplate ? { trialTemplate: payload.trialTemplate } : {}),
            businessName: config.businessName,
          }),
        });
        const data = (await res.json()) as { sid?: string; error?: string };
        if (res.ok && data.sid) {
          setStatusBanner(`Started new live SMS thread to ${payload.phone} (${data.sid})`);
          return;
        }
        setStatusBanner(`Thread created, Twilio SMS failed: ${data.error || 'carrier error'}`);
        return;
      } catch {
        setStatusBanner('Thread created, but could not reach Twilio SMS relay');
        return;
      }
    }

    setStatusBanner(`Created SMS thread for ${payload.name || payload.phone}`);
  };

  const handleDeleteLead = (leadId: string) => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete $299 onboarding to delete threads.', 'starter');
      return;
    }
    const target = leads.find((l) => l.id === leadId);
    setLeads((prev) => {
      const next = prev.filter((l) => l.id !== leadId);
      if (activeInboxId === leadId) {
        setActiveInboxId(next[0]?.id || '');
      }
      return next;
    });
    if (isCloudBusiness) {
      void deleteLeadFromCloud(leadId).catch((err) => {
        console.warn('Cloud lead delete failed:', err);
      });
    }
    setStatusBanner(
      target ? `Deleted thread for ${target.name}` : 'Deleted conversation thread'
    );
  };

  const handleSaveConfig = async (nextConfig: BusinessConfig, nextAutoResume: number) => {
    if (!user || isPreviewMode) {
      requireUpgrade('Sign in and complete the $299 onboarding checkout to save business profiles.', 'starter');
      return;
    }

    handleChangeAutoResume(nextAutoResume);
    const savedIndustry = normalizeIndustry(nextConfig.industry);
    const safeIndustry = tierCaps.allowedIndustries.includes(savedIndustry)
      ? savedIndustry
      : tierCaps.allowedIndustries[0];
    const normalizedConfig: BusinessConfig = { ...nextConfig, industry: safeIndustry };
    setIndustry(safeIndustry);

    const existingCloudBiz = normalizedConfig.id
      ? cloudBusinesses.find((b) => b.id === normalizedConfig.id)
      : undefined;

    let targetSlot = existingCloudBiz?.slotIndex;
    if (!targetSlot) {
      const usedSlotSet = new Set(cloudBusinesses.map((b) => b.slotIndex).filter(Boolean));
      for (let s = 1; s <= tierCaps.maxLocations; s++) {
        if (!usedSlotSet.has(s)) {
          targetSlot = s;
          break;
        }
      }
    }

    if (!targetSlot || targetSlot > tierCaps.maxLocations) {
      const nextTier: PaidTier = activeTier === 'starter' ? 'growth' : 'pro';
      requireUpgrade(
        `Location limit reached (${cloudBusinesses.length} / ${tierCaps.maxLocations}). Upgrade to add more business slots.`,
        nextTier
      );
      return;
    }

    const targetId = sanitizeFirestoreId(`${user.uid}_slot_${targetSlot}`);
    const existingInCloud = Boolean(existingCloudBiz);

    const enriched: BusinessConfig = {
      ...normalizedConfig,
      id: targetId,
      slotIndex: targetSlot,
      industry: safeIndustry,
      autoResumeMinutes: nextAutoResume,
    };

    if (!hadCloudSubscription || subscription.isAdminDemo) {
      const existingSub = await fetchOwnerSubscription(user.uid);
      const verified = await saveOwnerSubscriptionToCloud(subscription, !existingSub);
      setHadCloudSubscription(true);
      setWriteVerification(verified);
    } else {
      const serverCheck = await verifyOwnerSubscriptionWriteFromServer(user.uid);
      if (!serverCheck || serverCheck.status !== 'active') {
        const verified = await saveOwnerSubscriptionToCloud(subscription, !serverCheck);
        setHadCloudSubscription(true);
        setWriteVerification(verified);
      }
    }

    await saveBusinessToCloud(enriched, targetSlot, nextAutoResume, activeTier, !existingInCloud);

    if (!existingInCloud) {
      const existingCloudLeads = await fetchBusinessLeads(user.uid, targetId);
      const existingLeadIds = new Set(existingCloudLeads.map((l) => l.id));
      for (const lead of leads.slice(0, 10)) {
        const alreadyExists = existingLeadIds.has(sanitizeFirestoreId(lead.id));
        await saveLeadToCloud({ ...lead, businessId: targetId }, targetId, !alreadyExists);
      }
    }

    try {
      localStorage.setItem(`${STORAGE_CONFIG_PREFIX}${safeIndustry}`, JSON.stringify(enriched));
    } catch {
      // Ignore storage error
    }

    setConfig(enriched);
    setCloudBusinesses((prev) => {
      const filtered = prev.filter((b) => b.id !== targetId);
      return [enriched, ...filtered];
    });

    if (
      tierCaps.allowTwilioProvisioning &&
      subscription.entitlementToken &&
      enriched.twilioConfig?.phoneNumber
    ) {
      try {
        const idToken = await user.getIdToken();
        await fetch('/api/twilio/routing-sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken,
          },
          body: JSON.stringify({
            phoneNumber: enriched.twilioConfig.phoneNumber,
            businessId: targetId,
            businessName: enriched.businessName,
            personaName: enriched.personaName,
            industry: safeIndustry,
            hoursLabel: enriched.hoursLabel,
            servicesSummary: enriched.brain.services,
            useTrialTemplates: liveAutomation.useTrialTemplates,
            missedCallTemplate: liveAutomation.missedCallTemplate,
            dripTemplate: liveAutomation.dripTemplate,
            dripPreset: liveAutomation.dripPreset,
          }),
        });
      } catch {
        // Non-fatal route sync
      }
    }

    setStatusBanner(`Saved ${enriched.businessName} (Slot ${targetSlot}/${tierCaps.maxLocations}) to Cloud`);
  };

  // Sync live automation preferences (Trial template mode & drip preset) to Twilio webhook router
  useEffect(() => {
    if (
      !user ||
      isPreviewMode ||
      !tierCaps.allowTwilioProvisioning ||
      !subscription.entitlementToken ||
      !config.twilioConfig?.phoneNumber
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const idToken = await user.getIdToken();
        if (cancelled) return;
        await fetch('/api/twilio/routing-sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken!,
          },
          body: JSON.stringify({
            phoneNumber: config.twilioConfig?.phoneNumber,
            businessId: config.id || '',
            businessName: config.businessName,
            personaName: config.personaName,
            industry,
            hoursLabel: config.hoursLabel,
            servicesSummary: config.brain.services,
            useTrialTemplates: liveAutomation.useTrialTemplates,
            missedCallTemplate: liveAutomation.missedCallTemplate,
            dripTemplate: liveAutomation.dripTemplate,
            dripPreset: liveAutomation.dripPreset,
          }),
        });
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    user,
    isPreviewMode,
    tierCaps.allowTwilioProvisioning,
    subscription.entitlementToken,
    config.twilioConfig?.phoneNumber,
    config.id,
    config.businessName,
    config.personaName,
    config.hoursLabel,
    config.brain.services,
    industry,
    liveAutomation,
  ]);

  // Sync eligible real-phone silent drip leads to server timer queue
  useEffect(() => {
    if (
      !user ||
      isPreviewMode ||
      !tierCaps.allowTwilioProvisioning ||
      !subscription.entitlementToken ||
      !config.twilioConfig?.phoneNumber
    ) {
      setLiveDripStatus({ queuedCount: 0, nextRunAtMs: null });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/twilio/drips/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken!,
          },
          body: JSON.stringify({
            businessId: config.id || '',
            fromPhone: config.twilioConfig?.phoneNumber,
            businessName: config.businessName,
            personaName: config.personaName,
            useTrialTemplates: liveAutomation.useTrialTemplates,
            dripTemplate: liveAutomation.dripTemplate,
            dripPreset: liveAutomation.dripPreset,
            leads: leads.map((l) => ({
              id: l.id,
              name: l.name,
              phone: l.phone,
              stage: l.stage,
              optedOut: l.optedOut,
              humanLocked: l.humanLocked,
              secured: l.secured,
              nonSmsLine: l.nonSmsLine,
              lastCallAt: l.lastCallAt,
            })),
          }),
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { queuedCount?: number; nextRunAtMs?: number | null };
        if (!cancelled) {
          setLiveDripStatus({
            queuedCount: Number(data.queuedCount || 0),
            nextRunAtMs: data.nextRunAtMs || null,
          });
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    user,
    isPreviewMode,
    tierCaps.allowTwilioProvisioning,
    subscription.entitlementToken,
    config.twilioConfig?.phoneNumber,
    config.id,
    config.businessName,
    config.personaName,
    liveAutomation,
    leads,
  ]);

  // Poll Twilio webhook events and sync real missed calls, inbound SMS, drips & bookings into Shared Inbox + Firestore
  useEffect(() => {
    if (
      !user ||
      isPreviewMode ||
      !tierCaps.allowTwilioProvisioning ||
      !subscription.entitlementToken ||
      !config.twilioConfig?.phoneNumber
    ) {
      return;
    }
    let cancelled = false;

    const pushBookingToCalendarIfReady = async (lead: Lead, suggestedSlot?: string) => {
      if (
        !liveAutomation.autoSyncBookingsToCalendar ||
        !config.calendarConfig?.enabled ||
        lead.calendarEventId
      ) {
        return;
      }
      if (!hasCalendarAccessToken()) {
        setStatusBanner(
          `Live SMS booking detected for ${lead.name}! Open the thread and click "Book on Calendar" to push it.`
        );
        return;
      }
      try {
        const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
        tomorrow.setHours(10, 0, 0, 0);
        const durationMin = config.calendarConfig.slotDurationMinutes || 60;
        const endDt = new Date(tomorrow.getTime() + durationMin * 60 * 1000);
        const created = await createCalendarBookingEvent({
          calendarId: config.calendarConfig.calendarId || 'primary',
          timeZone: config.calendarConfig.timeZone || 'America/Denver',
          summary: `${lead.name} — Live SMS Booking`,
          location: config.address,
          description: [
            `Customer Phone: ${lead.phone}`,
            suggestedSlot ? `Requested Window: ${suggestedSlot}` : null,
            `Auto-created from ReplyFlow live SMS booking.`,
          ]
            .filter(Boolean)
            .join('\n'),
          startIso: tomorrow.toISOString(),
          endIso: endDt.toISOString(),
        });
        setLeads((prev) =>
          prev.map((item) => {
            if (item.id !== lead.id) return item;
            const patched: Lead = {
              ...item,
              calendarEventId: created.id,
              calendarEventUrl: created.htmlLink,
            };
            persistLeadIfCloud(patched, false);
            return patched;
          })
        );
        setStatusBanner(`Live SMS booking for ${lead.name} pushed to Google Calendar`);
      } catch {
        setStatusBanner(
          `Live SMS booking detected for ${lead.name} — reconnect Google Calendar in thread to sync.`
        );
      }
    };

    const pollEvents = async () => {
      try {
        const idToken = await user.getIdToken();
        if (cancelled) return;
        const res = await fetch('/api/twilio/events', {
          headers: {
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken!,
          },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { events?: TwilioWebhookEvent[] };
        const incomingEvents = (data.events || [])
          .filter((evt) => {
            if (syncedTwilioEventIdsRef.current.has(evt.id)) return false;
            if (evt.kind === 'outbound_sms') return false;
            if (evt.businessId && config.id && evt.businessId !== config.id) return false;
            return true;
          })
          .sort((a, b) => a.createdAtMs - b.createdAtMs);

        if (incomingEvents.length === 0) return;

        for (const evt of incomingEvents) {
          syncedTwilioEventIdsRef.current.add(evt.id);
        }
        try {
          localStorage.setItem(
            'replyflow_synced_tw_events_v1',
            JSON.stringify(Array.from(syncedTwilioEventIdsRef.current).slice(-200))
          );
        } catch {
          // Ignore storage error
        }

        const bookedToPush: Array<{ lead: Lead; slot?: string }> = [];

        setLeads((prev) => {
          const next = [...prev];
          for (const evt of incomingEvents) {
            const customerPhone =
              evt.kind === 'drip_auto_sent' ? evt.to : evt.from;
            const digits = customerPhone.replace(/\D/g, '');
            if (!digits) continue;
            const existingIdx = next.findIndex(
              (l) => l.phone.replace(/\D/g, '') === digits
            );
            const persona = config.personaName || 'Maya';
            const isNew = existingIdx === -1;
            const targetId = isNew
              ? sanitizeFirestoreId(`twilio_${digits}`)
              : next[existingIdx].id;

            const baseLead: Lead = isNew
              ? {
                  id: targetId,
                  businessId: config.id,
                  name: customerPhone,
                  phone: customerPhone,
                  channel:
                    evt.kind === 'voice_missed_call'
                      ? 'Live Missed Call -> SMS'
                      : 'Live Twilio SMS',
                  stage: evt.stage || (evt.kind === 'voice_missed_call' ? 'silent_drip_1' : 'engaged'),
                  stageLabel:
                    evt.kind === 'voice_missed_call'
                      ? 'Live Missed Call Recovery Sent'
                      : 'Live Inbound SMS',
                  summary:
                    evt.kind === 'voice_missed_call'
                      ? 'Auto-recovered live missed call via Twilio.'
                      : evt.body.slice(0, 140),
                  secured: Boolean(evt.bookingDetected),
                  hotLead: evt.kind === 'voice_missed_call' || Boolean(evt.bookingDetected),
                  nonSmsLine: false,
                  optedOut: evt.kind === 'opt_out',
                  humanLocked: false,
                  lastActor: evt.kind === 'drip_auto_sent' ? 'bot' : 'customer',
                  handoffNote: evt.suggestedSlot
                    ? `Live booking window: ${evt.suggestedSlot}`
                    : '',
                  lastCallAt: evt.kind === 'voice_missed_call' ? evt.createdAtMs : null,
                  missedCount: evt.kind === 'voice_missed_call' ? 1 : 0,
                  messages: [],
                }
              : { ...next[existingIdx], messages: [...next[existingIdx].messages] };

            const eventTime = new Date(evt.createdAtMs || Date.now()).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            });
            if (evt.kind === 'voice_missed_call') {
              baseLead.lastCallAt = evt.createdAtMs;
              baseLead.missedCount = (baseLead.missedCount || 0) + 1;
              baseLead.stage = baseLead.secured ? 'secured' : 'silent_drip_1';
              baseLead.stageLabel = 'Live Missed Call Recovery Sent';
              baseLead.summary = `Missed call (${evt.body}); auto-recovery SMS sent.`;
              baseLead.messages.push({ sender: persona, text: evt.replySent, timestamp: eventTime });
            } else if (evt.kind === 'drip_auto_sent') {
              baseLead.stage = evt.stage || 'silent_drip_2';
              baseLead.stageLabel =
                evt.stage === 'silent_drip_3'
                  ? 'Silent Drip #3 (Auto Sent)'
                  : 'Silent Drip #2 (Auto Sent)';
              baseLead.summary = `Auto follow-up sent: ${evt.replySent.slice(0, 100)}`;
              baseLead.lastActor = 'bot';
              baseLead.messages.push({ sender: persona, text: evt.replySent, timestamp: eventTime });
            } else if (evt.kind === 'opt_out') {
              baseLead.optedOut = true;
              baseLead.stageLabel = 'Opted Out (STOP)';
              baseLead.messages.push({ sender: 'customer', text: evt.body, timestamp: eventTime });
              baseLead.messages.push({ sender: persona, text: evt.replySent, timestamp: eventTime });
            } else if (evt.kind === 'opt_in') {
              baseLead.optedOut = false;
              baseLead.stageLabel = 'Re-subscribed (START)';
              baseLead.messages.push({ sender: 'customer', text: evt.body, timestamp: eventTime });
              baseLead.messages.push({ sender: persona, text: evt.replySent, timestamp: eventTime });
            } else {
              // inbound_sms
              baseLead.messages.push({ sender: 'customer', text: evt.body, timestamp: eventTime });
              if (evt.replySent) {
                baseLead.messages.push({ sender: persona, text: evt.replySent, timestamp: eventTime });
              }
              baseLead.lastActor = 'customer';
              if (evt.bookingDetected) {
                baseLead.secured = true;
                baseLead.hotLead = true;
                baseLead.stage = 'secured';
                baseLead.stageLabel = evt.suggestedSlot
                  ? `Booked via SMS (${evt.suggestedSlot})`
                  : 'Booked via Live SMS';
                baseLead.summary = `Customer confirmed via SMS: "${evt.body.slice(0, 100)}"`;
                bookedToPush.push({ lead: baseLead, slot: evt.suggestedSlot });
              } else if (!baseLead.secured) {
                baseLead.stage = 'engaged';
                baseLead.stageLabel = 'Live Customer Reply';
                baseLead.summary = evt.body.slice(0, 140);
              }
            }

            if (isNew) {
              next.unshift(baseLead);
              persistLeadIfCloud(baseLead, true);
            } else {
              next[existingIdx] = baseLead;
              persistLeadIfCloud(baseLead, false);
            }
          }
          return next;
        });

        setStatusBanner(
          `Synced ${incomingEvents.length} live Twilio event${incomingEvents.length === 1 ? '' : 's'} to Shared Inbox`
        );
        for (const item of bookedToPush) {
          void pushBookingToCalendarIfReady(item.lead, item.slot);
        }
      } catch {
        // Non-fatal background poll
      }
    };

    void pollEvents();
    const timer = window.setInterval(() => {
      void pollEvents();
    }, 12_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    user,
    isPreviewMode,
    tierCaps.allowTwilioProvisioning,
    subscription.entitlementToken,
    config.twilioConfig?.phoneNumber,
    config.calendarConfig?.enabled,
    config.calendarConfig?.calendarId,
    config.calendarConfig?.timeZone,
    config.calendarConfig?.slotDurationMinutes,
    config.address,
    config.id,
    config.personaName,
    liveAutomation.autoSyncBookingsToCalendar,
    persistLeadIfCloud,
  ]);

  const handleResetDefaults = () => {
    const preset = INDUSTRY_PRESETS[industry];
    setConfig(preset);
    try {
      localStorage.removeItem(`${STORAGE_CONFIG_PREFIX}${industry}`);
    } catch {
      // Ignore storage error
    }
    setSimState(createFreshSimState(preset));
    setStatusBanner(`Reset ${preset.businessName} to preset defaults`);
  };

  const handleCustomerSimSend = async (rawText: string) => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete the $299 onboarding checkout to use the live SMS simulator.', 'starter');
      return;
    }
    const text = rawText.trim();
    if (!text) return;
    const persona = config.personaName || 'Maya';
    setSimApiError(null);

    const withCustomerMsg: SimState = {
      ...simState,
      turnCount: simState.turnCount + 1,
      messages: [...simState.messages, { sender: 'customer', text }],
    };
    setSimState(withCustomerMsg);

    const compliance = checkHardCompliance(text, config.businessName, industry, simState, config);
    if (compliance) {
      setSimState((prev) => ({
        ...prev,
        optedOut: compliance.optedOut !== undefined ? compliance.optedOut : prev.optedOut,
        urgencyLevel: compliance.optedOut ? 'Closed / Opted Out' : prev.urgencyLevel,
        routingDestination: compliance.optedOut ? 'TCPA Suppression List' : prev.routingDestination,
        policyMatched: compliance.optedOut
          ? 'TCPA Opt-Out Compliance Policy'
          : compliance.isHelp
          ? 'CTIA / A2P 10DLC HELP Disclosure'
          : 'Security & Scope Firewall',
        documentedNotes: mergeDocumentedNotes(prev.documentedNotes, [
          compliance.optedOut
            ? 'Guest opted out via STOP/REVOKE; automated SMS halted'
            : compliance.isHelp
            ? 'CTIA HELP disclosure sent'
            : 'Off-scope/prompt-injection attempt deflected',
        ]),
        lastBotReply: compliance.reply,
        messages: [...prev.messages, { sender: persona, text: compliance.reply }],
      }));
      return;
    }

    if (engineMode === 'ai' && tierCaps.allowGeminiAi && user && subscription.entitlementToken) {
      setIsSimSending(true);
      try {
        const idToken = await user.getIdToken();
        const resolvedDateHint = resolveDynamicDateInfo(text, config.hoursLabel);
        const response = await fetch('/api/frontdesk', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-ReplyFlow-Entitlement': subscription.entitlementToken,
          },
          body: JSON.stringify({
            industry,
            afterHoursMode,
            userText: text,
            config,
            threadHistory: withCustomerMsg.messages,
            currentState: {
              issue: withCustomerMsg.issue,
              detail: withCustomerMsg.detail,
              timePref: withCustomerMsg.timePref,
              callbackPhone: withCustomerMsg.callbackPhone,
            },
            resolvedDateHint,
          }),
        });

        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload?.error || `Server error (${response.status})`);
        }

        const aiData = payload as GeminiFrontDeskResponse;
        const cleanReply = stripEmDashes(aiData.reply || 'Thanks for texting! How can we help today?');

        setSimState((prev) => ({
          ...prev,
          customerName: aiData.customerName || prev.customerName,
          issue: aiData.issue || prev.issue,
          detail: aiData.vehicleOrDetail || prev.detail,
          serviceAddress: aiData.serviceAddress || prev.serviceAddress,
          insuranceOrWarranty: aiData.insuranceOrWarranty || prev.insuranceOrWarranty,
          timePref: aiData.timePreference || prev.timePref,
          callbackPhone: aiData.callbackPhone || prev.callbackPhone,
          routingDestination: aiData.routingDestination || prev.routingDestination,
          urgencyLevel: aiData.urgencyLevel || prev.urgencyLevel,
          policyMatched: aiData.policyMatched || prev.policyMatched,
          documentedNotes: aiData.intakeNote
            ? mergeDocumentedNotes(prev.documentedNotes, [aiData.intakeNote])
            : prev.documentedNotes,
          hotLead: prev.hotLead || Boolean(aiData.hotLead),
          escalated: prev.escalated || Boolean(aiData.escalateToHuman),
          secured: prev.secured || Boolean(aiData.slotSecured),
          lastBotReply: cleanReply,
          messages: [...prev.messages, { sender: persona, text: cleanReply }],
        }));
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to reach Gemini front-desk service.';
        setSimApiError(`${msg} Automatically fell back to the Built-in Rule Engine.`);
      } finally {
        setIsSimSending(false);
      }
    }

    const { reply, patch } = buildOfflineSafetyNetReply(
      text,
      config,
      industry,
      afterHoursMode,
      withCustomerMsg
    );
    const cleanReply = stripEmDashes(reply);
    setSimState((prev) => ({
      ...prev,
      ...patch,
      lastBotReply: cleanReply,
      messages: [...prev.messages, { sender: persona, text: cleanReply }],
    }));
  };

  const handlePushSimToInbox = () => {
    if (isPreviewMode) {
      requireUpgrade('Sign in and complete the $299 onboarding checkout to log simulator briefs.', 'starter');
      return;
    }
    const now = Date.now();
    const displayName = simState.customerName || 'Simulated Guest';
    const phone = simState.callbackPhone || '(303) 555-0199';
    const briefLines = [
      `Route: ${simState.routingDestination} (${simState.urgencyLevel})`,
      simState.policyMatched ? `Policy: ${simState.policyMatched}` : null,
      simState.detail ? `Asset: ${simState.detail}` : null,
      simState.serviceAddress ? `Location: ${simState.serviceAddress}` : null,
      simState.insuranceOrWarranty ? `Carrier/Warranty: ${simState.insuranceOrWarranty}` : null,
      simState.documentedNotes.length ? `Notes: ${simState.documentedNotes.join(' | ')}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const newLead: Lead = {
      id: `ld-sim-${now}`,
      businessId: config.id,
      name: displayName,
      phone,
      channel: 'Missed Call -> SMS',
      stage: simState.secured ? 'secured' : simState.escalated ? 'engaged' : 'silent_drip_1',
      stageLabel: simState.secured
        ? `Slot Secured (${simState.timePref || 'Confirmed'})`
        : simState.escalated
        ? `Routed: ${simState.routingDestination}`
        : 'Engaged Concierge Thread',
      summary: simState.issue
        ? `${simState.issue}${simState.detail ? ` (${simState.detail})` : ''} · ${simState.routingDestination}`
        : `Concierge thread routed to ${simState.routingDestination}`,
      secured: simState.secured,
      hotLead: simState.hotLead,
      nonSmsLine: false,
      optedOut: simState.optedOut,
      humanLocked: simState.escalated,
      lastActor: 'bot',
      handoffNote: briefLines,
      lastCallAt: now,
      missedCount: 1,
      messages: [...simState.messages],
    };

    persistLeadIfCloud(newLead, true);
    setLeads((prev) => [newLead, ...prev]);
    setActiveInboxId(newLead.id);
    setActiveTab('inbox');
    setStatusBanner(`Logged concierge handoff brief for ${displayName} to Shared Inbox`);

    if (user && tierCaps.allowAutoCrmSync && config.crmConfig.provider !== 'none') {
      if (simState.secured && config.crmConfig.autoSyncOnSecured) {
        void dispatchCrmSync(newLead, 'slot_secured');
      } else if (simState.escalated && config.crmConfig.autoSyncOnEscalation) {
        void dispatchCrmSync(newLead, 'escalation');
      }
    }
  };

  const kpis = useMemo(() => {
    const missed = leads.filter((l) => l.channel.includes('Missed')).length;
    const silent = leads.filter(
      (l) => l.stage.startsWith('silent_drip') && !l.secured && !l.optedOut
    ).length;
    const secured = leads.filter((l) => l.secured).length;
    const pipeline = (secured + Math.ceil(silent * 0.4)) * config.ticketValue;
    return { missed, silent, secured, pipeline };
  }, [leads, config.ticketValue]);

  const navItems: Array<{ id: ViewTab; label: string; icon: typeof Activity; count?: number }> = [
    { id: 'command', label: 'Command Center', icon: Activity },
    { id: 'inbox', label: 'Shared Inbox', icon: Inbox, count: leads.length },
    { id: 'simulator', label: 'Live SMS Simulator', icon: MessageSquare },
    { id: 'setup', label: 'Business Setup', icon: Settings },
    { id: 'billing', label: 'Plans & Billing', icon: CreditCard },
    ...(isAdminUser ? [{ id: 'analytics' as ViewTab, label: 'Analytics', icon: BarChart3 }] : []),
  ];

  const activeViewLabel = navItems.find((n) => n.id === activeTab)?.label || 'Command Center';
  const selectValue = isCloudBusiness && config.id ? config.id : `preset:${industry}`;
  const activePlanLabel =
    activeTier === 'preview' ? 'Sample Preview' : `${PLAN_DEFINITIONS[activeTier].name} Plan`;

  if (authReady && !user && !enteredSamplePreview && !isStripeReturning) {
    return (
      <LandingView
        onGoogleSignIn={handleGoogleSignIn}
        onExploreSample={() => setEnteredSamplePreview(true)}
        onSelectPlanAndSignIn={async (tier) => {
          setPreferredTier(tier);
          setActiveTab('billing');
          await handleGoogleSignIn();
        }}
        authError={authError}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Required Demo Key Quota Exceeded Banner */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Sidebar Navigation (240px desktop) */}
        <aside className="lg:w-60 lg:shrink-0 bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col justify-between">
          <div>
            <div className="h-14 px-5 border-b border-slate-800 flex items-center justify-between">
              <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
                ReplyFlow
              </span>
              {isCloudBusiness && (
                <Cloud className="w-3.5 h-3.5 text-emerald-400" aria-label="Cloud Synced" />
              )}
            </div>

            <nav aria-label="Primary Navigation" className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </span>
                    {item.count !== undefined && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive ? 'text-indigo-100' : 'text-slate-400'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="hidden lg:block p-4 border-t border-slate-800 space-y-3 text-xs text-slate-400">
            <div className="space-y-1">
              <div className="font-medium text-slate-200 truncate">{config.businessName}</div>
              <div className="truncate text-indigo-300 font-medium">{activePlanLabel}</div>
              <div className="truncate">
                Slots: {tierCaps.isPaid ? `${cloudBusinesses.length} / ${tierCaps.maxLocations}` : 'Preview Only'}
              </div>
              <div className="truncate">
                {afterHoursMode ? 'Clock: After-Hours' : 'Clock: Business Hours'}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800/80">
              {user ? (
                <div className="space-y-2">
                  <div className="text-[11px] text-emerald-300 truncate">
                    {user.displayName || user.email}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Sign in with Google
                  </button>
                  {authError && <p className="text-[11px] text-rose-400">{authError}</p>}
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Main Content Workspace */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Top Bar */}
          <header className="h-14 px-5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-medium text-slate-400 truncate">{config.businessName}</span>
              <span className="text-slate-600" aria-hidden="true">/</span>
              <span className="font-semibold text-white whitespace-nowrap">{activeViewLabel}</span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {!user && (
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-white border border-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Sign In
                </button>
              )}

              <select
                aria-label="Select Business or Industry Template"
                value={selectValue}
                onChange={(e) => void handleSwitcherChange(e.target.value)}
                className="bg-slate-950 border border-slate-800 text-slate-100 text-xs font-medium rounded-lg px-3 py-1.5 max-w-[210px] focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {cloudBusinesses.length > 0 && (
                  <optgroup label="Saved Cloud Businesses">
                    {cloudBusinesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.businessName}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Industry Templates">
                  {INDUSTRY_OPTIONS.map((opt) => {
                    const allowed = tierCaps.allowedIndustries.includes(opt.key);
                    return (
                      <option key={opt.key} value={`preset:${opt.key}`}>
                        {allowed ? opt.label : `${opt.label} (Growth+)`}
                      </option>
                    );
                  })}
                </optgroup>
                <option value="new:business">+ Onboard New Business</option>
              </select>

              {isPreviewMode ? (
                <button
                  type="button"
                  onClick={() =>
                    requireUpgrade(
                      'Sign in with Google and complete the $299 onboarding checkout to unlock live controls.',
                      'growth'
                    )
                  }
                  className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Activate ($299)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => simulateMissedCall(false)}
                  className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <PhoneMissed className="w-3.5 h-3.5" />
                  + Missed Call
                </button>
              )}
            </div>
          </header>

          <main className="p-5 md:p-6 space-y-6 max-w-7xl w-full mx-auto">
            {isAdminUser && (
              <div className="bg-slate-900 border border-emerald-500/40 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs">
                  <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <span className="font-semibold text-white">Owner Admin Demo Mode</span>
                    <span className="text-slate-400 ml-2">
                      ({user?.email}) · Live tier preview switcher
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center p-1 bg-slate-950 border border-slate-800 rounded-lg gap-1">
                    {(
                      [
                        { id: 'preview', label: 'Preview' },
                        { id: 'starter', label: 'Small Business Pro' },
                        { id: 'growth', label: 'Growth' },
                        { id: 'pro', label: 'Concierge Pro' },
                      ] as const
                    ).map((opt) => {
                      const selected = activeTier === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isAdminSwitching}
                          onClick={() => void handleAdminDemoSwitch(opt.id)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                            selected
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={handleResetDemoWorkspace}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reset Demo Leads
                  </button>
                </div>
              </div>
            )}

            {isPreviewMode && activeTab !== 'billing' && (
              <div className="bg-slate-900 border border-indigo-500/40 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-slate-200">
                  <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <strong className="text-white">Read-Only Sample Preview:</strong> Browse the sample dashboard below, then sign in and complete the $299 onboarding checkout to unlock live simulations, AI texting, and Cloud CRM syncing.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!user && (
                    <button
                      type="button"
                      onClick={() => setEnteredSamplePreview(false)}
                      className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Back to Overview
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('billing')}
                    className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    View Plans &amp; Activate
                  </button>
                </div>
              </div>
            )}

            {/* KPI Strip */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Recovery Metrics">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-400">Missed Calls Caught</div>
                <div className="font-mono text-2xl font-bold text-white mt-1.5 tabular-nums">
                  {kpis.missed}
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-400">Silent Leads In Drip</div>
                <div className="font-mono text-2xl font-bold text-amber-300 mt-1.5 tabular-nums">
                  {kpis.silent}
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-400">Jobs / Inspections Secured</div>
                <div className="font-mono text-2xl font-bold text-emerald-400 mt-1.5 tabular-nums">
                  {kpis.secured}
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-400">Est. Recovered Pipeline</div>
                <div className="font-mono text-2xl font-bold text-indigo-300 mt-1.5 tabular-nums">
                  ${kpis.pipeline.toLocaleString()}
                </div>
              </div>
            </section>

            {/* Active Workspace View */}
            {activeTab === 'command' && (
              <CommandCenter
                leads={leads}
                businessName={config.businessName}
                autoResumeMinutes={autoResumeMinutes}
                statusBanner={statusBanner}
                isPreviewMode={isPreviewMode}
                allowQuoteRevival={tierCaps.allowQuoteRevival}
                liveTwilioPhone={
                  tierCaps.allowTwilioProvisioning ? config.twilioConfig?.phoneNumber || '' : ''
                }
                liveDripStatus={liveDripStatus}
                useTrialTemplates={liveAutomation.useTrialTemplates}
                dripPreset={liveAutomation.dripPreset}
                onSimulateNonSmsCall={() => simulateMissedCall(true)}
                onSimulateRepeatCall={simulateRepeatCall}
                onAdvanceSilentDrips={advanceSilentDrips}
                onReviveDormantQuotes={reviveDormantQuotes}
                onOpenThread={(leadId) => {
                  setActiveInboxId(leadId);
                  setActiveTab('inbox');
                }}
                onRequireUpgrade={requireUpgrade}
                onNotify={setStatusBanner}
              />
            )}

            {activeTab === 'inbox' && (
              <SharedInbox
                leads={leads}
                activeInboxId={activeInboxId}
                autoResumeMinutes={autoResumeMinutes}
                crmProvider={config.crmConfig.provider}
                twilioPhone={
                  tierCaps.allowTwilioProvisioning ? config.twilioConfig?.phoneNumber || '' : ''
                }
                tenDlcStatus={config.twilioConfig?.tenDlcStatus}
                businessKey={config.id || industry}
                businessName={config.businessName}
                hoursLabel={config.hoursLabel}
                address={config.address}
                isPreviewMode={isPreviewMode}
                allowCrmPush={tierCaps.allowedCrms.length > 0}
                allowCalendarSync={tierCaps.allowCalendarSync}
                onNotify={setStatusBanner}
                onSelectThread={setActiveInboxId}
                onToggleHumanControl={handleToggleHumanControl}
                onChangeAutoResume={handleChangeAutoResume}
                onSendAdvisorReply={handleSendAdvisorReply}
                onStartNewSmsThread={handleStartNewSmsThread}
                onDeleteLead={handleDeleteLead}
                onPushLeadToCrm={async (lead) => {
                  const res = await dispatchCrmSync(lead, 'manual_push');
                  setStatusBanner(
                    res.ok
                      ? `Synced ${lead.name} to ${config.crmConfig.provider}`
                      : `CRM sync failed: ${res.message}`
                  );
                }}
                onBookLeadOnCalendar={(lead) => {
                  setBookingTarget({
                    source: 'inbox',
                    leadId: lead.id,
                    customerName: lead.name,
                    phone: lead.phone,
                    summary: lead.summary,
                    timeLabel: lead.stageLabel,
                  });
                }}
                onRequireUpgrade={requireUpgrade}
              />
            )}

            {activeTab === 'simulator' && (
              <SmsSimulator
                config={config}
                simState={simState}
                afterHoursMode={afterHoursMode}
                engineMode={tierCaps.allowGeminiAi ? engineMode : 'rules'}
                aiAvailable={aiAvailable}
                isSending={isSimSending}
                apiError={simApiError}
                isPreviewMode={isPreviewMode}
                allowGeminiAi={tierCaps.allowGeminiAi}
                allowCalendarSync={tierCaps.allowCalendarSync}
                onChangeEngineMode={(mode) => {
                  setEngineMode(mode);
                  setSimApiError(null);
                }}
                onToggleClockMode={() => setAfterHoursMode((prev) => !prev)}
                onResetThread={() => {
                  setSimState(createFreshSimState(config));
                  setSimApiError(null);
                }}
                onSendMessage={handleCustomerSimSend}
                onPushToInbox={handlePushSimToInbox}
                onOpenCalendarBooking={() => {
                  setBookingTarget({
                    source: 'sim',
                    customerName: simState.customerName || 'Simulated Guest',
                    phone: simState.callbackPhone || '(303) 555-0199',
                    summary: simState.issue || `${config.businessName} Consultation`,
                    timeLabel: simState.timePref,
                  });
                }}
                onRequireUpgrade={requireUpgrade}
              />
            )}

            {activeTab === 'setup' && (
              <BusinessSetup
                config={config}
                autoResumeMinutes={autoResumeMinutes}
                liveAutomation={liveAutomation}
                syncLogs={syncLogs}
                isSignedIn={Boolean(user)}
                userEmail={user?.email || null}
                entitlementToken={subscription.entitlementToken}
                tier={activeTier}
                isPreviewMode={isPreviewMode}
                usedSlots={cloudBusinesses.length}
                onUpdateLiveAutomation={handleUpdateLiveAutomation}
                onSaveConfig={handleSaveConfig}
                onResetDefaults={handleResetDefaults}
                onStartNewBusiness={handleStartNewBusiness}
                onTestCrmConnection={handleTestCrmConnection}
                onRequireUpgrade={requireUpgrade}
              />
            )}

            {activeTab === 'billing' && (
              <PlansBillingView
                subscription={subscription}
                writeVerification={writeVerification}
                isSignedIn={Boolean(user)}
                userEmail={user?.email || null}
                usedSlots={cloudBusinesses.length}
                upgradeBannerReason={upgradeBannerReason}
                preferredTier={preferredTier}
                isAdminUser={isAdminUser}
                isAdminSwitching={isAdminSwitching}
                onAdminSwitchTier={handleAdminDemoSwitch}
                onGoogleSignIn={handleGoogleSignIn}
                onVerifyLiveWrite={handleVerifyLiveSubscriptionWrite}
                onCancelSubscription={handleCancelSubscription}
                onCheckout={handleBillingCheckout}
                onStartStripeCheckout={handleStartStripeCheckout}
                onOpenStripePortal={handleOpenStripePortal}
              />
            )}

            {activeTab === 'analytics' && isAdminUser && (
              <AdminAnalyticsView
                userEmail={user?.email || null}
                subscriptionWriteVerification={writeVerification}
                onVerifyLiveSubscriptionWrite={handleVerifyLiveSubscriptionWrite}
              />
            )}
          </main>
        </div>
      </div>

      <CalendarBookingModal
        isOpen={Boolean(bookingTarget)}
        userEmail={user?.email || null}
        businessName={config.businessName}
        businessAddress={config.address}
        hoursLabel={config.hoursLabel}
        calendarConfig={config.calendarConfig || DEFAULT_CALENDAR_CONFIG}
        initialCustomerName={bookingTarget?.customerName || 'Customer'}
        initialCustomerPhone={bookingTarget?.phone || ''}
        initialIssueSummary={bookingTarget?.summary || ''}
        initialTimeLabel={bookingTarget?.timeLabel}
        onClose={() => setBookingTarget(null)}
        onBooked={(created: CreatedCalendarEventResult) => {
          const target = bookingTarget;
          setBookingTarget(null);
          if (!target) return;
          const timeLabel = new Date(created.startIso).toLocaleString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          });

          if (target.source === 'inbox' && target.leadId) {
            setLeads((prev) =>
              prev.map((l) => {
                if (l.id !== target.leadId) return l;
                const updated: Lead = {
                  ...l,
                  secured: true,
                  stage: 'secured',
                  stageLabel: `Calendar Booked (${timeLabel})`,
                  calendarEventId: created.id,
                  calendarEventUrl: created.htmlLink,
                  messages: [
                    ...l.messages,
                    {
                      sender: config.personaName || 'Maya',
                      text: `Confirmed on Google Calendar for ${timeLabel}. Event details added for ${config.businessName}.`,
                    },
                  ],
                };
                persistLeadIfCloud(updated, false);
                return updated;
              })
            );
          } else {
            setSimState((prev) => ({
              ...prev,
              secured: true,
              timePref: timeLabel,
              documentedNotes: mergeDocumentedNotes(prev.documentedNotes, [
                `Google Calendar event created (${timeLabel})`,
              ]),
            }));
          }

          setStatusBanner(`Created Google Calendar event for ${target.customerName} (${timeLabel})`);
        }}
      />
    </div>
  );
}

export default function App() {
  const mapsApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  const hasMapsKey = Boolean(mapsApiKey && mapsApiKey !== 'MY_GOOGLE_MAPS_API_KEY');

  if (hasMapsKey && mapsApiKey) {
    return (
      <APIProvider
        apiKey={mapsApiKey}
        language="en"
        region="US"
        libraries={['places']}
      >
        <ReplyFlowWorkspace />
      </APIProvider>
    );
  }

  return <ReplyFlowWorkspace />;
}
