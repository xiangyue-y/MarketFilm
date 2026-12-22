import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { primaryOutput } from '../../protocol/presentation.mjs';

export async function sheet(job, mode, mediaRoot, ffmpeg) {
  const output = primaryOutput(job);
  const file = path.join(mediaRoot, path.basename(output.videoUrl));
  const times =
    mode === 'cuts'
      ? job.storyboard.shots.slice(1).flatMap((s) => [s.start_seconds - 0.16, s.start_seconds + 0.16])
      : Array.from({ length: 12 }, (_, i) => 0.15 + 1.25 * i);
  const cols = mode === 'cuts' ? 2 : 3,
    w = 320,
    h = 198,
    blocks = [];
  const tmp = await fs.mkdtemp(path.join(path.dirname(mediaRoot), 'agent-frames-'));
  try {
    for (const [i, t] of times.entries()) {
      const dest = path.join(tmp, i + '.jpg');
      await ffmpeg(['-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=384:-2', dest]);
      const input = await sharp(dest)
        .resize(w - 2, h - 18, { fit: 'contain', background: '#111' })
        .jpeg()
        .toBuffer();
      const left = (i % cols) * w,
        top = Math.floor(i / cols) * h;
      blocks.push(
        { input, left, top },
        {
          input: Buffer.from(
            '<svg width="120" height="18"><text fill="white" x="3" y="14">' + t.toFixed(2) + 's</text></svg>',
          ),
          left,
          top: top + h - 18,
        },
      );
    }
    const dest = path.join(mediaRoot, job.id + '-blind-' + mode + '.jpg');
    await sharp({
      create: { width: cols * w, height: Math.ceil(times.length / cols) * h, channels: 3, background: '#111' },
    })
      .composite(blocks)
      .jpeg()
      .toFile(dest);
    return dest;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
