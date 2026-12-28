import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { GAME_DATA, VARIANT_RANK } from '../data';
import { getFusionCoveredBaseIds } from './sellAdvisor';
import type {
  CycleId,
  FriendDroidMatch,
  FriendLink,
  FriendNextRebirthSnapshot,
  FriendProfileSnapshot,
  FriendSyncConfig,
  FriendUpcomingNeedSnapshot,
  RebirthSlotStatus,
  RebirthStep,
  UpcomingNeed,
  VariantId,
} from '../types/game';
import type { TrackerState } from '../store/useTrackerStore';

// Optional build-time overrides so Friend Sync can move off the default Hearth
// Supabase project once a dedicated project is provisioned (see README.md).
const SUPABASE_URL =
  (import.meta.env?.VITE_FRIEND_SYNC_SUPABASE_URL as string | undefined)?.trim() ||
  'https://esptevwgjgfvwdxwesgs.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  (import.meta.env?.VITE_FRIEND_SYNC_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  'sb_publishable_j7d7CLZxW9KOezSpcoIbKg_kczS6szT';
const TABLE_NAME = 'droid_friend_sync';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let readerClient: SupabaseClient | null = null;
let writerClientCache: { secret: string; client: SupabaseClient } | null = null;

function getReaderClient(): SupabaseClient {
  if (!readerClient) {
    readerClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return readerClient;
}

function getWriterClient(writeSecret: string): SupabaseClient {
  if (writerClientCache && writerClientCache.secret === writeSecret) {
    return writerClientCache.client;
  }
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        'x-friend-secret': writeSecret,
      },
    },
  });
  writerClientCache = { secret: writeSecret, client };
  return client;
}

function randomChars(len: number): string {
  const bytes = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function generateShareCode(): string {
  return `DT-${randomChars(6)}`;
}

export function generateWriteSecret(): string {
  return randomChars(32);
}

export function normalizeShareCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 16);
}

export function isValidShareCode(code: string): boolean {
  return /^[A-Z0-9-]{4,16}$/.test(code);
}

export function hydrateFriendSyncConfig(
  raw: Partial<FriendSyncConfig> | undefined,
  fallback: FriendSyncConfig
): FriendSyncConfig {
  const shareCode = raw?.shareCode && isValidShareCode(raw.shareCode)
    ? raw.shareCode
    : fallback.shareCode;
  const writeSecret = raw?.writeSecret && raw.writeSecret.length >= 16
    ? raw.writeSecret
    : fallback.writeSecret;
  const friends: FriendLink[] = Array.isArray(raw?.friends)
    ? raw.friends
        .filter((f) => f && typeof f.code === 'string' && isValidShareCode(normalizeShareCode(f.code)))
        .map((f) => ({
          code: normalizeShareCode(f.code),
          ...(f.nickname ? { nickname: String(f.nickname).slice(0, 24) } : {}),
          addedAt: typeof f.addedAt === 'number' ? f.addedAt : Date.now(),
        }))
    : [];
  return {
    enabled: raw?.enabled ?? fallback.enabled,
    shareCode,
    writeSecret,
    displayName: typeof raw?.displayName === 'string' ? raw.displayName.slice(0, 32) : fallback.displayName,
    friends,
  };
}

interface DbFriendRow {
  share_code: string;
  display_name: string;
  cycle_id: string;
  current_rebirth: number;
  lookahead_scope: string;
  target_rebirth: number;
  next_rebirth: FriendNextRebirthSnapshot | null;
  upcoming_needs: FriendUpcomingNeedSnapshot[] | null;
  inventory_count: number;
  updated_at: string;
}

function rowToProfile(row: DbFriendRow): FriendProfileSnapshot {
  const cycleId = /^RBC[1-6]$/.test(row.cycle_id) ? (row.cycle_id as CycleId) : 'RBC1';
  const lookaheadScope =
    row.lookahead_scope === 'target' ||
    row.lookahead_scope === 'next5' ||
    row.lookahead_scope === 'next10'
      ? row.lookahead_scope
      : 'all';
  const nextRb = row.next_rebirth && typeof row.next_rebirth === 'object'
    ? {
        to: typeof row.next_rebirth.to === 'number' ? row.next_rebirth.to : null,
        credits: String(row.next_rebirth.credits ?? ''),
        metCount: Number(row.next_rebirth.metCount ?? 0),
        slots: Array.isArray(row.next_rebirth.slots) ? row.next_rebirth.slots : [],
      }
    : { to: null, credits: '', metCount: 0, slots: [] };

  const upcomingNeeds = Array.isArray(row.upcoming_needs) ? row.upcoming_needs : [];

  return {
    shareCode: row.share_code,
    displayName: row.display_name || row.share_code,
    cycleId,
    currentRebirth: Number(row.current_rebirth ?? 0),
    lookaheadScope,
    targetRebirth: Number(row.target_rebirth ?? 12),
    nextRebirth: nextRb,
    upcomingNeeds,
    inventoryCount: Number(row.inventory_count ?? 0),
    updatedAt: row.updated_at,
  };
}

