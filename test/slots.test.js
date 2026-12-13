import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSlots, toMin, fromMin } from '../slots.js';

const DAY = { open: '09:00', close: '11:00', breakStart: '', breakEnd: '' };

test('converts times to minutes and back', () => {
  assert.equal(toMin('09:30'), 570);
  assert.equal(fromMin(570), '09:30');
  assert.equal(fromMin(toMin('00:05')), '00:05');
});

test('returns every interval start that fits before closing time', () => {
  const slots = computeSlots({ day: DAY, duration: 30, interval: 30 });

  assert.deepEqual(slots, ['09:00', '09:30', '10:00', '10:30']);
});

test('returns no slots on a closed day', () => {
  assert.deepEqual(computeSlots({ day: { closed: true }, duration: 30, interval: 15 }), []);
  assert.deepEqual(computeSlots({ day: undefined, duration: 30, interval: 15 }), []);
});

test('skips starts that would run past closing time', () => {
  const slots = computeSlots({ day: DAY, duration: 45, interval: 15 });

  assert.equal(slots.at(-1), '10:15');
});

test('skips slots that overlap an existing appointment', () => {
  const busy = [{ start: '09:30', end: '10:00' }];

  const slots = computeSlots({ day: DAY, duration: 30, interval: 15, busy });

  assert.deepEqual(slots, ['09:00', '10:00', '10:15', '10:30']);
});

test('allows a slot that starts exactly when another appointment ends', () => {
  const busy = [{ start: '09:00', end: '09:30' }];

  const slots = computeSlots({ day: DAY, duration: 30, interval: 30, busy });

  assert.equal(slots[0], '09:30');
});

test('skips slots that overlap the break', () => {
  const day = { ...DAY, breakStart: '10:00', breakEnd: '10:30' };

  const slots = computeSlots({ day, duration: 30, interval: 30 });

  assert.deepEqual(slots, ['09:00', '09:30', '10:30']);
});

test('ignores a break when only one of its times is set', () => {
  const day = { ...DAY, breakStart: '10:00', breakEnd: '' };

  const slots = computeSlots({ day, duration: 30, interval: 30 });

  assert.equal(slots.length, 4);
});

test('skips slots before the earliest allowed time', () => {
  const slots = computeSlots({ day: DAY, duration: 30, interval: 30, earliest: toMin('09:45') });

  assert.deepEqual(slots, ['10:00', '10:30']);
});

test('falls back to a sane interval when the setting is invalid', () => {
  assert.equal(computeSlots({ day: DAY, duration: 30, interval: 0 }).length, 7); // 15 min standaard
  assert.equal(computeSlots({ day: DAY, duration: 30, interval: 1 })[1], '09:05'); // minimaal 5 min
});

test('returns no slots for a non-positive duration', () => {
  assert.deepEqual(computeSlots({ day: DAY, duration: 0, interval: 15 }), []);
});
