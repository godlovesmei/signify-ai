import { describe, expect, it } from 'vitest';
import {
  getActiveWorkspaceNavItem,
  isWorkspaceNavActive,
  isWorkspaceRoute,
  MOBILE_OVERFLOW_NAV_ITEMS,
  MOBILE_PRIMARY_NAV_ITEMS,
  WORKSPACE_NAV_ICONS,
  WORKSPACE_NAV_ITEMS,
} from './workspaceNavConfig';

describe('workspaceNavConfig', () => {
  it('TC-026 matches active workspace routes including querystring input', () => {
    expect(isWorkspaceNavActive('/recognize', '/recognize')).toBe(true);
    expect(isWorkspaceNavActive('/recognize', '/en/recognize')).toBe(true);
    expect(isWorkspaceNavActive('/recognize', '/recognize?mode=words')).toBe(true);
    expect(isWorkspaceNavActive('/recognize', '/translate')).toBe(true);
    expect(isWorkspaceNavActive('/recognize', '/en/translate')).toBe(true);
    expect(isWorkspaceNavActive('/recognize', '/words')).toBe(true);
    expect(isWorkspaceNavActive('/recognize', '/en/words')).toBe(true);
    expect(isWorkspaceNavActive('/practice', '/practice')).toBe(true);
    expect(isWorkspaceNavActive('/history', '/history')).toBe(true);
    expect(isWorkspaceNavActive('/reference', '/reference')).toBe(true);
    expect(getActiveWorkspaceNavItem('/en/contributions/new')?.key).toBe('contributions');
    expect(getActiveWorkspaceNavItem('/en/contributions')?.key).toBe('collection');
    expect(getActiveWorkspaceNavItem('/contributions/example-id')?.key).toBe('collection');
    expect(isWorkspaceNavActive('/contributions', '/contributions/new')).toBe(false);
  });

  it('TC-026 returns false for non-workspace paths', () => {
    expect(isWorkspaceNavActive('/recognize', '/')).toBe(false);
    expect(isWorkspaceRoute('/auth/login')).toBe(false);
    expect(getActiveWorkspaceNavItem('/collect')).toBeNull();
  });

  it('TC-026 resolves the active nav item from a pathname', () => {
    expect(getActiveWorkspaceNavItem('/recognize')?.key).toBe('recognize');
    expect(getActiveWorkspaceNavItem('/translate')?.key).toBe('recognize');
    expect(getActiveWorkspaceNavItem('/translate/session/abc')?.key).toBe('recognize');
    expect(getActiveWorkspaceNavItem('/words')?.key).toBe('recognize');
    expect(getActiveWorkspaceNavItem('/practice')?.key).toBe('practice');
    expect(getActiveWorkspaceNavItem('/history')?.key).toBe('history');
    expect(getActiveWorkspaceNavItem('/reference')?.key).toBe('reference');
  });

  it('partitions mobile navigation into 4 primary and 3 overflow items with shared icons', () => {
    expect(MOBILE_PRIMARY_NAV_ITEMS.map((item) => item.key)).toEqual([
      'recognize',
      'practice',
      'reference',
      'contributions',
    ]);
    expect(MOBILE_OVERFLOW_NAV_ITEMS.map((item) => item.key)).toEqual([
      'collection',
      'history',
      'profile',
    ]);
    for (const item of WORKSPACE_NAV_ITEMS) {
      expect(WORKSPACE_NAV_ICONS[item.icon]).toBeDefined();
    }
  });
});
