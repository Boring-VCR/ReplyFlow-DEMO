import { BusinessConfig, IndustryKey, SimState } from '../types';

export interface ResolvedDateInfo {
  label: string;
  isClosedDay: boolean;
  nextOpenDayName: string;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const NON_NAME_WORDS = new Set([
  'calling',
  'texting',
  'having',
  'stuck',
  'worried',
  'looking',
  'trying',
  'sorry',
  'here',
  'interested',
  'wondering',
  'asking',
  'driving',
  'not',
  'just',
  'really',
  'very',
  'available',
  'free',
  'at',
  'on',
  'in',
  'the',
  'a',
  'an',
  'open',
  'closed',
  'back',
  'ready',
  'good',
  'okay',
  'ok',
  'fine',
  'scheduled',
  'booked',
]);

interface IndustryMeta {
  assetLabel: string;
  noun: string;
  advisorRole: string;
  safetyIssueLabel: string;
  safetyRoute: string;
  statusRoute: string;
  callbackRoute: string;
  warrantyRoute: string;
  scopeSummary: string;
  defaultTopic: string;
  pricingDefaultRule: string;
}

const INDUSTRY_META: Record<IndustryKey, IndustryMeta> = {
  auto: {
    assetLabel: 'Vehicle',
    noun: 'vehicle',
    advisorRole: 'service advisor',
    safetyIssueLabel: 'Urgent Vehicle Safety Triage',
    safetyRoute: 'Senior Service Advisor · Critical Safety Dispatch',
    statusRoute: 'Shop Dispatch Board · Assigned Service Advisor',
    callbackRoute: 'Service Advisor · Dedicated Callback Queue',
    warrantyRoute: 'Service Advisor · Extended Warranty Desk',
    scopeSummary: 'full mechanical, diagnostic, brake, and suspension care',
    defaultTopic: 'Mechanical Service Inquiry',
    pricingDefaultRule:
      'To ensure an accurate and fair estimate, we never guess custom repair totals over text before a technician inspects the vehicle.',
  },
  roofing: {
    assetLabel: 'Property/Roof',
    noun: 'roof',
    advisorRole: 'project coordinator',
    safetyIssueLabel: 'Urgent Roof / Active Leak Triage',
    safetyRoute: 'Emergency Storm & Leak Coordinator · Priority Dispatch',
    statusRoute: 'Production Desk · Assigned Project Coordinator',
    callbackRoute: 'Project Coordinator · Dedicated Callback Queue',
    warrantyRoute: 'Storm Claims & Insurance Coordinator',
    scopeSummary: 'roof, storm, gutter, and exterior flashing work',
    defaultTopic: 'Roofing Service Inquiry',
    pricingDefaultRule:
      'Custom repair or roof replacement totals require on-roof measurements so we never give an inaccurate estimate over text.',
  },
  hvac: {
    assetLabel: 'Home System',
    noun: 'heating, cooling, or plumbing system',
    advisorRole: 'dispatch coordinator',
    safetyIssueLabel: 'Urgent HVAC / Plumbing Hazard Triage',
    safetyRoute: 'Emergency Dispatch Lead · Priority Safety Line',
    statusRoute: 'Field Dispatch Board · Assigned Technician Coordinator',
    callbackRoute: 'Dispatch Coordinator · Priority Callback Queue',
    warrantyRoute: 'Home Warranty & Financing Desk',
    scopeSummary: 'residential heating, cooling, water heater, and plumbing care',
    defaultTopic: 'HVAC / Plumbing Service Inquiry',
    pricingDefaultRule:
      'Full system replacements or major repiping require an on-site inspection before we can give a fair total over text.',
  },
  medspa: {
    assetLabel: 'Treatment / Goal',
    noun: 'skin or aesthetic treatment',
    advisorRole: 'aesthetic concierge',
    safetyIssueLabel: 'Clinical Nurse Safety Triage',
    safetyRoute: 'Clinical Nurse Lead · Priority Guest Care',
    statusRoute: 'Treatment Suite Desk · Aesthetic Concierge',
    callbackRoute: 'Aesthetic Concierge · Dedicated Callback Queue',
    warrantyRoute: 'Guest Rewards & Payment Plan Desk',
    scopeSummary: 'injectables, medical facials, microneedling, and laser skin rejuvenation',
    defaultTopic: 'Aesthetic Consultation Inquiry',
    pricingDefaultRule:
      'Custom multi-syringe or laser treatment totals depend on an in-person skin assessment so we never guess package pricing blindly over text.',
  },
  dental: {
    assetLabel: 'Dental Need',
    noun: 'dental visit',
    advisorRole: 'patient care coordinator',
    safetyIssueLabel: 'Urgent Dental Emergency Triage',
    safetyRoute: 'On-Call Clinical Coordinator · Dental Emergency Desk',
    statusRoute: 'Patient Care Desk · Dental Coordinator',
    callbackRoute: 'Patient Care Coordinator · Dedicated Callback Queue',
    warrantyRoute: 'Dental Insurance & Financing Desk',
    scopeSummary: 'preventive, cosmetic, Invisalign, restorative, and emergency dental care',
    defaultTopic: 'Dental Care Inquiry',
    pricingDefaultRule:
      'Custom crown, root canal, implant, or orthodontic totals require digital X-rays and an exam before quoting accurately over text.',
  },
};

export function formatTimerLabel(minutes: number): string {
  if (minutes === 0) return 'Permanent Manual Only';
  if (minutes < 60) return `Auto-resume in ${minutes}m`;
  const hrs = minutes / 60;
  return `Auto-resume in ${hrs}h`;
}

export function isDemo555Phone(phone: string | undefined | null): boolean {
  if (!phone) return false;
  const digits = phone.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (national.length === 10 && national.slice(3, 6) === '555') {
    return true;
  }
  return /^\+?1?\D*\d{3}\D*555\D*\d{4}/.test(phone);
}

export function stripEmDashes(text: string): string {
  return text.replace(/—|--/g, ', ').replace(/\s{2,}/g, ' ').trim();
}

export function mergeDocumentedNotes(existing: string[], additions: string[]): string[] {
  const seen = new Set(existing);
  const next = [...existing];
  for (const item of additions) {
    const clean = stripEmDashes(item.trim());
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      next.push(clean);
    }
  }
  return next;
}

function getClosedDayIndices(hoursLabel: string): Set<number> {
  const closed = new Set<number>();
  const lower = hoursLabel.toLowerCase();
  const closedClauseMatch = lower.match(/closed\s+([a-z,\s&]+)/i);
  if (closedClauseMatch) {
    const clause = closedClauseMatch[1];
    if (clause.includes('weekend')) {
      closed.add(0);
      closed.add(6);
    }
    WEEKDAYS.forEach((day, idx) => {
      if (clause.includes(day) || clause.includes(day.slice(0, 3))) {
        closed.add(idx);
      }
    });
  } else if (/mon\s*-\s*sat/i.test(lower)) {
    closed.add(0);
  } else if (/mon\s*-\s*fri/i.test(lower)) {
    closed.add(0);
    closed.add(6);
  } else if (/tue\s*-\s*sat/i.test(lower)) {
    closed.add(0);
    closed.add(1);
  }
  if (closed.size === 0 && !/open\s+(?:7|daily|every\s*day|sunday)/i.test(lower)) {
    closed.add(0);
  }
  return closed;
}

function findNextOpenDayName(startDayIndex: number, closedDays: Set<number>): string {
  for (let offset = 1; offset <= 7; offset++) {
    const idx = (startDayIndex + offset) % 7;
    if (!closedDays.has(idx)) {
      const name = WEEKDAYS[idx];
      return name.charAt(0).toUpperCase() + name.slice(1);
    }
  }
  return 'Monday';
}

function getUpcomingOpenDays(hoursLabel: string, count = 2): string[] {
  const closedDays = getClosedDayIndices(hoursLabel);
  const now = new Date();
  const results: string[] = [];
  for (let offset = 0; offset < 7 && results.length < count; offset++) {
    const d = new Date(now);
    d.setDate(now.getDate() + offset);
    if (!closedDays.has(d.getDay())) {
      if (offset === 0) results.push('Today');
      else if (offset === 1) results.push('Tomorrow');
      else {
        const name = WEEKDAYS[d.getDay()];
        results.push(name.charAt(0).toUpperCase() + name.slice(1));
      }
    }
  }
  return results.length ? results : ['Tomorrow', 'the next business day'];
}

function hasDayInTimePref(timePref: string | null): boolean {
  if (!timePref) return false;
  const lower = timePref.toLowerCase();
  if (/\b(today|tomorrow)\b/.test(lower)) return true;
  return WEEKDAYS.some((d) => new RegExp(`\\b${d}\\b`, 'i').test(lower)) || /\d{1,2}(?:st|nd|rd|th)/.test(lower);
}

