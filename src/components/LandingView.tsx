import { ArrowRight, Check, LogIn } from 'lucide-react';
import {
  ONBOARDING_FEE_USD,
  PLAN_COMPARISON_ROWS,
  PLAN_LIST,
} from '../data/plans';
import { PaidTier } from '../types';

interface LandingViewProps {
  onGoogleSignIn: () => Promise<void>;
  onExploreSample: () => void;
  onSelectPlanAndSignIn: (tier: PaidTier) => Promise<void>;
  authError: string | null;
}

const WORKFLOW_STEPS = [
  {
    index: '01.',
    title: 'Instant missed-call text-back',
    body: 'The moment a call goes unanswered, ReplyFlow replies from your dedicated local number with a polite, industry-trained greeting and opt-out compliance.',
  },
  {
    index: '02.',
    title: 'Silent-lead drips & quote revival',
    body: 'If a caller goes quiet or an estimate sits unbooked, scheduled follow-ups nudge them back to reply without spending front-desk hours dialing voicemails.',
  },
  {
    index: '03.',
    title: 'Shared inbox, Calendar & CRM sync',
    body: 'Staff can take over any thread with an auto-resume timer, push confirmed bookings straight to Google Calendar, and sync leads into your shop CRM.',
  },
];

const SAMPLE_MESSAGES = [
  {
    sender: 'Caller',
    time: '6:14 PM',
    text: 'Hey I just called about brake pads grinding on my 2021 Subaru Outback. Are you open tomorrow?',
    align: 'left' as const,
  },
  {
    sender: 'Maya · Front Desk',
    time: '6:14 PM',
    text: 'Sorry we missed your call! We open tomorrow at 8:00 AM and can get your Outback in for a brake inspection at 9:00 AM or 11:00 AM. Which works best?',
    align: 'right' as const,
  },
  {
    sender: 'Caller',
    time: '6:16 PM',
    text: '9:00 AM works great.',
    align: 'left' as const,
  },
  {
    sender: 'Maya · Front Desk',
    time: '6:16 PM',
    text: 'Locked in for tomorrow at 9:00 AM. We have added your brake note for the advisor and synced your appointment to the calendar.',
    align: 'right' as const,
  },
];

