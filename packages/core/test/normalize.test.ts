import { describe, expect, it } from 'vitest';
import {
  extractIdentifiers,
  normalizeBrand,
  normalizeGtin,
  normalizeModel,
  normalizeNdc,
  normalizeText,
  normalizeVin,
  tokenize,
} from '../src';

describe('normalizeGtin', () => {
  it('converges UPC-A, EAN-13 and GTIN-14 encodings of the same product', () => {
    const upcA = normalizeGtin('012345678905');
    const ean13 = normalizeGtin('0012345678905');
    const gtin14 = normalizeGtin('00012345678905');
    expect(upcA).toBe('00012345678905');
    expect(ean13).toBe('00012345678905');
    expect(gtin14).toBe('00012345678905');
    expect(upcA).toBe(ean13);
    expect(ean13).toBe(gtin14);
  });

  it('keeps EAN-8 as eight digits instead of padding it', () => {
    expect(normalizeGtin('12345678')).toBe('12345678');
  });

  it('tolerates formatting separators', () => {
    expect(normalizeGtin('0 12345 678905')).toBe('00012345678905');
    expect(normalizeGtin('012345-678905')).toBe('00012345678905');
  });

  it('rejects unsupported lengths and non-digits', () => {
    expect(normalizeGtin('123456789')).toBeNull();
    expect(normalizeGtin('12345678901')).toBeNull();
    expect(normalizeGtin('01234abc905')).toBeNull();
    expect(normalizeGtin('')).toBeNull();
  });
});

describe('normalizeVin', () => {
  it('uppercases and strips surrounding whitespace', () => {
    expect(normalizeVin('  1hgcm82633a004352  ')).toBe('1HGCM82633A004352');
  });

  it('rejects wrong lengths and forbidden letters', () => {
    expect(normalizeVin('1HGCM82633A00435')).toBeNull();
    expect(normalizeVin('1HGCM82633A0043521')).toBeNull();
    expect(normalizeVin('1HGCM82633A00435I')).toBeNull();
    expect(normalizeVin('1HGCM82633A00435O')).toBeNull();
    expect(normalizeVin('1HGCM82633A00435Q')).toBeNull();
  });
});

describe('normalizeNdc', () => {
  it('converts every hyphenated 10-digit form to 11 digits (5-4-2)', () => {
    expect(normalizeNdc('1234-5678-90')).toBe('01234567890');
    expect(normalizeNdc('12345-678-90')).toBe('12345067890');
    expect(normalizeNdc('12345-6789-0')).toBe('12345678900');
  });

  it('passes 11-digit values through', () => {
    expect(normalizeNdc('12345-6789-01')).toBe('12345678901');
    expect(normalizeNdc('12345678901')).toBe('12345678901');
    expect(normalizeNdc('12345-6789-01')).toBe(normalizeNdc('12345678901'));
  });

  it('never guesses padding for an unhyphenated 10-digit value', () => {
    expect(normalizeNdc('1234567890')).toBe('1234567890');
  });

  it('rejects non-numeric characters and unknown shapes', () => {
    expect(normalizeNdc('1234/5678/90')).toBeNull();
    expect(normalizeNdc('1234-567-890')).toBeNull();
    expect(normalizeNdc('abc')).toBeNull();
  });
});

describe('text normalization', () => {
  it('lowercases, strips diacritics and collapses whitespace', () => {
    expect(normalizeText('  Café   CRÈME ')).toBe('cafe creme');
  });

  it('normalizes brand punctuation and unambiguous company suffixes', () => {
    expect(normalizeBrand('Acme, Inc.')).toBe('acme');
    expect(normalizeBrand('Acme Corporation')).toBe('acme');
    expect(normalizeBrand('Acme Inc LLC')).toBe('acme');
    expect(normalizeBrand('Inc')).toBe('inc');
    expect(normalizeBrand('Acme Labs')).toBe('acme labs');
    expect(normalizeBrand(undefined)).toBe('');
  });

  it('normalizes model casing and separators', () => {
    expect(normalizeModel(' yz - 400 ')).toBe('YZ-400');
    expect(normalizeModel('yz--400')).toBe('YZ-400');
    expect(normalizeModel('yz.400')).toBe('YZ.400');
    expect(normalizeModel(undefined)).toBe('');
  });

  it('tokenizes alphanumerics of length >= 2, deduplicated and stable', () => {
    expect(tokenize('Aspirin 81 mg tablets, aspirin!')).toEqual(['aspirin', '81', 'mg', 'tablets']);
  });
});

describe('extractIdentifiers', () => {
  it('extracts GTIN, hyphenated NDC and VIN with boundaries', () => {
    const identifiers = extractIdentifiers(
      'UPC 012345678905, NDC 12345-6789-01, VIN 1HGCM82633A004352, model YZ-400',
    );
    expect(identifiers).toEqual([
      { kind: 'gtin', value: '00012345678905', source: 'extracted' },
      { kind: 'ndc', value: '12345678901', source: 'extracted' },
      { kind: 'vin', value: '1HGCM82633A004352', source: 'extracted' },
    ]);
  });

  it('deduplicates by kind and value', () => {
    const identifiers = extractIdentifiers('012345678905 then 012345678905 again');
    expect(identifiers).toHaveLength(1);
    expect(identifiers[0]).toEqual({
      kind: 'gtin',
      value: '00012345678905',
      source: 'extracted',
    });
  });

  it('does not extract digit runs that are part of a longer number', () => {
    expect(extractIdentifiers('serial 12345678901234567')).toEqual([]);
  });

  it('does not extract all-digit 17-character runs as VINs', () => {
    expect(extractIdentifiers('order 12345678901234567')).toEqual([]);
  });

  it('does not extract model numbers', () => {
    expect(extractIdentifiers('model YZ-400')).toEqual([]);
  });
});
