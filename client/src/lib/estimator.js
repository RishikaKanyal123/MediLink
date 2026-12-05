// Bandwidth estimate for browsers that do not report one.
//
// Chrome and Edge tell us how much the connection can carry (availableOutgoingBitrate).
// Firefox and Safari do not, so we infer it from what the sender is really achieving:
//   * the browser says it is holding back because of bandwidth, or the other side reports
//     more than 5% of our packets lost  -> the link is full: back off quickly
//   * under 2% loss and no limit        -> there may be room: probe upward slowly
//   * in between                        -> hold
// This is the classic "back off fast, climb slowly" rule. It is best effort: it reacts to
// trouble later than the measured estimate does.

export const MIN_KBPS = 60;
export const MAX_KBPS = 4000;
const START_KBPS = 300;

const clamp = (v) => Math.min(MAX_KBPS, Math.max(MIN_KBPS, v));

// prev: the previous estimate in kbps (null at the start)
// s: { outVideoKbps, outAudioKbps, qualityLimit, outLossPct } from useStats
export function nextFallbackEstimate(prev, s) {
  if (s.outVideoKbps === null || s.outVideoKbps === undefined) return prev; // no reading yet

  const sent = (s.outVideoKbps ?? 0) + (s.outAudioKbps ?? 0);
  const loss = s.outLossPct ?? 0;
  const congested = s.qualityLimit === "bandwidth" || loss > 5;

  if (prev === null) return clamp(Math.max(sent * 1.5, START_KBPS));
  if (congested) return clamp(Math.min(prev, Math.max(sent, MIN_KBPS)) * 0.85);
  if (loss < 2) return clamp(prev * 1.08);
  return prev;
}