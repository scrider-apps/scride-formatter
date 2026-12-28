import type { Op } from '@scrider/delta';
import { Delta, isInsert, isTextInsert } from '@scrider/delta';
import type { BlockContext, BlockHandler } from '../BlockHandler';
import type { Registry } from '../Registry';
import { normalizeDelta } from '../../conversion/sanitize';
import { spanCellBackgroundWrapper } from '../../conversion/markdown/table-cell-background';
import { serializeHeaderCell } from '../../conversion/markdown/table-header-markdown';
import type { DOMElement } from '../../conversion/adapters/types';
import { isElement } from '../../conversion/adapters/types';
import { escapeHtml } from '../../conversion/html/config';
import { fillTone, isValidHexColor, toHexColor } from '../utils/color';

/** Host wrapper marker for Extended Table block HTML (editor WYSIWYG parity). */
export const EXT_TABLE_HOST_ATTR = 'data-scrider-ext-table';
export const EXT_TABLE_HOST_CLASS = 'scrider-ext-table-host';

/**
 * Fill of a cell, next to its `background-color`. HTML is read by this mark only:
 * a bare `background-color` may be header shade or zebra, which are not cell data.
 * Since 1.46.0.
 */
export const CELL_BACKGROUND_ATTR = 'data-cell-background';

/** Tone of the fill (`light` / `dark`), for the text color on it. Output only. Since 1.47.0. */
export const CELL_TONE_ATTR = 'data-cell-tone';

/** Attributes of a filled cell; `background` is a normalized hex. */
export function cellBackgroundAttrs(background: string): string {
  return `${CELL_BACKGROUND_ATTR}="${background}" ${CELL_TONE_ATTR}="${fillTone(background)}"`;
}

/**
 * Grid color of a table, on `<table>`. The styles next to it carry the same color:
 * `border-color` and the variable the editor's cell borders read. Since 1.47.0.
 */
export const TABLE_BORDER_COLOR_ATTR = 'data-border-color';
export const TABLE_BORDER_COLOR_VAR = '--scrider-table-border-color';

/** `borderColor` of a table without visible lines, as Word's "no border". Since 1.48.0. */
export const TABLE_BORDER_NONE = 'transparent';

/**
 * Cell padding of a table, on `<table>`: four numbers in pt, top, right, bottom, left.
 * The variables next to it are the ones the editor's cells read. Since 1.49.0.
 */
export const TABLE_CELL_PADDING_ATTR = 'data-cell-padding';

/** `true` | `false` on `<table>`: {@link TableBlockData.repeatHeader}. Since 1.50.0. */
export const TABLE_REPEAT_HEADER_ATTR = 'data-repeat-header';

/** pt: top, right, bottom, left. */
export type TableCellPadding = [number, number, number, number];

/** Block-level float on extended table host (4.2.10). */
export type TableBlockFloat = 'left' | 'center' | 'right';

/** Block position when width is narrower than the line (margin-based, no float). */
export type TableBlockAlign = 'left' | 'center' | 'right' | 'justify';

const VALID_TABLE_BLOCK_FLOATS: TableBlockFloat[] = ['left', 'center', 'right'];
const VALID_TABLE_BLOCK_ALIGNS: TableBlockAlign[] = ['left', 'center', 'right', 'justify'];

// ============================================================================
// Types
// ============================================================================

/**
 * Column alignment options (GFM column-level subset).
 */
export type CellAlign = 'left' | 'center' | 'right';

/** Per-cell horizontal alignment (includes justify; not used in colAligns). */
export type CellHorizontalAlign = CellAlign | 'justify';

/** Per-cell vertical alignment (schema in 1.8.2; HTML round-trip in 1.8.4). */
export type CellVerticalAlign = 'top' | 'middle' | 'bottom';

const VALID_CELL_HORIZONTAL_ALIGNS: CellHorizontalAlign[] = [
  'left',
  'center',
  'right',
  'justify',
];
const VALID_CELL_VERTICAL_ALIGNS: CellVerticalAlign[] = ['top', 'middle', 'bottom'];

/**
 * Data for a single cell in an Extended Table.
 *
 * Every non-merged cell must have `ops` — a nested Delta (Op[]).
 * Empty cells use `{ ops: [{ insert: "\n" }] }`.
 */
export interface CellData {
  /** Nested Delta content (full rich-text) */
  ops: Op[];
  /** Number of columns this cell spans (default: 1) */
  colspan?: number;
  /** Number of rows this cell spans (default: 1) */
  rowspan?: number;
  /** Per-cell horizontal override (default: inherit column via colAligns). */
  align?: CellHorizontalAlign;
  /** Per-cell vertical alignment (HTML ingest/emit in formatter 1.8.4). */
  vAlign?: CellVerticalAlign;
  /** Fill of the cell, hex (`#365b85`). Omitted = the table's own look. Since 1.46.0. */
  background?: string;
}

/**
 * Extended Table block data.
 *
 * Stored in Delta as: `{ insert: { block: <TableBlockData> } }`
 *
 * All coordinates "r:c" within the grid MUST be present in `cells`.
 * - `CellData` — cell with content
 * - `null` — cell absorbed by neighbor's colspan/rowspan
 * - Missing key — INVALID (validate() rejects)
 */
