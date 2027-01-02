export interface InputTiming {
  inputReceivedAt: number;
  visibleFeedbackAt: number | null;
  sentAt: number | null;
  acknowledgedAt: number | null;
  reconciledAt: number | null;
}

const timings = new Map<string, InputTiming>();

export function createMoveTiming(moveId: string): void {
  timings.set(moveId, {
    inputReceivedAt: performance.now(),
    visibleFeedbackAt: null,
    sentAt: null,
    acknowledgedAt: null,
    reconciledAt: null,
  });
}

export function markMoveTiming(
  moveId: string,
  field: 'visibleFeedbackAt' | 'sentAt' | 'acknowledgedAt' | 'reconciledAt',
): void {
  const timing = timings.get(moveId);
  if (timing) timing[field] = performance.now();
}

export function getMoveTiming(moveId: string): InputTiming | undefined {
  const timing = timings.get(moveId);
  return timing ? { ...timing } : undefined;
}

export function clearMoveTiming(moveId: string): void {
  timings.delete(moveId);
}
