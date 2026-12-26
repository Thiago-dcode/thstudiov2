import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { useContainer, validate, type ValidationError } from 'class-validator';
import { CreateAboutPageRequest } from '../create-about-page.request';
import { UpdateAboutPageRequest } from '../update-about-page.request';

/**
 * `user_id` carries async `ModelExist`/`IsUserAuth` constraints that hit the DB / request context.
 * Stub only those two constraint classes so `validate()` exercises the built-in rules (IsString,
 * IsNotEmpty) plus the `@SanitizeRichText` transform. Everything else — notably class-validator's
 * own `Validator`, which the top-level `validate()` resolves through this container — must keep
 * its default construction, or `validate()` would call the stub instead of validating.
 */
const PASSING_CONSTRAINT = { validate: async () => true, defaultMessage: () => '' };
const STUBBED_CONSTRAINTS = new Set(['ModelExistValidator', 'IsUserAuthValidator']);

beforeAll(() => {
  useContainer({
    get: (target: { name: string } & (new () => unknown)) =>
      STUBBED_CONSTRAINTS.has(target.name) ? PASSING_CONSTRAINT : new target(),
  });
});

type DescriptionRequest = new () => { description?: unknown };

const descriptionError = async (
  RequestClass: DescriptionRequest,
  body: Record<string, unknown>,
): Promise<ValidationError | undefined> => {
  const errors = await validate(plainToInstance(RequestClass, body));
  return errors.find((e) => e.property === 'description');
};

describe('CreateAboutPageRequest description', () => {
  const descriptionOf = (body: Record<string, unknown>) => plainToInstance(CreateAboutPageRequest, body).description;

  it('strips scripts, links and attributes', () => {
    expect(
      descriptionOf({
        description: '<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:x">there</a></p>',
      }),
    ).toBe('<p>Hi there</p>');
  });

  it('keeps the allowlisted formatting', () => {
    const html = '<p><strong>a</strong> <em>b</em> <s>c</s></p><ul><li><p>d</p></li></ul><ol><li>e</li></ol>';
    expect(descriptionOf({ description: html })).toBe(html);
  });

  it('persists mark and blockquote without attributes', () => {
    expect(descriptionOf({ description: '<p><mark style="x" onclick="y">a</mark></p>' })).toBe('<p><mark>a</mark></p>');
    expect(descriptionOf({ description: '<blockquote cite="x" style="y"><p>q</p></blockquote>' })).toBe(
      '<blockquote><p>q</p></blockquote>',
    );
  });

  it('empty and empty-after-sanitize become ""', () => {
    expect(descriptionOf({ description: '' })).toBe('');
    expect(descriptionOf({ description: '<p></p>' })).toBe('');
    expect(descriptionOf({ description: '<p><br></p>' })).toBe('');
  });

  it('a non-string passes through unchanged for @IsString() to reject', () => {
    expect(descriptionOf({ description: 42 })).toBe(42);
    expect(descriptionOf({ description: null })).toBeNull();
  });

  it('legacy plain text is stored as escaped paragraphs', () => {
    expect(descriptionOf({ description: 'Line one\nLine two' })).toBe('<p>Line one<br />Line two</p>');
    expect(descriptionOf({ description: 'Tom & Jerry\n\nline <3' })).toBe('<p>Tom &amp; Jerry</p><p>line &lt;3</p>');
  });

  it('@IsNotEmpty rejects a description that sanitizes to ""', async () => {
    expect(await descriptionError(CreateAboutPageRequest, { description: '<p><br></p>', user_id: 1 })).toBeDefined();
  });

  it('@IsNotEmpty accepts a valid rich description', async () => {
    expect(await descriptionError(CreateAboutPageRequest, { description: '<p>Hello</p>', user_id: 1 })).toBeUndefined();
  });

  it('rejects an absent description (required)', async () => {
    expect(await descriptionError(CreateAboutPageRequest, { user_id: 1 })).toBeDefined();
  });

  it('rejects a non-string description via @IsString()', async () => {
    expect(await descriptionError(CreateAboutPageRequest, { description: 42, user_id: 1 })).toBeDefined();
  });
});

describe('UpdateAboutPageRequest description (PartialType inherits the transform)', () => {
  const descriptionOf = (body: Record<string, unknown>) => plainToInstance(UpdateAboutPageRequest, body).description;

  it('inherits the sanitize transform on a present description', () => {
    expect(
      descriptionOf({
        description: '<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:x">there</a></p>',
      }),
    ).toBe('<p>Hi there</p>');
  });

  it('an absent description stays absent (no-op update allowed)', async () => {
    const instance = plainToInstance(UpdateAboutPageRequest, { title: 't' });
    expect(instance.description).toBeUndefined();
    expect(await descriptionError(UpdateAboutPageRequest, { title: 't' })).toBeUndefined();
  });

  it('empty-after-sanitize fails @IsNotEmpty', async () => {
    expect(await descriptionError(UpdateAboutPageRequest, { description: '<p><br></p>' })).toBeDefined();
  });

  it('a valid rich description passes', async () => {
    expect(await descriptionError(UpdateAboutPageRequest, { description: '<p>Hello</p>' })).toBeUndefined();
  });

  it('legacy plain text is stored as escaped paragraphs', () => {
    expect(descriptionOf({ description: 'Tom & Jerry\n\nline <3' })).toBe('<p>Tom &amp; Jerry</p><p>line &lt;3</p>');
  });
});
