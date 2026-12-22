import crypto from 'crypto';
import dotenv from 'dotenv';
import dns from 'dns/promises';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { ONBOARDING_FEE_USD, PLAN_DEFINITIONS } from './src/data/plans';
import { INDUSTRY_PRESETS, normalizeIndustry, TWILIO_TRIAL_SMS_TEMPLATES } from './src/data/presets';
import { buildOfflineSafetyNetReply, checkHardCompliance, isOptOutMessage } from './src/utils/frontDeskEngine';
import { IndustryKey, PaidTier, SimState, TwilioWebhookEvent } from './src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const projectRootDir = fs.existsSync(path.resolve(__dirname, 'package.json'))
  ? __dirname
  : path.resolve(__dirname, '..');

const loadedEnvFiles: string[] = [];
const envSearchDirs = Array.from(new Set([projectRootDir, process.cwd()]));
for (const dir of envSearchDirs) {
  for (const filename of ['.env.local', '.env']) {
    const fullPath = path.join(dir, filename);
    if (fs.existsSync(fullPath)) {
      const result = dotenv.config({ path: fullPath, override: false });
      if (!result.error) {
        loadedEnvFiles.push(path.relative(process.cwd(), fullPath) || filename);
      }
    }
  }
}

const accidentalEnvTxtPath = envSearchDirs
  .map((dir) => path.join(dir, '.env.txt'))
  .find((p) => fs.existsSync(p));

const PORT = 3000;
const app = express();
app.set('trust proxy', true);
app.use('/api/twilio/webhook', express.urlencoded({ extended: false }));
app.use('/api/billing/stripe/webhook', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '1mb' }));

let firebaseApiKey = '';
try {
  const localFbPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const parentFbPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
  const fbPath = fs.existsSync(localFbPath) ? localFbPath : parentFbPath;
  if (fs.existsSync(fbPath)) {
    const parsed = JSON.parse(fs.readFileSync(fbPath, 'utf-8')) as { apiKey?: string };
    firebaseApiKey = parsed.apiKey || '';
  }
} catch {
  firebaseApiKey = '';
}

const REPLYFLOW_STATE_DIR =
  process.env.REPLYFLOW_STATE_DIR?.trim() || path.resolve(process.cwd(), '.data');
const REPLYFLOW_STATE_FILE = path.join(REPLYFLOW_STATE_DIR, 'replyflow-state.json');

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = cleanSecretValue(process.env.GEMINI_API_KEY);
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (ipVersion === 6) {
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd') || host === '::1') {
      return true;
    }
  }
  return false;
}

async function validateSafeHttpsUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'CRM endpoint URL must use HTTPS.' };
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
    if (!hostname || isPrivateOrBlockedHost(hostname)) {
      return { ok: false, error: 'Target hostname is not permitted for outbound CRM relay.' };
    }
    if (net.isIP(hostname) === 0) {
      let addresses: Array<{ address: string }>;
      try {
        addresses = await dns.lookup(hostname, { all: true, verbatim: true });
      } catch {
        return { ok: false, error: 'Could not verify CRM endpoint hostname.' };
      }
      if (!addresses.length) {
        return { ok: false, error: 'CRM endpoint hostname did not resolve to a valid address.' };
      }
      for (const addr of addresses) {
        if (isPrivateOrBlockedHost(addr.address)) {
          return { ok: false, error: 'Target hostname resolves to a restricted network address.' };
        }
      }
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'Invalid CRM endpoint URL format.' };
  }
}

const ADMIN_DEMO_EMAIL = (
  process.env.ADMIN_DEMO_EMAIL?.trim() || 'coateschase40@gmail.com'
).toLowerCase();

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  isAdmin: boolean;
}

async function verifyFirebaseUser(authHeader: string | undefined): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !firebaseApiKey) {
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.emailVerified) return null;
    const email = (user.email || '').trim().toLowerCase();
    return {
      uid: user.localId,
      email,
      isAdmin: Boolean(email && email === ADMIN_DEMO_EMAIL),
    };
  } catch {
    return null;
  }
}

