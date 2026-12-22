import test from 'node:test';
import assert from 'node:assert/strict';
import { speechWindow, placeSpeech, validOffsets } from '../protocol/speech.mjs';
import { narrationEngine } from '../server/tts.mjs';

test('automatic cues move earlier before accelerating speech', () => {
  const timing = placeSpeech(4, speechWindow(4, 2), 3);
  assert.equal(timing.tempo, 1);
  assert.ok(Math.abs(timing.start - 0.92) < 1e-6);
});

test('manual cues stay locked and refuse rushed delivery', () => {
  const window = speechWindow(4, 2, true);
  assert.equal(placeSpeech(4, window, 2).start, 2);
  assert.equal(placeSpeech(4, window, 2.2), null);
});

test('reject malformed offsets and offsets outside their shot', () => {
  const shots = [{id:'hero', start_seconds:3, end_seconds:7}];
  assert.ok(validOffsets(shots,{hero:3.5}));
  for (const value of [null, [], {bad:1}, {hero:3.6}, {hero:-1}, {hero:'2'}]) assert.ok(!validOffsets(shots,value));
});

test('both commercial voices use VoxCPM2', () => {
  for(const key of ['campaign','cinema']) assert.equal(narrationEngine(key), narrationEngine('vox'));
});
