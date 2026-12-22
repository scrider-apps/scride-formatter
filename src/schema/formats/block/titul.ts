import type { Format } from '../../Format';

/**
 * Cover lines of a work: the title and the subtitle.
 *
 * Delta: { insert: "\n", attributes: { titul: true } }
 *        { insert: "\n", attributes: { subtitul: true } }
 *
 * A paragraph, not a heading. The look stays on the line (`size`, `font`,
 * `align`). GFM and LLM do not write the flag.
 *
 * HTML: `data-titul="true"` or `data-subtitul="true"` on the block.
 */
export const titulFormat: Format<boolean> = {
  name: 'titul',
  scope: 'block',

  validate(value: boolean): boolean {
    return value === true;
  },
};

export const subtitulFormat: Format<boolean> = {
  name: 'subtitul',
  scope: 'block',

  validate(value: boolean): boolean {
    return value === true;
  },
};