function resolveEntitlementSecret(): string {
  const fromEnv = process.env.ENTITLEMENT_SECRET?.trim();
  if (fromEnv) return fromEnv;
  const keyFile = '/tmp/.replyflow-entitlement.key';
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const ENTITLEMENT_SECRET = resolveEntitlementSecret();

interface SignedEntitlementPayload {
  uid: string;
  tier: PaidTier;
  ver: number;
  onboardingPaid: boolean;
  receiptId: string;
  iat: number;
  exp: number;
}

interface ServerSubscriptionRecord {
  uid: string;
  tier: PaidTier;
  onboardingPaid: boolean;
  onboardingFeeCents: number;
  monthlyPriceCents: number;
  tokenVersion: number;
  receiptId: string;
  entitlementToken: string;
  billingName: string;
  cardLast4: string;
  activatedAtMs: number;
  isAdminDemo?: boolean;
}

interface ServerCanceledRecord {
  uid: string;
  tier: PaidTier;
  onboardingPaid: boolean;
  onboardingFeeCents: number;
  monthlyPriceCents: number;
  tokenVersion: number;
  receiptId: string | null;
  billingName?: string;
  cardLast4?: string;
  activatedAtMs?: number;
  canceledAtMs: number;
  cancelReason: string;
}

const subscriptionLedger = new Map<string, ServerSubscriptionRecord>();
const canceledLedgerByUid = new Map<string, ServerCanceledRecord>();
const minTokenVersionByUid = new Map<string, number>();
const adminPreviewOverrideUids = new Set<string>();
const onboardedUids = new Set<string>();

function signEntitlementToken(payload: SignedEntitlementPayload): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', ENTITLEMENT_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

function verifyEntitlementToken(
  rawToken: string | undefined,
  expectedUid: string
): SignedEntitlementPayload | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', ENTITLEMENT_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf-8')
    ) as SignedEntitlementPayload;

    if (
      !parsed ||
      parsed.uid !== expectedUid ||
      parsed.onboardingPaid !== true ||
      (parsed.tier !== 'starter' && parsed.tier !== 'growth' && parsed.tier !== 'pro') ||
      typeof parsed.ver !== 'number' ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }

    const minVer = minTokenVersionByUid.get(expectedUid) ?? 0;
    if (parsed.ver < minVer) {
      return null;
    }

    const canceledRecord = canceledLedgerByUid.get(expectedUid);
    if (canceledRecord && parsed.ver <= canceledRecord.tokenVersion) {
      return null;
    }

    const active = subscriptionLedger.get(expectedUid);
    if (active && (active.tokenVersion !== parsed.ver || active.tier !== parsed.tier)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function issueAdminDemoRecord(
  uid: string,
  targetTier: PaidTier,
  prevVersion: number
): ServerSubscriptionRecord {
  const nextVersion = prevVersion + 1;
  const now = Date.now();
  const receiptId = `admin_demo_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const entitlementToken = signEntitlementToken({
    uid,
    tier: targetTier,
    ver: nextVersion,
    onboardingPaid: true,
    receiptId,
    iat: now,
    exp: now + 30 * 24 * 60 * 60 * 1000,
  });

  const record: ServerSubscriptionRecord = {
    uid,
    tier: targetTier,
    onboardingPaid: true,
    onboardingFeeCents: 0,
    monthlyPriceCents: 0,
    tokenVersion: nextVersion,
    receiptId,
    entitlementToken,
    billingName: 'Admin Demo Mode',
    cardLast4: '0000',
    activatedAtMs: now,
    isAdminDemo: true,
  };
  adminPreviewOverrideUids.delete(uid);
  canceledLedgerByUid.delete(uid);
  minTokenVersionByUid.set(uid, nextVersion);
  subscriptionLedger.set(uid, record);
  persistStateNow();
  return record;
}

app.get('/api/status', (_req, res) => {
  const aiAvailable = Boolean(getGeminiClient());
  const creds = getTwilioCredentials();
  res.json({
    aiAvailable,
    twilioConfigured: Boolean(creds),
    twilioAuthMode: creds?.authMode || null,
    twilioSidPrefix: creds ? creds.accountSid.slice(0, 2) : null,
  });
});

app.get('/api/billing/status', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google to verify subscription status.' });
    return;
  }

  const ledgerRecord = subscriptionLedger.get(authUser.uid);
  if (ledgerRecord) {
    res.json({
      tier: ledgerRecord.tier,
      onboardingPaid: ledgerRecord.onboardingPaid,
      onboardingFeeCents: ledgerRecord.onboardingFeeCents,
      monthlyPriceCents: ledgerRecord.monthlyPriceCents,
      status: 'active',
      receiptId: ledgerRecord.receiptId,
      entitlementToken: ledgerRecord.entitlementToken,
      tokenVersion: ledgerRecord.tokenVersion,
      billingName: ledgerRecord.billingName,
      cardLast4: ledgerRecord.cardLast4,
      activatedAtMs: ledgerRecord.activatedAtMs,
      isAdminDemo: Boolean(ledgerRecord.isAdminDemo || ledgerRecord.receiptId.startsWith('admin_demo_')),
      isAdmin: authUser.isAdmin,
    });
    return;
  }

  const canceledRecord = canceledLedgerByUid.get(authUser.uid);
  if (canceledRecord) {
    res.json({
      tier: canceledRecord.tier,
      onboardingPaid: canceledRecord.onboardingPaid,
      onboardingFeeCents: canceledRecord.onboardingFeeCents,
      monthlyPriceCents: canceledRecord.monthlyPriceCents,
      status: 'canceled',
      receiptId: canceledRecord.receiptId,
      entitlementToken: null,
      tokenVersion: canceledRecord.tokenVersion,
      billingName: canceledRecord.billingName,
      cardLast4: canceledRecord.cardLast4,
      activatedAtMs: canceledRecord.activatedAtMs,
      canceledAtMs: canceledRecord.canceledAtMs,
      cancelReason: canceledRecord.cancelReason,
      isAdmin: authUser.isAdmin,
    });
    return;
  }

  if (authUser.isAdmin && adminPreviewOverrideUids.has(authUser.uid)) {
    res.json({
      tier: 'preview',
      onboardingPaid: false,
      onboardingFeeCents: 0,
      monthlyPriceCents: 0,
      status: 'preview',
      receiptId: null,
      entitlementToken: null,
      tokenVersion: minTokenVersionByUid.get(authUser.uid) ?? 0,
      isAdminDemo: true,
      isAdmin: true,
    });
    return;
  }

  const headerToken = req.header('x-replyflow-entitlement');
  const verified = verifyEntitlementToken(headerToken, authUser.uid);
  if (verified) {
    const plan = PLAN_DEFINITIONS[verified.tier];
    const isAdminDemo = verified.receiptId.startsWith('admin_demo_');
    res.json({
      tier: verified.tier,
      onboardingPaid: true,
      onboardingFeeCents: isAdminDemo ? 0 : ONBOARDING_FEE_USD * 100,
      monthlyPriceCents: isAdminDemo ? 0 : plan.monthlyPriceCents,
      status: 'active',
      receiptId: verified.receiptId,
      entitlementToken: headerToken,
      tokenVersion: verified.ver,
      isAdminDemo,
      isAdmin: authUser.isAdmin,
    });
    return;
  }

  if (authUser.isAdmin) {
    const demoRecord = issueAdminDemoRecord(
      authUser.uid,
      'pro',
      minTokenVersionByUid.get(authUser.uid) ?? 0
    );
    res.json({
      tier: demoRecord.tier,
      onboardingPaid: true,
      onboardingFeeCents: 0,
      monthlyPriceCents: 0,
      status: 'active',
      receiptId: demoRecord.receiptId,
      entitlementToken: demoRecord.entitlementToken,
      tokenVersion: demoRecord.tokenVersion,
      billingName: demoRecord.billingName,
      cardLast4: demoRecord.cardLast4,
      activatedAtMs: demoRecord.activatedAtMs,
      isAdminDemo: true,
      isAdmin: true,
    });
    return;
  }

  res.json({
    tier: 'preview',
    onboardingPaid: false,
    onboardingFeeCents: 0,
    monthlyPriceCents: 0,
    status: 'preview',
    receiptId: null,
    entitlementToken: null,
    tokenVersion: 0,
    isAdmin: false,
  });
});

app.post('/api/admin/demo-tier', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google first.' });
    return;
  }
  if (!authUser.isAdmin) {
    res.status(403).json({ error: 'Admin Demo Mode is restricted to the verified owner account.' });
    return;
  }

  const body = req.body as { targetTier?: string; currentVersion?: number };
  const targetTier = body?.targetTier;
  if (
    targetTier !== 'preview' &&
    targetTier !== 'starter' &&
    targetTier !== 'growth' &&
    targetTier !== 'pro'
  ) {
    res.status(400).json({ error: 'Select preview, starter, growth, or pro.' });
    return;
  }

  const existingRecord = subscriptionLedger.get(authUser.uid);
  const prevVersion = Math.max(
    existingRecord?.tokenVersion ?? 0,
    minTokenVersionByUid.get(authUser.uid) ?? 0,
    Number.isFinite(body?.currentVersion) ? Number(body.currentVersion) : 0
  );

  if (targetTier === 'preview') {
    subscriptionLedger.delete(authUser.uid);
    canceledLedgerByUid.delete(authUser.uid);
    adminPreviewOverrideUids.add(authUser.uid);
    minTokenVersionByUid.set(authUser.uid, prevVersion + 1);
    persistStateNow();
    res.json({
      tier: 'preview',
      onboardingPaid: false,
      onboardingFeeCents: 0,
      monthlyPriceCents: 0,
      status: 'preview',
      receiptId: null,
      entitlementToken: null,
      tokenVersion: prevVersion + 1,
      isAdminDemo: true,
      isAdmin: true,
    });
    return;
  }

  const record = issueAdminDemoRecord(authUser.uid, targetTier, prevVersion);
  res.json({
    tier: record.tier,
    onboardingPaid: true,
    onboardingFeeCents: 0,
    monthlyPriceCents: 0,
    status: 'active',
    receiptId: record.receiptId,
    entitlementToken: record.entitlementToken,
    tokenVersion: record.tokenVersion,
    billingName: record.billingName,
    cardLast4: record.cardLast4,
    activatedAtMs: record.activatedAtMs,
    isAdminDemo: true,
    isAdmin: true,
  });
});

app.post('/api/billing/verify', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ valid: false, error: 'Sign in with Google first.' });
    return;
  }

  const body = req.body as { entitlementToken?: string };
  const verified = verifyEntitlementToken(body?.entitlementToken, authUser.uid);
  if (!verified) {
    res.status(403).json({
      valid: false,
      error: 'Subscription token could not be verified. Complete or refresh billing checkout.',
    });
    return;
  }

  const existing = subscriptionLedger.get(authUser.uid);
  if (!existing) {
    const plan = PLAN_DEFINITIONS[verified.tier];
    const isAdminDemo = verified.receiptId.startsWith('admin_demo_') && authUser.isAdmin;
    minTokenVersionByUid.set(authUser.uid, verified.ver);
    subscriptionLedger.set(authUser.uid, {
      uid: authUser.uid,
      tier: verified.tier,
      onboardingPaid: true,
      onboardingFeeCents: isAdminDemo ? 0 : ONBOARDING_FEE_USD * 100,
      monthlyPriceCents: isAdminDemo ? 0 : plan.monthlyPriceCents,
      tokenVersion: verified.ver,
      receiptId: verified.receiptId,
      entitlementToken: body.entitlementToken!,
      billingName: isAdminDemo ? 'Admin Demo Mode' : 'Verified Subscriber',
      cardLast4: isAdminDemo ? '0000' : '4242',
      activatedAtMs: verified.iat,
      isAdminDemo,
    });
    if (!isAdminDemo) {
      onboardedUids.add(authUser.uid);
    }
    persistStateNow();
  }

  res.json({
    valid: true,
    tier: verified.tier,
    tokenVersion: verified.ver,
    isAdmin: authUser.isAdmin,
  });
});

app.post('/api/billing/checkout', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google before completing subscription checkout.' });
    return;
  }

  const liveStripe = getStripeConfig();
  if (liveStripe && liveStripe.mode === 'live' && !authUser.isAdmin) {
    res.status(403).json({
      error: 'Live Stripe billing is active. Please complete checkout securely through Stripe.',
    });
    return;
  }

  const body = req.body as {
    targetTier?: string;
    billingName?: string;
    cardLast4?: string;
    currentEntitlementToken?: string;
  };

  const targetTier = body?.targetTier;
  if (targetTier !== 'starter' && targetTier !== 'growth' && targetTier !== 'pro') {
    res.status(400).json({ error: 'Select a valid plan tier (Small Business Pro, Growth, or Concierge Pro).' });
    return;
  }

  const billingName = typeof body.billingName === 'string' ? body.billingName.trim().slice(0, 80) : '';
  const cardLast4 = typeof body.cardLast4 === 'string' ? body.cardLast4.replace(/\D/g, '').slice(-4) : '';
  if (billingName.length < 2) {
    res.status(400).json({ error: 'Enter the cardholder or business billing name.' });
    return;
  }
  if (!/^\d{4}$/.test(cardLast4)) {
    res.status(400).json({ error: 'Enter a valid payment card last-4 identifier.' });
    return;
  }

  const existingRecord = subscriptionLedger.get(authUser.uid);
  const prevCanceled = canceledLedgerByUid.get(authUser.uid);
  const verifiedPrev = verifyEntitlementToken(body.currentEntitlementToken, authUser.uid);
  const alreadyOnboarded = Boolean(
    onboardedUids.has(authUser.uid) ||
      existingRecord?.onboardingPaid ||
      verifiedPrev?.onboardingPaid ||
      prevCanceled?.onboardingPaid
  );

  const plan = PLAN_DEFINITIONS[targetTier];
  const onboardingChargedCents = alreadyOnboarded ? 0 : ONBOARDING_FEE_USD * 100;
  const totalChargedTodayCents = plan.monthlyPriceCents + onboardingChargedCents;
  const nextVersion =
    Math.max(
      existingRecord?.tokenVersion ?? 0,
      prevCanceled?.tokenVersion ?? 0,
      minTokenVersionByUid.get(authUser.uid) ?? 0,
      verifiedPrev?.ver ?? 0
    ) + 1;
  const now = Date.now();
  const receiptId = `rcpt_${now}_${crypto.randomBytes(4).toString('hex')}`;

  const payload: SignedEntitlementPayload = {
    uid: authUser.uid,
    tier: targetTier,
    ver: nextVersion,
    onboardingPaid: true,
    receiptId,
    iat: now,
    exp: now + 30 * 24 * 60 * 60 * 1000,
  };
  const entitlementToken = signEntitlementToken(payload);

  const record: ServerSubscriptionRecord = {
    uid: authUser.uid,
    tier: targetTier,
    onboardingPaid: true,
    onboardingFeeCents: ONBOARDING_FEE_USD * 100,
    monthlyPriceCents: plan.monthlyPriceCents,
    tokenVersion: nextVersion,
    receiptId,
    entitlementToken,
    billingName,
    cardLast4,
    activatedAtMs: now,
  };
  adminPreviewOverrideUids.delete(authUser.uid);
  canceledLedgerByUid.delete(authUser.uid);
  minTokenVersionByUid.set(authUser.uid, nextVersion);
  subscriptionLedger.set(authUser.uid, record);
  onboardedUids.add(authUser.uid);
  persistStateNow();

  res.json({
    tier: record.tier,
    onboardingPaid: true,
    onboardingFeeCents: record.onboardingFeeCents,
    monthlyPriceCents: record.monthlyPriceCents,
    onboardingChargedCents,
    totalChargedTodayCents,
    status: 'active',
    receiptId: record.receiptId,
    entitlementToken: record.entitlementToken,
    tokenVersion: record.tokenVersion,
    billingName: record.billingName,
    cardLast4: record.cardLast4,
    activatedAtMs: record.activatedAtMs,
    canceledAtMs: null,
    cancelReason: '',
    isAdminDemo: false,
    isAdmin: authUser.isAdmin,
  });
});

app.post('/api/billing/cancel', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google before managing subscription cancellation.' });
    return;
  }

  const body = req.body as {
    cancelReason?: string;
    currentEntitlementToken?: string;
    tier?: string;
  };
  const cancelReason =
    typeof body?.cancelReason === 'string' && body.cancelReason.trim()
      ? body.cancelReason.trim().slice(0, 180)
      : 'Canceled by account owner';

  const existingActive = subscriptionLedger.get(authUser.uid);
  const existingCanceled = canceledLedgerByUid.get(authUser.uid);
  const verifiedToken = verifyEntitlementToken(
    body?.currentEntitlementToken || req.header('x-replyflow-entitlement'),
    authUser.uid
  );

  if (!existingActive && !verifiedToken && !existingCanceled) {
    res.status(403).json({
      error: 'No active verified subscription found to cancel.',
    });
    return;
  }

  const tier: PaidTier =
    existingActive?.tier ||
    verifiedToken?.tier ||
    existingCanceled?.tier ||
    (body?.tier === 'starter' || body?.tier === 'growth' || body?.tier === 'pro'
      ? body.tier
      : 'starter');
  const plan = PLAN_DEFINITIONS[tier];
  const prevVersion = Math.max(
    existingActive?.tokenVersion ?? 0,
    verifiedToken?.ver ?? 0,
    existingCanceled?.tokenVersion ?? 0,
    minTokenVersionByUid.get(authUser.uid) ?? 0
  );
  const nextVersion = prevVersion + 1;
  const now = Date.now();
  const receiptId =
    existingActive?.receiptId ||
    verifiedToken?.receiptId ||
    existingCanceled?.receiptId ||
    `cancel_${now}`;

  const canceledRecord: ServerCanceledRecord = {
    uid: authUser.uid,
    tier,
    onboardingPaid: true,
    onboardingFeeCents: existingActive?.onboardingFeeCents ?? (existingActive?.isAdminDemo ? 0 : ONBOARDING_FEE_USD * 100),
    monthlyPriceCents: existingActive?.monthlyPriceCents ?? plan.monthlyPriceCents,
    tokenVersion: nextVersion,
    receiptId,
    billingName: existingActive?.billingName || existingCanceled?.billingName || 'Account Owner',
    cardLast4: existingActive?.cardLast4 || existingCanceled?.cardLast4 || '4242',
    activatedAtMs: existingActive?.activatedAtMs || verifiedToken?.iat || now,
    canceledAtMs: now,
    cancelReason,
  };

  subscriptionLedger.delete(authUser.uid);
  adminPreviewOverrideUids.delete(authUser.uid);
  minTokenVersionByUid.set(authUser.uid, nextVersion);
  canceledLedgerByUid.set(authUser.uid, canceledRecord);
  persistStateNow();

  res.json({
    tier: canceledRecord.tier,
    onboardingPaid: true,
    onboardingFeeCents: canceledRecord.onboardingFeeCents,
    monthlyPriceCents: canceledRecord.monthlyPriceCents,
    status: 'canceled',
    receiptId: canceledRecord.receiptId,
    entitlementToken: null,
    tokenVersion: canceledRecord.tokenVersion,
    billingName: canceledRecord.billingName,
    cardLast4: canceledRecord.cardLast4,
    activatedAtMs: canceledRecord.activatedAtMs,
    canceledAtMs: canceledRecord.canceledAtMs,
    cancelReason: canceledRecord.cancelReason,
    isAdmin: authUser.isAdmin,
  });
});

// ============================================================================
// Real Stripe Billing (Checkout Sessions, Customer Portal & Signed Webhooks)
// ============================================================================

const stripeCustomerByUid = new Map<string, string>();
const stripeUidByCustomer = new Map<string, string>();
const processedStripeEventIds = new Set<string>();

function getStripeConfig(): {
  secretKey: string;
  webhookSecret: string;
  mode: 'test' | 'live';
} | null {
  const secretKey = cleanSecretValue(process.env.STRIPE_SECRET_KEY);
  if (!secretKey || !/^(sk|rk)_(test|live)_/.test(secretKey)) return null;
  const webhookSecret = cleanSecretValue(process.env.STRIPE_WEBHOOK_SECRET);
  return {
    secretKey,
    webhookSecret,
    mode: /^(sk|rk)_live_/.test(secretKey) ? 'live' : 'test',
  };
}

function classifyStripeKey(raw: string | undefined): string {
  const val = cleanSecretValue(raw);
  if (!val) return 'missing';
  if (val.startsWith('sk_test_')) return 'sk_test';
  if (val.startsWith('sk_live_')) return 'sk_live';
  if (val.startsWith('rk_test_')) return 'rk_test';
  if (val.startsWith('rk_live_')) return 'rk_live';
  if (val.startsWith('pk_test_')) return 'pk_test';
  if (val.startsWith('pk_live_')) return 'pk_live';
  if (val.startsWith('whsec_')) return 'whsec';
  return 'unrecognized';
}

function getStripePriceId(tier: PaidTier): string | null {
  const map: Record<PaidTier, string | undefined> = {
    starter: process.env.STRIPE_PRICE_STARTER_ID,
    growth: process.env.STRIPE_PRICE_GROWTH_ID,
    pro: process.env.STRIPE_PRICE_PRO_ID,
  };
  const val = cleanSecretValue(map[tier]);
  return /^price_[A-Za-z0-9]+$/.test(val) ? val : null;
}

async function stripeApiRequest<T>(
  secretKey: string,
  endpoint: string,
  method: 'GET' | 'POST',
  formEntries?: Array<[string, string]>
): Promise<{ ok: boolean; status: number; data: T & { error?: { message?: string } } }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    Accept: 'application/json',
  };
  let body: string | undefined;
  if (method === 'POST' && formEntries) {
    const params = new URLSearchParams();
    for (const [k, v] of formEntries) params.append(k, v);
    body = params.toString();
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  const resp = await fetch(`https://api.stripe.com/v1${endpoint}`, { method, headers, body });
  const text = await resp.text();
  let parsed: T & { error?: { message?: string } };
  try {
    parsed = JSON.parse(text) as T & { error?: { message?: string } };
  } catch {
    parsed = { error: { message: text || `Stripe HTTP ${resp.status}` } } as T & {
      error?: { message?: string };
    };
  }
  return { ok: resp.ok, status: resp.status, data: parsed };
}

function verifyStripeWebhookSignature(
  rawBody: Buffer,
  sigHeader: string | undefined,
  webhookSecret: string
): boolean {
  if (!sigHeader || !webhookSecret) return false;
  const parts = sigHeader.split(',').map((p) => p.trim());
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return false;
  }
  const signedPayload = `${timestamp}.${rawBody.toString('utf8')}`;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  return signatures.some((sig) => {
    try {
      const sigBuf = Buffer.from(sig, 'hex');
      if (sigBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(sigBuf, expectedBuf);
    } catch {
      return false;
    }
  });
}

function activatePaidStripeEntitlement(params: {
  uid: string;
  tier: PaidTier;
  receiptId: string;
  customerId?: string;
  billingName?: string;
}): ServerSubscriptionRecord {
  const { uid, tier, receiptId, customerId, billingName } = params;
  const existingRecord = subscriptionLedger.get(uid);
  const prevCanceled = canceledLedgerByUid.get(uid);
  const nextVersion =
    Math.max(
      existingRecord?.tokenVersion ?? 0,
      prevCanceled?.tokenVersion ?? 0,
      minTokenVersionByUid.get(uid) ?? 0
    ) + 1;
  const now = Date.now();
  const plan = PLAN_DEFINITIONS[tier];

  const payload: SignedEntitlementPayload = {
    uid,
    tier,
    ver: nextVersion,
    onboardingPaid: true,
    receiptId,
    iat: now,
    exp: now + 30 * 24 * 60 * 60 * 1000,
  };
  const record: ServerSubscriptionRecord = {
    uid,
    tier,
    onboardingPaid: true,
    onboardingFeeCents: ONBOARDING_FEE_USD * 100,
    monthlyPriceCents: plan.monthlyPriceCents,
    tokenVersion: nextVersion,
    receiptId,
    entitlementToken: signEntitlementToken(payload),
    billingName: (billingName || existingRecord?.billingName || 'Stripe Subscriber').slice(0, 80),
    cardLast4: existingRecord?.cardLast4 || '0000',
    activatedAtMs: now,
  };

  if (customerId) {
    stripeCustomerByUid.set(uid, customerId);
    stripeUidByCustomer.set(customerId, uid);
  }
  adminPreviewOverrideUids.delete(uid);
  canceledLedgerByUid.delete(uid);
  minTokenVersionByUid.set(uid, nextVersion);
  subscriptionLedger.set(uid, record);
  onboardedUids.add(uid);
  persistStateNow();
  return record;
}

function cancelStripeEntitlement(uid: string, reason: string) {
  const existingActive = subscriptionLedger.get(uid);
  const existingCanceled = canceledLedgerByUid.get(uid);
  const tier: PaidTier = existingActive?.tier || existingCanceled?.tier || 'starter';
  const plan = PLAN_DEFINITIONS[tier];
  const nextVersion =
    Math.max(
      existingActive?.tokenVersion ?? 0,
      existingCanceled?.tokenVersion ?? 0,
      minTokenVersionByUid.get(uid) ?? 0
    ) + 1;
  const now = Date.now();
  const canceledRecord: ServerCanceledRecord = {
    uid,
    tier,
    onboardingPaid: true,
    onboardingFeeCents: existingActive?.onboardingFeeCents ?? ONBOARDING_FEE_USD * 100,
    monthlyPriceCents: existingActive?.monthlyPriceCents ?? plan.monthlyPriceCents,
    tokenVersion: nextVersion,
    receiptId: existingActive?.receiptId || existingCanceled?.receiptId || `stripe_cancel_${now}`,
    billingName: existingActive?.billingName || existingCanceled?.billingName || 'Stripe Subscriber',
    cardLast4: existingActive?.cardLast4 || existingCanceled?.cardLast4 || '0000',
    activatedAtMs: existingActive?.activatedAtMs || now,
    canceledAtMs: now,
    cancelReason: reason.slice(0, 180),
  };
  subscriptionLedger.delete(uid);
  adminPreviewOverrideUids.delete(uid);
  minTokenVersionByUid.set(uid, nextVersion);
  canceledLedgerByUid.set(uid, canceledRecord);
  persistStateNow();
}

app.get('/api/billing/stripe/status', async (req, res) => {
  const stripeCfg = getStripeConfig();
  const baseUrl = getPublicBaseUrl(req);
  res.json({
    configured: Boolean(stripeCfg),
    webhookConfigured: Boolean(stripeCfg?.webhookSecret),
    mode: stripeCfg?.mode || null,
    keyFormat: classifyStripeKey(process.env.STRIPE_SECRET_KEY),
    webhookFormat: classifyStripeKey(process.env.STRIPE_WEBHOOK_SECRET),
    webhookUrl: `${baseUrl}/api/billing/stripe/webhook`,
  });
});

app.post('/api/billing/stripe/checkout-session', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google before starting Stripe Checkout.' });
    return;
  }

  const stripeCfg = getStripeConfig();
  if (!stripeCfg) {
    res.status(503).json({
      error: 'Stripe is not configured yet. Add STRIPE_SECRET_KEY (and STRIPE_WEBHOOK_SECRET) in Settings > Secrets.',
    });
    return;
  }

  const body = req.body as { targetTier?: string; currentEntitlementToken?: string };
  const targetTier = body?.targetTier;
  if (targetTier !== 'starter' && targetTier !== 'growth' && targetTier !== 'pro') {
    res.status(400).json({ error: 'Select a valid plan tier (Small Business Pro, Growth, or Concierge Pro).' });
    return;
  }

  const plan = PLAN_DEFINITIONS[targetTier];
  const existingRecord = subscriptionLedger.get(authUser.uid);
  const prevCanceled = canceledLedgerByUid.get(authUser.uid);
  const verifiedPrev = verifyEntitlementToken(body?.currentEntitlementToken, authUser.uid);
  const alreadyOnboarded = Boolean(
    onboardedUids.has(authUser.uid) ||
      existingRecord?.onboardingPaid ||
      verifiedPrev?.onboardingPaid ||
      prevCanceled?.onboardingPaid
  );

  const baseUrl = getPublicBaseUrl(req);
  const entries: Array<[string, string]> = [
    ['mode', 'subscription'],
    ['success_url', `${baseUrl}/?stripe_session_id={CHECKOUT_SESSION_ID}`],
    ['cancel_url', `${baseUrl}/?stripe_canceled=1`],
    ['client_reference_id', authUser.uid],
    ['metadata[uid]', authUser.uid],
    ['metadata[tier]', targetTier],
    ['subscription_data[metadata][uid]', authUser.uid],
    ['subscription_data[metadata][tier]', targetTier],
  ];

  const existingCustomerId = stripeCustomerByUid.get(authUser.uid);
  if (existingCustomerId) {
    entries.push(['customer', existingCustomerId]);
  } else if (authUser.email) {
    entries.push(['customer_email', authUser.email]);
  }

  const priceId = getStripePriceId(targetTier);
  if (priceId) {
    entries.push(['line_items[0][price]', priceId]);
    entries.push(['line_items[0][quantity]', '1']);
  } else {
    entries.push(['line_items[0][price_data][currency]', 'usd']);
    entries.push(['line_items[0][price_data][unit_amount]', String(plan.monthlyPriceCents)]);
    entries.push(['line_items[0][price_data][recurring][interval]', 'month']);
    entries.push(['line_items[0][price_data][product_data][name]', `ReplyFlow ${plan.name} Plan`]);
    entries.push(['line_items[0][price_data][product_data][tax_code]', 'txcd_10103001']);
    entries.push(['line_items[0][quantity]', '1']);
  }

  if (!alreadyOnboarded) {
    const onboardingPriceId = cleanSecretValue(process.env.STRIPE_ONBOARDING_PRICE_ID);
    if (/^price_[A-Za-z0-9]+$/.test(onboardingPriceId)) {
      entries.push(['line_items[1][price]', onboardingPriceId]);
      entries.push(['line_items[1][quantity]', '1']);
    } else {
      entries.push(['line_items[1][price_data][currency]', 'usd']);
      entries.push(['line_items[1][price_data][unit_amount]', String(ONBOARDING_FEE_USD * 100)]);
      entries.push(['line_items[1][price_data][product_data][name]', 'ReplyFlow One-Time Onboarding']);
      entries.push(['line_items[1][price_data][product_data][tax_code]', 'txcd_10103001']);
      entries.push(['line_items[1][quantity]', '1']);
    }
  }

  const sessionRes = await stripeApiRequest<{ id?: string; url?: string }>(
    stripeCfg.secretKey,
    '/checkout/sessions',
    'POST',
    entries
  );

  if (!sessionRes.ok || !sessionRes.data.url || !sessionRes.data.id) {
    res.status(sessionRes.status || 502).json({
      error: sessionRes.data?.error?.message || 'Unable to create Stripe Checkout session.',
    });
    return;
  }

  res.json({
    ok: true,
    sessionId: sessionRes.data.id,
    url: sessionRes.data.url,
    mode: stripeCfg.mode,
  });
});

