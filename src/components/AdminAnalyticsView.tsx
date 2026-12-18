import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Database,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  buildSeedAnalyticsRecords50,
  computeAnalyticsKpis,
} from '../data/adminAnalyticsSeed';
import { PLAN_DEFINITIONS } from '../data/plans';
import { INDUSTRY_OPTIONS } from '../data/presets';
import {
  clearAdminAnalyticsRecords,
  fetchAdminAnalyticsRecords,
  seedAdminAnalytics50,
} from '../firebase';
import { AdminAnalyticsRecord, PaidTier, SubscriptionWriteVerification } from '../types';

interface AdminAnalyticsViewProps {
  userEmail: string | null;
  subscriptionWriteVerification: SubscriptionWriteVerification | null;
  onVerifyLiveSubscriptionWrite: () => Promise<void>;
}

const INDUSTRY_LABEL_MAP = new Map(INDUSTRY_OPTIONS.map((o) => [o.key, o.label]));

export function AdminAnalyticsView({
  userEmail,
  subscriptionWriteVerification,
  onVerifyLiveSubscriptionWrite,
}: AdminAnalyticsViewProps) {
  const [records, setRecords] = useState<AdminAnalyticsRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isMutating, setIsMutating] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'canceled'>('all');
  const [tierFilter, setTierFilter] = useState<'all' | PaidTier>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const loadFromFirestore = async () => {
    setIsLoading(true);
    try {
      const existing = await fetchAdminAnalyticsRecords();
      if (existing.length === 0) {
        const generated = buildSeedAnalyticsRecords50();
        await seedAdminAnalytics50(generated);
        setRecords(generated);
        setNotice('Seeded 50 subscription & cancellation records directly into Cloud Firestore.');
      } else {
        setRecords(existing);
      }
    } catch (err: unknown) {
      setNotice(err instanceof Error ? err.message : 'Unable to load Firestore analytics dataset.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadFromFirestore();
  }, []);

  const handleReseed50 = async () => {
    setIsMutating(true);
    setNotice(null);
    try {
      await clearAdminAnalyticsRecords();
      const fresh = buildSeedAnalyticsRecords50();
      await seedAdminAnalytics50(fresh);
      const reloaded = await fetchAdminAnalyticsRecords();
      setRecords(reloaded);
      setNotice(`Verified ${reloaded.length} records stored in Cloud Firestore (adminAnalyticsRecords).`);
    } catch (err: unknown) {
      setNotice(err instanceof Error ? err.message : 'Failed to re-seed 50 analytics records.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleClearSeed = async () => {
    setIsMutating(true);
    setNotice(null);
    try {
      await clearAdminAnalyticsRecords();
      setRecords([]);
      setNotice('Cleared all mock analytics records from Cloud Firestore.');
    } finally {
      setIsMutating(false);
    }
  };

  const kpis = useMemo(() => computeAnalyticsKpis(records), [records]);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (tierFilter !== 'all' && r.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        r.businessName.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.cancelReason.toLowerCase().includes(q)
      );
    });
  }, [records, searchTerm, statusFilter, tierFilter]);

  return (
    <div className="space-y-6">
      {/* Header & Firestore Seed Controls */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            Admin-Only Revenue &amp; Subscription Ledger ({userEmail})
          </div>
          <h2 className="text-lg font-bold text-white">
            50-Account Subscription &amp; Cancellation Analytics
          </h2>
          <p className="text-xs text-slate-400">
            Backed directly by Cloud Firestore (<span className="font-mono text-slate-300">/adminAnalyticsRecords</span>) and strictly restricted to your verified owner account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isMutating}
            onClick={() => void onVerifyLiveSubscriptionWrite()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-emerald-300 border border-slate-800 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            Verify Live Owner Sub Write
          </button>
          <button
            type="button"
            disabled={isMutating}
            onClick={() => void handleReseed50()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isMutating ? 'animate-spin' : ''}`} />
            Seed / Reset 50 Mock Records
          </button>
          <button
            type="button"
            disabled={isMutating || records.length === 0}
            onClick={() => void handleClearSeed()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 disabled:opacity-40 text-slate-300 border border-slate-800 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Mock Data
          </button>
        </div>
      </section>

      {notice && (
        <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-xl px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {subscriptionWriteVerification && (
        <div className="bg-slate-900 border border-indigo-500/30 rounded-xl px-4 py-3 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-white">Live Server Write Receipt Verified:</span>{' '}
            <span className="font-mono text-indigo-300">{subscriptionWriteVerification.path}</span>
          </div>
          <div className="font-mono text-slate-300 tabular-nums">
            status={subscriptionWriteVerification.status} · tokenVersion=
            {subscriptionWriteVerification.tokenVersion} · checked{' '}
            {new Date(subscriptionWriteVerification.verifiedAtMs).toLocaleTimeString()}
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Admin Subscription KPIs">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Active / Total Accounts</div>
          <div className="font-mono text-2xl font-bold text-white mt-1.5 tabular-nums">
            {kpis.activeCount} / {kpis.totalCount}
          </div>
          <div className="text-[11px] text-emerald-400 mt-1 tabular-nums">
            {kpis.canceledCount} canceled subscriptions logged
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Active Monthly Recurring (MRR)</div>
          <div className="font-mono text-2xl font-bold text-emerald-400 mt-1.5 tabular-nums">
            ${Math.round(kpis.activeMrrCents / 100).toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            ARR Run-Rate: ${Math.round(kpis.activeArrCents / 100).toLocaleString()}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">$299 Onboarding Collected</div>
          <div className="font-mono text-2xl font-bold text-indigo-300 mt-1.5 tabular-nums">
            ${Math.round(kpis.onboardingRevenueCents / 100).toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            Across {kpis.totalCount} onboarded businesses
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Logo Churn &amp; Lost MRR</div>
          <div className="font-mono text-2xl font-bold text-amber-300 mt-1.5 tabular-nums">
            {kpis.churnRatePct}%
          </div>
          <div className="text-[11px] text-rose-300 mt-1 tabular-nums">
            -${Math.round(kpis.lostMrrCents / 100).toLocaleString()}/mo churned MRR
          </div>
        </div>
      </section>

      {/* Tier Breakdown & Cancellation Reason Breakdown */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Tier Distribution (Active vs Canceled)</h3>
          <div className="divide-y divide-slate-800/80 text-xs">
            {(['pro', 'growth', 'starter'] as const).map((t) => {
              const plan = PLAN_DEFINITIONS[t];
              const counts = kpis.tierCounts[t];
              const tierMrr = (counts.active * plan.monthlyPriceCents) / 100;
              return (
                <div key={t} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-white">
                      {plan.name} (${plan.monthlyPriceUsd}/mo)
                    </div>
                    <div className="text-slate-400 mt-0.5 tabular-nums">
                      {counts.active} active · {counts.canceled} canceled
                    </div>
                  </div>
                  <div className="font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                    ${tierMrr.toLocaleString()}/mo
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Cancellation Reasons Breakdown</h3>
          {kpis.cancelReasons.length === 0 ? (
            <p className="text-xs text-slate-500">No cancellations recorded in dataset.</p>
          ) : (
            <div className="divide-y divide-slate-800/80 text-xs">
              {kpis.cancelReasons.map((item) => (
                <div key={item.reason} className="py-2.5 flex items-center justify-between gap-3">
                  <span className="text-slate-200">{item.reason}</span>
                  <span className="font-mono text-amber-300 font-semibold tabular-nums">
                    {item.count} {item.count === 1 ? 'account' : 'accounts'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Filterable 50-Record Ledger Table */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-1 bg-slate-950 border border-slate-800 rounded-lg gap-1">
              {(['all', 'active', 'canceled'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer capitalize ${
                    statusFilter === s ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {s === 'all'
                    ? `All (${records.length})`
                    : s === 'active'
                    ? `Active (${kpis.activeCount})`
                    : `Canceled (${kpis.canceledCount})`}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by plan tier"
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as 'all' | PaidTier)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Tiers</option>
              <option value="pro">Concierge Pro ($499)</option>
              <option value="growth">Growth ($249)</option>
              <option value="starter">Small Business Pro ($99)</option>
            </select>
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search business, email, reason..."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
                <th className="py-3 px-4 font-medium">Business</th>
                <th className="py-3 px-4 font-medium">Vertical</th>
                <th className="py-3 px-4 font-medium">Plan</th>
                <th className="py-3 px-4 font-medium">MRR</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Started</th>
                <th className="py-3 px-4 font-medium">Canceled / Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Loading Firestore subscription records...
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No matching subscription records found. Click &quot;Seed / Reset 50 Mock Records&quot; above.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-800/25">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-white">{rec.businessName}</div>
                      <div className="text-[11px] text-slate-400">{rec.ownerEmail}</div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">
                      {INDUSTRY_LABEL_MAP.get(rec.industry) || rec.industry}
                    </td>
                    <td className="py-2.5 px-4 text-slate-200 font-medium">
                      {PLAN_DEFINITIONS[rec.tier].name}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-100 tabular-nums">
                      ${Math.round(rec.monthlyPriceCents / 100)}/mo
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`font-medium ${
                          rec.status === 'active' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {rec.status === 'active' ? 'Active' : 'Canceled'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-400 tabular-nums">
                      {new Date(rec.startedAtMs).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400">
                      {rec.status === 'canceled' ? (
                        <div>
                          <span className="font-mono text-rose-300 tabular-nums">
                            {rec.canceledAtMs ? new Date(rec.canceledAtMs).toLocaleDateString() : 'Canceled'}
                          </span>
                          {rec.cancelReason && (
                            <span className="text-slate-400"> · {rec.cancelReason}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
