import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { CreatePortfolioRequest } from '../create-portfolio.request';
import { UpdatePortfolioRequest } from '../update-portfolio.request';

type DescriptionRequest = new () => { description?: unknown };

const REQUESTS: Array<[string, DescriptionRequest]> = [
  ['CreatePortfolioRequest', CreatePortfolioRequest],
  ['UpdatePortfolioRequest', UpdatePortfolioRequest],
];

/** Same transform the global ValidationPipe applies (`transform: true`); validators are not needed here. */
for (const [name, RequestClass] of REQUESTS) describe(`${name} description`, () => {
  const descriptionOf = (body: Record<string, unknown>) => plainToInstance(RequestClass, body).description;

  it('AC-7: strips scripts, links and attributes', () => {
    expect(
      descriptionOf({
        description: '<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:x">there</a></p>',
      }),
    ).toBe('<p>Hi there</p>');
  });

  it('AC-7: keeps the allowlisted formatting', () => {
    const html = '<p><strong>a</strong> <em>b</em> <s>c</s></p><ul><li><p>d</p></li></ul><ol><li>e</li></ol>';
    expect(descriptionOf({ description: html })).toBe(html);
  });

  it('AC-27: persists mark without attributes', () => {
    expect(descriptionOf({ description: '<p><mark style="x" onclick="y">a</mark></p>' })).toBe('<p><mark>a</mark></p>');
    expect(descriptionOf({ description: '<p><mark data-color="#f00">a</mark> b</p>' })).toBe('<p><mark>a</mark> b</p>');
  });

  it('AC-31: persists blockquote without attributes', () => {
    expect(descriptionOf({ description: '<blockquote cite="x" style="y"><p>q</p></blockquote>' })).toBe(
      '<blockquote><p>q</p></blockquote>',
    );
    // A description that opens with a quote is HTML, not legacy text: it must not be escaped.
    expect(descriptionOf({ description: '<blockquote><p>q &amp; a</p></blockquote><p>b</p>' })).toBe(
      '<blockquote><p>q &amp; a</p></blockquote><p>b</p>',
    );
  });

  it('AC-8: empty and empty-after-sanitize become ""', () => {
    expect(descriptionOf({ description: '' })).toBe('');
    expect(descriptionOf({ description: '<p></p>' })).toBe('');
    expect(descriptionOf({ description: '<p><br></p>' })).toBe('');
  });

  it('AC-8: an absent description stays absent', () => {
    const instance = plainToInstance(RequestClass, { title: 't' });
    expect(instance.description).toBeUndefined();
  });

  it('AC-8: a non-string passes through unchanged for @IsString() to reject', () => {
    expect(descriptionOf({ description: 42 })).toBe(42);
    expect(descriptionOf({ description: null })).toBeNull();
  });

  it('AC-9: legacy plain text is stored as escaped paragraphs', () => {
    expect(descriptionOf({ description: 'Line one\nLine two' })).toBe('<p>Line one<br />Line two</p>');
    expect(descriptionOf({ description: 'Tom & Jerry\n\nline <3' })).toBe('<p>Tom &amp; Jerry</p><p>line &lt;3</p>');
  });
});
