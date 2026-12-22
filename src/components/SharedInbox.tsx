import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Calendar,
  Download,
  ExternalLink,
  Link2,
  Lock,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { TWILIO_TRIAL_SMS_TEMPLATES } from '../data/presets';
import { CrmProvider, Lead, PaidTier } from '../types';
import { exportTranscriptCsv } from '../utils/exportCsv';
import { formatTimerLabel, isDemo555Phone } from '../utils/frontDeskEngine';

interface QuickReplyItem {
  id: string;
  label: string;
  text: string;
}

type InboxFilter = 'all' | 'live' | 'demo' | 'needs_staff' | 'opted_out';

interface SharedInboxProps {
  leads: Lead[];
  activeInboxId: string;
  autoResumeMinutes: number;
  crmProvider: CrmProvider;
  twilioPhone?: string;
  tenDlcStatus?: string;
  businessKey?: string;
  businessName?: string;
  hoursLabel?: string;
  address?: string;
  isPreviewMode: boolean;
  allowCrmPush: boolean;
  allowCalendarSync: boolean;
  onNotify?: (message: string) => void;
  onSelectThread: (leadId: string) => void;
  onToggleHumanControl: (leadId: string, handoffNote: string) => void;
  onChangeAutoResume: (minutes: number) => void;
  onSendAdvisorReply: (
    leadId: string,
    text: string,
    sendLiveSms?: boolean,
    trialTemplate?: string
  ) => void;
  onStartNewSmsThread?: (payload: {
    phone: string;
    name: string;
    message: string;
    sendLiveSms: boolean;
    trialTemplate?: string;
  }) => Promise<void> | void;
  onDeleteLead?: (leadId: string) => void;
  onPushLeadToCrm: (lead: Lead) => Promise<void> | void;
  onBookLeadOnCalendar: (lead: Lead) => void;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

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

export function SharedInbox({
  leads,
  activeInboxId,
  autoResumeMinutes,
  crmProvider,
  twilioPhone,
  tenDlcStatus,
  businessKey,
  businessName,
  hoursLabel,
  address,
  isPreviewMode,
  allowCrmPush,
  allowCalendarSync,
  onNotify,
  onSelectThread,
  onToggleHumanControl,
  onChangeAutoResume,
  onSendAdvisorReply,
  onStartNewSmsThread,
  onDeleteLead,
  onPushLeadToCrm,
  onBookLeadOnCalendar,
  onRequireUpgrade,
}: SharedInboxProps) {
  const [handoffNote, setHandoffNote] = useState('');
  const [staffReply, setStaffReply] = useState('');
  const [sendViaTwilio, setSendViaTwilio] = useState(true);
  const [trialTemplate, setTrialTemplate] = useState(
    tenDlcStatus === 'verified' ? '' : 'sms_customer_support'
  );
  const [isSyncingCrm, setIsSyncingCrm] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<InboxFilter>(() => (twilioPhone ? 'live' : 'all'));
  const [hasSetFilterManually, setHasSetFilterManually] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [showNewSmsForm, setShowNewSmsForm] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [newSendLive, setNewSendLive] = useState(Boolean(twilioPhone));
  const [newTemplate, setNewTemplate] = useState(
    tenDlcStatus === 'verified' ? '' : 'sms_customer_support'
  );
  const [newSmsError, setNewSmsError] = useState<string | null>(null);
  const [isCreatingSms, setIsCreatingSms] = useState(false);

  useEffect(() => {
    if (!hasSetFilterManually) {
      setFilter(twilioPhone ? 'live' : 'all');
    }
  }, [twilioPhone, hasSetFilterManually]);

  useEffect(() => {
    setNewSendLive(Boolean(twilioPhone));
  }, [twilioPhone]);

  const counts = useMemo(() => {
    let live = 0;
    let demo = 0;
    let needsStaff = 0;
    let optedOut = 0;
    for (const l of leads) {
      const isDemo = isDemo555Phone(l.phone);
      if (isDemo) demo += 1;
      else live += 1;
      if (l.humanLocked || l.nonSmsLine || l.hotLead) needsStaff += 1;
      if (l.optedOut) optedOut += 1;
    }
    return { all: leads.length, live, demo, needsStaff, optedOut };
  }, [leads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((lead) => {
      const isDemo = isDemo555Phone(lead.phone);
      if (filter === 'live' && isDemo) return false;
      if (filter === 'demo' && !isDemo) return false;
      if (filter === 'needs_staff' && !lead.humanLocked && !lead.nonSmsLine && !lead.hotLead) {
        return false;
      }
      if (filter === 'opted_out' && !lead.optedOut) return false;
      if (!q) return true;
      const inMessages = lead.messages.some((m) => m.text.toLowerCase().includes(q));
      return (
        lead.name.toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        lead.summary.toLowerCase().includes(q) ||
        lead.stageLabel.toLowerCase().includes(q) ||
        inMessages
      );
    });
  }, [leads, filter, searchQuery]);

  const activeLead =
    filteredLeads.find((l) => l.id === activeInboxId) ||
    filteredLeads[0] ||
    (filter === 'all' ? leads.find((l) => l.id === activeInboxId) || leads[0] : null) ||
    null;

  const isSample555Phone = activeLead ? isDemo555Phone(activeLead.phone) : false;

  const defaultQuickReplies = useMemo<QuickReplyItem[]>(
    () => [
      {
        id: 'default-hours',
        label: 'Hours & Address',
        text: `Hi! ${businessName || 'Our team'} is located at ${
          address || 'our main office'
        }. Hours: ${hoursLabel || 'Mon-Fri 8 AM - 5 PM'}. Let us know how we can help!`,
      },
      {
        id: 'default-tomorrow',
        label: 'Confirm Tomorrow 10 AM',
        text: 'We have tomorrow at 10:00 AM open for you. Reply YES to lock that window in!',
      },
      {
        id: 'default-estimate',
        label: 'Estimate Follow-Up',
        text: 'Just checking in on your estimate. Happy to answer any questions or get you on the schedule whenever you are ready.',
      },
      {
        id: 'default-call',
        label: 'Please Call Us',
        text: 'For the quickest update on your request, feel free to give our front desk a quick call whenever you have a moment.',
      },
    ],
    [businessName, address, hoursLabel]
  );

  const storageKey = `replyflow_quick_replies_v1_${businessKey || 'default'}`;
  const [customQuickReplies, setCustomQuickReplies] = useState<QuickReplyItem[] | null>(null);
  const [showTemplateEditor, setShowTemplateEditor] = useState(false);
  const [newTplLabel, setNewTplLabel] = useState('');
  const [newTplText, setNewTplText] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as QuickReplyItem[];
        if (Array.isArray(parsed)) {
          setCustomQuickReplies(parsed);
          return;
        }
      }
    } catch {
      // Ignore storage error
    }
    setCustomQuickReplies(null);
  }, [storageKey]);

  const quickReplies = customQuickReplies ?? defaultQuickReplies;

  const saveQuickReplies = (next: QuickReplyItem[] | null) => {
    setCustomQuickReplies(next);
    try {
      if (next === null) {
        localStorage.removeItem(storageKey);
      } else {
        localStorage.setItem(storageKey, JSON.stringify(next));
      }
    } catch {
      // Ignore storage error
    }
  };

  const handleAddQuickReply = () => {
    const label = newTplLabel.trim();
    const text = newTplText.trim();
    if (!label || !text) return;
    const next: QuickReplyItem[] = [
      ...quickReplies,
      { id: `qr-${Date.now()}`, label: label.slice(0, 40), text: text.slice(0, 500) },
    ];
    saveQuickReplies(next);
    setNewTplLabel('');
    setNewTplText('');
    onNotify?.(`Saved quick-reply template "${label}" for ${businessName || 'this business'}`);
  };

  const handleRemoveQuickReply = (id: string) => {
    const next = quickReplies.filter((item) => item.id !== id);
    saveQuickReplies(next);
  };

  const handleResetQuickReplies = () => {
    saveQuickReplies(null);
    onNotify?.('Reset quick-reply templates to defaults');
  };

  const handleStaffSend = () => {
    if (isPreviewMode) {
      onRequireUpgrade('Complete sign-in and $299 onboarding to send live staff replies.', 'starter');
      return;
    }
    if (!activeLead || !staffReply.trim()) return;
    const shouldDispatchTwilio = Boolean(
      twilioPhone && sendViaTwilio && !isSample555Phone && !activeLead.optedOut
    );
    onSendAdvisorReply(
      activeLead.id,
      staffReply.trim(),
      shouldDispatchTwilio,
      shouldDispatchTwilio && trialTemplate ? trialTemplate : undefined
    );
    setStaffReply('');
  };

  const handlePushCrm = async () => {
    if (isPreviewMode || !allowCrmPush) {
      onRequireUpgrade(
        'Manual CRM sync requires Growth ($249/mo) or Concierge Pro ($499/mo).',
        'growth'
      );
      return;
    }
    if (!activeLead || crmProvider === 'none') return;
    setIsSyncingCrm(true);
    try {
      await onPushLeadToCrm(activeLead);
    } finally {
      setIsSyncingCrm(false);
    }
  };

  const handleCreateNewSms = async () => {
    if (!onStartNewSmsThread) return;
    if (isPreviewMode) {
      onRequireUpgrade('Sign in and complete $299 onboarding to start new SMS threads.', 'starter');
      return;
    }
    setNewSmsError(null);
    const digits = newPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      setNewSmsError('Enter a valid 10-digit US or E.164 phone number.');
      return;
    }
    const trimmedMsg = newMessage.trim();
    if (!trimmedMsg && !(newSendLive && newTemplate)) {
      setNewSmsError('Enter an initial message or choose a Twilio Trial template.');
      return;
    }
    const e164 =
      newPhone.trim().startsWith('+')
        ? `+${digits}`
        : digits.length === 10
        ? `+1${digits}`
        : `+${digits}`;
    setIsCreatingSms(true);
    try {
      await onStartNewSmsThread({
        phone: e164,
        name: newName.trim() || e164,
        message: trimmedMsg || newTemplate,
        sendLiveSms: Boolean(twilioPhone && newSendLive && !isDemo555Phone(e164)),
        trialTemplate:
          twilioPhone && newSendLive && !isDemo555Phone(e164) && newTemplate
            ? newTemplate
            : undefined,
      });
      setNewPhone('');
      setNewName('');
      setNewMessage('');
      setShowNewSmsForm(false);
      setHasSetFilterManually(true);
      setFilter(isDemo555Phone(e164) ? 'demo' : 'live');
    } finally {
      setIsCreatingSms(false);
    }
  };

  const filterTabs: Array<{ id: InboxFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'live', label: 'Live', count: counts.live },
    { id: 'demo', label: 'Demo', count: counts.demo },
    { id: 'needs_staff', label: 'Needs Staff', count: counts.needsStaff },
    { id: 'opted_out', label: 'Opted Out', count: counts.optedOut },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Thread List */}
      <aside className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Conversation Threads</h2>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {filteredLeads.length} shown · {counts.live} live · {counts.demo} demo
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {filteredLeads.length > 0 && (
                <button
                  type="button"
                  title="Export filtered conversations to CSV"
                  onClick={() => {
                    const count = exportTranscriptCsv(
                      filteredLeads,
                      businessName || 'replyflow',
                      'inbox-transcripts'
                    );
                    onNotify?.(`Exported ${count} messages to CSV`);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
              )}
              {onStartNewSmsThread && (
                <button
                  type="button"
                  onClick={() => {
                    setNewSmsError(null);
                    setShowNewSmsForm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {showNewSmsForm ? <X className="w-3.5 h-3.5" /> : <MessageSquarePlus className="w-3.5 h-3.5" />}
                  {showNewSmsForm ? 'Close' : '+ New SMS'}
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, phone, or message..."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setHasSetFilterManually(true);
                  setFilter(tab.id);
                }}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                  filter === tab.id
                    ? 'bg-indigo-600/25 text-indigo-200 border border-indigo-500/40'
                    : 'bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          {showNewSmsForm && (
            <div className="bg-slate-950 border border-indigo-500/40 rounded-lg p-3 space-y-2 text-xs">
              <div className="font-semibold text-white">Start New SMS Thread</div>
              <input
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Phone (e.g. +12817554774)"
                className="w-full bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 font-mono"
              />
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Contact name (optional)"
                className="w-full bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <textarea
                rows={2}
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                placeholder="Initial message..."
                className="w-full bg-slate-900 border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 resize-none"
              />
              {twilioPhone && (
                <div className="space-y-1.5">
                  <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={newSendLive}
                      onChange={(e) => setNewSendLive(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                    />
                    <span>Send live via Twilio ({twilioPhone})</span>
                  </label>
                  {newSendLive && tenDlcStatus !== 'verified' && (
                    <select
                      aria-label="Trial template for new SMS"
                      value={newTemplate}
                      onChange={(e) => setNewTemplate(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 text-slate-200 font-mono text-[11px] rounded-md px-2 py-1"
                    >
                      <option value="">Custom text (upgraded only)</option>
                      {TWILIO_TRIAL_SMS_TEMPLATES.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.id}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              {newSmsError && <p className="text-rose-300 text-[11px]">{newSmsError}</p>}
              <button
                type="button"
                disabled={isCreatingSms}
                onClick={() => void handleCreateNewSms()}
                className="w-full py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                {isCreatingSms ? 'Creating...' : newSendLive && twilioPhone ? 'Create & Send SMS' : 'Create Thread'}
              </button>
            </div>
          )}
        </div>

        <div className="divide-y divide-slate-800/80 overflow-y-auto max-h-[540px]">
          {filteredLeads.length === 0 ? (
            <div className="p-6 text-center space-y-2.5 text-xs text-slate-400">
              <p>
                {filter === 'live' && counts.demo > 0
                  ? `No live customer threads yet. ${counts.demo} sample 555 demo leads are hidden automatically while Twilio is attached.`
                  : 'No threads match the current filter.'}
              </p>
              {filter === 'live' && counts.demo > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHasSetFilterManually(true);
                    setFilter('demo');
                  }}
                  className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  Show {counts.demo} Demo Threads
                </button>
              )}
            </div>
          ) : (
            filteredLeads.map((lead) => {
              const selected = activeLead?.id === lead.id;
              const isDemo = isDemo555Phone(lead.phone);
              return (
                <button
                  key={lead.id}
                  type="button"
                  onClick={() => {
                    onSelectThread(lead.id);
                    setConfirmDeleteId(null);
                  }}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    selected ? 'bg-indigo-600/15' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-semibold text-sm truncate ${
                        selected ? 'text-white' : 'text-slate-200'
                      }`}
                    >
                      {lead.name}
                    </span>
                    <span className="font-mono text-xs text-slate-400 shrink-0 tabular-nums">
                      {lead.phone}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs mt-1 truncate">
                    {isDemo ? (
                      <span className="text-slate-500 font-medium">Demo</span>
                    ) : (
                      <span className="text-emerald-400 font-medium">Live</span>
                    )}
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    {lead.hotLead && <span className="text-orange-300 font-medium">Hot</span>}
                    {lead.hotLead && (
                      <span className="text-slate-600" aria-hidden="true">
                        ·
                      </span>
                    )}
                    <span
                      className={
                        lead.optedOut
                          ? 'text-slate-500'
                          : lead.humanLocked
                          ? 'text-rose-300'
                          : 'text-slate-400 truncate'
                      }
                    >
                      {lead.optedOut
                        ? 'Opted Out'
                        : lead.humanLocked
                        ? 'Human In Control'
                        : lead.stageLabel}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Active Thread Detail */}
      <div className="lg:col-span-8 bg-slate-900 border border-slate-800 rounded-xl flex flex-col justify-between min-h-[520px]">
        {!activeLead ? (
          <div className="p-8 text-sm text-slate-400">
            Select a conversation thread or start a new SMS thread using <strong className="text-slate-200">+ New SMS</strong>.
          </div>
        ) : (
          <>
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold text-white">{activeLead.name}</h3>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {activeLead.phone}
                    </span>
                    {isSample555Phone && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs font-medium text-slate-400">Demo 555</span>
                      </>
                    )}
                    {activeLead.nonSmsLine && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs font-medium text-purple-300">Non-SMS Line</span>
                      </>
                    )}
                    {activeLead.hotLead && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs font-semibold text-orange-300">Hot Lead</span>
                      </>
                    )}
                    {activeLead.lastCrmSyncStatus && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`text-xs font-medium ${
                            activeLead.lastCrmSyncStatus === 'synced'
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          CRM: {activeLead.lastCrmSyncStatus === 'synced' ? 'Synced' : 'Sync Failed'}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">{activeLead.summary}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {activeLead.calendarEventUrl ? (
                    <a
                      href={activeLead.calendarEventUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-950/40 hover:bg-emerald-950/70 text-emerald-300 border border-emerald-500/30 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      View Calendar Event
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (isPreviewMode || !allowCalendarSync) {
                          onRequireUpgrade(
                            'Google Calendar booking requires Growth ($249/mo) or Concierge Pro ($499/mo).',
                            'growth'
                          );
                          return;
                        }
                        onBookLeadOnCalendar(activeLead);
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
                  )}

                  {crmProvider !== 'none' && allowCrmPush ? (
                    <button
                      type="button"
                      disabled={isSyncingCrm}
                      onClick={() => void handlePushCrm()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-indigo-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {isSyncingCrm ? 'Syncing...' : 'Push to CRM'}
                    </button>
                  ) : !allowCrmPush ? (
                    <button
                      type="button"
                      onClick={() =>
                        onRequireUpgrade(
                          'Live CRM push requires Growth ($249/mo) or Concierge Pro ($499/mo).',
                          'growth'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-400 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      CRM Push · Growth
                    </button>
                  ) : null}

                  <button
                    type="button"
                    title="Export this thread transcript to CSV"
                    onClick={() => {
                      const count = exportTranscriptCsv(
                        [activeLead],
                        businessName || 'replyflow',
                        activeLead.name
                      );
                      onNotify?.(`Exported ${count} messages from ${activeLead.name} to CSV`);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>

                  {onDeleteLead && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isPreviewMode) {
                          onRequireUpgrade('Complete sign-in and onboarding to delete threads.', 'starter');
                          return;
                        }
                        setConfirmDeleteId(confirmDeleteId === activeLead.id ? null : activeLead.id);
                      }}
                      title="Delete thread"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-rose-950/50 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}

                  <div className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0">
                    {activeLead.humanLocked ? (
                      <span className="text-rose-300 inline-flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5" />
                        AI Paused · {formatTimerLabel(autoResumeMinutes)}
                      </span>
                    ) : (
                      <span className="text-emerald-400 inline-flex items-center gap-1.5">
                        <Bot className="w-3.5 h-3.5" />
                        AI Automation Active
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {confirmDeleteId === activeLead.id && onDeleteLead && (
                <div className="bg-rose-950/35 border border-rose-500/40 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100">
                  <span>
                    Delete thread for <strong>{activeLead.name}</strong> ({activeLead.phone})? This removes it from the inbox and cloud storage.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteLead(activeLead.id);
                        setConfirmDeleteId(null);
                      }}
                      className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {activeLead.handoffNote && (
                <div className="text-xs bg-indigo-950/50 border border-indigo-500/30 text-indigo-200 rounded-lg px-3.5 py-2.5">
                  <span className="font-semibold text-indigo-300">Handoff Note:</span>{' '}
                  {activeLead.handoffNote}
                </div>
              )}

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {activeLead.messages.map((m, idx) => {
                  const isStaff = m.sender === 'staff';
                  const isCustomer = m.sender === 'customer';
                  return (
                    <div
                      key={idx}
                      className={`p-3.5 rounded-xl text-sm ${
                        isStaff
                          ? 'bg-amber-950/40 border border-amber-500/30 text-amber-100 ml-8'
                          : isCustomer
                          ? 'bg-slate-800 text-slate-100 mr-8'
                          : 'bg-indigo-950/50 border border-indigo-500/30 text-indigo-100 ml-8'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-400 mb-1">
                        <span>
                          {isStaff
                            ? 'Staff Advisor'
                            : isCustomer
                            ? activeLead.name
                            : `${m.sender} (Front Desk)`}
                        </span>
                        {m.timestamp && (
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {m.timestamp}
                          </span>
                        )}
                      </div>
                      <div className="leading-relaxed">{m.text}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Handoff & Reply Controls */}
            <div className="p-5 border-t border-slate-800 space-y-3 bg-slate-950/40 rounded-b-xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (isPreviewMode) {
                        onRequireUpgrade(
                          'Sign in and complete $299 onboarding to control thread handoffs.',
                          'starter'
                        );
                        return;
                      }
                      onToggleHumanControl(activeLead.id, handoffNote);
                      if (activeLead.humanLocked) setHandoffNote('');
                    }}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeLead.humanLocked
                        ? 'bg-emerald-600/20 text-emerald-200 border-emerald-500/40 hover:bg-emerald-600/30'
                        : 'bg-amber-600/20 text-amber-200 border-amber-500/40 hover:bg-amber-600/30'
                    }`}
                  >
                    {activeLead.humanLocked
                      ? 'Human In Control (Click to Resume AI)'
                      : 'Take Over (Human In Control)'}
                  </button>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="inbox-auto-resume"
                      className="text-xs text-slate-400 whitespace-nowrap"
                    >
                      Auto-Resume:
                    </label>
                    <select
                      id="inbox-auto-resume"
                      value={autoResumeMinutes}
                      onChange={(e) => {
                        if (isPreviewMode) {
                          onRequireUpgrade(
                            'Sign in and complete $299 onboarding to customize timers.',
                            'starter'
                          );
                          return;
                        }
                        onChangeAutoResume(Number(e.target.value));
                      }}
                      className="bg-slate-950 border border-slate-800 text-slate-200 text-xs rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {TIMER_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <input
                  type="text"
                  value={handoffNote}
                  onChange={(e) => setHandoffNote(e.target.value)}
                  placeholder="Optional handoff note when resuming AI..."
                  className="flex-1 min-w-[200px] bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Quick-Reply Templates (Per-Business Customizable) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 mr-1">Quick Replies:</span>
                  {quickReplies.map((qr) => (
                    <span key={qr.id} className="inline-flex items-center">
                      <button
                        type="button"
                        onClick={() => setStaffReply(qr.text)}
                        className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors cursor-pointer"
                      >
                        {qr.label}
                      </button>
                      {showTemplateEditor && (
                        <button
                          type="button"
                          aria-label={`Delete ${qr.label}`}
                          onClick={() => handleRemoveQuickReply(qr.id)}
                          className="ml-0.5 p-1 text-rose-400 hover:text-rose-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowTemplateEditor((prev) => !prev)}
                    className="px-2 py-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200 underline underline-offset-2 cursor-pointer ml-1"
                  >
                    {showTemplateEditor ? 'Done editing' : 'Customize'}
                  </button>
                </div>

                {showTemplateEditor && (
                  <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        Custom quick replies for {businessName || 'this business'}
                      </span>
                      <button
                        type="button"
                        onClick={handleResetQuickReplies}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset defaults
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={newTplLabel}
                        onChange={(e) => setNewTplLabel(e.target.value)}
                        placeholder="Button label (e.g. Towing Info)"
                        maxLength={40}
                        className="sm:col-span-4 bg-slate-950 border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                      />
                      <input
                        type="text"
                        value={newTplText}
                        onChange={(e) => setNewTplText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleAddQuickReply();
                        }}
                        placeholder="Message text inserted when clicked..."
                        maxLength={500}
                        className="sm:col-span-6 bg-slate-950 border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                      />
                      <button
                        type="button"
                        disabled={!newTplLabel.trim() || !newTplText.trim()}
                        onClick={handleAddQuickReply}
                        className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {twilioPhone && activeLead && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sendViaTwilio && !isSample555Phone && !activeLead.optedOut}
                      disabled={isSample555Phone || activeLead.optedOut}
                      onChange={(e) => setSendViaTwilio(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-indigo-500"
                    />
                    <span>
                      {isSample555Phone
                        ? `Demo 555 number (${activeLead.phone}) — simulated thread only`
                        : activeLead.optedOut
                        ? 'Customer opted out (STOP) — Twilio SMS blocked'
                        : `Also send live SMS via Twilio (${twilioPhone} → ${activeLead.phone})`}
                    </span>
                  </label>
                  {sendViaTwilio &&
                    !isSample555Phone &&
                    !activeLead.optedOut &&
                    tenDlcStatus !== 'verified' && (
                      <select
                        aria-label="Twilio Trial Template"
                        value={trialTemplate}
                        onChange={(e) => setTrialTemplate(e.target.value)}
                        className="bg-slate-950 border border-slate-800 text-slate-200 font-mono text-[11px] rounded-md px-2 py-1"
                      >
                        <option value="">Custom text (upgraded only)</option>
                        {TWILIO_TRIAL_SMS_TEMPLATES.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.id}
                          </option>
                        ))}
                      </select>
                    )}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={staffReply}
                  onChange={(e) => setStaffReply(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleStaffSend();
                  }}
                  placeholder="Type a manual staff reply (locks thread to Human In Control)..."
                  className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="button"
                  onClick={handleStaffSend}
                  className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send as Staff
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