app.get('/api/billing/stripe/session/:sessionId', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google to verify Stripe Checkout session.' });
    return;
  }
  const stripeCfg = getStripeConfig();
  if (!stripeCfg) {
    res.status(503).json({ error: 'Stripe is not configured.' });
    return;
  }
  const sessionId = String(req.params.sessionId || '').trim();
  if (!/^cs_(test|live)_[A-Za-z0-9_]+$/.test(sessionId)) {
    res.status(400).json({ error: 'Invalid Stripe Checkout session ID.' });
    return;
  }

  const sessionRes = await stripeApiRequest<{
    id?: string;
    payment_status?: string;
    status?: string;
    client_reference_id?: string;
    customer?: string;
    customer_details?: { name?: string };
    metadata?: { uid?: string; tier?: string };
  }>(stripeCfg.secretKey, `/checkout/sessions/${encodeURIComponent(sessionId)}`, 'GET');

  if (!sessionRes.ok) {
    res.status(sessionRes.status || 502).json({
      error: sessionRes.data?.error?.message || 'Unable to retrieve Stripe Checkout session.',
    });
    return;
  }

  const sess = sessionRes.data;
  const ownerUid = sess.client_reference_id || sess.metadata?.uid;
  if (ownerUid !== authUser.uid) {
    res.status(403).json({ error: 'Checkout session does not belong to the signed-in account.' });
    return;
  }
  if (sess.payment_status !== 'paid' && sess.status !== 'complete') {
    res.status(409).json({ error: 'Stripe Checkout payment is not completed yet.' });
    return;
  }

  const tierRaw = sess.metadata?.tier;
  const tier: PaidTier =
    tierRaw === 'starter' || tierRaw === 'growth' || tierRaw === 'pro' ? tierRaw : 'growth';
  const record = activatePaidStripeEntitlement({
    uid: authUser.uid,
    tier,
    receiptId: `stripe_${sessionId}`,
    customerId: typeof sess.customer === 'string' ? sess.customer : undefined,
    billingName: sess.customer_details?.name || authUser.email || 'Stripe Subscriber',
  });

  res.json({
    tier: record.tier,
    onboardingPaid: true,
    onboardingFeeCents: record.onboardingFeeCents,
    monthlyPriceCents: record.monthlyPriceCents,
    status: 'active',
    receiptId: record.receiptId,
    entitlementToken: record.entitlementToken,
    tokenVersion: record.tokenVersion,
    billingName: record.billingName,
    cardLast4: record.cardLast4,
    activatedAtMs: record.activatedAtMs,
    canceledAtMs: null,
    cancelReason: '',
    isAdminDemo: false,
    isAdmin: authUser.isAdmin,
  });
});

app.post('/api/billing/stripe/portal-session', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google to open the Stripe Billing Portal.' });
    return;
  }
  const stripeCfg = getStripeConfig();
  if (!stripeCfg) {
    res.status(503).json({ error: 'Stripe is not configured yet.' });
    return;
  }

  let customerId = stripeCustomerByUid.get(authUser.uid);
  if (!customerId && authUser.email) {
    const lookupRes = await stripeApiRequest<{ data?: Array<{ id?: string }> }>(
      stripeCfg.secretKey,
      `/customers?email=${encodeURIComponent(authUser.email)}&limit=1`,
      'GET'
    );
    if (lookupRes.ok && lookupRes.data.data?.[0]?.id) {
      customerId = lookupRes.data.data[0].id;
      stripeCustomerByUid.set(authUser.uid, customerId);
      stripeUidByCustomer.set(customerId, authUser.uid);
      persistStateNow();
    }
  }
  if (!customerId) {
    res.status(404).json({
      error: 'No Stripe customer record found for this account yet. Complete Stripe Checkout first.',
    });
    return;
  }

  const baseUrl = getPublicBaseUrl(req);
  const portalRes = await stripeApiRequest<{ url?: string }>(
    stripeCfg.secretKey,
    '/billing_portal/sessions',
    'POST',
    [
      ['customer', customerId],
      ['return_url', baseUrl],
    ]
  );

  if (!portalRes.ok || !portalRes.data.url) {
    res.status(portalRes.status || 502).json({
      error: portalRes.data?.error?.message || 'Unable to create Stripe Billing Portal session.',
    });
    return;
  }

  res.json({ ok: true, url: portalRes.data.url });
});

app.post('/api/billing/stripe/webhook', (req, res) => {
  const stripeCfg = getStripeConfig();
  if (!stripeCfg || !stripeCfg.webhookSecret) {
    res.status(503).send('Stripe webhook secret is not configured.');
    return;
  }

  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');
  const sigHeader = req.header('stripe-signature');

  if (!verifyStripeWebhookSignature(rawBody, sigHeader, stripeCfg.webhookSecret)) {
    res.status(400).send('Invalid Stripe webhook signature.');
    return;
  }

  let event: {
    id?: string;
    type?: string;
    data?: {
      object?: {
        id?: string;
        customer?: string;
        client_reference_id?: string;
        status?: string;
        payment_status?: string;
        next_payment_attempt?: number | null;
        metadata?: { uid?: string; tier?: string };
        customer_details?: { name?: string };
      };
    };
  };
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    res.status(400).send('Invalid JSON payload.');
    return;
  }

  if (event.id && processedStripeEventIds.has(event.id)) {
    res.json({ received: true, duplicate: true });
    return;
  }
  if (event.id) {
    processedStripeEventIds.add(event.id);
    if (processedStripeEventIds.size > 1000) {
      const first = processedStripeEventIds.values().next().value;
      if (first) processedStripeEventIds.delete(first);
    }
    persistStateNow();
  }

  const obj = event.data?.object;
  const customerId = typeof obj?.customer === 'string' ? obj.customer : undefined;
  const uid =
    obj?.client_reference_id ||
    obj?.metadata?.uid ||
    (customerId ? stripeUidByCustomer.get(customerId) : undefined);

  if (uid) {
    const tierRaw = obj?.metadata?.tier;
    const resolvedTier: PaidTier =
      tierRaw === 'starter' || tierRaw === 'growth' || tierRaw === 'pro'
        ? tierRaw
        : subscriptionLedger.get(uid)?.tier || 'growth';

    if (event.type === 'checkout.session.completed') {
      const isPaid =
        obj?.payment_status !== 'unpaid' &&
        (obj?.payment_status === 'paid' ||
          obj?.payment_status === 'no_payment_required' ||
          obj?.status === 'complete');
      if (isPaid) {
        activatePaidStripeEntitlement({
          uid,
          tier: resolvedTier,
          receiptId: `stripe_${obj?.id || event.id || Date.now()}`,
          customerId,
          billingName: obj?.customer_details?.name,
        });
      }
    } else if (event.type === 'customer.subscription.updated') {
      if (obj?.status === 'active' || obj?.status === 'trialing') {
        activatePaidStripeEntitlement({
          uid,
          tier: resolvedTier,
          receiptId: `stripe_${obj?.id || event.id || Date.now()}`,
          customerId,
        });
      } else if (obj?.status === 'canceled' || obj?.status === 'unpaid') {
        cancelStripeEntitlement(uid, `Stripe subscription ${obj.status}`);
      }
    } else if (event.type === 'customer.subscription.deleted') {
      cancelStripeEntitlement(uid, 'Stripe subscription canceled');
    } else if (event.type === 'invoice.payment_failed') {
      // Only revoke access once Stripe finishes retrying (no next_payment_attempt scheduled)
      if (obj?.next_payment_attempt == null) {
        cancelStripeEntitlement(uid, 'Stripe invoice payment failed');
      }
    }
  }

  res.json({ received: true });
});

interface FrontDeskRequestBody {
  industry: 'auto' | 'roofing' | 'hvac' | 'medspa' | 'dental';
  afterHoursMode: boolean;
  userText: string;
  config: {
    businessName: string;
    personaName: string;
    address: string;
    phone?: string;
    website?: string;
    hoursLabel: string;
    openSlotsSample: string[];
    brain: {
      services: string;
      pricingPolicy: string;
      inspectionsTurnaround: string;
      dropoffAccess: string;
      warrantiesInsurance: string;
      escalationSafety: string;
    };
  };
  threadHistory: Array<{ sender: string; text: string }>;
  currentState: {
    issue: string | null;
    detail: string | null;
    timePref: string | null;
    callbackPhone: string | null;
  };
  resolvedDateHint?: {
    label: string;
    isClosedDay: boolean;
  } | null;
}

