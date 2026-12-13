import * as Print from 'expo-print';
import { Platform } from 'react-native';

import { bluetoothPrintingSupported, isMobileBrowser, printOverBluetooth, savedPrinterName } from './bluetoothPrinter';
import { receiptEscPos } from './escpos';
import { formalName, formatMoney, formatNumericDateTime, receiptNumber } from './format';
import type { Person, Settings, Ticket } from './types';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Points per millimetre (expo-print sizes are in 1/72 inch). */
const PT_PER_MM = 72 / 25.4;

/**
 * The receipt's look. `root` is the element that holds it: the page body on the phone,
 * a print-only box inside the app's page on web.
 */
function receiptCss(width: number, root: string): string {
  const base = width === 58 ? 9.5 : 11;
  const s = (selector: string) => `${root} ${selector}`;
  return `
  ${root}, ${root} * { box-sizing: border-box; margin: 0; padding: 0; }
  ${root} { width: ${width}mm; background: #fff; padding: 3mm 3mm 8mm; font-family: 'Courier New', Courier, monospace; font-size: ${base}pt; color: #000; line-height: 1.35; }
  ${s('.c')} { text-align: center; }
  ${s('.b')} { font-weight: 700; }
  ${s('.org')} { font-size: ${base + 2.5}pt; font-weight: 700; text-transform: uppercase; letter-spacing: .5pt; }
  ${s('.title')} { font-size: ${base + 0.5}pt; letter-spacing: 2pt; margin-top: 1mm; }
  ${s('.sep')} { border-top: 1px dashed #000; margin: 2.2mm 0; }
  ${s('.row')} { display: flex; justify-content: space-between; gap: 2mm; }
  ${s('.row span:last-child')} { text-align: right; }
  ${s('.muted')} { font-size: ${base - 1}pt; }
  ${s('.total')} { font-size: ${base + 5}pt; font-weight: 700; }
  ${s('.stamp')} { display: inline-block; border: 2px solid #000; padding: .8mm 3mm; font-weight: 700; letter-spacing: 1.5pt; margin-top: 2mm; font-size: ${base + 1}pt; }`;
}

function receiptBody(ticket: Ticket, person: Person, settings: Settings, seasonLabel: string): string {
  const paid = ticket.status === 'paid';
  const type = ticket.kind === 'annual' ? 'Tarifa vjetore' : 'Pagesë shtesë';
  const extra = ticket.kind === 'annual' && ticket.due && ticket.amount > ticket.due ? ticket.amount - ticket.due : 0;

  return `
  <div class="c org">${esc(settings.organization)}</div>
  <div class="c title">FLETËPAGESË</div>
  <div class="sep"></div>
  <div class="row"><span>Nr.</span><span class="b">${receiptNumber(ticket.number)}</span></div>
  <div class="row"><span>Data</span><span>${formatNumericDateTime(ticket.paidAt ?? ticket.createdAt)}</span></div>
  <div class="row"><span>Sezoni</span><span>${esc(seasonLabel)}</span></div>
  <div class="sep"></div>
  <div class="muted">Paguesi</div>
  <div class="b">${esc(formalName(person))}</div>
  <div class="sep"></div>
  <div class="muted">${type}</div>
  ${ticket.reasons.map((r) => `<div>- ${esc(r)}</div>`).join('')}
  ${ticket.note ? `<div class="muted" style="margin-top:1.5mm">Shënim: ${esc(ticket.note)}</div>` : ''}
  <div class="sep"></div>
  ${extra > 0 ? `<div class="row muted"><span>Tarifa</span><span>${formatMoney(ticket.due ?? 0)}</span></div><div class="row muted"><span>Shtesë</span><span>${formatMoney(extra)}</span></div>` : ''}
  <div class="row total"><span>${paid ? 'TOTALI' : 'PËR T\'U PAGUAR'}</span><span>${formatMoney(ticket.amount)}</span></div>
  <div class="c"><span class="stamp">${paid ? 'PAGUAR' : 'PA PAGUAR'}</span></div>
  <div class="sep"></div>
  <div class="row"><span>Pranoi</span><span>${esc(settings.adminName)}</span></div>
  <div class="c" style="margin-top:4mm">Faleminderit!</div>`;
}

/**
 * The paper: roll width × receipt height. Both must be lengths: `size: 58mm auto` is invalid CSS,
 * and browsers then fall back to A4/Letter.
 */
