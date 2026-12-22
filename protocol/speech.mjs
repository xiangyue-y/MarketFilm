// Relative offsets keep the narrator attached to the shot when cuts move.
export const margin = 0.08;
export const maxTempo = 1.12;
export const beds = { subtle: 0.28, present: 0.5, mute: 0 };

export function validOffsets(shots, offsets) {
  return Boolean(offsets && typeof offsets === 'object' && !Array.isArray(offsets) &&
    Object.entries(offsets).every(([id, offset]) => {
      const shot = shots.find(s => s.id === id);
      return shot && Number.isFinite(offset) && offset >= 0 && offset <= shot.end_seconds - shot.start_seconds - 0.5;
    }));
}

export function speechWindow(duration, offset, locked = false) {
  const earliest = locked ? Math.max(margin, offset) : margin;
  const preferred = Number.isFinite(offset) && offset >= margin && offset < duration - 0.33 ? offset : earliest;
  return { earliest, preferred, slot: duration - margin - earliest };
}

export function placeSpeech(duration, window, seconds) {
  // Preserve natural cadence by advancing an automatic cue before speeding up.
  const tempo = Math.max(1, seconds / window.slot);
  if (tempo > maxTempo) return null;
  const start = Math.max(window.earliest, Math.min(window.preferred, duration - margin - seconds / tempo));
  return { start, end: Math.min(duration - margin, start + seconds / tempo), tempo };
}
