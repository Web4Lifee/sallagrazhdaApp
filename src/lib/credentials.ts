import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const TOKEN_KEY = 'session-token';
/** Older versions saved a server address chosen on the login screen under this key. */
const LEGACY_SERVER_KEY = 'server-url';

/** True when the web app was opened from its Home Screen icon (installed), not in a browser tab. */
function isInstalledWebApp(): boolean {
  const navigatorStandalone = (globalThis.navigator as { standalone?: boolean } | undefined)?.standalone;
  return navigatorStandalone === true || globalThis.matchMedia?.('(display-mode: standalone)').matches === true;
}

/**
 * A Bluetooth browser app on iPhone, such as Bluefy, used to reach the receipt printer (Safari
 * can't). Like the Home Screen app it is an app on the person's own phone with its own storage.
 */
function isIphoneBluetoothApp(): boolean {
  const nav = globalThis.navigator as (Navigator & { bluetooth?: unknown }) | undefined;
  return nav?.bluetooth !== undefined && /iPhone|iPad|iPod/.test(nav.userAgent);
}

/**
 * Web has no secure storage. In a browser tab the token goes in session storage, which is cleared
 * when the tab closes. The installed Home Screen web app (and Bluefy) keep it in local storage so it
 * stays logged in between launches; on iPhone that storage is separate from Safari's. Logging out clears it.
 */
function webTokenStorage(): Storage | undefined {
  return isInstalledWebApp() || isIphoneBluetoothApp() ? globalThis.localStorage : globalThis.sessionStorage;
}

/**
 * The login token lives in the phone's secure storage (Keychain / Android Keystore), never in
 * plain AsyncStorage. See webTokenStorage for the web build.
 */
export async function loadToken(): Promise<string | null> {
  if (Platform.OS === 'web') return webTokenStorage()?.getItem(TOKEN_KEY) ?? null;
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function saveToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    webTokenStorage()?.setItem(TOKEN_KEY, token);
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function clearToken(): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.sessionStorage?.removeItem(TOKEN_KEY);
    globalThis.localStorage?.removeItem(TOKEN_KEY);
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/** Returns the server address an older version saved (once), and forgets it. */
export async function takeLegacyServerUrl(): Promise<string | null> {
  const saved = await AsyncStorage.getItem(LEGACY_SERVER_KEY);
  if (saved !== null) await AsyncStorage.removeItem(LEGACY_SERVER_KEY);
  return saved;
}

export function isLocalhost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

/**
 * On a phone, "localhost" is the phone itself. During development (Expo Go / dev build) the app
 * knows the computer it was loaded from (the Metro server, e.g. "192.168.1.20:8081"), so a
 * localhost server address is pointed at that computer instead. Never applies to release builds or web.
 */
export function devMachineHost(): string | null {
  if (!__DEV__ || Platform.OS === 'web') return null;
  const hostUri = Constants.expoConfig?.hostUri;
  const host = hostUri?.split(':')[0];
  return host && !isLocalhost(host) ? host : null;
}

/**
 * Cleans up a server address. Returns null when it is not usable.
 * Release builds only accept https://, so passwords and data are never sent unencrypted.
 */
export function normalizeServerUrl(input: string): string | null {
  let value = input.trim().replace(/\/+$/, '');
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && !(__DEV__ && url.protocol === 'http:')) return null;
    const devHost = isLocalhost(url.hostname) ? devMachineHost() : null;
    if (devHost) url.hostname = devHost;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/**
 * The server the app talks to: EXPO_PUBLIC_API_URL from .env (or .env.local for a local backend),
 * built into the app. Null when it is missing or, in a release build, not https://.
 */
export const SERVER_URL = normalizeServerUrl(process.env.EXPO_PUBLIC_API_URL ?? '');