function buildFrontDeskPrompt(params: {
  persona: string;
  businessName: string;
  afterHoursMode: boolean;
  address: string;
  phone: string;
  website: string;
  hoursLabel: string;
  slots: string[];
  brain: {
    services: string;
    pricingPolicy: string;
    inspectionsTurnaround: string;
    dropoffAccess: string;
    warrantiesInsurance: string;
    escalationSafety: string;
  };
  currentState: {
    issue?: string | null;
    detail?: string | null;
    timePref?: string | null;
    callbackPhone?: string | null;
  };
  threadHistory: Array<{ sender: string; text: string }>;
  userText: string;
  resolvedDateHint?: { label: string; isClosedDay: boolean } | null;
}): { systemInstruction: string; promptInput: string } {
  const {
    persona,
    businessName,
    afterHoursMode,
    address,
    phone,
    website,
    hoursLabel,
    slots,
    brain: b,
    currentState,
    threadHistory,
    userText,
    resolvedDateHint,
  } = params;

  const todayIso = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const systemInstruction = [
    `You are ${persona}, a warm, concise, reliable front-desk SMS teammate at ${businessName}.`,
    `Today is ${todayIso}. Clock mode: ${afterHoursMode ? 'AFTER HOURS (currently closed)' : 'BUSINESS HOURS (currently open)'}.`,
    `Address & Service Area: ${address}`,
    `Phone: ${phone} | Website: ${website}`,
    `Operating Hours & Closed Days: ${hoursLabel}`,
    ``,
    `KNOWLEDGE BASE:`,
    `1. Services, Specialties & Exclusions: ${b.services}`,
    `2. Pricing Policy & Listed Flat Rates: ${b.pricingPolicy}`,
    `3. Inspections, Quotes & Turnaround Times: ${b.inspectionsTurnaround}`,
    `4. Drop-Off, Property Access & Key Box: ${b.dropoffAccess}`,
    `5. Loaners, Shuttles, Warranties & Insurance: ${b.warrantiesInsurance}`,
    `6. Escalation & Safety Triage Rules: ${b.escalationSafety}`,
    ``,
    `CRITICAL FRONT-DESK RULES:`,
    `1. Sound like a genuine human front-desk teammate texting. NEVER use em-dashes or double-hyphens (--). Use natural periods, commas, or question marks instead.`,
    `2. NEVER re-introduce yourself ("this is ${persona}...") after the opening greeting message.`,
    `3. Remember everything the customer already said in the thread (vehicle, roof issue, preferred time, callback request) and build on it naturally.`,
    `4. If the customer describes a safety hazard (e.g., vehicle violently shaking, brake failure, overheating, smoke, flashing check-engine light, active ceiling leak, gas smell, downed wires, severe dental swelling/bleeding, or post-treatment reaction), immediately give calm safety advice first, set hotLead=true and escalateToHuman=true, and ask for key details so the team can jump on it.`,
    `5. Answer service availability, inspection types, drop-off/key-box instructions, loaner/shuttle/insurance/warranty/cancellation policies, and LISTED flat-rate prices directly from the knowledge base.`,
    `6. NEVER give custom repair or roof replacement quotes over text without an inspection. Explain why briefly, share any relevant listed rate, and offer an inspection slot or advisor callback.`,
    `7. For scheduling: if the customer asks for a specific date (like "on the 14th" or "next Tuesday"), check if it's a closed day (Sunday). If closed, let them know and offer Monday; if open, offer 2 concrete times (e.g. ${slots[0]} or ${slots[2] || slots[1]}) on that date. Only set slotSecured=true once they pick/confirm an actual day AND time.`,
    `8. For active job status checks ("status of my car/roof"), explain warmly that you're at the front desk text line without the live shop board pulled up and are flagging their advisor/coordinator to text or call right back with an update.`,
    `9. Treat a standalone "Cancel" message as an appointment cancellation request (never an SMS unsubscribe).`,
    `10. Stay strictly within ${businessName} customer service (politely deflect off-topic trivia/requests and other industries). Keep SMS replies concise (1 to 3 sentences).`,
    `11. Set routingDestination (e.g. "Senior Service Advisor · Critical Safety Dispatch", "Service Advisor · Callback Queue", "Scheduling Desk", "Claims & Warranty Coordinator", "Front-Desk Concierge"), urgencyLevel ("Critical Safety" | "Priority" | "Standard"), policyMatched (exact business policy applied), and a 1-line intakeNote summarizing key facts documented.`,
  ].join('\n');

  const historyLines = (threadHistory || [])
    .slice(-12)
    .map((m) => `${m.sender}: ${m.text}`)
    .join('\n');

  const promptInput = [
    `Previously extracted lead state:`,
    `- Issue: ${currentState?.issue || 'None yet'}`,
    `- Vehicle / Asset: ${currentState?.detail || 'Not specified'}`,
    `- Time Preference: ${currentState?.timePref || 'None yet'}`,
    `- Callback Phone: ${currentState?.callbackPhone || 'Primary'}`,
    resolvedDateHint
      ? `- Date Hint for latest text: "${resolvedDateHint.label}" (${resolvedDateHint.isClosedDay ? 'CLOSED DAY - Sunday' : 'Open business day'})`
      : '',
    ``,
    `Recent SMS Thread:`,
    historyLines,
    `customer: ${userText.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, promptInput };
}

const FRONTDESK_RESPONSE_SCHEMA = {
  type: 'object' as const,
  properties: {
    reply: { type: 'string' as const },
    customerName: { type: 'string' as const },
    issue: { type: 'string' as const },
    vehicleOrDetail: { type: 'string' as const },
    serviceAddress: { type: 'string' as const },
    insuranceOrWarranty: { type: 'string' as const },
    timePreference: { type: 'string' as const },
    callbackPhone: { type: 'string' as const },
    routingDestination: { type: 'string' as const },
    urgencyLevel: { type: 'string' as const },
    policyMatched: { type: 'string' as const },
    intakeNote: { type: 'string' as const },
    hotLead: { type: 'boolean' as const },
    escalateToHuman: { type: 'boolean' as const },
    slotSecured: { type: 'boolean' as const },
  },
  required: [
    'reply',
    'issue',
    'vehicleOrDetail',
    'timePreference',
    'callbackPhone',
    'routingDestination',
    'urgencyLevel',
    'policyMatched',
    'intakeNote',
    'hotLead',
    'escalateToHuman',
    'slotSecured',
  ],
};

function computeBasicDateHint(text: string): { label: string; isClosedDay: boolean } | null {
  const lower = text.toLowerCase();
  if (/\bsunday\b|\bsun\b/.test(lower)) {
    return { label: 'Sunday', isClosedDay: true };
  }
  const dayMatch = lower.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (dayMatch) {
    const dayName = dayMatch[1][0].toUpperCase() + dayMatch[1].slice(1);
    return { label: dayName, isClosedDay: false };
  }
  return null;
}

app.post('/api/frontdesk', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({
      error: 'Sign in with Google and activate an eligible plan to use Gemini AI.',
    });
    return;
  }

  const entitlement = verifyEntitlementToken(req.header('x-replyflow-entitlement'), authUser.uid);
  if (!entitlement) {
    res.status(403).json({
      error: 'Active paid onboarding required. Complete subscription checkout to unlock workspace features.',
    });
    return;
  }

  const plan = PLAN_DEFINITIONS[entitlement.tier];
  if (!plan.allowGeminiAi) {
    res.status(403).json({
      error: 'Gemini AI Front-Desk Concierge requires Growth ($249/mo) or Concierge Pro ($499/mo).',
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets. Switch to Built-in Rule Engine or add your key.',
    });
    return;
  }

  const body = req.body as FrontDeskRequestBody;
  if (!body || typeof body.userText !== 'string' || !body.userText.trim()) {
    res.status(400).json({ error: 'Missing customer message text.' });
    return;
  }

  const normalizedIndustry = normalizeIndustry(body.industry);
  if (!plan.allowedIndustries.includes(normalizedIndustry)) {
    res.status(403).json({
      error: `The ${normalizedIndustry} vertical is not enabled on your ${plan.name} plan.`,
    });
    return;
  }

  const presetFallback = INDUSTRY_PRESETS[normalizedIndustry];
  const persona = plan.allowCustomBrain
    ? String(body.config?.personaName || presetFallback.personaName).slice(0, 60)
    : presetFallback.personaName;
  const businessName = String(body.config?.businessName || presetFallback.businessName).slice(0, 140);
  const safeAddress = String(body.config?.address || '').slice(0, 300);
  const safePhone = String(body.config?.phone || 'On file').slice(0, 40);
  const safeWebsite = String(body.config?.website || 'Not listed').slice(0, 300);
  const safeHoursLabel = String(body.config?.hoursLabel || '').slice(0, 300);
  const slots = Array.isArray(body.config?.openSlotsSample) && body.config.openSlotsSample.length
    ? body.config.openSlotsSample.slice(0, 10).map((s) => String(s).slice(0, 40))
    : ['8:30 AM', '10:00 AM', '1:30 PM', '3:30 PM'];
  const b = plan.allowCustomBrain && body.config?.brain ? body.config.brain : presetFallback.brain;

  const { systemInstruction, promptInput } = buildFrontDeskPrompt({
    persona,
    businessName,
    afterHoursMode: body.afterHoursMode,
    address: safeAddress,
    phone: safePhone,
    website: safeWebsite,
    hoursLabel: safeHoursLabel,
    slots,
    brain: b,
    currentState: body.currentState || {},
    threadHistory: body.threadHistory || [],
    userText: body.userText,
    resolvedDateHint: body.resolvedDateHint,
  });

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: systemInstruction,
      input: promptInput,
      store: false,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: FRONTDESK_RESPONSE_SCHEMA,
      },
    });

    const rawOutput = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawOutput);
    if (typeof parsed.reply === 'string') {
      parsed.reply = parsed.reply.replace(/—|--/g, ', ').replace(/\s{2,}/g, ' ').trim();
    }
    res.json(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to reach Gemini API.';
    console.error('Front-desk Gemini error:', message);
    res.status(502).json({ error: message });
  }
});

interface CrmSyncRequestBody {
  provider: 'webhook_zapier' | 'tekmetric' | 'shopmonkey' | 'jobber' | 'acculynx' | 'hubspot' | 'gohighlevel';
  webhookUrl?: string;
  apiToken?: string;
  accountOrShopId?: string;
  pipelineOrStage?: string;
  eventType: string;
  isTest?: boolean;
  businessName: string;
  lead: {
    id: string;
    name: string;
    phone: string;
    channel: string;
    stage: string;
    stageLabel: string;
    summary: string;
    hotLead: boolean;
    secured: boolean;
    handoffNote?: string;
  };
}

const DEFAULT_CRM_ENDPOINTS: Record<CrmSyncRequestBody['provider'], string> = {
  webhook_zapier: '',
  tekmetric: 'https://shop.tekmetric.com/api/v1/customers',
  shopmonkey: 'https://api.shopmonkey.io/v3/customer',
  jobber: 'https://api.getjobber.com/api/graphql',
  acculynx: 'https://api.acculynx.com/api/v2/leads',
  hubspot: 'https://api.hubapi.com/crm/v3/objects/contacts',
  gohighlevel: 'https://services.leadconnectorhq.com/contacts/upsert',
};

function buildCrmTargetAndPayload(body: CrmSyncRequestBody) {
  const parts = (body.lead.name || 'Customer').trim().split(/\s+/);
  const firstName = parts[0] || 'Customer';
  const lastName = parts.slice(1).join(' ') || 'Lead';
  const customUrl = (body.webhookUrl || '').trim();
  const targetUrl = customUrl || DEFAULT_CRM_ENDPOINTS[body.provider] || '';

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'ReplyFlow-CRM-Relay/1.0',
  };

  if (body.apiToken?.trim()) {
    if (body.provider === 'webhook_zapier') {
      headers['X-ReplyFlow-Secret'] = body.apiToken.trim();
      headers.Authorization = `Bearer ${body.apiToken.trim()}`;
    } else {
      headers.Authorization = `Bearer ${body.apiToken.trim()}`;
    }
  }

  let payload: Record<string, unknown>;

  if (customUrl || body.provider === 'webhook_zapier') {
    payload = {
      source: 'ReplyFlow',
      provider: body.provider,
      eventType: body.eventType,
      isTest: Boolean(body.isTest),
      businessName: body.businessName,
      accountOrShopId: body.accountOrShopId || undefined,
      pipelineOrStage: body.pipelineOrStage || undefined,
      lead: body.lead,
      timestamp: new Date().toISOString(),
    };
  } else if (body.provider === 'hubspot') {
    payload = {
      properties: {
        firstname: firstName,
        lastname: lastName,
        phone: body.lead.phone,
        hs_lead_status: body.pipelineOrStage || (body.lead.secured ? 'OPEN_DEAL' : 'NEW'),
        description: `[ReplyFlow · ${body.eventType}] ${body.lead.summary}${
          body.lead.handoffNote ? ` | ${body.lead.handoffNote}` : ''
        }`,
      },
    };
  } else if (body.provider === 'gohighlevel') {
    headers.Version = '2021-07-28';
    payload = {
      firstName,
      lastName,
      phone: body.lead.phone,
      locationId: body.accountOrShopId || undefined,
      source: 'ReplyFlow Front Desk',
      tags: [
        'replyflow',
        body.pipelineOrStage || body.lead.stage,
        body.lead.hotLead ? 'hot-lead' : 'standard-lead',
      ].filter(Boolean),
      customFields: [
        { key: 'replyflow_summary', field_value: body.lead.summary },
      ],
    };
  } else if (body.provider === 'tekmetric') {
    payload = {
      shopId: body.accountOrShopId ? Number(body.accountOrShopId) || body.accountOrShopId : undefined,
      firstName,
      lastName,
      phone: [{ number: body.lead.phone, type: 'Mobile', primary: true }],
      notes: `[ReplyFlow · ${body.eventType}] ${body.lead.summary}${
        body.lead.handoffNote ? ` | ${body.lead.handoffNote}` : ''
      }`,
      okForMarketing: !body.lead.summary.toLowerCase().includes('opt out'),
    };
  } else if (body.provider === 'shopmonkey') {
    payload = {
      firstName,
      lastName,
      phoneNumbers: [{ number: body.lead.phone, primary: true }],
      note: `[ReplyFlow · ${body.pipelineOrStage || body.eventType}] ${body.lead.summary}`,
    };
  } else if (body.provider === 'jobber') {
    headers['X-JOBBER-GRAPHQL-VERSION'] = '2025-01-20';
    payload = {
      query: `mutation CreateReplyFlowClient($input: ClientCreateInput!) { clientCreate(input: $input) { client { id } userErrors { message } } }`,
      variables: {
        input: {
          firstName,
          lastName,
          phones: [{ description: 'MAIN', number: body.lead.phone, primary: true }],
          notes: `[ReplyFlow · ${body.eventType}] ${body.lead.summary}`,
        },
      },
    };
  } else {
    // AccuLynx
    payload = {
      firstName,
      lastName,
      phoneNumber: body.lead.phone,
      leadSource: body.pipelineOrStage || 'ReplyFlow Missed-Call Concierge',
      notes: `[ReplyFlow · ${body.eventType}] ${body.lead.summary}`,
    };
  }

  return { targetUrl, headers, payload };
}

app.post('/api/crm/sync', async (req, res) => {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({
      ok: false,
      status: 401,
      message: 'Sign in with Google to relay live CRM sync requests.',
    });
    return;
  }

  const entitlement = verifyEntitlementToken(req.header('x-replyflow-entitlement'), authUser.uid);
  if (!entitlement) {
    res.status(403).json({
      ok: false,
      status: 403,
      message: 'Active onboarding subscription required for CRM sync.',
    });
    return;
  }

  const plan = PLAN_DEFINITIONS[entitlement.tier];
  if (plan.allowedCrms.length === 0) {
    res.status(403).json({
      ok: false,
      status: 403,
      message: 'CRM integrations require Growth ($249/mo) or Concierge Pro ($499/mo).',
    });
    return;
  }

  const body = req.body as CrmSyncRequestBody;
  if (!body || !body.provider || !body.lead) {
    res.status(400).json({ ok: false, status: 400, message: 'Missing CRM provider or lead payload.' });
    return;
  }

  if (!plan.allowedCrms.includes(body.provider)) {
    res.status(403).json({
      ok: false,
      status: 403,
      message: `${body.provider} requires Concierge Pro ($499/mo). Upgrade in Plans & Billing to unlock specialized vertical CRMs.`,
    });
    return;
  }

  const isAutoTriggerEvent =
    body.eventType === 'missed_call' ||
    body.eventType === 'escalation' ||
    body.eventType === 'slot_secured';
  if (isAutoTriggerEvent && !plan.allowAutoCrmSync) {
    res.status(403).json({
      ok: false,
      status: 403,
      message: 'Automatic CRM event sync requires Concierge Pro ($499/mo). Growth includes manual push and connection testing.',
    });
    return;
  }

  const { targetUrl, headers, payload } = buildCrmTargetAndPayload(body);
  if (!targetUrl) {
    res.status(400).json({
      ok: false,
      status: 400,
      message: 'Enter an HTTPS Webhook or CRM endpoint URL before syncing.',
    });
    return;
  }

  const urlCheck = await validateSafeHttpsUrl(targetUrl);
  if (!urlCheck.ok) {
    res.status(400).json({ ok: false, status: 400, message: urlCheck.error });
    return;
  }

  if (body.provider !== 'webhook_zapier' && !body.webhookUrl?.trim() && !body.apiToken?.trim()) {
    res.status(400).json({
      ok: false,
      status: 400,
      message: `Provide an API token for ${body.provider} (or attach a bridge webhook URL).`,
    });
    return;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const crmRes = await fetch(urlCheck.url.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: controller.signal,
    });

    if (crmRes.status >= 300 && crmRes.status < 400) {
      res.status(502).json({
        ok: false,
        status: crmRes.status,
        message: `${body.provider} endpoint returned a redirect (HTTP ${crmRes.status}), which was blocked for security. Use the final HTTPS endpoint URL directly.`,
      });
      return;
    }

    const ok = crmRes.ok;
    res.status(ok ? 200 : 502).json({
      ok,
      status: crmRes.status,
      message: ok
        ? `Delivered ${body.eventType} payload to ${body.provider}`
        : `${body.provider} endpoint returned HTTP ${crmRes.status}`,
    });
  } catch (err: unknown) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'CRM endpoint timed out after 8 seconds.'
        : err instanceof Error
        ? err.message
        : 'Unable to reach CRM endpoint.';
    res.status(502).json({ ok: false, status: 502, message: msg });
  } finally {
    clearTimeout(timeoutId);
  }
});

// ============================================================================
// Twilio REST, A2P 10DLC Provisioning & HMAC-Signed Voice/SMS Webhooks
// ============================================================================

interface TwilioRouteEntry {
  uid: string;
  businessId: string;
  businessName: string;
  personaName: string;
  industry: IndustryKey;
  hoursLabel: string;
  servicesSummary: string;
  ownerAccountSid?: string;
  useTrialTemplates?: boolean;
  missedCallTemplate?: string;
  dripTemplate?: string;
  dripPreset?: 'test_fast' | 'production';
}

interface LiveDripEntry {
  key: string;
  ownerId: string;
  businessId: string;
  leadId: string;
  leadName: string;
  toPhone: string;
  fromPhone: string;
  ownerAccountSid?: string;
  stage: 'silent_drip_1' | 'silent_drip_2' | 'quote_revival';
  nextRunAtMs: number;
  businessName: string;
  personaName: string;
  useTrialTemplates: boolean;
  dripTemplate: string;
  dripPreset: 'test_fast' | 'production';
}

interface ScopedTwilioEvent {
  ownerId: string;
  event: TwilioWebhookEvent;
}

const optedOutPhones = new Set<string>();
const twilioRoutesByPhone = new Map<string, TwilioRouteEntry>();
const twilioPhoneOwnerSid = new Map<string, string>();
const twilioPhoneOwnerBySid = new Map<string, string>();
const twilioSmsSessionStates = new Map<string, SimState>();
const liveDripQueue = new Map<string, LiveDripEntry>();
const recentTwilioEvents: ScopedTwilioEvent[] = [];

interface PersistedServerState {
  version: number;
  savedAtMs: number;
  optedOutPhones: string[];
  twilioRoutesByPhone: Array<[string, TwilioRouteEntry]>;
  twilioPhoneOwnerSid: Array<[string, string]>;
  twilioPhoneOwnerBySid: Array<[string, string]>;
  twilioSmsSessionStates: Array<[string, SimState]>;
  liveDripQueue: Array<[string, LiveDripEntry]>;
  subscriptionLedger: Array<[string, ServerSubscriptionRecord]>;
  canceledLedgerByUid: Array<[string, ServerCanceledRecord]>;
  minTokenVersionByUid: Array<[string, number]>;
  adminPreviewOverrideUids: string[];
  stripeCustomerByUid: Array<[string, string]>;
  stripeUidByCustomer: Array<[string, string]>;
  onboardedUids: string[];
  processedStripeEventIds: string[];
}

function loadPersistedState() {
  try {
    if (!fs.existsSync(REPLYFLOW_STATE_FILE)) return;
    const raw = fs.readFileSync(REPLYFLOW_STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedServerState>;
    if (!parsed || typeof parsed !== 'object') return;

    if (Array.isArray(parsed.optedOutPhones)) {
      for (const p of parsed.optedOutPhones) {
        if (typeof p === 'string' && p) optedOutPhones.add(p);
      }
    }
    if (Array.isArray(parsed.twilioRoutesByPhone)) {
      for (const [k, v] of parsed.twilioRoutesByPhone) {
        if (typeof k === 'string' && v && typeof v === 'object') twilioRoutesByPhone.set(k, v);
      }
    }
    if (Array.isArray(parsed.twilioPhoneOwnerSid)) {
      for (const [k, v] of parsed.twilioPhoneOwnerSid) {
        if (typeof k === 'string' && typeof v === 'string') twilioPhoneOwnerSid.set(k, v);
      }
    }
    if (Array.isArray(parsed.twilioPhoneOwnerBySid)) {
      for (const [k, v] of parsed.twilioPhoneOwnerBySid) {
        if (typeof k === 'string' && typeof v === 'string') twilioPhoneOwnerBySid.set(k, v);
      }
    }
    if (Array.isArray(parsed.twilioSmsSessionStates)) {
      for (const [k, v] of parsed.twilioSmsSessionStates) {
        if (typeof k === 'string' && v && typeof v === 'object') twilioSmsSessionStates.set(k, v);
      }
    }
    if (Array.isArray(parsed.liveDripQueue)) {
      for (const [k, v] of parsed.liveDripQueue) {
        if (typeof k === 'string' && v && typeof v === 'object') liveDripQueue.set(k, v);
      }
    }
    if (Array.isArray(parsed.subscriptionLedger)) {
      for (const [k, v] of parsed.subscriptionLedger) {
        if (typeof k === 'string' && v && typeof v === 'object') subscriptionLedger.set(k, v);
      }
    }
    if (Array.isArray(parsed.canceledLedgerByUid)) {
      for (const [k, v] of parsed.canceledLedgerByUid) {
        if (typeof k === 'string' && v && typeof v === 'object') canceledLedgerByUid.set(k, v);
      }
    }
    if (Array.isArray(parsed.minTokenVersionByUid)) {
      for (const [k, v] of parsed.minTokenVersionByUid) {
        if (typeof k === 'string' && typeof v === 'number') minTokenVersionByUid.set(k, v);
      }
    }
    if (Array.isArray(parsed.adminPreviewOverrideUids)) {
      for (const u of parsed.adminPreviewOverrideUids) {
        if (typeof u === 'string' && u) adminPreviewOverrideUids.add(u);
      }
    }
    if (Array.isArray(parsed.stripeCustomerByUid)) {
      for (const [k, v] of parsed.stripeCustomerByUid) {
        if (typeof k === 'string' && typeof v === 'string') stripeCustomerByUid.set(k, v);
      }
    }
    if (Array.isArray(parsed.stripeUidByCustomer)) {
      for (const [k, v] of parsed.stripeUidByCustomer) {
        if (typeof k === 'string' && typeof v === 'string') stripeUidByCustomer.set(k, v);
      }
    }
    if (Array.isArray(parsed.onboardedUids)) {
      for (const u of parsed.onboardedUids) {
        if (typeof u === 'string' && u) onboardedUids.add(u);
      }
    }
    if (Array.isArray(parsed.processedStripeEventIds)) {
      for (const id of parsed.processedStripeEventIds) {
        if (typeof id === 'string' && id) processedStripeEventIds.add(id);
      }
    }
  } catch (err) {
    console.error('Failed to load persisted ReplyFlow state:', err);
  }
}

function persistStateNow() {
  try {
    fs.mkdirSync(REPLYFLOW_STATE_DIR, { recursive: true, mode: 0o700 });
    const snapshot: PersistedServerState = {
      version: 1,
      savedAtMs: Date.now(),
      optedOutPhones: Array.from(optedOutPhones),
      twilioRoutesByPhone: Array.from(twilioRoutesByPhone.entries()),
      twilioPhoneOwnerSid: Array.from(twilioPhoneOwnerSid.entries()),
      twilioPhoneOwnerBySid: Array.from(twilioPhoneOwnerBySid.entries()),
      twilioSmsSessionStates: Array.from(twilioSmsSessionStates.entries()).slice(-500),
      liveDripQueue: Array.from(liveDripQueue.entries()),
      subscriptionLedger: Array.from(subscriptionLedger.entries()),
      canceledLedgerByUid: Array.from(canceledLedgerByUid.entries()),
      minTokenVersionByUid: Array.from(minTokenVersionByUid.entries()),
      adminPreviewOverrideUids: Array.from(adminPreviewOverrideUids),
      stripeCustomerByUid: Array.from(stripeCustomerByUid.entries()),
      stripeUidByCustomer: Array.from(stripeUidByCustomer.entries()),
      onboardedUids: Array.from(onboardedUids),
      processedStripeEventIds: Array.from(processedStripeEventIds).slice(-1000),
    };
    const tmpFile = `${REPLYFLOW_STATE_FILE}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpFile, JSON.stringify(snapshot), { mode: 0o600 });
    fs.renameSync(tmpFile, REPLYFLOW_STATE_FILE);
  } catch (err) {
    console.error('Failed to persist ReplyFlow state:', err);
  }
}

