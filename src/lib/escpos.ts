import { formalName, formatMoney, formatNumericDateTime, receiptNumber, receiptTitleLines } from './format';
import { type Bitmap, textBitmap } from './rasterText';
import type { Person, Settings, Ticket } from './types';

/**
 * The receipt as ESC/POS commands, the language of thermal receipt printers (e.g. GOOJPRT MPT-II).
 * Sent as text in the printer's own font, so a receipt is about 1 KB and prints in a second or two
 * over Bluetooth (a picture of all of it would be ~40 KB). Only the note is a small picture, because
 * the printer's font has one size.
 */

const ESC = 0x1b;
const GS = 0x1d;
const FS = 0x1c;
const LF = 0x0a;

/** Height of the note's letters in printer dots (8 dots = 1 mm); the printer's own font is 24. */
const SMALL_TEXT_DOTS = 16;
/** Rows per picture command, so printers with a small memory keep up. */
const IMAGE_BAND = 48;

/**
 * Code page 850 (Western Europe), bytes 0x80–0xFF. It has ë, Ë, ç and Ç; the printer's default
 * PC437 has no Ë. 850 is in nearly every ESC/POS printer; where it isn't, 437 still prints ë, ç and Ç.
 */
const PC850 = [
  'ÇüéâäàåçêëèïîìÄÅ',
  'ÉæÆôöòûùÿÖÜø£Ø×ƒ',
  'áíóúñÑªº¿®¬½¼¡«»',
  '░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐',
  '└┴┬├─┼ãÃ╚╔╩╦╠═╬¤',
  'ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀',
  'ÓßÔÒõÕµþÞÚÛÙýÝ¯´',
  '­±‗¾¶§÷¸°¨·¹³²■ ',
].join('');

