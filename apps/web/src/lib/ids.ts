/**
 * Stable random ids for local records.
 *
 * `crypto.randomUUID` is available in every browser we target and in Node 20+,
 * but the app must still work in a non-secure context or an embedded webview
 * that hides it, so fall back to `crypto.getRandomValues` and, as a last
 * resort, to `Math.random`.
 */
export function newId(): string {
  const cryptoImpl = globalThis.crypto;

  if (typeof cryptoImpl?.randomUUID === 'function') {
    return cryptoImpl.randomUUID();
  }

  if (typeof cryptoImpl?.getRandomValues === 'function') {
    const bytes = cryptoImpl.getRandomValues(new Uint8Array(16));
    // RFC 4122 version 4 layout.
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  const random = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
  return `fallback-${Date.now().toString(16)}-${random}`;
}