function assertPhoneOwnership(
  phoneNumber: string,
  uid: string
): { ok: true } | { ok: false; error: string } {
  const existing = phoneNumber ? twilioRoutesByPhone.get(phoneNumber) : undefined;
  if (existing?.uid && existing.uid !== uid) {
    return { ok: false, error: 'This phone number is already assigned to another account.' };
  }
  return { ok: true };
}

function assertPhoneSidOwnership(
  phoneSid: string,
  uid: string
): { ok: true } | { ok: false; error: string } {
  const ownerUid = phoneSid ? twilioPhoneOwnerBySid.get(phoneSid) : undefined;
  if (ownerUid && ownerUid !== uid) {
    return { ok: false, error: 'This Twilio phone number SID is already assigned to another account.' };
  }
  return { ok: true };
}

loadPersistedState();

function getDripDelayMs(
  preset: 'test_fast' | 'production' | undefined,
  stage: 'silent_drip_1' | 'silent_drip_2' | 'quote_revival'
): number {
  if (preset === 'test_fast') {
    return stage === 'silent_drip_1' ? 60 * 1000 : 2 * 60 * 1000;
  }
  return stage === 'silent_drip_1' ? 15 * 60 * 1000 : 24 * 60 * 60 * 1000;
}

function resolveValidTrialTemplate(candidate: string | undefined, fallback: string): string {
  const clean = String(candidate || '').trim();
  const hit = TWILIO_TRIAL_SMS_TEMPLATES.find((t) => t.id === clean);
  return hit ? hit.id : fallback;
}

function isRealDeliverablePhone(phone: string): boolean {
  const e164 = normalizeE164(phone);
  if (!/^\+\d{10,15}$/.test(e164)) return false;
  const digits = e164.replace(/\D/g, '');
  // Skip classic 555-01xx demo placeholder numbers
  if (digits.length === 11 && digits.slice(4, 9).startsWith('55501')) return false;
  if (digits.length === 10 && digits.slice(3, 8).startsWith('55501')) return false;
  return true;
}

function cancelDripsForPhone(toPhone: string) {
  const target = normalizeE164(toPhone);
  if (!target) return;
  let removed = false;
  for (const [k, entry] of liveDripQueue.entries()) {
    if (entry.toPhone === target) {
      liveDripQueue.delete(k);
      removed = true;
    }
  }
  if (removed) persistStateNow();
}

function extractSuggestedSlot(text: string): string | undefined {
  const match = text.match(
    /\b((?:today|tomorrow|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)(?:\s+(?:at|around|morning|afternoon))?(?:\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?|\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i
  );
  return match?.[1]?.trim();
}

function recordTwilioEvent(ownerId: string, event: TwilioWebhookEvent) {
  recentTwilioEvents.unshift({ ownerId, event });
  if (recentTwilioEvents.length > 120) {
    recentTwilioEvents.length = 120;
  }
}

function cleanSecretValue(raw: string | undefined): string {
  return (raw || '').trim().replace(/^["']|["']$/g, '').trim();
}

interface TwilioCredentials {
  accountSid: string;
  authMode: 'api_key' | 'auth_token';
  authUsername: string;
  authPassword: string;
  webhookAuthToken: string;
  apiKeySidMasked: string | null;
}

function getTwilioConfigDiagnostic(): string {
  const rawAccountSid = cleanSecretValue(process.env.TWILIO_ACCOUNT_SID);
  const apiKeySid = cleanSecretValue(process.env.TWILIO_API_KEY_SID || process.env.TWILIO_API_KEY);
  const apiKeySecret = cleanSecretValue(
    process.env.TWILIO_API_KEY_SECRET || process.env.TWILIO_API_SECRET
  );
  if (rawAccountSid.startsWith('SK')) {
    return 'TWILIO_ACCOUNT_SID must remain your AC... Account SID. Place your SK... API Key SID in TWILIO_API_KEY_SID and its secret in TWILIO_API_KEY_SECRET.';
  }
  if ((apiKeySid || apiKeySecret) && (!rawAccountSid || rawAccountSid === 'MY_TWILIO_ACCOUNT_SID')) {
    return 'TWILIO_ACCOUNT_SID (AC...) is required alongside TWILIO_API_KEY_SID and TWILIO_API_KEY_SECRET.';
  }
  if (apiKeySid && !apiKeySecret) {
    return 'TWILIO_API_KEY_SECRET is missing in Settings > Secrets.';
  }
  return 'Set TWILIO_ACCOUNT_SID (AC...) plus either TWILIO_API_KEY_SID + TWILIO_API_KEY_SECRET or TWILIO_AUTH_TOKEN in Settings > Secrets.';
}

function getTwilioCredentials(): TwilioCredentials | null {
  const accountSid = cleanSecretValue(process.env.TWILIO_ACCOUNT_SID);
  const authToken = cleanSecretValue(process.env.TWILIO_AUTH_TOKEN);
  const apiKeySid = cleanSecretValue(process.env.TWILIO_API_KEY_SID || process.env.TWILIO_API_KEY);
  const apiKeySecret = cleanSecretValue(
    process.env.TWILIO_API_KEY_SECRET || process.env.TWILIO_API_SECRET
  );

  if (!accountSid || accountSid === 'MY_TWILIO_ACCOUNT_SID' || accountSid.startsWith('SK')) {
    return null;
  }

  const validAuthToken =
    authToken && authToken !== 'MY_TWILIO_AUTH_TOKEN' ? authToken : '';

  if (
    apiKeySid &&
    apiKeySecret &&
    apiKeySid !== 'MY_TWILIO_API_KEY_SID' &&
    apiKeySecret !== 'MY_TWILIO_API_KEY_SECRET'
  ) {
    return {
      accountSid,
      authMode: 'api_key',
      authUsername: apiKeySid,
      authPassword: apiKeySecret,
      webhookAuthToken: validAuthToken,
      apiKeySidMasked: `${apiKeySid.slice(0, 6)}...${apiKeySid.slice(-4)}`,
    };
  }

  if (validAuthToken) {
    return {
      accountSid,
      authMode: 'auth_token',
      authUsername: accountSid,
      authPassword: validAuthToken,
      webhookAuthToken: validAuthToken,
      apiKeySidMasked: null,
    };
  }

  return null;
}

function normalizeE164(raw: string | undefined | null): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (val.startsWith('+') && /^\+\d{7,15}$/.test(val)) {
    return val;
  }
  const digits = val.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits ? `+${digits}` : '';
}

function getPublicBaseUrl(req: express.Request): string {
  const envUrl = cleanSecretValue(process.env.APP_URL);
  if (envUrl && envUrl.startsWith('https://')) {
    return envUrl.replace(/\/+$/, '');
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string' && protoHeader.trim()
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'https';
  const hostHeader = req.headers['x-forwarded-host'];
  const host =
    typeof hostHeader === 'string' && hostHeader.trim()
      ? hostHeader.split(',')[0].trim()
      : req.get('host') || 'localhost:3000';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function computeTwilioSignature(
  authToken: string,
  fullUrl: string,
  params: Record<string, unknown>
): string {
  const keys = Object.keys(params).sort();
  let data = fullUrl;
  for (const k of keys) {
    const v = params[k];
    const strVal = Array.isArray(v) ? v.join('') : String(v ?? '');
    data += k + strVal;
  }
  return crypto.createHmac('sha1', authToken).update(data, 'utf-8').digest('base64');
}

function verifyTwilioWebhookSignature(req: express.Request, authToken: string): boolean {
  const providedSig = req.header('x-twilio-signature')?.trim();
  if (!providedSig) return false;

  const params = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const hostHeader = req.headers['x-forwarded-host'];
  const host =
    typeof hostHeader === 'string' && hostHeader.trim()
      ? hostHeader.split(',')[0].trim()
      : req.get('host') || '';
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string' && protoHeader.trim()
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'https';

  const candidates = new Set<string>();
  const envUrl = cleanSecretValue(process.env.APP_URL).replace(/\/+$/, '');
  if (envUrl) candidates.add(`${envUrl}${req.originalUrl}`);
  if (host) {
    candidates.add(`${proto}://${host}${req.originalUrl}`);
    candidates.add(`https://${host}${req.originalUrl}`);
  }

  for (const candidateUrl of candidates) {
    const expected = computeTwilioSignature(authToken, candidateUrl, params);
    const providedBuf = Buffer.from(providedSig, 'utf-8');
    const expectedBuf = Buffer.from(expected, 'utf-8');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

async function twilioFetch<T = Record<string, unknown>>(
  creds: TwilioCredentials,
  url: string,
  method: 'GET' | 'POST',
  formEntries?: Array<[string, string]>
): Promise<{ ok: boolean; status: number; data: T & { message?: string; code?: number } }> {
  const basicAuth = Buffer.from(`${creds.authUsername}:${creds.authPassword}`).toString('base64');
  const headers: Record<string, string> = {
    Authorization: `Basic ${basicAuth}`,
    Accept: 'application/json',
  };

  let body: string | undefined;
  if (method === 'POST' && formEntries) {
    const params = new URLSearchParams();
    for (const [k, v] of formEntries) {
      params.append(k, v);
    }
    body = params.toString();
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }

  const resp = await fetch(url, { method, headers, body });
  const text = await resp.text();
  let parsed: T & { message?: string; code?: number };
  try {
    parsed = JSON.parse(text) as T & { message?: string; code?: number };
  } catch {
    parsed = { message: text || `Twilio HTTP ${resp.status}` } as T & { message?: string; code?: number };
  }
  return { ok: resp.ok, status: resp.status, data: parsed };
}

async function requireTwilioProEntitlement(
  req: express.Request,
  res: express.Response
): Promise<{ authUser: VerifiedFirebaseUser; tier: PaidTier } | null> {
  const authUser = await verifyFirebaseUser(req.headers.authorization);
  if (!authUser) {
    res.status(401).json({ error: 'Sign in with Google to access Twilio provisioning.' });
    return null;
  }

  const entitlement = verifyEntitlementToken(req.header('x-replyflow-entitlement'), authUser.uid);
  if (!entitlement) {
    res.status(403).json({ error: 'Active paid subscription entitlement required.' });
    return null;
  }

  const plan = PLAN_DEFINITIONS[entitlement.tier];
  if (!plan.allowTwilioProvisioning) {
    res.status(403).json({
      error: 'Live Twilio number provisioning & A2P 10DLC requires Concierge Pro ($499/mo).',
    });
    return null;
  }

  return { authUser, tier: entitlement.tier };
}

interface DiscoveredTwilioNumber {
  phoneSid: string;
  phoneNumber: string;
  friendlyName: string;
  smsEnabled: boolean;
  voiceEnabled: boolean;
  ownerAccountSid: string;
  ownerFriendlyName: string;
}

async function findIncomingNumbersAcrossAccount(
  creds: TwilioCredentials
): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  numbers: DiscoveredTwilioNumber[];
}> {
  const collected: DiscoveredTwilioNumber[] = [];
  const seenSids = new Set<string>();

  const fetchAccountNumbers = async (targetSid: string, ownerFriendlyName: string) => {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      targetSid
    )}/IncomingPhoneNumbers.json?PageSize=50`;
    const res = await twilioFetch<{
      incoming_phone_numbers?: Array<{
        sid?: string;
        phone_number?: string;
        friendly_name?: string;
        capabilities?: { voice?: boolean; sms?: boolean };
      }>;
    }>(creds, url, 'GET');

    if (!res.ok) {
      return res;
    }

    for (const n of res.data.incoming_phone_numbers || []) {
      const sid = n.sid || '';
      const phone = normalizeE164(n.phone_number);
      if (!sid || !phone || seenSids.has(sid)) continue;
      seenSids.add(sid);
      twilioPhoneOwnerSid.set(phone, targetSid);
      collected.push({
        phoneSid: sid,
        phoneNumber: phone,
        friendlyName: n.friendly_name || phone,
        smsEnabled: Boolean(n.capabilities?.sms ?? true),
        voiceEnabled: Boolean(n.capabilities?.voice ?? true),
        ownerAccountSid: targetSid,
        ownerFriendlyName,
      });
    }
    return res;
  };

  const primaryRes = await fetchAccountNumbers(creds.accountSid, 'Primary Account');
  if (!primaryRes.ok) {
    return {
      ok: false,
      status: primaryRes.status || 502,
      error: primaryRes.data?.message || 'Unable to query Twilio IncomingPhoneNumbers.',
      numbers: [],
    };
  }

  // Also scan active subaccounts in case TWILIO_ACCOUNT_SID is a parent/master SID while the Trial number lives on a subaccount.
  const accountsRes = await twilioFetch<{
    accounts?: Array<{ sid?: string; friendly_name?: string; status?: string }>;
  }>(creds, 'https://api.twilio.com/2010-04-01/Accounts.json?Status=active&PageSize=20', 'GET');

  if (accountsRes.ok) {
    for (const acc of accountsRes.data.accounts || []) {
      if (!acc.sid || acc.sid === creds.accountSid) continue;
      await fetchAccountNumbers(acc.sid, acc.friendly_name || acc.sid);
    }
  }

  return { ok: true, status: 200, numbers: collected };
}

app.get('/api/twilio/status', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  const baseUrl = getPublicBaseUrl(req);
  const envTrialPhone = normalizeE164(process.env.TWILIO_PHONE_NUMBER);
  res.json({
    configured: Boolean(creds),
    authMode: creds?.authMode || null,
    apiKeySidMasked: creds?.apiKeySidMasked || null,
    diagnostic: creds ? null : getTwilioConfigDiagnostic(),
    accountSidMasked: creds
      ? `${creds.accountSid.slice(0, 6)}...${creds.accountSid.slice(-4)}`
      : null,
    defaultTrialPhoneNumber: envTrialPhone || null,
    publicBaseUrl: baseUrl,
    smsWebhookUrl: `${baseUrl}/api/twilio/webhook/sms`,
    voiceWebhookUrl: `${baseUrl}/api/twilio/webhook/voice`,
    optedOutCount: optedOutPhones.size,
    trialTemplates: TWILIO_TRIAL_SMS_TEMPLATES,
  });
});

app.get('/api/twilio/numbers/search', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const areaCode = String(req.query.areaCode || '303').replace(/\D/g, '').slice(0, 3);
  const country = req.query.country === 'CA' ? 'CA' : 'US';
  if (areaCode && !/^\d{3}$/.test(areaCode)) {
    res.status(400).json({ error: 'Enter a valid 3-digit North American area code.' });
    return;
  }

  const searchParams = new URLSearchParams({
    SmsEnabled: 'true',
    VoiceEnabled: 'true',
    PageSize: '8',
  });
  if (areaCode) searchParams.set('AreaCode', areaCode);

  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
    creds.accountSid
  )}/AvailablePhoneNumbers/${country}/Local.json?${searchParams.toString()}`;

  const result = await twilioFetch<{
    available_phone_numbers?: Array<{
      phone_number?: string;
      friendly_name?: string;
      locality?: string;
      region?: string;
      capabilities?: { voice?: boolean; SMS?: boolean; MMS?: boolean };
    }>;
  }>(creds, url, 'GET');

  if (!result.ok) {
    res.status(result.status || 502).json({
      error: result.data?.message || 'Unable to search Twilio available phone numbers.',
    });
    return;
  }

  const numbers = (result.data.available_phone_numbers || []).map((n) => ({
    phoneNumber: n.phone_number || '',
    friendlyName: n.friendly_name || n.phone_number || '',
    locality: n.locality || '',
    region: n.region || '',
    smsEnabled: Boolean(n.capabilities?.SMS ?? true),
    voiceEnabled: Boolean(n.capabilities?.voice ?? true),
  }));

  res.json({ numbers });
});

app.get('/api/twilio/numbers/existing', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const found = await findIncomingNumbersAcrossAccount(creds);
  const envTrialPhone = normalizeE164(process.env.TWILIO_PHONE_NUMBER);

  if (!found.ok) {
    const isPermissionLimited =
      found.status === 403 || /permission|active-numbers|not authorized/i.test(found.error || '');
    if (isPermissionLimited) {
      res.json({
        numbers: envTrialPhone
          ? [
              {
                phoneSid: '',
                phoneNumber: envTrialPhone,
                friendlyName: envTrialPhone,
                smsEnabled: true,
                voiceEnabled: true,
                ownerAccountSid: creds.accountSid,
                ownerFriendlyName: 'Trial / Outbound SMS',
              },
            ]
          : [],
        permissionLimited: true,
        diagnostic: found.error || 'Restricted Twilio key cannot list IncomingPhoneNumbers.',
      });
      return;
    }
    res.status(found.status || 502).json({
      error: found.error || 'Unable to load existing Twilio numbers.',
    });
    return;
  }

  const list = found.numbers.map((n) => ({
    phoneSid: n.phoneSid,
    phoneNumber: n.phoneNumber,
    friendlyName: n.friendlyName,
    smsEnabled: n.smsEnabled,
    voiceEnabled: n.voiceEnabled,
    ownerAccountSid: n.ownerAccountSid,
    ownerFriendlyName: n.ownerFriendlyName,
  }));

  if (envTrialPhone && !list.some((n) => n.phoneNumber === envTrialPhone)) {
    list.unshift({
      phoneSid: '',
      phoneNumber: envTrialPhone,
      friendlyName: envTrialPhone,
      smsEnabled: true,
      voiceEnabled: true,
      ownerAccountSid: creds.accountSid,
      ownerFriendlyName: 'Trial / Direct',
    });
  }

  res.json({ numbers: list });
});

app.post('/api/twilio/numbers/attach', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const body = req.body as {
    phoneSid?: string;
    phoneNumber?: string;
    ownerAccountSid?: string;
    businessId?: string;
    businessName?: string;
    personaName?: string;
    industry?: string;
    hoursLabel?: string;
    servicesSummary?: string;
  };

  let phoneSid = (body?.phoneSid || '').trim();
  const phoneNumber = normalizeE164(body?.phoneNumber);
  if (!/^\+\d{10,15}$/.test(phoneNumber)) {
    res.status(400).json({ error: 'Enter a valid Twilio phone number (e.g. +17372583742).' });
    return;
  }

  const phoneOwn = assertPhoneOwnership(phoneNumber, gate.authUser.uid);
  if (!phoneOwn.ok) {
    res.status(403).json({ error: phoneOwn.error });
    return;
  }
  if (/^PN[a-fA-F0-9]{32}$/.test(phoneSid)) {
    const sidOwn = assertPhoneSidOwnership(phoneSid, gate.authUser.uid);
    if (!sidOwn.ok) {
      res.status(403).json({ error: sidOwn.error });
      return;
    }
  }

  let ownerAccountSid = (body?.ownerAccountSid || '').trim() || twilioPhoneOwnerSid.get(phoneNumber) || creds.accountSid;
  let lookupWarning: string | null = null;

  if (!/^PN[a-fA-F0-9]{32}$/.test(phoneSid)) {
    const found = await findIncomingNumbersAcrossAccount(creds);
    if (!found.ok) {
      const isPermissionLimited =
        found.status === 403 || /permission|active-numbers|not authorized/i.test(found.error || '');
      if (!isPermissionLimited) {
        res.status(found.status || 502).json({
          error: found.error || 'Unable to verify existing phone numbers on your Twilio account.',
        });
        return;
      }
      lookupWarning =
        'Attached for outbound SMS without webhook auto-sync (Twilio key lacks active-numbers/list permission).';
    } else {
      const match = found.numbers.find((n) => n.phoneNumber === phoneNumber);
      if (match) {
        phoneSid = match.phoneSid;
        ownerAccountSid = match.ownerAccountSid;
      } else if (found.numbers.length > 0) {
        const maskedSid = `${creds.accountSid.slice(0, 6)}...${creds.accountSid.slice(-4)}`;
        const availableList = found.numbers.map((n) => n.phoneNumber).join(', ');
        res.status(404).json({
          error: `Phone number ${phoneNumber} was not found on Twilio account ${maskedSid}. Available numbers on this account: ${availableList}.`,
        });
        return;
      } else {
        lookupWarning =
          'Attached directly for outbound SMS (no PN SID lookup returned by Twilio API).';
      }
    }
  }

  const businessName = String(body?.businessName || 'ReplyFlow Business').trim().slice(0, 120);
  const baseUrl = getPublicBaseUrl(req);
  const smsUrl = `${baseUrl}/api/twilio/webhook/sms`;
  const voiceUrl = `${baseUrl}/api/twilio/webhook/voice`;

  let webhooksSyncedAt: number | null = null;
  let webhookWarning: string | null = lookupWarning;

  if (/^PN[a-fA-F0-9]{32}$/.test(phoneSid)) {
    const updateRes = await twilioFetch(
      creds,
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
        ownerAccountSid
      )}/IncomingPhoneNumbers/${encodeURIComponent(phoneSid)}.json`,
      'POST',
      [
        ['FriendlyName', `ReplyFlow - ${businessName}`.slice(0, 64)],
        ['SmsUrl', smsUrl],
        ['SmsMethod', 'POST'],
        ['VoiceUrl', voiceUrl],
        ['VoiceMethod', 'POST'],
      ]
    );
    if (updateRes.ok) {
      webhooksSyncedAt = Date.now();
    } else {
      webhookWarning =
        updateRes.data?.message ||
        'Could not update inbound Voice/SMS webhook URL on Twilio yet (outbound SMS still ready).';
    }
  }

  twilioPhoneOwnerSid.set(phoneNumber, ownerAccountSid);
  if (/^PN[a-fA-F0-9]{32}$/.test(phoneSid)) {
    twilioPhoneOwnerBySid.set(phoneSid, gate.authUser.uid);
  }
  twilioRoutesByPhone.set(phoneNumber, {
    uid: gate.authUser.uid,
    businessId: String(body?.businessId || ''),
    businessName,
    personaName: String(body?.personaName || 'Maya').slice(0, 60),
    industry: normalizeIndustry(body?.industry),
    hoursLabel: String(body?.hoursLabel || '').slice(0, 200),
    servicesSummary: String(body?.servicesSummary || '').slice(0, 400),
    ownerAccountSid,
  });
  persistStateNow();

  res.json({
    phoneNumber,
    phoneSid,
    ownerAccountSid,
    messagingServiceSid: '',
    smsWebhookUrl: smsUrl,
    voiceWebhookUrl: voiceUrl,
    webhooksSyncedAt,
    webhookWarning,
  });
});

app.post('/api/twilio/numbers/provision', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const body = req.body as {
    phoneNumber?: string;
    businessId?: string;
    businessName?: string;
    personaName?: string;
    industry?: string;
    hoursLabel?: string;
    servicesSummary?: string;
  };

  const phoneNumber = normalizeE164(body?.phoneNumber);
  if (!/^\+\d{10,15}$/.test(phoneNumber)) {
    res.status(400).json({ error: 'Valid E.164 phone number is required to provision.' });
    return;
  }
  const businessName = String(body?.businessName || 'ReplyFlow Business').trim().slice(0, 120);
  const baseUrl = getPublicBaseUrl(req);
  const smsUrl = `${baseUrl}/api/twilio/webhook/sms`;
  const voiceUrl = `${baseUrl}/api/twilio/webhook/voice`;

  const buyUrl = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
    creds.accountSid
  )}/IncomingPhoneNumbers.json`;
  const purchased = await twilioFetch<{ sid?: string; phone_number?: string }>(creds, buyUrl, 'POST', [
    ['PhoneNumber', phoneNumber],
    ['FriendlyName', `ReplyFlow - ${businessName}`.slice(0, 64)],
    ['SmsUrl', smsUrl],
    ['SmsMethod', 'POST'],
    ['VoiceUrl', voiceUrl],
    ['VoiceMethod', 'POST'],
  ]);

  if (!purchased.ok || !purchased.data.sid) {
    res.status(purchased.status || 502).json({
      error: purchased.data?.message || 'Twilio failed to purchase incoming phone number.',
    });
    return;
  }

  let messagingServiceSid = '';
  const msgSvcRes = await twilioFetch<{ sid?: string }>(
    creds,
    'https://messaging.twilio.com/v1/Services',
    'POST',
    [
      ['FriendlyName', `ReplyFlow - ${businessName}`.slice(0, 64)],
      ['InboundRequestUrl', smsUrl],
      ['InboundMethod', 'POST'],
      ['StickySender', 'true'],
      ['UseInboundWebhookOnNumber', 'true'],
    ]
  );

  if (msgSvcRes.ok && msgSvcRes.data.sid) {
    messagingServiceSid = msgSvcRes.data.sid;
    await twilioFetch(
      creds,
      `https://messaging.twilio.com/v1/Services/${encodeURIComponent(messagingServiceSid)}/PhoneNumbers`,
      'POST',
      [['PhoneNumberSid', purchased.data.sid]]
    );
  }

  const provisionedNumber = normalizeE164(purchased.data.phone_number || phoneNumber);
  twilioPhoneOwnerBySid.set(purchased.data.sid, gate.authUser.uid);
  twilioRoutesByPhone.set(provisionedNumber, {
    uid: gate.authUser.uid,
    businessId: String(body?.businessId || ''),
    businessName,
    personaName: String(body?.personaName || 'Maya').slice(0, 60),
    industry: normalizeIndustry(body?.industry),
    hoursLabel: String(body?.hoursLabel || '').slice(0, 200),
    servicesSummary: String(body?.servicesSummary || '').slice(0, 400),
  });
  persistStateNow();

  res.json({
    phoneNumber: provisionedNumber,
    phoneSid: purchased.data.sid,
    messagingServiceSid,
    smsWebhookUrl: smsUrl,
    voiceWebhookUrl: voiceUrl,
    webhooksSyncedAt: Date.now(),
  });
});

app.post('/api/twilio/numbers/sync-webhooks', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const body = req.body as {
    phoneSid?: string;
    phoneNumber?: string;
    messagingServiceSid?: string;
    businessId?: string;
    businessName?: string;
    personaName?: string;
    industry?: string;
    hoursLabel?: string;
    servicesSummary?: string;
  };

  const phoneSid = (body?.phoneSid || '').trim();
  if (!/^PN[a-fA-F0-9]{32}$/.test(phoneSid)) {
    res.status(400).json({ error: 'Valid Twilio IncomingPhoneNumber SID (PN...) is required.' });
    return;
  }

  const normalizedPhone = normalizeE164(body?.phoneNumber);
  const sidOwn = assertPhoneSidOwnership(phoneSid, gate.authUser.uid);
  if (!sidOwn.ok) {
    res.status(403).json({ error: sidOwn.error });
    return;
  }
  if (normalizedPhone) {
    const phoneOwn = assertPhoneOwnership(normalizedPhone, gate.authUser.uid);
    if (!phoneOwn.ok) {
      res.status(403).json({ error: phoneOwn.error });
      return;
    }
  }
  const ownerAccountSid =
    (normalizedPhone && twilioPhoneOwnerSid.get(normalizedPhone)) || creds.accountSid;
  const baseUrl = getPublicBaseUrl(req);
  const smsUrl = `${baseUrl}/api/twilio/webhook/sms`;
  const voiceUrl = `${baseUrl}/api/twilio/webhook/voice`;

  const updateRes = await twilioFetch(
    creds,
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      ownerAccountSid
    )}/IncomingPhoneNumbers/${encodeURIComponent(phoneSid)}.json`,
    'POST',
    [
      ['SmsUrl', smsUrl],
      ['SmsMethod', 'POST'],
      ['VoiceUrl', voiceUrl],
      ['VoiceMethod', 'POST'],
    ]
  );

  if (!updateRes.ok) {
    res.status(updateRes.status || 502).json({
      error: updateRes.data?.message || 'Failed to sync Twilio number webhooks.',
    });
    return;
  }

  const msgSvcSid = (body?.messagingServiceSid || '').trim();
  if (/^MG[a-fA-F0-9]{32}$/.test(msgSvcSid)) {
    await twilioFetch(
      creds,
      `https://messaging.twilio.com/v1/Services/${encodeURIComponent(msgSvcSid)}`,
      'POST',
      [
        ['InboundRequestUrl', smsUrl],
        ['InboundMethod', 'POST'],
      ]
    );
  }

  twilioPhoneOwnerBySid.set(phoneSid, gate.authUser.uid);
  if (normalizedPhone) {
    twilioRoutesByPhone.set(normalizedPhone, {
      uid: gate.authUser.uid,
      businessId: String(body?.businessId || ''),
      businessName: String(body?.businessName || 'ReplyFlow Business').slice(0, 120),
      personaName: String(body?.personaName || 'Maya').slice(0, 60),
      industry: normalizeIndustry(body?.industry),
      hoursLabel: String(body?.hoursLabel || '').slice(0, 200),
      servicesSummary: String(body?.servicesSummary || '').slice(0, 400),
      ownerAccountSid,
    });
  }
  persistStateNow();

  res.json({
    ok: true,
    smsWebhookUrl: smsUrl,
    voiceWebhookUrl: voiceUrl,
    webhooksSyncedAt: Date.now(),
  });
});

