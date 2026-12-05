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

/** The first place where a formula fails `formulaFormat.validate`. */
export interface LatexError {
  /**
   * - `empty` — no formula, only whitespace;
   * - `backslash` — a lone `\` at the end;
   * - `command` — `\` with a character that is not a command (`\1`, `\@`);
   * - `close` — a `}` or `]` with nothing open;
   * - `open` — a `{` or `[` that is never closed.
   */
  reason: 'empty' | 'backslash' | 'command' | 'close' | 'open';
  /** Offset in the value given to `findLatexError`. */
  at: number;
  /** Characters of the place, at least one (`empty` — the whole value, may be 0). */
  length: number;
}

/**
 * Basic LaTeX validation patterns
 *
 * Checks for:
 * - Valid command structure: `\word` or a one-character command; not a lone backslash
 * - Balanced braces and brackets; escaped ones (`\{`, `\]`) are not counted
 *
 * Of an open brace, the place is the last one never closed: in `{{{}` it is the second `{`.
 */
export function findLatexError(value: string): LatexError | null {
  if (!value || value.trim().length === 0) {
    return { reason: 'empty', at: 0, length: value ? value.length : 0 };
  }

  const braces: number[] = [];
  const brackets: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') {
      const next = value[i + 1];
      if (next === undefined) return { reason: 'backslash', at: i, length: 1 };
      if (isLetter(next)) {
        while (isLetter(value[i + 1])) i++;
      } else if (CONTROL_SYMBOLS.has(next) || /\s/.test(next)) {
        i++;
      } else {
        return { reason: 'command', at: i, length: 2 };
      }
      continue;
    }
    if (char === '{') braces.push(i);
    if (char === '[') brackets.push(i);
    if (char === '}' && braces.pop() === undefined) return { reason: 'close', at: i, length: 1 };
    if (char === ']' && brackets.pop() === undefined) return { reason: 'close', at: i, length: 1 };
  }
  const open = Math.max(braces[braces.length - 1] ?? -1, brackets[brackets.length - 1] ?? -1);
  return open >= 0 ? { reason: 'open', at: open, length: 1 } : null;
}

function isValidLatex(value: string): boolean {
  return findLatexError(value) === null;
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
