/** Text for documents and pages: HTML escaping and how a number reads. */

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]!);

const cache = new Map<string, Intl.NumberFormat>();
function nf(key: string, make: () => Intl.NumberFormat): Intl.NumberFormat {
  let f = cache.get(key);
  if (!f) { f = make(); cache.set(key, f); }
  return f;
}

/**
 * A number as it reads: `percent` (0.123 → 12.3%), a currency code (USD → $1,234.50), else plain (1,234.5).
 * `compact`: short, for axes and big tiles (12.3K, $1.2M).
 */
export function formatValue(v: number, format?: string, compact = false): string {
  if (!Number.isFinite(v)) return '';
  const notation = compact && Math.abs(v) >= 10_000 ? 'compact' : 'standard';
  const digits = notation === 'compact' ? 1 : Number.isInteger(v) ? 0 : 2;
  if (format === 'percent') return nf('p', () => new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 })).format(v);
  if (format && /^[A-Za-z]{3}$/.test(format)) {
    const currency = format.toUpperCase();
    // rupees read in lakh and crore
    const locale = currency === 'INR' ? 'en-IN' : 'en';
    try {
      return nf(`c${currency}${notation}${digits}`, () => new Intl.NumberFormat(locale, { style: 'currency', currency, notation, minimumFractionDigits: notation === 'compact' ? 0 : digits, maximumFractionDigits: digits })).format(v);
    } catch { /* not a currency Intl knows: a plain number */ }
  }
  return nf(`n${notation}`, () => new Intl.NumberFormat('en', { notation, maximumFractionDigits: notation === 'compact' ? 1 : Math.abs(v) < 1 ? 4 : 2 })).format(v);
}

/** A cell from a query or a sheet as text: numbers in the sheet's format, dates as their day (and time when it has one). */
export function cellText(v: unknown, format?: string): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return formatValue(v, format);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return dateText(v);
  return String(v);
}

/** bytes as base64, the same in the app and in a window (the mock draws previews too) */
export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function dateText(d: Date): string {
  const iso = d.toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
}
