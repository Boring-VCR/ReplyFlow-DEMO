import { useState } from 'react';
import { CheckCircle2, Link2, Loader2, Lock, PlugZap, ShieldCheck, XCircle } from 'lucide-react';
import { getTierCapabilities } from '../data/plans';
import { CRM_PROVIDERS, DEFAULT_CRM_CONFIG } from '../data/presets';
import { CrmConfig, CrmProvider, CrmSyncLog, PaidTier, SubscriptionTier } from '../types';

interface CrmOnboardingPanelProps {
  tier: SubscriptionTier;
  businessName: string;
  crmConfig: CrmConfig;
  syncLogs: CrmSyncLog[];
  onChange: (nextCrm: CrmConfig) => void;
  onTestConnection: (crmDraft: CrmConfig) => Promise<{ ok: boolean; status: number; message: string }>;
  onRequireUpgrade: (reason: string, requiredTier?: PaidTier) => void;
}

export function CrmOnboardingPanel({
  tier,
  businessName,
  crmConfig,
  syncLogs,
  onChange,
  onTestConnection,
  onRequireUpgrade,
}: CrmOnboardingPanelProps) {
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; status: number; message: string } | null>(null);

  const caps = getTierCapabilities(tier);
  const selectedMeta =
    crmConfig.provider !== 'none' && caps.allowedCrms.includes(crmConfig.provider)
      ? CRM_PROVIDERS.find((p) => p.id === crmConfig.provider) || null
      : null;

  const handleSelectProvider = (provider: CrmProvider) => {
    if (provider !== 'none' && !caps.allowedCrms.includes(provider)) {
      const isCoreCrm = provider === 'webhook_zapier' || provider === 'hubspot' || provider === 'gohighlevel';
      const reqTier: PaidTier = isCoreCrm ? 'growth' : 'pro';
      onRequireUpgrade(
        isCoreCrm
          ? `Core CRM connectors (Zapier/Webhook, HubSpot, GoHighLevel) require Growth ($249/mo).`
          : `Specialized vertical CRMs (${provider}) require Concierge Pro ($499/mo).`,
        reqTier
      );
      return;
    }
    setTestResult(null);
    onChange({
      ...crmConfig,
      provider,
      connectedAt: provider === 'none' ? null : crmConfig.connectedAt,
    });
  };

  const handleRunTest = async () => {
    if (crmConfig.provider === 'none') return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const result = await onTestConnection(crmConfig);
      setTestResult(result);
      if (result.ok) {
        onChange({ ...crmConfig, connectedAt: Date.now() });
      }
    } finally {
      setIsTesting(false);
    }
  };

  const samplePayload = {
    source: 'ReplyFlow Front Desk',
    businessName,
    provider: crmConfig.provider,
    eventType: 'missed_call_lead',
    accountOrShopId: crmConfig.accountOrShopId || undefined,
    pipelineOrStage: crmConfig.pipelineOrStage || 'Front-Desk Intake',
    lead: {
      name: 'Rachel Lindqvist',
      phone: '(720) 555-0139',
      stage: 'secured',
      urgencyLevel: 'Priority',
      routingDestination: 'Confirmed Appointment Calendar',
      policyMatched: 'Appointment Confirmation Policy',
      summary: '2019 Subaru Outback brake squeal booked for Tomorrow 8:30 AM.',
    },
  };

  return (
    <div className="border-t border-slate-800 pt-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 text-indigo-400 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              CRM Onboarding &amp; Live Lead Routing
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Connect your shop or office CRM during onboarding so missed calls, escalations, and booked jobs sync automatically.
            </p>
          </div>
        </div>

        {crmConfig.provider !== 'none' && (
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`text-xs font-medium ${
                crmConfig.connectedAt ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {crmConfig.connectedAt
                ? `Verified (${selectedMeta?.name})`
                : `Pending Verification (${selectedMeta?.name})`}
            </span>
            <button
              type="button"
              onClick={() => handleSelectProvider('none')}
              className="text-xs text-slate-400 hover:text-slate-200 underline cursor-pointer"
            >
              Disconnect
            </button>
          </div>
        )}
      </div>

      {/* CRM Provider Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {CRM_PROVIDERS.map((provider) => {
          const isAllowed = caps.allowedCrms.includes(provider.id);
          const isSelected = isAllowed && crmConfig.provider === provider.id;
          const isCoreCrm =
            provider.id === 'webhook_zapier' ||
            provider.id === 'hubspot' ||
            provider.id === 'gohighlevel';
          const requiredLabel = isCoreCrm ? 'Growth ($249)' : 'Pro ($499)';
          return (
            <button
              key={provider.id}
              type="button"
              onClick={() => handleSelectProvider(provider.id)}
              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                isSelected
                  ? 'bg-indigo-600/15 border-indigo-500 text-white'
                  : isAllowed
                  ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300'
                  : 'bg-slate-950/30 border-slate-800/70 text-slate-500 hover:border-amber-500/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white inline-flex items-center gap-1.5">
                  {!isAllowed && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                  {provider.name}
                </span>
                <span className={`text-[10px] font-medium ${isAllowed ? 'text-indigo-300' : 'text-amber-300'}`}>
                  {isAllowed ? provider.category : requiredLabel}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">{provider.description}</p>
            </button>
          );
        })}
      </div>

      {/* Provider Configuration Form */}
      {selectedMeta && (
        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h4 className="text-xs font-semibold text-white">
                {selectedMeta.name} Connection Settings
              </h4>
              <p className="text-[11px] text-slate-400">
                Credentials are transmitted over HTTPS through the ReplyFlow server relay and never exposed to customers.
              </p>
            </div>
            <button
              type="button"
              disabled={isTesting}
              onClick={() => void handleRunTest()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isTesting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PlugZap className="w-3.5 h-3.5" />
              )}
              {isTesting ? 'Testing Connection...' : 'Test CRM Connection'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="crm-webhook-url" className="block text-xs text-slate-400 mb-1.5">
                {selectedMeta.id === 'webhook_zapier'
                  ? 'Webhook / Zapier Catch Hook URL (HTTPS)'
                  : 'Custom Bridge Webhook URL (Optional — overrides default CRM API URL)'}
              </label>
              <input
                id="crm-webhook-url"
                type="url"
                value={crmConfig.webhookUrl}
                onChange={(e) => onChange({ ...crmConfig, webhookUrl: e.target.value })}
                placeholder={selectedMeta.defaultEndpointHint}
                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="crm-api-token" className="block text-xs text-slate-400 mb-1.5">
                {selectedMeta.tokenLabel}
              </label>
              <input
                id="crm-api-token"
                type="password"
                value={crmConfig.apiToken}
                onChange={(e) => onChange({ ...crmConfig, apiToken: e.target.value })}
                placeholder="Paste bearer token or API key..."
                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="crm-account-id" className="block text-xs text-slate-400 mb-1.5">
                {selectedMeta.accountIdLabel}
              </label>
              <input
                id="crm-account-id"
                type="text"
                value={crmConfig.accountOrShopId}
                onChange={(e) => onChange({ ...crmConfig, accountOrShopId: e.target.value })}
                placeholder={selectedMeta.accountIdPlaceholder}
                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="crm-pipeline-stage" className="block text-xs text-slate-400 mb-1.5">
                {selectedMeta.stageLabel}
              </label>
              <input
                id="crm-pipeline-stage"
                type="text"
                value={crmConfig.pipelineOrStage}
                onChange={(e) => onChange({ ...crmConfig, pipelineOrStage: e.target.value })}
                placeholder={selectedMeta.stagePlaceholder}
                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Sync Triggers */}
          <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-slate-300">
            {!caps.allowAutoCrmSync && (
              <button
                type="button"
                onClick={() =>
                  onRequireUpgrade(
                    'Automatic background CRM event triggers require Concierge Pro ($499/mo).',
                    'pro'
                  )
                }
                className="inline-flex items-center gap-1.5 text-xs text-amber-300 hover:text-amber-200 underline cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Auto-sync event triggers require Concierge Pro ($499/mo)
              </button>
            )}
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={caps.allowAutoCrmSync && crmConfig.autoSyncOnMissedCall}
                onChange={(e) => {
                  if (!caps.allowAutoCrmSync) {
                    onRequireUpgrade('Automatic CRM triggers require Concierge Pro ($499/mo).', 'pro');
                    return;
                  }
                  onChange({ ...crmConfig, autoSyncOnMissedCall: e.target.checked });
                }}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
              />
              Auto-sync new missed-call leads
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={caps.allowAutoCrmSync && crmConfig.autoSyncOnEscalation}
                onChange={(e) => {
                  if (!caps.allowAutoCrmSync) {
                    onRequireUpgrade('Automatic CRM triggers require Concierge Pro ($499/mo).', 'pro');
                    return;
                  }
                  onChange({ ...crmConfig, autoSyncOnEscalation: e.target.checked });
                }}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
              />
              Auto-sync safety / advisor escalations
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={caps.allowAutoCrmSync && crmConfig.autoSyncOnSecured}
                onChange={(e) => {
                  if (!caps.allowAutoCrmSync) {
                    onRequireUpgrade('Automatic CRM triggers require Concierge Pro ($499/mo).', 'pro');
                    return;
                  }
                  onChange({ ...crmConfig, autoSyncOnSecured: e.target.checked });
                }}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
              />
              Auto-sync secured appointments
            </label>
          </div>

          {testResult && (
            <div
              className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2 border ${
                testResult.ok
                  ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-950/30 border-rose-500/30 text-rose-200'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <span>
                {testResult.message} (HTTP {testResult.status})
              </span>
            </div>
          )}

          {/* Mapped Payload Preview */}
          <details className="pt-1">
            <summary className="text-[11px] font-medium text-indigo-300 cursor-pointer hover:text-indigo-200 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Inspect Mapped {selectedMeta.name} Payload Structure
            </summary>
            <pre className="mt-2 bg-slate-900 border border-slate-800 rounded-lg p-3 text-[11px] font-mono text-slate-300 overflow-x-auto">
              {JSON.stringify(samplePayload, null, 2)}
            </pre>
          </details>
        </div>
      )}

      {/* Recent Sync Delivery Logs */}
      {syncLogs.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-slate-300">Recent CRM Sync Activity</h4>
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl divide-y divide-slate-800/80 max-h-48 overflow-y-auto">
            {syncLogs.slice(0, 8).map((log) => (
              <div
                key={log.id}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`font-semibold shrink-0 ${
                      log.status === 'success' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {log.status === 'success' ? 'Synced' : 'Failed'}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="font-medium text-slate-200 shrink-0">{log.provider}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400 truncate">{log.message}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                  {log.eventType} · HTTP {log.httpStatus}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {crmConfig.provider === 'none' && (
        <div className="text-xs text-slate-500">
          Select a CRM connector above to attach it during business onboarding. Remember to click{' '}
          <span className="text-slate-300 font-medium">Save Front-Desk Profile</span> after configuring.
        </div>
      )}
    </div>
  );
}

export { DEFAULT_CRM_CONFIG };
