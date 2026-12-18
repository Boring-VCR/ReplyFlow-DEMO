import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { getTierCapabilities } from './data/plans';
import {
  DEFAULT_CALENDAR_CONFIG,
  DEFAULT_CRM_CONFIG,
  DEFAULT_TWILIO_CONFIG,
  normalizeIndustry,
} from './data/presets';
import {
  AdminAnalyticsRecord,
  BusinessConfig,
  CrmSyncLog,
  Lead,
  SubscriptionState,
  SubscriptionTier,
  SubscriptionWriteVerification,
} from './types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
  diagnostics?: Record<string, unknown>;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  diagnostics?: Record<string, unknown>
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
    ...(diagnostics ? { diagnostics } : {}),
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGooglePopup() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutAccount() {
  return signOut(auth);
}

function clampStr(val: string | undefined | null, max: number, fallback = ''): string {
  const clean = (val ?? '').trim() || fallback.trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `id-${Date.now()}`;
}

export async function fetchOwnerSubscription(uid: string): Promise<SubscriptionState | null> {
  const path = `subscriptions/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'subscriptions', uid));
    if (!snap.exists()) return null;
    const d = snap.data() as {
      tier?: SubscriptionTier;
      onboardingPaid?: boolean;
      onboardingFeeCents?: number;
      monthlyPriceCents?: number;
      status?: 'active' | 'canceled';
      receiptId?: string;
      entitlementToken?: string | null;
      tokenVersion?: number;
      billingName?: string;
      cardLast4?: string;
      activatedAtMs?: number;
      canceledAtMs?: number | null;
      cancelReason?: string;
    };
    if (!d.onboardingPaid || (d.tier !== 'starter' && d.tier !== 'growth' && d.tier !== 'pro')) {
      return null;
    }
    const status = d.status === 'canceled' ? 'canceled' : 'active';
    return {
      tier: d.tier,
      onboardingPaid: true,
      onboardingFeeCents: d.onboardingFeeCents ?? 29900,
      monthlyPriceCents: d.monthlyPriceCents ?? 9900,
      status,
      receiptId: d.receiptId ?? null,
      entitlementToken: status === 'canceled' ? null : (d.entitlementToken ?? null),
      tokenVersion: d.tokenVersion ?? 1,
      billingName: d.billingName,
      cardLast4: d.cardLast4,
      activatedAtMs: d.activatedAtMs,
      canceledAtMs: d.canceledAtMs ?? null,
      cancelReason: d.cancelReason || '',
      isAdminDemo: Boolean(d.receiptId?.startsWith('admin_demo_')),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function verifyOwnerSubscriptionWriteFromServer(
  uid: string
): Promise<SubscriptionWriteVerification | null> {
  const path = `subscriptions/${uid}`;
  try {
    const snap = await getDocFromServer(doc(db, 'subscriptions', uid));
    if (!snap.exists()) return null;
    const d = snap.data() as {
      status?: 'active' | 'canceled';
      tokenVersion?: number;
    };
    return {
      verified: true,
      path,
      status: d.status === 'canceled' ? 'canceled' : 'active',
      tokenVersion: Number(d.tokenVersion || 1),
      verifiedAtMs: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function saveOwnerSubscriptionToCloud(
  sub: SubscriptionState,
  isNew: boolean
): Promise<SubscriptionWriteVerification> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required to save subscription.');

  const isCanceled = sub.status === 'canceled';
  if (
    (sub.tier !== 'starter' && sub.tier !== 'growth' && sub.tier !== 'pro') ||
    !sub.onboardingPaid ||
    !sub.receiptId ||
    (!isCanceled && !sub.entitlementToken)
  ) {
    throw new Error('Verified server subscription receipt is required.');
  }

  const path = `subscriptions/${uid}`;
  let actuallyNew = isNew;
  try {
    const existingSnap = await getDocFromServer(doc(db, 'subscriptions', uid));
    actuallyNew = !existingSnap.exists();

    const isAdminDemo = Boolean(sub.isAdminDemo || sub.receiptId.startsWith('admin_demo_'));
    const nextTokenVersion = Math.max(1, Math.round(Number(sub.tokenVersion) || 1));
    const payload: Record<string, unknown> = {
      ownerId: uid,
      tier: sub.tier,
      onboardingPaid: true,
      onboardingFeeCents: isAdminDemo ? 0 : 29900,
      monthlyPriceCents: isAdminDemo ? 0 : Math.round(Number(sub.monthlyPriceCents) || 0),
      status: isCanceled ? 'canceled' : 'active',
      receiptId: clampStr(sub.receiptId, 100, `rcpt_${Date.now()}`),
      entitlementToken: isCanceled ? null : clampStr(sub.entitlementToken, 1500),
      tokenVersion: nextTokenVersion,
      billingName: clampStr(sub.billingName, 80, 'Account Owner'),
      cardLast4: clampStr(sub.cardLast4, 4, '4242').replace(/\D/g, '').padStart(4, '0').slice(-4),
      activatedAtMs: Number.isFinite(Number(sub.activatedAtMs)) && Number(sub.activatedAtMs) > 0 ? Number(sub.activatedAtMs) : Date.now(),
      canceledAtMs: isCanceled
        ? Number.isFinite(Number(sub.canceledAtMs)) && Number(sub.canceledAtMs) > 0
          ? Number(sub.canceledAtMs)
          : Date.now()
        : null,
      cancelReason: isCanceled ? clampStr(sub.cancelReason, 200, 'Canceled by account owner') : '',
      updatedAt: serverTimestamp(),
    };

    if (actuallyNew) {
      payload.createdAt = serverTimestamp();
      await setDoc(doc(db, 'subscriptions', uid), payload);
    } else {
      await setDoc(doc(db, 'subscriptions', uid), payload, { merge: true });
    }

    // Confirm write persisted on Firestore server (bypass cache)
    const confirmedSnap = await getDocFromServer(doc(db, 'subscriptions', uid));
    if (!confirmedSnap.exists()) {
      throw new Error('Cloud Firestore subscription write verification failed: document missing.');
    }
    const confirmed = confirmedSnap.data() as {
      tier?: string;
      onboardingPaid?: boolean;
      status?: 'active' | 'canceled';
      tokenVersion?: number;
    };
    if (
      confirmed.status !== (isCanceled ? 'canceled' : 'active') ||
      confirmed.tier !== sub.tier ||
      confirmed.onboardingPaid !== true ||
      Number(confirmed.tokenVersion) !== nextTokenVersion
    ) {
      throw new Error('Cloud Firestore write verification mismatch detected.');
    }

    return {
      verified: true,
      path,
      status: isCanceled ? 'canceled' : 'active',
      tokenVersion: nextTokenVersion,
      verifiedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, actuallyNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

function buildBusinessDocPayload(
  cfg: BusinessConfig,
  ownerId: string,
  slotIndex: number,
  autoResumeMinutes: number,
  tier: SubscriptionTier,
  isNew: boolean
) {
  const caps = getTierCapabilities(tier);
  const rawIndustry = normalizeIndustry(cfg.industry);
  const safeIndustry = caps.allowedIndustries.includes(rawIndustry)
    ? rawIndustry
    : caps.allowedIndustries[0];

  const rawProvider = cfg.crmConfig?.provider || 'none';
  const safeProvider =
    rawProvider !== 'none' && caps.allowedCrms.includes(rawProvider) ? rawProvider : 'none';

  const tw = cfg.twilioConfig || DEFAULT_TWILIO_CONFIG;
  const cal = cfg.calendarConfig || DEFAULT_CALENDAR_CONFIG;
  const safeSlotIndex = Math.max(1, Math.min(10, Math.round(Number(slotIndex) || 1)));
  const safeAutoResume = Number.isFinite(Number(autoResumeMinutes))
    ? Math.max(0, Math.min(1440, Math.round(Number(autoResumeMinutes))))
    : 45;
  const safeTicketValue = Number.isFinite(Number(cfg.ticketValue))
    ? Math.max(0, Math.min(1000000, Math.round(Number(cfg.ticketValue))))
    : 0;
  const safeSlotDuration = Number.isFinite(Number(cal.slotDurationMinutes))
    ? Math.max(15, Math.min(240, Math.round(Number(cal.slotDurationMinutes))))
    : 60;

  const safeTwilioConfig = caps.allowTwilioProvisioning
    ? {
        phoneNumber: clampStr(tw.phoneNumber, 40),
        phoneSid: clampStr(tw.phoneSid, 64),
        messagingServiceSid: clampStr(tw.messagingServiceSid, 64),
        brandSid: clampStr(tw.brandSid, 64),
        campaignSid: clampStr(tw.campaignSid, 64),
        tenDlcStatus: tw.tenDlcStatus || 'not_started',
        legalBusinessName: clampStr(tw.legalBusinessName, 140),
        ein: clampStr(tw.ein, 20),
        vertical: clampStr(tw.vertical, 60, 'HOME_SERVICES'),
        areaCode: clampStr(tw.areaCode, 10, '303'),
        webhooksSyncedAt:
          typeof tw.webhooksSyncedAt === 'number' && Number.isFinite(tw.webhooksSyncedAt)
            ? tw.webhooksSyncedAt
            : null,
      }
    : { ...DEFAULT_TWILIO_CONFIG };

  const safeCalendarConfig = {
    enabled: caps.allowCalendarSync ? Boolean(cal.enabled) : false,
    calendarId: clampStr(cal.calendarId, 200, 'primary'),
    calendarSummary: clampStr(cal.calendarSummary, 200, 'Primary Google Calendar'),
    timeZone: clampStr(cal.timeZone, 100, 'America/Denver'),
    slotDurationMinutes: safeSlotDuration,
    lastSyncedAt:
      caps.allowCalendarSync && typeof cal.lastSyncedAt === 'number' && Number.isFinite(cal.lastSyncedAt)
        ? cal.lastSyncedAt
        : null,
  };

  const basePayload: Record<string, unknown> = {
    ownerId,
    slotIndex: safeSlotIndex,
    industry: safeIndustry,
    businessName: clampStr(cfg.businessName, 140, 'My Local Business'),
    personaName: clampStr(cfg.personaName, 60, 'Maya'),
    ticketValue: safeTicketValue,
    address: clampStr(cfg.address, 300),
    phone: clampStr(cfg.phone, 40),
    website: clampStr(cfg.website, 300),
    hoursLabel: clampStr(cfg.hoursLabel, 300),
    autoResumeMinutes: safeAutoResume,
    openSlotsSample: (cfg.openSlotsSample?.length ? cfg.openSlotsSample : ['9:00 AM', '11:00 AM', '2:00 PM'])
      .slice(0, 10)
      .map((s) => clampStr(s, 40)),
    quickPrompts: (cfg.quickPrompts?.length ? cfg.quickPrompts : ['What are your hours?'])
      .slice(0, 10)
      .map((s) => clampStr(s, 200)),
    brain: {
      services: clampStr(cfg.brain.services, 2500),
      pricingPolicy: clampStr(cfg.brain.pricingPolicy, 2500),
      inspectionsTurnaround: clampStr(cfg.brain.inspectionsTurnaround, 2500),
      dropoffAccess: clampStr(cfg.brain.dropoffAccess, 2500),
      warrantiesInsurance: clampStr(cfg.brain.warrantiesInsurance, 2500),
      escalationSafety: clampStr(cfg.brain.escalationSafety, 2500),
    },
    googlePlace:
      caps.allowGoogleLookup && cfg.googlePlace
        ? {
            placeId: clampStr(cfg.googlePlace.placeId, 200, 'place'),
            displayName: clampStr(cfg.googlePlace.displayName, 200),
            formattedAddress: clampStr(cfg.googlePlace.formattedAddress, 300),
            phone: clampStr(cfg.googlePlace.phone, 40),
            websiteUri: clampStr(cfg.googlePlace.websiteUri, 300),
            weekdayDescriptions: (cfg.googlePlace.weekdayDescriptions || [])
              .slice(0, 7)
              .map((d) => clampStr(d, 120)),
            mapsUri: clampStr(cfg.googlePlace.mapsUri, 400),
          }
        : null,
    crmConfig: {
      provider: safeProvider,
      webhookUrl: safeProvider === 'none' ? '' : clampStr(cfg.crmConfig?.webhookUrl, 500),
      apiToken: safeProvider === 'none' ? '' : clampStr(cfg.crmConfig?.apiToken, 500),
      accountOrShopId: safeProvider === 'none' ? '' : clampStr(cfg.crmConfig?.accountOrShopId, 120),
      pipelineOrStage: safeProvider === 'none' ? '' : clampStr(cfg.crmConfig?.pipelineOrStage, 120),
      autoSyncOnMissedCall: caps.allowAutoCrmSync && Boolean(cfg.crmConfig?.autoSyncOnMissedCall),
      autoSyncOnEscalation: caps.allowAutoCrmSync && Boolean(cfg.crmConfig?.autoSyncOnEscalation),
      autoSyncOnSecured: caps.allowAutoCrmSync && Boolean(cfg.crmConfig?.autoSyncOnSecured),
      connectedAt:
        safeProvider !== 'none' &&
        typeof cfg.crmConfig?.connectedAt === 'number' &&
        Number.isFinite(cfg.crmConfig.connectedAt)
          ? cfg.crmConfig.connectedAt
          : null,
    },
    twilioConfig: safeTwilioConfig,
    calendarConfig: safeCalendarConfig,
    updatedAt: serverTimestamp(),
  };

  if (isNew) {
    basePayload.createdAt = serverTimestamp();
  }
  return basePayload;
}

function buildLeadDocPayload(lead: Lead, ownerId: string, businessId: string, isNew: boolean) {
  const payload: Record<string, unknown> = {
    ownerId,
    businessId: sanitizeFirestoreId(businessId),
    name: clampStr(lead.name, 120, 'Caller'),
    phone: clampStr(lead.phone, 40, '(303) 555-0100'),
    channel: clampStr(lead.channel, 80, 'Missed Call -> SMS'),
    stage: lead.stage,
    stageLabel: clampStr(lead.stageLabel, 140, 'Engaged'),
    summary: clampStr(lead.summary, 500),
    secured: Boolean(lead.secured),
    hotLead: Boolean(lead.hotLead),
    nonSmsLine: Boolean(lead.nonSmsLine),
    optedOut: Boolean(lead.optedOut),
    humanLocked: Boolean(lead.humanLocked),
    lastActor: lead.lastActor,
    handoffNote: clampStr(lead.handoffNote, 1000),
    lastCallAt: lead.lastCallAt ?? null,
    missedCount: Math.max(0, Math.min(500, Math.round(lead.missedCount || 0))),
    messages: (lead.messages.length ? lead.messages : [{ sender: 'bot', text: 'Missed call logged.' }])
      .slice(-100)
      .map((m) => ({
        sender: clampStr(m.sender, 60, 'bot'),
        text: clampStr(m.text, 1000),
        ...(m.timestamp ? { timestamp: clampStr(m.timestamp, 40) } : {}),
      })),
    updatedAt: serverTimestamp(),
  };

  if (lead.lastCrmSyncStatus) {
    payload.lastCrmSyncStatus = lead.lastCrmSyncStatus;
  }
  if (typeof lead.lastCrmSyncAt === 'number') {
    payload.lastCrmSyncAt = lead.lastCrmSyncAt;
  }
  if (lead.lastCrmSyncProvider) {
    payload.lastCrmSyncProvider = clampStr(lead.lastCrmSyncProvider, 60);
  }
  if (lead.calendarEventId) {
    payload.calendarEventId = clampStr(lead.calendarEventId, 200);
  }
  if (lead.calendarEventUrl) {
    payload.calendarEventUrl = clampStr(lead.calendarEventUrl, 400);
  }
  if (isNew) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

export async function fetchOwnerBusinesses(uid: string): Promise<BusinessConfig[]> {
  const path = 'businesses';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Omit<BusinessConfig, 'id'>;
      return {
        ...data,
        id: d.id,
        phone: data.phone || '',
        website: data.website || '',
        googlePlace: data.googlePlace || null,
        crmConfig: {
          ...DEFAULT_CRM_CONFIG,
          ...(data.crmConfig || {}),
        },
        twilioConfig: {
          ...DEFAULT_TWILIO_CONFIG,
          ...(data.twilioConfig || {}),
        },
        calendarConfig: {
          ...DEFAULT_CALENDAR_CONFIG,
          ...(data.calendarConfig || {}),
        },
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveBusinessToCloud(
  cfg: BusinessConfig,
  slotIndex: number,
  autoResumeMinutes: number,
  tier: SubscriptionTier,
  isNew: boolean
): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required to save business.');
  const docId = sanitizeFirestoreId(`${uid}_slot_${slotIndex}`);
  const path = `businesses/${docId}`;
  let actuallyNew = isNew;
  let getCheck = 'skipped';
  let existingDataRef: Record<string, unknown> | null = null;
  let builtPayload: Record<string, unknown> | null = null;
  try {
    try {
      const existingSnap = await getDocFromServer(doc(db, 'businesses', docId));
      actuallyNew = !existingSnap.exists();
      getCheck = existingSnap.exists() ? 'exists' : 'not_found';
      if (existingSnap.exists()) {
        existingDataRef = existingSnap.data() as Record<string, unknown>;
      }
    } catch (getErr) {
      actuallyNew = isNew;
      getCheck = `error:${getErr instanceof Error ? getErr.message : String(getErr)}`;
    }

    const payload = buildBusinessDocPayload(cfg, uid, slotIndex, autoResumeMinutes, tier, actuallyNew);
    builtPayload = payload;
    if (actuallyNew) {
      await setDoc(doc(db, 'businesses', docId), payload);
    } else if (existingDataRef && 'createdAt' in existingDataRef) {
      await setDoc(doc(db, 'businesses', docId), {
        ...payload,
        createdAt: existingDataRef.createdAt,
      });
    } else {
      await setDoc(doc(db, 'businesses', docId), payload, { merge: true });
    }
    return docId;
  } catch (error) {
    const diagnostics: Record<string, unknown> = {
      errorCode: (error as { code?: string })?.code || 'unknown',
      getCheck,
      isNewArg: isNew,
      actuallyNew,
      clientTier: tier,
      slotIndex,
      docIdMatchesExpected: docId === `${uid}_slot_${slotIndex}`,
      ownerIdMatchesUid: builtPayload?.ownerId === uid,
      emailVerified: Boolean(auth.currentUser?.emailVerified),
    };
    if (existingDataRef) {
      const eKeys = Object.keys(existingDataRef).sort();
      const pKeys = builtPayload ? Object.keys(builtPayload) : [];
      const extraExistingKeys = eKeys.filter((k) => !pKeys.includes(k));
      const nestedCount = (v: unknown) =>
        v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v as object).length : v === null ? 'null' : typeof v;
      const createdAtVal = existingDataRef.createdAt as { toMillis?: () => number; seconds?: number } | undefined;
      diagnostics.existingSummary = {
        keysCount: eKeys.length,
        extraExistingKeys,
        ownerMatchesUid: existingDataRef.ownerId === uid,
        slotIndex: existingDataRef.slotIndex,
        slotMatches: existingDataRef.slotIndex === slotIndex,
        hasCreatedAt: 'createdAt' in existingDataRef,
        createdAtIsTimestamp: Boolean(createdAtVal && (typeof createdAtVal.toMillis === 'function' || typeof createdAtVal.seconds === 'number')),
        brainKeys: nestedCount(existingDataRef.brain),
        crmKeys: nestedCount(existingDataRef.crmConfig),
        twKeys: nestedCount(existingDataRef.twilioConfig),
        calKeys: nestedCount(existingDataRef.calendarConfig),
        gpKeys: nestedCount(existingDataRef.googlePlace),
      };
    }
    try {
      const subSnap = await getDocFromServer(doc(db, 'subscriptions', uid));
      if (subSnap.exists()) {
        const sd = subSnap.data() as Record<string, unknown>;
        diagnostics.serverSub = {
          exists: true,
          tier: sd.tier,
          status: sd.status,
          onboardingPaid: sd.onboardingPaid,
          tokenVersion: sd.tokenVersion,
        };
      } else {
        diagnostics.serverSub = { exists: false };
      }
    } catch (subErr) {
      diagnostics.serverSub = {
        error: subErr instanceof Error ? subErr.message : String(subErr),
      };
    }
    if (builtPayload) {
      const crm = builtPayload.crmConfig as Record<string, unknown> | undefined;
      const tw = builtPayload.twilioConfig as Record<string, unknown> | undefined;
      const cal = builtPayload.calendarConfig as Record<string, unknown> | undefined;
      const gp = builtPayload.googlePlace as Record<string, unknown> | null | undefined;
      const brain = builtPayload.brain as Record<string, unknown> | undefined;
      const strLen = (v: unknown) => (typeof v === 'string' ? v.length : -1);
      diagnostics.payloadSummary = {
        topKeysCount: Object.keys(builtPayload).length,
        slotIndex: builtPayload.slotIndex,
        slotIsInt: Number.isInteger(builtPayload.slotIndex),
        industry: builtPayload.industry,
        ticketValue: builtPayload.ticketValue,
        autoResumeMinutes: builtPayload.autoResumeMinutes,
        openSlotsFirstType: Array.isArray(builtPayload.openSlotsSample) ? typeof builtPayload.openSlotsSample[0] : 'not_array',
        quickPromptsFirstType: Array.isArray(builtPayload.quickPrompts) ? typeof builtPayload.quickPrompts[0] : 'not_array',
        hasCreatedAt: 'createdAt' in builtPayload,
        hasGooglePlace: Boolean(gp),
        brainLens: brain
          ? Object.fromEntries(Object.entries(brain).map(([k, v]) => [k, strLen(v)]))
          : null,
        crmLens: crm
          ? {
              provider: crm.provider,
              webhookUrl: strLen(crm.webhookUrl),
              apiToken: strLen(crm.apiToken),
              accountOrShopId: strLen(crm.accountOrShopId),
              pipelineOrStage: strLen(crm.pipelineOrStage),
              connectedAtType: crm.connectedAt === null ? 'null' : typeof crm.connectedAt,
            }
          : null,
        twLens: tw
          ? {
              phoneNumber: strLen(tw.phoneNumber),
              phoneSid: strLen(tw.phoneSid),
              messagingServiceSid: strLen(tw.messagingServiceSid),
              brandSid: strLen(tw.brandSid),
              campaignSid: strLen(tw.campaignSid),
              tenDlcStatus: tw.tenDlcStatus,
              legalBusinessName: strLen(tw.legalBusinessName),
              ein: strLen(tw.ein),
              vertical: strLen(tw.vertical),
              areaCode: strLen(tw.areaCode),
              webhooksSyncedType: tw.webhooksSyncedAt === null ? 'null' : typeof tw.webhooksSyncedAt,
            }
          : null,
        calLens: cal
          ? {
              enabled: cal.enabled,
              calendarId: strLen(cal.calendarId),
              calendarSummary: strLen(cal.calendarSummary),
              timeZone: strLen(cal.timeZone),
              slotDurationMinutes: cal.slotDurationMinutes,
              lastSyncedType: cal.lastSyncedAt === null ? 'null' : typeof cal.lastSyncedAt,
            }
          : null,
      };
    }
    handleFirestoreError(error, actuallyNew ? OperationType.CREATE : OperationType.UPDATE, path, diagnostics);
  }
}

export async function fetchBusinessLeads(uid: string, businessId: string): Promise<Lead[]> {
  const path = 'leads';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('businessId', '==', sanitizeFirestoreId(businessId)),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Lead;
        return { ...data, id: d.id };
      })
      .sort((a, b) => (b.lastCallAt || 0) - (a.lastCallAt || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveLeadToCloud(
  lead: Lead,
  businessId: string,
  isNew: boolean
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docId = sanitizeFirestoreId(lead.id);
  const path = `leads/${docId}`;
  try {
    const payload = buildLeadDocPayload(lead, uid, businessId, isNew);
    if (isNew) {
      await setDoc(doc(db, 'leads', docId), payload);
    } else {
      await setDoc(doc(db, 'leads', docId), payload, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteLeadFromCloud(leadId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docId = sanitizeFirestoreId(leadId);
  const path = `leads/${docId}`;
  try {
    await deleteDoc(doc(db, 'leads', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchCrmSyncLogs(uid: string, businessId: string): Promise<CrmSyncLog[]> {
  const path = 'crmSyncLogs';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('businessId', '==', sanitizeFirestoreId(businessId)),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as {
        businessId: string;
        leadId: string;
        provider: CrmSyncLog['provider'];
        eventType: CrmSyncLog['eventType'];
        status: CrmSyncLog['status'];
        httpStatus: number;
        message: string;
        isTest: boolean;
        createdAt?: { toMillis?: () => number };
      };
      return {
        id: d.id,
        businessId: data.businessId,
        leadId: data.leadId,
        provider: data.provider,
        eventType: data.eventType,
        status: data.status,
        httpStatus: data.httpStatus,
        message: data.message,
        isTest: data.isTest,
        createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now(),
      };
    });
  } catch {
    try {
      const qFallback = query(
        collection(db, path),
        where('ownerId', '==', uid),
        where('businessId', '==', sanitizeFirestoreId(businessId)),
        limit(20)
      );
      const snap = await getDocs(qFallback);
      return snap.docs
        .map((d) => {
          const data = d.data() as {
            businessId: string;
            leadId: string;
            provider: CrmSyncLog['provider'];
            eventType: CrmSyncLog['eventType'];
            status: CrmSyncLog['status'];
            httpStatus: number;
            message: string;
            isTest: boolean;
            createdAt?: { toMillis?: () => number };
          };
          return {
            id: d.id,
            businessId: data.businessId,
            leadId: data.leadId,
            provider: data.provider,
            eventType: data.eventType,
            status: data.status,
            httpStatus: data.httpStatus,
            message: data.message,
            isTest: data.isTest,
            createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now(),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
}

export async function logCrmSyncToCloud(
  entry: Omit<CrmSyncLog, 'id' | 'createdAtMs'>
): Promise<CrmSyncLog | null> {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const logId = sanitizeFirestoreId(`sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const path = `crmSyncLogs/${logId}`;
  try {
    await setDoc(doc(db, 'crmSyncLogs', logId), {
      ownerId: uid,
      businessId: sanitizeFirestoreId(entry.businessId),
      leadId: sanitizeFirestoreId(entry.leadId),
      provider: entry.provider,
      eventType: entry.eventType,
      status: entry.status,
      httpStatus: Math.max(0, Math.min(599, Math.round(entry.httpStatus))),
      message: clampStr(entry.message, 400),
      isTest: Boolean(entry.isTest),
      createdAt: serverTimestamp(),
    });
    return {
      ...entry,
      id: logId,
      createdAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAdminAnalyticsRecords(): Promise<AdminAnalyticsRecord[]> {
  const path = 'adminAnalyticsRecords';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as AdminAnalyticsRecord)
      .sort((a, b) => b.startedAtMs - a.startedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function seedAdminAnalytics50(
  records: AdminAnalyticsRecord[]
): Promise<AdminAnalyticsRecord[]> {
  const path = 'adminAnalyticsRecords';
  try {
    const batch = writeBatch(db);
    for (const r of records) {
      const safeId = sanitizeFirestoreId(r.id);
      batch.set(doc(db, path, safeId), {
        id: safeId,
        businessName: clampStr(r.businessName, 140),
        ownerEmail: clampStr(r.ownerEmail, 140),
        industry: r.industry,
        tier: r.tier,
        status: r.status,
        monthlyPriceCents: Math.round(r.monthlyPriceCents),
        onboardingFeeCents: Math.round(r.onboardingFeeCents),
        startedAtMs: r.startedAtMs,
        canceledAtMs: r.canceledAtMs,
        cancelReason: clampStr(r.cancelReason, 200),
        isMockSeed: Boolean(r.isMockSeed),
      });
    }
    await batch.commit();
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearAdminAnalyticsRecords(): Promise<void> {
  const path = 'adminAnalyticsRecords';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
