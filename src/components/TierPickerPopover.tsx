import React, { useEffect, useRef } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { VARIANT_ORDER, VARIANT_STYLES } from '../data';
import type { DroidLocation, VariantId } from '../types/game';

export interface TierPickerState {
  droidId: string;
  requiredTier: VariantId;
  ownedUid: string | null;
  ownedVariant: VariantId | null;
  left: number;
  top: number;
}

export function computeTierPickerPosition(
  anchorEl: HTMLElement,
  menuWidth = 212,
  menuHeight = 330
): { left: number; top: number } {
  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.min(Math.max(8, rect.right - menuWidth), Math.max(8, vw - menuWidth - 8));
  const top =
    rect.bottom + menuHeight + 8 <= vh
      ? rect.bottom + 6
      : Math.max(8, rect.top - menuHeight - 6);
  return { left, top };
}

interface TierPickerPopoverProps {
  picker: TierPickerState | null;
  onClose: () => void;
  onAddDroid?: (droidId: string, variant: VariantId, location: DroidLocation) => void;
  onUpdateVariant?: (uid: string, variant: VariantId) => void;
  onRemoveDroid?: (uid: string) => void;
}

export const TierPickerPopover: React.FC<TierPickerPopoverProps> = ({
  picker,
  onClose,
  onAddDroid,
  onUpdateVariant,
  onRemoveDroid,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!picker) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [picker, onClose]);

  if (!picker) return null;

  return (
    <div
      ref={menuRef}
      style={{ left: picker.left, top: picker.top }}
      className="fixed z-50 w-[212px] rounded-2xl border border-white/15 bg-slate-950/95 p-1.5 shadow-2xl backdrop-blur-xl"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-2.5 py-1.5">
        <div className="min-w-0">
          <div className="font-display truncate text-xs font-bold text-white">
            {picker.droidId}
          </div>
          <div className="text-[10px] text-slate-400">Select owned tier</div>
        </div>
        {picker.ownedUid && onRemoveDroid && (
          <button
            type="button"
            title="Remove owned copy"
            onClick={() => {
              onRemoveDroid(picker.ownedUid!);
              onClose();
            }}
            className="rounded-lg p-1 text-rose-300/80 hover:bg-rose-500/20 hover:text-rose-200 transition-colors cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="mt-1 space-y-0.5">
        {VARIANT_ORDER.map((variant) => {
          const style = VARIANT_STYLES[variant];
          const isOwned = picker.ownedVariant === variant;
          const isRequired = picker.requiredTier === variant;
          return (
            <button
              key={variant}
              type="button"
              onClick={() => {
                if (picker.ownedUid) {
                  onUpdateVariant?.(picker.ownedUid, variant);
                } else {
                  onAddDroid?.(picker.droidId, variant, 'work');
                }
                onClose();
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                isOwned
                  ? 'bg-emerald-500/18 text-white ring-1 ring-emerald-400/40'
                  : 'hover:bg-white/[0.08] text-slate-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className={`h-2 w-2 rounded-full shrink-0 ${style.swatch}`} />
                <span className={`truncate font-semibold ${style.text}`}>{style.label}</span>
              </span>
              <span className="flex items-center gap-1 shrink-0">
                {isRequired && (
                  <span className="text-[10px] font-medium text-sky-300/90">Need</span>
                )}
                {isOwned && <Check className="h-3.5 w-3.5 text-emerald-300" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