export interface TableBlockData {
  /** Block type discriminator */
  type: 'table';
  /** Number of header rows (default: 0) */
  headerRows?: number;
  /** Column widths (percentages by default) */
  colWidths?: number[];
  /** Row heights in pixels (optional; auto when absent). */
  rowHeights?: number[];
  /** Block-level host width in px (4.2.7). colWidths[] stay in %. */
  width?: number;
  /** Block-level float on host wrapper (4.2.10). */
  float?: TableBlockFloat;
  /** Block position when width is set (margin-based, no float). */
  blockAlign?: TableBlockAlign;
  /**
   * Color of the grid, hex (`#c5ccd3`). Omitted = the document's own. Since 1.47.0.
   * `transparent` — no visible lines. Since 1.48.0.
   */
  borderColor?: string;
  /**
   * Padding of every cell in pt: top, right, bottom, left, as `TableFormat.cellPaddingPt`.
   * Omitted = the document's own. Since 1.49.0.
   */
  cellPaddingPt?: TableCellPadding;
  /**
   * Header rows come again on each following page. Omitted = the document's
   * `repeatTableHeader`; `false` turns it off for this table. Since 1.50.0.
   */
  repeatHeader?: boolean;
  /** Column alignments */
  colAligns?: (CellAlign | null)[];
  /** Cells indexed by "row:col" */
  cells: Record<string, CellData | null>;
}

// ============================================================================
// Validation Helpers
// ============================================================================

/** Pattern for cell key: "row:col" where row and col are non-negative integers */
const CELL_KEY_RE = /^(\d+):(\d+)$/;

/**
 * Parse cell key "r:c" into [row, col] or null if invalid.
 */
function parseCellKey(key: string): [number, number] | null {
  const match = CELL_KEY_RE.exec(key);
  if (!match) return null;
  return [parseInt(match[1]!, 10), parseInt(match[2]!, 10)];
}

/**
 * Determine grid dimensions from cell keys.
 * Returns [rows, cols] or null if no valid keys.
 */
function getGridDimensions(cells: Record<string, CellData | null>): [number, number] | null {
  let maxRow = -1;
  let maxCol = -1;

  for (const key of Object.keys(cells)) {
    const parsed = parseCellKey(key);
    if (!parsed) return null; // invalid key format
    const [r, c] = parsed;
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
  }

  if (maxRow < 0 || maxCol < 0) return null;
  return [maxRow + 1, maxCol + 1];
}

/** True when a cell rowspan spans from header rows into body (invalid for split thead/tbody). */
function rowspanCrossesHeaderBoundary(
  cells: Record<string, CellData | null>,
  headerRows: number,
): boolean {
  if (headerRows <= 0) return false;

  for (const [key, cell] of Object.entries(cells)) {
    if (cell === null) continue;
    const parsed = parseCellKey(key);
    if (!parsed) continue;
    const [row] = parsed;
    const rowspan = cell.rowspan ?? 1;
    if (row < headerRows && row + rowspan > headerRows) return true;
  }
  return false;
}

/** Hex only: the value goes into a `style` attribute as is. */
function isTableColor(value: unknown): value is string {
  return typeof value === 'string' && isValidHexColor(value);
}

/** Grid color as stored: hex or `transparent`; `null` when it is neither. */
function toGridColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.toLowerCase() === TABLE_BORDER_NONE) return TABLE_BORDER_NONE;
  return isTableColor(value) ? toHexColor(value) : null;
}

function isCellPadding(value: unknown): value is TableCellPadding {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((side) => typeof side === 'number' && Number.isFinite(side) && side >= 0)
  );
}

function parseCellPadding(value: string | null): TableCellPadding | null {
  if (!value) return null;
  const sides = value.trim().split(/\s+/).map(Number);
  return isCellPadding(sides) ? sides : null;
}

function cellPaddingStyle(padding: TableCellPadding): string {
  const [, right, , left] = padding;
  return [
    `--scrider-table-padding: ${padding.map((side) => `${side}pt`).join(' ')}`,
    `--scrider-table-padding-right: ${right}pt`,
    `--scrider-table-padding-left: ${left}pt`,
  ].join('; ');
}

/**
 * Validate that a CellData has valid ops (non-empty array).
 */
function isValidCellData(cell: CellData): boolean {
  if (
    typeof cell !== 'object' ||
    cell === null ||
    !Array.isArray(cell.ops) ||
    cell.ops.length === 0
  ) {
    return false;
  }
  if (cell.colspan !== undefined && (!Number.isInteger(cell.colspan) || cell.colspan < 1)) {
    return false;
  }
  if (cell.rowspan !== undefined && (!Number.isInteger(cell.rowspan) || cell.rowspan < 1)) {
    return false;
  }
  if (cell.align !== undefined && !VALID_CELL_HORIZONTAL_ALIGNS.includes(cell.align)) {
    return false;
  }
  if (cell.vAlign !== undefined && !VALID_CELL_VERTICAL_ALIGNS.includes(cell.vAlign)) {
    return false;
  }
  if (cell.background !== undefined && !isTableColor(cell.background)) {
    return false;
  }
  return true;
}

/**
 * Validate that merged (null) cells correspond to cells with colspan/rowspan.
 *
 * For each cell with colspan > 1 or rowspan > 1, all covered cells must be null.
 * Conversely, every null cell must be covered by exactly one spanning cell.
 */
function validateMergedCells(
  cells: Record<string, CellData | null>,
  rows: number,
  cols: number,
): boolean {
  // Track which cells are covered by a span
  const covered = new Set<string>();

  // First pass: collect all cells that should be covered by spans
  for (const [key, cell] of Object.entries(cells)) {
    if (cell === null) continue;

    const parsed = parseCellKey(key);
    if (!parsed) return false;
    const [r, c] = parsed;

    const cs = cell.colspan ?? 1;
    const rs = cell.rowspan ?? 1;

    // Check that span doesn't exceed grid
    if (r + rs > rows || c + cs > cols) return false;

    // Mark covered cells (excluding the source cell itself)
    for (let dr = 0; dr < rs; dr++) {
      for (let dc = 0; dc < cs; dc++) {
        if (dr === 0 && dc === 0) continue; // skip source
        const coveredKey = `${r + dr}:${c + dc}`;
        if (covered.has(coveredKey)) return false; // double coverage
        covered.add(coveredKey);
      }
    }
  }

  // Second pass: verify every null cell is covered, and no non-null cell is covered
  for (const [key, cell] of Object.entries(cells)) {
    if (cell === null) {
      if (!covered.has(key)) return false; // null but not covered
    } else {
      if (covered.has(key)) return false; // non-null but covered
    }
  }

  return true;
}

