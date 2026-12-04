import type { Format, FormatMatchResult } from '../../Format';
import type { DOMElement } from '../../../conversion/adapters/types';
import { escapeHtml } from '../../../conversion/html/config';

/**
 * Characters KaTeX takes after a backslash as a one-character command: `\\` (line break,
 * so `\\&` in `aligned` is fine), spacing (`\,` `\:` `\;` `\!` `\>`), escapes
 * (`\{` `\}` `\&` `\%` `\$` `\#` `\_`), `\|` and accents. Whitespace (`\ `) is checked apart.
 */
const CONTROL_SYMBOLS = new Set([...'\\{}[],;:!>|&%$#_^~\'"=.`/']);

const isLetter = (char: string | undefined): boolean => char !== undefined && /[a-zA-Z]/.test(char);

/**
 * Basic LaTeX validation patterns
 *
 * Checks for:
 * - Valid command structure: `\word` or a one-character command; not a lone backslash
 * - Balanced braces and brackets; escaped ones (`\{`, `\]`) are not counted
 */
function isValidLatex(value: string): boolean {
  // Empty string is not valid
  if (!value || value.trim().length === 0) {
    return false;
  }

  let braceCount = 0;
  let bracketCount = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') {
      const next = value[i + 1];
      if (next === undefined) return false;
      if (isLetter(next)) {
        while (isLetter(value[i + 1])) i++;
      } else if (CONTROL_SYMBOLS.has(next) || /\s/.test(next)) {
        i++;
      } else {
        return false;
      }
      continue;
    }
    if (char === '{') braceCount++;
    if (char === '}') braceCount--;
    if (char === '[') bracketCount++;
    if (char === ']') bracketCount--;
    // More closing than opening
    if (braceCount < 0 || bracketCount < 0) return false;
  }
  return braceCount === 0 && bracketCount === 0;
}

/**
 * Formula (LaTeX) embed format
 *
 * Delta: { insert: { formula: "E = mc^2" } }
 *
 * Value is LaTeX string
 */
export const formulaFormat: Format<string> = {
  name: 'formula',
  scope: 'embed',

  normalize(value: string): string {
    // Trim whitespace but preserve internal formatting
    return value.trim();
  },

  validate(value: string): boolean {
    if (typeof value !== 'string') {
      return false;
    }
    return isValidLatex(value);
  },

  render(value: string): string {
    const latex = typeof value === 'string' ? value : '';
    // `data-scrider-embed`: DomBridge counts this as 1 Δchar before KaTeX
    // replaces the text body (see DEFAULT_EMBED_RENDERERS.formula comment).
    return `<span class="formula" data-formula="${escapeHtml(latex)}" data-scrider-embed>${escapeHtml(latex)}</span>`;
  },

  match(element: DOMElement): FormatMatchResult<string> | null {
    if (element.tagName.toLowerCase() !== 'span') return null;
    const className = element.getAttribute('class') || '';
    if (!className.includes('formula')) return null;
    const formula = element.getAttribute('data-formula');
    if (!formula) return null;
    return { value: formula };
  },
};
