import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { outputFormats, primaryOutput } from '../protocol/presentation.mjs';
import { sceneSoundCutPoints } from '../protocol/ad-finish.mjs';

const [api, jobId] = process.argv.slice(2);
if (!api || !jobId) throw new Error('Usage: node scripts/verify-finish.mjs <api-base> <completed-job-with-narration-and-alternate-take>');
const execFile = promisify(execFileCallback);
const jobPath = `/api/jobs/${jobId}`;
async function request(route, body) {
  const options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
  const response = await fetch(api + route, { ...options, signal: AbortSignal.timeout(90_000) });
  const result = await response.json();
  assert.ok(response.ok, result.error);
  return result;
}
async function decode(output, args) {
  return execFile(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', api + output.videoUrl, ...args, '-'], {
    encoding: 'buffer', maxBuffer: 8_000_000,
  }).then(({ stdout }) => stdout);
}
const audio = (output) => decode(output, ['-map', '0:a:0', '-c:a', 'copy', '-f', 'adts']);
const frame = (output, time) => decode(output, ['-ss', String(time), '-an', '-sn', '-frames:v', '1', '-vf', 'scale=320:-2', '-f', 'rawvideo']);

const { job: source } = await request(jobPath);
const original = primaryOutput(source);
assert.ok(original && source.selectedShots?.length);
const cue = source.narration?.cues?.find(({ spoken }) => spoken);
assert.ok(cue, 'fixture needs a spoken cue');
const alternate = source.attempts.find((attempt) => attempt.videoUrl && !attempt.error
  && source.selectedShots.some((shot) => shot.shotId === attempt.shotId && shot.attemptNumber !== attempt.number));
assert.ok(alternate, 'fixture needs a usable alternate take');
const originalAudio = await audio(original);
const cuts = source.ambienceUrl ? sceneSoundCutPoints(source.storyboard, source.narration.cues) : [];
const settings = {
  music: 'piano', placement: 'right', transition: 'dissolve', soundBridge: cuts.length > 0, captionMotion: true,
  captionEdits: [{ shotId: cue.shotId, text: '用画面留住这一刻。', start: Math.round(cue.start * 1000) / 1000, end: Math.round(cue.end * 1000) / 1000 }],
};
let packagedAudio;
let subtitles;
const urls = new Set();
for (const [format, { width, height }] of Object.entries(outputFormats)) {
  const render = () => request(jobPath + '/finish', { ...settings, format });
  const { output, job } = await render();
  assert.equal(job.videoUrl, original.videoUrl);
  assert.equal(output.format, format);
  assert.equal(output.width, width);
  assert.equal(output.height, height);
  assert.equal(output.soundtrack, settings.music);
  assert.equal(output.transition, settings.transition);
  assert.equal(output.placement, settings.placement);
  assert.equal(output.captionMotion, true);
  assert.deepEqual(output.audioCuts, cuts);
  assert.deepEqual(output.captionEdits, settings.captionEdits);
  assert.equal(output.captionsUrl, null);
  assert.ok(!urls.has(output.videoUrl));
  urls.add(output.videoUrl);

  const { stderr } = await execFile(ffmpegPath, ['-hide_banner', '-i', api + output.videoUrl, '-map', '0:v:0', '-f', 'null', '-']);
  assert.match(stderr, new RegExp('Duration: 00:00:' + String(source.duration).padStart(2, '0') + '\\.00'));
  assert.ok(stderr.includes(`${width}x${height}`));
  const actualAudio = await audio(output);
  assert.ok(actualAudio.length);
  assert.notDeepEqual(actualAudio, originalAudio);
  packagedAudio ??= actualAudio;
  assert.deepEqual(actualAudio, packagedAudio);
  const actualSubtitles = await fetch(api + output.subtitleFileUrl).then((res) => {
    assert.ok(res.ok);
    return res.text();
  });
  assert.match(actualSubtitles, /用画面留住这一刻。/);
  subtitles ??= actualSubtitles;
  assert.equal(actualSubtitles, subtitles);
  assert.equal((await render()).output.videoUrl, output.videoUrl);
  console.log(`${format}: ${width}×${height}, ${source.duration}s, matching packaged AAC and VTT.`);
}

const choice = { shotId: alternate.shotId, attemptNumber: alternate.number };
const { job: replacement, reused } = await request(jobPath + '/select-take', choice);
assert.equal(replacement.shotSelection.sourceJobId, source.id);
assert.notEqual(replacement.videoUrl, original.videoUrl);
assert.equal(replacement.selectedShots.find((shot) => shot.shotId === choice.shotId).attemptNumber, choice.attemptNumber);
assert.deepEqual(replacement.selectedShots.filter((shot) => shot.shotId !== choice.shotId), source.selectedShots.filter((shot) => shot.shotId !== choice.shotId));
const pickedOutput = primaryOutput(replacement);
assert.deepEqual(await audio(pickedOutput), originalAudio);
const pickedShot = source.storyboard.shots.find((shot) => shot.id === choice.shotId);
const time = (pickedShot.start_seconds + pickedShot.end_seconds) / 2;
assert.notDeepEqual(await frame(pickedOutput, time), await frame(original, time), 'replacement must change encoded picture');
assert.deepEqual((await request(jobPath)).job.selectedShots, source.selectedShots);
const repeat = await request(jobPath + '/select-take', choice);
assert.equal(repeat.job.id, replacement.id);
assert.equal(repeat.reused, true);
console.log(`Alternate take: ${replacement.id} (${reused ? 'reused' : 'composed'}), source selection and audio verified.`);