// ============================================================================
// Alignment Helpers
// ============================================================================

function parseHorizontalAlign(value: string | null | undefined): CellHorizontalAlign | null {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'left' || normalized === 'center' || normalized === 'right') {
    return normalized;
  }
  if (normalized === 'justify') return 'justify';
  return null;
}

function resolveCellHorizontalAlign(
  cell: CellData,
  col: number,
  colAligns?: (CellAlign | null)[],
): CellHorizontalAlign {
  if (cell.align !== undefined) return cell.align;
  const colAlign = colAligns?.[col];
  if (colAlign) return colAlign;
  return 'left';
}

function promoteAlignFromCellOps(cell: CellData): CellData {
  if (cell.align !== undefined) return cell;

  for (let i = cell.ops.length - 1; i >= 0; i--) {
    const op = cell.ops[i];
    if (!op || !isInsert(op) || !isTextInsert(op) || !op.insert.includes('\n')) continue;
    const align = op.attributes?.align;
    const parsed = typeof align === 'string' ? parseHorizontalAlign(align) : null;
    if (!parsed) continue;

    const ops = cell.ops.map((item, idx) => {
      if (idx !== i || !isInsert(item) || item.attributes == null) return item;
      const rest = { ...item.attributes };
      delete rest.align;
      return Object.keys(rest).length > 0
        ? { insert: item.insert, attributes: rest }
        : { insert: item.insert };
    });

    return { ...cell, ops, align: parsed };
  }

  return cell;
}

function parseVerticalAlign(value: string | null | undefined): CellVerticalAlign | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'top' || normalized === 'baseline' || normalized === 'text-top') return 'top';
  if (normalized === 'middle' || normalized === 'center') return 'middle';
  if (normalized === 'bottom' || normalized === 'text-bottom') return 'bottom';
  return null;
}

function extractInlineVerticalAlign(element: DOMElement): CellVerticalAlign | null {
  const verticalAlign = element.style?.getPropertyValue?.('vertical-align');
  const fromStyle = parseVerticalAlign(verticalAlign);
  if (fromStyle) return fromStyle;

  const style = element.getAttribute('style') || '';
  const match = style.match(/vertical-align:\s*(top|middle|bottom|center|baseline|text-top|text-bottom)/i);
  if (match?.[1]) {
    const parsed = parseVerticalAlign(match[1]);
    if (parsed) return parsed;
  }

  const msoMatch = style.match(/mso-vertical-align:\s*(top|middle|bottom|center)/i);
  if (msoMatch?.[1]) {
    const parsed = parseVerticalAlign(msoMatch[1]);
    if (parsed) return parsed;
  }

  return null;
}

function extractCellVAlign(cell: DOMElement): CellVerticalAlign | null {
  const direct = extractInlineVerticalAlign(cell);
  if (direct) return direct;

  const children = cell.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child || !isElement(child)) continue;
    const tag = child.tagName.toLowerCase();
    if (tag === 'p' || tag === 'div') {
      const vAlign = extractInlineVerticalAlign(child);
      if (vAlign) return vAlign;
    }
  }

  return null;
}

// ============================================================================
// Rendering Helpers
// ============================================================================

/**
 * Render a single row of an Extended Table.
 */
function renderExtendedRow(
  data: TableBlockData,
  row: number,
  cols: number,
  defaultCellTag: 'th' | 'td',
  context: BlockContext,
  pretty: boolean,
): string {
  const nl = pretty ? '\n' : '';
  const ind = (level: number): string => (pretty ? '  '.repeat(level) : '');

  const rowHeight = data.rowHeights?.[row];
  const trStyle =
    rowHeight !== undefined && rowHeight > 0 ? ` style="height: ${rowHeight}px"` : '';
  let html = `${ind(2)}<tr${trStyle}>${nl}`;

  for (let c = 0; c < cols; c++) {
    const key = `${row}:${c}`;
    const cell = data.cells[key];

    // Skip null cells (covered by colspan/rowspan)
    if (cell === null) continue;

    // Skip if cell is undefined (shouldn't happen in valid data)
    if (cell === undefined) continue;

    const cellTag = row < (data.headerRows ?? 0) ? 'th' : defaultCellTag;
    const attrs: string[] = [];

    // colspan/rowspan attributes
    if (cell.colspan && cell.colspan > 1) {
      attrs.push(`colspan="${cell.colspan}"`);
    }
    if (cell.rowspan && cell.rowspan > 1) {
      attrs.push(`rowspan="${cell.rowspan}"`);
    }

    // Horizontal + vertical alignment on anchor cell
    const colDefault: CellHorizontalAlign = data.colAligns?.[c] ?? 'left';
    const effectiveAlign = resolveCellHorizontalAlign(cell, c, data.colAligns);
    const styleParts: string[] = [];
    if (effectiveAlign !== 'left') {
      styleParts.push(`text-align: ${effectiveAlign}`);
    } else if (cell.align === 'left' && colDefault !== 'left') {
      styleParts.push('text-align: left');
    }
    if (cell.vAlign !== undefined && cell.vAlign !== 'top') {
      styleParts.push(`vertical-align: ${cell.vAlign}`);
    }
    if (isTableColor(cell.background)) {
      const background = toHexColor(cell.background);
      attrs.push(cellBackgroundAttrs(background));
      styleParts.push(`background-color: ${background}`);
    }
    if (styleParts.length > 0) {
      attrs.push(`style="${styleParts.join('; ')}"`);
    }

    const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';

    // Render cell content via context.renderDelta (recursive)
    let content = '';
    if (context.renderDelta) {
      content = context.renderDelta(cell.ops);
    }

    html += `${ind(3)}<${cellTag}${attrStr}>${content}</${cellTag}>${nl}`;
  }

  html += `${ind(2)}</tr>${nl}`;
  return html;
}

