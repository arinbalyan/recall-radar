import { describe, expect, it, vi } from 'vitest';
import {
  ProductLookupError,
  decodeVin,
  isValidVin,
  lookupBarcode,
  normalizeVinInput,
  type LookupFetch,
} from './product-lookup';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function fakeFetch(body: unknown, status = 200): { fetchImpl: LookupFetch; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetchImpl: async (url) => {
      urls.push(url);
      return jsonResponse(body, status);
    },
  };
}

const VIN = '1HGCM82633A004352';

describe('VIN helpers', () => {
  it('normalizes and validates the VIN alphabet', () => {
    expect(normalizeVinInput(` ${VIN.toLowerCase()} `)).toBe(VIN);
    expect(isValidVin(VIN)).toBe(true);
    expect(isValidVin('1HGCM82633A00435I')).toBe(false);
    expect(isValidVin('1HGCM82633A00435O')).toBe(false);
    expect(isValidVin('1HGCM82633A00435Q')).toBe(false);
    expect(isValidVin('SHORT')).toBe(false);
  });
});

describe('decodeVin', () => {
  it('parses the NHTSA response', async () => {
    const { fetchImpl, urls } = fakeFetch({
      Results: [
        {
          Make: 'HONDA',
          Model: 'Accord',
          ModelYear: '2003',
          VehicleType: 'PASSENGER CAR',
          Manufacturer: 'HONDA OF AMERICA MFG., INC.',
          ErrorCode: '0',
        },
      ],
    });

    await expect(decodeVin(VIN, fetchImpl)).resolves.toEqual({
      vin: VIN,
      make: 'HONDA',
      model: 'Accord',
      modelYear: '2003',
      vehicleType: 'PASSENGER CAR',
      manufacturer: 'HONDA OF AMERICA MFG., INC.',
    });
    expect(urls).toEqual([
      `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${VIN}?format=json`,
    ]);
  });

  it('rejects an invalid VIN without any request', async () => {
    const fetchImpl = vi.fn<LookupFetch>();
    await expect(decodeVin('1HGCM82633A00435I', fetchImpl)).rejects.toMatchObject({
      name: 'ProductLookupError',
      code: 'invalid-vin',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('throws a typed error for an NHTSA ErrorCode response', async () => {
    const { fetchImpl } = fakeFetch({
      Results: [{ ErrorCode: '1', ErrorText: 'VIN must be 17 characters' }],
    });
    await expect(decodeVin(VIN, fetchImpl)).rejects.toMatchObject({
      code: 'vin-error-code',
      message: 'VIN must be 17 characters',
    });
  });

  it('throws a typed error when NHTSA returns no results', async () => {
    const { fetchImpl } = fakeFetch({ Results: [] });
    await expect(decodeVin(VIN, fetchImpl)).rejects.toBeInstanceOf(ProductLookupError);
  });

  it('throws a typed error on HTTP failure', async () => {
    const { fetchImpl } = fakeFetch({ error: 'nope' }, 503);
    await expect(decodeVin(VIN, fetchImpl)).rejects.toMatchObject({ code: 'http' });
  });
});

describe('lookupBarcode', () => {
  it('returns name and brand for a known product', async () => {
    const { fetchImpl, urls } = fakeFetch({
      status: 1,
      product: { product_name: 'Crunchy Granola', brands: 'Acme Foods, Other' },
    });

    await expect(lookupBarcode(' 0123456789012 ', fetchImpl)).resolves.toEqual({
      barcode: '0123456789012',
      name: 'Crunchy Granola',
      brand: 'Acme Foods',
    });
    expect(urls).toEqual(['https://world.openfoodfacts.org/api/v2/product/0123456789012.json']);
  });

  it('tolerates a 404', async () => {
    const { fetchImpl } = fakeFetch({}, 404);
    await expect(lookupBarcode('0000000000000', fetchImpl)).resolves.toEqual({
      barcode: '0000000000000',
    });
  });

  it('tolerates an unknown product (status 0)', async () => {
    const { fetchImpl } = fakeFetch({ status: 0, status_verbose: 'product not found' });
    await expect(lookupBarcode('0000000000000', fetchImpl)).resolves.toEqual({
      barcode: '0000000000000',
    });
  });

  it('rejects an empty barcode without any request', async () => {
    const fetchImpl = vi.fn<LookupFetch>();
    await expect(lookupBarcode('   ', fetchImpl)).rejects.toMatchObject({
      code: 'invalid-barcode',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('throws a typed error on a server failure', async () => {
    const { fetchImpl } = fakeFetch({}, 500);
    await expect(lookupBarcode('0123456789012', fetchImpl)).rejects.toMatchObject({
      code: 'http',
    });
  });
});
