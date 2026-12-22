import { Lead } from '../types';
import { isDemo555Phone } from './frontDeskEngine';

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Mitigate CSV formula injection in Excel / Google Sheets for untrusted lead text
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'replyflow'
  );
}

export function exportLeadsSummaryCsv(leads: Lead[], businessName: string): number {
  const headers = [
    'Name',
    'Phone',
    'Type',
    'Channel',
    'Stage',
    'Status',
    'Hot Lead',
    'Secured',
    'Opted Out',
    'Human In Control',
    'Missed Calls',
    'CRM Sync',
    'Summary',
    'Message Count',
    'Last Message',
    'Last Call Date',
  ];

  const rows = leads.map((lead) => {
    const lastMsg = lead.messages[lead.messages.length - 1];
    const lastMsgFormatted = lastMsg ? `${lastMsg.sender}: ${lastMsg.text}` : '';
    const lastCallIso = lead.lastCallAt ? new Date(lead.lastCallAt).toISOString() : '';
    return [
      lead.name,
      lead.phone,
      isDemo555Phone(lead.phone) ? 'Demo' : 'Live',
      lead.channel,
      lead.stage,
      lead.stageLabel,
      lead.hotLead ? 'Yes' : 'No',
      lead.secured ? 'Yes' : 'No',
      lead.optedOut ? 'Yes' : 'No',
      lead.humanLocked ? 'Yes' : 'No',
      lead.missedCount,
      lead.lastCrmSyncStatus || '',
      lead.summary,
      lead.messages.length,
      lastMsgFormatted,
      lastCallIso,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerCsvDownload(`${safeSlug(businessName)}-leads-${dateStamp}.csv`, csv);
  return leads.length;
}

export function exportTranscriptCsv(leads: Lead[], businessName: string, scopeLabel = 'transcripts'): number {
  const headers = [
    'Lead Name',
    'Phone',
    'Type',
    'Stage',
    'Sender',
    'Timestamp',
    'Message',
  ];

  const rows: string[] = [];
  for (const lead of leads) {
    const leadType = isDemo555Phone(lead.phone) ? 'Demo' : 'Live';
    for (const m of lead.messages) {
      rows.push(
        [
          lead.name,
          lead.phone,
          leadType,
          lead.stageLabel,
          m.sender,
          m.timestamp || '',
          m.text,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerCsvDownload(`${safeSlug(businessName)}-${safeSlug(scopeLabel)}-${dateStamp}.csv`, csv);
  return rows.length;
}
