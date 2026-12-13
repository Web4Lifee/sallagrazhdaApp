/**
 * CSV files for the "Shkarko të dhënat" page. Comma-separated, UTF-8 with a BOM so Excel shows
 * ë and ç correctly, amounts with a decimal point and dates as "2026-12-13 14:05" so spreadsheets
 * read them as numbers and dates.
 */
import { comparePeople, normalize } from './search';
import type { Person, Ticket, TicketKind, TicketStatus } from './types';
import { seasonStatusMap } from '@/store/selectors';

type Cell = string | number | undefined;

export type TicketFilter = {
  personId?: string;
  season?: number;
  status?: TicketStatus;
  kind?: TicketKind;
};

const KIND_LABEL: Record<TicketKind, string> = { annual: 'Tarifa vjetore', payment: 'Pagesë shtesë' };
const STATUS_LABEL: Record<TicketStatus, string> = { paid: 'Paguar', unpaid: 'Pa paguar' };

/** Text a spreadsheet could run as a formula (=, +, -, @) gets a leading apostrophe. */
function cell(value: Cell): string {
  if (value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(header: string[], rows: Cell[][]): string {
  return `﻿${[header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const money = (value: number) => value.toFixed(2);

/** "2026-12-13 14:05" in local time. */
function dateTime(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-12-13" */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "Arbën Çela" → "arben-cela" */
function slug(text: string): string {
  return normalize(text)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function filterTickets(tickets: Ticket[], f: TicketFilter): Ticket[] {
  return tickets.filter(
    (t) =>
      (f.personId === undefined || t.personId === f.personId) &&
      (f.season === undefined || t.season === f.season) &&
      (f.status === undefined || t.status === f.status) &&
      (f.kind === undefined || t.kind === f.kind),
  );
}

/** Everyone registered, with this season's yearly-fee status and their totals over all seasons. */
export function peopleCsv(people: Person[], tickets: Ticket[], season: number, seasonLabel: string) {
  const statuses = seasonStatusMap(tickets, season);
  const paid = new Map<string, number>();
  const owed = new Map<string, number>();
  for (const t of tickets) {
    if (t.status === 'paid') paid.set(t.personId, (paid.get(t.personId) ?? 0) + t.amount);
    else if (t.kind === 'annual') owed.set(t.personId, (owed.get(t.personId) ?? 0) + t.amount);
  }
  const statusLabel = { paid: 'Paguar', unpaid: 'Pa paguar', none: 'Pa fletëpagesë' } as const;

  return {
    fileName: `personat-${today()}.csv`,
    content: toCsv(
      ['Emri', 'Emri i babait', 'Mbiemri', `Tarifa ${seasonLabel}`, 'Paguar gjithsej (€)', 'Pa paguar (€)', 'Regjistruar më'],
      [...people].sort(comparePeople).map((p) => [
        p.firstName,
        p.fatherName,
        p.lastName,
        statusLabel[statuses.get(p.id) ?? 'none'],
        money(paid.get(p.id) ?? 0),
        money(owed.get(p.id) ?? 0),
        dateTime(p.createdAt),
      ]),
    ),
  };
}

/** Paid receipts by number, then unpaid ones in the order they were created. */
function byReceipt(a: Ticket, b: Ticket): number {
  if (a.number !== undefined && b.number !== undefined) return a.number - b.number;
  if (a.number !== undefined) return -1;
  if (b.number !== undefined) return 1;
  return a.createdAt.localeCompare(b.createdAt);
}

/** One line per receipt (see byReceipt for the order). `filter` only names the file. */
export function ticketsCsv(
  tickets: Ticket[],
  people: Person[],
  seasonLabel: (season: number) => string,
  filter: TicketFilter = {},
) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const person = filter.personId ? byId.get(filter.personId) : undefined;
  const nameParts = [
    'pagesat',
    person && slug(`${person.firstName} ${person.lastName}`),
    filter.season !== undefined && seasonLabel(filter.season).replace('/', '-'),
    filter.status && slug(STATUS_LABEL[filter.status]),
    filter.kind && (filter.kind === 'annual' ? 'vjetore' : 'shtese'),
    today(),
  ];

  return {
    fileName: `${nameParts.filter(Boolean).join('-')}.csv`,
    content: toCsv(
      [
        'Nr.',
        'Emri',
        'Emri i babait',
        'Mbiemri',
        'Sezoni',
        'Lloji',
        'Statusi',
        'Shuma (€)',
        'Tarifa vjetore (€)',
        'Arsyet',
        'Shënim',
        'Krijuar më',
        'Paguar më',
      ],
      [...tickets]
        .sort(byReceipt)
        .map((t) => {
          const p = byId.get(t.personId);
          return [
            t.number,
            p?.firstName,
            p?.fatherName,
            p?.lastName,
            seasonLabel(t.season),
            KIND_LABEL[t.kind],
            STATUS_LABEL[t.status],
            money(t.amount),
            t.due === undefined ? undefined : money(t.due),
            t.reasons.join('; '),
            t.note,
            dateTime(t.createdAt),
            dateTime(t.paidAt),
          ];
        }),
    ),
  };
}
