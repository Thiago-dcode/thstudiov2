jest.mock('@repo/backend-lib/services/payment-service/stripe', () => ({ stripe: {}, stripeWebhookSecret: '' }));
jest.mock('@repo/backend-lib/services/payment-service/paypal', () => ({ paypal: {} }));
jest.mock('@repo/common-lib/config/utils', () => ({
  getConfigValue: () => ({ url: 'https://a11studio.test', address: 'Street 1', social: {} }),
}));

import * as fs from 'node:fs';
import * as path from 'node:path';
import { FactoryViewService } from '@repo/backend-lib/services/view-service';
import { REDIRECT_TO_TARGETS } from '@repo/common-lib/constants/redirect-to';
import { localePathPrefix } from 'src/common/mails/locale-prefix';
import { viewPath } from 'src/common/utils';
import {
  COMPLETE_ACCOUNT_INVITATION_BENEFIT_COUNT,
  CompleteAccountInvitationMail,
  completeAccountInvitationCtaUrl,
} from './complete-account-invitation.mail';

const I18N_DIR = path.join(__dirname, '..', '..', '..', '..', 'i18n');
const LANGS = ['EN', 'ES', 'PT'] as const;
const FILE = 'complete-account-invitation-email';

const readJson = (lang: string, file: string) =>
  JSON.parse(fs.readFileSync(path.join(I18N_DIR, lang, `${file}.json`), 'utf8'));

/** Flattened key paths (arrays by index), e.g. `STEP_1.SUBJECT`, `BENEFITS.0`. */
const keysOf = (value: unknown, prefix = ''): string[] =>
  value !== null && typeof value === 'object'
    ? Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k))
    : [prefix];

/** A stand-in for nestjs-i18n over the real JSON files: `<file>.<path>` in `lang`. Records misses. */
const missing: string[] = [];
const i18n = {
  translate: (key: string, { lang = 'EN' }: { lang?: string } = {}) => {
    const [file, ...rest] = key.split('.');
    let node: any;
    try {
      node = readJson(lang, file);
    } catch {
      missing.push(`${lang}:${key}`);
      return key;
    }
    for (const part of rest) node = node?.[part];
    if (typeof node !== 'string') {
      missing.push(`${lang}:${key}`);
      return key;
    }
    return node;
  },
};

const viewService = FactoryViewService.createViewService('ejs', {
  basePath: viewPath(''),
  globals: {
    emailsPath: viewPath('emails'),
    appName: 'A11STUDIO',
    beautyUrl: 'a11studio.test',
    appUrl: 'https://a11studio.test',
    env: 'test',
  },
});

const UNSUB = 'https://a11studio.test/email-preferences/unsubscribe?token=tok';
const preferences = (canSend: boolean, unsuscribeUrl = UNSUB) => ({
  getDeliveryStatus: jest.fn().mockResolvedValue({ canSend, unsuscribeUrl }),
});

const build = (prefs = preferences(true)) =>
  new CompleteAccountInvitationMail(viewService, prefs as never, i18n as never);

const render = async (
  step: 1 | 2 | 3,
  lang: (typeof LANGS)[number] = 'EN',
  { name = 'Ana Ruiz' as string | null, prefs = preferences(true) } = {},
) => {
  const mail = build(prefs).setData(
    { email: 'ana@example.com', name, step, ctaUrl: completeAccountInvitationCtaUrl(lang, step) },
    lang,
  );
  const envelope = await mail.envelope();
  const content = await mail.content();
  return { mail, envelope, content, html: content.html ?? '' };
};

const decode = (html: string) =>
  html.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&#34;|&quot;/g, '"');