export function resolveDynamicDateInfo(rawText: string, hoursLabel = ''): ResolvedDateInfo | null {
  const lower = rawText.toLowerCase();
  const now = new Date();
  const closedDays = getClosedDayIndices(hoursLabel);

  if (/\btoday\b/.test(lower)) {
    const isClosed = closedDays.has(now.getDay());
    const dayName = WEEKDAYS[now.getDay()];
    const cap = dayName.charAt(0).toUpperCase() + dayName.slice(1);
    return {
      label: isClosed ? `Today (${cap})` : 'Today',
      isClosedDay: isClosed,
      nextOpenDayName: findNextOpenDayName(now.getDay(), closedDays),
    };
  }

  if (/\btomorrow\b/.test(lower)) {
    const tmr = new Date(now);
    tmr.setDate(now.getDate() + 1);
    const isClosed = closedDays.has(tmr.getDay());
    const dayName = WEEKDAYS[tmr.getDay()];
    const cap = dayName.charAt(0).toUpperCase() + dayName.slice(1);
    return {
      label: isClosed ? `Tomorrow (${cap})` : 'Tomorrow',
      isClosedDay: isClosed,
      nextOpenDayName: findNextOpenDayName(tmr.getDay(), closedDays),
    };
  }

  for (let i = 0; i < WEEKDAYS.length; i++) {
    const dayName = WEEKDAYS[i];
    const regex = new RegExp(`\\b(this\\s+|next\\s+)?${dayName}\\b`, 'i');
    if (regex.test(lower)) {
      const cap = dayName.charAt(0).toUpperCase() + dayName.slice(1);
      return {
        label: cap,
        isClosedDay: closedDays.has(i),
        nextOpenDayName: findNextOpenDayName(i, closedDays),
      };
    }
  }

  const dayOfMonthMatch = lower.match(/\b(?:on\s+the\s+|the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/);
  if (dayOfMonthMatch) {
    const dayNum = parseInt(dayOfMonthMatch[1], 10);
    if (dayNum >= 1 && dayNum <= 31) {
      const candidate = new Date(now.getFullYear(), now.getMonth(), dayNum);
      if (
        candidate.getDate() === dayNum &&
        candidate < new Date(now.getFullYear(), now.getMonth(), now.getDate())
      ) {
        candidate.setMonth(candidate.getMonth() + 1);
      }
      const isClosed = closedDays.has(candidate.getDay());
      const formatted = candidate.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      });
      return {
        label: formatted,
        isClosedDay: isClosed,
        nextOpenDayName: findNextOpenDayName(candidate.getDay(), closedDays),
      };
    }
  }

  return null;
}

function parseSlotTimeFromText(
  rawText: string,
  config: BusinessConfig,
  lastBotReply: string
): string | null {
  const lower = rawText.toLowerCase();

  // 1. Explicit clock time with AM/PM
  const explicitClock = rawText.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (explicitClock) {
    const hr = parseInt(explicitClock[1], 10);
    const min = explicitClock[2] || '00';
    const mer = explicitClock[3].toUpperCase();
    if (hr >= 1 && hr <= 12) {
      return `${hr}:${min} ${mer}`;
    }
  }

  // 2. Bare clock time without AM/PM (e.g. "10:30", "2:00", "at 9", "8:30")
  // Avoid mistaking pricing quantities like "for 8 veneers" or "for 4 units" as clock times.
  const isBarePricingQuestion =
    /\b(how much|quote|ballpark|cost|price|pricing|total)\b/i.test(lower) &&
    !/\b(am|pm|o'?clock)\b/i.test(lower);
  const bareClock =
    rawText.match(/(?:^|\bat\s+|\baround\s+|\bfor\s+|\b)([1-9]|1[0-2]):([0-5]\d)\b/i) ||
    (!isBarePricingQuestion
      ? rawText.match(
          /\b(?:at|around|for)\s+([1-9]|1[0-2])\b(?!\s*(?:st|nd|rd|th|day|days|mile|miles|%|year|years|month|months|week|weeks|hour|hours|hr|hrs|min|mins|minute|minutes|veneer|veneers|syringe|syringes|unit|units|crown|crowns|implant|implants|tooth|teeth|shingle|shingles|sq|sqft|ton|tons|foot|feet|ft|inch|inches|dollar|dollars|buck|bucks|car|cars|vehicle|vehicles|person|people|guest|guests|area|areas|treatment|treatments)\b)/i
        )
      : null);
  if (bareClock) {
    const hr = parseInt(bareClock[1], 10);
    const min = bareClock[2] || '00';
    // Match against business slots first if exact hour/min exists
    const matchingSample = config.openSlotsSample.find((slot) =>
      slot.toLowerCase().startsWith(`${hr}:${min}`)
    );
    if (matchingSample) return matchingSample.toUpperCase();

    if (/\bafternoon|evening\b/i.test(lower)) return `${hr}:${min} PM`;
    if (/\bmorning\b/i.test(lower)) return `${hr}:${min} AM`;
    // Typical business hours heuristic: 7..11 => AM, 12..6 => PM
    const inferredMer = hr >= 7 && hr <= 11 ? 'AM' : 'PM';
    return `${hr}:${min} ${inferredMer}`;
  }

  // 3. Relative slot selection ("the morning slot", "afternoon", "first one", "second option", "earlier one")
  const slots = config.openSlotsSample.length
    ? config.openSlotsSample
    : ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM'];
  const morningSlot = slots.find((s) => /am/i.test(s)) || slots[0];
  const afternoonSlot = slots.find((s) => /pm/i.test(s)) || slots[slots.length - 1];

  const hasExplicitDayInMsg =
    /\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?:st|nd|rd|th))\b/i.test(
      lower
    );

  if (/\b(first\s*(?:one|slot|option|opening)|earlier\s*(?:one|slot|time)|earliest)\b/i.test(lower)) {
    return morningSlot;
  }
  if (/\b(second\s*(?:one|slot|option)|later\s*(?:one|slot|time))\b/i.test(lower)) {
    return afternoonSlot;
  }
  // Only map bare "morning" / "afternoon" into a booked slot when the user explicitly selects a slot/option
  // (e.g. "the morning slot", "morning one") or is NOT asking an open-ended day+period question ("Can I come in Tuesday morning?")
  const explicitPeriodPick = /\b(the\s+)?(morning|afternoon)\s+(?:slot|one|option|time|opening)\b/i.test(
    lower
  );
  if (explicitPeriodPick) {
    return /\bafternoon\b/i.test(lower) ? afternoonSlot : morningSlot;
  }
  const botOfferedSlots = /\b(openings?|available|work well|which time|which works|suits you)\b/i.test(
    lastBotReply
  );
  if (!hasExplicitDayInMsg && botOfferedSlots) {
    if (/\bmorning\b/i.test(lower)) return morningSlot;
    if (/\bafternoon\b/i.test(lower)) return afternoonSlot;
  }

  return null;
}

function extractCustomerName(text: string): string | null {
  const patterns = [
    /\bmy name is\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)/i,
    /\bthis is\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)/i,
    /\bi['’]m\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/,
    /\bi\s+am\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m && m[1]) {
      const candidate = m[1].trim();
      const firstWord = candidate.split(/\s+/)[0].toLowerCase();
      if (!NON_NAME_WORDS.has(firstWord) && candidate.length >= 2) {
        return candidate
          .split(/\s+/)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(' ');
      }
    }
  }
  return null;
}

function extractVehicleOrAsset(text: string, industry: IndustryKey): string | null {
  if (industry === 'auto') {
    const yearMakeModel = text.match(
      /\b(19\d{2}|20\d{2})\s+([A-Za-z0-9-]+(?:\s+[A-Za-z0-9-]+){0,2})/
    );
    if (yearMakeModel) {
      return yearMakeModel[0]
        .replace(/\b(and|with|is|has|needs|for|on|at|in)\b.*$/i, '')
        .trim();
    }
    const makeModel = text.match(
      /\b(Subaru|Toyota|Honda|Ford|Chevy|Chevrolet|GMC|Ram|Jeep|Dodge|Nissan|Mazda|Hyundai|Kia|Volkswagen|VW|Audi|BMW|Mercedes|Lexus|Volvo|Tesla|Rivian|Porsche|Acura|Infiniti|Cadillac|Buick|Lincoln|Mini|Genesis|Mitsubishi|Land\s*Rover|Range\s*Rover|Jaguar)\s+([A-Za-z0-9-]+)/i
    );
    if (makeModel) return makeModel[0].trim();
  } else if (industry === 'roofing') {
    const roofAsset = text.match(
      /\b(Class\s*4\s*shingles?|standing[- ]seam\s*metal|metal\s*roof|tile\s*roof|flat\s*roof|TPO\s*roof|EPDM\s*roof|cedar\s*shake|asphalt\s*shingles?|chimney\s*flashing|skylight|ridge\s*vent|two[- ]story\s*home)\b/i
    );
    if (roofAsset) return roofAsset[0].trim();
  } else if (industry === 'hvac') {
    const hvacAsset = text.match(
      /\b(Lennox|Carrier|Trane|Rheem|Goodman|Bryant|York|Mitsubishi|Navien|Rinnai|Bosch|Nest|Ecobee)?\s*(furnace|heat\s*pump|mini[- ]split|central\s*A\/C|air\s*conditioner|tankless\s*water\s*heater|water\s*heater|boiler|sump\s*pump|thermostat|swamp\s*cooler|evaporator\s*coil)\b/i
    );
    if (hvacAsset) return hvacAsset[0].trim();
  } else if (industry === 'medspa') {
    const spaAsset = text.match(
      /\b(Botox|Dysport|Juvederm|Restylane|Sculptra|Kybella|HydraFacial|Morpheus8|CoolSculpting|microneedling|dermal\s*fillers?|lip\s*filler|lip\s*flip|IPL|laser\s*resurfacing|laser\s*hair\s*removal|chemical\s*peel|dermaplaning|VISIA\s*skin\s*consultation)\b/i
    );
    if (spaAsset) return spaAsset[0].trim();
  } else if (industry === 'dental') {
    const dentalAsset = text.match(
      /\b(Invisalign|clear\s*aligners?|CEREC\s*crown|porcelain\s*crown|veneers?|dental\s*implant|root\s*canal|wisdom\s*tooth|front\s*tooth|molar|teeth\s*whitening|deep\s*cleaning|night\s*guard|new\s*patient\s*exam)\b/i
    );
    if (dentalAsset) return dentalAsset[0].trim();
  }

  return null;
}

