import { ONBOARDING_FEE_USD, PLAN_DEFINITIONS } from './plans';
import { AdminAnalyticsRecord, IndustryKey, PaidTier } from '../types';

const SEED_BUSINESSES: Array<{
  businessName: string;
  ownerEmail: string;
  industry: IndustryKey;
  tier: PaidTier;
  daysAgo: number;
  cancelDaysAgo?: number;
  cancelReason?: string;
}> = [
  // 37 Active Subscriptions
  { businessName: 'Front Range Auto Care', ownerEmail: 'amercer@frontrangeauto.co', industry: 'auto', tier: 'pro', daysAgo: 172 },
  { businessName: 'Peakline Roofing & Storm', ownerEmail: 'elena@peaklineroof.co', industry: 'roofing', tier: 'pro', daysAgo: 165 },
  { businessName: 'Summit Comfort HVAC', ownerEmail: 'clara@summitcomfort.co', industry: 'hvac', tier: 'growth', daysAgo: 158 },
  { businessName: 'Lumina Med Spa Cherry Creek', ownerEmail: 'aria@luminaspa.co', industry: 'medspa', tier: 'pro', daysAgo: 151 },
  { businessName: 'Mile High Smile Studio', ownerEmail: 'dr.chen@milehighsmile.co', industry: 'dental', tier: 'growth', daysAgo: 144 },
  { businessName: 'Ironwood Diesel & Import', ownerEmail: 'derek@ironwoodauto.co', industry: 'auto', tier: 'growth', daysAgo: 139 },
  { businessName: 'Continental Hail & Shingle', ownerEmail: 'marcus@continentalroof.co', industry: 'roofing', tier: 'growth', daysAgo: 134 },
  { businessName: 'Blue Spruce Plumbing & Heat', ownerEmail: 'hannah@bluesprucehvac.co', industry: 'hvac', tier: 'pro', daysAgo: 129 },
  { businessName: 'Verve Laser & Injectables', ownerEmail: 'sienna@verveaesthetics.co', industry: 'medspa', tier: 'growth', daysAgo: 122 },
  { businessName: 'LoDo Family Dentistry', ownerEmail: 'nora@lododental.co', industry: 'dental', tier: 'pro', daysAgo: 118 },
  { businessName: 'Highlands Precision Auto', ownerEmail: 'trevor@highlandsauto.co', industry: 'auto', tier: 'starter', daysAgo: 114 },
  { businessName: 'Red Rocks Exterior & Roof', ownerEmail: 'jordan@redrocksroof.co', industry: 'roofing', tier: 'starter', daysAgo: 109 },
  { businessName: 'Alpine Air Conditioning Co', ownerEmail: 'cole@alpineair.co', industry: 'hvac', tier: 'growth', daysAgo: 104 },
  { businessName: 'Aurelia Skin Lounge', ownerEmail: 'camille@aureliaskin.co', industry: 'medspa', tier: 'growth', daysAgo: 98 },
  { businessName: 'Wash Park Orthodontics', ownerEmail: 'tessa@washparkortho.co', industry: 'dental', tier: 'growth', daysAgo: 92 },
  { businessName: 'Boulder Subaru Specialists', ownerEmail: 'grant@bouldersubaru.co', industry: 'auto', tier: 'pro', daysAgo: 88 },
  { businessName: 'Aspen Ridge Storm Works', ownerEmail: 'keller@aspenridgeroof.co', industry: 'roofing', tier: 'growth', daysAgo: 84 },
  { businessName: 'Centennial Mechanical & Boiler', ownerEmail: 'diane@centennialhvac.co', industry: 'hvac', tier: 'pro', daysAgo: 79 },
  { businessName: 'Solstice Med Spa Littleton', ownerEmail: 'nadia@solsticespa.co', industry: 'medspa', tier: 'growth', daysAgo: 74 },
  { businessName: 'Clear Creek Dental Care', ownerEmail: 'lucas@clearcreekdental.co', industry: 'dental', tier: 'growth', daysAgo: 69 },
  { businessName: 'Arvada Brake & Alignment', ownerEmail: 'devon@arvadabrake.co', industry: 'auto', tier: 'starter', daysAgo: 64 },
  { businessName: 'Pikes Peak Metal Roofing', ownerEmail: 'rachel@pikespeakroof.co', industry: 'roofing', tier: 'pro', daysAgo: 60 },
  { businessName: 'Foothills Comfort & Drains', ownerEmail: 'megan@foothillshvac.co', industry: 'hvac', tier: 'growth', daysAgo: 55 },
  { businessName: 'Crestline Aesthetics Denver', ownerEmail: 'priya@crestlinemedspa.co', industry: 'medspa', tier: 'pro', daysAgo: 51 },
  { businessName: 'Sloan Lake Cosmetic Dental', ownerEmail: 'benjamin@sloanlakesmile.co', industry: 'dental', tier: 'growth', daysAgo: 46 },
  { businessName: 'Golden Gate Transmission', ownerEmail: 'carlos@goldengateauto.co', industry: 'auto', tier: 'growth', daysAgo: 42 },
  { businessName: 'Evergreen Hail Restoration', ownerEmail: 'lauren@evergreenroof.co', industry: 'roofing', tier: 'starter', daysAgo: 38 },
  { businessName: 'Flatirons Furnace & Duct', ownerEmail: 'owen@flatironshvac.co', industry: 'hvac', tier: 'growth', daysAgo: 34 },
  { businessName: 'PureGlow Aesthetics Studio', ownerEmail: 'chloe@pureglowmed.co', industry: 'medspa', tier: 'growth', daysAgo: 29 },
  { businessName: 'Cherry Creek Implant Center', ownerEmail: 'dr.patel@ccimplants.co', industry: 'dental', tier: 'pro', daysAgo: 25 },
  { businessName: 'Aurora Euro Motorworks', ownerEmail: 'viktor@auroraeuro.co', industry: 'auto', tier: 'pro', daysAgo: 21 },
  { businessName: 'Thornton Ridge Roofing', ownerEmail: 'brooke@thorntonridge.co', industry: 'roofing', tier: 'growth', daysAgo: 18 },
  { businessName: 'Broomfield Climate Pros', ownerEmail: 'nathan@broomfieldclimate.co', industry: 'hvac', tier: 'growth', daysAgo: 14 },
  { businessName: 'RiNo Glow Skin Collective', ownerEmail: 'maya@rinoglow.co', industry: 'medspa', tier: 'growth', daysAgo: 11 },
  { businessName: 'Capitol Hill Pediatric Dental', ownerEmail: 'dr.kim@caphilldental.co', industry: 'dental', tier: 'growth', daysAgo: 9 },
  { businessName: 'Littleton Fleet & Tire', ownerEmail: 'sam@littletonfleet.co', industry: 'auto', tier: 'starter', daysAgo: 6 },
  { businessName: 'Parker Storm & Gutter Co', ownerEmail: 'olivia@parkerstorm.co', industry: 'roofing', tier: 'growth', daysAgo: 3 },

  // 13 Canceled Subscriptions (50 Total)
  {
    businessName: 'Westside Garage & Tune',
    ownerEmail: 'frank@westsidegarage.co',
    industry: 'auto',
    tier: 'starter',
    daysAgo: 148,
    cancelDaysAgo: 44,
    cancelReason: 'Seasonal shop slowdown',
  },
  {
    businessName: 'Mesa View Roofing LLC',
    ownerEmail: 'gavin@mesaviewroof.co',
    industry: 'roofing',
    tier: 'starter',
    daysAgo: 136,
    cancelDaysAgo: 38,
    cancelReason: 'Switched to internal receptionist',
  },
  {
    businessName: 'Glacier Peak Cooling',
    ownerEmail: 'wendy@glaciercooling.co',
    industry: 'hvac',
    tier: 'growth',
    daysAgo: 125,
    cancelDaysAgo: 31,
    cancelReason: 'Merged with regional HVAC group',
  },
  {
    businessName: 'Velvet Skin Bar',
    ownerEmail: 'zoe@velvetskinbar.co',
    industry: 'medspa',
    tier: 'growth',
    daysAgo: 119,
    cancelDaysAgo: 28,
    cancelReason: 'Paused marketing spend for Q4',
  },
  {
    businessName: 'Union Station Dental Loft',
    ownerEmail: 'dr.hayes@uniondental.co',
    industry: 'dental',
    tier: 'growth',
    daysAgo: 112,
    cancelDaysAgo: 24,
    cancelReason: 'Missing practice management sync',
  },
  {
    businessName: 'Northglenn Auto & Tire',
    ownerEmail: 'kenny@northglennauto.co',
    industry: 'auto',
    tier: 'starter',
    daysAgo: 99,
    cancelDaysAgo: 21,
    cancelReason: 'Cost optimization',
  },
  {
    businessName: 'Prairie Sky Restorations',
    ownerEmail: 'tara@prairieskyroof.co',
    industry: 'roofing',
    tier: 'growth',
    daysAgo: 94,
    cancelDaysAgo: 18,
    cancelReason: 'Storm season ended',
  },
  {
    businessName: 'Englewood Boiler & Pipe',
    ownerEmail: 'ray@englewoodboiler.co',
    industry: 'hvac',
    tier: 'growth',
    daysAgo: 86,
    cancelDaysAgo: 15,
    cancelReason: 'Booked to capacity for 6 months',
  },
  {
    businessName: 'Radiant Contour Clinic',
    ownerEmail: 'elise@radiantcontour.co',
    industry: 'medspa',
    tier: 'pro',
    daysAgo: 81,
    cancelDaysAgo: 12,
    cancelReason: 'Switched to multi-clinic call center',
  },
  {
    businessName: 'Belmar Smiles Associates',
    ownerEmail: 'dr.ross@belmarsmiles.co',
    industry: 'dental',
    tier: 'growth',
    daysAgo: 73,
    cancelDaysAgo: 10,
    cancelReason: 'Hired dedicated front-desk coordinator',
  },
  {
    businessName: 'Colfax Alignment & Exhaust',
    ownerEmail: 'hector@colfaxauto.co',
    industry: 'auto',
    tier: 'starter',
    daysAgo: 62,
    cancelDaysAgo: 7,
    cancelReason: 'Phone carrier migration delay',
  },
  {
    businessName: 'Timberline Shingle Crew',
    ownerEmail: 'brad@timberlineroof.co',
    industry: 'roofing',
    tier: 'starter',
    daysAgo: 54,
    cancelDaysAgo: 5,
    cancelReason: 'Cost optimization',
  },
  {
    businessName: 'Zenith Aesthetics & Wellness',
    ownerEmail: 'monica@zenithaesthetics.co',
    industry: 'medspa',
    tier: 'growth',
    daysAgo: 45,
    cancelDaysAgo: 2,
    cancelReason: 'Paused marketing spend for Q4',
  },
];