// ============================================================================
// GFM Markdown Helpers
// ============================================================================

/**
 * Check whether an Extended Table can be losslessly represented as
 * a GFM Markdown table (no colspan, rowspan, colWidths).
 */
function parseTableBlockFloat(value: string | null | undefined): TableBlockFloat | undefined {
  if (value === 'left' || value === 'center' || value === 'right') return value;
  return undefined;
}

function parseTableBlockAlign(value: string | null | undefined): TableBlockAlign | undefined {
  if (value === 'left' || value === 'center' || value === 'right' || value === 'justify') {
    return value;
  }
  return undefined;
}

function extractHostBlockWidthPx(host: DOMElement): number | undefined {
  const style = host.getAttribute('style') || '';
  const widthMatch = style.match(/(?:^|;\s*)width:\s*([\d.]+)px/i);
  if (!widthMatch?.[1]) return undefined;
  const n = parseFloat(widthMatch[1]);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n);
}

/** Merge host wrapper attrs (float, blockAlign, width) into parsed block table data. */
export function enrichTableBlockFromHost(
  data: TableBlockData,
  host: DOMElement,
): TableBlockData {
  const float = parseTableBlockFloat(host.getAttribute('data-float'));
  const blockAlign = parseTableBlockAlign(host.getAttribute('data-block-align'));
  const width = extractHostBlockWidthPx(host);
  if (float == null && blockAlign == null && width == null) return data;

  const next: TableBlockData = { ...data };
  if (float != null) next.float = float;
  if (blockAlign != null && float == null) next.blockAlign = blockAlign;
  if (width != null) next.width = width;
  return next;
}

function tableNeedsHostWrapper(data: TableBlockData): boolean {
  return (
    (data.float != null && VALID_TABLE_BLOCK_FLOATS.includes(data.float)) ||
    (data.width != null && data.width > 0) ||
    (data.float == null &&
      data.blockAlign != null &&
      VALID_TABLE_BLOCK_ALIGNS.includes(data.blockAlign))
  );
}

function renderTableHostWrapperOpen(data: TableBlockData, pretty: boolean): string {
  const nl = pretty ? '\n' : '';
  const ind = pretty ? '  ' : '';
  const attrs = [`class="${EXT_TABLE_HOST_CLASS}"`, EXT_TABLE_HOST_ATTR];
  if (data.float) attrs.push(`data-float="${escapeHtml(data.float)}"`);
  if (data.blockAlign && !data.float) {
    attrs.push(`data-block-align="${escapeHtml(data.blockAlign)}"`);
  }

  const styleParts: string[] = [];
  if (data.blockAlign === 'justify' && !data.float) {
    styleParts.push('width: 100%');
  } else if (data.width != null && data.width > 0) {
    styleParts.push(`width: ${Math.round(data.width)}px`);
    styleParts.push('max-width: 100%');
  } else if (data.blockAlign && !data.float) {
    styleParts.push('width: 100%');
  }
  if (styleParts.length > 0) attrs.push(`style="${styleParts.join('; ')}"`);

  return `<div ${attrs.join(' ')}>${nl}${ind}`;
}

function renderTableHostWrapperClose(pretty: boolean): string {
  return pretty ? '</div>\n' : '</div>';
}

function isGfmCompatible(data: TableBlockData): boolean {
  // colWidths → not representable in GFM
  if (data.colWidths && data.colWidths.some((w) => w > 0)) {
    return false;
  }

  // rowHeights → not representable in GFM
  if (data.rowHeights && data.rowHeights.some((h) => h > 0)) {
    return false;
  }

  if (data.width != null && data.width > 0) {
    return false;
  }

  if (data.float != null) {
    return false;
  }

  if (data.blockAlign != null) {
    return false;
  }

  // Per-cell horizontal overrides → column-level GFM cannot represent mixed columns
  for (const cell of Object.values(data.cells)) {
    if (cell !== null && cell.align !== undefined) return false;
  }

  // Per-cell vertical align → not representable in GFM
  for (const cell of Object.values(data.cells)) {
    if (cell !== null && cell.vAlign !== undefined) return false;
  }

  // Grid color → not representable in GFM. A cell fill is: see `wrapCellBackground`.
  if (data.borderColor !== undefined) return false;

  // Cell padding → not representable in GFM
  if (data.cellPaddingPt !== undefined) return false;

  // Own header repeat → not representable in GFM
  if (data.repeatHeader !== undefined) return false;

  // Check cells for colspan/rowspan
  for (const cell of Object.values(data.cells)) {
    if (cell === null) return false; // null means merged — not GFM
    if (cell.colspan && cell.colspan > 1) return false;
    if (cell.rowspan && cell.rowspan > 1) return false;
  }

  return true;
}

/**
 * Strip trailing newlines from rendered Markdown cell content.
 * Cell ops always end with `\n`, but we don't want that inside a table cell.
 */
function stripCellContent(rendered: string): string {
  return rendered.replace(/\n+$/, '').replace(/\n/g, ' ');
}

/**
 * Render a GFM-compatible Extended Table as a Markdown table string.
 */
