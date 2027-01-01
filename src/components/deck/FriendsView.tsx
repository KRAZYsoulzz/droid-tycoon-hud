import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { GAME_DATA, VARIANT_STYLES, formatChipCost } from '../../data';
import {
  generateMagicSyncCode,
  isValidMagicSyncCode,
  normalizeMagicSyncCode,
} from '../../lib/cloudSync';
import { isValidShareCode, normalizeShareCode } from '../../lib/friendSync';
import type { TrackerState } from '../../store/useTrackerStore';
import type { FriendProfileSnapshot } from '../../types/game';
import { RarityBadge, VariantBadge } from '../Badges';

interface FriendsViewProps {
  state: TrackerState;
  friendProfiles: Record<string, FriendProfileSnapshot>;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  syncError: string | null;
  onUpdateFriendSync: (patch: { enabled?: boolean; displayName?: string }) => void;
  onAddFriend: (code: string, nickname?: string) => boolean;
  onRemoveFriend: (code: string) => void;
  onRefreshFriends: () => void;
  buddyWindowOpen?: boolean;
  onOpenBuddyWindow?: () => void;
  onCloseBuddyWindow?: () => void;
  cloudSyncCode?: string | null;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  cloudSyncError?: string | null;
  cloudLastSyncedAt?: string | null;
  onLinkCloudSync?: (code: string) => void;
  onUnlinkCloudSync?: () => void;
  onPushCloudSync?: () => void;
  onPullCloudSync?: () => void;
}

