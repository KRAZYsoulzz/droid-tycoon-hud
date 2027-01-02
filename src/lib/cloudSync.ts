import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { TrackerState } from '../store/useTrackerStore';

const SUPABASE_URL =
  (import.meta.env?.VITE_FRIEND_SYNC_SUPABASE_URL as string | undefined)?.trim() ||
  'https://esptevwgjgfvwdxwesgs.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  (import.meta.env?.VITE_FRIEND_SYNC_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  'sb_publishable_j7d7CLZxW9KOezSpcoIbKg_kczS6szT';
const TABLE_NAME = 'droid_user_saves';
const STORAGE_KEY = 'droid_magic_sync_code_v1';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type CloudSavePayload = Pick<
  TrackerState,
  | 'cycleId'
  | 'currentRebirth'
  | 'inventory'
  | 'droidex'
  | 'scourgedex'
  | 'scourgePrestige'
  | 'advisorOptions'
  | 'superRebirth'
  | 'telemetry'
  | 'friendSync'
>;

export interface CloudSaveRow {
  payload: CloudSavePayload;
  updatedAt: string;
}

const clientCache = new Map<string, SupabaseClient>();

function getClient(normalizedCode: string): SupabaseClient {
  const existing = clientCache.get(normalizedCode);
  if (existing) return existing;
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        'x-sync-code': normalizedCode,
      },
    },
  });
  clientCache.set(normalizedCode, client);
  return client;
}

export function normalizeMagicSyncCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidMagicSyncCode(raw: string): boolean {
  const clean = normalizeMagicSyncCode(raw);
  return clean.length >= 12 && clean.length <= 24;
}

export function formatMagicSyncCode(raw: string): string {
  const clean = normalizeMagicSyncCode(raw);
  if (clean.length === 12) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
  }
  return clean.match(/.{1,4}/g)?.join('-') ?? clean;
}

export function generateMagicSyncCode(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return formatMagicSyncCode(out);
}

export function getStoredMagicSyncCode(): string | null {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (!val || !isValidMagicSyncCode(val)) return null;
    return formatMagicSyncCode(val);
  } catch {
    return null;
  }
}

export function setStoredMagicSyncCode(code: string | null): void {
  try {
    if (!code) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const clean = normalizeMagicSyncCode(code);
    if (!isValidMagicSyncCode(clean)) return;
    localStorage.setItem(STORAGE_KEY, formatMagicSyncCode(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export async function sha256Hex(rawCode: string): Promise<string> {
  const clean = normalizeMagicSyncCode(rawCode);
  const data = new TextEncoder().encode(clean);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function extractCloudPayload(state: TrackerState): CloudSavePayload {
  return {
    cycleId: state.cycleId,
    currentRebirth: state.currentRebirth,
    inventory: state.inventory,
    droidex: state.droidex,
    scourgedex: state.scourgedex,
    scourgePrestige: state.scourgePrestige ?? 0,
    advisorOptions: state.advisorOptions,
    superRebirth: state.superRebirth,
    telemetry: state.telemetry,
    friendSync: state.friendSync,
  };
}

export async function pushCloudSave(
  rawCode: string,
  state: TrackerState
): Promise<{ ok: true; updatedAt: string } | { ok: false; error: string }> {
  const clean = normalizeMagicSyncCode(rawCode);
  if (!isValidMagicSyncCode(clean)) {
    return { ok: false, error: 'Sync code must be at least 12 characters.' };
  }
  try {
    const syncHash = await sha256Hex(clean);
    const updatedAt = new Date().toISOString();
    const payload = extractCloudPayload(state);
    const client = getClient(clean);
    const { error } = await client
      .from(TABLE_NAME)
      .upsert(
        {
          sync_hash: syncHash,
          payload,
          updated_at: updatedAt,
        },
        { onConflict: 'sync_hash' }
      );
    if (error) {
      return { ok: false, error: error.message || 'Failed to save to cloud.' };
    }
    return { ok: true, updatedAt };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error saving to cloud.',
    };
  }
}

export async function pullCloudSave(
  rawCode: string
): Promise<{ ok: true; row: CloudSaveRow | null } | { ok: false; error: string }> {
  const clean = normalizeMagicSyncCode(rawCode);
  if (!isValidMagicSyncCode(clean)) {
    return { ok: false, error: 'Sync code must be at least 12 characters.' };
  }
  try {
    const syncHash = await sha256Hex(clean);
    const client = getClient(clean);
    const { data, error } = await client
      .from(TABLE_NAME)
      .select('payload,updated_at')
      .eq('sync_hash', syncHash)
      .maybeSingle();
    if (error) {
      return { ok: false, error: error.message || 'Failed to load cloud save.' };
    }
    if (!data || !data.payload) {
      return { ok: true, row: null };
    }
    return {
      ok: true,
      row: {
        payload: data.payload as CloudSavePayload,
        updatedAt: String(data.updated_at),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error loading cloud save.',
    };
  }
}