function renderGfmTable(data: TableBlockData, context: BlockContext): string {
  const dims = getGridDimensions(data.cells);
  if (!dims) return '';
  const [rows, cols] = dims;

  const headerRows = data.headerRows ?? 0;
  const lines: string[] = [];

  // GFM requires a header row. If headerRows === 0, synthesize an empty one.
  if (headerRows === 0) {
    const emptyParts: string[] = [];
    for (let c = 0; c < cols; c++) {
      emptyParts.push('');
    }
    lines.push('| ' + emptyParts.join(' | ') + ' |');
    lines.push(renderGfmSeparator(cols, data.colAligns));
  }

  for (let r = 0; r < rows; r++) {
    const parts: string[] = [];
    const isHeaderRow = headerRows > 0 && r < headerRows;
    for (let c = 0; c < cols; c++) {
      const cell = data.cells[`${r}:${c}`];
      let text = '';
      if (cell && context.renderDelta) {
        text = stripCellContent(context.renderDelta(cell.ops));
      }
      if (isHeaderRow) text = serializeHeaderCell(text);
      if (cell && isTableColor(cell.background)) {
        const wrap = context.wrapCellBackground ?? spanCellBackgroundWrapper;
        text = wrap(text, toHexColor(cell.background));
      }
      // Escape pipe characters inside cell content
      parts.push(text.replace(/\|/g, '\\|'));
    }
    lines.push('| ' + parts.join(' | ') + ' |');

    // After header row(s), insert GFM separator
    if (headerRows > 0 && r === headerRows - 1) {
      lines.push(renderGfmSeparator(cols, data.colAligns));
    }
  }

  return lines.join('\n');
}

/**
 * Render the GFM separator row: | --- | :---: | ---: |
 */
function renderGfmSeparator(cols: number, colAligns?: (CellAlign | null)[]): string {
  const sepParts: string[] = [];
  for (let c = 0; c < cols; c++) {
    const align = colAligns?.[c];
    if (align === 'center') {
      sepParts.push(':---:');
    } else if (align === 'right') {
      sepParts.push('---:');
    } else if (align === 'left') {
      sepParts.push(':---');
    } else {
      sepParts.push('---');
    }
  }
  return '| ' + sepParts.join(' | ') + ' |';
}

// ============================================================================
// Parsing Helpers (HTML → TableBlockData)
// ============================================================================

/**
 * Collect `<tr>` rows from a `<table>` element,
 * tracking which belong to `<thead>` (header rows).
 */
function collectTableRows(table: DOMElement): { rows: DOMElement[]; headerRowCount: number } {
  const rows: DOMElement[] = [];
  let headerRowCount = 0;

  const children = table.childNodes;
  for (let i = 0; i < children.length; i++) {
    const section = children[i];
    if (!section || !isElement(section)) continue;

    const sectionTag = section.tagName.toLowerCase();

    if (sectionTag === 'thead' || sectionTag === 'tbody' || sectionTag === 'tfoot') {
      const isHeader = sectionTag === 'thead';
      const sectionChildren = section.childNodes;
      for (let j = 0; j < sectionChildren.length; j++) {
        const row = sectionChildren[j];
        if (!row || !isElement(row) || row.tagName.toLowerCase() !== 'tr') continue;
        rows.push(row);
        if (isHeader) headerRowCount++;
      }
    } else if (sectionTag === 'tr') {
      rows.push(section);
    }
  }

  return { rows, headerRowCount };
}

/** When thead is omitted (e.g. rowspan crosses header boundary), infer from leading all-`<th>` rows. */
function inferHeaderRowsFromThPrefix(rows: DOMElement[]): number {
  let count = 0;

  for (const row of rows) {
    let hasCell = false;
    let allTh = true;

    const cellChildren = row.childNodes;
    for (let i = 0; i < cellChildren.length; i++) {
      const cell = cellChildren[i];
      if (!cell || !isElement(cell)) continue;
      const tag = cell.tagName.toLowerCase();
      if (tag !== 'td' && tag !== 'th') continue;
      hasCell = true;
      if (tag !== 'th') allTh = false;
    }

    if (!hasCell) continue;
    if (!allTh) break;
    count++;
  }

  return count;
}

/**
 * Extract colWidths from `<colgroup>` → `<col>` elements.
 * Returns an array of widths or undefined if no `<colgroup>`.
 */
function extractColWidths(table: DOMElement): number[] | undefined {
  const children = table.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child || !isElement(child) || child.tagName.toLowerCase() !== 'colgroup') continue;

    const widths: number[] = [];
    const cols = child.childNodes;
    for (let j = 0; j < cols.length; j++) {
      const col = cols[j];
      if (!col || !isElement(col) || col.tagName.toLowerCase() !== 'col') continue;

      let width = 0;
      const style = col.getAttribute('style') || '';
      const widthMatch = style.match(/width:\s*([\d.]+)(%|px)/);
      if (widthMatch?.[1]) {
        width = parseFloat(widthMatch[1]);
      } else {
        const widthAttr = col.getAttribute('width');
        if (widthAttr) {
          width = parseFloat(widthAttr) || 0;
        }
      }
      widths.push(width);
    }

    if (widths.length > 0) return widths;
  }

  return undefined;
}

/**
 * Extract explicit row height (px) from a `<tr>` style or height attribute.
 */
