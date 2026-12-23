// Verify the formatting helpers shared by the UI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fmtBytes, fmtTime } from '../../static/js/core/format.js';

test('formats file sizes at unit boundaries', () => {
  assert.equal(fmtBytes(0), '');
  assert.equal(fmtBytes(1024), '1 KB');
  assert.equal(fmtBytes(1024 ** 2), '1.0 MB');
  assert.equal(fmtBytes(1024 ** 3), '1.00 GB');
});

test('rounds durations and pads minutes and seconds', () => {
  assert.equal(fmtTime(null), '');
  assert.equal(fmtTime(0), '0:00');
  assert.equal(fmtTime(59.6), '1:00');
  assert.equal(fmtTime(3665), '1:01:05');
});