export function buildMyFriendSnapshot(
  state: TrackerState,
  nextRb: { step: RebirthStep | null; slots: RebirthSlotStatus[]; metCount: number },
  upcomingNeeds: UpcomingNeed[]
): Omit<DbFriendRow, 'updated_at'> & { updated_at: string } {
  const nextRebirth: FriendNextRebirthSnapshot = {
    to: nextRb.step?.to ?? null,
    credits: nextRb.step?.credits ?? '',
    metCount: nextRb.metCount,
    slots: nextRb.slots.map((s) => ({
      droid: s.droid,
      requiredTier: s.requiredTier,
      status: s.status,
      ...(s.matchedOwned ? { matchedVariant: s.matchedOwned.variant } : {}),
      ...(s.fulfilledViaShortcut ? { fulfilledViaShortcut: s.fulfilledViaShortcut } : {}),
      ...(typeof s.upgradeChipsNeeded === 'number' ? { upgradeChipsNeeded: s.upgradeChipsNeeded } : {}),
    })),
  };

  const compactNeeds: FriendUpcomingNeedSnapshot[] = upcomingNeeds
    .filter((n) => n.status !== 'READY')
    .slice(0, 120)
    .map((n) => ({
      droidId: n.droidId,
      nextRequiredVariant: n.nextRequiredVariant,
      maxRequiredVariant: n.maxRequiredVariant,
      firstNeededRb: n.firstNeededRb,
      forFusionOf: n.forFusionOf,
      bestOwnedVariant: n.bestOwnedVariant,
      ...(n.bestOwnedDroidId ? { bestOwnedDroidId: n.bestOwnedDroidId } : {}),
      status: n.status,
      ...(typeof n.upgradeChipsNeeded === 'number' ? { upgradeChipsNeeded: n.upgradeChipsNeeded } : {}),
    }));

  return {
    share_code: state.friendSync.shareCode,
    display_name: (state.friendSync.displayName || '').trim().slice(0, 32),
    cycle_id: state.cycleId,
    current_rebirth: state.currentRebirth,
    lookahead_scope: state.advisorOptions.lookaheadScope,
    target_rebirth: state.advisorOptions.targetRebirth,
    next_rebirth: nextRebirth,
    upcoming_needs: compactNeeds,
    inventory_count: state.inventory.length,
    updated_at: new Date().toISOString(),
  };
}

