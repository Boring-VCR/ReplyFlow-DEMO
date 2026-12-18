import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpRight, Calendar, Clock, Lock, RotateCcw, Send } from 'lucide-react';
import { BusinessConfig, EngineMode, PaidTier, SimState } from '../types';

interface SmsSimulatorProps {
  config: BusinessConfig;
  simState: SimState;
  afterHoursMode: boolean;
  engineMode: EngineMode;
  aiAvailable: boolean;
  isSending: boolean;
  apiError: string | null;
  isPreviewMode: boolean;
  allowGeminiAi: boolean;
  allowCalendarSync: boolean;
  onChangeEngineMode: (mode: EngineMode) => void;
  onToggleClockMode: () => void;
  onResetThread: () => void;
  onSendMessage: (text: string) => void;
  onPushToInbox: () => void;
  onOpenCalendarBooking: () => void;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

export function SmsSimulator({
  config,
  simState,
  afterHoursMode,
  engineMode,
  aiAvailable,
  isSending,
  apiError,
  isPreviewMode,
  allowGeminiAi,
  allowCalendarSync,
  onChangeEngineMode,
  onToggleClockMode,
  onResetThread,
  onSendMessage,
  onPushToInbox,
  onOpenCalendarBooking,
  onRequireUpgrade,
}: SmsSimulatorProps) {
  const [input, setInput] = useState('');
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [simState.messages.length, isSending]);

  const handleSubmit = () => {
    if (isPreviewMode) {
      onRequireUpgrade('Sign in and complete the $299 onboarding checkout to run the live SMS simulator.', 'starter');
      return;
    }
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    setInput('');
    onSendMessage(trimmed);
  };

