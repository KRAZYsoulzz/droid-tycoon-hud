import React from 'react';
import { Lock, Maximize2, Minus, Unlock, X } from 'lucide-react';

export interface HudWindowControlsProps {
  isClickThrough: boolean;
  onToggleClickThrough: () => void;
  onToggleMode: () => void;
  onMinimize: () => void;
  onClose: () => void;
  size?: 'sm' | 'md';
  unlockedVariant?: 'subtle' | 'amber';
  modeHoverTone?: 'sky' | 'white';
  className?: string;
  leadingActions?: React.ReactNode;
}

export const HudWindowControls: React.FC<HudWindowControlsProps> = ({
  isClickThrough,
  onToggleClickThrough,
  onToggleMode,
  onMinimize,
  onClose,
  size = 'md',
  unlockedVariant = 'subtle',
  modeHoverTone = 'sky',
  className,
  leadingActions,
}) => {
  const buttonBaseClass = size === 'sm' ? 'rounded p-0.5' : 'rounded-lg p-1';
  const iconClass = size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5';

  const lockTitle =
    unlockedVariant === 'amber'
      ? isClickThrough
        ? 'Locked (click-through) · F8 to Unlock'
        : 'Unlocked — press F8 to lock click-through'
      : 'Click-through lock (F8)';

  const lockStateClass = isClickThrough
    ? 'bg-sky-400/20 text-sky-200'
    : unlockedVariant === 'amber'
    ? 'border border-amber-400/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
    : 'text-slate-400 hover:bg-white/[0.09] hover:text-white';

  const modeHoverClass = modeHoverTone === 'white' ? 'hover:text-white' : 'hover:text-sky-200';

  return (
    <div className={`app-no-drag flex shrink-0 items-center${className ? ` ${className}` : ''}`}>
      {leadingActions}
      <button
        type="button"
        onClick={onToggleClickThrough}
        title={lockTitle}
        className={`${buttonBaseClass} transition-colors ${lockStateClass}`}
      >
        {isClickThrough ? <Lock className={iconClass} /> : <Unlock className={iconClass} />}
      </button>
      <button
        type="button"
        onClick={onToggleMode}
        title="Cycle Mode: HUD → Mini → Bar → Deck (F10)"
        className={`${buttonBaseClass} text-slate-400 transition-colors hover:bg-white/[0.09] ${modeHoverClass}`}
      >
        <Maximize2 className={iconClass} />
      </button>
      <button
        type="button"
        onClick={onMinimize}
        title="Minimize"
        className={`${buttonBaseClass} text-slate-400 transition-colors hover:bg-white/[0.09] hover:text-white`}
      >
        <Minus className={iconClass} />
      </button>
      <button
        type="button"
        onClick={onClose}
        title="Close"
        className={`${buttonBaseClass} text-slate-400 transition-colors hover:bg-rose-500/20 hover:text-rose-200`}
      >
        <X className={iconClass} />
      </button>
    </div>
  );
};
