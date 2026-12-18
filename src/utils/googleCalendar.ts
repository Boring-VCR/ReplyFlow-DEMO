import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { auth } from '../firebase';
import { CalendarSlotOption } from '../types';

const CALENDAR_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

// Strictly held in module memory only; never stored in localStorage or sessionStorage.
let cachedCalendarAccessToken: string | null = null;
let cachedCalendarTokenExpiresAtMs = 0;

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  timeZone: string;
  primary?: boolean;
  accessRole?: string;
}

export interface GoogleCalendarEventItem {
  id: string;
  summary: string;
  startIso: string;
  endIso: string;
  htmlLink?: string;
}

export interface CreatedCalendarEventResult {
  id: string;
  htmlLink: string;
  summary: string;
  startIso: string;
  endIso: string;
}

export function hasCalendarAccessToken(): boolean {
  return Boolean(cachedCalendarAccessToken && Date.now() < cachedCalendarTokenExpiresAtMs);
}

export function clearCalendarAccessToken(): void {
  cachedCalendarAccessToken = null;
  cachedCalendarTokenExpiresAtMs = 0;
}

export async function connectGoogleCalendar(loginHintEmail?: string | null): Promise<string> {
  const provider = new GoogleAuthProvider();
  provider.addScope(CALENDAR_READONLY_SCOPE);
  provider.addScope(CALENDAR_EVENTS_SCOPE);
  provider.setCustomParameters({
    prompt: 'consent',
    ...(loginHintEmail ? { login_hint: loginHintEmail } : {}),
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Google Calendar did not return an OAuth access token. Retry consent.');
  }

  cachedCalendarAccessToken = accessToken;
  // Google OAuth access tokens are typically valid for ~3600s; track conservative 50m window
  cachedCalendarTokenExpiresAtMs = Date.now() + 50 * 60 * 1000;
  return accessToken;
}

async function calendarFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (!hasCalendarAccessToken() || !cachedCalendarAccessToken) {
    throw new Error('CALENDAR_AUTH_REQUIRED');
  }

  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${cachedCalendarAccessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });

  if (res.status === 401 || res.status === 403) {
    clearCalendarAccessToken();
    throw new Error('CALENDAR_AUTH_REQUIRED');
  }

  if (!res.ok) {
    const errText = await res.text();
    let msg = `Google Calendar API error (${res.status})`;
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      if (parsed?.error?.message) msg = parsed.error.message;
    } catch {
      if (errText) msg = errText.slice(0, 200);
    }
    throw new Error(msg);
  }

  return (await res.json()) as T;
}

export async function listUserCalendars(): Promise<GoogleCalendarSummary[]> {
  const data = await calendarFetch<{
    items?: Array<{
      id: string;
      summary: string;
      timeZone?: string;
      primary?: boolean;
      accessRole?: string;
    }>;
  }>('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=writer');

  return (data.items || []).map((c) => ({
    id: c.id,
    summary: c.summary || (c.primary ? 'Primary Calendar' : c.id),
    timeZone: c.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Denver',
    primary: Boolean(c.primary),
    accessRole: c.accessRole,
  }));
}