  const urgencyClass =
    simState.urgencyLevel === 'Critical Safety'
      ? 'text-rose-300'
      : simState.urgencyLevel === 'Priority'
      ? 'text-amber-300'
      : simState.urgencyLevel === 'Closed / Opted Out'
      ? 'text-slate-400'
      : 'text-emerald-300';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* SMS Thread Panel */}
      <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div>
            <h2 className="text-base font-semibold text-white">Customer SMS Recovery Simulator</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Domain-locked front-desk agent grounded in your Business Setup &amp; Front-Desk Brain.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  if (isPreviewMode || !allowGeminiAi) {
                    onRequireUpgrade(
                      'Gemini AI Front-Desk Concierge requires Growth ($249/mo) or Concierge Pro ($499/mo).',
                      'growth'
                    );
                    return;
                  }
                  onChangeEngineMode('ai');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  engineMode === 'ai' && allowGeminiAi
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {!allowGeminiAi && <Lock className="w-3 h-3 text-amber-400" />}
                {allowGeminiAi ? 'Gemini AI' : 'Gemini AI · Growth'}
              </button>
              <button
                type="button"
                onClick={() => onChangeEngineMode('rules')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  engineMode === 'rules' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Rule Engine
              </button>
            </div>

            <button
              type="button"
              onClick={onToggleClockMode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 border border-slate-800 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              {afterHoursMode ? 'Clock: After-Hours' : 'Clock: Business Hours'}
            </button>

            <button
              type="button"
              onClick={onResetThread}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 border border-slate-800 text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Thread
            </button>
          </div>
        </div>

        <div
          ref={feedRef}
          className="bg-slate-950 border border-slate-800 rounded-xl p-4 h-96 overflow-y-auto space-y-3"
        >
          {simState.messages.map((m, idx) => {
            const isCustomer = m.sender === 'customer';
            return (
              <div
                key={idx}
                className={`p-3.5 rounded-xl text-sm ${
                  isCustomer
                    ? 'bg-slate-800 text-white ml-10'
                    : 'bg-indigo-950/50 border border-indigo-500/30 text-indigo-100 mr-10'
                }`}
              >
                <div className="text-xs font-medium text-slate-400 mb-1">
                  {isCustomer ? 'Customer' : `${m.sender} (Front Desk)`}
                </div>
                <div className="leading-relaxed">{m.text}</div>
              </div>
            );
          })}
          {isSending && (
            <div className="p-3.5 rounded-xl text-sm bg-indigo-950/30 border border-indigo-500/20 text-indigo-200 mr-10">
              <div className="text-xs text-slate-400 mb-1">{config.personaName} (Front Desk)</div>
              <div className="text-xs text-slate-300">Drafting SMS reply...</div>
            </div>
          )}
        </div>

        {apiError && (
          <div className="flex items-start gap-2.5 text-xs bg-rose-950/40 border border-rose-500/30 text-rose-200 rounded-lg p-3">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Gemini API Notice:</span> {apiError}
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSubmit();
            }}
            placeholder="Text as customer (try any curveball)..."
            className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            disabled={isSending}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Send SMS
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {config.quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={isSending}
              onClick={() => {
                if (isPreviewMode) {
                  onRequireUpgrade('Sign in and complete the $299 onboarding checkout to run SMS test prompts.', 'starter');
                  return;
                }
                onSendMessage(prompt);
              }}
              className="text-xs bg-slate-950 hover:bg-slate-800 text-slate-200 px-3 py-1.5 rounded-lg border border-slate-800 transition-colors cursor-pointer text-left"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>

      {/* Concierge Routing & Documentation Panel */}
      <aside className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-white">Concierge Routing &amp; Intake Record</h3>
            <span className="text-xs font-medium text-indigo-300 whitespace-nowrap">
              {engineMode === 'ai'
                ? aiAvailable
                  ? 'Gemini AI · Ready'
                  : 'Gemini AI · Key Needed'
                : 'Rule Engine'}
            </span>
          </div>

          <dl className="divide-y divide-slate-800/80 text-xs">
            <div className="py-2 flex items-start justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Routing Destination</dt>
              <dd className="font-semibold text-indigo-300 text-right">{simState.routingDestination}</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-400">Urgency / Handoff</dt>
              <dd className={`font-semibold ${urgencyClass}`}>
                {simState.urgencyLevel}
                {simState.hotLead ? ' · Hot Lead' : ''}
              </dd>
            </div>
            <div className="py-2 flex items-start justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Policy Applied</dt>
              <dd className="font-medium text-slate-100 text-right">
                {simState.policyMatched || 'Awaiting inquiry'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-400">Guest Name</dt>
              <dd className="font-medium text-slate-100 text-right">
                {simState.customerName || 'Not shared yet'}
              </dd>
            </div>
            <div className="py-2 flex items-start justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Topic / Issue</dt>
              <dd className="font-medium text-slate-100 text-right">{simState.issue || 'Pending'}</dd>
            </div>
            <div className="py-2 flex items-start justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Vehicle / Property</dt>
              <dd className="font-medium text-slate-100 text-right">
                {simState.detail || 'Not specified'}
              </dd>
            </div>
            <div className="py-2 flex items-start justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Location / Address</dt>
              <dd className="font-medium text-slate-100 text-right">
                {simState.serviceAddress || 'Not specified'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-400">Insurance / Warranty</dt>
              <dd className="font-medium text-slate-100 text-right">
                {simState.insuranceOrWarranty || 'None noted'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-400">Time Preference</dt>
              <dd className="font-medium text-slate-100 text-right">{simState.timePref || 'None yet'}</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-400">Callback Line</dt>
              <dd className="font-mono text-slate-100 tabular-nums">
                {simState.callbackPhone || 'Primary'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-400">Escalated / Secured</dt>
              <dd className="font-medium text-slate-100">
                <span className={simState.escalated ? 'text-amber-300' : 'text-slate-400'}>
                  {simState.escalated ? 'Escalated' : 'AI Active'}
                </span>
                <span className="text-slate-600 mx-1.5" aria-hidden="true">·</span>
                <span className={simState.secured ? 'text-emerald-400' : 'text-slate-400'}>
                  {simState.secured ? 'Slot Secured' : 'Unbooked'}
                </span>
              </dd>
            </div>
          </dl>

          {/* Documented Intake Log */}
          <div className="border-t border-slate-800 pt-3 space-y-2">
            <div className="text-xs font-semibold text-slate-300">Documented Handoff Log</div>
            {simState.documentedNotes.length === 0 ? (
              <p className="text-xs text-slate-500">
                Important facts, policies referenced, and routing decisions will be documented here as the thread progresses.
              </p>
            ) : (
              <ul className="space-y-1.5 text-xs text-slate-300 max-h-36 overflow-y-auto pr-1">
                {simState.documentedNotes.map((note, idx) => (
                  <li key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="text-indigo-400 font-mono shrink-0">{idx + 1}.</span>
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="border-t border-slate-800 pt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-400">
            {simState.optedOut ? 'TCPA Opted Out' : `Turns logged: ${simState.turnCount}`}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (isPreviewMode || !allowCalendarSync) {
                  onRequireUpgrade(
                    'Google Calendar live event booking requires Growth ($249/mo) or Concierge Pro ($499/mo).',
                    'growth'
                  );
                  return;
                }
                onOpenCalendarBooking();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-emerald-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {!allowCalendarSync ? (
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Calendar className="w-3.5 h-3.5" />
              )}
              {allowCalendarSync ? 'Book on Calendar' : 'Calendar · Growth'}
            </button>
            <button
              type="button"
              disabled={simState.turnCount === 0}
              onClick={onPushToInbox}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Log Brief to Shared Inbox
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
