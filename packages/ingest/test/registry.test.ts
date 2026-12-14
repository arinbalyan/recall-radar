import { describe, expect, it } from 'vitest';
import { SOURCE_IDS } from '@recallradar/core';
import { SOURCE_ADAPTERS, getAdapter } from '../src/registry';

describe('adapter registry', () => {
  it('exposes exactly the five MVP adapters', () => {
    expect(SOURCE_ADAPTERS.map((adapter) => adapter.id)).toEqual([...SOURCE_IDS]);
    for (const adapter of SOURCE_ADAPTERS) {
      expect(adapter.label.length).toBeGreaterThan(0);
      expect(adapter.endpoints.length).toBeGreaterThan(0);
      for (const endpoint of adapter.endpoints) {
        expect(endpoint).toMatch(/^https:\/\//);
      }
    }
  });

  it('looks adapters up by id', () => {
    expect(getAdapter('cpsc').id).toBe('cpsc');
    expect(getAdapter('uk-opss').id).toBe('uk-opss');
  });

  it('rejects an unknown source by name', () => {
    expect(() => getAdapter('not-a-source')).toThrow(/Unknown recall source: not-a-source/);
  });
});
