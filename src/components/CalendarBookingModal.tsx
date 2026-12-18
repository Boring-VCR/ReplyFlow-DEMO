import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, X } from 'lucide-react';
import { CalendarSlotOption, CalendarSyncConfig } from '../types';
import {
  connectGoogleCalendar,
  createCalendarBookingEvent,
  CreatedCalendarEventResult,
  fetchCalendarBusyAndSlots,
  hasCalendarAccessToken,
} from '../utils/googleCalendar';

interface CalendarBookingModalProps {
  isOpen: boolean;
  userEmail: string | null;
  businessName: string;
  businessAddress: string;
  hoursLabel: string;
  calendarConfig: CalendarSyncConfig;
  initialCustomerName: string;
  initialCustomerPhone: string;
  initialIssueSummary: string;
  initialTimeLabel?: string | null;
  onClose: () => void;
  onBooked: (result: CreatedCalendarEventResult) => void;
}

export function CalendarBookingModal({
  isOpen,
  userEmail,
  businessName,
  businessAddress,
  hoursLabel,
  calendarConfig,
  initialCustomerName,
  initialCustomerPhone,
  initialIssueSummary,
  initialTimeLabel,
  onClose,
  onBooked,
}: CalendarBookingModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [timeInput, setTimeInput] = useState('10:00');
  const [durationMinutes, setDurationMinutes] = useState(calendarConfig.slotDurationMinutes || 60);
  const [openSlots, setOpenSlots] = useState<CalendarSlotOption[]>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const defaultIsoDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(tomorrow.getDate()).padStart(2, '0')}`;

    setTitle(`${initialCustomerName || 'Customer'} — ${initialIssueSummary || 'Service Appointment'}`);
    setNotes(
      [
        `Business: ${businessName}`,
        `Customer Phone: ${initialCustomerPhone || 'Primary'}`,
        initialTimeLabel ? `Requested Window: ${initialTimeLabel}` : null,
        `Summary: ${initialIssueSummary || 'Scheduled via ReplyFlow Front Desk'}`,
      ]
        .filter(Boolean)
        .join('\n')
    );
    setDateInput(defaultIsoDate);
    setTimeInput('10:00');
    setDurationMinutes(calendarConfig.slotDurationMinutes || 60);
    setErrorMsg(null);

    if (hasCalendarAccessToken()) {
      setIsLoadingSlots(true);
      void fetchCalendarBusyAndSlots({
        calendarId: calendarConfig.calendarId || 'primary',
        timeZone: calendarConfig.timeZone || 'America/Denver',
        hoursLabel,
        durationMinutes: calendarConfig.slotDurationMinutes || 60,
      })
        .then((res) => {
          setOpenSlots(res.openSlots);
          if (res.openSlots[0]) {
            setDateInput(res.openSlots[0].isoDate);
            const dt = new Date(res.openSlots[0].startIso);
            setTimeInput(
              `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
            );
          }
        })
        .catch(() => {
          // Non-fatal: user can still pick date/time manually and authorize on submit
        })
        .finally(() => setIsLoadingSlots(false));
    }
  }, [
    isOpen,
    businessName,
    calendarConfig.calendarId,
    calendarConfig.slotDurationMinutes,
    calendarConfig.timeZone,
    hoursLabel,
    initialCustomerName,
    initialCustomerPhone,
    initialIssueSummary,
    initialTimeLabel,
  ]);

  if (!isOpen) return null;

  const handleConfirmBooking = async () => {
    setErrorMsg(null);
    if (!title.trim() || !dateInput || !timeInput) {
      setErrorMsg('Provide an appointment title, date, and start time.');
      return;
    }

    const startDate = new Date(`${dateInput}T${timeInput}:00`);
    if (Number.isNaN(startDate.getTime())) {
      setErrorMsg('Invalid appointment date or time.');
      return;
    }
    const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);

    setIsSubmitting(true);
    try {
      if (!hasCalendarAccessToken()) {
        await connectGoogleCalendar(userEmail);
      }

      const created = await createCalendarBookingEvent({
        calendarId: calendarConfig.calendarId || 'primary',
        timeZone: calendarConfig.timeZone || 'America/Denver',
        summary: title.trim(),
        location: businessAddress,
        description: notes.trim(),
        startIso: startDate.toISOString(),
        endIso: endDate.toISOString(),
      });
      onBooked(created);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to create calendar event.';
      if (msg === 'CALENDAR_AUTH_REQUIRED') {
        try {
          await connectGoogleCalendar(userEmail);
          const created = await createCalendarBookingEvent({
            calendarId: calendarConfig.calendarId || 'primary',
            timeZone: calendarConfig.timeZone || 'America/Denver',
            summary: title.trim(),
            location: businessAddress,
            description: notes.trim(),
            startIso: startDate.toISOString(),
            endIso: endDate.toISOString(),
          });
          onBooked(created);
          return;
        } catch (retryErr: unknown) {
          setErrorMsg(retryErr instanceof Error ? retryErr.message : 'Calendar authorization failed.');
        }
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cal-modal-title"
    >
      <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-4 h-4 text-indigo-400 shrink-0" />
            <div>
              <h3 id="cal-modal-title" className="text-sm font-semibold text-white">
                Confirm Google Calendar Booking
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Target Calendar: <span className="text-slate-200">{calendarConfig.calendarSummary}</span> ({calendarConfig.timeZone})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {openSlots.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-300">
              {isLoadingSlots ? 'Checking Free/Busy...' : 'Quick-Pick Verified Open Windows'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {openSlots.slice(0, 6).map((slot) => {
                const dt = new Date(slot.startIso);
                const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(
                  dt.getMinutes()
                ).padStart(2, '0')}`;
                const selected = dateInput === slot.isoDate && timeInput === hhmm;
                return (
                  <button
                    key={slot.startIso}
                    type="button"
                    onClick={() => {
                      setDateInput(slot.isoDate);
                      setTimeInput(hhmm);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {slot.dateLabel} · {slot.timeLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label htmlFor="cal-ev-title" className="block text-slate-400 mb-1">
              Calendar Event Title
            </label>
            <input
              id="cal-ev-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="cal-ev-date" className="block text-slate-400 mb-1">
                Date
              </label>
              <input
                id="cal-ev-date"
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cal-ev-time" className="block text-slate-400 mb-1">
                Start Time
              </label>
              <input
                id="cal-ev-time"
                type="time"
                value={timeInput}
                onChange={(e) => setTimeInput(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cal-ev-dur" className="block text-slate-400 mb-1">
                Duration
              </label>
              <select
                id="cal-ev-dur"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-100"
              >
                <option value={30}>30 min</option>
                <option value={45}>45 min</option>
                <option value={60}>60 min</option>
                <option value={90}>90 min</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="cal-ev-notes" className="block text-slate-400 mb-1">
              Event Description / Customer Details
            </label>
            <textarea
              id="cal-ev-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        {errorMsg && (
          <div className="bg-rose-950/40 border border-rose-500/30 text-rose-200 rounded-lg px-3 py-2 text-xs">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void handleConfirmBooking()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {isSubmitting ? 'Creating Event...' : 'Confirm & Create Calendar Event'}
          </button>
        </div>
      </div>
    </div>
  );
}
