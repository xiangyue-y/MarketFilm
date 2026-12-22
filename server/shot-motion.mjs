const side = 160;
const positions = [17, 48, 80, 111, 142];
const radius = 8;
const spread = values => Math.max(...values) - Math.min(...values);
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
};

function comparePatch(previous, current, x, y) {
  const template = [];
  for (let row = -5; row <= 5; row += 2) {
    for (let col = -5; col <= 5; col += 2) {
      const index = (y + row) * side + x + col;
      template.push([index, previous[index]]);
    }
  }
  const values = template.map(([, value]) => value);
  if (spread(values) < 22) return null;
  const templateMean = values.reduce((sum, n) => sum + n, 0) / values.length;
  let best = Infinity;
  let next = Infinity;
  let shift;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const offset = dy * side + dx;
      let brightness = 0;
      for (const [index] of template) brightness += current[index + offset];
      brightness = brightness / template.length - templateMean;
      let error = 0;
      for (const [index, value] of template) error += Math.abs(current[index + offset] - value - brightness);
      error /= template.length;
      if (error < best) {
        next = best;
        best = error;
        shift = { dx, dy, brightness };
      } else if (error < next) {
        next = error;
      }
    }
  }
  if (best > 12 || next - best < .4 || Math.abs(shift.dx) === radius || Math.abs(shift.dy) === radius) return null;
  return shift;
}

function pairMotion(previous, current) {
  const edges = [];
  const interior = [];
  for (const [row, y] of positions.entries()) {
    for (const [col, x] of positions.entries()) {
      const match = comparePatch(previous, current, x, y);
      if (!match) continue;
      if (row === 0 || col === 0 || row === 4 || col === 4) edges.push({ ...match, quadrant: (x < 80 ? 0 : 1) + (y < 80 ? 0 : 2) });
      else interior.push(match);
    }
  }
  if (edges.length < 6) return null;
  const x = median(edges.map(point => point.dx));
  const y = median(edges.map(point => point.dy));
  const inliers = edges.filter(point => Math.hypot(point.dx - x, point.dy - y) <= 1);
  if (inliers.length < 6 || inliers.length / edges.length < .7 || new Set(inliers.map(point => point.quadrant)).size < 3) return null;
  const changes = [...inliers, ...interior.filter(point => Math.hypot(point.dx - x, point.dy - y) <= 1)];
  const brightness = median(changes.map(point => point.brightness));
  const coherent = Math.abs(brightness) >= 7 &&
    changes.filter(point => Math.abs(point.brightness - brightness) <= 4).length / changes.length >= .75;
  return {
    x, y, brightness: coherent ? brightness : 0,
    local: interior.length < 4 ? null : interior.filter(point => Math.hypot(point.dx - x, point.dy - y) >= 1.5).length / interior.length,
  };
}

function coherentBrightness(previous, current) {
  // A uniform exposure change stays similar across blocks even when the image lacks trackable corners.
  const tiles = [];
  const block = side / 4;
  for (let top = 0; top < side; top += block) {
    for (let left = 0; left < side; left += block) {
      let total = 0;
      let count = 0;
      for (let y = top + 2; y < top + block; y += 4) {
        for (let x = left + 2; x < left + block; x += 4) {
          const offset = y * side + x;
          total += current[offset] - previous[offset];
          count++;
        }
      }
      tiles.push(total / count);
    }
  }
  const change = median(tiles);
  return Math.abs(change) >= 8 && tiles.filter(tile => Math.abs(tile - change) <= 6).length >= 13 ? change : 0;
}

function intervals(points, minimum) {
  const spans = [];
  let start = null;
  points.forEach((active, index) => {
    if (active && start == null) start = index;
    const end = active ? index : index - 1;
    if (start != null && (!active || index === points.length - 1)) {
      if (end - start + 1 >= minimum) spans.push([start, end]);
      start = null;
    }
  });
  return spans;
}

export function scanMotion(frames, timestamps, { expectsAction = false } = {}) {
  const pairs = frames.map((frame, index) => index ? pairMotion(frames[index - 1], frame) : null);
  const coverage = key => Math.round(100 * pairs.filter(pair => pair?.[key] != null).length / Math.max(1, frames.length - 1));
  const motionCoverage = coverage('x');
  const localCoverage = coverage('local');
  const exposure = pairs.map((pair, index) => index ? pair?.brightness || coherentBrightness(frames[index - 1], frames[index]) : 0);
  const flicker = exposure.map((change, index) => index && change * exposure[index - 1] < 0);
  const sway = pairs.map((pair, index) => {
    const previous = pairs[index - 1];
    if (!pair || !previous) return false;
    return Math.hypot(pair.x, pair.y) >= 1 && Math.hypot(previous.x, previous.y) >= 1 &&
      pair.x * previous.x + pair.y * previous.y <= -.75 * Math.hypot(pair.x, pair.y) * Math.hypot(previous.x, previous.y);
  });
  const anomalies = [
    ...intervals(sway, 4).map(([first, last]) => ({ code: 'jitter', start: timestamps[first - 2], end: timestamps[last] })),
    ...intervals(flicker, 4).map(([first, last]) => ({ code: 'flicker', start: timestamps[first - 2], end: timestamps[last] })),
  ];
  const localActivity = pairs.filter(pair => pair?.local != null && pair.local >= .25).length;
  if (expectsAction && localCoverage >= 75 && localActivity < Math.max(2, .04 * (frames.length - 1))) {
    anomalies.push({ code: 'low_local_motion', start: timestamps[0], end: timestamps.at(-1) });
  }
  return { motionCoverage, localCoverage, localActivity, anomalies };
}

export const motionFrameSide = side;
