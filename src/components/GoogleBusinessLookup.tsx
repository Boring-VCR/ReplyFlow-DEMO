/// <reference types="google.maps" />
import { useCallback, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { CheckCircle2, ExternalLink, Loader2, MapPin, Search, X } from 'lucide-react';
import { isQuotaExceededError, useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import { GooglePlaceInfo } from '../types';

interface GoogleBusinessLookupProps {
  linkedPlace: GooglePlaceInfo | null;
  onApplyPlace: (info: GooglePlaceInfo, parsedHoursLabel: string) => void;
  onClearPlace: () => void;
}

const DAY_SHORT: Record<string, string> = {
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
  sunday: 'Sun',
};

const DAY_PLURAL: Record<string, string> = {
  monday: 'Mondays',
  tuesday: 'Tuesdays',
  wednesday: 'Wednesdays',
  thursday: 'Thursdays',
  friday: 'Fridays',
  saturday: 'Saturdays',
  sunday: 'Sundays',
};

export function formatGoogleOpeningHours(weekdayDescriptions: string[]): string {
  if (!weekdayDescriptions || weekdayDescriptions.length === 0) return '';

  const closedDays: string[] = [];
  const openGroups: Array<{ days: string[]; hours: string }> = [];

  for (const rawLine of weekdayDescriptions) {
    const colonIdx = rawLine.indexOf(':');
    if (colonIdx === -1) continue;
    const dayRaw = rawLine.slice(0, colonIdx).trim().toLowerCase();
    const hoursRaw = rawLine
      .slice(colonIdx + 1)
      .replace(/[\u202f\u00a0]/g, ' ')
      .replace(/[–—]/g, '-')
      .trim();

    if (/closed/i.test(hoursRaw)) {
      closedDays.push(DAY_PLURAL[dayRaw] || dayRaw);
    } else {
      const shortDay = DAY_SHORT[dayRaw] || dayRaw.slice(0, 3);
      const prev = openGroups[openGroups.length - 1];
      if (prev && prev.hours === hoursRaw) {
        prev.days.push(shortDay);
      } else {
        openGroups.push({ days: [shortDay], hours: hoursRaw });
      }
    }
  }

  const parts = openGroups.map((g) => {
    const daySpan = g.days.length > 1 ? `${g.days[0]}-${g.days[g.days.length - 1]}` : g.days[0];
    return `${daySpan} ${g.hours}`;
  });

  if (closedDays.length > 0) {
    parts.push(`Closed ${closedDays.join(', ')}`);
  }

  return parts.join(' · ');
}

export function GoogleBusinessLookup({
  linkedPlace,
  onApplyPlace,
  onClearPlace,
}: GoogleBusinessLookupProps) {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState('');
  const [isFetchingDetails, setIsFetchingDetails] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const hasApiKey = Boolean(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY &&
      import.meta.env.VITE_GOOGLE_MAPS_API_KEY !== 'MY_GOOGLE_MAPS_API_KEY'
  );

  const { suggestions, isLoading, error, retry, resetSession } = useAutocompleteSuggestions(
    hasApiKey ? queryText : ''
  );

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      setIsFetchingDetails(true);
      setDetailError(null);

      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: [
            'id',
            'displayName',
            'formattedAddress',
            'nationalPhoneNumber',
            'internationalPhoneNumber',
            'websiteURI',
            'regularOpeningHours',
            'googleMapsURI',
          ],
        });

        const weekdayDescriptions = place.regularOpeningHours?.weekdayDescriptions || [];
        const info: GooglePlaceInfo = {
          placeId: place.id || suggestion.placePrediction.placeId || `place-${Date.now()}`,
          displayName: place.displayName || suggestion.placePrediction.text.text || '',
          formattedAddress: place.formattedAddress || '',
          phone: place.nationalPhoneNumber || place.internationalPhoneNumber || '',
          websiteUri: place.websiteURI || '',
          weekdayDescriptions,
          mapsUri: place.googleMapsURI || '',
        };

        const parsedHours = formatGoogleOpeningHours(weekdayDescriptions);
        onApplyPlace(info, parsedHours);
        setQueryText('');
        resetSession();
      } catch (err: unknown) {
        if (isQuotaExceededError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setDetailError(
          err instanceof Error ? err.message : 'Unable to fetch business details from Google Places.'
        );
      } finally {
        setIsFetchingDetails(false);
      }
    },
    [placesLib, onApplyPlace, resetSession]
  );

  return (
    <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-indigo-400 shrink-0" />
          <div>
            <h3 className="text-xs font-semibold text-white">
              Google Business Lookup (Auto-Fill Profile)
            </h3>
            <p className="text-[11px] text-slate-400">
              Search your live Google Business listing to auto-fill business name, address, phone, website, and open/closed hours.
            </p>
          </div>
        </div>
        <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
          Powered by Google
        </span>
      </div>

      {!hasApiKey ? (
        <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2">
          Google Maps API key is not active yet. You can still enter your business hours, address, phone, and website manually below.
        </div>
      ) : (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => {
              setQueryText(e.target.value);
              setDetailError(null);
            }}
            placeholder="Search your business name & city (e.g., Front Range Auto Care Denver)..."
            aria-label="Search Google Business Profile"
            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-9 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          {(isLoading || isFetchingDetails) && (
            <Loader2 className="w-3.5 h-3.5 text-indigo-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
          )}

          {suggestions.length > 0 && (
            <ul
              role="listbox"
              aria-label="Google Business suggestions"
              className="mt-1.5 bg-slate-900 border border-slate-700 rounded-lg divide-y divide-slate-800 max-h-56 overflow-y-auto shadow-xl"
            >
              {suggestions.map((suggestion, idx) => {
                const pred = suggestion.placePrediction;
                if (!pred) return null;
                return (
                  <li key={pred.placeId || idx}>
                    <button
                      type="button"
                      disabled={isFetchingDetails}
                      onClick={() => void handleSelectSuggestion(suggestion)}
                      className="w-full text-left px-3.5 py-2.5 text-xs hover:bg-indigo-600/20 text-slate-200 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate">{pred.text.text}</span>
                      <span className="text-[11px] text-indigo-300 shrink-0">Auto-Fill</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {(error || detailError) && (
        <div className="flex items-center justify-between gap-2 text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
          <span>{detailError || error}</span>
          {error && (
            <button
              type="button"
              onClick={retry}
              className="text-xs font-medium text-rose-200 underline shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {linkedPlace && (
        <div className="bg-slate-900 border border-emerald-500/30 rounded-lg p-3 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Verified Google Listing: {linkedPlace.displayName}</span>
            </div>
            <div className="text-[11px] text-slate-300 truncate">{linkedPlace.formattedAddress}</div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              {linkedPlace.phone && <span className="font-mono tabular-nums">{linkedPlace.phone}</span>}
              {linkedPlace.websiteUri && <span className="truncate max-w-xs">{linkedPlace.websiteUri}</span>}
              {linkedPlace.mapsUri && (
                <a
                  href={linkedPlace.mapsUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 underline"
                >
                  View on Google Maps
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            {linkedPlace.weekdayDescriptions.length > 0 && (
              <details className="pt-1">
                <summary className="text-[11px] text-slate-400 cursor-pointer hover:text-slate-200">
                  Full weekly Google hours ({linkedPlace.weekdayDescriptions.length} days)
                </summary>
                <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-slate-400 font-mono">
                  {linkedPlace.weekdayDescriptions.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              </details>
            )}
          </div>

          <button
            type="button"
            onClick={onClearPlace}
            title="Unlink Google Business listing"
            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Unlink
          </button>
        </div>
      )}
    </div>
  );
}