const pageCss = (widthMm: number, heightMm: number) => `@page { size: ${widthMm}mm ${Math.ceil(heightMm)}mm; margin: 0; }`;

export function receiptHtml(ticket: Ticket, person: Person, settings: Settings, seasonLabel: string): string {
  const width = settings.paperWidth;
  return `<!DOCTYPE html>
<html lang="sq"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  ${pageCss(width, estimateHeightPt(ticket, settings) / PT_PER_MM)}
  html { width: ${width}mm; background: #fff; }
  ${receiptCss(width, 'body')}
</style></head>
<body>${receiptBody(ticket, person, settings, seasonLabel)}
</body></html>`;
}

function estimateHeightPt(ticket: Ticket, settings: Settings): number {
  const lines = 22 + ticket.reasons.length + (ticket.note ? Math.ceil(ticket.note.length / 24) + 1 : 0);
  const lineMm = settings.paperWidth === 58 ? 4.6 : 5.4;
  return Math.ceil((lines * lineMm + 20) * PT_PER_MM);
}

/** CSS pixels per millimetre (96 px per inch). */
const PX_PER_MM = 96 / 25.4;

const WEB_PRINT_ID = 'receipt-print';

/**
 * Web: prints the receipt from the app's own page. It is added off screen, print-only CSS shows
 * just the receipt, then the browser's print dialog opens. A new window would not work in the
 * installed Home Screen app on iPhone (it opens a blank Safari page).
 * The page is the roll width and exactly as tall as the receipt, so no blank paper is fed out.
 */
function printOnWeb(body: string, width: number, fallbackHeightMm: number): void {
  const doc = globalThis.document;
  if (!doc) return;
  doc.getElementById(WEB_PRINT_ID)?.remove();
  doc.getElementById(`${WEB_PRINT_ID}-style`)?.remove();

  const style = doc.createElement('style');
  style.id = `${WEB_PRINT_ID}-style`;
  style.textContent = `
${receiptCss(width, `#${WEB_PRINT_ID}`)}
@media screen { #${WEB_PRINT_ID} { position: fixed; left: -10000px; top: 0; visibility: hidden; pointer-events: none; } }
@media print {
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
  body > *:not(#${WEB_PRINT_ID}) { display: none !important; }
}`;
  const box = doc.createElement('div');
  box.id = WEB_PRINT_ID;
  box.innerHTML = body;
  doc.head.appendChild(style);
  doc.body.appendChild(box);

  // Measured off screen at the roll width (+1 mm so rounding never spills onto a second page).
  const measuredMm = box.getBoundingClientRect().height / PX_PER_MM;
  style.textContent += `\n${pageCss(width, measuredMm > 0 ? measuredMm + 1 : fallbackHeightMm)}`;

  // Removed once printing is done; if the browser never says so, the next print replaces it.
  const cleanup = () => {
    globalThis.removeEventListener('afterprint', cleanup);
    box.remove();
    style.remove();
  };
  globalThis.addEventListener('afterprint', cleanup);
  globalThis.print();
}

/**
 * Prints through the phone's print system (AirPrint on iOS, Android print services).
 * Web: straight to the Bluetooth thermal printer chosen on this device (see bluetoothPrinter.ts);
 * on a phone with none chosen yet, the printer list opens first. Otherwise the browser's print dialog.
 */
export async function printReceipt(
  ticket: Ticket,
  person: Person,
  settings: Settings,
  seasonLabel: string,
): Promise<void> {
  if (Platform.OS === 'web') {
    const bluetooth = bluetoothPrintingSupported();
    const saved = bluetooth && savedPrinterName() !== null;
    if (saved || (bluetooth && isMobileBrowser())) {
      const printed = await printOverBluetooth(receiptEscPos(ticket, person, settings, seasonLabel));
      // Closing the list: with a saved printer that means "don't print"; otherwise use the print dialog.
      if (printed || saved) return;
    }
    printOnWeb(
      receiptBody(ticket, person, settings, seasonLabel),
      settings.paperWidth,
      estimateHeightPt(ticket, settings) / PT_PER_MM,
    );
    return;
  }

  await Print.printAsync({
    html: receiptHtml(ticket, person, settings, seasonLabel),
    width: Math.round(settings.paperWidth * PT_PER_MM),
    height: estimateHeightPt(ticket, settings),
  });
}
