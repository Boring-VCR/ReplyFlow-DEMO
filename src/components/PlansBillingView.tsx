import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  Database,
  ExternalLink,
  Lock,
  LogIn,
  RefreshCw,
  Shield,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  getTierCapabilities,
  ONBOARDING_FEE_USD,
  PLAN_COMPARISON_ROWS,
  PLAN_DEFINITIONS,
  PLAN_LIST,
} from '../data/plans';
import {
  PaidTier,
  SubscriptionState,
  SubscriptionTier,
  SubscriptionWriteVerification,
} from '../types';

interface PlansBillingViewProps {
  subscription: SubscriptionState;
  writeVerification: SubscriptionWriteVerification | null;
  isSignedIn: boolean;
  userEmail: string | null;
  usedSlots: number;
  upgradeBannerReason: string | null;
  preferredTier: PaidTier | null;
  isAdminUser?: boolean;
  isAdminSwitching?: boolean;
  onAdminSwitchTier?: (tier: SubscriptionTier) => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  onVerifyLiveWrite: () => Promise<void>;
  onCancelSubscription: (reason: string) => Promise<{ ok: boolean; message: string }>;
  onCheckout: (payload: {
    targetTier: PaidTier;
    billingName: string;
    cardLast4: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onStartStripeCheckout?: (
    targetTier: PaidTier
  ) => Promise<{ ok: boolean; url?: string; message: string }>;
  onOpenStripePortal?: () => Promise<{ ok: boolean; url?: string; message: string }>;
}

export function PlansBillingView({
  subscription,
  writeVerification,
  isSignedIn,
  userEmail,
  usedSlots,
  upgradeBannerReason,
  preferredTier,
  isAdminUser = false,
  isAdminSwitching = false,
  onAdminSwitchTier,
  onGoogleSignIn,
  onVerifyLiveWrite,
  onCancelSubscription,
  onCheckout,
  onStartStripeCheckout,
  onOpenStripePortal,
}: PlansBillingViewProps) {
  const [selectedTier, setSelectedTier] = useState<PaidTier>(
    preferredTier || (subscription.tier !== 'preview' ? subscription.tier : 'growth')
  );
  const [billingName, setBillingName] = useState(subscription.billingName || '');
  const [cardLast4, setCardLast4] = useState(subscription.cardLast4 || '4242');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState('Seasonal pause');
  const [isCanceling, setIsCanceling] = useState(false);
  const [isCheckingWrite, setIsCheckingWrite] = useState(false);
  const [stripeStatus, setStripeStatus] = useState<{
    configured: boolean;
    webhookConfigured: boolean;
    mode: 'test' | 'live' | null;
    webhookUrl: string;
  } | null>(null);
  const [isStartingStripe, setIsStartingStripe] = useState(false);
  const [isOpeningPortal, setIsOpeningPortal] = useState(false);
  const [stripeLink, setStripeLink] = useState<{ label: string; url: string } | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/billing/stripe/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && typeof data.configured === 'boolean') {
          setStripeStatus(data);
        }
      })
      .catch(() => {
        // Ignore network check error
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (preferredTier) {
      setSelectedTier(preferredTier);
    }
  }, [preferredTier]);

  useEffect(() => {
    if (subscription.billingName && !billingName) {
      setBillingName(subscription.billingName);
    }
  }, [subscription.billingName, billingName]);

  const isActivePaid =
    subscription.onboardingPaid &&
    subscription.status === 'active' &&
    subscription.tier !== 'preview';
  const isCanceled = subscription.status === 'canceled';
  const activePlan = isActivePaid && subscription.tier !== 'preview' ? PLAN_DEFINITIONS[subscription.tier] : null;
  const activeCaps = getTierCapabilities(isActivePaid ? subscription.tier : 'preview');
  const targetPlan = PLAN_DEFINITIONS[selectedTier];

  const onboardingDueUsd = subscription.onboardingPaid ? 0 : ONBOARDING_FEE_USD;
  const totalDueTodayUsd = targetPlan.monthlyPriceUsd + onboardingDueUsd;
  const isSamePlan = isActivePaid && subscription.tier === selectedTier;

  const handleConfirmCancel = async () => {
    setFeedback(null);
    setIsCanceling(true);
    try {
      const res = await onCancelSubscription(cancelReason);
      setFeedback(res);
      if (res.ok) setShowCancelConfirm(false);
    } finally {
      setIsCanceling(false);
    }
  };

  const handleCheckWrite = async () => {
    setIsCheckingWrite(true);
    try {
      await onVerifyLiveWrite();
    } finally {
      setIsCheckingWrite(false);
    }
  };

  const handleConfirmCheckout = async () => {
    setFeedback(null);
    setStripeLink(null);
    setIsSubmitting(true);
    try {
      const res = await onCheckout({
        targetTier: selectedTier,
        billingName: billingName.trim(),
        cardLast4: cardLast4.replace(/\D/g, '').slice(-4),
      });
      setFeedback(res);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStripeCheckout = async () => {
    if (!onStartStripeCheckout) return;
    setFeedback(null);
    setStripeLink(null);
    setIsStartingStripe(true);
    try {
      const res = await onStartStripeCheckout(selectedTier);
      if (res.ok && res.url && res.url.startsWith('https://checkout.stripe.com/')) {
        setStripeLink({
          label: `Continue to Stripe Checkout (${targetPlan.name})`,
          url: res.url,
        });
        setFeedback({ ok: true, message: res.message });
      } else {
        setFeedback({ ok: false, message: res.message || 'Unable to start Stripe Checkout.' });
      }
    } finally {
      setIsStartingStripe(false);
    }
  };

  const handleStripePortal = async () => {
    if (!onOpenStripePortal) return;
    setFeedback(null);
    setStripeLink(null);
    setIsOpeningPortal(true);
    try {
      const res = await onOpenStripePortal();
      if (res.ok && res.url && res.url.startsWith('https://billing.stripe.com/')) {
        setStripeLink({
          label: 'Open Stripe Billing Portal',
          url: res.url,
        });
        setFeedback({ ok: true, message: res.message });
      } else {
        setFeedback({ ok: false, message: res.message || 'Unable to open Stripe Billing Portal.' });
      }
    } finally {
      setIsOpeningPortal(false);
    }
  };

  const handleCopyWebhook = async () => {
    if (!stripeStatus?.webhookUrl) return;
    try {
      await navigator.clipboard.writeText(stripeStatus.webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  return (
    <div className="space-y-6">
      {isAdminUser && onAdminSwitchTier && (
        <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-emerald-100">
            <Shield className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">Owner Admin Demo Access ($0 Comp)</div>
              <p className="text-emerald-200/80 mt-0.5">
                You are signed in as the verified owner ({userEmail}). Switch tiers instantly below without running checkout, or use the form below to demo the customer onboarding flow.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {(['preview', 'starter', 'growth', 'pro'] as const).map((t) => (
              <button
                key={t}
                type="button"
                disabled={isAdminSwitching}
                onClick={() => void onAdminSwitchTier(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  subscription.tier === t
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800'
                }`}
              >
                {t === 'preview' ? 'Preview' : PLAN_DEFINITIONS[t].name}
              </button>
            ))}
          </div>
        </div>
      )}

      {upgradeBannerReason && (
        <div className="bg-amber-950/40 border border-amber-500/40 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2.5">
            <Lock className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{upgradeBannerReason}</span>
          </div>
          <span className="font-mono text-[11px] text-amber-300 whitespace-nowrap shrink-0 tabular-nums">
            Server Enforced
          </span>
        </div>
      )}

      {/* Account Subscription Status Strip */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-400">Account Access &amp; Onboarding Status</div>
            <div className="text-lg font-bold text-white">
              {isCanceled
                ? `Subscription Canceled (${
                    subscription.tier !== 'preview' ? PLAN_DEFINITIONS[subscription.tier].name : 'Previous Plan'
                  })`
                : activePlan
                ? subscription.isAdminDemo
                  ? `${activePlan.name} · Admin Demo`
                  : `${activePlan.name} Plan Active`
                : 'Read-Only Sample Preview'}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{userEmail || 'Not signed in'}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  isCanceled
                    ? 'text-rose-300 font-medium'
                    : subscription.onboardingPaid
                    ? 'text-emerald-400 font-medium'
                    : 'text-amber-300 font-medium'
                }
              >
                {isCanceled
                  ? `Canceled${subscription.cancelReason ? ` · ${subscription.cancelReason}` : ''}`
                  : subscription.isAdminDemo
                  ? 'Admin Demo ($0 Comp)'
                  : subscription.onboardingPaid
                  ? `$${ONBOARDING_FEE_USD} Onboarding Paid`
                  : `$${ONBOARDING_FEE_USD} One-Time Onboarding Required`}
              </span>
              {subscription.receiptId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                    Receipt {subscription.receiptId}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 lg:text-right">
            <div>
              <div className="text-xs text-slate-400">Monthly Rate</div>
              <div className="font-mono text-base font-semibold text-white tabular-nums mt-0.5">
                {activePlan ? `$${activePlan.monthlyPriceUsd}/mo` : '$0/mo'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Location Slots</div>
              <div className="font-mono text-base font-semibold text-white tabular-nums mt-0.5">
                {activeCaps.isPaid ? `${usedSlots} / ${activeCaps.maxLocations}` : '0 / 0'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">AI &amp; CRM Gate</div>
              <div className="text-sm font-semibold text-indigo-300 mt-0.5">
                {activeCaps.allowTwilioProvisioning
                  ? 'Full Concierge Pro'
                  : activeCaps.allowGeminiAi
                  ? 'AI + Calendar + Core CRMs'
                  : activeCaps.isPaid
                  ? 'Rule Engine Only'
                  : isCanceled
                  ? 'Canceled (Locked)'
                  : 'Preview Locked'}
              </div>
            </div>
          </div>
        </div>

        {isSignedIn && (
          <div className="border-t border-slate-800 pt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              {writeVerification ? (
                <span>
                  Cloud Firestore write verified at{' '}
                  <span className="font-mono text-emerald-300">{writeVerification.path}</span> (status=
                  <span className="font-mono">{writeVerification.status}</span>, v
                  <span className="font-mono tabular-nums">{writeVerification.tokenVersion}</span>)
                </span>
              ) : (
                <span className="text-slate-400">
                  No active Firestore subscription document verified yet.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isCheckingWrite}
                onClick={() => void handleCheckWrite()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${isCheckingWrite ? 'animate-spin' : ''}`} />
                Verify Server Write
              </button>

              {isActivePaid && !showCancelConfirm && (
                <button
                  type="button"
                  onClick={() => setShowCancelConfirm(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-950/40 hover:bg-rose-950/70 text-rose-200 border border-rose-500/40 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Cancel Subscription
                </button>
              )}
            </div>
          </div>
        )}

        {showCancelConfirm && isActivePaid && (
          <div className="bg-rose-950/25 border border-rose-500/40 rounded-xl p-4 space-y-3 text-xs">
            <div className="font-semibold text-white">
              Confirm Subscription Cancellation &amp; Token Revocation
            </div>
            <p className="text-rose-200/80">
              Canceling immediately increments your server token version, revokes your active entitlement token, writes <span className="font-mono">status=canceled</span> to Cloud Firestore, and locks paid features.
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <select
                aria-label="Cancellation Reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100"
              >
                <option value="Seasonal pause">Seasonal pause</option>
                <option value="Cost optimization">Cost optimization</option>
                <option value="Switched to internal receptionist">Switched to internal receptionist</option>
                <option value="Missing CRM integration">Missing CRM integration</option>
                <option value="Testing cancellation ledger">Testing cancellation ledger</option>
              </select>
              <button
                type="button"
                disabled={isCanceling}
                onClick={() => void handleConfirmCancel()}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white cursor-pointer"
              >
                {isCanceling ? 'Revoking & Writing Cancellation...' : 'Confirm Cancel Subscription'}
              </button>
              <button
                type="button"
                onClick={() => setShowCancelConfirm(false)}
                className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 cursor-pointer"
              >
                Keep Active Plan
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3 Tier Cards */}
      <section aria-label="Subscription Tiers" className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        {PLAN_LIST.map((plan) => {
          const isCurrent = isActivePaid && subscription.tier === plan.id;
          const isSelected = selectedTier === plan.id;
          return (
            <div
              key={plan.id}
              className={`bg-slate-900 rounded-xl p-5 flex flex-col justify-between border transition-colors ${
                isSelected
                  ? 'border-indigo-500'
                  : 'border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-400">{plan.audience}</div>
                    <h3 className="text-lg font-bold text-white mt-0.5">{plan.name}</h3>
                  </div>
                  {plan.recommended && (
                    <span className="text-xs font-semibold text-indigo-300 whitespace-nowrap">
                      Recommended
                    </span>
                  )}
                </div>

                <div className="border-y border-slate-800 py-3 flex items-baseline justify-between gap-2">
                  <div>
                    <span className="font-mono text-2xl font-bold text-white tabular-nums">
                      ${plan.monthlyPriceUsd}
                    </span>
                    <span className="text-xs text-slate-400"> / month</span>
                  </div>
                  <div className="font-mono text-xs text-slate-400 tabular-nums">
                    + ${ONBOARDING_FEE_USD} onboarding
                  </div>
                </div>

                <ul className="space-y-2 text-xs text-slate-300">
                  {plan.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2 leading-relaxed">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTier(plan.id);
                    setFeedback(null);
                  }}
                  className={`w-full py-2.5 px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    isCurrent
                      ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-200'
                      : isSelected
                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      : 'bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800'
                  }`}
                >
                  {isCurrent
                    ? `Current Plan (${plan.name})`
                    : isSelected
                    ? `Selected: ${plan.name}`
                    : `Select ${plan.name}`}
                </button>
              </div>
            </div>
          );
        })}
      </section>

      {/* Server-Verified Checkout Panel */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 pb-3.5">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-indigo-400 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                {subscription.onboardingPaid
                  ? 'Subscription Upgrade & Tier Switching'
                  : 'Initial Onboarding & Subscription Checkout'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Server-verified entitlement signing enforces tier permissions across AI, CRM sync, and Cloud storage.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-emerald-400 whitespace-nowrap">
            <ShieldCheck className="w-4 h-4" />
            HMAC-SHA256 Verified
          </div>
        </div>

        {!isSignedIn ? (
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-white">
                Sign in with Google to activate {targetPlan.name}
              </div>
              <p className="text-xs text-slate-400">
                Your verified Google account binds your signed subscription entitlement and isolates your business data.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Sign in with Google
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {isAdminUser || stripeStatus?.mode !== 'live' ? (
                <>
                  <div>
                    <label htmlFor="billing-name" className="block text-xs text-slate-400 mb-1.5">
                      Business / Cardholder Name
                    </label>
                    <input
                      id="billing-name"
                      type="text"
                      value={billingName}
                      onChange={(e) => setBillingName(e.target.value)}
                      placeholder="Alex Mercer / Front Range Auto"
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="billing-card4" className="block text-xs text-slate-400 mb-1.5">
                      Card Ending Digits (4 digits)
                    </label>
                    <input
                      id="billing-card4"
                      type="text"
                      maxLength={4}
                      value={cardLast4}
                      onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="4242"
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="sm:col-span-2 text-xs text-slate-400 leading-relaxed">
                    {subscription.onboardingPaid
                      ? 'Your $299 onboarding fee is already satisfied. Switching plans immediately re-issues your server entitlement token and updates database rules.'
                      : 'Completing checkout activates your verified account immediately and records your one-time $299 onboarding receipt.'}
                  </div>
                </>
              ) : (
                <div className="sm:col-span-2 text-xs text-slate-300 leading-relaxed bg-slate-950 border border-slate-800 rounded-lg p-3.5">
                  Payment details are entered securely on Stripe&apos;s hosted checkout page. Click{' '}
                  <strong className="text-white">Checkout with Stripe (Live)</strong> to subscribe to{' '}
                  <strong className="text-white">{targetPlan.name}</strong>
                  {subscription.onboardingPaid
                    ? ' (your one-time onboarding fee is already paid).'
                    : ` (+ $${ONBOARDING_FEE_USD} one-time onboarding).`}
                </div>
              )}

              {feedback && (
                <div
                  className={`sm:col-span-2 rounded-lg px-3.5 py-2.5 text-xs border ${
                    feedback.ok
                      ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                      : 'bg-rose-950/30 border-rose-500/30 text-rose-200'
                  }`}
                >
                  {feedback.message}
                </div>
              )}

              {stripeLink && (
                <div className="sm:col-span-2">
                  <a
                    href={stripeLink.url}
                    target="_top"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                  >
                    {stripeLink.label}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              {stripeStatus && (
                <div className="sm:col-span-2 bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      Stripe Billing:{' '}
                      <span className={stripeStatus.configured ? 'text-emerald-400' : 'text-amber-300'}>
                        {stripeStatus.configured
                          ? `Connected (${stripeStatus.mode === 'live' ? 'Live Mode' : 'Test Mode'})`
                          : 'Awaiting Secrets (Demo Checkout Active)'}
                      </span>
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        stripeStatus.webhookConfigured ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {stripeStatus.webhookConfigured ? 'Webhook Verified' : 'Webhook Secret Not Set'}
                    </span>
                  </div>
                  {!stripeStatus.configured && (
                    <p className="text-slate-400 leading-relaxed">
                      To enable real card charges, add{' '}
                      <span className="font-mono text-slate-200">STRIPE_SECRET_KEY</span> and{' '}
                      <span className="font-mono text-slate-200">STRIPE_WEBHOOK_SECRET</span> in Settings &gt; Secrets.
                      Until then, the preview checkout below activates verified demo entitlements.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="text-slate-400 shrink-0">Webhook URL:</span>
                    <code className="font-mono text-[11px] text-indigo-300 bg-slate-900 border border-slate-800 rounded px-2 py-1 break-all">
                      {stripeStatus.webhookUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyWebhook()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedWebhook ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">{targetPlan.name} Monthly Subscription</span>
                  <span className="font-mono text-slate-100 tabular-nums">
                    ${targetPlan.monthlyPriceUsd}.00
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Initial Onboarding Fee</span>
                  <span className="font-mono text-slate-100 tabular-nums">
                    {onboardingDueUsd === 0 ? '$0.00 (Paid)' : `$${onboardingDueUsd}.00`}
                  </span>
                </div>
                <div className="border-t border-slate-800 pt-2 flex items-center justify-between text-sm font-semibold">
                  <span className="text-white">Total Due Today</span>
                  <span className="font-mono text-indigo-300 tabular-nums">
                    ${totalDueTodayUsd}.00
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                {stripeStatus?.configured && onStartStripeCheckout && (
                  <button
                    type="button"
                    disabled={isStartingStripe || isSamePlan}
                    onClick={() => void handleStripeCheckout()}
                    className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isStartingStripe
                      ? 'Creating Stripe Checkout Session...'
                      : isSamePlan
                      ? `${targetPlan.name} Already Active`
                      : `Checkout with Stripe (${stripeStatus.mode === 'live' ? 'Live' : 'Test'})`}
                  </button>
                )}

                {stripeStatus?.configured && onOpenStripePortal && isActivePaid && (
                  <button
                    type="button"
                    disabled={isOpeningPortal}
                    onClick={() => void handleStripePortal()}
                    className="w-full py-2 px-4 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isOpeningPortal ? 'Opening Billing Portal...' : 'Manage in Stripe Billing Portal'}
                  </button>
                )}

                {(isAdminUser || !stripeStatus?.configured || stripeStatus.mode !== 'live') && (
                  <button
                    type="button"
                    disabled={isSubmitting || isSamePlan}
                    onClick={() => void handleConfirmCheckout()}
                    className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isSubmitting
                      ? 'Verifying & Signing Entitlement...'
                      : isSamePlan
                      ? `${targetPlan.name} Already Active`
                      : subscription.onboardingPaid
                      ? `Switch to ${targetPlan.name} (Demo · $${targetPlan.monthlyPriceUsd}/mo)`
                      : `Demo Activate ${targetPlan.name} ($${totalDueTodayUsd})`}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Feature Comparison Matrix */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-white">Tier Feature &amp; Enforcement Matrix</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Every limit below is verified by the backend entitlement engine and Cloud Firestore rules.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 bg-slate-950/60">
                <th className="py-3 px-4 font-medium">Capability</th>
                <th className="py-3 px-4 font-medium">Preview</th>
                <th className="py-3 px-4 font-medium">Small Business Pro ($99)</th>
                <th className="py-3 px-4 font-medium text-indigo-300">Growth ($249)</th>
                <th className="py-3 px-4 font-medium text-emerald-300">Concierge Pro ($499)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {PLAN_COMPARISON_ROWS.map((row) => (
                <tr key={row.feature} className="hover:bg-slate-800/25">
                  <td className="py-2.5 px-4 font-medium text-slate-200">{row.feature}</td>
                  <td className="py-2.5 px-4 text-slate-500">{row.preview}</td>
                  <td className="py-2.5 px-4 text-slate-300 tabular-nums">{row.starter}</td>
                  <td className="py-2.5 px-4 text-slate-100 tabular-nums">{row.growth}</td>
                  <td className="py-2.5 px-4 text-emerald-200 font-medium tabular-nums">{row.pro}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