export async function pushMyFriendSnapshot(
  writeSecret: string,
  payload: ReturnType<typeof buildMyFriendSnapshot>
): Promise<{ ok: boolean; error?: string }> {
  try {
    const client = getWriterClient(writeSecret);
    const { error } = await client
      .from(TABLE_NAME)
      .upsert(payload, { onConflict: 'share_code' });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchFriendProfiles(
  shareCodes: string[]
): Promise<{ ok: boolean; profiles: Record<string, FriendProfileSnapshot>; error?: string }> {
  const cleanCodes = Array.from(
    new Set(shareCodes.map(normalizeShareCode).filter(isValidShareCode))
  );
  if (cleanCodes.length === 0) {
    return { ok: true, profiles: {} };
  }
  try {
    const client = getReaderClient();
    const { data, error } = await client
      .from(TABLE_NAME)
      .select(
        'share_code,display_name,cycle_id,current_rebirth,lookahead_scope,target_rebirth,next_rebirth,upcoming_needs,inventory_count,updated_at'
      )
      .in('share_code', cleanCodes);
    if (error) {
      return { ok: false, profiles: {}, error: error.message };
    }
    const profiles: Record<string, FriendProfileSnapshot> = {};
    for (const row of (data ?? []) as DbFriendRow[]) {
      const p = rowToProfile(row);
      profiles[p.shareCode] = p;
    }
    return { ok: true, profiles };
  } catch (err) {
    return { ok: false, profiles: {}, error: err instanceof Error ? err.message : String(err) };
  }
}

export type FriendRealtimeStatus = 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR';

export const FRIEND_POLL_BACKOFF_MS = [30_000, 60_000, 120_000, 300_000] as const;
export const FRIEND_PUBLISH_DEBOUNCE_MS = 900;

function isSingleProfileSnapshot(
  value: Record<string, FriendProfileSnapshot> | FriendProfileSnapshot
): value is FriendProfileSnapshot {
  return (
    typeof (value as FriendProfileSnapshot).shareCode === 'string' &&
    typeof (value as FriendProfileSnapshot).updatedAt === 'string'
  );
}

export function mergeFriendProfilesIfChanged(
  prev: Record<string, FriendProfileSnapshot>,
  next: Record<string, FriendProfileSnapshot>
): Record<string, FriendProfileSnapshot>;
export function mergeFriendProfilesIfChanged(
  prev: Record<string, FriendProfileSnapshot>,
  next: FriendProfileSnapshot
): Record<string, FriendProfileSnapshot>;
export function mergeFriendProfilesIfChanged(
  prev: Record<string, FriendProfileSnapshot>,
  next: Record<string, FriendProfileSnapshot> | FriendProfileSnapshot
): Record<string, FriendProfileSnapshot> {
  if (isSingleProfileSnapshot(next)) {
    const existing = prev[next.shareCode];
    if (existing && existing.updatedAt === next.updatedAt) {
      return prev;
    }
    return {
      ...prev,
      [next.shareCode]: next,
    };
  }

  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) {
    return next;
  }
  for (const key of nextKeys) {
    if (!Object.prototype.hasOwnProperty.call(prev, key)) {
      return next;
    }
    if (prev[key].updatedAt !== next[key].updatedAt) {
      return next;
    }
  }
  return prev;
}

export function serializeFriendSnapshotDedupeKey(
  snapshot: ReturnType<typeof buildMyFriendSnapshot>
): string {
  return JSON.stringify({
    share_code: snapshot.share_code,
    display_name: snapshot.display_name,
    cycle_id: snapshot.cycle_id,
    current_rebirth: snapshot.current_rebirth,
    lookahead_scope: snapshot.lookahead_scope,
    target_rebirth: snapshot.target_rebirth,
    next_rebirth: snapshot.next_rebirth,
    upcoming_needs: snapshot.upcoming_needs,
    inventory_count: snapshot.inventory_count,
  });
}

export function scheduleFriendSnapshotPublish(params: {
  buildSnapshot: () => ReturnType<typeof buildMyFriendSnapshot>;
  getLastDedupeKey: () => string;
  setLastDedupeKey: (key: string) => void;
  writeSecret: string;
  onStatusChange: (status: 'syncing' | 'synced' | 'error') => void;
  onError: (error: string | null) => void;
  push?: typeof pushMyFriendSnapshot;
  delayMs?: number;
}): () => void {
  let cancelled = false;
  const pushFn = params.push ?? pushMyFriendSnapshot;
  const timer = setTimeout(() => {
    if (cancelled) return;
    const snapshot = params.buildSnapshot();
    const dedupeKey = serializeFriendSnapshotDedupeKey(snapshot);
    if (dedupeKey === params.getLastDedupeKey()) return;
    params.onStatusChange('syncing');
    void pushFn(params.writeSecret, snapshot).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        params.setLastDedupeKey(dedupeKey);
        params.onStatusChange('synced');
        params.onError(null);
      } else {
        params.onStatusChange('error');
        params.onError(res.error ?? 'Friend sync failed');
      }
    });
  }, params.delayMs ?? FRIEND_PUBLISH_DEBOUNCE_MS);

  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

