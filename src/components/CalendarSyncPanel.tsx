import { useState } from 'react';
import { Calendar, CheckCircle2, ExternalLink, Lock, RefreshCw } from 'lucide-react';
import { CalendarSlotOption, CalendarSyncConfig, PaidTier, SubscriptionTier } from '../types';
import {
  connectGoogleCalendar,
  fetchCalendarBusyAndSlots,
  GoogleCalendarEventItem,
  GoogleCalendarSummary,
  hasCalendarAccessToken,
  listUpcomingCalendarEvents,
  listUserCalendars,
} from '../utils/googleCalendar';

interface CalendarSyncPanelProps {
  tier: SubscriptionTier;
  allowCalendarSync: boolean;
  userEmail: string | null;
  hoursLabel: string;
  calendarConfig: CalendarSyncConfig;
  onChange: (next: CalendarSyncConfig) => void;
  onSlotsLoaded?: (slots: CalendarSlotOption[]) => void;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

export function CalendarSyncPanel({
  allowCalendarSync,
  userEmail,
  hoursLabel,
  calendarConfig,
  onChange,
  onSlotsLoaded,
  onRequireUpgrade,
}: CalendarSyncPanelProps) {
  const [calendars, setCalendars] = useState<GoogleCalendarSummary[]>([]);
  const [openSlots, setOpenSlots] = useState<CalendarSlotOption[]>([]);
  const [upcomingEvents, setUpcomingEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAuthed, setIsAuthed] = useState(() => hasCalendarAccessToken());

  const loadCalendarData = async (targetCalId: string, targetTz: string, duration: number) => {
    const [calList, busyData, events] = await Promise.all([
      listUserCalendars(),
      fetchCalendarBusyAndSlots({
        calendarId: targetCalId,
        timeZone: targetTz,
        hoursLabel,
        durationMinutes: duration,
      }),
      listUpcomingCalendarEvents(targetCalId),
    ]);
    setCalendars(calList);
    setOpenSlots(busyData.openSlots);
    setUpcomingEvents(events);
    setIsAuthed(true);
    onSlotsLoaded?.(busyData.openSlots);

    const matchedCal = calList.find((c) => c.id === targetCalId) || calList[0];
    onChange({
      ...calendarConfig,
      enabled: true,
      calendarId: matchedCal?.id || targetCalId,
      calendarSummary: matchedCal?.summary || calendarConfig.calendarSummary,
      timeZone: matchedCal?.timeZone || targetTz,
      slotDurationMinutes: duration,
      lastSyncedAt: Date.now(),
    });
  };

  const handleConnectAndSync = async () => {
    if (!allowCalendarSync) {
      onRequireUpgrade(
        'Live Google Calendar read/write booking sync requires Growth ($249/mo) or Concierge Pro ($499/mo).',
        'growth'
      );
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);
    try {
      if (!hasCalendarAccessToken()) {
        await connectGoogleCalendar(userEmail);
      }
      await loadCalendarData(
        calendarConfig.calendarId || 'primary',
        calendarConfig.timeZone || 'America/Denver',
        calendarConfig.slotDurationMinutes || 60
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to connect Google Calendar.';
      if (message === 'CALENDAR_AUTH_REQUIRED') {
        try {
          await connectGoogleCalendar(userEmail);
          await loadCalendarData(
            calendarConfig.calendarId || 'primary',
            calendarConfig.timeZone || 'America/Denver',
            calendarConfig.slotDurationMinutes || 60
          );
        } catch (retryErr: unknown) {
          setErrorMsg(retryErr instanceof Error ? retryErr.message : 'Google Calendar authorization failed.');
        }
      } else {
        setErrorMsg(message);
      }
    } finally {
      setIsLoading(false);
    }
  };

  if (!allowCalendarSync) {
    return (
      <div className="border-t border-slate-800 pt-5">
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              Google Calendar Live Availability &amp; Event Booking
            </div>
            <p className="text-xs text-slate-400">
              Read real calendar openings via free/busy and book confirmed appointments straight from Shared Inbox or SMS Simulator. Unlocked on Growth ($249/mo) and Concierge Pro ($499/mo).
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onRequireUpgrade('Google Calendar booking sync requires Growth ($249/mo).', 'growth')
            }
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Upgrade to Growth
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="border-t border-slate-800 pt-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Calendar className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Google Calendar Live Availability &amp; Booking Sync
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Reads real Free/Busy openings and creates confirmed events only after your explicit booking review.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isLoading}
          onClick={() => void handleConnectAndSync()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          {isAuthed
            ? 'Refresh Openings & Events'
            : calendarConfig.enabled
            ? 'Reconnect Google Calendar'
            : 'Connect Google Calendar'}
        </button>
      </div>

      {errorMsg && (
        <div className="bg-rose-950/30 border border-rose-500/30 text-rose-200 rounded-lg px-3.5 py-2.5 text-xs">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label htmlFor="cal-selector" className="block text-xs text-slate-400 mb-1.5">
            Target Booking Calendar
          </label>
          {calendars.length > 0 ? (
            <select
              id="cal-selector"
              value={calendarConfig.calendarId}
              onChange={(e) => {
                const chosen = calendars.find((c) => c.id === e.target.value);
                if (!chosen) return;
                void loadCalendarData(
                  chosen.id,
                  chosen.timeZone,
                  calendarConfig.slotDurationMinutes || 60
                );
              }}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.summary} {c.primary ? '(Primary)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <div className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-300 flex items-center justify-between gap-2">
              <span className="truncate">{calendarConfig.calendarSummary || 'Primary Google Calendar'}</span>
              {calendarConfig.enabled && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
            </div>
          )}
        </div>

        <div>
          <label htmlFor="cal-duration" className="block text-xs text-slate-400 mb-1.5">
            Appointment Duration
          </label>
          <select
            id="cal-duration"
            value={calendarConfig.slotDurationMinutes}
            onChange={(e) => {
              const dur = Number(e.target.value) || 60;
              onChange({ ...calendarConfig, slotDurationMinutes: dur });
              if (hasCalendarAccessToken()) {
                void loadCalendarData(calendarConfig.calendarId, calendarConfig.timeZone, dur);
              }
            }}
            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value={30}>30 minutes</option>
            <option value={45}>45 minutes</option>
            <option value={60}>60 minutes</option>
            <option value={90}>90 minutes</option>
          </select>
        </div>

        <div>
          <div className="block text-xs text-slate-400 mb-1.5">Calendar Timezone</div>
          <div className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono truncate">
            {calendarConfig.timeZone}
          </div>
        </div>
      </div>

      {(openSlots.length > 0 || upcomingEvents.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-white">
              Live Open Windows (Free/Busy Checked)
            </div>
            {openSlots.length === 0 ? (
              <p className="text-xs text-slate-500">No open daytime windows found in the next 4 days.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {openSlots.slice(0, 8).map((slot) => (
                  <div
                    key={slot.startIso}
                    className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="text-slate-300 truncate">{slot.dateLabel}</span>
                    <span className="font-mono text-emerald-300 shrink-0 tabular-nums">
                      {slot.timeLabel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-white">Upcoming Scheduled Events</div>
            {upcomingEvents.length === 0 ? (
              <p className="text-xs text-slate-500">No upcoming events on this calendar in the next 5 days.</p>
            ) : (
              <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {upcomingEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-800/70 last:border-b-0"
                  >
                    <span className="text-slate-200 truncate">{ev.summary}</span>
                    <span className="inline-flex items-center gap-1.5 text-slate-400 font-mono text-[11px] shrink-0 tabular-nums">
                      {new Date(ev.startIso).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      })}{' '}
                      {new Date(ev.startIso).toLocaleTimeString('en-US', {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                      {ev.htmlLink && (
                        <a
                          href={ev.htmlLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-400 hover:text-indigo-300"
                          aria-label="Open event in Google Calendar"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
