import { Platform } from 'react-native';

/**
 * Web only: prints straight to a Bluetooth (BLE) thermal printer with Web Bluetooth — Chrome on
 * Android and computers, or the Bluefy browser on iPhone (Safari has no Bluetooth for web pages).
 * The printer is chosen once and remembered on this device by its name.
 */

/** The parts of Web Bluetooth used here (TypeScript's DOM types don't include it). */
type Characteristic = {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValue(value: Uint8Array): Promise<void>;
  writeValueWithResponse?: (value: Uint8Array) => Promise<void>;
  writeValueWithoutResponse?: (value: Uint8Array) => Promise<void>;
};
type Service = { getCharacteristic(uuid: string): Promise<Characteristic> };
type Server = {
  connected: boolean;
  connect(): Promise<Server>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<Service>;
};
type Device = {
  name?: string;
  gatt?: Server;
  addEventListener(type: 'gattserverdisconnected', listener: () => void): void;
};
type Filter = { services?: string[]; name?: string; namePrefix?: string };
type Bluetooth = { requestDevice(options: { filters: Filter[]; optionalServices: string[] }): Promise<Device> };

const uuid16 = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`;

/** Where ESC/POS printers take data, most common first. The GOOJPRT MPT-II has all three. */
const CHANNELS = [
  { service: uuid16('18f0'), characteristic: uuid16('2af1') },
  { service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', characteristic: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' },
  { service: '49535343-fe7d-4ae5-8fa9-9fafd205e455', characteristic: '49535343-8841-43f4-a8d4-ecbe34729bb3' },
];
const SERVICES = CHANNELS.map((c) => c.service);
const PRINTER_FILTERS: Filter[] = [...SERVICES.map((s) => ({ services: [s] })), { namePrefix: 'MPT' }];

const SAVED_KEY = 'bluetooth-printer';

export class PrinterError extends Error {}

const CONNECT_FAILED =
  'Nuk u lidh me printerin. Sigurohuni që printeri është i ndezur, afër telefonit dhe nuk është i lidhur me një aplikacion tjetër.';

function bluetooth(): Bluetooth | undefined {
  if (Platform.OS !== 'web') return undefined;
  return (globalThis.navigator as { bluetooth?: Bluetooth } | undefined)?.bluetooth;
}

/** True where web pages can use Bluetooth (not Safari). */
export function bluetoothPrintingSupported(): boolean {
  return bluetooth() !== undefined;
}

/** Phones and tablets: there the print button looks for a Bluetooth printer before the print dialog. */
export function isMobileBrowser(): boolean {
  const nav = globalThis.navigator;
  if (!nav) return false;
  // iPhone/iPad browsers in "desktop site" mode say Macintosh; a Mac has no touch screen.
  return /Android|iPhone|iPad|iPod/i.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/** The printer chosen on this device, if any. */
export function savedPrinterName(): string | null {
  try {
    return globalThis.localStorage?.getItem(SAVED_KEY) ?? null;
  } catch {
    return null;
  }
}

let device: Device | null = null;
let channel: Characteristic | null = null;
const watched = new WeakSet<Device>();

const listeners = new Set<() => void>();
/** For useSyncExternalStore: called when the saved printer changes. */
export function subscribeSavedPrinter(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const savedPrinterChanged = () => listeners.forEach((l) => l());

/** Opens the browser's list of nearby printers. Null when it is closed without choosing. */
async function choose(filters: Filter[]): Promise<Device | null> {
  const bt = bluetooth();
  if (!bt) throw new PrinterError('Ky shfletues nuk lidhet me printer Bluetooth. Në iPhone hapeni aplikacionin në Bluefy.');
  try {
    return await bt.requestDevice({ filters, optionalServices: SERVICES });
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    const message = e instanceof Error ? e.message : '';
    if (name === 'NotFoundError' && /adapter|available/i.test(message)) throw new PrinterError('Ndizni Bluetooth në telefon.');
    if (name === 'NotFoundError' || name === 'AbortError') return null;
    throw new PrinterError(CONNECT_FAILED);
  }
}

function remember(d: Device) {
  if (device && device !== d) device.gatt?.disconnect();
  device = d;
  if (!watched.has(d)) {
    watched.add(d);
    d.addEventListener('gattserverdisconnected', () => {
      if (device === d) channel = null;
    });
  }
  try {
    globalThis.localStorage?.setItem(SAVED_KEY, d.name || 'Printer Bluetooth');
  } catch {
    // Private mode: the printer is chosen again next time.
  }
  savedPrinterChanged();
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new PrinterError(CONNECT_FAILED)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Connects and finds where the printer takes data. */
async function open(d: Device): Promise<Characteristic> {
  if (!d.gatt) throw new PrinterError(CONNECT_FAILED);
  let server: Server;
  try {
    server = await withTimeout(d.gatt.connected ? Promise.resolve(d.gatt) : d.gatt.connect(), 15_000);
  } catch {
    throw new PrinterError(CONNECT_FAILED);
  }
  for (const c of CHANNELS) {
    try {
      return await (await server.getPrimaryService(c.service)).getCharacteristic(c.characteristic);
    } catch {
      // Not on this printer; try the next one.
    }
  }
  server.disconnect();
  throw new PrinterError('Ky printer nuk pranon printim direkt nga aplikacioni.');
}

/**
 * Sends in small pieces with confirmation, so nothing is lost on the way. 100-byte pieces where the
 * connection allows it; if the printer refuses them, 20 bytes (always allowed).
 */
async function send(c: Characteristic, data: Uint8Array): Promise<void> {
  const confirmed = c.properties.write || !c.properties.writeWithoutResponse;
  const write = (chunk: Uint8Array) =>
    confirmed
      ? (c.writeValueWithResponse ?? c.writeValue).call(c, chunk)
      : (c.writeValueWithoutResponse ?? c.writeValue).call(c, chunk);

  let size = confirmed ? 100 : 20;
  for (let at = 0; at < data.length; ) {
    const chunk = data.slice(at, at + size);
    try {
      await write(chunk);
      at += chunk.length;
      // Unconfirmed writes can be dropped if sent faster than the phone passes them on.
      if (!confirmed) await new Promise((r) => setTimeout(r, 15));
    } catch {
      if (size > 20) size = 20;
      else throw new PrinterError('Printimi u ndërpre. Kontrolloni printerin dhe provoni përsëri.');
    }
  }
}

/** Settings: choose the printer from the list and remember it. Its name, or null if the list was closed. */
export async function connectPrinter(): Promise<string | null> {
  const d = await choose(PRINTER_FILTERS);
  if (!d) return null;
  channel = await open(d);
  remember(d);
  return savedPrinterName();
}

export function forgetPrinter(): void {
  try {
    globalThis.localStorage?.removeItem(SAVED_KEY);
  } catch {
    // Nothing saved.
  }
  device?.gatt?.disconnect();
  device = null;
  channel = null;
  savedPrinterChanged();
}

/**
 * Prints ESC/POS bytes. After the app is opened, the first print shows the printer list (just the
 * saved printer) once; the browser requires that tap. Returns false if the list was closed.
 */
export async function printOverBluetooth(data: Uint8Array): Promise<boolean> {
  let d = device;
  if (!d) {
    const name = savedPrinterName();
    d = await choose(name ? [{ name }] : PRINTER_FILTERS);
    if (!d) return false;
    remember(d);
  }
  if (!channel || !d.gatt?.connected) channel = await open(d);
  await send(channel, data);
  return true;
}
