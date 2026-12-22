import { useMemo, useState } from 'react';
import { Download, Lock, PhoneCall, PhoneOff, Radio, RefreshCw, RotateCcw, Search, Sparkles } from 'lucide-react';
import { DripSchedulePreset, Lead, PaidTier } from '../types';
import { exportLeadsSummaryCsv } from '../utils/exportCsv';
import { formatTimerLabel, isDemo555Phone } from '../utils/frontDeskEngine';

type PipelineFilter = 'all' | 'silent' | 'hot' | 'human' | 'secured';

interface CommandCenterProps {
  leads: Lead[];
  autoResumeMinutes: number;
  statusBanner: string;
  isPreviewMode: boolean;
  allowQuoteRevival: boolean;
  liveTwilioPhone?: string;
  liveDripStatus?: { queuedCount: number; nextRunAtMs: number | null };
  useTrialTemplates?: boolean;
  dripPreset?: DripSchedulePreset;
  businessName?: string;
  onNotify?: (message: string) => void;
  onSimulateNonSmsCall: () => void;
  onSimulateRepeatCall: (leadId: string) => void;
  onAdvanceSilentDrips: () => void;
  onReviveDormantQuotes: () => void;
  onOpenThread: (leadId: string) => void;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

export function CommandCenter({
  leads,
  autoResumeMinutes,
  statusBanner,
  isPreviewMode,
  allowQuoteRevival,
  liveTwilioPhone,
  liveDripStatus,
  useTrialTemplates,
  dripPreset,
  businessName,
  onNotify,
  onSimulateNonSmsCall,
  onSimulateRepeatCall,
  onAdvanceSilentDrips,
  onReviveDormantQuotes,
  onOpenThread,
  onRequireUpgrade,
}: CommandCenterProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<PipelineFilter>('all');
  const [showDemoLeads, setShowDemoLeads] = useState(false);

  const demoCount = useMemo(
    () => leads.filter((l) => isDemo555Phone(l.phone)).length,
    [leads]
  );

  const shouldHideDemos = Boolean(liveTwilioPhone && !showDemoLeads);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((lead) => {
      if (shouldHideDemos && isDemo555Phone(lead.phone)) {
        return false;
      }
      if (filter === 'silent' && (!lead.stage.startsWith('silent_drip') || lead.secured || lead.optedOut)) {
        return false;
      }
      if (filter === 'hot' && !lead.hotLead) {
        return false;
      }
      if (filter === 'human' && !lead.humanLocked && !lead.nonSmsLine) {
        return false;
      }
      if (filter === 'secured' && !lead.secured) {
        return false;
      }
      if (!q) return true;
      return (
        lead.name.toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        lead.summary.toLowerCase().includes(q) ||
        lead.stageLabel.toLowerCase().includes(q)
      );
    });
  }, [leads, searchQuery, filter, shouldHideDemos]);

  const filterOptions: Array<{ id: PipelineFilter; label: string }> = [
    { id: 'all', label: 'All Leads' },
    { id: 'silent', label: 'Silent Drip' },
    { id: 'hot', label: 'Hot Leads' },
    { id: 'human', label: 'Needs Staff' },
    { id: 'secured', label: 'Secured' },
  ];

  const nextDripLabel = useMemo(() => {
    if (!liveDripStatus?.nextRunAtMs) return null;
    const diffSec = Math.max(0, Math.round((liveDripStatus.nextRunAtMs - Date.now()) / 1000));
    if (diffSec < 60) return `next in ${diffSec}s`;
    if (diffSec < 3600) return `next in ${Math.round(diffSec / 60)}m`;
    return `next in ${Math.round(diffSec / 3600)}h`;
  }, [liveDripStatus]);

  return (
    <div className="space-y-5">
      {liveTwilioPhone && (
        <div className="bg-slate-900/90 border border-emerald-500/25 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
              <Radio className="w-3.5 h-3.5" />
              Live SMS Recovery Connected
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="font-mono text-slate-200">{liveTwilioPhone}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              {useTrialTemplates ? 'Trial Template Mode' : 'Custom SMS Mode'}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              Auto-Drip: {dripPreset === 'test_fast' ? 'Fast Test (1m/2m)' : 'Production (15m/24h)'}
            </span>
          </div>
          <div className="flex items-center gap-3 font-mono text-slate-300 tabular-nums">
            <span>
              {liveDripStatus?.queuedCount
                ? `${liveDripStatus.queuedCount} queued${nextDripLabel ? ` (${nextDripLabel})` : ''}`
                : '0 real numbers queued'}
            </span>
            {demoCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDemoLeads((prev) => !prev)}
                className="font-sans text-[11px] font-medium px-2.5 py-1 rounded-md bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-700 cursor-pointer"
              >
                {showDemoLeads ? `Hide ${demoCount} Demo Leads` : `Show ${demoCount} Demo Leads`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Action & Simulation Toolbar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (isPreviewMode) {
                onRequireUpgrade('Sign in and complete the $299 onboarding checkout to simulate missed calls.', 'starter');
                return;
              }
              onSimulateNonSmsCall();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-amber-200 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPreviewMode ? <Lock className="w-3.5 h-3.5" /> : <PhoneOff className="w-3.5 h-3.5" />}
            + Non-SMS Call
          </button>

          <button
            type="button"
            onClick={() => {
              if (isPreviewMode) {
                onRequireUpgrade('Sign in and complete the $299 onboarding checkout to run silent drips.', 'starter');
                return;
              }
              onAdvanceSilentDrips();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPreviewMode ? <Lock className="w-3.5 h-3.5" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Advance Drip ($0)
          </button>

          <button
            type="button"
            onClick={() => {
              if (isPreviewMode || !allowQuoteRevival) {
                onRequireUpgrade(
                  'Dormant Quote Revival unlocks on Growth ($249/mo) or Concierge Pro ($499/mo).',
                  'growth'
                );
                return;
              }
              onReviveDormantQuotes();
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isPreviewMode || !allowQuoteRevival
                ? 'bg-slate-950 border border-slate-800 text-slate-300 hover:bg-slate-800'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {isPreviewMode || !allowQuoteRevival ? (
              <Lock className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {allowQuoteRevival ? 'Revive Quotes' : 'Revive Quotes · Growth'}
          </button>

          <button
            type="button"
            disabled={filteredLeads.length === 0}
            onClick={() => {
              const count = exportLeadsSummaryCsv(filteredLeads, businessName || 'replyflow');
              onNotify?.(`Exported ${count} lead${count === 1 ? '' : 's'} to CSV`);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 disabled:opacity-40 text-slate-200 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, phone, stage..."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === opt.id
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pipeline List */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Active Recovery &amp; Follow-Up Pipeline</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Tracks missed calls, 15-minute duplicate call cooldowns, Non-SMS line callbacks, $0 silent drips, and dormant quote revivals.
            </p>
          </div>
          <span className="text-xs font-medium text-emerald-400 whitespace-nowrap shrink-0">
            {statusBanner}
          </span>
        </div>

        {filteredLeads.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-400">
              {shouldHideDemos && demoCount > 0
                ? `No live leads yet. ${demoCount} sample 555 demo leads are hidden automatically while Twilio is attached.`
                : 'No leads match the current search or filter.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {shouldHideDemos && demoCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDemoLeads(true)}
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
                >
                  Show {demoCount} Demo Leads
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilter('all');
                }}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredLeads.map((lead) => {
              const statusText = lead.optedOut
                ? 'Opted Out (STOP)'
                : lead.secured
                ? 'Booked / Secured'
                : lead.humanLocked
                ? `Human In Control (${formatTimerLabel(autoResumeMinutes)})`
                : lead.stageLabel;

              const statusColor = lead.optedOut
                ? 'text-slate-400'
                : lead.secured
                ? 'text-emerald-400'
                : lead.humanLocked
                ? 'text-rose-400'
                : 'text-amber-300';

              return (
                <div
                  key={lead.id}
                  className="px-5 py-4 hover:bg-slate-800/30 transition-colors flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                      <span className="font-semibold text-white">{lead.name}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="font-mono text-xs text-slate-400 tabular-nums">{lead.phone}</span>
                      {lead.missedCount > 1 && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="font-mono text-xs text-slate-300 tabular-nums">
                            {lead.missedCount} calls grouped
                          </span>
                        </>
                      )}
                      {lead.nonSmsLine && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-xs font-medium text-purple-300">Non-SMS Line</span>
                        </>
                      )}
                      {lead.hotLead && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-xs font-semibold text-orange-300">Hot Lead</span>
                        </>
                      )}
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className={`text-xs font-medium ${statusColor}`}>{statusText}</span>
                      {lead.lastCrmSyncStatus && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span
                            className={`text-xs font-medium ${
                              lead.lastCrmSyncStatus === 'synced' ? 'text-indigo-300' : 'text-rose-400'
                            }`}
                          >
                            {lead.lastCrmSyncStatus === 'synced' ? 'CRM Synced' : 'CRM Sync Error'}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 truncate">{lead.summary}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (isPreviewMode) {
                          onRequireUpgrade('Complete onboarding checkout to test live repeat-call grouping.', 'starter');
                          return;
                        }
                        onSimulateRepeatCall(lead.id);
                      }}
                      title="Test 15-minute duplicate call cooldown"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Repeat Call
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenThread(lead.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <PhoneCall className="w-3 h-3" />
                      Open Thread
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
