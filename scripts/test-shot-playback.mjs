import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composedShotTime, originalShotTime, seekWithinVideo } from '../src/shot-playback.mjs';

const shots = [
  { id: 'hook', kind: 'wan', start_seconds: 0, end_seconds: 7 },
  { id: 'detail', kind: 'wan', start_seconds: 7, end_seconds: 13 },
  { id: 'cta', kind: 'text', start_seconds: 13, end_seconds: 15 },
];
const job = { storyboard: { shots }, profile: { frames: 124, fps: 24 }, motionPolicy: 'retime' };
const final = (time) => ({ time, scope: 'final' });
const raw = (time) => ({ time, scope: 'raw' });
const near = (actual, expected) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);
};

test('an issue on a slowed second shot opens at the equivalent original frame', () => {
  const time = 8.5;
  const source = originalShotTime(job, 'detail', final(time));
  near(source, (time - 7) * (123 / 24) / (8 - 1 / 24));
  near(composedShotTime(job, 'detail', raw(source)), time);
  assert.equal(originalShotTime(job, 'detail', final(3)), null);
  assert.equal(originalShotTime(job, 'detail', raw(0)), 0);
});

test('director trims preserve the source window and do not seek into removed frames', () => {
  const edited = { ...job, directorCut: { detail: { trim: 'full', range: { start: 24, end: 100 } } } };
  near(originalShotTime(edited, 'detail', final(7)), 1);
  near(originalShotTime(edited, 'detail', final(15)), 99 / 24);
  assert.equal(composedShotTime(edited, 'detail', raw(.5)), null);
  assert.equal(composedShotTime(edited, 'detail', raw(5)), null);
  near(composedShotTime(edited, 'detail', raw(1)), 7);
});

test('legacy compositions with still detail and invalid cues do not seek to unrelated frames', () => {
  const legacy = { storyboard: { shots: [{ ...shots[0], kind: 'text' }, ...shots.slice(1)] }, profile: { frames: 73, fps: 24 } };
  assert.equal(originalShotTime(legacy, 'detail', final(11)), null);
  assert.equal(composedShotTime(legacy, 'detail', raw(4)), null);
  assert.equal(originalShotTime(legacy, 'cta', final(14)), null);
  assert.equal(originalShotTime(legacy, 'detail', final(NaN)), null);
  assert.equal(originalShotTime(legacy, 'detail', final(-1)), null);
  near(originalShotTime(legacy, 'detail', final(8.5)), 1.5);
});

test('opening a cue pauses before the end even if the media is shorter than its profile', () => {
  const video = { readyState: 0, duration: 2, currentTime: 0 };
  seekWithinVideo(video, 1.5);
  assert.equal(video.currentTime, 0);
  video.readyState = 1;
  seekWithinVideo(video, 9);
  near(video.currentTime, 1.999);
});