app.post('/api/twilio/routing-sync', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const body = req.body as {
    phoneNumber?: string;
    businessId?: string;
    businessName?: string;
    personaName?: string;
    industry?: string;
    hoursLabel?: string;
    servicesSummary?: string;
    useTrialTemplates?: boolean;
    missedCallTemplate?: string;
    dripTemplate?: string;
    dripPreset?: 'test_fast' | 'production';
  };
  const normalizedPhone = normalizeE164(body?.phoneNumber);
  if (!normalizedPhone) {
    res.json({ ok: true, synced: false });
    return;
  }

  const prev = twilioRoutesByPhone.get(normalizedPhone);
  const phoneOwn = assertPhoneOwnership(normalizedPhone, gate.authUser.uid);
  if (!phoneOwn.ok) {
    res.status(403).json({ error: phoneOwn.error });
    return;
  }
  twilioRoutesByPhone.set(normalizedPhone, {
    uid: gate.authUser.uid,
    businessId: String(body?.businessId || prev?.businessId || ''),
    businessName: String(body?.businessName || 'ReplyFlow Business').slice(0, 120),
    personaName: String(body?.personaName || 'Maya').slice(0, 60),
    industry: normalizeIndustry(body?.industry),
    hoursLabel: String(body?.hoursLabel || '').slice(0, 200),
    servicesSummary: String(body?.servicesSummary || '').slice(0, 400),
    ownerAccountSid: prev?.ownerAccountSid || twilioPhoneOwnerSid.get(normalizedPhone),
    useTrialTemplates:
      typeof body?.useTrialTemplates === 'boolean'
        ? body.useTrialTemplates
        : prev?.useTrialTemplates ?? true,
    missedCallTemplate: resolveValidTrialTemplate(
      body?.missedCallTemplate || prev?.missedCallTemplate,
      'sms_appointment_reminders'
    ),
    dripTemplate: resolveValidTrialTemplate(
      body?.dripTemplate || prev?.dripTemplate,
      'sms_event_notifications'
    ),
    dripPreset:
      body?.dripPreset === 'test_fast' || body?.dripPreset === 'production'
        ? body.dripPreset
        : prev?.dripPreset || 'production',
  });
  persistStateNow();

  res.json({ ok: true, synced: true, phoneNumber: normalizedPhone });
});

app.post('/api/twilio/drips/sync', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const body = req.body as {
    businessId?: string;
    fromPhone?: string;
    businessName?: string;
    personaName?: string;
    useTrialTemplates?: boolean;
    dripTemplate?: string;
    dripPreset?: 'test_fast' | 'production';
    leads?: Array<{
      id?: string;
      name?: string;
      phone?: string;
      stage?: string;
      optedOut?: boolean;
      humanLocked?: boolean;
      secured?: boolean;
      nonSmsLine?: boolean;
      lastCallAt?: number | null;
    }>;
  };

  const businessId = String(body?.businessId || '');
  const fromPhone = normalizeE164(body?.fromPhone) || normalizeE164(process.env.TWILIO_PHONE_NUMBER);
  if (fromPhone) {
    const phoneOwn = assertPhoneOwnership(fromPhone, gate.authUser.uid);
    if (!phoneOwn.ok) {
      res.status(403).json({ error: phoneOwn.error });
      return;
    }
  }
  const preset: 'test_fast' | 'production' =
    body?.dripPreset === 'test_fast' ? 'test_fast' : 'production';
  const useTrialTemplates = body?.useTrialTemplates !== false;
  const dripTemplate = resolveValidTrialTemplate(body?.dripTemplate, 'sms_event_notifications');

  // Clear stale entries for this owner+business that are no longer eligible
  const activeKeys = new Set<string>();
  const now = Date.now();

  if (fromPhone && Array.isArray(body?.leads)) {
    const ownerSid =
      twilioPhoneOwnerSid.get(fromPhone) || twilioRoutesByPhone.get(fromPhone)?.ownerAccountSid;
    for (const lead of body.leads.slice(0, 50)) {
      const leadId = String(lead?.id || '').trim();
      const stage = lead?.stage;
      const eligibleStage =
        stage === 'silent_drip_1' || stage === 'silent_drip_2' || stage === 'quote_revival';
      if (
        !leadId ||
        !eligibleStage ||
        lead.optedOut ||
        lead.humanLocked ||
        lead.secured ||
        lead.nonSmsLine
      ) {
        continue;
      }
      const toPhone = normalizeE164(lead?.phone);
      if (!isRealDeliverablePhone(toPhone) || optedOutPhones.has(toPhone)) continue;

      const key = `${gate.authUser.uid}::${leadId}`;
      activeKeys.add(key);
      const existing = liveDripQueue.get(key);
      const baseMs =
        typeof lead?.lastCallAt === 'number' && lead.lastCallAt > 0 ? lead.lastCallAt : now;
      const desiredDelay = getDripDelayMs(preset, stage);

      if (existing && existing.stage === stage && existing.dripPreset === preset) {
        existing.useTrialTemplates = useTrialTemplates;
        existing.dripTemplate = dripTemplate;
        existing.fromPhone = fromPhone;
        existing.ownerAccountSid = ownerSid;
      } else {
        liveDripQueue.set(key, {
          key,
          ownerId: gate.authUser.uid,
          businessId,
          leadId,
          leadName: String(lead?.name || 'Customer').slice(0, 80),
          toPhone,
          fromPhone,
          ownerAccountSid: ownerSid,
          stage,
          nextRunAtMs: Math.max(now + 15_000, baseMs + desiredDelay),
          businessName: String(body?.businessName || 'ReplyFlow Business').slice(0, 120),
          personaName: String(body?.personaName || 'Maya').slice(0, 60),
          useTrialTemplates,
          dripTemplate,
          dripPreset: preset,
        });
      }
    }
  }

  for (const [k, entry] of liveDripQueue.entries()) {
    if (entry.ownerId === gate.authUser.uid && entry.businessId === businessId && !activeKeys.has(k)) {
      liveDripQueue.delete(k);
    }
  }
  persistStateNow();

  const mine = Array.from(liveDripQueue.values())
    .filter((e) => e.ownerId === gate.authUser.uid && (!businessId || e.businessId === businessId))
    .sort((a, b) => a.nextRunAtMs - b.nextRunAtMs);

  res.json({
    ok: true,
    queuedCount: mine.length,
    nextRunAtMs: mine[0]?.nextRunAtMs || null,
  });
});

