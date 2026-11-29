import {
  PAGE_CATEGORIES,
  PAGE_CATEGORY_BY_SEGMENT,
} from '../../constants/page-category';
import { classifyPageCategory } from '../page-category';
import { isReservedUsername } from '../username';

const LOCALES = ['en', 'es', 'pt'] as const;
const classify = (pathname: string) => classifyPageCategory(pathname, LOCALES);

describe('classifyPageCategory (AC-16)', () => {
  it.each([
    ['/', 'marketing'],
    ['', 'marketing'],
    ['/auth/login', 'auth'],
    ['/auth', 'auth'],
    ['/get-started/step-1', 'onboarding'],
    ['/atelier', 'app'],
    ['/atelier/portfolios/edit/my-work', 'app'],
    ['/legal/privacy', 'legal'],
    ['/artists', 'directory'],
    ['/portfolios', 'directory'],
    ['/about', 'marketing'],
    ['/faqs', 'marketing'],
    ['/for/photographers', 'marketing'],
    ['/support', 'marketing'],
    ['/wait-list/validate', 'marketing'],
  ])('AC-16: %s -> %s', (pathname, expected) => {
    expect(classify(pathname)).toBe(expected);
  });

  it('AC-16: a non-reserved username-shaped first segment is an artist_page', () => {
    expect(classify('/jane')).toBe('artist_page');
    expect(classify('/jane/portfolios/my-work')).toBe('artist_page');
  });

  it('AC-16: usernames are case-insensitive, and so are the mapped segments', () => {
    expect(classify('/JaneDoe')).toBe('artist_page');
    expect(classify('/ATELIER/x')).toBe('app');
    expect(classify('/Auth/login')).toBe('auth');
  });

  it.each(['/en', '/es', '/pt', '/ES', '/Pt/'])('AC-16: the bare locale prefix %s is the home page', (pathname) => {
    expect(classify(pathname)).toBe('marketing');
  });

  it.each([
    ['/es/atelier', 'app'],
    ['/pt/atelier/settings', 'app'],
    ['/en/auth/login', 'auth'],
    ['/es/legal/terms', 'legal'],
    ['/pt/jane', 'artist_page'],
    ['/es/artists', 'directory'],
  ])('AC-16: locale prefix is ignored: %s -> %s', (pathname, expected) => {
    expect(classify(pathname)).toBe(expected);
  });

  it('AC-16: only ONE leading locale segment is stripped', () => {
    // "/es/es": the first "es" is stripped, the remaining 2-char "es" is not username-shaped.
    expect(classify('/es/es')).toBe('other');
  });

  it('AC-16: a reserved but unmapped segment is other', () => {
    expect(isReservedUsername('api')).toBe(true);
    expect(classify('/api')).toBe('other');
    expect(classify('/api/v1/x')).toBe('other');
  });

  it('AC-16: a segment that cannot be a username is other (too short)', () => {
    expect(classify('/ab')).toBe('other');
  });

  it('AC-16: query strings and hashes never leak into the first segment', () => {
    expect(classify('/atelier?x=1')).toBe('app');
    expect(classify('/?utm_source=a')).toBe('marketing');
    expect(classify('/auth#top')).toBe('auth');
  });

  it('AC-16: inherited object keys never throw and always give an allowed category', () => {
    for (const path of ['/constructor', '/toString', '/__proto__', '/hasOwnProperty']) {
      expect(PAGE_CATEGORIES).toContain(classify(path));
    }
  });

  it('AC-16: every result is one of the allowed categories', () => {
    for (const path of ['/', '/x', '/jane', '/atelier', '/es', '/api', '/zzzzzz/yy']) {
      expect(PAGE_CATEGORIES).toContain(classify(path));
    }
  });
});

describe('PAGE_CATEGORY_BY_SEGMENT', () => {
  it('AC-16: every key is a reserved username, so a category can never shadow an artist', () => {
    for (const key of Object.keys(PAGE_CATEGORY_BY_SEGMENT)) {
      expect({ key, reserved: isReservedUsername(key) }).toEqual({ key, reserved: true });
    }
  });

  it('AC-16: every value is an allowed category', () => {
    for (const value of Object.values(PAGE_CATEGORY_BY_SEGMENT)) {
      expect(PAGE_CATEGORIES).toContain(value);
    }
  });

  it('AC-16: keys are lowercase (lookups lowercase the segment)', () => {
    for (const key of Object.keys(PAGE_CATEGORY_BY_SEGMENT)) {
      expect(key).toBe(key.toLowerCase());
    }
  });
});
