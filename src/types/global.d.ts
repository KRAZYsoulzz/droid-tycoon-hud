/// <reference types="vite/client" />
import type { OcrScanOutput } from '../lib/ocrParser';

export interface DroidHudBridge {
  isElectron: boolean;
  loadState: () => Promise<unknown>;
  saveState: (state: unknown) => Promise<boolean>;
  setMode: (mode: 'hud' | 'deck') => Promise<void>;
  setClickThrough: (enabled: boolean) => Promise<boolean>;
  setAlwaysOnTop: (enabled: boolean) => Promise<void>;
  minimize: () => Promise<void>;
  close: () => Promise<void>;
  scanScreen: (monitorIndex?: number, forceCardCheck?: boolean, includeCardImage?: boolean, skipHudOcr?: boolean) => Promise<OcrScanOutput>;
  hasGeminiKey?: () => Promise<boolean>;
  decideCard: (payload: {
    imageBase64: string;
    droidIds: string[];
  }) => Promise<{
    ok: boolean;
    isOwnedCard?: boolean;
    ownedProbability?: number;
    droidId?: string | null;
    droidConfidence?: number;
    variant?: string | null;
    variantConfidence?: number;
    kyberColor?: string;
    error?: string;
  }>;
  scanFile: (filePath: string) => Promise<OcrScanOutput>;
  pickScreenshot: () => Promise<string | null>;
  getMonitors: () => Promise<Array<{ index: number; id: number; label: string; primary: boolean }>>;
  onClickThroughChanged: (cb: (val: boolean) => void) => () => void;
  onTriggerScan: (cb: () => void) => () => void;
  onToggleMode: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    droidHud?: DroidHudBridge;
  }
}

export {};
