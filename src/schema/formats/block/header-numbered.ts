import type { Format } from '../../Format';

/**
 * Heading number opt-in / opt-out.
 *
 * Delta: { insert: "\n", attributes: { header: 1, "header-numbered": true } }
 *
 * The digits are not stored. `true` numbers this heading; `false` keeps it
 * out of a level that `scrider-metadata.numberedHeaders` would otherwise number.
 * Both values are kept: `false` is an exception, not “absent”.
 *
 * HTML: `data-header-numbered="true|false"` on `h1`–`h6`, no number text.
 * Markdown: `{header-numbered="true|false"}` after the heading text.
 */
export const headerNumberedFormat: Format<boolean> = {
  name: 'header-numbered',
  scope: 'block',

  validate(value: boolean): boolean {
    return value === true || value === false;
  },
};