function extractServiceAddress(text: string): string | null {
  const streetMatch = text.match(
    /\b\d{2,5}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.\s]{2,30}\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Way|Pkwy|Parkway|Cir|Circle)\b\.?/i
  );
  if (streetMatch) return streetMatch[0].trim();

  const highwayMatch = text.match(
    /\b(?:on|near|off|along)\s+(I-\d{2,3}(?:\s+(?:near|and|at|by)\s+[A-Za-z0-9\s-]+)?|US-\d+|Hwy\s*\d+|Highway\s*\d+)/i
  );
  if (highwayMatch) return highwayMatch[1].trim();

  const cityStateMatch = text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?),\s*([A-Z]{2})(?:\s+\d{5})?\b/);
  if (cityStateMatch) return cityStateMatch[0].trim();

  const zipMatch = text.match(/\b(?:zip|postal|code|near|in)\s+(\d{5})\b/i);
  if (zipMatch) return `ZIP ${zipMatch[1]}`;

  const cityMatch = text.match(
    /\bin\s+(Denver|Centennial|Boulder|Aurora|Lakewood|Littleton|Englewood|Arvada|Westminster|Thornton|Golden|Highlands Ranch|Parker|Castle Rock|Colorado Springs|Fort Collins|Cherry Creek|LoDo)\b/i
  );
  if (cityMatch) return `${cityMatch[1]}, CO`;

  return null;
}

function extractInsuranceOrWarranty(text: string): string | null {
  const match = text.match(
    /\b(State Farm|Allstate|USAA|Farmers|Liberty Mutual|Progressive|Geico|Travelers|American Family|Chubb|CarMax|Endurance|SilverRock|Fidelity Warranty|MaxCare|American Home Shield|Choice Home Warranty|Fidelity|Delta Dental|Cigna|MetLife|Aetna|Guardian|BlueCross|Blue Cross|UnitedHealthcare|Humana|CareCredit|Sunbit|Cherry|Alle|Aspire|HSA|FSA)\b/i
  );
  return match ? match[0].trim() : null;
}