export async function listUpcomingCalendarEvents(
  calendarId = 'primary'
): Promise<GoogleCalendarEventItem[]> {
  const nowIso = new Date().toISOString();
  const maxIso = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
    calendarId
  )}/events?singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(
    nowIso
  )}&timeMax=${encodeURIComponent(maxIso)}&maxResults=8`;

  const data = await calendarFetch<{
    items?: Array<{
      id: string;
      summary?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
  }>(url);

  return (data.items || []).map((ev) => ({
    id: ev.id,
    summary: ev.summary || '(Busy / No Title)',
    startIso: ev.start?.dateTime || ev.start?.date || nowIso,
    endIso: ev.end?.dateTime || ev.end?.date || nowIso,
    htmlLink: ev.htmlLink,
  }));
}

export async function fetchCalendarBusyAndSlots(options: {
  calendarId: string;
  timeZone: string;
  hoursLabel: string;
  durationMinutes: number;
}): Promise<{ busyWindows: Array<{ start: string; end: string }>; openSlots: CalendarSlotOption[] }> {
  const startWindow = new Date();
  const endWindow = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);

  const freeBusy = await calendarFetch<{
    calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }>;
  }>('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    body: JSON.stringify({
      timeMin: startWindow.toISOString(),
      timeMax: endWindow.toISOString(),
      timeZone: options.timeZone,
      items: [{ id: options.calendarId || 'primary' }],
    }),
  });

  const busyList = freeBusy.calendars?.[options.calendarId || 'primary']?.busy || [];
  const busyRanges = busyList.map((b) => ({
    startMs: new Date(b.start).getTime(),
    endMs: new Date(b.end).getTime(),
  }));

  const lowerHours = (options.hoursLabel || '').toLowerCase();
  const closedSunday = lowerHours.includes('closed sun') || lowerHours.includes('closed weekends');
  const closedMonday = lowerHours.includes('closed mon') || lowerHours.includes('tue-sat');
  const closedSaturday = lowerHours.includes('mon-fri') || lowerHours.includes('closed weekends');

  const candidateHours = [9, 10, 11, 13, 14, 15, 16];
  const durationMs = Math.max(15, Math.min(180, options.durationMinutes || 60)) * 60 * 1000;
  const openSlots: CalendarSlotOption[] = [];

  for (let dayOffset = 0; dayOffset < 5 && openSlots.length < 10; dayOffset++) {
    const dayDate = new Date();
    dayDate.setDate(dayDate.getDate() + dayOffset);
    const dow = dayDate.getDay();
    if (dow === 0 && closedSunday) continue;
    if (dow === 1 && closedMonday) continue;
    if (dow === 6 && closedSaturday) continue;

    for (const hour of candidateHours) {
      const slotStart = new Date(
        dayDate.getFullYear(),
        dayDate.getMonth(),
        dayDate.getDate(),
        hour,
        0,
        0,
        0
      );
      if (slotStart.getTime() < Date.now() + 30 * 60 * 1000) continue;
      const slotEnd = new Date(slotStart.getTime() + durationMs);

      const conflicts = busyRanges.some(
        (b) => slotStart.getTime() < b.endMs && slotEnd.getTime() > b.startMs
      );
      if (conflicts) continue;

      const dateLabel = slotStart.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
      const timeLabel = slotStart.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
      });
      const isoDate = `${slotStart.getFullYear()}-${String(slotStart.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(slotStart.getDate()).padStart(2, '0')}`;

      openSlots.push({
        dateLabel,
        isoDate,
        timeLabel,
        startIso: slotStart.toISOString(),
        endIso: slotEnd.toISOString(),
      });

      if (openSlots.length >= 10) break;
    }
  }

  return { busyWindows: busyList, openSlots };
}

export async function createCalendarBookingEvent(params: {
  calendarId: string;
  timeZone: string;
  summary: string;
  description: string;
  location: string;
  startIso: string;
  endIso: string;
}): Promise<CreatedCalendarEventResult> {
  const created = await calendarFetch<{
    id: string;
    htmlLink?: string;
    summary?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
  }>(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      params.calendarId || 'primary'
    )}/events`,
    {
      method: 'POST',
      body: JSON.stringify({
        summary: params.summary,
        location: params.location,
        description: params.description,
        start: {
          dateTime: params.startIso,
          timeZone: params.timeZone,
        },
        end: {
          dateTime: params.endIso,
          timeZone: params.timeZone,
        },
      }),
    }
  );

  return {
    id: created.id,
    htmlLink: created.htmlLink || 'https://calendar.google.com',
    summary: created.summary || params.summary,
    startIso: created.start?.dateTime || params.startIso,
    endIso: created.end?.dateTime || params.endIso,
  };
}