app.get('/api/twilio/drips/status', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const businessId = String(req.query.businessId || '');
  const mine = Array.from(liveDripQueue.values())
    .filter((e) => e.ownerId === gate.authUser.uid && (!businessId || e.businessId === businessId))
    .sort((a, b) => a.nextRunAtMs - b.nextRunAtMs);

  res.json({
    queuedCount: mine.length,
    nextRunAtMs: mine[0]?.nextRunAtMs || null,
  });
});

app.post('/api/twilio/10dlc/register-brand', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const body = req.body as {
    legalBusinessName?: string;
    ein?: string;
    customerProfileSid?: string;
    a2pProfileBundleSid?: string;
    brandType?: 'STANDARD' | 'SOLE_PROPRIETOR';
  };

  const legalName = String(body?.legalBusinessName || '').trim();
  if (legalName.length < 2) {
    res.status(400).json({ error: 'Legal business name is required for A2P 10DLC registration.' });
    return;
  }

  let customerProfileSid = (body?.customerProfileSid || '').trim();
  const a2pBundleSid = (body?.a2pProfileBundleSid || '').trim();

  if (!customerProfileSid) {
    const profileRes = await twilioFetch<{ sid?: string }>(
      creds,
      'https://trusthub.twilio.com/v1/CustomerProfiles',
      'POST',
      [
        ['FriendlyName', legalName],
        ['Email', gate.authUser.email || 'compliance@replyflow.app'],
        ['PolicySid', 'RNdfbf3fae0e1107f8aded075cead66bac'],
      ]
    );
    if (!profileRes.ok || !profileRes.data.sid) {
      res.status(profileRes.status || 502).json({
        error:
          profileRes.data?.message ||
          'Twilio TrustHub rejected Customer Profile creation. Verify business EIN & TrustHub bundle in Twilio Console.',
      });
      return;
    }
    customerProfileSid = profileRes.data.sid;
  }

  const entries: Array<[string, string]> = [
    ['CustomerProfileBundleSid', customerProfileSid],
    ['BrandType', body?.brandType === 'SOLE_PROPRIETOR' ? 'SOLE_PROPRIETOR' : 'STANDARD'],
  ];
  if (a2pBundleSid) {
    entries.push(['A2PProfileBundleSid', a2pBundleSid]);
  }

  const brandRes = await twilioFetch<{ sid?: string; status?: string; failure_reason?: string }>(
    creds,
    'https://messaging.twilio.com/v1/a2p/BrandRegistrations',
    'POST',
    entries
  );

  if (!brandRes.ok || !brandRes.data.sid) {
    res.status(brandRes.status || 502).json({
      error:
        brandRes.data?.message ||
        brandRes.data?.failure_reason ||
        'Twilio A2P 10DLC Brand registration requires a verified TrustHub Primary & A2P Profile Bundle SID.',
      customerProfileSid,
    });
    return;
  }

  const statusUpper = String(brandRes.data.status || 'PENDING').toUpperCase();
  const tenDlcStatus =
    statusUpper === 'APPROVED'
      ? 'brand_verified'
      : statusUpper === 'FAILED'
      ? 'failed'
      : 'brand_pending';

  res.json({
    brandSid: brandRes.data.sid,
    customerProfileSid,
    twilioStatus: statusUpper,
    tenDlcStatus,
  });
});

app.post('/api/twilio/10dlc/register-campaign', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const body = req.body as {
    messagingServiceSid?: string;
    brandSid?: string;
    businessName?: string;
    description?: string;
    messageSamples?: string[];
  };

  const messagingServiceSid = (body?.messagingServiceSid || '').trim();
  const brandSid = (body?.brandSid || '').trim();
  if (!/^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid)) {
    res.status(400).json({ error: 'Provision a Twilio number & Messaging Service (MG...) before submitting a 10DLC campaign.' });
    return;
  }
  if (!/^BN[a-fA-F0-9]{32}$/.test(brandSid)) {
    res.status(400).json({ error: 'Register an A2P 10DLC Brand (BN...) before submitting a campaign.' });
    return;
  }

  const bizName = String(body?.businessName || 'Local Service Business').trim().slice(0, 100);
  const description = String(
    body?.description ||
      `Missed-call SMS recovery, appointment scheduling, and service status updates for ${bizName} customers.`
  ).slice(0, 400);
  const samples =
    Array.isArray(body?.messageSamples) && body.messageSamples.length >= 2
      ? body.messageSamples.slice(0, 5).map((s) => String(s).slice(0, 320))
      : [
          `Hey! Sorry we missed your call at ${bizName}. How can our front desk help you today? Reply STOP to opt out, HELP for help.`,
          `You are confirmed for Tuesday at 10:00 AM at ${bizName}. Reply with any questions or STOP to unsubscribe.`,
        ];

  const entries: Array<[string, string]> = [
    ['BrandRegistrationSid', brandSid],
    ['Description', description],
    ['UsAppToPersonUsecase', 'CUSTOMER_CARE'],
    [
      'MessageFlow',
      `Customers initiate contact by calling ${bizName} or opting in via text/web form to receive appointment scheduling and missed-call follow-ups.`,
    ],
    ['HasEmbeddedLinks', 'false'],
    ['HasEmbeddedPhone', 'true'],
    [
      'OptInMessage',
      `You are opted in to ${bizName} front-desk SMS updates. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`,
    ],
    [
      'OptOutMessage',
      `You have been unsubscribed from ${bizName} SMS messages and will receive no further texts. Reply START to resubscribe.`,
    ],
    [
      'HelpMessage',
      `${bizName} front-desk text support. Call our main line anytime or reply STOP to opt out.`,
    ],
    ['OptInKeywords', 'START'],
    ['OptOutKeywords', 'STOP'],
    ['HelpKeywords', 'HELP'],
  ];
  for (const sample of samples) {
    entries.push(['MessageSamples', sample]);
  }

  const campaignRes = await twilioFetch<{ sid?: string; campaign_status?: string }>(
    creds,
    `https://messaging.twilio.com/v1/Services/${encodeURIComponent(
      messagingServiceSid
    )}/Compliance/UsAppToPerson`,
    'POST',
    entries
  );

  if (!campaignRes.ok || !campaignRes.data.sid) {
    res.status(campaignRes.status || 502).json({
      error: campaignRes.data?.message || 'Twilio A2P 10DLC Campaign registration failed.',
    });
    return;
  }

  const statusUpper = String(campaignRes.data.campaign_status || 'IN_PROGRESS').toUpperCase();
  res.json({
    campaignSid: campaignRes.data.sid,
    campaignStatus: statusUpper,
    tenDlcStatus: statusUpper === 'VERIFIED' ? 'verified' : 'campaign_pending',
  });
});

app.get('/api/twilio/10dlc/status', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const brandSid = String(req.query.brandSid || '').trim();
  const messagingServiceSid = String(req.query.messagingServiceSid || '').trim();
  const campaignSid = String(req.query.campaignSid || '').trim();

  let brandStatus = '';
  let campaignStatus = '';

  if (/^BN[a-fA-F0-9]{32}$/.test(brandSid)) {
    const bRes = await twilioFetch<{ status?: string }>(
      creds,
      `https://messaging.twilio.com/v1/a2p/BrandRegistrations/${encodeURIComponent(brandSid)}`,
      'GET'
    );
    if (bRes.ok) {
      brandStatus = String(bRes.data.status || '').toUpperCase();
    }
  }

  if (/^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid) && /^QE[a-fA-F0-9]{32}$/.test(campaignSid)) {
    const cRes = await twilioFetch<{ campaign_status?: string }>(
      creds,
      `https://messaging.twilio.com/v1/Services/${encodeURIComponent(
        messagingServiceSid
      )}/Compliance/UsAppToPerson/${encodeURIComponent(campaignSid)}`,
      'GET'
    );
    if (cRes.ok) {
      campaignStatus = String(cRes.data.campaign_status || '').toUpperCase();
    }
  }

  let tenDlcStatus = 'not_started';
  if (campaignStatus === 'VERIFIED') tenDlcStatus = 'verified';
  else if (campaignStatus === 'FAILED' || brandStatus === 'FAILED') tenDlcStatus = 'failed';
  else if (campaignStatus) tenDlcStatus = 'campaign_pending';
  else if (brandStatus === 'APPROVED') tenDlcStatus = 'brand_verified';
  else if (brandStatus) tenDlcStatus = 'brand_pending';

  res.json({ brandStatus, campaignStatus, tenDlcStatus });
});

app.post('/api/twilio/sms/send', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const creds = getTwilioCredentials();
  if (!creds) {
    res.status(503).json({
      error: getTwilioConfigDiagnostic(),
    });
    return;
  }

  const body = req.body as {
    to?: string;
    from?: string;
    messagingServiceSid?: string;
    tenDlcStatus?: string;
    body?: string;
    trialTemplate?: string;
    businessName?: string;
  };

  const toNumber = normalizeE164(body?.to);
  const fromNumber = normalizeE164(body?.from) || normalizeE164(process.env.TWILIO_PHONE_NUMBER);
  const msgServiceSid = (body?.messagingServiceSid || '').trim();
  const is10DlcVerified = body?.tenDlcStatus === 'verified';
  const requestedTemplate = String(body?.trialTemplate || '').trim();
  const matchedTemplate = requestedTemplate
    ? TWILIO_TRIAL_SMS_TEMPLATES.find((t) => t.id === requestedTemplate)
    : undefined;
  if (requestedTemplate && !matchedTemplate) {
    res.status(400).json({
      error: `Invalid Twilio Trial template "${requestedTemplate}". Allowed values: ${TWILIO_TRIAL_SMS_TEMPLATES.map((t) => t.id).join(', ')}.`,
    });
    return;
  }
  const smsBody = matchedTemplate ? matchedTemplate.id : String(body?.body || '').trim();

  if (!/^\+\d{10,15}$/.test(toNumber)) {
    res.status(400).json({ error: 'Enter a valid destination phone number (E.164 or 10-digit US).' });
    return;
  }
  if (!fromNumber && !/^MG[a-fA-F0-9]{32}$/.test(msgServiceSid)) {
    res.status(400).json({ error: 'Attach or provision a Twilio phone number first.' });
    return;
  }
  if (!smsBody || smsBody.length > 1600) {
    res.status(400).json({ error: 'SMS body must be between 1 and 1600 characters.' });
    return;
  }

  if (fromNumber) {
    const phoneOwn = assertPhoneOwnership(fromNumber, gate.authUser.uid);
    if (!phoneOwn.ok) {
      res.status(403).json({ error: phoneOwn.error });
      return;
    }
  }

  if (optedOutPhones.has(toNumber)) {
    res.status(409).json({
      error: `Recipient ${toNumber} is on the TCPA STOP suppression list. Outbound SMS blocked.`,
    });
    return;
  }

  let ownerAccountSid =
    (fromNumber && (twilioPhoneOwnerSid.get(fromNumber) || twilioRoutesByPhone.get(fromNumber)?.ownerAccountSid)) ||
    creds.accountSid;
  if (fromNumber && !twilioPhoneOwnerSid.has(fromNumber)) {
    const discovered = await findIncomingNumbersAcrossAccount(creds);
    const matched = discovered.numbers.find((n) => n.phoneNumber === fromNumber);
    if (matched) {
      ownerAccountSid = matched.ownerAccountSid;
    }
  }

  const entries: Array<[string, string]> = [
    ['To', toNumber],
    ['Body', smsBody],
  ];
  // Use direct `From` number in Trial / pre-10DLC demo mode; prefer MessagingServiceSid once 10DLC is verified.
  if (is10DlcVerified && /^MG[a-fA-F0-9]{32}$/.test(msgServiceSid)) {
    entries.push(['MessagingServiceSid', msgServiceSid]);
  } else if (fromNumber) {
    entries.push(['From', fromNumber]);
  } else {
    entries.push(['MessagingServiceSid', msgServiceSid]);
  }

  const smsRes = await twilioFetch<{ sid?: string; status?: string }>(
    creds,
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(ownerAccountSid)}/Messages.json`,
    'POST',
    entries
  );

  if (!smsRes.ok || !smsRes.data.sid) {
    const rawMsg = smsRes.data?.message || 'Twilio failed to send outbound SMS.';
    const isTrialUnverified =
      smsRes.data?.code === 21608 || /unverified/i.test(rawMsg);
    const isInvalidFrom =
      smsRes.data?.code === 21606 || smsRes.data?.code === 21212;
    const isTrialTemplateError =
      smsRes.data?.code === 21614 ||
      smsRes.data?.code === 21656 ||
      /template|trial.*body|custom.*message|pre[- ]?defined/i.test(rawMsg);
    const isUnregistered10Dlc =
      smsRes.data?.code === 30034;
    res.status(smsRes.status || 502).json({
      error: isTrialUnverified
        ? `${rawMsg} (Twilio Trial accounts can only text Verified Caller IDs — add your cell number under Verified Caller IDs in Twilio Console.)`
        : isInvalidFrom
        ? `${rawMsg} (Verify TWILIO_ACCOUNT_SID in Settings > Secrets owns ${fromNumber || 'this Twilio number'}.)`
        : isTrialTemplateError
        ? `${rawMsg} (Twilio Trial accounts block custom SMS text. Select one of the 10 pre-approved templates such as sms_appointment_reminders.)`
        : isUnregistered10Dlc
        ? `${rawMsg} (Carrier blocked unregistered A2P 10DLC traffic. On a Trial account, send using a Trial template to a Verified Caller ID; on a paid account, complete 10DLC.)`
        : rawMsg,
    });
    return;
  }

  const evt: TwilioWebhookEvent = {
    id: `tw-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    kind: 'outbound_sms',
    from: fromNumber || msgServiceSid,
    to: toNumber,
    body: smsBody,
    replySent: `Sent via Twilio (${smsRes.data.status || 'queued'})`,
    twilioSid: smsRes.data.sid,
    businessName: String(body?.businessName || ''),
    createdAtMs: Date.now(),
  };
  recordTwilioEvent(gate.authUser.uid, evt);

  res.json({
    ok: true,
    sid: smsRes.data.sid,
    status: smsRes.data.status || 'queued',
    event: evt,
  });
});

app.get('/api/twilio/events', async (req, res) => {
  const gate = await requireTwilioProEntitlement(req, res);
  if (!gate) return;

  const events = recentTwilioEvents
    .filter((entry) => entry.ownerId === gate.authUser.uid)
    .slice(0, 40)
    .map((entry) => entry.event);

  res.json({ events });
});