export function subscribeFriendProfiles(
  shareCodes: string[],
  onProfileUpdate: (profile: FriendProfileSnapshot) => void,
  onStatusChange?: (status: FriendRealtimeStatus) => void
): () => void {
  const cleanCodes = Array.from(
    new Set(shareCodes.map(normalizeShareCode).filter(isValidShareCode))
  );
  if (cleanCodes.length === 0) {
    return () => {};
  }
  const client = getReaderClient();
  const codeSet = new Set(cleanCodes);
  const realtimeFilter =
    cleanCodes.length === 1
      ? `share_code=eq.${cleanCodes[0]}`
      : `share_code=in.(${cleanCodes.join(',')})`;
  const channel: RealtimeChannel = client
    .channel(`droid-friends-${cleanCodes.join('-').slice(0, 40)}-${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: TABLE_NAME,
        filter: realtimeFilter,
      },
      (payload) => {
        const nextRow = (payload.new ?? null) as DbFriendRow | null;
        if (nextRow && codeSet.has(nextRow.share_code)) {
          onProfileUpdate(rowToProfile(nextRow));
        }
      }
    )
    .subscribe((status) => {
      onStatusChange?.(status as FriendRealtimeStatus);
    });

  return () => {
    void client.removeChannel(channel);
  };
}

export function startFriendSyncController(params: {
  shareCodes: string[];
  refresh: () => void | Promise<void>;
  onProfileUpdate: (profile: FriendProfileSnapshot) => void;
  subscribe?: typeof subscribeFriendProfiles;
  getVisibilityState?: () => DocumentVisibilityState;
  onVisibilityChange?: (listener: () => void) => () => void;
}): () => void {
  const subscribeFn = params.subscribe ?? subscribeFriendProfiles;
  const getVisibilityState =
    params.getVisibilityState ??
    (() => (typeof document !== 'undefined' ? document.visibilityState : 'visible'));
  const onVisibilityChange =
    params.onVisibilityChange ??
    ((listener: () => void) => {
      if (typeof document === 'undefined') {
        return () => {};
      }
      document.addEventListener('visibilitychange', listener);
      return () => {
        document.removeEventListener('visibilitychange', listener);
      };
    });

  let disposed = false;
  let realtimeConnected = false;
  let hadDisconnectOrError = false;
  let wasHidden = getVisibilityState() === 'hidden';
  let backoffIndex = 0;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;

  const clearPollTimer = () => {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const scheduleFallbackPoll = () => {
    if (disposed || realtimeConnected || pollTimer !== null) return;
    if (getVisibilityState() === 'hidden') return;
    const delayMs =
      FRIEND_POLL_BACKOFF_MS[Math.min(backoffIndex, FRIEND_POLL_BACKOFF_MS.length - 1)];
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (disposed || realtimeConnected) return;
      if (getVisibilityState() === 'hidden') return;
      backoffIndex = Math.min(backoffIndex + 1, FRIEND_POLL_BACKOFF_MS.length - 1);
      void params.refresh();
      scheduleFallbackPoll();
    }, delayMs);
  };

  // Run one initial fetch on mount/code change
  void params.refresh();

  const unsubscribe = subscribeFn(params.shareCodes, params.onProfileUpdate, (status) => {
    if (disposed) return;
    if (status === 'SUBSCRIBED') {
      realtimeConnected = true;
      clearPollTimer();
      backoffIndex = 0;
      if (hadDisconnectOrError) {
        hadDisconnectOrError = false;
        if (getVisibilityState() === 'hidden') {
          wasHidden = true;
        } else {
          void params.refresh();
        }
      }
      return;
    }
    if (status === 'TIMED_OUT' || status === 'CLOSED' || status === 'CHANNEL_ERROR') {
      realtimeConnected = false;
      hadDisconnectOrError = true;
      scheduleFallbackPoll();
    }
  });

  const removeVisibilityListener = onVisibilityChange(() => {
    if (disposed) return;
    const visibility = getVisibilityState();
    if (visibility === 'hidden') {
      wasHidden = true;
      clearPollTimer();
      return;
    }
    if (visibility === 'visible' && wasHidden) {
      wasHidden = false;
      void params.refresh();
      if (!realtimeConnected && hadDisconnectOrError) {
        scheduleFallbackPoll();
      }
    }
  });

  return () => {
    disposed = true;
    clearPollTimer();
    unsubscribe();
    removeVisibilityListener();
  };
}

/**
 * Pure read-only lookup: checks whether any linked friend still needs `droidId`
 * (directly or covered via fusion shortcut) without ever affecting local verdicts or logging.
 */
export function findFriendsNeedingDroid(
  droidId: string,
  variant: VariantId | null,
  friendLinks: FriendLink[],
  friendProfiles: Record<string, FriendProfileSnapshot>
): FriendDroidMatch[] {
  if (friendLinks.length === 0) return [];
  if (GAME_DATA.droids[droidId]?.rarity === 'ICONIC') return [];
  const offeredRank = variant ? (VARIANT_RANK[variant] ?? 1) : 1;
  const covers = getFusionCoveredBaseIds(droidId);
  const matches: FriendDroidMatch[] = [];

  for (const link of friendLinks) {
    const profile = friendProfiles[link.code];
    if (!profile) continue;
    const friendName = (link.nickname || profile.displayName || link.code).trim();

    const directNeed = profile.upcomingNeeds.find(
      (n) => n.droidId === droidId && n.status !== 'READY'
    );
    if (directNeed) {
      const ownedRank = directNeed.bestOwnedVariant
        ? (VARIANT_RANK[directNeed.bestOwnedVariant] ?? 0)
        : 0;
      if (!variant || offeredRank > ownedRank || directNeed.status === 'MISSING') {
        matches.push({
          shareCode: link.code,
          name: friendName,
          firstNeededRb: directNeed.firstNeededRb,
          requiredTier: directNeed.nextRequiredVariant,
        });
        continue;
      }
    }

    if (covers.length > 0) {
      const shortcutNeed = profile.upcomingNeeds.find(
        (n) => covers.includes(n.droidId) && n.status !== 'READY'
      );
      if (shortcutNeed) {
        matches.push({
          shareCode: link.code,
          name: friendName,
          firstNeededRb: shortcutNeed.firstNeededRb,
          requiredTier: shortcutNeed.nextRequiredVariant,
          viaShortcutFor: shortcutNeed.droidId,
        });
      }
    }
  }

  return matches.sort((a, b) => a.firstNeededRb - b.firstNeededRb);
}
