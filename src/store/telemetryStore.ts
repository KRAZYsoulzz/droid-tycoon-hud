import { useSyncExternalStore } from 'react';
import type { StreamMetricsEvent } from '../types/global';

type Listener = () => void;

let currentStreamMetrics: StreamMetricsEvent | null = null;
const streamMetricsListeners = new Set<Listener>();

const emitStreamMetrics = () => {
  for (const listener of streamMetricsListeners) {
    listener();
  }
};

const noopSubscribe = (): (() => void) => () => {};

export const telemetryStore = {
  getStreamMetrics(): StreamMetricsEvent | null {
    return currentStreamMetrics;
  },

  setStreamMetrics(next: StreamMetricsEvent | null): void {
    if (Object.is(currentStreamMetrics, next)) return;
    currentStreamMetrics = next;
    emitStreamMetrics();
  },

  subscribeStreamMetrics(listener: Listener): () => void {
    streamMetricsListeners.add(listener);
    return () => {
      streamMetricsListeners.delete(listener);
    };
  },

  reset(): void {
    if (currentStreamMetrics === null) return;
    currentStreamMetrics = null;
    emitStreamMetrics();
  },
};

export function useStreamMetrics(
  override?: StreamMetricsEvent | null
): StreamMetricsEvent | null {
  const snapshot = useSyncExternalStore(
    override !== undefined ? noopSubscribe : telemetryStore.subscribeStreamMetrics,
    telemetryStore.getStreamMetrics,
    telemetryStore.getStreamMetrics
  );
  return override !== undefined ? override : snapshot;
}
