import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { TWILIO_TRIAL_SMS_TEMPLATES } from '../data/presets';
import { auth } from '../firebase';
import {
  PaidTier,
  SubscriptionTier,
  TwilioProvisioningConfig,
  TwilioWebhookEvent,
} from '../types';

interface TwilioOnboardingPanelProps {
  tier: SubscriptionTier;
  allowTwilioProvisioning: boolean;
  entitlementToken: string | null;
  businessId?: string;
  businessName: string;
  personaName: string;
  industry: string;
  hoursLabel: string;
  servicesSummary: string;
  twilioConfig: TwilioProvisioningConfig;
  onChange: (next: TwilioProvisioningConfig) => void;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

interface AvailableNumberOption {
  phoneSid?: string;
  phoneNumber: string;
  friendlyName: string;
  locality: string;
  region: string;
  smsEnabled: boolean;
  voiceEnabled: boolean;
  isExisting?: boolean;
  ownerAccountSid?: string;
}

interface TwilioStatusResponse {
  configured: boolean;
  authMode?: 'api_key' | 'auth_token' | null;
  apiKeySidMasked?: string | null;
  diagnostic?: string | null;
  accountSidMasked: string | null;
  defaultTrialPhoneNumber?: string | null;
  smsWebhookUrl: string;
  voiceWebhookUrl: string;
  optedOutCount: number;
}

const TEN_DLC_LABELS: Record<TwilioProvisioningConfig['tenDlcStatus'], string> = {
  not_started: 'Not Submitted',
  brand_pending: 'Brand Pending Review',
  brand_verified: 'Brand Approved',
  campaign_pending: 'Campaign Pending Carrier Vetting',
  verified: 'A2P 10DLC Verified',
  failed: 'Verification Action Needed',
};

const DEFAULT_TRIAL_PHONE = '+17372583742';

export function TwilioOnboardingPanel({
  allowTwilioProvisioning,
  entitlementToken,
  businessId,
  businessName,
  personaName,
  industry,
  hoursLabel,
  servicesSummary,
  twilioConfig,
  onChange,
  onRequireUpgrade,
}: TwilioOnboardingPanelProps) {
  const [statusInfo, setStatusInfo] = useState<TwilioStatusResponse | null>(null);
  const [availableNumbers, setAvailableNumbers] = useState<AvailableNumberOption[]>([]);
  const [events, setEvents] = useState<TwilioWebhookEvent[]>([]);
  const [manualTrialPhone, setManualTrialPhone] = useState(
    twilioConfig.phoneNumber || DEFAULT_TRIAL_PHONE
  );
  const [customerProfileSid, setCustomerProfileSid] = useState('');
  const [a2pBundleSid, setA2pBundleSid] = useState('');
  const [testToPhone, setTestToPhone] = useState('');
  const [useTrialTemplate, setUseTrialTemplate] = useState(
    twilioConfig.tenDlcStatus !== 'verified'
  );
  const [selectedTrialTemplate, setSelectedTrialTemplate] = useState(
    'sms_appointment_reminders'
  );
  const [testSmsBody, setTestSmsBody] = useState(
    `Hi! Quick test from ${businessName} front desk via ReplyFlow. Reply STOP to opt out, HELP for help.`
  );
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const didAutoDiscoverRef = useRef(false);

  const authHeaders = async (): Promise<Record<string, string>> => {
    const idToken = await auth.currentUser?.getIdToken();
    return {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      ...(entitlementToken ? { 'X-ReplyFlow-Entitlement': entitlementToken } : {}),
    };
  };

  const refreshStatusAndEvents = async () => {
    if (!allowTwilioProvisioning || !entitlementToken || !auth.currentUser) return;
    try {
      const headers = await authHeaders();
      const [statusRes, eventsRes] = await Promise.all([
        fetch('/api/twilio/status', { headers }),
        fetch('/api/twilio/events', { headers }),
      ]);
      let statusData: TwilioStatusResponse | null = null;
      if (statusRes.ok) {
        statusData = (await statusRes.json()) as TwilioStatusResponse;
        setStatusInfo(statusData);
      }
      if (eventsRes.ok) {
        const data = (await eventsRes.json()) as { events?: TwilioWebhookEvent[] };
        setEvents(data.events || []);
      }

      if (statusData?.configured && !twilioConfig.phoneNumber && !didAutoDiscoverRef.current) {
        didAutoDiscoverRef.current = true;
        const existingRes = await fetch('/api/twilio/numbers/existing', { headers });
        if (existingRes.ok) {
          const existingData = (await existingRes.json()) as {
            numbers?: Array<{
              phoneSid: string;
              phoneNumber: string;
              friendlyName: string;
              smsEnabled: boolean;
              voiceEnabled: boolean;
              ownerAccountSid?: string;
              ownerFriendlyName?: string;
            }>;
          };
          const mapped: AvailableNumberOption[] = (existingData.numbers || []).map((n) => ({
            phoneSid: n.phoneSid,
            phoneNumber: n.phoneNumber,
            friendlyName: n.friendlyName,
            locality: n.ownerFriendlyName || 'On Twilio Account',
            region: 'Trial / Existing',
            smsEnabled: n.smsEnabled,
            voiceEnabled: n.voiceEnabled,
            isExisting: true,
            ownerAccountSid: n.ownerAccountSid,
          }));
          const knownTrial = statusData.defaultTrialPhoneNumber || DEFAULT_TRIAL_PHONE;
          if (knownTrial && !mapped.some((m) => m.phoneNumber === knownTrial)) {
            mapped.push({
              phoneNumber: knownTrial,
              friendlyName: knownTrial,
              locality: 'Twilio Trial Line',
              region: 'Direct Outbound SMS',
              smsEnabled: true,
              voiceEnabled: true,
              isExisting: true,
            });
          }
          if (mapped.length === 1) {
            await attachExistingOption(mapped[0]);
          } else if (mapped.length > 1) {
            setAvailableNumbers(mapped);
            setManualTrialPhone(mapped[0].phoneNumber);
          }
        }
      }
    } catch {
      // Non-fatal initial status poll
    }
  };

  useEffect(() => {
    void refreshStatusAndEvents();
  }, [allowTwilioProvisioning, entitlementToken]);

  useEffect(() => {
    setTestSmsBody(
      `Hi! Quick test from ${businessName} front desk via ReplyFlow. Reply STOP to opt out, HELP for help.`
    );
  }, [businessName]);

  useEffect(() => {
    if (twilioConfig.phoneNumber) {
      setManualTrialPhone(twilioConfig.phoneNumber);
    } else if (statusInfo?.defaultTrialPhoneNumber) {
      setManualTrialPhone((prev) => prev || statusInfo.defaultTrialPhoneNumber || '');
    }
  }, [twilioConfig.phoneNumber, statusInfo?.defaultTrialPhoneNumber]);

  useEffect(() => {
    if (twilioConfig.tenDlcStatus === 'verified') {
      setUseTrialTemplate(false);
    }
  }, [twilioConfig.tenDlcStatus]);

  if (!allowTwilioProvisioning) {
    return (
      <div className="border-t border-slate-800 pt-5">
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              Live Twilio Number &amp; A2P 10DLC Provisioning
            </div>
            <p className="text-xs text-slate-400">
              Search and buy local Twilio numbers, wire HMAC-signed Voice/SMS webhooks, and register A2P 10DLC Brands &amp; Campaigns. Unlocked exclusively on Concierge Pro ($499/mo).
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onRequireUpgrade(
                'Live Twilio numbers, signed webhooks, and A2P 10DLC provisioning unlock on Concierge Pro ($499/mo).',
                'pro'
              )
            }
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Upgrade to Concierge Pro
          </button>
        </div>
      </div>
    );
  }

