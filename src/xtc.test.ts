import test from 'node:test';
import assert from 'node:assert/strict';
import { buildXtc, encodePage } from './xtc.ts';

const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);

test('XTG page: white is a set bit, MSB first', () => {
  const levels = new Uint8Array([
    0, 0, 0, 0, 0, 0, 0, 0,
    1, 1, 1, 1, 1, 1, 1, 1,
  ]);
  const page = new Uint8Array(encodePage(levels, 8, 2, 1));
  const view = new DataView(page.buffer);

  assert.equal(ascii(page.subarray(0, 4)), 'XTG\u0000');
  assert.equal(view.getUint16(4, true), 8);
  assert.equal(view.getUint16(6, true), 2);
  assert.equal(view.getUint32(10, true), 2);
  assert.deepEqual([...page.subarray(14, 22)], [0xff, 0x00, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...page.subarray(22)], [0xff, 0x00]);
});

test('XTH page: four levels are split into two column planes', () => {
  const levels = new Uint8Array(2 * 8);
  levels[0] = 3; // x=0, y=0
  levels[1] = 2; // x=1, y=0

  const page = new Uint8Array(encodePage(levels, 2, 8, 2));
  const view = new DataView(page.buffer);

  assert.equal(ascii(page.subarray(0, 4)), 'XTH\u0000');
  assert.equal(view.getUint32(10, true), 4);

  const plane0 = page.subarray(22, 24);
  const plane1 = page.subarray(24, 26);
  assert.deepEqual([...plane0], [0, 0x80]);
  assert.deepEqual([...plane1], [0x80, 0x80]);
});

test('XTC container indexes every page', () => {
  const pageA = encodePage(new Uint8Array(8 * 2), 8, 2, 1);
  const pageB = encodePage(new Uint8Array(8 * 2).fill(1), 8, 2, 1);
  const file = new Uint8Array(buildXtc([pageA, pageB], 1));
  const view = new DataView(file.buffer);

  assert.equal(ascii(file.subarray(0, 4)), 'XTC\u0000');
  assert.equal(view.getUint16(4, true), 1);
  assert.equal(view.getUint16(6, true), 2);
  assert.equal(Number(view.getBigUint64(24, true)), 48);
  assert.equal(Number(view.getBigUint64(32, true)), 80);

  assert.equal(Number(view.getBigUint64(48, true)), 80);
  assert.equal(view.getUint32(56, true), pageA.byteLength);
  assert.equal(view.getUint16(60, true), 8);
  assert.equal(view.getUint16(62, true), 2);

  const second = 48 + 16;
  assert.equal(Number(view.getBigUint64(second, true)), 80 + pageA.byteLength);
  assert.equal(file.byteLength, 80 + pageA.byteLength + pageB.byteLength);
});

test('2-bit files use the XTCH magic', () => {
  const page = encodePage(new Uint8Array(8 * 2), 8, 2, 2);
  const file = new Uint8Array(buildXtc([page], 2));
  assert.equal(ascii(file.subarray(0, 4)), 'XTCH');
});

test('empty files are rejected', () => {
  assert.throws(() => buildXtc([], 1));
});
