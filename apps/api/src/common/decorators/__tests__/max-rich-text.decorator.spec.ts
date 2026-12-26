import 'reflect-metadata';
import {
  ABOUT_PAGE_DESCRIPTION_MAX_CHARS,
  DESCRIPTION_MAX_CHARS,
  DESCRIPTION_MAX_LINES,
} from '@repo/common-lib/constants/validation';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateAboutPageRequest } from 'src/v1/modules/about-page/requests/create-about-page.request';
import { CreateCollectionRequest } from 'src/v1/modules/collections/requests/create-collection.request';
import { UpdateCollectionRequest } from 'src/v1/modules/collections/requests/update-collection.request';
import { CreatePortfolioRequest } from 'src/v1/modules/portfolios/requests/create-portfolio.request';
import { UpdatePortfolioRequest } from 'src/v1/modules/portfolios/requests/update-portfolio.request';
import { CreateServiceRequest } from 'src/v1/modules/services/requests/create-service.request';
import { UpdateServiceRequest } from 'src/v1/modules/services/requests/update-service.request';
import { UpdateAboutPageRequest } from 'src/v1/modules/about-page/requests/update-about-page.request';

type Request = new () => object;

const REQUESTS: Array<[string, Request, number]> = [
  ['CreatePortfolioRequest', CreatePortfolioRequest, DESCRIPTION_MAX_CHARS],
  ['UpdatePortfolioRequest', UpdatePortfolioRequest, DESCRIPTION_MAX_CHARS],
  ['CreateCollectionRequest', CreateCollectionRequest, DESCRIPTION_MAX_CHARS],
  ['UpdateCollectionRequest', UpdateCollectionRequest, DESCRIPTION_MAX_CHARS],
  ['CreateServiceRequest', CreateServiceRequest, DESCRIPTION_MAX_CHARS],
  ['UpdateServiceRequest', UpdateServiceRequest, DESCRIPTION_MAX_CHARS],
  ['CreateAboutPageRequest', CreateAboutPageRequest, ABOUT_PAGE_DESCRIPTION_MAX_CHARS],
  ['UpdateAboutPageRequest', UpdateAboutPageRequest, ABOUT_PAGE_DESCRIPTION_MAX_CHARS],
];

/** Only the description's own errors: the other required fields are not under test. */
const descriptionErrors = (RequestClass: Request, description: string) =>
  validateSync(plainToInstance(RequestClass, { description }))
    .filter((e) => e.property === 'description')
    .flatMap((e) => Object.keys(e.constraints ?? {}));

const paragraphs = (n: number) => Array.from({ length: n }, () => '<p>d</p>').join('');

for (const [name, RequestClass, maxChars] of REQUESTS) {
  describe(`${name} description limits`, () => {
    it('accepts exactly the character limit, rejects one more', () => {
      expect(descriptionErrors(RequestClass, `<p>${'a'.repeat(maxChars)}</p>`)).not.toContain('maxRichText');
      expect(descriptionErrors(RequestClass, `<p>${'a'.repeat(maxChars + 1)}</p>`)).toContain('maxRichText');
    });

    it('accepts exactly the line limit, rejects one more (empty lines and bullets count)', () => {
      expect(descriptionErrors(RequestClass, paragraphs(DESCRIPTION_MAX_LINES))).not.toContain('maxRichText');
      expect(descriptionErrors(RequestClass, paragraphs(DESCRIPTION_MAX_LINES + 1))).toContain('maxRichText');
      const bullets = `<ul>${Array.from({ length: DESCRIPTION_MAX_LINES + 1 }, () => '<li><p>d</p></li>').join('')}</ul>`;
      expect(descriptionErrors(RequestClass, bullets)).toContain('maxRichText');
      expect(descriptionErrors(RequestClass, `<p>a</p>${'<p></p>'.repeat(DESCRIPTION_MAX_LINES)}`)).toContain(
        'maxRichText',
      );
    });

    it('measures the sanitized HTML: tags, attributes and scripts do not count as characters', () => {
      const text = 'a'.repeat(maxChars);
      expect(
        descriptionErrors(RequestClass, `<p onclick="x()"><strong>${text}</strong><script>bad()</script></p>`),
      ).not.toContain('maxRichText');
    });

    it('counts an entity as one character', () => {
      expect(descriptionErrors(RequestClass, `<p>${'&amp;'.repeat(maxChars)}</p>`)).not.toContain('maxRichText');
    });
  });
}
