// Rekenlogica voor vrije tijdvakken, los van database en klok zodat het te testen is.

export const MIN_SLOT_INTERVAL = 5;

export const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Vrije starttijden op één dag.
 * @param {object} p
 * @param {object} p.day       openingstijden van de dag: { closed } of { open, close, breakStart, breakEnd }
 * @param {number} p.duration  duur van de behandeling in minuten
 * @param {number} p.interval  minuten tussen mogelijke starttijden
 * @param {{start: string, end: string}[]} [p.busy]  bestaande afspraken op die dag
 * @param {number} [p.earliest] vroegst toegestane starttijd in minuten sinds middernacht
 * @returns {string[]} starttijden als "HH:MM"
 */
export function computeSlots({ day, duration, interval, busy = [], earliest = 0 }) {
  if (!day || day.closed || !day.open || !day.close) return [];
  if (!(duration > 0)) return [];

  const step = Math.max(MIN_SLOT_INTERVAL, Number(interval) || 15);
  const open = toMin(day.open);
  const close = toMin(day.close);
  const blocked = busy.map((a) => [toMin(a.start), toMin(a.end)]);
  const withBreak = day.breakStart && day.breakEnd
    ? [...blocked, [toMin(day.breakStart), toMin(day.breakEnd)]]
    : blocked;

  const slots = [];
  for (let start = open; start + duration <= close; start += step) {
    const end = start + duration;
    if (start < earliest) continue;
    if (withBreak.some(([bs, be]) => start < be && end > bs)) continue;
    slots.push(fromMin(start));
  }
  return slots;
}