export function buildSeedAnalyticsRecords50(referenceNowMs = Date.now()): AdminAnalyticsRecord[] {
  const dayMs = 24 * 60 * 60 * 1000;
  return SEED_BUSINESSES.map((entry, idx) => {
    const plan = PLAN_DEFINITIONS[entry.tier];
    const isCanceled = typeof entry.cancelDaysAgo === 'number';
    return {
      id: `sub_seed_${String(idx + 1).padStart(2, '0')}`,
      businessName: entry.businessName,
      ownerEmail: entry.ownerEmail,
      industry: entry.industry,
      tier: entry.tier,
      status: isCanceled ? 'canceled' : 'active',
      monthlyPriceCents: plan.monthlyPriceCents,
      onboardingFeeCents: ONBOARDING_FEE_USD * 100,
      startedAtMs: referenceNowMs - entry.daysAgo * dayMs,
      canceledAtMs: isCanceled ? referenceNowMs - entry.cancelDaysAgo! * dayMs : null,
      cancelReason: entry.cancelReason || '',
      isMockSeed: true,
    };
  });
}

export interface AnalyticsKpiSummary {
  totalCount: number;
  activeCount: number;
  canceledCount: number;
  churnRatePct: number;
  activeMrrCents: number;
  activeArrCents: number;
  lostMrrCents: number;
  onboardingRevenueCents: number;
  tierCounts: Record<PaidTier, { active: number; canceled: number }>;
  cancelReasons: Array<{ reason: string; count: number }>;
}