function formatAge(iso: string | undefined): string {
  if (!iso) return 'Waiting for first sync';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'Just now';
  const secs = Math.floor(ms / 1000);
  if (secs < 10) return 'Just now';
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export const FriendsView: React.FC<FriendsViewProps> = ({
  state,
  friendProfiles,
  syncStatus,
  syncError,
  onUpdateFriendSync,
  onAddFriend,
  onRemoveFriend,
  onRefreshFriends,
  buddyWindowOpen = false,
  onOpenBuddyWindow,
  onCloseBuddyWindow,
  cloudSyncCode = null,
  cloudSyncStatus = 'idle',
  cloudSyncError = null,
  cloudLastSyncedAt = null,
  onLinkCloudSync,
  onUnlinkCloudSync,
  onPushCloudSync,
  onPullCloudSync,
}) => {
  const [copied, setCopied] = useState(false);
  const [copiedSync, setCopiedSync] = useState(false);
  const [syncInput, setSyncInput] = useState('');
  const [syncFormError, setSyncFormError] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [nicknameInput, setNicknameInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [searchByFriend, setSearchByFriend] = useState<Record<string, string>>({});

  const handleCopySyncCode = async () => {
    if (!cloudSyncCode) return;
    try {
      await navigator.clipboard.writeText(cloudSyncCode);
      setCopiedSync(true);
      setTimeout(() => setCopiedSync(false), 1800);
    } catch {
      setCopiedSync(false);
    }
  };

  const handleSyncSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeMagicSyncCode(syncInput);
    if (!isValidMagicSyncCode(clean)) {
      setSyncFormError('Enter a valid 12+ character Magic Sync Code.');
      return;
    }
    setSyncFormError(null);
    setSyncInput('');
    onLinkCloudSync?.(clean);
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(state.friendSync.shareCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeShareCode(codeInput);
    if (!isValidShareCode(clean)) {
      setFormError('Enter a valid share code (e.g. DT-7K9P2M).');
      return;
    }
    if (clean === state.friendSync.shareCode) {
      setFormError("That's your own share code — paste your buddy's code!");
      return;
    }
    const ok = onAddFriend(clean, nicknameInput);
    if (ok) {
      setCodeInput('');
      setNicknameInput('');
      setFormError(null);
    }
  };

  const friendCount = state.friendSync.friends.length;

  const sortedFriends = useMemo(
    () => [...state.friendSync.friends].sort((a, b) => a.addedAt - b.addedAt),
    [state.friendSync.friends]
  );

  return (
    <div className="space-y-5">
      {/* Cross-Device Magic Sync Code */}
      {onLinkCloudSync && (
        <section className="glass-panel rounded-2xl p-4 space-y-3 border border-emerald-400/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <Cloud className="h-4 w-4 text-emerald-300" />
                Cross-Device Magic Sync Code
              </h2>
              <p className="text-[11px] text-slate-400">
                Keep your base, RB, Droidex, and Friends synced between PC, tablet, and phone — no account needed.
              </p>
            </div>
            {cloudSyncCode && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                <span
                  className={`h-2 w-2 rounded-full ${
                    cloudSyncStatus === 'error'
                      ? 'bg-rose-400'
                      : cloudSyncStatus === 'syncing'
                      ? 'bg-sky-400 animate-pulse'
                      : 'bg-emerald-400'
                  }`}
                />
                {cloudSyncStatus === 'error'
                  ? cloudSyncError || 'Sync error'
                  : cloudSyncStatus === 'syncing'
                  ? 'Syncing…'
                  : cloudLastSyncedAt
                  ? `Synced ${formatAge(cloudLastSyncedAt)}`
                  : 'Ready'}
              </span>
            )}
          </div>

          {cloudSyncCode ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="glass-tile flex flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 min-w-[210px]">
                <span className="font-mono-tabular text-sm font-bold tracking-wider text-emerald-200">
                  {cloudSyncCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopySyncCode}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/30 bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-400/25"
                >
                  {copiedSync ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSync ? 'Copied' : 'Copy'}
                </button>
              </div>
              <button
                type="button"
                onClick={onPullCloudSync}
                disabled={cloudSyncStatus === 'syncing'}
                className="glass-tile rounded-xl px-3 py-2 text-xs font-semibold text-sky-200 hover:text-white disabled:opacity-50"
              >
                Pull Latest
              </button>
              <button
                type="button"
                onClick={onPushCloudSync}
                disabled={cloudSyncStatus === 'syncing'}
                className="glass-tile rounded-xl px-3 py-2 text-xs font-semibold text-emerald-200 hover:text-white disabled:opacity-50"
              >
                Save Now
              </button>
              <button
                type="button"
                onClick={onUnlinkCloudSync}
                className="rounded-xl border border-white/[0.1] px-3 py-2 text-xs font-semibold text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
              >
                Unlink
              </button>
            </div>
          ) : (
            <form onSubmit={handleSyncSubmit} className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onLinkCloudSync(generateMagicSyncCode())}
                className="glass-btn-ice rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap"
              >
                Create Sync Code
              </button>
              <input
                type="text"
                value={syncInput}
                onChange={(e) => setSyncInput(e.target.value)}
                placeholder="Or paste XXXX-XXXX-XXXX to link"
                className="glass-tile flex-1 rounded-xl px-3 py-2 font-mono-tabular text-xs text-white placeholder:text-slate-500 min-w-[200px]"
              />
              <button
                type="submit"
                className="rounded-xl border border-emerald-300/35 bg-emerald-400/15 px-3.5 py-2 text-xs font-bold text-emerald-100 hover:bg-emerald-400/25 whitespace-nowrap"
              >
                Link Device
              </button>
            </form>
          )}
          {syncFormError && <p className="text-[11px] text-rose-300">{syncFormError}</p>}
          <p className="text-[10.5px] text-slate-500">
            Treat this code like a password — only a SHA-256 hash is stored in the cloud. Never share it publicly.
          </p>
        </section>
      )}

      {/* Top Row: My Share Code + Add Friend */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* My Live Share Card */}
        <section className="glass-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <Users className="h-4 w-4 text-sky-300" />
                Your Live Share Code
              </h2>
              <p className="text-[11px] text-slate-400">
                Read-only share — your logging never mixes with your friends&apos; base logs.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              {onOpenBuddyWindow && (
                <button
                  type="button"
                  onClick={() => (buddyWindowOpen ? onCloseBuddyWindow?.() : onOpenBuddyWindow())}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    buddyWindowOpen
                      ? 'border-emerald-300/35 bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25'
                      : 'border-sky-300/30 bg-sky-400/15 text-sky-100 hover:bg-sky-400/25'
                  }`}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {buddyWindowOpen ? 'Hide Popup' : 'Pop Out Buddy'}
                </button>
              )}
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-200">
                <input
                  type="checkbox"
                  checked={state.friendSync.enabled}
                  onChange={(e) => onUpdateFriendSync({ enabled: e.target.checked })}
                  className="h-4 w-4 accent-sky-400"
                />
                Share Live
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="glass-tile flex flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 min-w-[190px]">
              <span className="font-mono-tabular text-base font-bold tracking-wider text-sky-200">
                {state.friendSync.shareCode}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-300/30 bg-sky-400/15 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-400/25"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>

            <input
              type="text"
              maxLength={24}
              value={state.friendSync.displayName}
              onChange={(e) => onUpdateFriendSync({ displayName: e.target.value })}
              placeholder="Your name (optional)"
              className="glass-tile flex-1 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 min-w-[160px]"
            />
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  !state.friendSync.enabled
                    ? 'bg-slate-500'
                    : syncStatus === 'error'
                    ? 'bg-rose-400'
                    : syncStatus === 'syncing'
                    ? 'bg-amber-300 animate-pulse'
                    : 'bg-emerald-400'
                }`}
              />
              {!state.friendSync.enabled
                ? 'Sharing paused'
                : syncStatus === 'error'
                ? `Sync error: ${syncError || 'offline'}`
                : syncStatus === 'syncing'
                ? 'Syncing live snapshot…'
                : `Live · RB ${state.currentRebirth} · ${state.inventory.length} droids`}
            </span>
          </div>
        </section>

        {/* Link a Friend */}
        <section className="glass-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-emerald-300" />
                Link a Friend
              </h2>
              <p className="text-[11px] text-slate-400">
                Paste your buddy&apos;s share code to watch their Next RB &amp; Needed list live.
              </p>
            </div>
            {friendCount > 0 && (
              <button
                type="button"
                onClick={onRefreshFriends}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.09]"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </button>
            )}
          </div>

          <form onSubmit={handleAddSubmit} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value.toUpperCase());
                setFormError(null);
              }}
              placeholder="Friend code (e.g. DT-9X2M4P)"
              className="glass-tile font-mono-tabular flex-1 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 min-w-[160px]"
            />
            <input
              type="text"
              maxLength={24}
              value={nicknameInput}
              onChange={(e) => setNicknameInput(e.target.value)}
              placeholder="Nickname (e.g. Dak)"
              className="glass-tile w-36 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500"
            />
            <button
              type="submit"
              className="glass-btn-emerald inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Link
            </button>
          </form>

          {formError && <p className="text-[11px] font-medium text-rose-300">{formError}</p>}
        </section>
      </div>

      {/* Linked Friends Read-Only Boards */}
      {sortedFriends.length === 0 ? (
        <div className="glass-panel rounded-2xl p-8 text-center space-y-2">
          <Users className="mx-auto h-7 w-7 text-slate-500" />
          <div className="font-display text-sm font-bold text-slate-200">
            No friends linked yet
          </div>
          <p className="mx-auto max-w-md text-xs text-slate-400">
            Send your code <span className="font-mono-tabular font-semibold text-sky-300">{state.friendSync.shareCode}</span> to Dak and paste his code above. As either of you logs, upgrades, or sells droids, the other person&apos;s needed list updates automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3 items-start">
          {sortedFriends.map((link) => {
            const profile = friendProfiles[link.code];
            const label = link.nickname || profile?.displayName || link.code;
            const cycleObj = profile
              ? GAME_DATA.cycles.find((c) => c.id === profile.cycleId)
              : null;
            const query = (searchByFriend[link.code] ?? '').trim().toUpperCase();
            const filteredNeeds = (profile?.upcomingNeeds ?? []).filter((n) =>
              query ? n.droidId.includes(query) : true
            );

            return (
              <section
                key={link.code}
                className="glass-panel flex flex-col rounded-2xl p-4 space-y-3"
              >
                {/* Friend Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-display truncate text-base font-bold text-white">
                        {label}
                      </span>
                      <span className="font-mono-tabular rounded-md border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                        {link.code}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      {profile ? (
                        <>
                          <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            {formatAge(profile.updatedAt)}
                          </span>
                          <span>·</span>
                          <span>{cycleObj ? `Path ${cycleObj.number}` : profile.cycleId}</span>
                          <span>·</span>
                          <span className="font-mono-tabular font-bold text-white">
                            RB {profile.currentRebirth}
                          </span>
                          <span>·</span>
                          <span>{profile.inventoryCount} logged</span>
                        </>
                      ) : (
                        <span className="text-amber-300">
                          Waiting for friend to come online or sync…
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRemoveFriend(link.code)}
                    title={`Unlink ${label}`}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-200"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {/* Friend Next Rebirth (3 slots) */}
                {profile?.nextRebirth?.to && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-300">
                        Next: RB {profile.nextRebirth.to}{' '}
                        <span
                          className={
                            profile.nextRebirth.metCount >= profile.nextRebirth.slots.length
                              ? 'text-emerald-300'
                              : 'text-slate-400'
                          }
                        >
                          ({profile.nextRebirth.metCount}/{profile.nextRebirth.slots.length})
                        </span>
                      </span>
                      {profile.nextRebirth.credits && (
                        <span className="font-mono-tabular text-amber-300/90">
                          {profile.nextRebirth.credits} cr
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {profile.nextRebirth.slots.map((slot) => {
                        const isMet = slot.status === 'MET';
                        const isUpgrade = slot.status === 'UPGRADE_OWNED';
                        const vStyle = VARIANT_STYLES[slot.requiredTier];
                        return (
                          <div
                            key={slot.droid}
                            className={`rounded-xl px-2.5 py-1.5 ${
                              isMet
                                ? 'glass-tile-emerald'
                                : isUpgrade
                                ? 'glass-tile-ice'
                                : 'glass-tile'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-display truncate text-[11.5px] font-bold text-white">
                                {slot.droid}
                              </span>
                              {isMet ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                              ) : isUpgrade ? (
                                <ArrowUp className="h-3.5 w-3.5 shrink-0 text-sky-200" />
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px]">
                              <span className={`font-semibold ${vStyle.text}`}>{vStyle.label}</span>
                              <span className="font-mono-tabular text-slate-300">
                                {isMet
                                  ? slot.fulfilledViaShortcut
                                    ? `Via ${slot.fulfilledViaShortcut}`
                                    : 'Ready'
                                  : typeof slot.upgradeChipsNeeded === 'number'
                                  ? formatChipCost(slot.upgradeChipsNeeded)
                                  : 'Needed'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Friend Upcoming Needs */}
                {profile && (
                  <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Needed ({profile.upcomingNeeds.length})
                      </span>
                      {profile.upcomingNeeds.length > 6 && (
                        <div className="relative w-44">
                          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                          <input
                            type="text"
                            value={searchByFriend[link.code] ?? ''}
                            onChange={(e) =>
                              setSearchByFriend((prev) => ({
                                ...prev,
                                [link.code]: e.target.value,
                              }))
                            }
                            placeholder="Filter droid…"
                            className="glass-tile w-full rounded-lg pl-6 pr-2 py-1 text-[11px] text-white placeholder:text-slate-500"
                          />
                        </div>
                      )}
                    </div>

                    {filteredNeeds.length === 0 ? (
                      <div className="py-4 text-center text-xs text-slate-400">
                        {profile.upcomingNeeds.length === 0
                          ? 'All caught up on needed droids!'
                          : 'No matching droids'}
                      </div>
                    ) : (
                      <div className="hud-scroll max-h-[300px] divide-y divide-white/[0.07] overflow-y-auto pr-1">
                        {filteredNeeds.map((need) => {
                          const meta = GAME_DATA.droids[need.droidId];
                          const isUpgrade =
                            need.status === 'NEEDS_UPGRADE' && Boolean(need.bestOwnedVariant);
                          const hasHigherMax =
                            need.maxRequiredVariant !== need.nextRequiredVariant;
                          return (
                            <div
                              key={need.droidId}
                              className="flex items-center justify-between gap-2 py-1.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-display truncate font-bold text-white">
                                    {need.droidId}
                                  </span>
                                  {meta && <RarityBadge rarity={meta.rarity} />}
                                  <span className="font-mono-tabular text-[10.5px] font-semibold text-sky-300">
                                    RB {need.firstNeededRb}
                                  </span>
                                </div>
                                {isUpgrade && need.bestOwnedVariant ? (
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10.5px]">
                                    {need.bestOwnedDroidId &&
                                      need.bestOwnedDroidId !== need.droidId && (
                                        <span className="rounded bg-fuchsia-500/20 px-1 text-[9.5px] font-semibold text-fuchsia-300">
                                          Via {need.bestOwnedDroidId}
                                        </span>
                                      )}
                                    <span className={VARIANT_STYLES[need.bestOwnedVariant].text}>
                                      {VARIANT_STYLES[need.bestOwnedVariant].label}
                                    </span>
                                    <span className="text-slate-500">→</span>
                                    <span className={VARIANT_STYLES[need.nextRequiredVariant].text}>
                                      {VARIANT_STYLES[need.nextRequiredVariant].label}
                                    </span>
                                    {typeof need.upgradeChipsNeeded === 'number' && (
                                      <span className="font-mono-tabular text-sky-300">
                                        · {formatChipCost(need.upgradeChipsNeeded)}
                                      </span>
                                    )}
                                    {hasHigherMax && (
                                      <span className="text-slate-400">
                                        · Max:{' '}
                                        <span className={`font-semibold ${VARIANT_STYLES[need.maxRequiredVariant].text}`}>
                                          {VARIANT_STYLES[need.maxRequiredVariant].label}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <>
                                    {hasHigherMax && (
                                      <div className="mt-0.5 text-[10.5px] text-slate-400">
                                        Max:{' '}
                                        <span className={`font-semibold ${VARIANT_STYLES[need.maxRequiredVariant].text}`}>
                                          {VARIANT_STYLES[need.maxRequiredVariant].label}
                                        </span>
                                      </div>
                                    )}
                                    {need.forFusionOf.length > 0 && (
                                      <div className="mt-0.5 truncate text-[10.5px] text-fuchsia-300">
                                        Fuse to {need.forFusionOf.join(', ')}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                              <VariantBadge variant={need.nextRequiredVariant} />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