describe('CompleteAccountInvitationMail', () => {
  beforeEach(() => {
    missing.length = 0;
  });

  describe('i18n files', () => {
    it('AC-11: EN, ES and PT have identical key sets', () => {
      const [en, es, pt] = LANGS.map((lang) => keysOf(readJson(lang, FILE)).sort());
      expect(es).toEqual(en);
      expect(pt).toEqual(en);
    });

    it.each(LANGS)('AC-11: %s has 3 BENEFITS and SUBJECT/TITLE/INTRO for every step', (lang) => {
      const json = readJson(lang, FILE);
      expect(Array.isArray(json.BENEFITS)).toBe(true);
      expect(json.BENEFITS).toHaveLength(3);
      expect(COMPLETE_ACCOUNT_INVITATION_BENEFIT_COUNT).toBe(3);
      for (const step of ['STEP_1', 'STEP_2', 'STEP_3']) {
        for (const key of ['SUBJECT', 'TITLE', 'INTRO']) {
          expect(typeof json[step][key]).toBe('string');
          expect(json[step][key].length).toBeGreaterThan(0);
        }
      }
      for (const key of ['HI', 'BENEFITS_TITLE', 'CTA_TEXT', 'CTA_BUTTON', 'NOT_NOW', 'LAST_NOTE']) {
        expect(typeof json[key]).toBe('string');
      }
    });

    it.each(LANGS)('AC-11: %s copy has no exclamation marks (brand voice)', (lang) => {
      const strings = keysOf(readJson(lang, FILE)).map((k) =>
        k.split('.').reduce((n: any, p) => n[p], readJson(lang, FILE)),
      );
      for (const s of strings) expect(s).not.toMatch(/[!¡]/);
    });
  });

  describe('variants', () => {
    it.each(LANGS)('AC-11: %s subject, title and intro differ per step; benefits and CTA are shared', async (lang) => {
      const json = readJson(lang, FILE);
      const renders = await Promise.all(([1, 2, 3] as const).map((step) => render(step, lang)));

      const subjects = renders.map((r) => r.envelope.subject);
      expect(new Set(subjects).size).toBe(3);
      renders.forEach((r, i) => {
        const html = decode(r.html);
        const stepJson = json[`STEP_${i + 1}`];
        expect(r.envelope.subject).toBe(stepJson.SUBJECT);
        expect(html).toContain(stepJson.TITLE);
        expect(html).toContain(stepJson.INTRO);
        for (const benefit of json.BENEFITS) expect(html).toContain(benefit);
        expect(html).toContain(json.CTA_BUTTON);
        expect(html).toContain(json.CTA_TEXT);
      });
      expect(missing).toEqual([]);
    });

    it.each(LANGS)('AC-11: %s step 3 renders LAST_NOTE, steps 1 and 2 render NOT_NOW', async (lang) => {
      const json = readJson(lang, FILE);
      for (const step of [1, 2] as const) {
        const html = decode((await render(step, lang)).html);
        expect(html).toContain(json.NOT_NOW);
        expect(html).not.toContain(json.LAST_NOTE);
      }
      const final = decode((await render(3, lang)).html);
      expect(final).toContain(json.LAST_NOTE);
      expect(final).not.toContain(json.NOT_NOW);
    });

    it('AC-11: the subject never carries the name', async () => {
      for (const step of [1, 2, 3] as const) {
        const { envelope } = await render(step, 'EN', { name: 'Zelda Quixote' });
        expect(envelope.subject).not.toContain('Zelda');
      }
    });

    it('AC-11: greets by mailGreetingName (the name), else nameless; never a username', async () => {
      const named = await render(1, 'EN', { name: '  Zelda Quixote ' });
      expect(named.html).toContain('Zelda Quixote');

      const nameless = await render(1, 'EN', { name: null });
      expect(nameless.html).not.toContain('Zelda');
      expect(nameless.html).not.toMatch(/artistk3x9/);
      // The HI label is still there.
      expect(nameless.html).toContain(readJson('EN', FILE).HI);
    });
  });

  describe('NOTIFICATION email type', () => {
    it('AC-11: checks the NOTIFICATION preference for the recipient', async () => {
      const prefs = preferences(true);
      await render(1, 'EN', { prefs });
      expect(prefs.getDeliveryStatus).toHaveBeenCalledWith('ana@example.com', 'NOTIFICATION');
    });

    it('AC-11: notifications = false (canSend false) renders nothing', async () => {
      const { content } = await render(1, 'EN', { prefs: preferences(false) });
      expect(content).toEqual({});
    });

    it('AC-11: a preferences token adds the footer unsubscribe link and List-Unsubscribe headers', async () => {
      const { content, html } = await render(2, 'EN');
      expect(decode(html)).toContain(UNSUB);
      expect(content.headers).toEqual({
        'List-Unsubscribe': `<${UNSUB}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      });
    });
  });

  describe('footer', () => {
    it.each([
      ['EN', 'Legal notice'],
      ['ES', 'Aviso legal'],
      ['PT', 'Aviso legal'],
    ] as const)('%s footer links the legal notice and never prints a postal address', async (lang, label) => {
      const html = decode((await render(1, lang)).html);
      expect(html).toContain('href="https://a11studio.test/legal/notice"');
      expect(html).toContain(label);
      // The mocked config still carries an address: the footer must ignore it.
      expect(html).not.toContain('Street 1');
    });
  });

  describe('CTA', () => {
    it('AC-12: REDIRECT_TO_TARGETS maps create-portfolio to atelier/portfolios/create', () => {
      expect(REDIRECT_TO_TARGETS['create-portfolio']).toBe('atelier/portfolios/create');
    });

    it.each([
      ['EN', 'https://a11studio.test/auth/login?redirectTo=create-portfolio&utm_source=a11studio&utm_medium=email&utm_campaign=first_portfolio_invitation&utm_content=step_1'],
      ['ES', 'https://a11studio.test/es/auth/login?redirectTo=create-portfolio&utm_source=a11studio&utm_medium=email&utm_campaign=first_portfolio_invitation&utm_content=step_1'],
      ['PT', 'https://a11studio.test/pt/auth/login?redirectTo=create-portfolio&utm_source=a11studio&utm_medium=email&utm_campaign=first_portfolio_invitation&utm_content=step_1'],
    ])('AC-12: %s CTA url is the localized login with redirectTo=create-portfolio and UTM tags', (lang, url) => {
      expect(completeAccountInvitationCtaUrl(lang, 1)).toBe(url);
    });

    it.each([1, 2, 3] as const)('CTA url carries the fixed UTM tags and utm_content=step_%s', (step) => {
      const params = new URL(completeAccountInvitationCtaUrl('ES', step)).searchParams;
      expect(params.get('redirectTo')).toBe('create-portfolio');
      expect(params.get('utm_source')).toBe('a11studio');
      expect(params.get('utm_medium')).toBe('email');
      expect(params.get('utm_campaign')).toBe('first_portfolio_invitation');
      expect(params.get('utm_content')).toBe(`step_${step}`);
      // Only these five params: nothing user-identifying ever goes to GA.
      expect([...params.keys()].sort()).toEqual(
        ['redirectTo', 'utm_campaign', 'utm_content', 'utm_medium', 'utm_source'],
      );
    });

    it('AC-12: localePathPrefix is empty for EN/unknown, /es and /pt otherwise', () => {
      expect(localePathPrefix('EN')).toBe('');
      expect(localePathPrefix(undefined)).toBe('');
      expect(localePathPrefix('FR')).toBe('');
      expect(localePathPrefix('ES')).toBe('/es');
      expect(localePathPrefix('PT')).toBe('/pt');
    });

    it.each(LANGS)('AC-12: %s button href uses the CTA url and no plain-text link fallback is rendered', async (lang) => {
      const url = completeAccountInvitationCtaUrl(lang, 1);
      const html = decode((await render(1, lang)).html);
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      expect(hrefs.filter((h) => h === url).length).toBe(1);
      // The copy-paste fallback was removed: the url is never printed as text.
      expect(html).not.toContain(`>${url}<`);
    });
  });
});
