/**
 * Cell fill in a pipe table. GFM has no syntax for it, so a `<span>` with a
 * background around the whole cell is the fill of the cell. Since 1.47.0.
 */
import { isValidHexColor, toHexColor } from '../../schema/utils/color';

/** Writes the fill of a pipe-table cell around (or after) its content. */
export type CellBackgroundWrapper = (content: string, background: string) => string;

/** Default wrapper: `<span style="background-color: #fde2e1">…</span>`. */
export const spanCellBackgroundWrapper: CellBackgroundWrapper = (content, background) =>
  `<span style="background-color: ${background}">${content}</span>`;

/** Any CSS color the schema knows → `#rrggbb`; anything else is no fill. */
export function parseCellBackground(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = toHexColor(value);
  return isValidHexColor(hex) ? hex : null;
}

interface InlineNode {
  type: string;
  value?: string;
}

const SPAN_OPEN_RE = /^<span\s+style=(["'])(.*?)\1\s*>$/i;
const SPAN_CLOSE_RE = /^<\/span\s*>$/i;
const BACKGROUND_RE = /^\s*background(?:-color)?\s*:\s*(.+?)\s*$/i;

/**
 * `<span style="background-color: …">` around everything in the cell → the fill and
 * the content without it. Other properties of the span stay on the text. A span
 * around a part of the cell is a text background, `null` here.
 */
export function takeCellBackground<T extends InlineNode>(
  children: readonly T[],
): { background: string; children: T[] } | null {
  const first = children[0];
  const last = children[children.length - 1];
  if (children.length < 2 || first?.type !== 'html' || last?.type !== 'html') return null;
  const open = SPAN_OPEN_RE.exec((first.value ?? '').trim());
  if (!open || !SPAN_CLOSE_RE.test((last.value ?? '').trim())) return null;

  // The first span must be closed by the last tag, not somewhere in between.
  let depth = 0;
  for (let i = 0; i < children.length - 1; i++) {
    const child = children[i]!;
    if (child.type !== 'html') continue;
    const tag = (child.value ?? '').trim();
    if (/^<span\b/i.test(tag)) depth++;
    else if (SPAN_CLOSE_RE.test(tag)) depth--;
    if (depth === 0) return null;
  }

  let background: string | null = null;
  const rest: string[] = [];
  for (const declaration of open[2]!.split(';')) {
    if (declaration.trim() === '') continue;
    const value = BACKGROUND_RE.exec(declaration)?.[1];
    if (value === undefined) {
      rest.push(declaration.trim().replace(/"/g, "'"));
      continue;
    }
    background = parseCellBackground(value) ?? background;
  }
  if (background === null) return null;

  const inner = children.slice(1, -1);
  if (rest.length === 0) return { background, children: inner };
  return {
    background,
    children: [{ ...first, value: `<span style="${rest.join('; ')}">` }, ...inner, last],
  };
}