  const handleSearchNumbers = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const area = twilioConfig.areaCode.replace(/\D/g, '').slice(0, 3) || '303';
      const res = await fetch(`/api/twilio/numbers/search?areaCode=${encodeURIComponent(area)}`, {
        headers,
      });
      const data = (await res.json()) as { numbers?: AvailableNumberOption[]; error?: string };
      if (!res.ok) {
        setFeedback({ ok: false, message: data.error || 'Number search failed.' });
        return;
      }
      setAvailableNumbers(data.numbers || []);
      setFeedback({
        ok: true,
        message: `Found ${data.numbers?.length || 0} available SMS + Voice numbers in area code ${area}.`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const attachExistingOption = async (opt: AvailableNumberOption) => {
    const headers = await authHeaders();
    const res = await fetch('/api/twilio/numbers/attach', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...(opt.phoneSid ? { phoneSid: opt.phoneSid } : {}),
        ...(opt.ownerAccountSid ? { ownerAccountSid: opt.ownerAccountSid } : {}),
        phoneNumber: opt.phoneNumber,
        businessId,
        businessName,
        personaName,
        industry,
        hoursLabel,
        servicesSummary,
      }),
    });
    const data = (await res.json()) as {
      phoneNumber?: string;
      phoneSid?: string;
      messagingServiceSid?: string;
      webhooksSyncedAt?: number | null;
      webhookWarning?: string | null;
      error?: string;
    };
    if (!res.ok || !data.phoneNumber) {
      setFeedback({ ok: false, message: data.error || 'Number attachment failed.' });
      return false;
    }
    onChange({
      ...twilioConfig,
      phoneNumber: data.phoneNumber,
      phoneSid: data.phoneSid || '',
      messagingServiceSid: data.messagingServiceSid || '',
      webhooksSyncedAt: data.webhooksSyncedAt ?? null,
    });
    setManualTrialPhone(data.phoneNumber);
    setAvailableNumbers([]);
    setFeedback({
      ok: true,
      message: data.webhookWarning
        ? `Attached ${data.phoneNumber} for outbound SMS! Note: ${data.webhookWarning} Click "Save Front-Desk Profile" to persist to Cloud.`
        : `Attached existing number ${data.phoneNumber} and wired signed Voice/SMS webhooks. Click "Save Front-Desk Profile" to persist to Cloud, or send a test SMS below right away.`,
    });
    return true;
  };

  const handleLoadExistingNumbers = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/twilio/numbers/existing', { headers });
      const data = (await res.json()) as {
        numbers?: Array<{
          phoneSid: string;
          phoneNumber: string;
          friendlyName: string;
          smsEnabled: boolean;
          voiceEnabled: boolean;
          ownerAccountSid?: string;
          ownerFriendlyName?: string;
        }>;
        permissionLimited?: boolean;
        diagnostic?: string;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ ok: false, message: data.error || 'Could not load existing Twilio numbers.' });
        return;
      }
      const mapped: AvailableNumberOption[] = (data.numbers || []).map((n) => ({
        phoneSid: n.phoneSid,
        phoneNumber: n.phoneNumber,
        friendlyName: n.friendlyName,
        locality: n.ownerFriendlyName || 'On Twilio Account',
        region: 'Trial / Existing',
        smsEnabled: n.smsEnabled,
        voiceEnabled: n.voiceEnabled,
        isExisting: true,
        ownerAccountSid: n.ownerAccountSid,
      }));
      const knownTrial = statusInfo?.defaultTrialPhoneNumber || DEFAULT_TRIAL_PHONE;
      if (knownTrial && !mapped.some((m) => m.phoneNumber === knownTrial)) {
        mapped.push({
          phoneNumber: knownTrial,
          friendlyName: knownTrial,
          locality: 'Twilio Trial Line',
          region: 'Direct Outbound SMS',
          smsEnabled: true,
          voiceEnabled: true,
          isExisting: true,
        });
      }
      if (mapped.length === 1) {
        await attachExistingOption(mapped[0]);
        return;
      }
      setAvailableNumbers(mapped);
      setFeedback({
        ok: mapped.length > 0,
        message: data.permissionLimited
          ? `Your Twilio API key cannot list phone numbers, so we added your Trial line (${knownTrial}). Click "Attach & Wire Number" below to send SMS immediately.`
          : mapped.length > 0
          ? `Loaded ${mapped.length} Twilio numbers (including Trial line). Click "Attach & Wire Number" on one below.`
          : 'Enter your Trial number below or verify TWILIO_ACCOUNT_SID in Settings > Secrets.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleAttachManualNumber = async () => {
    const raw = manualTrialPhone.trim();
    if (!raw) {
      setFeedback({ ok: false, message: 'Enter your Twilio phone number first (e.g. +17372583742).' });
      return;
    }
    setFeedback(null);
    setIsBusy(true);
    try {
      await attachExistingOption({
        phoneNumber: raw,
        friendlyName: raw,
        locality: 'Trial / Existing',
        region: 'Direct Attach',
        smsEnabled: true,
        voiceEnabled: true,
        isExisting: true,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleProvisionOrAttachNumber = async (opt: AvailableNumberOption) => {
    setFeedback(null);
    setIsBusy(true);
    try {
      if (opt.isExisting) {
        await attachExistingOption(opt);
        return;
      }
      const headers = await authHeaders();
      const res = await fetch('/api/twilio/numbers/provision', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phoneNumber: opt.phoneNumber,
          businessId,
          businessName,
          personaName,
          industry,
          hoursLabel,
          servicesSummary,
        }),
      });
      const data = (await res.json()) as {
        phoneNumber?: string;
        phoneSid?: string;
        messagingServiceSid?: string;
        webhooksSyncedAt?: number;
        error?: string;
      };
      if (!res.ok || !data.phoneNumber) {
        setFeedback({ ok: false, message: data.error || 'Number setup failed.' });
        return;
      }
      onChange({
        ...twilioConfig,
        phoneNumber: data.phoneNumber,
        phoneSid: data.phoneSid || '',
        messagingServiceSid: data.messagingServiceSid || '',
        webhooksSyncedAt: data.webhooksSyncedAt || Date.now(),
      });
      setManualTrialPhone(data.phoneNumber);
      setAvailableNumbers([]);
      setFeedback({
        ok: true,
        message: `Provisioned ${data.phoneNumber} and wired signed Voice/SMS webhooks. Click "Save Front-Desk Profile" to persist to Cloud.`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSyncWebhooks = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/twilio/numbers/sync-webhooks', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phoneSid: twilioConfig.phoneSid,
          phoneNumber: twilioConfig.phoneNumber,
          messagingServiceSid: twilioConfig.messagingServiceSid,
          businessId,
          businessName,
          personaName,
          industry,
          hoursLabel,
          servicesSummary,
        }),
      });
      const data = (await res.json()) as { webhooksSyncedAt?: number; error?: string };
      if (!res.ok) {
        setFeedback({ ok: false, message: data.error || 'Webhook sync failed.' });
        return;
      }
      onChange({
        ...twilioConfig,
        webhooksSyncedAt: data.webhooksSyncedAt || Date.now(),
      });
      setFeedback({ ok: true, message: 'Twilio Voice & SMS webhooks re-synced cleanly.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRegisterBrand = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/twilio/10dlc/register-brand', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          legalBusinessName: twilioConfig.legalBusinessName || businessName,
          ein: twilioConfig.ein,
          customerProfileSid: customerProfileSid.trim() || undefined,
          a2pProfileBundleSid: a2pBundleSid.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        brandSid?: string;
        customerProfileSid?: string;
        tenDlcStatus?: TwilioProvisioningConfig['tenDlcStatus'];
        error?: string;
      };
      if (!res.ok || !data.brandSid) {
        if (data.customerProfileSid) setCustomerProfileSid(data.customerProfileSid);
        setFeedback({ ok: false, message: data.error || 'Brand registration failed.' });
        return;
      }
      onChange({
        ...twilioConfig,
        brandSid: data.brandSid,
        tenDlcStatus: data.tenDlcStatus || 'brand_pending',
      });
      setFeedback({ ok: true, message: `10DLC Brand submitted (${data.brandSid}).` });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRegisterCampaign = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/twilio/10dlc/register-campaign', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messagingServiceSid: twilioConfig.messagingServiceSid,
          brandSid: twilioConfig.brandSid,
          businessName,
        }),
      });
      const data = (await res.json()) as {
        campaignSid?: string;
        tenDlcStatus?: TwilioProvisioningConfig['tenDlcStatus'];
        error?: string;
      };
      if (!res.ok || !data.campaignSid) {
        setFeedback({ ok: false, message: data.error || 'Campaign submission failed.' });
        return;
      }
      onChange({
        ...twilioConfig,
        campaignSid: data.campaignSid,
        tenDlcStatus: data.tenDlcStatus || 'campaign_pending',
      });
      setFeedback({ ok: true, message: `10DLC Customer Care Campaign submitted (${data.campaignSid}).` });
    } finally {
      setIsBusy(false);
    }
  };

  const handlePoll10DlcStatus = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const params = new URLSearchParams({
        brandSid: twilioConfig.brandSid,
        messagingServiceSid: twilioConfig.messagingServiceSid,
        campaignSid: twilioConfig.campaignSid,
      });
      const res = await fetch(`/api/twilio/10dlc/status?${params.toString()}`, { headers });
      const data = (await res.json()) as {
        brandStatus?: string;
        campaignStatus?: string;
        tenDlcStatus?: TwilioProvisioningConfig['tenDlcStatus'];
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ ok: false, message: data.error || 'Unable to poll 10DLC status.' });
        return;
      }
      if (data.tenDlcStatus) {
        onChange({ ...twilioConfig, tenDlcStatus: data.tenDlcStatus });
      }
      setFeedback({
        ok: true,
        message: `Brand: ${data.brandStatus || 'N/A'} · Campaign: ${data.campaignStatus || 'N/A'}`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendTestSms = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const headers = await authHeaders();
      const bodyToSend = useTrialTemplate ? selectedTrialTemplate : testSmsBody;
      const res = await fetch('/api/twilio/sms/send', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          to: testToPhone,
          from: twilioConfig.phoneNumber,
          messagingServiceSid: twilioConfig.messagingServiceSid,
          tenDlcStatus: twilioConfig.tenDlcStatus,
          body: bodyToSend,
          ...(useTrialTemplate ? { trialTemplate: selectedTrialTemplate } : {}),
          businessName,
        }),
      });
      const data = (await res.json()) as { sid?: string; error?: string };
      if (!res.ok) {
        setFeedback({ ok: false, message: data.error || 'Outbound SMS failed.' });
        return;
      }
      setFeedback({
        ok: true,
        message: useTrialTemplate
          ? `Live Trial template "${selectedTrialTemplate}" queued via Twilio (SID: ${data.sid}).`
          : `Live SMS queued via Twilio (SID: ${data.sid}).`,
      });
      await refreshStatusAndEvents();
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="border-t border-slate-800 pt-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Smartphone className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Twilio Dedicated Line, Signed Webhooks &amp; A2P 10DLC Onboarding
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Concierge Pro unlocked: provision carrier lines and verify 10DLC compliance using server-side Secrets (`TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN`).
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refreshStatusAndEvents()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Carrier &amp; Events
        </button>
      </div>

      {statusInfo && !statusInfo.configured && (
        <div className="rounded-lg px-4 py-3 text-xs border bg-amber-950/35 border-amber-500/40 text-amber-100 space-y-1">
          <div className="font-semibold text-amber-300">
            Twilio Credentials Not Ready
          </div>
          <p className="text-amber-200/90 leading-relaxed">
            {statusInfo.diagnostic ||
              'Set TWILIO_ACCOUNT_SID (AC...) plus either TWILIO_API_KEY_SID (SK...) + TWILIO_API_KEY_SECRET or TWILIO_AUTH_TOKEN in AI Studio Settings → Secrets.'}{' '}
            Then click <strong className="text-white">Refresh Carrier &amp; Events</strong> above.
          </p>
        </div>
      )}

      {/* Credential & Webhook Endpoints Summary (never exposes raw secrets) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
        <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
          <div className="text-slate-400">Twilio Authentication</div>
          <div className="mt-1 font-medium text-white flex items-center gap-1.5 flex-wrap">
            {statusInfo?.configured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="font-mono text-emerald-300">
                  {statusInfo.authMode === 'api_key' && statusInfo.apiKeySidMasked
                    ? `API Key ${statusInfo.apiKeySidMasked} (${statusInfo.accountSidMasked})`
                    : `Auth Token (${statusInfo.accountSidMasked})`}
                </span>
              </>
            ) : (
              <span className="text-amber-300">Configure TWILIO_ACCOUNT_SID &amp; API Key / Auth Token</span>
            )}
          </div>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
          <div className="text-slate-400">Signed SMS Webhook (HMAC-SHA1)</div>
          <div className="mt-1 font-mono text-[11px] text-slate-200 truncate">
            {statusInfo?.smsWebhookUrl || '/api/twilio/webhook/sms'}
          </div>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
          <div className="text-slate-400">Signed Voice Missed-Call Webhook</div>
          <div className="mt-1 font-mono text-[11px] text-slate-200 truncate">
            {statusInfo?.voiceWebhookUrl || '/api/twilio/webhook/voice'}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg px-3.5 py-2.5 text-xs border ${
            feedback.ok
              ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-950/30 border-rose-500/30 text-rose-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Number Provisioning & Webhook Sync */}
      <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Phone className="w-4 h-4 text-indigo-400" />
            <span className="text-xs font-semibold text-white">1. Local Phone Number &amp; Messaging Service</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleLoadExistingNumbers()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-emerald-300 border border-slate-700 cursor-pointer whitespace-nowrap"
            >
              <Phone className="w-3.5 h-3.5" />
              Use Existing Trial / Account Number
            </button>
            <input
              type="text"
              maxLength={3}
              value={twilioConfig.areaCode}
              onChange={(e) =>
                onChange({ ...twilioConfig, areaCode: e.target.value.replace(/\D/g, '').slice(0, 3) })
              }
              aria-label="Search Area Code"
              placeholder="303"
              className="w-20 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono text-xs text-white text-center tabular-nums"
            />
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleSearchNumbers()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              Search Numbers
            </button>
          </div>
        </div>

        {/* Direct attach by existing / Twilio Trial phone number */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 bg-slate-900/70 border border-slate-800 rounded-lg p-2.5">
          <span className="text-xs text-slate-300 font-medium whitespace-nowrap">
            Attach Trial / Existing Number:
          </span>
          <input
            type="tel"
            value={manualTrialPhone}
            onChange={(e) => setManualTrialPhone(e.target.value)}
            placeholder="+17372583742"
            aria-label="Existing Twilio or Trial phone number"
            className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 font-mono text-xs text-slate-100"
          />
          <button
            type="button"
            disabled={isBusy || !manualTrialPhone.trim()}
            onClick={() => void handleAttachManualNumber()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer whitespace-nowrap"
          >
            Attach &amp; Wire Number
          </button>
        </div>

        {twilioConfig.phoneNumber ? (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs bg-slate-900 border border-slate-800 rounded-lg p-3">
            <div>
              <div className="text-slate-400">Active Number</div>
              <div className="font-mono font-semibold text-emerald-300 mt-0.5 tabular-nums">
                {twilioConfig.phoneNumber}
              </div>
            </div>
            <div>
              <div className="text-slate-400">Number SID</div>
              <div className="font-mono text-slate-200 truncate mt-0.5">{twilioConfig.phoneSid || '—'}</div>
            </div>
            <div>
              <div className="text-slate-400">Messaging Service SID</div>
              <div className="font-mono text-slate-200 truncate mt-0.5">
                {twilioConfig.messagingServiceSid || '—'}
              </div>
            </div>
            <div className="flex items-center md:justify-end">
              <button
                type="button"
                disabled={isBusy || !twilioConfig.phoneSid}
                onClick={() => void handleSyncWebhooks()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-slate-200 border border-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Re-Sync Webhooks
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            No Twilio number attached yet. Click &ldquo;Use Existing Trial / Account Number&rdquo;, enter your existing number above (e.g. +17372583742), or search an area code.
          </p>
        )}

        {availableNumbers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {availableNumbers.map((opt) => (
              <div
                key={opt.phoneNumber}
                className="bg-slate-900 border border-slate-800 rounded-lg p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="font-mono text-xs font-semibold text-white tabular-nums">
                    {opt.friendlyName}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {[opt.locality, opt.region].filter(Boolean).join(', ') || 'US Local'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleProvisionOrAttachNumber(opt)}
                  className="w-full py-1.5 px-2.5 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
                >
                  {opt.isExisting ? 'Attach & Wire Number' : 'Buy & Wire Number'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* A2P 10DLC Brand & Campaign Registration */}
      <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span className="text-xs font-semibold text-white">
              2. A2P 10DLC Brand &amp; Customer Care Campaign (Optional for Trial Demo)
            </span>
          </div>
          <span className="text-xs font-medium text-indigo-300">
            Status: {twilioConfig.tenDlcStatus === 'not_started' ? 'Bypassed (Trial / Verified Caller ID Mode)' : TEN_DLC_LABELS[twilioConfig.tenDlcStatus]}
          </span>
        </div>
        <p className="text-xs text-slate-400">
          On a Twilio Trial account, you can skip 10DLC and text your own Twilio Verified Caller ID right away in Step 3—ReplyFlow sends directly from your attached Twilio number until 10DLC is verified.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label htmlFor="tw-legal-name" className="block text-slate-400 mb-1">
              Legal Business Name
            </label>
            <input
              id="tw-legal-name"
              type="text"
              value={twilioConfig.legalBusinessName}
              onChange={(e) => onChange({ ...twilioConfig, legalBusinessName: e.target.value })}
              placeholder={businessName}
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="tw-ein" className="block text-slate-400 mb-1">
              Business EIN (Tax ID)
            </label>
            <input
              id="tw-ein"
              type="text"
              value={twilioConfig.ein}
              onChange={(e) => onChange({ ...twilioConfig, ein: e.target.value })}
              placeholder="12-3456789"
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="tw-cust-sid" className="block text-slate-400 mb-1">
              TrustHub Profile SID (Optional)
            </label>
            <input
              id="tw-cust-sid"
              type="text"
              value={customerProfileSid}
              onChange={(e) => setCustomerProfileSid(e.target.value)}
              placeholder="BU..."
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="tw-a2p-sid" className="block text-slate-400 mb-1">
              A2P Bundle SID (Optional)
            </label>
            <input
              id="tw-a2p-sid"
              type="text"
              value={a2pBundleSid}
              onChange={(e) => setA2pBundleSid(e.target.value)}
              placeholder="BU..."
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleRegisterBrand()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
          >
            Register 10DLC Brand
          </button>
          <button
            type="button"
            disabled={isBusy || !twilioConfig.brandSid || !twilioConfig.messagingServiceSid}
            onClick={() => void handleRegisterCampaign()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
          >
            Submit 10DLC Campaign
          </button>
          <button
            type="button"
            disabled={isBusy || !twilioConfig.brandSid}
            onClick={() => void handlePoll10DlcStatus()}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-200 border border-slate-800 cursor-pointer"
          >
            Check Carrier Approval Status
          </button>
          {(twilioConfig.brandSid || twilioConfig.campaignSid) && (
            <span className="font-mono text-[11px] text-slate-400">
              {twilioConfig.brandSid && `Brand: ${twilioConfig.brandSid}`}
              {twilioConfig.campaignSid && ` · Campaign: ${twilioConfig.campaignSid}`}
            </span>
          )}
        </div>
      </div>

      {/* Live Outbound SMS Test & Inbound Webhook Event Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-white">3. Send Live Carrier Test SMS</div>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useTrialTemplate}
                onChange={(e) => setUseTrialTemplate(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-indigo-500"
              />
              Use Twilio Trial Template
            </label>
          </div>
          <div className="space-y-2.5">
            <input
              type="tel"
              value={testToPhone}
              onChange={(e) => setTestToPhone(e.target.value)}
              placeholder="+12817554774 (Verified recipient mobile number)"
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 font-mono text-slate-100"
            />
            {useTrialTemplate ? (
              <div className="space-y-2">
                <select
                  aria-label="Twilio Trial SMS Template"
                  value={selectedTrialTemplate}
                  onChange={(e) => setSelectedTrialTemplate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-slate-100 font-mono text-xs"
                >
                  {TWILIO_TRIAL_SMS_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.id} — {tpl.label}
                    </option>
                  ))}
                </select>
                <div className="bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2 text-[11px] text-slate-300 space-y-1">
                  <div>
                    Twilio Trial accounts block custom text. ReplyFlow sends{' '}
                    <span className="font-mono text-emerald-300">{selectedTrialTemplate}</span> as the SMS{' '}
                    <span className="font-mono text-slate-200">Body</span>.
                  </div>
                  <div className="text-slate-400">
                    {TWILIO_TRIAL_SMS_TEMPLATES.find((t) => t.id === selectedTrialTemplate)?.description} · Verified Caller IDs only (max 5 numbers, 50/day).
                  </div>
                </div>
              </div>
            ) : (
              <textarea
                rows={2}
                value={testSmsBody}
                onChange={(e) => setTestSmsBody(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-slate-100"
              />
            )}
            <button
              type="button"
              disabled={isBusy || !twilioConfig.phoneNumber || !testToPhone.trim()}
              onClick={() => void handleSendTestSms()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {useTrialTemplate ? `Send ${selectedTrialTemplate}` : 'Send Live SMS via Twilio'}
            </button>
          </div>
        </div>

        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">Verified Webhook Activity Log</span>
            <span className="font-mono text-slate-400 tabular-nums">{events.length} events</span>
          </div>
          {events.length === 0 ? (
            <p className="text-slate-500">
              Inbound missed-call Voice events, STOP opt-outs, and SMS replies appear here once your provisioned number receives traffic.
            </p>
          ) : (
            <ul className="space-y-2 max-h-40 overflow-y-auto pr-1">
              {events.map((ev) => (
                <li key={ev.id} className="bg-slate-900 border border-slate-800 rounded-lg p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-indigo-300 uppercase text-[10px]">
                      {ev.kind.replace('_', ' ')}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {ev.from} → {ev.to}
                    </span>
                  </div>
                  <div className="text-slate-200 truncate">{ev.body}</div>
                  <div className="text-slate-400 truncate">Reply: {ev.replySent}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
