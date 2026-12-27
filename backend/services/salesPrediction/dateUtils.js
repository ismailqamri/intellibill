const TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86400000;
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_FULL_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/**
 * Format a UTC Date into an IST YYYY-MM-DD key.
 */
function toIstDateKey(date = new Date()) {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

/**
 * Convert an IST YYYY-MM-DD key to the UTC Date representing 00:00:00 IST.
 */
function istKeyToUtcStart(dateKey) {
  return new Date(`${dateKey}T00:00:00.000+05:30`);
}

/**
 * Shift a YYYY-MM-DD date string by delta calendar days.
 */
function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utc = Date.UTC(y, m - 1, d + deltaDays);
  return new Date(utc).toISOString().slice(0, 10);
}

/**
 * Return 0 (Sun) .. 6 (Sat) for a YYYY-MM-DD key.
 */
function weekdayOfKey(dateKey) {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

/**
 * Count inclusive calendar days between two YYYY-MM-DD keys.
 */
function diffDays(fromKey, toKey) {
  const a = new Date(`${fromKey}T00:00:00Z`).getTime();
  const b = new Date(`${toKey}T00:00:00Z`).getTime();
  return Math.round((b - a) / DAY_MS);
}

/**
 * Generate an array of consecutive YYYY-MM-DD keys from `fromKey` to `toKey` inclusive.
 */
function listDateKeys(fromKey, toKey) {
  const count = diffDays(fromKey, toKey) + 1;
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, i) => shiftDateKey(fromKey, i));
}

const round2 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const round4 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 10000) / 10000;

module.exports = {
  TIMEZONE,
  WEEKDAY_NAMES,
  WEEKDAY_FULL_NAMES,
  toIstDateKey,
  istKeyToUtcStart,
  shiftDateKey,
  weekdayOfKey,
  diffDays,
  listDateKeys,
  round2,
  round4,
};
