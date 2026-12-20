import {
  CACHE_KEY_ACTIVE_CATEGORIES,
  CACHE_KEY_ACTIVE_CATEGORIES_ADMIN,
} from '../cache';
import { JOURNAL_MAX_CATEGORIES, JOURNAL_MIN_CATEGORIES } from '../limits';

describe('journal category limits', () => {
  it('AC-1: a journal needs exactly 1 to 2 categories', () => {
    expect(JOURNAL_MIN_CATEGORIES).toBe(1);
    expect(JOURNAL_MAX_CATEGORIES).toBe(2);
  });

  it('AC-1: limits are positive integers and MIN <= MAX', () => {
    expect(Number.isInteger(JOURNAL_MIN_CATEGORIES)).toBe(true);
    expect(Number.isInteger(JOURNAL_MAX_CATEGORIES)).toBe(true);
    expect(JOURNAL_MIN_CATEGORIES).toBeGreaterThanOrEqual(1);
    expect(JOURNAL_MIN_CATEGORIES).toBeLessThanOrEqual(JOURNAL_MAX_CATEGORIES);
  });

  it('AC-6: the active categories cache keys are bumped to _v3', () => {
    expect(CACHE_KEY_ACTIVE_CATEGORIES).toBe('active_categories_v3');
    expect(CACHE_KEY_ACTIVE_CATEGORIES_ADMIN).toBe('active_categories_admin_v3');
  });
});
