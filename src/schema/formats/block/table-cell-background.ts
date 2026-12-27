import type { Format } from '../../Format';
import { isValidHexColor, toHexColor } from '../../utils/color';

/**
 * Fill of a Simple Table cell. Since 1.47.0.
 *
 * Delta: { insert: "\n", attributes: { "table-cell-background": "#fde2e1" } }
 *
 * Hex only after normalization: the value goes into a `style` attribute as is.
 */
export const tableCellBackgroundFormat: Format<string> = {
  name: 'table-cell-background',
  scope: 'block',

  normalize(value: string): string {
    return toHexColor(value);
  },

  validate(value: string): boolean {
    return typeof value === 'string' && isValidHexColor(toHexColor(value));
  },
};