/** Characters the printer has no glyph for, written the way a receipt would. */
function clean(s: string): string {
  return s
    .normalize('NFC')
    .replace(/€/g, 'EUR')
    .replace(/[‘’‚′`]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[   \t]/g, ' ')
    .replace(/\r\n?/g, '\n');
}

function encode(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (ch.length === 1 && code >= 0x20 && code < 0x7f) {
      out.push(code);
      continue;
    }
    const i = PC850.indexOf(ch);
    if (i >= 0) {
      out.push(0x80 + i);
      continue;
    }
    // Another accented letter: print it without the accent (ő → o).
    const plain = ch.normalize('NFD').charCodeAt(0);
    out.push(plain >= 0x20 && plain < 0x7f ? plain : 0x3f);
  }
  return out;
}

/** Splits text into lines of at most `width` characters, at spaces where possible. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (let word of paragraph.split(' ').filter(Boolean)) {
      while (word.length > width) {
        if (line) lines.push(line);
        line = '';
        lines.push(word.slice(0, width));
        word = word.slice(width);
      }
      if (!word) continue;
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

class Builder {
  private bytes: number[] = [];
  private isBold = false;

  /** Characters per line in the normal font: 32 on 58 mm paper (384 dots), 48 on 80 mm (576 dots). */
  constructor(private readonly cols: number) {}

  raw(...bytes: number[]) {
    this.bytes.push(...bytes);
    return this;
  }
  /** 0 left, 1 centre, 2 right. */
  align(n: 0 | 1 | 2) {
    return this.raw(ESC, 0x61, n);
  }
  bold(on: boolean) {
    return this.raw(ESC, 0x45, on ? 1 : 0);
  }
  /** Character width and height multipliers (1 or 2). */
  size(width: 1 | 2, height: 1 | 2) {
    return this.raw(GS, 0x21, ((width - 1) << 4) | (height - 1));
  }
  /** Feeds paper by `dots` (8 dots = 1 mm). */
  space(dots: number) {
    return this.raw(ESC, 0x4a, dots);
  }
  line(text = '') {
    this.bytes.push(...encode(clean(text)), LF);
    return this;
  }
  /** Text wrapped over as many lines as it needs. */
  para(text: string, cols = this.cols) {
    for (const l of wrap(clean(text), cols)) this.line(l);
    return this;
  }
  /** A black-and-white picture (GS v 0), printed from the left edge. */
  image(bitmap: Bitmap) {
    const { widthBytes, height, data } = bitmap;
    for (let y = 0; y < height; y += IMAGE_BAND) {
      const rows = Math.min(IMAGE_BAND, height - y);
      this.raw(GS, 0x76, 0x30, 0, widthBytes & 0xff, widthBytes >> 8, rows & 0xff, rows >> 8);
      this.bytes.push(...data.subarray(y * widthBytes, (y + rows) * widthBytes));
    }
    return this;
  }
  /**
   * Text much smaller than the printer's font, drawn as a picture (every printer prints those). Where
   * it can't be drawn, the printer's small font B instead, if it has one (ESC ! and ESC M both ask for
   * it; printers know one or the other).
   */
  small(text: string) {
    // The paper is 12 dots per character of the normal font wide: 384 dots on 58 mm, 576 on 80 mm.
    const bitmap = textBitmap(clean(text), this.cols * 12, SMALL_TEXT_DOTS);
    if (bitmap) return this.image(bitmap);
    this.raw(ESC, 0x21, 1, ESC, 0x4d, 1);
    this.para(text, Math.floor((this.cols * 12) / 9));
    return this.raw(ESC, 0x21, 0, ESC, 0x4d, 0).bold(this.isBold);
  }
  separator() {
    return this.line('-'.repeat(this.cols));
  }
  /** "Label        value" on one line, or the value right-aligned below when both don't fit. */
  pair(label: string, value: string, boldValue = false) {
    const left = clean(label);
    const right = clean(value);
    const gap = this.cols - left.length - right.length;
    if (gap >= 1) {
      this.bytes.push(...encode(left + ' '.repeat(gap)));
      return this.bold(boldValue || this.isBold).line(right).bold(this.isBold);
    }
    this.para(left);
    this.bold(boldValue || this.isBold);
    for (const l of wrap(right, this.cols)) this.line(l.padStart(this.cols));
    return this.bold(this.isBold);
  }
  /** Bold for a block of lines; pair() keeps it on. */
  strong(on: boolean) {
    this.isBold = on;
    return this.bold(on);
  }
  toBytes(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

export function receiptEscPos(ticket: Ticket, person: Person, settings: Settings, seasonLabel: string): Uint8Array {
  const cols = settings.paperWidth === 58 ? 32 : 48;
  const paid = ticket.status === 'paid';
  const type = ticket.kind === 'annual' ? 'Tarifa vjetore' : 'Pagesë shtesë';
  const extra = ticket.kind === 'annual' && ticket.due && ticket.amount > ticket.due ? ticket.amount - ticket.due : 0;

  const b = new Builder(cols);
  // Reset; single-byte characters (not Chinese mode); code page 850.
  b.raw(ESC, 0x40, FS, 0x2e, ESC, 0x74, 2);

  // The title as written in Settings, one line per part around the dash, bold at the normal size.
  // Not in capitals: the printer's own code page (PC437) has ë but no Ë, so "SHËN" could lose its letter.
  b.align(1).strong(true);
  for (const part of receiptTitleLines(settings.organization)) b.para(part);
  b.strong(false).space(16).line('Fletëpagesë');
  b.align(0).separator();
  if (ticket.number !== undefined) b.pair('Nr.', receiptNumber(ticket.number), true);
  b.pair('Data', formatNumericDateTime(ticket.paidAt ?? ticket.createdAt));
  b.pair('Sezoni', seasonLabel);
  b.pair('Statusi', paid ? 'Paguar' : 'Pa paguar');
  b.separator();
  b.line('Paguesi');
  b.strong(true).para(formalName(person)).strong(false);
  b.separator();
  // The kind of payment in bold, a little apart from its reasons.
  b.strong(true).line(type).strong(false);
  if (ticket.reasons.length) b.space(14);
  for (const r of ticket.reasons) b.para(`- ${r}`);
  // The note is the least important part: the small font.
  if (ticket.note) b.space(16).small(`Shënim: ${ticket.note}`);
  b.separator();
  if (extra > 0) {
    b.pair('Tarifa', formatMoney(ticket.due ?? 0));
    b.pair('Shtesë', formatMoney(extra));
  }
  // The total stands a little apart from everything above it.
  b.space(16).strong(true).size(1, 2).pair(paid ? 'Shuma' : "Për t'u paguar", formatMoney(ticket.amount));
  b.size(1, 1).strong(false);
  b.separator();
  b.pair('Pranoi', settings.adminName);
  b.align(1).space(16).line('Faleminderit!');
  // No cutter: feed the receipt past the tear-off edge.
  b.align(0).raw(ESC, 0x64, 4);
  return b.toBytes();
}
