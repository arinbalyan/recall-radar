/**
 * Explicit, user-initiated product lookups.
 *
 * These are the only third-party requests the web app makes, and only when the
 * user presses a lookup/decode button. They never receive inventory data: just
 * the barcode or VIN the user typed. Everything else stays on the device.
 */

/** Minimal fetch surface so tests can inject a fake without a DOM. */
export type LookupFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type ProductLookupErrorCode =
  'invalid-vin' | 'invalid-barcode' | 'vin-error-code' | 'invalid-response' | 'http' | 'network';

/** Typed failure so the UI can explain what went wrong without parsing text. */
export class ProductLookupError extends Error {
  readonly code: ProductLookupErrorCode;

  constructor(code: ProductLookupErrorCode, message: string) {
    super(message);
    this.name = 'ProductLookupError';
    this.code = code;
  }
}

export interface DecodedVin {
  vin: string;
  make: string;
  model: string;
  modelYear: string;
  vehicleType: string;
  manufacturer: string;
}

export interface BarcodeLookup {
  barcode: string;
  name?: string;
  brand?: string;
}

const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;

/** Trim, uppercase and check the 17-character VIN alphabet (no I, O, Q). */
export function normalizeVinInput(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidVin(value: string): boolean {
  return VIN_PATTERN.test(normalizeVinInput(value));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function firstNonEmpty(...values: string[]): string | undefined {
  return values.find((value) => value !== '');
}

async function requestJson(
  fetchImpl: LookupFetch,
  url: string,
  notFoundValue?: unknown,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url);
  } catch {
    throw new ProductLookupError(
      'network',
      'Could not reach the lookup service. Check your connection.',
    );
  }

  if (response.status === 404 && notFoundValue !== undefined) return notFoundValue;
  if (!response.ok) {
    throw new ProductLookupError('http', `The lookup service returned HTTP ${response.status}.`);
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new ProductLookupError(
      'invalid-response',
      'The lookup service returned an unreadable response.',
    );
  }
}

/**
 * Decode a VIN through the public NHTSA vPIC service.
 *
 * Throws `ProductLookupError` for an invalid VIN, a network/HTTP failure or an
 * NHTSA `ErrorCode` response.
 */
export async function decodeVin(
  vin: string,
  fetchImpl: LookupFetch = (input, init) => fetch(input, init),
): Promise<DecodedVin> {
  const normalized = normalizeVinInput(vin);
  if (!VIN_PATTERN.test(normalized)) {
    throw new ProductLookupError(
      'invalid-vin',
      'A VIN is 17 characters and never contains I, O or Q.',
    );
  }

  const payload = await requestJson(
    fetchImpl,
    `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(normalized)}?format=json`,
  );

  const results = asRecord(payload)?.['Results'];
  const first = Array.isArray(results) ? asRecord(results[0]) : null;
  if (first === null) {
    throw new ProductLookupError(
      'invalid-response',
      'NHTSA returned no vehicle data for that VIN.',
    );
  }

  const errorCode = text(first['ErrorCode']);
  if (errorCode !== '' && errorCode !== '0') {
    const errorText = text(first['ErrorText']);
    throw new ProductLookupError(
      'vin-error-code',
      errorText === '' ? `NHTSA rejected the VIN (ErrorCode ${errorCode}).` : errorText,
    );
  }

  return {
    vin: normalized,
    make: text(first['Make']),
    model: text(first['Model']),
    modelYear: text(first['ModelYear']),
    vehicleType: text(first['VehicleType']),
    manufacturer: text(first['Manufacturer']),
  };
}

/**
 * Look a barcode up in Open Food Facts.
 *
 * A 404 or an unknown product is not an error: the caller still gets the
 * barcode back and can save the item with a manual label.
 */
export async function lookupBarcode(
  barcode: string,
  fetchImpl: LookupFetch = (input, init) => fetch(input, init),
): Promise<BarcodeLookup> {
  const code = barcode.trim();
  if (code === '') {
    throw new ProductLookupError('invalid-barcode', 'Enter a barcode first.');
  }

  const payload = await requestJson(
    fetchImpl,
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`,
    { status: 0 },
  );

  const record = asRecord(payload);
  if (record?.['status'] !== 1) return { barcode: code };

  const product = asRecord(record['product']);
  if (product === null) return { barcode: code };

  const name = firstNonEmpty(
    text(product['product_name']),
    text(product['product_name_en']),
    text(product['generic_name']),
  );
  const brand = firstNonEmpty(text(product['brands']))?.split(',')[0]?.trim();

  return {
    barcode: code,
    ...(name !== undefined ? { name } : {}),
    ...(brand !== undefined && brand !== '' ? { brand } : {}),
  };
}