app.post('/api/twilio/webhook/voice', async (req, res) => {
  const creds = getTwilioCredentials();
  if (!creds || !creds.webhookAuthToken) {
    res.status(503).type('text/plain').send('TWILIO_AUTH_TOKEN is required to verify signed webhooks.');
    return;
  }
  if (!verifyTwilioWebhookSignature(req, creds.webhookAuthToken)) {
    res.status(403).type('text/plain').send('Forbidden: Invalid X-Twilio-Signature.');
    return;
  }

  const params = req.body as Record<string, string | undefined>;
  const fromPhone = normalizeE164(params.From);
  const toPhone = normalizeE164(params.To);
  const callSid = String(params.CallSid || '');
  const callStatus = String(params.DialCallStatus || params.CallStatus || 'no-answer').toLowerCase();

  const route = twilioRoutesByPhone.get(toPhone);
  const businessName = route?.businessName || 'ReplyFlow Front Desk';
  const personaName = route?.personaName || 'Maya';
  const isMissed =
    callStatus === 'no-answer' ||
    callStatus === 'busy' ||
    callStatus === 'failed' ||
    callStatus === 'canceled' ||
    callStatus === 'ringing';

  let recoveryText = '';
  let twilioMsgSid = '';

  if (isMissed && fromPhone && toPhone) {
    if (optedOutPhones.has(fromPhone)) {
      recoveryText = 'Skipped recovery SMS (caller opted out via STOP).';
    } else {
      const useTrialTemplates = route?.useTrialTemplates !== false;
      const customRecoveryText = `Hey! Sorry we missed your call at ${businessName}, this is ${personaName} at the front desk. How can I help you out today? Reply STOP to opt out, HELP for help.`;
      recoveryText = useTrialTemplates
        ? resolveValidTrialTemplate(route?.missedCallTemplate, 'sms_appointment_reminders')
        : customRecoveryText;
      const ownerSid =
        route?.ownerAccountSid ||
        twilioPhoneOwnerSid.get(toPhone) ||
        String(params.AccountSid || '').trim() ||
        creds.accountSid;
      const smsRes = await twilioFetch<{ sid?: string }>(
        creds,
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(ownerSid)}/Messages.json`,
        'POST',
        [
          ['To', fromPhone],
          ['From', toPhone],
          ['Body', recoveryText],
        ]
      );
      twilioMsgSid = smsRes.data?.sid || '';

      // Enqueue automatic follow-up silent drip #2 for real deliverable callers
      if (route?.uid && isRealDeliverablePhone(fromPhone)) {
        const dripPreset = route.dripPreset || 'production';
        const leadId = `twilio_${fromPhone.replace(/\D/g, '')}`;
        liveDripQueue.set(`${route.uid}::${leadId}`, {
          key: `${route.uid}::${leadId}`,
          ownerId: route.uid,
          businessId: route.businessId || '',
          leadId,
          leadName: fromPhone,
          toPhone: fromPhone,
          fromPhone: toPhone,
          ownerAccountSid: ownerSid,
          stage: 'silent_drip_1',
          nextRunAtMs: Date.now() + getDripDelayMs(dripPreset, 'silent_drip_1'),
          businessName,
          personaName,
          useTrialTemplates,
          dripTemplate: resolveValidTrialTemplate(route.dripTemplate, 'sms_event_notifications'),
          dripPreset,
        });
        persistStateNow();
      }
    }
  }

  if (route?.uid) {
    recordTwilioEvent(route.uid, {
      id: `tw-voice-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      kind: 'voice_missed_call',
      from: fromPhone || String(params.From || ''),
      to: toPhone || String(params.To || ''),
      body: `Inbound voice status: ${callStatus}`,
      replySent: recoveryText || 'Voice webhook handled',
      twilioSid: twilioMsgSid || callSid,
      businessId: route.businessId || undefined,
      businessName,
      stage: isMissed ? 'silent_drip_1' : undefined,
      createdAtMs: Date.now(),
    });
  }

  res
    .status(200)
    .type('text/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${escapeXml(
        `Thanks for calling ${businessName}. We just sent you a quick text message so our front desk can take care of you right away.`
      )}</Say></Response>`
    );
});

app.post('/api/twilio/webhook/sms', async (req, res) => {
  const creds = getTwilioCredentials();
  if (!creds || !creds.webhookAuthToken) {
    res.status(503).type('text/plain').send('TWILIO_AUTH_TOKEN is required to verify signed webhooks.');
    return;
  }
  if (!verifyTwilioWebhookSignature(req, creds.webhookAuthToken)) {
    res.status(403).type('text/plain').send('Forbidden: Invalid X-Twilio-Signature.');
    return;
  }

  const params = req.body as Record<string, string | undefined>;
  const fromPhone = normalizeE164(params.From);
  const toPhone = normalizeE164(params.To);
  const inboundBody = String(params.Body || '').trim();
  const messageSid = String(params.MessageSid || '');

  const route = twilioRoutesByPhone.get(toPhone);
  const businessName = route?.businessName || 'ReplyFlow Front Desk';
  const personaName = route?.personaName || 'Maya';
  const normalizedCmd = inboundBody.toUpperCase().replace(/[^A-Z]/g, '');

  let replyText = '';
  let kind: TwilioWebhookEvent['kind'] = 'inbound_sms';
  let bookingDetected = false;
  let suggestedSlot: string | undefined;

  if (fromPhone) {
    // Customer replied or opted out — always halt pending automated silent drips
    cancelDripsForPhone(fromPhone);
  }

  if (normalizedCmd === 'START' || normalizedCmd === 'UNSTOP') {
    if (fromPhone) {
      optedOutPhones.delete(fromPhone);
      const sessionKey = `${toPhone}::${fromPhone}`;
      const existing = twilioSmsSessionStates.get(sessionKey);
      if (existing) {
        twilioSmsSessionStates.set(sessionKey, { ...existing, optedOut: false });
      }
      persistStateNow();
    }
    kind = 'opt_in';
    replyText = `Welcome back! You have re-subscribed to ${businessName} front-desk texts. How can we help today? Reply STOP to opt out.`;
  } else if (normalizedCmd === 'HELP' || normalizedCmd === 'INFO') {
    replyText = `${businessName} front-desk text line (${personaName}). Msg & data rates may apply. Reply STOP anytime to opt out.`;
  } else if (isOptOutMessage(inboundBody)) {
    if (fromPhone) {
      optedOutPhones.add(fromPhone);
      const sessionKey = `${toPhone}::${fromPhone}`;
      const existing = twilioSmsSessionStates.get(sessionKey);
      if (existing) {
        twilioSmsSessionStates.set(sessionKey, { ...existing, optedOut: true });
      }
      persistStateNow();
    }
    kind = 'opt_out';
    replyText = `You have been unsubscribed from ${businessName} SMS updates and will not receive further messages. Reply START to opt back in.`;
  } else if (
    fromPhone &&
    (optedOutPhones.has(fromPhone) || twilioSmsSessionStates.get(`${toPhone}::${fromPhone}`)?.optedOut)
  ) {
    // Hard TCPA suppression: do not call AI or send any reply to opted-out phones
    optedOutPhones.add(fromPhone);
    persistStateNow();
    if (route?.uid) {
      recordTwilioEvent(route.uid, {
        id: `tw-sms-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        kind: 'opt_out',
        from: fromPhone,
        to: toPhone || String(params.To || ''),
        body: inboundBody,
        replySent: 'Suppressed (recipient previously opted out)',
        twilioSid: messageSid,
        businessId: route.businessId || undefined,
        businessName,
        createdAtMs: Date.now(),
      });
    }
    res.status(200).type('text/xml').send(`<?xml version="1.0" encoding="UTF-8"?><Response></Response>`);
    return;
  } else {
    const routeIndustry = route?.industry || 'auto';
    const basePreset = INDUSTRY_PRESETS[routeIndustry];
    const effectiveConfig = {
      ...basePreset,
      businessName,
      personaName,
      hoursLabel: route?.hoursLabel || basePreset.hoursLabel,
      brain: {
        ...basePreset.brain,
        services: route?.servicesSummary || basePreset.brain.services,
      },
    };
    const sessionKey = `${toPhone}::${fromPhone}`;
    const prevState: SimState = twilioSmsSessionStates.get(sessionKey) || {
      optedOut: false,
      hasActiveBooking: false,
      customerName: null,
      issue: null,
      detail: null,
      serviceAddress: null,
      insuranceOrWarranty: null,
      timePref: null,
      callbackPhone: fromPhone || null,
      routingDestination: 'Front-Desk AI Concierge',
      urgencyLevel: 'Standard',
      policyMatched: null,
      documentedNotes: [],
      hotLead: false,
      escalated: false,
      secured: false,
      resolved: false,
      turnCount: 0,
      lastBotReply: '',
      messages: [],
    };
    const nextState: SimState = {
      ...prevState,
      turnCount: prevState.turnCount + 1,
      messages: [...prevState.messages.slice(-11), { sender: 'customer', text: inboundBody }],
    };

    const compliance = checkHardCompliance(inboundBody, businessName, routeIndustry, nextState, effectiveConfig);
    if (compliance) {
      replyText = compliance.reply;
      if (compliance.optedOut && fromPhone) {
        optedOutPhones.add(fromPhone);
        kind = 'opt_out';
      }
      twilioSmsSessionStates.set(sessionKey, {
        ...nextState,
        ...(typeof compliance.optedOut === 'boolean' ? { optedOut: compliance.optedOut } : {}),
        lastBotReply: replyText,
        messages: [...nextState.messages, { sender: personaName, text: replyText }],
      });
      persistStateNow();
    } else {
      const rulePreview = buildOfflineSafetyNetReply(
        inboundBody,
        effectiveConfig,
        routeIndustry,
        false,
        nextState
      );
      bookingDetected = Boolean(rulePreview.patch.secured);
      suggestedSlot = bookingDetected
        ? rulePreview.patch.timePref || extractSuggestedSlot(inboundBody) || prevState.timePref || undefined
        : rulePreview.patch.timePref || undefined;

      let aiPatch: Partial<SimState> | null = null;
      const ai = getGeminiClient();
      if (ai) {
        try {
          const { systemInstruction, promptInput } = buildFrontDeskPrompt({
            persona: personaName,
            businessName,
            afterHoursMode: false,
            address: effectiveConfig.address,
            phone: effectiveConfig.phone || toPhone || 'On file',
            website: effectiveConfig.website || 'Not listed',
            hoursLabel: effectiveConfig.hoursLabel,
            slots: effectiveConfig.openSlotsSample,
            brain: effectiveConfig.brain,
            currentState: {
              issue: nextState.issue,
              detail: nextState.detail,
              timePref: nextState.timePref,
              callbackPhone: nextState.callbackPhone,
            },
            threadHistory: prevState.messages,
            userText: inboundBody,
            resolvedDateHint: computeBasicDateHint(inboundBody),
          });
          const aiRes = await ai.interactions.create({
            model: 'gemini-4-hydrogen',
            system_instruction: systemInstruction,
            input: promptInput,
            store: false,
            generation_config: { thinking_level: 'low' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: FRONTDESK_RESPONSE_SCHEMA,
            },
          });
          const rawOut = aiRes.output_text?.trim();
          if (rawOut) {
            const parsed = JSON.parse(rawOut) as {
              reply?: string;
              customerName?: string;
              issue?: string;
              vehicleOrDetail?: string;
              timePreference?: string;
              callbackPhone?: string;
              routingDestination?: string;
              urgencyLevel?: string;
              policyMatched?: string;
              intakeNote?: string;
              hotLead?: boolean;
              escalateToHuman?: boolean;
              slotSecured?: boolean;
            };
            if (parsed.reply?.trim()) {
              replyText = parsed.reply.replace(/—|--/g, ', ').replace(/\s{2,}/g, ' ').trim();
              bookingDetected = Boolean(parsed.slotSecured);
              suggestedSlot = parsed.timePreference || suggestedSlot || (bookingDetected ? extractSuggestedSlot(replyText) : undefined);
              aiPatch = {
                customerName: parsed.customerName || nextState.customerName,
                issue: parsed.issue || nextState.issue,
                detail: parsed.vehicleOrDetail || nextState.detail,
                timePref: parsed.timePreference || nextState.timePref,
                callbackPhone: parsed.callbackPhone || nextState.callbackPhone,
                routingDestination: parsed.routingDestination || nextState.routingDestination,
                urgencyLevel: parsed.urgencyLevel === 'Critical Safety' || parsed.urgencyLevel === 'Priority' || parsed.urgencyLevel === 'Standard'
                  ? parsed.urgencyLevel
                  : nextState.urgencyLevel,
                policyMatched: parsed.policyMatched || nextState.policyMatched,
                hotLead: nextState.hotLead || Boolean(parsed.hotLead),
                escalated: nextState.escalated || Boolean(parsed.escalateToHuman),
                documentedNotes: parsed.intakeNote
                  ? [...nextState.documentedNotes.slice(-7), parsed.intakeNote]
                  : nextState.documentedNotes,
              };
            }
          }
        } catch {
          // Fall back cleanly to deterministic universal Rule Engine
        }
      }

      if (!replyText) {
        replyText = rulePreview.reply;
        twilioSmsSessionStates.set(sessionKey, {
          ...nextState,
          ...rulePreview.patch,
          secured: prevState.secured || Boolean(rulePreview.patch.secured),
          lastBotReply: replyText,
          messages: [...nextState.messages, { sender: personaName, text: replyText }],
        });
      } else {
        twilioSmsSessionStates.set(sessionKey, {
          ...nextState,
          ...(aiPatch || {}),
          timePref: suggestedSlot || aiPatch?.timePref || nextState.timePref,
          secured: prevState.secured || bookingDetected,
          lastBotReply: replyText,
          messages: [...nextState.messages, { sender: personaName, text: replyText }],
        });
      }
      persistStateNow();
    }
  }

  if (route?.uid) {
    recordTwilioEvent(route.uid, {
      id: `tw-sms-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      kind,
      from: fromPhone || String(params.From || ''),
      to: toPhone || String(params.To || ''),
      body: inboundBody,
      replySent: replyText,
      twilioSid: messageSid,
      businessId: route.businessId || undefined,
      businessName,
      stage: bookingDetected ? 'secured' : kind === 'opt_out' ? undefined : 'engaged',
      bookingDetected: bookingDetected || undefined,
      suggestedSlot,
      createdAtMs: Date.now(),
    });
  }

  res
    .status(200)
    .type('text/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(replyText)}</Message></Response>`
    );
});

async function processDueLiveDrips() {
  const creds = getTwilioCredentials();
  if (!creds) return;
  const now = Date.now();
  let mutated = false;
  for (const [key, entry] of Array.from(liveDripQueue.entries())) {
    if (entry.nextRunAtMs > now) continue;
    if (optedOutPhones.has(entry.toPhone)) {
      liveDripQueue.delete(key);
      mutated = true;
      continue;
    }

    const nextStage: 'silent_drip_2' | 'silent_drip_3' =
      entry.stage === 'silent_drip_1' ? 'silent_drip_2' : 'silent_drip_3';
    const firstName = entry.leadName.split(' ')[0] || 'there';
    const customText =
      nextStage === 'silent_drip_2'
        ? `Hey ${firstName}, just checking back in from ${entry.businessName}. Still need help getting this taken care of? Reply whenever you have a sec.`
        : `Following up from ${entry.businessName}. We still have openings available if you'd like to get on the schedule.`;
    const bodyText = entry.useTrialTemplates
      ? resolveValidTrialTemplate(entry.dripTemplate, 'sms_event_notifications')
      : customText;

    const ownerSid =
      entry.ownerAccountSid ||
      twilioPhoneOwnerSid.get(entry.fromPhone) ||
      twilioRoutesByPhone.get(entry.fromPhone)?.ownerAccountSid ||
      creds.accountSid;

    try {
      const smsRes = await twilioFetch<{ sid?: string; status?: string }>(
        creds,
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(ownerSid)}/Messages.json`,
        'POST',
        [
          ['To', entry.toPhone],
          ['From', entry.fromPhone],
          ['Body', bodyText],
        ]
      );

      recordTwilioEvent(entry.ownerId, {
        id: `tw-drip-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        kind: 'drip_auto_sent',
        from: entry.fromPhone,
        to: entry.toPhone,
        body: `Auto drip ${nextStage === 'silent_drip_2' ? '#2' : '#3'}`,
        replySent: smsRes.ok
          ? bodyText
          : `Auto-drip failed: ${smsRes.data?.message || 'Twilio error'}`,
        twilioSid: smsRes.data?.sid,
        businessId: entry.businessId || undefined,
        businessName: entry.businessName,
        stage: smsRes.ok ? nextStage : entry.stage,
        createdAtMs: Date.now(),
      });

      if (smsRes.ok && nextStage === 'silent_drip_2') {
        liveDripQueue.set(key, {
          ...entry,
          stage: 'silent_drip_2',
          nextRunAtMs: now + getDripDelayMs(entry.dripPreset, 'silent_drip_2'),
        });
      } else {
        liveDripQueue.delete(key);
      }
      mutated = true;
    } catch {
      liveDripQueue.delete(key);
      mutated = true;
    }
  }
  if (mutated) persistStateNow();
}

let liveDripTimer: ReturnType<typeof setInterval> | null = null;

async function startServer() {
  if (!liveDripTimer) {
    liveDripTimer = setInterval(() => {
      void processDueLiveDrips();
    }, 15_000);
  }
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = fs.existsSync(path.resolve(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const aiReady = Boolean(getGeminiClient());
    const twilioCreds = getTwilioCredentials();
    const stripeCfg = getStripeConfig();
    const appUrlClean = cleanSecretValue(process.env.APP_URL);
    console.log(`ReplyFlow server listening on http://0.0.0.0:${PORT}`);
    console.log(
      `Env files loaded: ${loadedEnvFiles.length ? loadedEnvFiles.join(', ') : 'none (using process env)'} | ` +
        `AI: ${aiReady ? 'yes' : 'no'} | ` +
        `Twilio: ${twilioCreds ? `yes (${twilioCreds.authMode})` : 'no'} | ` +
        `Stripe: ${stripeCfg ? `yes (${stripeCfg.mode}, webhook: ${stripeCfg.webhookSecret ? 'yes' : 'no'})` : 'no'} | ` +
        `APP_URL: ${appUrlClean && appUrlClean !== 'MY_APP_URL' ? appUrlClean : 'unset (using request host)'}`
    );
    if (accidentalEnvTxtPath) {
      console.warn(
        `Warning: Found "${path.basename(accidentalEnvTxtPath)}" — rename it to ".env" so Node loads your keys.`
      );
    }
  });
}

startServer();
