import test from 'node:test';
import assert from 'node:assert/strict';
import { bandWindows } from './convert.ts';

test('three bands with 10 percent overlap share text on both sides of each cut', () => {
  const windows = bandWindows(840, 3, 10);
  const band = 280;
  const overlap = 28;

  assert.deepEqual(windows, [
    { top: 0, bottom: band + overlap },
    { top: band - overlap, bottom: band * 2 + overlap },
    { top: band * 2 - overlap, bottom: 840 },
  ]);

  // Panel 1 ends below the first cut, panel 2 starts above it.
  assert.ok(windows[0].bottom > band);
  assert.ok(windows[1].top < band);
  assert.ok(windows[1].bottom > band * 2);
  assert.ok(windows[2].top < band * 2);
});

test('zero overlap produces exact, non-overlapping bands', () => {
  const windows = bandWindows(800, 4, 0);
  assert.deepEqual(windows, [
    { top: 0, bottom: 200 },
    { top: 200, bottom: 400 },
    { top: 400, bottom: 600 },
    { top: 600, bottom: 800 },
  ]);
});

test('windows stay inside the page and in reading order', () => {
  const windows = bandWindows(842, 4, 25);
  assert.equal(windows[0].top, 0);
  assert.equal(windows.at(-1)?.bottom, 842);

  for (let i = 1; i < windows.length; i++) {
    assert.ok(windows[i].top < windows[i].bottom);
    assert.ok(windows[i].top < windows[i - 1].bottom, 'cut region is shared');
    assert.ok(windows[i].top > windows[i - 1].top, 'order is top to bottom');
  }
});