export function computeAnalyticsKpis(records: AdminAnalyticsRecord[]): AnalyticsKpiSummary {
  let activeCount = 0;
  let canceledCount = 0;
  let activeMrrCents = 0;
  let lostMrrCents = 0;
  let onboardingRevenueCents = 0;

  const tierCounts: Record<PaidTier, { active: number; canceled: number }> = {
    starter: { active: 0, canceled: 0 },
    growth: { active: 0, canceled: 0 },
    pro: { active: 0, canceled: 0 },
  };
  const reasonMap = new Map<string, number>();

  for (const r of records) {
    onboardingRevenueCents += r.onboardingFeeCents;
    if (r.status === 'active') {
      activeCount++;
      activeMrrCents += r.monthlyPriceCents;
      tierCounts[r.tier].active++;
    } else {
      canceledCount++;
      lostMrrCents += r.monthlyPriceCents;
      tierCounts[r.tier].canceled++;
      const reason = r.cancelReason.trim() || 'Unspecified';
      reasonMap.set(reason, (reasonMap.get(reason) || 0) + 1);
    }
  }

  const totalCount = records.length;
  const churnRatePct = totalCount > 0 ? Math.round((canceledCount / totalCount) * 1000) / 10 : 0;
  const cancelReasons = Array.from(reasonMap.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalCount,
    activeCount,
    canceledCount,
    churnRatePct,
    activeMrrCents,
    activeArrCents: activeMrrCents * 12,
    lostMrrCents,
    onboardingRevenueCents,
    tierCounts,
    cancelReasons,
  };
}