function extractRowHeightPx(row: DOMElement): number | null {
  const style = row.getAttribute('style') || '';
  const heightMatch = style.match(/(?:^|;)\s*height:\s*([\d.]+)px/i);
  if (heightMatch?.[1]) {
    const n = parseFloat(heightMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const minHeightMatch = style.match(/(?:^|;)\s*min-height:\s*([\d.]+)px/i);
  if (minHeightMatch?.[1]) {
    const n = parseFloat(minHeightMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const heightAttr = row.getAttribute('height');
  if (heightAttr) {
    const n = parseFloat(heightAttr);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function extractRowHeights(rows: DOMElement[]): number[] | undefined {
  const heights: number[] = [];
  let any = false;
  for (const row of rows) {
    const h = extractRowHeightPx(row);
    if (h != null) {
      heights.push(h);
      any = true;
    } else {
      heights.push(0);
    }
  }
  return any ? heights : undefined;
}

/**
 * Extract text-align from a cell element's style attribute or first block child.
 */
function extractCellAlign(cell: DOMElement): CellHorizontalAlign | null {
  const direct = extractInlineHorizontalAlign(cell);
  if (direct) return direct;

  const children = cell.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child || !isElement(child)) continue;
    const tag = child.tagName.toLowerCase();
    if (tag === 'p' || tag === 'div') {
      const align = extractInlineHorizontalAlign(child);
      if (align) return align;
    }
  }

  return null;
}

function extractInlineHorizontalAlign(element: DOMElement): CellHorizontalAlign | null {
  const textAlign = element.style?.textAlign || element.style?.getPropertyValue?.('text-align');
  const fromStyle = parseHorizontalAlign(textAlign);
  if (fromStyle) return fromStyle;

  const style = element.getAttribute('style') || '';
  const match = style.match(/text-align:\s*(left|center|right|justify)/i);
  if (match?.[1]) {
    return parseHorizontalAlign(match[1]);
  }

  return null;
}

/**
 * Parse a `<table>` element into TableBlockData.
 *
 * Steps:
 * 1. Iterate `<thead>` → count headerRows
 * 2. Iterate `<tbody>` / direct `<tr>` → data rows
 * 3. For each `<td>`/`<th>`:
 *    - Read colspan/rowspan from attributes
 *    - `context.parseElement!(td)` → ops
 *    - Fill null for merged cells
 * 4. Extract colWidths from `<col>` / style
 * 5. Extract colAligns from `style="text-align: ..."` on first row cells
 * 6. Return `{ type: 'table', headerRows, colWidths, colAligns, cells }`
 */
function parseTableElement(table: DOMElement, context: BlockContext): TableBlockData | null {
  const collected = collectTableRows(table);
  const { rows } = collected;
  let headerRowCount = collected.headerRowCount;
  if (headerRowCount === 0) {
    const inferred = inferHeaderRowsFromThPrefix(rows);
    if (inferred > 0) headerRowCount = inferred;
  }
  if (rows.length === 0) return null;

  const cells: Record<string, CellData | null> = {};
  const colAligns: (CellAlign | null)[] = [];
  const rawAligns: Record<string, CellHorizontalAlign> = {};
  let maxCol = 0;
  let firstRowProcessed = false;

  // Track which grid positions are occupied by spanning cells
  const occupied = new Set<string>();

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx]!;
    let colIdx = 0;
    const cellChildren = row.childNodes;

    for (let ci = 0; ci < cellChildren.length; ci++) {
      const cell = cellChildren[ci];
      if (!cell || !isElement(cell)) continue;
      const cellTag = cell.tagName.toLowerCase();
      if (cellTag !== 'td' && cellTag !== 'th') continue;

      // Skip occupied positions (from previous row/col spans)
      while (occupied.has(`${rowIdx}:${colIdx}`)) {
        colIdx++;
      }

      // Read colspan/rowspan
      const colspanAttr = cell.getAttribute('colspan');
      const rowspanAttr = cell.getAttribute('rowspan');
      const colspan = colspanAttr ? parseInt(colspanAttr, 10) || 1 : 1;
      const rowspan = rowspanAttr ? parseInt(rowspanAttr, 10) || 1 : 1;

      // Parse cell content via context.parseElement
      let ops: Op[];
      if (context.parseElement) {
        ops = context.parseElement(cell);
        if (ops.length === 0) {
          ops = [{ insert: '\n' }];
        }
      } else {
        ops = [{ insert: '\n' }];
      }

      // Build CellData (align applied after colAligns are known)
      let cellData: CellData = { ops };
      if (colspan > 1) cellData.colspan = colspan;
      if (rowspan > 1) cellData.rowspan = rowspan;
      cellData = promoteAlignFromCellOps(cellData);

      const htmlAlign = extractCellAlign(cell);
      const effectiveAlign: CellHorizontalAlign = htmlAlign ?? cellData.align ?? 'left';
      if (cellData.align !== undefined) {
        const withoutAlign = { ...cellData };
        delete withoutAlign.align;
        cellData = withoutAlign;
      }

      const htmlVAlign = extractCellVAlign(cell);
      if (htmlVAlign && htmlVAlign !== 'top') {
        cellData = { ...cellData, vAlign: htmlVAlign };
      }

      const background = cell.getAttribute(CELL_BACKGROUND_ATTR);
      if (isTableColor(background)) {
        cellData = { ...cellData, background: toHexColor(background) };
      }

      const cellKey = `${rowIdx}:${colIdx}`;
      cells[cellKey] = cellData;
      rawAligns[cellKey] = effectiveAlign;

      // Mark spanned positions as occupied + fill null
      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          if (dr === 0 && dc === 0) continue;
          const coveredKey = `${rowIdx + dr}:${colIdx + dc}`;
          occupied.add(coveredKey);
          cells[coveredKey] = null;
        }
      }

      // Also mark positions in current row for multi-column
      for (let dc = 1; dc < colspan; dc++) {
        occupied.add(`${rowIdx}:${colIdx + dc}`);
      }

      // Collect column alignments from first row
      if (!firstRowProcessed) {
        const align = extractCellAlign(cell);
        const colAlign: CellAlign | null =
          align === 'center' || align === 'right' ? align : null;
        for (let dc = 0; dc < colspan; dc++) {
          colAligns.push(colAlign);
        }
      }

      const cellEndCol = colIdx + colspan - 1;
      if (cellEndCol > maxCol) maxCol = cellEndCol;

      colIdx += colspan;
    }

    // Update maxCol for any remaining occupied positions
    while (occupied.has(`${rowIdx}:${colIdx}`)) {
      colIdx++;
    }
    if (colIdx - 1 > maxCol) maxCol = colIdx - 1;

    if (!firstRowProcessed) firstRowProcessed = true;
  }

  const totalCols = maxCol + 1;
  const totalRows = rows.length;

  // Ensure all grid positions are present (fill missing as empty cells)
  for (let r = 0; r < totalRows; r++) {
    for (let c = 0; c < totalCols; c++) {
      const key = `${r}:${c}`;
      if (!(key in cells)) {
        cells[key] = { ops: [{ insert: '\n' }] };
      }
    }
  }

  // Build result
  const result: TableBlockData = {
    type: 'table',
    cells,
  };

  if (headerRowCount > 0) {
    result.headerRows = headerRowCount;
  }

  // Extract colWidths from <colgroup>
  const colWidths = extractColWidths(table);
  if (colWidths) {
    // Ensure colWidths has correct length
    while (colWidths.length < totalCols) colWidths.push(0);
    if (colWidths.length > totalCols) colWidths.length = totalCols;
    result.colWidths = colWidths;
  }

  const borderColor = toGridColor(table.getAttribute(TABLE_BORDER_COLOR_ATTR));
  if (borderColor) result.borderColor = borderColor;

  const cellPadding = parseCellPadding(table.getAttribute(TABLE_CELL_PADDING_ATTR));
  if (cellPadding) result.cellPaddingPt = cellPadding;

  const repeatHeader = table.getAttribute(TABLE_REPEAT_HEADER_ATTR);
  if (repeatHeader === 'true' || repeatHeader === 'false') {
    result.repeatHeader = repeatHeader === 'true';
  }

  const rowHeights = extractRowHeights(rows);
  if (rowHeights) {
    while (rowHeights.length < totalRows) rowHeights.push(0);
    if (rowHeights.length > totalRows) rowHeights.length = totalRows;
    if (rowHeights.some((h) => h > 0)) {
      result.rowHeights = rowHeights;
    }
  }

  // Add colAligns if any non-null
  if (colAligns.length > 0 && colAligns.some((a) => a !== null)) {
    // Ensure correct length
    while (colAligns.length < totalCols) colAligns.push(null);
    if (colAligns.length > totalCols) colAligns.length = totalCols;
    result.colAligns = colAligns;
  }

  // Per-cell horizontal overrides when they differ from column default
  for (let r = 0; r < totalRows; r++) {
    for (let c = 0; c < totalCols; c++) {
      const key = `${r}:${c}`;
      const cell = result.cells[key];
      if (cell == null) continue;

      const colDefault: CellHorizontalAlign = result.colAligns?.[c] ?? 'left';
      const effective = rawAligns[key] ?? 'left';
      if (effective !== colDefault) {
        result.cells[key] = { ...cell, align: effective };
      }
    }
  }

  return result;
}