export function LandingView({
  onGoogleSignIn,
  onExploreSample,
  onSelectPlanAndSignIn,
  authError,
}: LandingViewProps) {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Navigation */}
      <header className="border-b border-slate-800/80 bg-slate-950/95 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <a
            href="#top"
            className="text-base font-bold tracking-tight text-white whitespace-nowrap"
          >
            ReplyFlow
          </a>

          <nav
            aria-label="Landing Navigation"
            className="hidden md:flex items-center gap-7 text-sm text-slate-300"
          >
            <a href="#how-it-works" className="hover:text-white transition-colors hover:underline underline-offset-4">
              How it works
            </a>
            <a href="#pricing" className="hover:text-white transition-colors hover:underline underline-offset-4">
              Pricing
            </a>
            <a href="#compare" className="hover:text-white transition-colors hover:underline underline-offset-4">
              Compare tiers
            </a>
          </nav>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={onExploreSample}
              className="hidden sm:inline-flex text-sm font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              Explore sample
            </button>
            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Sign in with Google
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-6 pt-16 pb-20 lg:pt-24 lg:pb-28 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-7">
            <p className="text-xs font-medium tracking-wide text-indigo-300">
              Auto repair · Roofing · HVAC · Med spa · Dental
            </p>

            <h1
              className="text-4xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-tight text-white leading-[1.08] max-w-2xl"
              style={{ textWrap: 'balance' }}
            >
              Turn every missed call into a booked job before they call the next shop.
            </h1>

            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              ReplyFlow texts callers back within seconds, follows up with silent leads and unbooked quotes automatically, and puts every live conversation in one shared team inbox.
            </p>

            {authError && (
              <p className="text-sm text-rose-300">{authError}</p>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => void onGoogleSignIn()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
              >
                Get started with Google
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onExploreSample}
                className="px-5 py-3 rounded-lg text-sm font-medium text-slate-200 hover:text-white border border-slate-800 hover:bg-slate-900 transition-colors cursor-pointer"
              >
                Explore sample dashboard
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Plans start at $99/mo + ${ONBOARDING_FEE_USD} one-time onboarding · Cancel anytime through Stripe.
            </p>
          </div>

          {/* Right focal visual: Clean SMS Recovery Transcript */}
          <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5">
            <div className="border-b border-slate-800 pb-3.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-white">After-hours recovery example</span>
              <span className="text-slate-400 font-mono tabular-nums">6:14 PM</span>
            </div>

            <div className="space-y-3.5">
              {SAMPLE_MESSAGES.map((msg, idx) => (
                <div
                  key={idx}
                  className={msg.align === 'right' ? 'pl-6' : 'pr-6'}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 mb-1">
                    <span>{msg.sender}</span>
                    <span className="font-mono tabular-nums">{msg.time}</span>
                  </div>
                  <div
                    className={`rounded-lg px-3.5 py-2.5 text-sm leading-relaxed ${
                      msg.align === 'right'
                        ? 'bg-indigo-950/60 border border-indigo-500/25 text-indigo-100'
                        : 'bg-slate-800/80 text-slate-100'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="border-t border-slate-800/80 bg-slate-900/35">
          <div className="max-w-6xl mx-auto px-6 py-20 space-y-12">
            <div className="max-w-2xl space-y-3">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                How ReplyFlow recovers lost revenue
              </h2>
              <p className="text-base text-slate-400 leading-relaxed">
                Built for busy front desks where missed calls happen during drop-offs, jobs in progress, and after closing time.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
              {WORKFLOW_STEPS.map((item) => (
                <div key={item.index} className="space-y-3 border-t border-slate-800 pt-5">
                  <div className="font-mono text-sm text-indigo-300 tabular-nums">
                    {item.index}
                  </div>
                  <h3 className="text-lg font-semibold text-white">{item.title}</h3>
                  <p className="text-sm text-slate-400 leading-relaxed">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing Tiers */}
        <section id="pricing" className="border-t border-slate-800/80">
          <div className="max-w-6xl mx-auto px-6 py-20 space-y-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-xl space-y-2.5">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                  Straightforward pricing for every stage
                </h2>
                <p className="text-base text-slate-400 leading-relaxed">
                  Every paid plan includes a one-time <span className="font-mono text-slate-200 tabular-nums">${ONBOARDING_FEE_USD}</span> onboarding setup. Upgrade, downgrade, or cancel anytime through Stripe.
                </p>
              </div>
              <button
                type="button"
                onClick={onExploreSample}
                className="text-sm font-medium text-indigo-300 hover:text-indigo-200 underline underline-offset-4 whitespace-nowrap cursor-pointer self-start md:self-auto"
              >
                Preview the dashboard first
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
              {PLAN_LIST.map((plan) => (
                <div
                  key={plan.id}
                  className={`rounded-xl p-6 flex flex-col justify-between border bg-slate-900 ${
                    plan.recommended ? 'border-indigo-500' : 'border-slate-800'
                  }`}
                >
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="text-slate-400">{plan.audience}</span>
                        {plan.recommended && (
                          <span className="font-semibold text-indigo-300">Recommended</span>
                        )}
                      </div>
                      <h3 className="text-xl font-bold text-white">{plan.name}</h3>
                    </div>

                    <div className="border-y border-slate-800 py-4 flex items-baseline justify-between gap-2">
                      <div>
                        <span className="font-mono text-3xl font-bold text-white tabular-nums">
                          ${plan.monthlyPriceUsd}
                        </span>
                        <span className="text-sm text-slate-400"> / mo</span>
                      </div>
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        + ${ONBOARDING_FEE_USD} once
                      </span>
                    </div>

                    <ul className="space-y-2.5 text-sm text-slate-300">
                      {plan.highlights.map((bullet) => (
                        <li key={bullet} className="flex items-start gap-2.5 leading-snug">
                          <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-7">
                    <button
                      type="button"
                      onClick={() => void onSelectPlanAndSignIn(plan.id)}
                      className={`w-full py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                        plan.recommended
                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          : 'bg-slate-950 hover:bg-slate-800 text-slate-100 border border-slate-800'
                      }`}
                    >
                      Choose {plan.name}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Full Feature Comparison Chart */}
        <section id="compare" className="border-t border-slate-800/80 bg-slate-900/35">
          <div className="max-w-6xl mx-auto px-6 py-20 space-y-8">
            <div className="space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-white">
                Compare what is included in each tier
              </h2>
              <p className="text-sm text-slate-400">
                Every capability below is automatically unlocked for your account once checkout is completed.
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 bg-slate-950/60 text-xs">
                      <th className="py-3.5 px-5 font-medium">Capability</th>
                      <th className="py-3.5 px-4 font-medium">Preview</th>
                      <th className="py-3.5 px-4 font-medium">Small Business Pro ($99)</th>
                      <th className="py-3.5 px-4 font-medium text-indigo-300">Growth ($249)</th>
                      <th className="py-3.5 px-5 font-medium text-emerald-300">Concierge Pro ($499)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 text-xs sm:text-sm">
                    {PLAN_COMPARISON_ROWS.map((row) => (
                      <tr key={row.feature} className="hover:bg-slate-800/20">
                        <td className="py-3 px-5 font-medium text-slate-200">{row.feature}</td>
                        <td className="py-3 px-4 text-slate-500">{row.preview}</td>
                        <td className="py-3 px-4 text-slate-300 tabular-nums">{row.starter}</td>
                        <td className="py-3 px-4 text-slate-100 tabular-nums">{row.growth}</td>
                        <td className="py-3 px-5 text-emerald-200 font-medium tabular-nums">{row.pro}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/80">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-400">
          <span>ReplyFlow · Missed-Call &amp; Silent-Lead Revenue Recovery</span>
          <div className="flex items-center gap-5">
            <a href="#pricing" className="hover:text-white transition-colors">
              Pricing
            </a>
            <button
              type="button"
              onClick={onExploreSample}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Sample dashboard
            </button>
            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Sign in
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