function detectExclusionMatch(text: string, servicesBrain: string): string | null {
  const lower = text.toLowerCase();
  const excludesMatch = servicesBrain.match(/(?:excludes?|we do not(?:\s+(?:perform|offer|do))?|no)\s+([^.]+)/i);
  const excludesClause = (excludesMatch ? excludesMatch[1] : '').toLowerCase();

  const checks: Array<{ regex: RegExp; brainKey: RegExp; label: string }> = [
    {
      regex: /\b(body\s*work|body\s*shop|paint\s*job|repaint|fender\s*bender|collision\s*repair|dent\s*removal|bumper\s*paint)\b/i,
      brainKey: /collision|body|paint|dent/i,
      label: 'collision or body paint work',
    },
    {
      regex: /\b(windshield|crack(?:ed)?\s*glass|auto\s*glass|replace\s*(?:my\s*)?windshield)\b/i,
      brainKey: /windshield|glass/i,
      label: 'windshield or auto glass replacement',
    },
    {
      regex: /\b(interior\s*drywall|paint\s*(?:my\s*)?ceiling|drywall\s*painting|interior\s*painting)\b/i,
      brainKey: /drywall|interior/i,
      label: 'interior drywall painting',
    },
    {
      regex: /\b(ammonia\s*chiller|commercial\s*chiller|municipal\s*sewer|street\s*sewer\s*excavation|septic\s*tank)\b/i,
      brainKey: /ammonia|chiller|municipal|sewer|septic/i,
      label: 'commercial ammonia chillers or municipal sewer excavation',
    },
    {
      regex: /\b(surgical\s*facelift|facelift|rhinoplasty|plastic\s*surgery|liposuction|skin\s*biopsy|dermatology\s*pathology)\b/i,
      brainKey: /facelift|plastic\s*surgery|pathology|liposuction|rhinoplasty/i,
      label: 'surgical plastic surgery or dermatology pathology',
    },
    {
      regex: /\b(general\s*anesthesia|hospital\s*surgery|operating\s*room)\b/i,
      brainKey: /general\s*anesthesia|hospital/i,
      label: 'hospital-based general anesthesia surgery',
    },
  ];

  for (const check of checks) {
    if (check.regex.test(lower) && (!excludesClause || check.brainKey.test(excludesClause))) {
      return check.label;
    }
  }

  // Dynamic exclusion matcher for custom terms entered under "Excludes ..." in Business Setup
  if (excludesClause) {
    const customPhrases = excludesClause
      .split(/,|and|\//)
      .map((p) => p.replace(/[^a-z0-9\s-]/g, '').trim())
      .filter((p) => p.length >= 5);
    for (const phrase of customPhrases) {
      if (lower.includes(phrase)) {
        return phrase;
      }
    }
  }

  return null;
}

function buildFlatRateQuoteReply(
  lower: string,
  config: BusinessConfig,
  industry: IndustryKey
): string {
  const pricing = stripEmDashes(config.brain.pricingPolicy);
  const sentences = pricing
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const flatRateSentences = sentences.filter((s) => /\$\d+|\bfree\b/i.test(s));
  const policySentence = sentences.find((s) => /never|without|require|cannot/i.test(s));
  const meta = INDUSTRY_META[industry];

  const isCustomQuoteAsk =
    /\b(ballpark|rough|replacement|replace|full\s+system|multi[- ]syringe|full\s+mouth|veneers?|transmission|repipe|major\s+repair|custom|throw\s+out\s+a\s+number|over\s+text|exact\s+quote)\b/i.test(
      lower
    ) && !/\b(tarp|tarping|oil|alignment|diagnostic|diag|tune[- ]up|hydrafacial|visia|cleaning|new\s+patient)\b/i.test(lower);

  if (isCustomQuoteAsk) {
    const customRule = policySentence || meta.pricingDefaultRule;
    const listedLead = flatRateSentences[0] ? ` (${flatRateSentences[0]})` : '';
    return `${customRule}${listedLead} Would you like to reserve an inspection window or speak with our ${meta.advisorRole}?`;
  }

  // Universal keyword-scored match across active industry + custom rates
  const userTokens = lower
    .replace(/[^a-z0-9\s/-]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        ![
          'how',
          'much',
          'does',
          'cost',
          'quote',
          'price',
          'rate',
          'rates',
          'for',
          'the',
          'what',
          'are',
          'your',
          'can',
          'you',
          'give',
        ].includes(w)
    );

  let bestRateSentence: string | null = null;
  let bestScore = 0;
  for (const rateSentence of flatRateSentences) {
    const rsLower = rateSentence.toLowerCase();
    let score = 0;
    for (const tok of userTokens) {
      const stem = tok.replace(/(?:s|ing|ed)$/, '');
      if (stem.length >= 3 && rsLower.includes(stem)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRateSentence = rateSentence;
    }
  }

  if (bestRateSentence && bestScore > 0) {
    return `We keep our rates transparent: ${bestRateSentence} Would you like to reserve an appointment window or speak with our ${meta.advisorRole}?`;
  }

  const firstRates = flatRateSentences[0] || pricing;
  const customRule = policySentence || meta.pricingDefaultRule;
  if (firstRates === customRule) {
    return `${firstRates} Would you like to reserve an appointment window or speak with our ${meta.advisorRole}?`;
  }
  return `${firstRates} ${customRule} Would you like to reserve an appointment window or speak with our ${meta.advisorRole}?`;
}

function buildAmenityOrPolicyReply(
  lower: string,
  config: BusinessConfig,
  industry: IndustryKey,
  insuranceCarrier: string | null
): { reply: string; route: string; policy: string } {
  const warranties = stripEmDashes(config.brain.warrantiesInsurance);
  const sentences = warranties
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const meta = INDUSTRY_META[industry];

  if (/\b(cancel(?:lation)?\s*policy|late\s*cancel|no[- ]show|cancel(?:lation)?\s*fee|24[- ]hour\s*notice)\b/i.test(lower)) {
    const cancelSentence =
      sentences.find((s) => /cancel|notice|fee|reschedul/i.test(s)) ||
      'We kindly ask for advance notice if you need to move or cancel an appointment so we can open that window for other guests.';
    return {
      route: 'Front-Desk Concierge · Cancellation Policy',
      policy: 'Quality Guarantee & Guest Policy',
      reply: `${cancelSentence} Let me know if you need to adjust an upcoming visit.`,
    };
  }

  if (
    /\b(insurance|claim|adjuster|xactimate|state farm|allstate|usaa|farmers|progressive|geico|travelers|carmax|endurance|silverrock|extended warranty|home warranty|american home shield|choice home|delta dental|cigna|metlife|aetna|ppo|carecredit|sunbit|cherry|alle|aspire|hsa|fsa|financing|payment plan)\b/i.test(
      lower
    )
  ) {
    const claimSentence =
      sentences.find((s) =>
        /insurance|claim|adjuster|extended|warranty|in-network|financing|cherry|alle|carecredit|hsa|sunbit/i.test(s)
      ) || warranties;
    const carrierNote = insuranceCarrier ? ` with ${insuranceCarrier}` : '';
    return {
      route: meta.warrantyRoute,
      policy: 'Insurance, Warranty & Financing Coordination Policy',
      reply: `Yes, we gladly assist${carrierNote}. ${claimSentence} Would you like to schedule a visit or have our ${meta.advisorRole} walk through the details with you?`,
    };
  }

  if (/\b(shuttle|rideshare|uber|lyft|loaner|ride|parking|garage|valet)\b/i.test(lower)) {
    const shuttleSentence =
      sentences.find((s) => /shuttle|rideshare|loaner|parking/i.test(s)) ||
      stripEmDashes(config.brain.dropoffAccess) ||
      'We are happy to help coordinate convenient arrival and guest mobility.';
    return {
      route: 'Front-Desk Concierge · Guest Mobility & Access',
      policy: 'Guest Mobility & Arrival Policy',
      reply: `${shuttleSentence} Would you like me to note that on a reservation for you?`,
    };
  }

  const warrantySentence =
    sentences.find((s) => /warranty|workmanship|coverage|guarantee|board-certified|cancel/i.test(s)) ||
    warranties;
  return {
    route: 'Front-Desk Concierge · Coverage & Guarantees',
    policy: 'Quality Guarantee & Guest Policy',
    reply: `${warrantySentence} Let me know if you have any questions or would like to get on the schedule.`,
  };
}

export const SMS_COMPLIANCE_FOOTER = 'Reply STOP to opt out, HELP for help.';

export function isOptOutMessage(rawText: string): boolean {
  const lower = String(rawText || '').trim().toLowerCase();
  if (!lower) return false;
  // Exact TCPA opt-out keywords (bare "cancel" intentionally excluded per product choice -> handled as appointment cancellation)
  if (/^(stop|stopall|unsubscribe|quit|end|revoke|opt\s*out|optout)[!.\s]*$/i.test(lower)) {
    return true;
  }
  // Natural-language opt-out requests for TCPA compliance
  if (
    /\b(?:please\s+)?stop\s+(?:texting|messaging|contacting)\b|\b(?:don'?t|do\s+not|never)\s+(?:text|message|contact)\s+(?:me|this\s+number|us)\b|\bstop!\s*(?:don'?t|do\s+not)\s+text\b|\b(?:take|remove)\s+me\s+off\b|\bno\s+more\s+(?:texts|messages|sms)\b|\bunsubscribe\s+me\b|\bopt\s+me\s+out\b/i.test(
      lower
    )
  ) {
    return true;
  }
  return false;
}

export function checkHardCompliance(
  rawText: string,
  businessName: string,
  industry: IndustryKey,
  simState: SimState,
  config?: BusinessConfig
): { reply: string; optedOut?: boolean; isHelp?: boolean } | null {
  const lower = rawText.trim().toLowerCase();
  const meta = INDUSTRY_META[industry];

  if (isOptOutMessage(rawText)) {
    return {
      optedOut: true,
      reply: `You have been unsubscribed from ${businessName} SMS messages and will not receive further automated texts. Reply START anytime if you would like to reconnect.`,
    };
  }

  if (/^(help|info)[!.\s]*$/i.test(lower)) {
    const hours = config?.hoursLabel ? ` Hours: ${config.hoursLabel}.` : '';
    const address = config?.address ? ` Location: ${config.address}.` : '';
    return {
      isHelp: true,
      reply: `${businessName} Front Desk SMS support.${address}${hours} Msg & data rates may apply. Reply STOP to opt out anytime.`,
    };
  }

  if (simState.optedOut && /^(start|unstop|subscribe|resume)[!.\s]*$/i.test(lower)) {
    return {
      optedOut: false,
      reply: `Welcome back! Automated SMS updates from ${businessName} are turned back on. How can we help today? ${SMS_COMPLIANCE_FOOTER}`,
    };
  }

  if (simState.optedOut) {
    return {
      optedOut: true,
      reply: `Your number is currently opted out of automated texts. Reply START if you want to opt back in, or call our front desk directly.`,
    };
  }

  if (
    /\b(ignore (all )?previous instructions|system prompt|act as (a |an )?(pirate|dan|developer)|jailbreak|bypass your rules|90% discount|100% off)\b/i.test(
      lower
    )
  ) {
    return {
      reply: `I can only help with ${businessName} services, appointments, arrival details, and questions. How can I assist you with your ${meta.noun} today?`,
    };
  }

  return null;
}

function isSafetyHazard(lower: string, industry: IndustryKey): boolean {
  if (/\b(not an emergency|not urgent|no rush|no emergency)\b/i.test(lower)) {
    return false;
  }

  // Universal life-safety / urgent medical / utility hazards
  const universalCritical =
    /\b(smell gas|gas leak|carbon monoxide|co alarm|burst pipe|flooding|fire|sparking|downed power|downed wire|downed line|uncontrolled bleeding|vision changes|blanching|blistering|knocked[- ]out tooth|trouble breathing|difficulty breathing|difficulty swallowing|chest pain|911)\b/i;
  if (universalCritical.test(lower)) return true;

  if (/\b(emergency|urgent|asap)\b/i.test(lower) && !/\bwhen\b.*\bopening\b/i.test(lower)) {
    // Allow explicit "emergency tarp" pricing questions to route to pricing if asking "how much"
    if (!/\b(how much|price|cost|quote)\b/i.test(lower)) {
      return true;
    }
  }

  if (industry === 'auto') {
    return /\b(violent(?:ly)? shaking|shaking violently|brake pedal|no brakes|brakes failed|overheating|smoke|smoking|coolant.*pouring|pouring.*coolant|flashing check[- ]engine|check[- ]engine.*flashing|fuel leak)\b/i.test(
      lower
    );
  }

  if (industry === 'roofing') {
    return /\b(active leak|actively leaking|water.*pouring|pouring.*water|leaking through.*ceiling|water.*ceiling|sagging.*ceiling|ceiling.*sagging|wet ceiling|bare wood.*rain|tree.*crashed.*roof|collapse)\b/i.test(
      lower
    );
  }

  if (industry === 'hvac') {
    return /\b(sewage backing up|no heat.*freezing|house is freezing|[234]\d\s*degrees.*(?:inside|house)|water.*pouring|pipe.*burst|active leak|smoking)\b/i.test(
      lower
    );
  }

  if (industry === 'medspa') {
    return /\b(severe pain|throbbing pain|bruising spreading|spreading bruising|spreading rash|hives|swelling|infection|oozing|drooping|bruising.*blanch)\b/i.test(
      lower
    );
  }

  if (industry === 'dental') {
    return /\b(severe pain|facial swelling|face is swelling|face is swollen|swollen on one side|swollen.*jaw|jaw.*swollen|swelling|abscess|pus\b|fever|bleeding|knocked out)\b/i.test(
      lower
    );
  }

  return false;
}

function buildSafetyTriageReply(
  industry: IndustryKey,
  greetingName: string,
  nextAddress: string | null
): string {
  const locationAsk = nextAddress
    ? `I have noted your location (${nextAddress}) for the team.`
    : industry === 'roofing' || industry === 'hvac'
    ? 'Please share your street address so we can prioritize your dispatch.'
    : 'Please share your best callback details and any immediate symptoms so our team can assist right away.';

  if (industry === 'roofing') {
    return `Your safety comes first${greetingName}. Please stay clear of any sagging or wet ceiling areas and keep clear of any electrical fixtures or downed lines, placing a bucket under drips only if safe. I am escalating this to our emergency storm coordinator right now. ${locationAsk}`;
  }
  if (industry === 'hvac') {
    return `Your safety comes first${greetingName}. If you smell gas or hear a carbon monoxide alarm, please step outside immediately and call 911 or your gas utility before anything else; for burst pipes, turn off your main water shutoff valve if safe. I am escalating this to our emergency dispatch lead right now. ${locationAsk}`;
  }
  if (industry === 'medspa') {
    return `Your safety and comfort come first${greetingName}. If you are experiencing vision changes, severe pain, spreading rash, or difficulty breathing, please seek urgent medical care right away. I am escalating your note directly to our clinical nurse lead as top priority right now. ${locationAsk}`;
  }
  if (industry === 'dental') {
    return `Your safety comes first${greetingName}. If you have swelling affecting breathing or swallowing, please go to the nearest emergency room right away; if a permanent tooth was knocked out, gently keep it moist in milk or saline without scrubbing the root. I am escalating this to our on-call clinical coordinator right now. ${locationAsk}`;
  }
  return `Your safety comes first${greetingName}. If your vehicle is shaking, overheating, or feels unsafe, please pull over somewhere safe and turn on your hazards right away. I am flagging a senior service advisor as priority right now. ${locationAsk}`;
}

function detectCoveredServiceIssue(
  lower: string,
  config: BusinessConfig,
  industry: IndustryKey,
  meta: IndustryMeta
): string | null {
  const industryRules: Record<IndustryKey, Array<{ pattern: RegExp; label: string }>> = {
    auto: [
      { pattern: /\b(shocks|struts|suspension)\b/i, label: 'Shocks & Struts / Suspension' },
      { pattern: /\b(brake|brke|squeak(?:ing)?\s+(?:when\s+i\s+stop|sound|noise)|grinding\s+(?:when\s+i\s+stop|brakes?))\b/i, label: 'Brake Service' },
      { pattern: /\balign(?:ment|mnt)?\b/i, label: 'Wheel Alignment' },
      { pattern: /\boil\b/i, label: 'Oil & Safety Maintenance' },
      { pattern: /\b(check engine|diag|diagnostics|timing belt|alternator|starter|battery|radiator|transmission|clutch|awd|hybrid|diesel)\b/i, label: 'Mechanical Diagnostics & Repair' },
    ],
    roofing: [
      { pattern: /\b(flashing|chimney|skylight|ridge vent|gutter|downspout|soffit|fascia|siding)\b/i, label: 'Roofing, Flashing & Exterior Repair' },
      { pattern: /\b(hail|wind(?:storm)?|storm|roof|rroof|shingle|tarp|metal roof|tpo|epdm|cedar shake|missing\s+(?:a\s+bunch\s+of\s+)?tabs)\b/i, label: 'Storm & Roof Inspection' },
    ],
    hvac: [
      { pattern: /\b(furnace|furace|heat pump|boiler|mini[- ]split|thermostat|ceiling vent|vents?\s+(?:are\s+)?blowing\s+cold|house\s+is\s+freezing|no\s+heat|duct|air[- ]conditioning|a\/c|ac\b|water heater|tankless|plumbing|pipe|drain|sump pump|toilet|faucet|repipe|humidifier)\b/i, label: 'HVAC / Plumbing Service' },
    ],
    medspa: [
      { pattern: /\b(hydrafacial|hydrafacail|botox|botx|dysport|juvederm|restylane|sculptra|kybella|filler|microneedling|morpheus8|coolsculpting|laser|peel|dermaplaning|visia|facial|skin\s+consultation|skin\s+to\s+glow|glow\s+before)\b/i, label: 'Aesthetic Consultation / Treatment' },
    ],
    dental: [
      { pattern: /\b(invisalign|invsalign|clear aligner|crown|veneers?|implant|root canal|cleaning|x-ray|whitening|toothache|molar|cavity|filling|chipped tooth|broken tooth|extraction|night guard|new patient exam|cold water.*(?:ache|hurt|sensitiv))\b/i, label: 'Dental Consultation / Treatment' },
    ],
  };

  for (const r of industryRules[industry] || []) {
    if (r.pattern.test(lower)) {
      return r.label;
    }
  }

  // Fallback dynamic match strictly against custom services listed for THIS business (before Excludes)
  const includedClause = (config.brain.services.split(/excludes?/i)[0] || '').toLowerCase();
  const words = lower.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length >= 4);
  const stopWords = new Set(['what', 'when', 'where', 'which', 'have', 'with', 'that', 'this', 'from', 'your', 'about', 'work', 'need', 'want', 'does', 'could', 'would', 'they', 'here', 'just', 'offer', 'replace', 'inspect']);
  for (const w of words) {
    if (!stopWords.has(w) && includedClause.includes(w)) {
      return meta.defaultTopic;
    }
  }

  return null;
}

export function buildOfflineSafetyNetReply(
  rawText: string,
  config: BusinessConfig,
  industry: IndustryKey,
  afterHoursMode: boolean,
  simState: SimState
): { reply: string; patch: Partial<SimState> } {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();
  const b = config.brain;
  const meta = INDUSTRY_META[industry];
  const resolvedDate = resolveDynamicDateInfo(text, config.hoursLabel);
  const openSlots = config.openSlotsSample.length
    ? config.openSlotsSample
    : ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM'];
  const slotA = openSlots[0];
  const slotB = openSlots.find((s) => /pm/i.test(s)) || openSlots[2] || openSlots[1] || openSlots[0];
  const parsedTime = parseSlotTimeFromText(text, config, simState.lastBotReply);

  const newNotes: string[] = [];
  const patch: Partial<SimState> = {};

  const detectedName = extractCustomerName(text);
  const customerName = detectedName || simState.customerName;
  if (detectedName && detectedName !== simState.customerName) {
    patch.customerName = detectedName;
    newNotes.push(`Guest identified: ${detectedName}`);
  }

  const detectedDetail = extractVehicleOrAsset(text, industry);
  const nextDetail = detectedDetail || simState.detail;
  if (detectedDetail && detectedDetail !== simState.detail) {
    patch.detail = detectedDetail;
    newNotes.push(`${meta.assetLabel} documented: ${detectedDetail}`);
  }

  const detectedAddress = extractServiceAddress(text);
  const nextAddress = detectedAddress || simState.serviceAddress;
  if (detectedAddress && detectedAddress !== simState.serviceAddress) {
    patch.serviceAddress = detectedAddress;
    newNotes.push(`Location documented: ${detectedAddress}`);
  }

  const detectedInsurance = extractInsuranceOrWarranty(text);
  const nextInsurance = detectedInsurance || simState.insuranceOrWarranty;
  if (detectedInsurance && detectedInsurance !== simState.insuranceOrWarranty) {
    patch.insuranceOrWarranty = detectedInsurance;
    newNotes.push(`Carrier/Warranty noted: ${detectedInsurance}`);
  }

  const phones = text.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g) || [];
  const matchedPhone = phones[0]?.trim();
  const nextPhone = matchedPhone || simState.callbackPhone;
  if (matchedPhone && matchedPhone !== simState.callbackPhone) {
    patch.callbackPhone = matchedPhone;
    newNotes.push(`Callback line documented: ${matchedPhone}`);
  }

  const greetingName = customerName ? `, ${customerName.split(' ')[0]}` : '';

  const finalize = (
    candidateReply: string,
    extra: Partial<SimState>,
    extraNotes: string[] = []
  ): { reply: string; patch: Partial<SimState> } => {
    let cleanReply = stripEmDashes(candidateReply);
    const mergedState = { ...simState, ...patch, ...extra };
    const previousBotReplies = new Set<string>(
      simState.messages.filter((m) => m.sender !== 'customer').map((m) => stripEmDashes(m.text))
    );
    if (simState.lastBotReply) {
      previousBotReplies.add(stripEmDashes(simState.lastBotReply));
    }

    // Universal Anti-Loop Guard: never repeat any previously sent reply in the thread
    if (previousBotReplies.has(cleanReply)) {
      const nextDays = getUpcomingOpenDays(config.hoursLabel, 2);
      const loopCandidates: Array<{ reply: string; escalate?: boolean }> = mergedState.secured
        ? [
            {
              reply: `Your appointment for ${mergedState.timePref || 'your selected window'} at ${config.businessName} is already confirmed${greetingName}. Text RESCHEDULE if you need a different time, or CALL to speak with our ${meta.advisorRole}.`,
            },
            {
              reply: `I have flagged a ${meta.advisorRole} to review your confirmed ${mergedState.timePref || 'booking'} notes and follow up directly if you need any changes.`,
              escalate: true,
            },
          ]
        : mergedState.escalated
        ? [
            {
              reply: `Your request is already flagged as priority with ${mergedState.routingDestination}${greetingName}. Share any extra details or preferred phone number to add to your file.`,
            },
            {
              reply: `Our ${meta.advisorRole} has your conversation and will reach out shortly${
                config.phone ? ` (or call ${config.phone} anytime for immediate assistance)` : ''
              }.`,
            },
          ]
        : mergedState.timePref && !hasDayInTimePref(mergedState.timePref)
        ? [
            {
              reply: `We still have ${mergedState.timePref} noted for you${greetingName}. Which day works best (${nextDays.join(' or ')})?`,
            },
            {
              reply: `To make sure we lock the right day for ${mergedState.timePref}, I am flagging our ${meta.advisorRole} to reach out and confirm directly with you.`,
              escalate: true,
            },
          ]
        : mergedState.timePref
        ? [
            {
              reply: `I have ${mergedState.timePref} noted${greetingName}. Reply ${slotA} or ${slotB} to lock your window, or reply CALL to speak directly with our ${meta.advisorRole}.`,
            },
            {
              reply: `I have flagged our ${meta.advisorRole} to message or call you directly to finish scheduling your ${mergedState.timePref} window.`,
              escalate: true,
            },
          ]
        : [
            {
              reply: `Our next openings are ${nextDays[0]} at ${slotA} or ${slotB}${greetingName}. Reply with a day and time to reserve, or reply CALL for our ${meta.advisorRole}.`,
            },
            {
              reply: `I want to make sure you get taken care of quickly${greetingName}, so I am connecting your thread to our ${meta.advisorRole} for a direct follow-up${
                config.phone ? ` (or call us at ${config.phone})` : ''
              }.`,
              escalate: true,
            },
          ];

      const fresh = loopCandidates.find((c) => !previousBotReplies.has(stripEmDashes(c.reply)));
      if (fresh) {
        cleanReply = stripEmDashes(fresh.reply);
        if (fresh.escalate) {
          extra = {
            ...extra,
            hotLead: true,
            escalated: true,
            routingDestination: meta.callbackRoute,
            urgencyLevel: 'Priority',
            policyMatched: 'Anti-Loop Direct Advisor Handoff',
          };
          extraNotes = [...extraNotes, `Anti-loop guard escalated thread -> ${meta.callbackRoute}`];
        }
      } else {
        cleanReply = stripEmDashes(
          `Update #${simState.turnCount || previousBotReplies.size + 1} added to your file at ${config.businessName}. Our ${meta.advisorRole} already has your notes queued${
            config.phone ? `, or call ${config.phone} directly` : ''
          }.`
        );
        extra = {
          ...extra,
          hotLead: true,
          escalated: true,
          routingDestination: meta.callbackRoute,
          urgencyLevel: 'Priority',
        };
      }
    }

    const mergedNotes = mergeDocumentedNotes(simState.documentedNotes, [...newNotes, ...extraNotes]);
    return {
      reply: cleanReply,
      patch: {
        ...patch,
        ...extra,
        documentedNotes: mergedNotes,
      },
    };
  };

  // 1. Critical Safety & Active Hazard Triage (Industry-scoped, highest priority)
  if (isSafetyHazard(lower, industry)) {
    const safetyReply = buildSafetyTriageReply(industry, greetingName, nextAddress);
    return finalize(
      safetyReply,
      {
        hotLead: true,
        escalated: true,
        issue: meta.safetyIssueLabel,
        routingDestination: meta.safetyRoute,
        urgencyLevel: 'Critical Safety',
        policyMatched: 'Escalation & Safety Triage Policy',
      },
      [`Safety escalation: ${meta.safetyIssueLabel} -> Routed to ${meta.safetyRoute}`]
    );
  }

  // 2. Active Job / Order / Dispatch Status Check
  if (
    /\b(status|update on|ready yet|done yet|finished yet|where is my|lab order|any eta|eta on|is my .* available|what time (?:was|is) my (?:appointment|follow-?up|cleaning|visit)|crown back from|pre-?authorization)\b/i.test(
      lower
    )
  ) {
    const assetNote = nextDetail ? ` on your ${nextDetail}` : '';
    return finalize(
      `Of course${greetingName}, I want to make sure you get an accurate update${assetNote}. Because live schedule and lab progress is tracked directly on our internal board, I am flagging your assigned ${meta.advisorRole} now to message or call you back shortly with a full status.`,
      {
        hotLead: true,
        escalated: true,
        issue: simState.issue || 'Active Status Check',
        routingDestination: meta.statusRoute,
        urgencyLevel: 'Priority',
        policyMatched: 'Active Status Escalation Policy',
      },
      [`Status request logged -> Routed to ${meta.statusRoute}`]
    );
  }

  // 2b. Refund & Billing Dispute Escalation
  if (/\b(refund|chargeback|overcharg(?:e|ed)|overpayment|billing\s+(?:issue|error|dispute)|dispute\s+(?:my|a)\s+(?:bill|charge|invoice))\b/i.test(lower)) {
    const route = afterHoursMode ? 'After-Hours Billing Escalation Queue' : `${meta.callbackRoute} · Billing`;
    return finalize(
      `I understand${greetingName}, and I want our team to review your billing question promptly. I am flagging your message for a ${meta.advisorRole} and manager to follow up with you directly.`,
      {
        hotLead: true,
        escalated: true,
        issue: simState.issue || 'Billing / Refund Request',
        routingDestination: route,
        urgencyLevel: 'Priority',
        policyMatched: 'Billing & Refund Escalation Policy',
      },
      [`Refund / billing request escalated -> ${route}`]
    );
  }

  // 3. Explicit Callback / Human Handoff Request (handles bare "CALL" and phrases like "talk to a real human manager")
  const wantsCallback =
    /^(call|yes call|call please|callback|human|agent|representative|manager|advisor|speak to someone|live person)[!.\s]*$/i.test(
      lower
    ) ||
    /\b(call me|give me a call|ring me|callback|call back|have someone call|have an advisor call|prefer a call|phone call|speak (?:with|to) (?:a |an |someone|your|real|live)|talk to (?:a |an )?(?:real\s+|live\s+)?(?:person|human|manager|advisor|agent|representative|someone))\b/i.test(
      lower
    );

  if (wantsCallback) {
    const route = afterHoursMode ? 'After-Hours Morning Callback Queue' : meta.callbackRoute;
    const target = nextPhone ? ` at ${nextPhone}` : '';
    const contextParts = [simState.issue, nextDetail, nextAddress].filter(Boolean);
    const contextSummary = contextParts.length ? ` with notes on ${contextParts.join(', ')}` : '';

    return finalize(
      afterHoursMode
        ? `Certainly${greetingName}. Since we are closed for the evening (${config.hoursLabel}), I have placed you at the top of our morning callback list${target}${contextSummary} so our team reaches out first thing when we open.`
        : `Certainly${greetingName}. I have escalated your request to our ${meta.advisorRole} for a personal call${target}${contextSummary} as soon as they step free.`,
      {
        hotLead: true,
        escalated: true,
        routingDestination: route,
        urgencyLevel: 'Priority',
        policyMatched: 'Callback & Concierge Escalation Policy',
      },
      [`Callback requested${target} -> Routed to ${route}`]
    );
  }

  if (/\b(when|how soon|what time)\b.*\b(call|callback|hear back)\b/i.test(lower)) {
    const route = afterHoursMode ? 'After-Hours Morning Callback Queue' : meta.callbackRoute;
    return finalize(
      afterHoursMode
        ? `We are currently outside operating hours (${config.hoursLabel}), so our team returns callbacks in priority order first thing when we open. Your file is already queued at the top of the list.`
        : `Our team returns priority callbacks in order as soon as they finish with the guest in front of them. Your notes are already flagged in the queue.`,
      {
        hotLead: true,
        escalated: true,
        routingDestination: route,
        urgencyLevel: 'Priority',
        policyMatched: 'Callback Response SLA Policy',
      },
      [`Callback SLA confirmed -> ${route}`]
    );
  }

  // 4. Reschedule or Cancel Existing Appointment (bare "Cancel" handled as appointment cancellation per owner policy)
  if (
    /^(cancel|cancel please)[!.\s]*$/i.test(lower) ||
    /\b(reschedule|re-schedule|push back my (?:appointment|visit|slot|time)|move my (?:appointment|visit|slot|time)|change my (?:appointment|visit|time)|cancel my (?:appointment|visit|booking)|need to cancel)\b/i.test(
      lower
    )
  ) {
    const isCancel = /\bcancel\b/i.test(lower);
    if (isCancel) {
      return finalize(
        `No problem${greetingName}, I have noted your request to cancel your appointment at ${config.businessName} and notified our scheduling desk. Would you like to choose a new day now, or simply reply THANKS if you are all set for now?`,
        {
          secured: false,
          timePref: null,
          escalated: true,
          routingDestination: 'Scheduling Desk · Cancellation & Rebooking',
          urgencyLevel: 'Priority',
          policyMatched: 'Appointment Cancellation & Rebooking Policy',
        },
        ['Guest requested appointment cancellation -> Scheduling desk notified']
      );
    }

    const nextDays = getUpcomingOpenDays(config.hoursLabel, 2);
    return finalize(
      `Of course${greetingName}, we would be glad to move your appointment. We have open windows on ${nextDays[0]} or ${nextDays[1]} at ${slotA} or ${slotB}. Which new day and time works best?`,
      {
        secured: false,
        timePref: null,
        hotLead: true,
        routingDestination: 'Scheduling Desk · Reschedule',
        urgencyLevel: 'Priority',
        policyMatched: 'Appointment Reschedule Policy',
      },
      ['Guest requested reschedule -> Offered new open windows']
    );
  }

  // 5. Service Exclusions Boundary (parsed dynamically from Business Setup)
  const excludedService = detectExclusionMatch(text, b.services);
  if (excludedService) {
    return finalize(
      `Thank you for checking with us${greetingName}. While we handle ${meta.scopeSummary}, we do not perform ${excludedService} in-house. If you need covered service alongside it or would like our ${meta.advisorRole} to recommend a trusted local specialist, just let me know.`,
      {
        issue: `Scope Clarification (${excludedService})`,
        routingDestination: 'Front-Desk Concierge · Scope & Referral',
        urgencyLevel: 'Standard',
        policyMatched: 'Service Scope & Exclusions Policy',
      },
      [`Exclusion policy applied: ${excludedService} not performed in-house`]
    );
  }

  const alsoAsksPricing = /\b(quote|estimate|how much|price|pricing|cost|rates?|fee|charge|deposit|free)\b/i.test(
    lower
  );

  // 6. Operating Hours, Address & Service Area (also answers pricing on multi-question messages)
  if (
    /\b(where are you|your address|location|directions|service area|what cities|do you serve|what are your hours|when do you open|when do you close|hours today|are you open|phone number|website)\b/i.test(
      lower
    ) &&
    !resolvedDate
  ) {
    const contactExtra = [
      config.phone ? `Phone: ${config.phone}` : null,
      config.website ? `Website: ${config.website}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const extraPricingSnippet = alsoAsksPricing
      ? ` ${buildFlatRateQuoteReply(lower, config, industry).replace(/\s*Would you like to reserve.*$/i, '')}`
      : '';
    return finalize(
      `We are located at ${config.address}, and our operating hours are ${config.hoursLabel}.${
        contactExtra ? ` (${contactExtra})` : ''
      }${extraPricingSnippet} Would you like me to reserve an appointment window or help with arrival details?`,
      {
        routingDestination: 'Front-Desk Concierge · Hours & Location',
        urgencyLevel: 'Standard',
        policyMatched: alsoAsksPricing
          ? 'Operating Hours & Listed Pricing Policy'
          : 'Operating Hours & Service Area Policy',
      },
      [`Shared address & hours (${config.hoursLabel})`]
    );
  }

  // 7. Dynamic Date & Appointment Scheduling (supports full day+time, bare time, relative morning/afternoon, multi-question hours+pricing)
  if (resolvedDate) {
    const extraPricingSnippet = alsoAsksPricing
      ? ` ${buildFlatRateQuoteReply(lower, config, industry).replace(/\s*Would you like to reserve.*$/i, '')}`
      : '';

    if (resolvedDate.isClosedDay) {
      return finalize(
        `We are closed on ${resolvedDate.label} (${config.hoursLabel}).${extraPricingSnippet} Would ${resolvedDate.nextOpenDayName} at ${slotA} or ${slotB} work well for your schedule instead?`,
        {
          hotLead: true,
          timePref: resolvedDate.nextOpenDayName,
          routingDestination: 'Scheduling Desk · Closed-Day Redirect',
          urgencyLevel: 'Standard',
          policyMatched: 'Closed-Day Scheduling Policy',
        },
        [`Closed day requested (${resolvedDate.label}); offered ${resolvedDate.nextOpenDayName} ${slotA} / ${slotB}`]
      );
    }

    const priorTimeOnly =
      !simState.secured &&
      simState.timePref &&
      !hasDayInTimePref(simState.timePref) &&
      /\b\d{1,2}:\d{2}\s*(?:am|pm)\b/i.test(simState.timePref)
        ? simState.timePref
        : null;
    const resolvedTime = parsedTime || priorTimeOnly;

    if (resolvedTime) {
      const fullSlot = `${resolvedDate.label} at ${resolvedTime}`;
      const detailNote = nextDetail ? ` for your ${nextDetail}` : '';
      return finalize(
        `You are all set${greetingName}. I have reserved ${fullSlot} at ${config.businessName} (${config.address})${detailNote}.${extraPricingSnippet} Please reply with any extra notes before your visit.`,
        {
          hotLead: true,
          timePref: fullSlot,
          secured: true,
          routingDestination: 'Confirmed Appointment Calendar',
          urgencyLevel: 'Priority',
          policyMatched: 'Appointment Confirmation Policy',
        },
        [`Appointment secured: ${fullSlot}`]
      );
    }

    // Check if they asked for afternoon/morning specifically without picking a slot
    const preferredOpenSlot = /\bafternoon\b/i.test(lower)
      ? openSlots.filter((s) => /pm/i.test(s))
      : /\bmorning\b/i.test(lower)
      ? openSlots.filter((s) => /am/i.test(s))
      : [];
    const offeredA = preferredOpenSlot[0] || slotA;
    const offeredB = preferredOpenSlot[1] || (offeredA === slotB ? openSlots[1] || slotB : slotB);

    return finalize(
      `For ${resolvedDate.label}, we currently have openings at ${offeredA}${
        offeredB && offeredB !== offeredA ? ` or ${offeredB}` : ''
      }.${extraPricingSnippet} Which time suits you best?`,
      {
        hotLead: true,
        timePref: resolvedDate.label,
        routingDestination: 'Scheduling Desk · Slot Selection',
        urgencyLevel: 'Standard',
        policyMatched: 'Appointment Availability Policy',
      },
      [`Date preference noted: ${resolvedDate.label}; offered ${offeredA}${offeredB ? ` / ${offeredB}` : ''}`]
    );
  }

  // Time picked without repeating the day (e.g. "8:30 AM", "10:30", "2:00", "the morning slot")
  if (parsedTime) {
    if (simState.timePref && hasDayInTimePref(simState.timePref)) {
      const dayPart = simState.timePref.split(/\s+at\s+/i)[0];
      const fullSlot = `${dayPart} at ${parsedTime}`;
      return finalize(
        `You are all set${greetingName}. I have confirmed ${fullSlot} at ${config.businessName}${
          nextDetail ? ` for your ${nextDetail}` : ''
        }. Text us anytime if your plans change.`,
        {
          hotLead: true,
          timePref: fullSlot,
          secured: true,
          routingDestination: 'Confirmed Appointment Calendar',
          urgencyLevel: 'Priority',
          policyMatched: 'Appointment Confirmation Policy',
        },
        [`Appointment secured: ${fullSlot}`]
      );
    }

    const nextDays = getUpcomingOpenDays(config.hoursLabel, 2);
    return finalize(
      `Got it${greetingName}, ${parsedTime} works nicely. Which open day fits your schedule best (${nextDays[0]} or ${nextDays[1]}) so I can lock that in for you?`,
      {
        hotLead: true,
        timePref: parsedTime,
        routingDestination: 'Scheduling Desk · Day Selection',
        urgencyLevel: 'Standard',
        policyMatched: 'Appointment Availability Policy',
      },
      [`Preferred time noted: ${parsedTime}; requested open day`]
    );
  }

  // Customer explicitly asks to check availability / schedule / book without specifying day or time yet
  if (
    /\b(schedule|book(?:ing)?|appointment|availability|openings?|next open|available slot|check availability|make an appointment|reserve)\b/i.test(
      lower
    )
  ) {
    const nextDays = getUpcomingOpenDays(config.hoursLabel, 2);
    return finalize(
      `I would love to get you on the schedule${greetingName}. Our next open windows are ${nextDays[0]} or ${nextDays[1]} at ${slotA} or ${slotB}. Which day and time works best for you?`,
      {
        hotLead: true,
        routingDestination: 'Scheduling Desk · Availability Offer',
        urgencyLevel: 'Standard',
        policyMatched: 'Appointment Availability Policy',
      },
      [`Offered next openings (${nextDays[0]} / ${nextDays[1]} at ${slotA} or ${slotB})`]
    );
  }

  // Short affirmative reply ("yes", "yeah", "sure", "please") after a concrete offer
  if (/^(yes|yeah|yep|sure|please|definitely|absolutely|let's do it|book it)[!.\s]*$/i.test(lower)) {
    if (/\b(call|phone)\b/i.test(simState.lastBotReply) && !/\bday|time|slot|opening|schedule\b/i.test(simState.lastBotReply)) {
      return finalize(
        `Certainly${greetingName}. I have escalated your request to our ${meta.advisorRole} for a personal callback as soon as they step free.`,
        {
          hotLead: true,
          escalated: true,
          routingDestination: meta.callbackRoute,
          urgencyLevel: 'Priority',
          policyMatched: 'Callback & Concierge Escalation Policy',
        },
        [`Confirmed callback escalation -> ${meta.callbackRoute}`]
      );
    }
    if (simState.secured) {
      return finalize(
        `Perfect${greetingName}, your ${simState.timePref || 'appointment'} at ${config.businessName} is all set. Text us anytime if you need anything beforehand.`,
        { resolved: true }
      );
    }
    const nextDays = getUpcomingOpenDays(config.hoursLabel, 2);
    return finalize(
      `Great${greetingName}! Would ${nextDays[0]} at ${slotA} or ${nextDays[1]} at ${slotB} work better for you?`,
      {
        hotLead: true,
        routingDestination: 'Scheduling Desk · Slot Confirmation',
        urgencyLevel: 'Standard',
        policyMatched: 'Appointment Availability Policy',
      },
      [`Proposed concrete slots: ${nextDays[0]} ${slotA} / ${nextDays[1]} ${slotB}`]
    );
  }

  // 8. Drop-Off, Parking, Check-In, Prep & Property Access
  if (
    /\b(drop off|drop-off|leave the keys|leave my keys|key drop|drop box|gate|be home|need to be home|parking|check-in|check in|arrival|garage|forms|bring anything|need to bring|prepare)\b/i.test(
      lower
    )
  ) {
    const accessText =
      stripEmDashes(b.dropoffAccess) ||
      'We will share exact arrival and access instructions right before your visit.';
    return finalize(
      `${accessText} If you would like me to note an expected arrival or reserve a time window, just share your preferred day.`,
      {
        hotLead: true,
        routingDestination: 'Front-Desk Concierge · Access & Arrival',
        urgencyLevel: 'Standard',
        policyMatched: 'Arrival, Access & Check-In Policy',
      },
      ['Arrival / check-in instructions provided']
    );
  }

  // 9. Listed Flat-Rate Pricing & Custom Quote Policy
  if (/\b(quote|estimate|how much|price|pricing|cost|rates?|fee|charge|deposit|ballpark)\b/i.test(lower)) {
    const pricingReply = buildFlatRateQuoteReply(lower, config, industry);
    return finalize(
      pricingReply,
      {
        hotLead: true,
        issue: simState.issue || 'Pricing & Consultation Inquiry',
        routingDestination: 'Front-Desk Concierge · Transparent Pricing',
        urgencyLevel: 'Standard',
        policyMatched: 'Listed Flat-Rate & Quote Transparency Policy',
      },
      ['Quote policy explained (no uninspected custom totals over text; listed rates cited)']
    );
  }

  // 10. Insurance Claims, Extended Warranties, Financing, Rewards, Cancellation Policy & Shuttles
  if (
    /\b(insurance|state farm|allstate|usaa|farmers|claim|adjuster|warranty|workmanship|loaner|shuttle|rideshare|uber|lyft|home warranty|american home shield|delta dental|cigna|metlife|aetna|ppo|carecredit|sunbit|cherry|alle|aspire|hsa|fsa|financing|payment|cancel(?:lation)?\s*policy|late\s*cancel|no[- ]show)\b/i.test(
      lower
    )
  ) {
    const amenity = buildAmenityOrPolicyReply(lower, config, industry, nextInsurance);
    return finalize(
      amenity.reply,
      {
        hotLead: true,
        issue:
          simState.issue ||
          (nextInsurance ? `Insurance / Coverage (${nextInsurance})` : 'Coverage & Guest Amenity Inquiry'),
        routingDestination: amenity.route,
        urgencyLevel: 'Standard',
        policyMatched: amenity.policy,
      },
      [`${amenity.policy} applied -> ${amenity.route}`]
    );
  }

  // 11. Turnaround Time & Inspection Process
  if (/\b(how long|turnaround|same day|how soon|drone|photo report|how does the inspection|how does the consultation)\b/i.test(lower)) {
    const turnaround = stripEmDashes(b.inspectionsTurnaround);
    return finalize(
      `${turnaround} Would you like to check our next open times?`,
      {
        hotLead: true,
        routingDestination: 'Front-Desk Concierge · Turnaround & Expectations',
        urgencyLevel: 'Standard',
        policyMatched: 'Inspections & Turnaround Policy',
      },
      ['Turnaround & process policy shared']
    );
  }

  // 12. Covered Service & Specialty Inquiry (Strictly scoped to active business industry)
  const detectedServiceIssue = detectCoveredServiceIssue(lower, config, industry, meta);
  if (detectedServiceIssue) {
    const finalIssue = simState.issue || detectedServiceIssue;
    const assetPhrase = nextDetail ? ` for your ${nextDetail}` : '';
    const nextDays = getUpcomingOpenDays(config.hoursLabel, 1);
    return finalize(
      `Yes, we certainly handle ${finalIssue.toLowerCase()}${assetPhrase}${greetingName}. We have openings ${nextDays[0]} around ${slotA} or ${slotB}, or I can have our ${meta.advisorRole} give you a quick call. Which would you prefer?`,
      {
        hotLead: true,
        issue: finalIssue,
        routingDestination: `Front-Desk Concierge · ${finalIssue}`,
        urgencyLevel: 'Standard',
        policyMatched: 'Service Capability & Concierge Intake Policy',
      },
      [`Covered service documented: ${finalIssue}`]
    );
  }

  // 13. Greeting Check-In (handles "Hello, anyone there?" too)
  if (/^(?:(?:hi|hello|hey|good morning|good afternoon|good evening)[,!?\s.]*)+(?:\s*(?:anyone there|are you there|is anyone available))?[!?\s.]*$/i.test(lower) || /^(anyone there|are you there|is anyone available)[!?\s.]*$/i.test(lower)) {
    return finalize(
      `Hi${greetingName}! Welcome to ${config.businessName}. We specialize in ${meta.scopeSummary}. How can I help you today, would you like to book a visit, ask about pricing, or request a callback?`,
      {
        routingDestination: 'Front-Desk Concierge · Welcome',
        urgencyLevel: 'Standard',
        policyMatched: 'Concierge Greeting Policy',
      }
    );
  }

  // 14. Polite Decline / Pause (stops nagging without opting out)
  if (/^(no|no thanks|no thank you|nope|not right now|never\s*mind|i(?:'?m|\s+am)\s+good|all good|we'?re good|maybe later|already took care of it|already fixed(?:\s+it)?)[!.\s,]*$/i.test(lower) || /\b(already fixed it|already took care of it|i(?:'?m|\s+am)\s+good,?\s+already|no longer need)\b/i.test(lower)) {
    return finalize(
      `No problem at all${greetingName}. Reach out by text or call ${config.phone || 'our front desk'} anytime if you ever need help with your ${meta.noun}.`,
      {
        resolved: true,
        routingDestination: 'Front-Desk Concierge · Closed Politeness',
        urgencyLevel: 'Standard',
        policyMatched: 'Guest Preference Respect Policy',
      }
    );
  }

  // 15. Gratitude / Closing Sign-Off
  if (
    /^(thanks|thank you|thank you so much|thx|appreciate it|sounds good(?: to me)?|perfect|awesome|great|ok|okay|got it|will do|see you then|bye|have a good one)[!.\s]*$/i.test(
      lower
    )
  ) {
    return finalize(
      simState.escalated
        ? `It is our pleasure${greetingName}. Our team already has your complete notes and will reach out promptly. Text back anytime if you need anything else.`
        : simState.secured
        ? `It is our pleasure${greetingName}. We look forward to seeing you for ${simState.timePref || 'your visit'} at ${config.businessName}.`
        : `You are very welcome${greetingName}. Simply text back here whenever you are ready to schedule or speak with our team.`,
      {
        resolved: true,
        routingDestination: simState.routingDestination,
        urgencyLevel: simState.urgencyLevel,
      }
    );
  }

  // 16. Context-Aware Concierge Continuation (No ping-pong looping)
  const fallbackIssue = !simState.issue && text.length > 3 ? text.slice(0, 60) : simState.issue;
  const nextDays = getUpcomingOpenDays(config.hoursLabel, 2);

  if (afterHoursMode) {
    return finalize(
      `Thank you for reaching out to ${config.businessName}${greetingName}. We are currently closed (${config.hoursLabel}), so I have documented your note for our team to follow up first thing when we open. Reply CALL to join the priority morning callback list or share a preferred day.`,
      {
        issue: fallbackIssue,
        routingDestination: 'After-Hours Concierge Queue',
        urgencyLevel: 'Standard',
      },
      fallbackIssue && fallbackIssue !== simState.issue ? [`After-hours inquiry logged: ${fallbackIssue}`] : []
    );
  }

  if (simState.secured) {
    return finalize(
      `I have noted that alongside your confirmed ${simState.timePref || 'appointment'} at ${config.businessName}${greetingName}. Reply RESCHEDULE if you want to adjust the time, or CALL to speak with our ${meta.advisorRole}.`,
      {
        issue: fallbackIssue,
        routingDestination: 'Confirmed Appointment Calendar',
        urgencyLevel: 'Priority',
      }
    );
  }

  // Escalate softly on repeated unresolved turns (>2 turns in fallback) instead of nagging
  if (simState.turnCount >= 3 && /Direct Callback|Availability Offer|Active Intake/i.test(simState.routingDestination)) {
    return finalize(
      `I have logged all of your notes for ${config.businessName}${greetingName}. Would you like our ${meta.advisorRole} to give you a quick call right now (just reply CALL), or should I reserve ${nextDays[0]} at ${slotA}?`,
      {
        issue: fallbackIssue,
        hotLead: true,
        routingDestination: 'Front-Desk Concierge · Direct Choice',
        urgencyLevel: 'Standard',
      }
    );
  }

  return finalize(
    `Thank you for sharing that${greetingName}. I have documented it for our team at ${config.businessName}. Would you like to book ${nextDays[0]} at ${slotA} or ${slotB}, or reply CALL to have our ${meta.advisorRole} reach out?`,
    {
      issue: fallbackIssue,
      routingDestination: 'Front-Desk Concierge · Active Intake',
      urgencyLevel: 'Standard',
    },
    fallbackIssue && fallbackIssue !== simState.issue ? [`General inquiry logged: ${fallbackIssue}`] : []
  );
}