// ============================================================================
// TableBlockHandler
// ============================================================================

/**
 * BlockHandler implementation for Extended Table.
 *
 * Handles validation, HTML conversion, and nested Delta access.
 * toHtml/fromHtml are implemented in E.3/E.4 stages.
 */
export const tableBlockHandler: BlockHandler<TableBlockData> = {
  type: 'table',

  validate(data: TableBlockData): boolean {
    // 1. Type check
    if (!data || typeof data !== 'object' || data.type !== 'table') {
      return false;
    }

    // 2. Cells must be a non-empty object
    if (!data.cells || typeof data.cells !== 'object' || Array.isArray(data.cells)) {
      return false;
    }

    const cellKeys = Object.keys(data.cells);
    if (cellKeys.length === 0) return false;

    // 3. All keys must be valid "r:c" format
    for (const key of cellKeys) {
      if (!CELL_KEY_RE.test(key)) return false;
    }

    // 4. Determine grid dimensions
    const dims = getGridDimensions(data.cells);
    if (!dims) return false;
    const [rows, cols] = dims;

    // 5. All coordinates within grid must be present (no holes)
    if (cellKeys.length !== rows * cols) return false;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!(`${r}:${c}` in data.cells)) return false;
      }
    }

    // 6. Each non-null cell must have valid CellData
    for (const [, cell] of Object.entries(data.cells)) {
      if (cell !== null && !isValidCellData(cell)) return false;
    }

    // 7. Validate merged cells consistency
    if (!validateMergedCells(data.cells, rows, cols)) return false;

    // 8. headerRows validation
    if (data.headerRows !== undefined) {
      if (!Number.isInteger(data.headerRows) || data.headerRows < 0 || data.headerRows > rows) {
        return false;
      }
    }

    // 9. colWidths validation
    if (data.colWidths !== undefined) {
      if (!Array.isArray(data.colWidths) || data.colWidths.length !== cols) {
        return false;
      }
      for (const w of data.colWidths) {
        if (typeof w !== 'number' || w < 0) return false;
      }
    }

    // 9b. rowHeights validation
    if (data.rowHeights !== undefined) {
      if (!Array.isArray(data.rowHeights) || data.rowHeights.length !== rows) {
        return false;
      }
      for (const h of data.rowHeights) {
        if (typeof h !== 'number' || h < 0) return false;
      }
    }

    // 9c. block width validation
    if (data.width !== undefined) {
      if (typeof data.width !== 'number' || data.width <= 0) return false;
    }

    // 9d. block float validation
    if (data.float !== undefined && !VALID_TABLE_BLOCK_FLOATS.includes(data.float)) {
      return false;
    }

    // 9e. block align validation
    if (data.blockAlign !== undefined && !VALID_TABLE_BLOCK_ALIGNS.includes(data.blockAlign)) {
      return false;
    }

    // 9f. grid color validation
    if (data.borderColor !== undefined && !toGridColor(data.borderColor)) {
      return false;
    }

    // 9g. cell padding validation
    if (data.cellPaddingPt !== undefined && !isCellPadding(data.cellPaddingPt)) {
      return false;
    }

    // 9h. header repeat validation
    if (data.repeatHeader !== undefined && typeof data.repeatHeader !== 'boolean') {
      return false;
    }

    // 10. colAligns validation
    if (data.colAligns !== undefined) {
      if (!Array.isArray(data.colAligns) || data.colAligns.length !== cols) {
        return false;
      }
      const validAligns: (string | null)[] = ['left', 'center', 'right', null];
      for (const a of data.colAligns) {
        if (!validAligns.includes(a)) return false;
      }
    }

    return true;
  },

  // ── Conversion ──────────────────────────────────────────────

  toHtml(data: TableBlockData, context: BlockContext): string {
    const pretty = context.options?.pretty ?? false;
    const nl = pretty ? '\n' : '';
    const ind = (level: number): string => (pretty ? '  '.repeat(level) : '');

    // Determine grid dimensions from cells
    const dims = getGridDimensions(data.cells);
    if (!dims) return '';
    const [rows, cols] = dims;
    const headerRows = data.headerRows ?? 0;

    let tableAttrs = '';
    const tableStyles: string[] = [];
    const color = toGridColor(data.borderColor);
    if (color) {
      tableAttrs += ` ${TABLE_BORDER_COLOR_ATTR}="${color}"`;
      tableStyles.push(`${TABLE_BORDER_COLOR_VAR}: ${color}; border-color: ${color}`);
    }
    if (isCellPadding(data.cellPaddingPt)) {
      tableAttrs += ` ${TABLE_CELL_PADDING_ATTR}="${data.cellPaddingPt.join(' ')}"`;
      tableStyles.push(cellPaddingStyle(data.cellPaddingPt));
    }
    if (typeof data.repeatHeader === 'boolean') {
      tableAttrs += ` ${TABLE_REPEAT_HEADER_ATTR}="${data.repeatHeader}"`;
    }
    if (tableStyles.length > 0) tableAttrs += ` style="${tableStyles.join('; ')}"`;
    let html = `<table${tableAttrs}>${nl}`;

    // Render <colgroup> if colWidths specified
    if (data.colWidths && data.colWidths.length > 0) {
      const widthMode = context.options?.tableWidthMode ?? 'percent';
      html += `${ind(1)}<colgroup>${nl}`;
      for (let c = 0; c < cols; c++) {
        const w = data.colWidths[c];
        if (w !== undefined && w > 0) {
          const unit = widthMode === 'pixel' ? 'px' : '%';
          html += `${ind(2)}<col style="width: ${w}${unit}">${nl}`;
        } else {
          html += `${ind(2)}<col>${nl}`;
        }
      }
      html += `${ind(1)}</colgroup>${nl}`;
    }

    // Split thead/tbody only when no rowspan crosses the header boundary —
    // browsers do not extend rowspan from thead into tbody reliably.
    const splitHeaderSection =
      headerRows > 0 && !rowspanCrossesHeaderBoundary(data.cells, headerRows);

    if (splitHeaderSection) {
      html += `${ind(1)}<thead>${nl}`;
      for (let r = 0; r < headerRows; r++) {
        html += renderExtendedRow(data, r, cols, 'th', context, pretty);
      }
      html += `${ind(1)}</thead>${nl}`;
    }

    const bodyStart = splitHeaderSection ? headerRows : 0;
    if (bodyStart < rows) {
      html += `${ind(1)}<tbody>${nl}`;
      for (let r = bodyStart; r < rows; r++) {
        html += renderExtendedRow(data, r, cols, 'td', context, pretty);
      }
      html += `${ind(1)}</tbody>${nl}`;
    }

    html += `</table>`;

    if (tableNeedsHostWrapper(data)) {
      return renderTableHostWrapperOpen(data, pretty) + html + renderTableHostWrapperClose(pretty);
    }
    return html;
  },

  fromHtml(element: DOMElement, context: BlockContext): TableBlockData | null {
    return parseTableElement(element, context);
  },

  toMarkdown(data: TableBlockData, context: BlockContext): string | null {
    // If the table is GFM-compatible (no colspan/rowspan/colWidths),
    // render as native GFM Markdown table instead of HTML
    if (isGfmCompatible(data)) {
      return renderGfmTable(data, context);
    }
    // Extended Table features → null → fallback to HTML in Markdown
    return null;
  },

  // ── Normalize ─────────────────────────────────────────────

  normalize(data: TableBlockData, registry: Registry): TableBlockData {
    const newCells: Record<string, CellData | null> = {};
    let changed = false;

    for (const [key, cell] of Object.entries(data.cells)) {
      if (cell !== null) {
        const normalized = normalizeDelta(new Delta(cell.ops), registry);
        const promoted = promoteAlignFromCellOps(
          normalized.ops !== cell.ops ? { ...cell, ops: normalized.ops } : cell,
        );
        if (promoted.ops !== cell.ops || promoted.align !== cell.align) {
          newCells[key] = promoted;
          changed = true;
        } else {
          newCells[key] = cell;
        }
      } else {
        newCells[key] = null;
      }
    }

    return changed ? { ...data, cells: newCells } : data;
  },

  // ── Nested Deltas ──────────────────────────────────────────

  getNestedDeltas(data: TableBlockData): Op[][] {
    const deltas: Op[][] = [];
    for (const cell of Object.values(data.cells)) {
      if (cell !== null) {
        deltas.push(cell.ops);
      }
    }
    return deltas;
  },

  setNestedDeltas(data: TableBlockData, deltas: Op[][]): TableBlockData {
    const newCells: Record<string, CellData | null> = {};
    let idx = 0;
    for (const [key, cell] of Object.entries(data.cells)) {
      if (cell !== null) {
        newCells[key] = { ...cell, ops: deltas[idx++]! };
      } else {
        newCells[key] = null;
      }
    }
    return { ...data, cells: newCells };
  },
};
