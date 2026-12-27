/**
 * Delta → Markdown Conversion
 *
 * Converts a Delta document to Markdown string.
 */

import { Delta, isInsert, isTextInsert, isEmbedInsert } from '@scrider/delta';
import type { Op, AttributeMap, InsertOp } from '@scrider/delta';
import type { BlockHandlerRegistry } from '../../schema/BlockHandlerRegistry';
import type { BlockContext } from '../../schema/BlockHandler';
import type { Registry } from '../../schema/Registry';
import {
  parseCellBackground,
  spanCellBackgroundWrapper,
  type CellBackgroundWrapper,
} from './table-cell-background';
import { serializeHeaderCell } from './table-header-markdown';
import { collectAdjacentTableLines } from './table-region';
import {
  escapeMarkdown,
  INLINE_FORMAT_SYNTAX,
  INTRAWORD_ITALIC_SYNTAX,
  MD_INLINE_FORMAT_ORDER,
  BLOCK_FORMAT_PREFIX,
  LIST_TYPE_PREFIX,
  getIndentPrefix,
  renderImage,
  markdownTitle,
  renderLink,
  renderCodeBlock,
} from './config';
import { escapeHtml, toVideoEmbedUrl } from '../html/config';
import { deltaToHtml } from '../html/delta-to-html';
import type { CodeWidgetEmbedUrlFn } from '../../schema/Format';
import {
  ACCORDION_ATTR,
  ACCORDION_BODY_ATTR,
  ACCORDION_COLLAPSED_ATTR,
  buildAccordionTree,
  hasAccordionAttributes,
  type AccordionNode,
} from '../accordion';
import { readQuizId } from '../quiz';

/**
 * Options for Delta → Markdown conversion
 */
export interface DeltaToMarkdownOptions {
  /**
   * Use strict Markdown (no GFM extensions)
   * @default false
   */
  strict?: boolean;

  /**
   * Preserve empty lines using <br> tags
   * When false, multiple empty lines collapse to one paragraph break
   * @default false
   */
  preserveEmptyLines?: boolean;

  /**
   * Math syntax for formula output
   * - 'dollar': $...$ for inline, $$...$$ for block (default, GFM-compatible)
   * - 'latex': \(...\) for inline, \[...\] for block (used by LLMs: DeepSeek, ChatGPT, Claude)
   * @default 'dollar'
   */
  mathSyntax?: 'dollar' | 'latex';

  /**
   * Display math rendering mode
   * - true (default): code-block "math" → ```math ``` (GFM code block)
   * - false: code-block "math" → $...$ on its own line (inline syntax)
   *
   * Does NOT affect inline formulas ({ formula }) — they always render as $...$
   * @default true
   */
  mathBlock?: boolean;

  /**
   * Mermaid diagram rendering mode
   * - true (default): code-block "mermaid" → ```mermaid ``` (fenced block)
   * - false: code-block "mermaid" → ```mermaid ``` (same output, but { diagram } embeds also → ```mermaid)
   *
   * Does NOT affect the Markdown output for code-block "mermaid" (always fenced).
   * Controls how { diagram } embeds are rendered.
   * @default true
   */
  mermaidBlock?: boolean;

  /**
   * PlantUML diagram rendering mode
   * - true (default): code-block "plantuml" → ```plantuml ``` (fenced block)
   * - false: code-block "plantuml" → ```plantuml ``` (same output, but { diagram } embeds with @startuml → ```plantuml)
   *
   * Does NOT affect the Markdown output for code-block "plantuml" (always fenced).
   * Controls how { diagram } embeds containing PlantUML are rendered.
   * @default true
   */
  plantumlBlock?: boolean;

  /**
   * Custom embed renderers
   */
  embedRenderers?: Record<string, (value: unknown, attrs?: AttributeMap) => string>;

  /**
   * Block handler registry for Extended Table and other block embeds.
   * When provided, block embeds will be rendered via handler.toMarkdown() → fallback to handler.toHtml().
   */
  blockHandlers?: BlockHandlerRegistry;

  /**
   * Pretty-print HTML output for block embeds (Extended Table, Columns, etc.)
   * When true, HTML fallback in Markdown is indented and line-broken for readability.
   * When false (default), HTML is compact single-line — safer for CommonMark.
   * @default false
   */
  prettyHtml?: boolean;

  /**
   * Format registry for custom embed Markdown rendering.
   *
   * When provided, embed formats with a `toMarkdown()` method are used
   * before falling back to built-in handlers. If `toMarkdown()` returns null,
   * `render()` is used as HTML fallback in Markdown.
   */
  registry?: Registry;

  /**
   * Share→embed URL transform for attributed `{ codeWidget }` HTML fallback
   * (arch-set1 D2). Default: passthrough.
   */
  codeWidgetEmbedUrl?: CodeWidgetEmbedUrlFn;

  /**
   * Rendering style for `{ softBreak: true }` embeds (Phase 7 Part 0).
   *
   * - `'spaces'` (default): GFM-canonical hard break — two trailing spaces
   *   followed by `\n` (`"  \n"`). Round-trips losslessly through remark.
   * - `'html'`: inline `<br>` tag. Slightly more visible in source view
   *   and immune to editor whitespace trimming. Recommended for the
   *   LFM (LLM-Flavored Markdown) flavour exposed by the editor's
   *   "source" toggle.
   *
   * Does not affect how soft breaks are rendered inside table cells —
   * those always use inline `<br>` because GFM tables forbid raw `\n`.
   *
   * @default 'spaces'
   */
  softBreakStyle?: 'spaces' | 'html';

  /**
   * Strip trailing newlines from the final output.
   *
   * Useful when serialising a single block (e.g. one table for inline
   * editing) where the GFM padding (blank line after a table, trailing
   * paragraph newline, etc.) is not wanted. The internal structure of the
   * markdown is unaffected — only trailing `\n+` at the very end of the
   * returned string is removed.
   *
   * @default false
   */
  trimTrailingNewlines?: boolean;

  /**
   * Wraps a run of inline content that shares the same style attributes
   * (`color`, `background`, `font`, `size`). Adjacent ops with an equal style
   * form one run; their marks stay inside the wrapper.
   *
   * @default `<span style="…">…</span>`
   */
  inlineStyleWrapper?: InlineStyleWrapper;

  /**
   * Writes the fill of a pipe-table cell (`table-cell-background`, `CellData.background`).
   * Since 1.47.0.
   *
   * @default `<span style="background-color: …">…</span>` around the whole cell
   */
  cellBackgroundWrapper?: CellBackgroundWrapper;
}

/** Style attributes written as one wrapper around a run of inline content. */
export interface InlineStyle {
  color?: string;
  background?: string;
  font?: string;
  size?: string;
}

export type InlineStyleWrapper = (content: string, style: InlineStyle) => string;

const INLINE_STYLE_KEYS = ['color', 'background', 'font', 'size'] as const;

/** Style attributes of an op, or `null` when it has none. */
export function inlineStyleOf(attributes: AttributeMap | undefined): InlineStyle | null {
  if (!attributes) return null;
  const style: InlineStyle = {};
  for (const key of INLINE_STYLE_KEYS) {
    const value = attributes[key];
    if (typeof value === 'string') style[key] = value;
  }
  return Object.keys(style).length > 0 ? style : null;
}

/** Default wrapper: `<span style="color: …; font-family: …">`. */
export const spanInlineStyleWrapper: InlineStyleWrapper = (content, style) => {
  const props: string[] = [];
  if (style.color) props.push(`color: ${style.color}`);
  if (style.background) props.push(`background-color: ${style.background}`);
  if (style.font) props.push(`font-family: ${style.font}`);
  if (style.size) props.push(`font-size: ${style.size}`);
  return `<span style="${props.join('; ')}">${content}</span>`;
};

function inlineStyleKey(style: InlineStyle | null): string {
  return style ? INLINE_STYLE_KEYS.map((k) => style[k] ?? '').join('\u0000') : '';
}

/** Wrapper of the running `deltaToMarkdown` call; restored after nested calls. */
let currentInlineStyleWrapper: InlineStyleWrapper = spanInlineStyleWrapper;
let currentCellBackgroundWrapper: CellBackgroundWrapper = spanCellBackgroundWrapper;

function withoutInlineStyle(attributes: AttributeMap | undefined): AttributeMap | undefined {
  if (!attributes) return attributes;
  const rest: AttributeMap = { ...attributes };
  for (const key of INLINE_STYLE_KEYS) delete rest[key];
  return rest;
}

/**
 * Line data for processing
 */
interface Line {
  ops: InsertOp[];
  attributes: AttributeMap;
}

/**
 * Convert Delta to Markdown
 *
 * @param delta - The Delta document to convert
 * @param options - Conversion options
 * @returns Markdown string
 *
 * @example
 * ```typescript
 * const delta = new Delta()
 *   .insert('Hello', { bold: true })
 *   .insert(' World\n');
 *
 * const md = deltaToMarkdown(delta);
 * // '**Hello** World\n'
 * ```
 */
export function deltaToMarkdown(delta: Delta, options: DeltaToMarkdownOptions = {}): string {
  const outerWrapper = currentInlineStyleWrapper;
  const outerCellWrapper = currentCellBackgroundWrapper;
  currentInlineStyleWrapper = options.inlineStyleWrapper ?? spanInlineStyleWrapper;
  currentCellBackgroundWrapper = options.cellBackgroundWrapper ?? spanCellBackgroundWrapper;
  try {
    return deltaToMarkdownInner(delta, options);
  } finally {
    currentInlineStyleWrapper = outerWrapper;
    currentCellBackgroundWrapper = outerCellWrapper;
  }
}

function deltaToMarkdownInner(delta: Delta, options: DeltaToMarkdownOptions): string {
  const {
    strict = false,
    preserveEmptyLines = false,
    mathSyntax = 'dollar',
    mathBlock = true,
    embedRenderers = {},
    blockHandlers,
    prettyHtml = false,
    registry,
    softBreakStyle = 'spaces',
    trimTrailingNewlines = false,
    codeWidgetEmbedUrl,
  } = options;
  const useLatexDelimiters = mathSyntax === 'latex';

  // Split ops into lines
  const lines = splitIntoLines(delta.ops);

  // Track list state for proper numbering
  let orderedListIndex = 0;
  let lastListType: string | null = null;
  // One counter per nest level: a parent item after its children continues the parent's count.
  let listCounters: Array<{ type: string; n: number }> = [];
  let lastWasBlockquote = false;

  const result: string[] = [];
  let lastKind: 'paragraph' | 'heading' | 'other' = 'other';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const attrs = line.attributes;
    const isBlockquote = !!attrs.blockquote;
    if (
      (attrs.header != null || lastKind === 'heading') &&
      line.ops.length > 0 &&
      result.length > 0 &&
      result[result.length - 1] !== ''
    ) {
      result.push('');
    }

    // Quiz plate → the same HTML the editor round-trips (alpha markers + roles).
    const quizId = readQuizId(attrs);
    if (quizId) {
      const quizLines: Line[] = [];
      for (let j = i; j < lines.length; j++) {
        const next = lines[j];
        if (!next || readQuizId(next.attributes) !== quizId) break;
        quizLines.push(next);
      }
      const lastLine = result[result.length - 1];
      if (lastLine !== undefined && lastLine !== '') result.push('');
      result.push(quizRunToHtml(quizLines));
      result.push('');
      i += quizLines.length - 1;
      lastListType = null;
      orderedListIndex = 0;
      lastWasBlockquote = false;
      lastKind = 'other';
      continue;
    }

    // Accordion run → nested <details>; wins over other block formats.
    if (hasAccordionAttributes(attrs)) {
      const accordionLines: Line[] = [];
      for (let j = i; j < lines.length; j++) {
        const next = lines[j];
        if (!next || !hasAccordionAttributes(next.attributes)) break;
        accordionLines.push(next);
      }
      const lastLine = result[result.length - 1];
      if (lastLine !== undefined && lastLine !== '') result.push('');
      renderAccordionMarkdown(
        buildAccordionTree(accordionLines, (l) => l.attributes),
        result,
        (l) =>
          renderLineContent(
            l.ops,
            embedRenderers,
            false,
            useLatexDelimiters,
            blockHandlers,
            prettyHtml,
            registry,
            softBreakStyle,
            false,
            codeWidgetEmbedUrl,
          ),
        (l) => renderAccordionSummaryHtml(l, registry, codeWidgetEmbedUrl),
      );
      i += accordionLines.length - 1;
      lastListType = null;
      orderedListIndex = 0;
      lastWasBlockquote = false;
      lastKind = 'other';
      continue;
    }

    // Check for table - needs special handling (group adjacent table lines)
    if (typeof attrs['table-row'] === 'number' && typeof attrs['table-col'] === 'number') {
      const tableLines = collectAdjacentTableLines(lines, i);
      result.push(
        renderMarkdownTable(
          tableLines,
          embedRenderers,
          useLatexDelimiters,
          registry,
          softBreakStyle,
        ),
      );
      result.push(''); // Blank line after table — GFM requires it to end the table block
      i += tableLines.length - 1;
      lastListType = null;
      orderedListIndex = 0;
      lastWasBlockquote = false;
      lastKind = 'other';
      continue;
    }

    // Check for code block - needs special handling
    if (attrs['code-block']) {
      if (lastWasBlockquote) {
        result.push('');
        lastWasBlockquote = false;
      }
      const codeLines = collectCodeBlock(lines, i);
      const language = getCodeBlockLanguage(attrs);
      const code = codeLines
        .map((l) =>
          renderLineContent(
            l.ops,
            embedRenderers,
            true,
            false,
            blockHandlers,
            false,
            registry,
            softBreakStyle,
            false,
            codeWidgetEmbedUrl,
          ),
        )
        .join('\n');

      if (language === 'math') {
        if (mathBlock === false) {
          // Render display math as inline $...$ on its own line
          // Blank lines around ensure it's not absorbed by adjacent lists/paragraphs
          result.push('');
          result.push(`$${code}$`);
          result.push('');
        } else if (useLatexDelimiters) {
          // Use \[...\] for display math in LaTeX mode
          result.push(`\\[\n${code}\n\\]`);
        } else {
          // Default: GFM code block ```math
          result.push(renderCodeBlock(code, language));
        }
      } else {
        result.push(renderCodeBlock(code, language));
      }

      i += codeLines.length - 1; // Skip processed lines
      lastListType = null;
      orderedListIndex = 0;
      lastKind = 'other';
      continue;
    }

    // Insert blank line at blockquote boundary to prevent lazy continuation
    if (lastWasBlockquote && !isBlockquote) {
      result.push('');
    } else if (!lastWasBlockquote && isBlockquote && result.length > 0) {
      // Also add blank line before blockquote if preceded by content
      const lastLine = result[result.length - 1];
      if (lastLine !== undefined && lastLine !== '') {
        result.push('');
      }
    }

    // Handle list numbering reset
    const listType = typeof attrs.list === 'string' ? attrs.list : undefined;
    const indent = typeof attrs.indent === 'number' ? attrs.indent : 0;

    if (listType) {
      if (lastListType === null) listCounters = [];
      if (listCounters.length > indent + 1) listCounters.length = indent + 1;
      const level = listCounters[indent];
      const counter = level && level.type === listType ? level : { type: listType, n: 0 };
      if (listType === 'ordered' || listType === 'alpha') counter.n++;
      listCounters[indent] = counter;
      orderedListIndex = counter.n;
    } else {
      lastListType = null;
      orderedListIndex = 0;
    }

    // A formula alone in an unformatted paragraph is display math. Table
    // cells, containers and custom renderers keep their existing paths.
    const sole = line.ops.length === 1 ? line.ops[0] : undefined;
    if (
      sole &&
      isInsert(sole) &&
      typeof sole.insert === 'object' &&
      typeof sole.insert.formula === 'string' &&
      Object.keys(sole.insert).length === 1 &&
      !sole.attributes &&
      Object.keys(attrs).length === 0 &&
      !embedRenderers.formula &&
      !registry?.get('formula')
    ) {
      const previous = result[result.length - 1];
      if (previous !== undefined && previous !== '') result.push('');
      result.push(
        useLatexDelimiters ? `\\[\n${sole.insert.formula}\n\\]` : `$$\n${sole.insert.formula}\n$$`,
      );
      result.push('');
      lastWasBlockquote = false;
      lastListType = null;
      orderedListIndex = 0;
      lastKind = 'other';
      continue;
    }

    // Render line content
    const content = renderLineContent(
      line.ops,
      embedRenderers,
      false,
      useLatexDelimiters,
      blockHandlers,
      prettyHtml,
      registry,
      softBreakStyle,
      false,
      codeWidgetEmbedUrl,
    );

    // Handle empty lines
    if (!content && !hasBlockFormat(attrs)) {
      // Empty line with no block formatting
      result.push(preserveEmptyLines ? '<br>' : '');
      lastWasBlockquote = false;
      lastKind = 'other';
      continue;
    }

    // Apply block formatting. Only two adjacent ordinary paragraphs get an
    // explicit Markdown separator; list items and special blocks stay tight.
    const plainParagraph = !listType && !hasBlockFormat(attrs) && !isBlockquote;
    if (plainParagraph && lastKind === 'paragraph' && result[result.length - 1] !== '') {
      result.push('');
    }
    const markdown = renderBlockFormat(content, attrs, orderedListIndex, strict);
    result.push(markdown);
    lastKind = attrs.header != null ? 'heading' : plainParagraph ? 'paragraph' : 'other';

    // After a standalone <img> tag (floated/sized image), add a blank line so
    // CommonMark type-7 HTML block terminates before the next paragraph.
    if (/^<img\s/.test(content) && !hasBlockFormat(attrs)) {
      result.push('');
    }

    lastListType = listType ?? null;
    lastWasBlockquote = isBlockquote;
  }

  const md = result.join('\n');
  return trimTrailingNewlines ? md.replace(/\n+$/, '') : md;
}

/**
 * Accordion tree → Markdown lines. Titles become `<details>` + `<summary>`
 * (inline HTML), body lines are Markdown paragraphs separated by blank lines
 * so CommonMark ends each HTML block; an empty body line is `<br>`.
 */
function renderAccordionMarkdown(
  nodes: AccordionNode<Line>[],
  result: string[],
  renderContent: (line: Line) => string,
  renderSummary: (line: Line) => string,
): void {
  for (const node of nodes) {
    if (node.kind === 'line') {
      result.push(renderContent(node.line) || '<br>');
      result.push('');
      continue;
    }
    result.push(node.info.collapsed ? '<details>' : '<details open>');
    result.push(`<summary>${renderSummary(node.line)}</summary>`);
    result.push('');
    renderAccordionMarkdown(node.children, result, renderContent, renderSummary);
    result.push('</details>');
    result.push('');
  }
}

/** One quiz plate as the HTML block `htmlToDelta` already understands. */
function quizRunToHtml(lines: Line[]): string {
  const delta = new Delta();
  for (const line of lines) {
    for (const op of line.ops) {
      if (typeof op.insert !== 'string') continue;
      if (op.attributes && Object.keys(op.attributes).length > 0) {
        delta.insert(op.insert, op.attributes);
      } else {
        delta.insert(op.insert);
      }
    }
    delta.insert('\n', line.attributes);
  }
  return deltaToHtml(delta, { hierarchicalNumbers: true });
}

/** Title line as inline HTML for `<summary>` (Markdown is not parsed there). */
function renderAccordionSummaryHtml(
  line: Line,
  registry: Registry | undefined,
  codeWidgetEmbedUrl: CodeWidgetEmbedUrlFn | undefined,
): string {
  const html = deltaToHtml(new Delta([...line.ops, { insert: '\n' }]), {
    ...(registry ? { registry } : {}),
    ...(codeWidgetEmbedUrl ? { codeWidgetEmbedUrl } : {}),
  });
  const match = /^<p[^>]*>([\s\S]*)<\/p>$/.exec(html);
  const inner = match ? match[1]! : html;
  return inner === '<br>' ? '' : inner;
}

/**
 * Check if attributes contain any block formatting
 */
function hasBlockFormat(attrs: AttributeMap): boolean {
  return !!(
    attrs.header ||
    attrs.list ||
    attrs.blockquote ||
    attrs['code-block'] ||
    attrs.align ||
    attrs.indent
  );
}

/**
 * Split ops into lines based on newline characters
 */
function splitIntoLines(ops: Op[]): Line[] {
  const lines: Line[] = [];
  let currentOps: InsertOp[] = [];

  for (const op of ops) {
    if (!isInsert(op)) continue;

    const opAttrs: AttributeMap = op.attributes ?? {};

    if (isTextInsert(op)) {
      const text: string = op.insert;
      const parts: string[] = text.split('\n');

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part === undefined) continue;

        // Add text content to current line (with inline attributes only)
        if (part.length > 0) {
          const newOp: InsertOp = { insert: part };
          // Only copy inline attributes, not block attributes
          const inlineAttrs: AttributeMap = {};
          for (const [key, value] of Object.entries(opAttrs)) {
            // Skip block attributes
            if (
              ![
                'header',
                'blockquote',
                'code-block',
                'list',
                'indent',
                'align',
                'direction',
                'table-row',
                'table-col',
                'table-header',
                'table-col-align',
                'table-cell-background',
                ACCORDION_ATTR,
                ACCORDION_COLLAPSED_ATTR,
                ACCORDION_BODY_ATTR,
              ].includes(key)
            ) {
              inlineAttrs[key] = value;
            }
          }
          if (Object.keys(inlineAttrs).length > 0) {
            newOp.attributes = inlineAttrs;
          }
          currentOps.push(newOp);
        }

        // If not the last part, this is a line break
        if (i < parts.length - 1) {
          lines.push({
            ops: currentOps,
            attributes: opAttrs, // Line attributes come from the \n op
          });
          currentOps = [];
        }
      }
    } else {
      // Embed
      currentOps.push(op);
    }
  }

  // Don't forget the last line if there's content
  if (currentOps.length > 0) {
    lines.push({ ops: currentOps, attributes: {} });
  }

  return lines;
}

/**
 * Collect consecutive code block lines that belong to the SAME block.
 *
 * A block is delimited by both its language AND its `code-block-id`, so two
 * adjacent blocks are emitted as two separate fences (which survive a markdown
 * round-trip). Lines without an id group by language alone (legacy documents).
 */
function collectCodeBlock(lines: Line[], startIndex: number): Line[] {
  const codeLines: Line[] = [];
  const startLine = lines[startIndex];
  if (!startLine) return codeLines;

  const startLang = getCodeBlockLanguage(startLine.attributes);
  const startId = getCodeBlockId(startLine.attributes);

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.attributes['code-block']) break;

    const lang = getCodeBlockLanguage(line.attributes);
    const id = getCodeBlockId(line.attributes);
    if (i > startIndex && (lang !== startLang || id !== startId)) break;

    codeLines.push(line);
  }

  return codeLines;
}

/**
 * Table cell data for Markdown rendering
 */
interface MdTableCell {
  ops: InsertOp[];
  colAlign?: string | undefined;
  background?: string | undefined;
}

/**
 * Render a group of table lines as a GFM Markdown table
 */
function renderMarkdownTable(
  tableLines: Line[],
  embedRenderers: Record<string, (value: unknown, attrs?: AttributeMap) => string>,
  useLatexDelimiters: boolean = false,
  registry?: Registry,
  softBreakStyle: 'spaces' | 'html' = 'spaces',
): string {
  // Group by row
  const rows = new Map<number, { isHeader: boolean; cells: Map<number, MdTableCell> }>();

  for (const line of tableLines) {
    const attrs = line.attributes;
    const rowIdx = attrs['table-row'] as number;
    const colIdx = attrs['table-col'] as number;

    if (!rows.has(rowIdx)) {
      rows.set(rowIdx, { isHeader: !!attrs['table-header'], cells: new Map() });
    }

    const row = rows.get(rowIdx)!;
    if (attrs['table-header']) row.isHeader = true;
    row.cells.set(colIdx, {
      ops: line.ops,
      colAlign: typeof attrs['table-col-align'] === 'string' ? attrs['table-col-align'] : undefined,
      background: parseCellBackground(attrs['table-cell-background']) ?? undefined,
    });
  }

  // Sort rows by index
  const sortedRows = [...rows.entries()].sort((a, b) => a[0] - b[0]);

  // Determine max columns
  let maxCol = 0;
  for (const [, row] of sortedRows) {
    for (const colIdx of row.cells.keys()) {
      if (colIdx > maxCol) maxCol = colIdx;
    }
  }

  // Separate header and body rows
  const headerRows = sortedRows.filter(([, r]) => r.isHeader);
  const bodyRows = sortedRows.filter(([, r]) => !r.isHeader);

  // Collect column alignments from header row (or first row)
  const colAligns: (string | undefined)[] = [];
  const alignSource = headerRows.length > 0 ? headerRows : bodyRows;
  if (alignSource.length > 0) {
    const firstRow = alignSource[0]!;
    for (let col = 0; col <= maxCol; col++) {
      const cell = firstRow[1].cells.get(col);
      colAligns.push(cell?.colAlign);
    }
  }

  const mdLines: string[] = [];

  // If there's a header, render it + separator
  if (headerRows.length > 0) {
    for (const [, row] of headerRows) {
      mdLines.push(
        renderMdRow(
          row.cells,
          maxCol,
          embedRenderers,
          useLatexDelimiters,
          registry,
          softBreakStyle,
          true,
        ),
      );
    }
    mdLines.push(renderMdSeparator(maxCol, colAligns));
  } else {
    // No header: render a synthetic empty header + separator (GFM requires header)
    const emptyRow = new Map<number, MdTableCell>();
    for (let col = 0; col <= maxCol; col++) {
      emptyRow.set(col, { ops: [] });
    }
    mdLines.push(
      renderMdRow(
        emptyRow,
        maxCol,
        embedRenderers,
        useLatexDelimiters,
        registry,
        softBreakStyle,
        false,
      ),
    );
    mdLines.push(renderMdSeparator(maxCol, colAligns));
  }

  // Render body rows
  for (const [, row] of bodyRows) {
    mdLines.push(
      renderMdRow(
        row.cells,
        maxCol,
        embedRenderers,
        useLatexDelimiters,
        registry,
        softBreakStyle,
        false,
      ),
    );
  }

  return mdLines.join('\n');
}

/**
 * Render a single GFM table row
 */
function renderMdRow(
  cells: Map<number, MdTableCell>,
  maxCol: number,
  embedRenderers: Record<string, (value: unknown, attrs?: AttributeMap) => string>,
  useLatexDelimiters: boolean = false,
  registry?: Registry,
  softBreakStyle: 'spaces' | 'html' = 'spaces',
  isHeaderRow: boolean = false,
): string {
  const parts: string[] = [];
  for (let col = 0; col <= maxCol; col++) {
    const cell = cells.get(col);
    let content = cell
      ? renderLineContent(
          cell.ops,
          embedRenderers,
          false,
          useLatexDelimiters,
          undefined,
          false,
          registry,
          softBreakStyle,
          true, // inTableCell — softBreak must use <br>, never "  \n"
        )
      : '';
    if (isHeaderRow) content = serializeHeaderCell(content);
    if (cell?.background) content = currentCellBackgroundWrapper(content, cell.background);
    // Escape pipe characters in cell content
    parts.push(content.replace(/\|/g, '\\|'));
  }
  return '| ' + parts.join(' | ') + ' |';
}

/**
 * Render the GFM separator row (with alignment)
 */
function renderMdSeparator(maxCol: number, colAligns: (string | undefined)[]): string {
  const parts: string[] = [];
  for (let col = 0; col <= maxCol; col++) {
    const align = colAligns[col];
    if (align === 'center') {
      parts.push(':---:');
    } else if (align === 'right') {
      parts.push('---:');
    } else if (align === 'left') {
      parts.push(':---');
    } else {
      parts.push('---');
    }
  }
  return '| ' + parts.join(' | ') + ' |';
}

/**
 * Get code block language from attributes
 */
function getCodeBlockLanguage(attributes: AttributeMap): string | undefined {
  const codeBlock = attributes['code-block'];
  if (typeof codeBlock === 'string' && codeBlock !== 'true') {
    return codeBlock;
  }
  return undefined;
}

/**
 * Get the per-block identity (`code-block-id`) used to keep two adjacent code
 * blocks of the same language as separate fences.
 */
function getCodeBlockId(attributes: AttributeMap): string | undefined {
  const id = attributes['code-block-id'];
  return typeof id === 'string' ? id : undefined;
}

/**
 * Render inline content of a line
 */
function renderLineContent(
  ops: InsertOp[],
  embedRenderers: Record<string, (value: unknown, attrs?: AttributeMap) => string>,
  inCodeBlock: boolean,
  useLatexDelimiters: boolean = false,
  blockHandlers?: BlockHandlerRegistry,
  prettyHtml: boolean = false,
  registry?: Registry,
  softBreakStyle: 'spaces' | 'html' = 'spaces',
  inTableCell: boolean = false,
  codeWidgetEmbedUrl?: CodeWidgetEmbedUrlFn,
): string {
  let result = '';
  // Run of ops sharing one inline style — wrapped once, marks inside.
  let run = '';
  let runStyle: InlineStyle | null = null;
  let runKey = '';
  const flushRun = (): void => {
    if (run) result += runStyle ? currentInlineStyleWrapper(run, runStyle) : run;
    run = '';
  };

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    const fullAttrs: AttributeMap | undefined = op.attributes;
    const style = inCodeBlock ? null : inlineStyleOf(fullAttrs);
    const key = inlineStyleKey(style);
    if (key !== runKey) {
      flushRun();
      runStyle = style;
      runKey = key;
    }
    const attrs = style ? withoutInlineStyle(fullAttrs) : fullAttrs;

    if (isTextInsert(op)) {
      const text: string = op.insert;
      if (inCodeBlock) {
        // Don't escape or format in code blocks
        run += text;
      } else {
        const intraword =
          !!attrs?.italic &&
          (touchesWordChar(ops[i - 1], 'end') || touchesWordChar(ops[i + 1], 'start'));
        run += renderInlineText(text, attrs, intraword);
      }
    } else if (isEmbedInsert(op)) {
      const embed: Record<string, unknown> = op.insert;
      run += renderEmbed(
        embed,
        attrs,
        embedRenderers,
        useLatexDelimiters,
        blockHandlers,
        prettyHtml,
        registry,
        softBreakStyle,
        inTableCell,
        codeWidgetEmbedUrl,
      );
    }
  }
  flushRun();

  return result;
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

/**
 * Whether a neighbouring non-italic text op meets the italic run with a letter or digit.
 * `_` cannot open or close emphasis inside a word (CommonMark 6.2), `*` can.
 */
function touchesWordChar(op: InsertOp | undefined, side: 'start' | 'end'): boolean {
  if (!op || !isTextInsert(op) || op.attributes?.italic) return false;
  const text: string = op.insert;
  const ch = side === 'start' ? text[0] : text[text.length - 1];
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

/**
 * Render inline text with formatting
 */
function renderInlineText(
  text: string,
  attributes?: AttributeMap,
  intraword: boolean = false,
): string {
  if (!attributes || Object.keys(attributes).length === 0) {
    return escapeMarkdown(text);
  }

  // Handle link specially (wraps everything)
  const link = typeof attributes.link === 'string' ? attributes.link : undefined;

  // Escape text first (skip for inline code — backtick content is literal)
  let result = attributes.code ? text : escapeMarkdown(text);

  // Apply inline formats in order (inner to outer for wrapping)
  // We iterate in reverse so outer formats wrap inner ones
  for (let i = MD_INLINE_FORMAT_ORDER.length - 1; i >= 0; i--) {
    const format = MD_INLINE_FORMAT_ORDER[i];
    if (!format || !attributes[format]) continue;

    const syntax =
      format === 'italic' && intraword ? INTRAWORD_ITALIC_SYNTAX : INLINE_FORMAT_SYNTAX[format];
    if (syntax) {
      result = `${syntax.prefix}${result}${syntax.suffix}`;
    }
  }

  // Apply link last (outermost, before style spans)
  if (link) {
    result = renderLink(result, link);
  }

  // Style attributes wrap outermost
  const style = inlineStyleOf(attributes);
  if (style) result = currentInlineStyleWrapper(result, style);

  return result;
}

/**
 * Render an embed to Markdown
 */
function renderEmbed(
  embed: Record<string, unknown>,
  attributes: AttributeMap | undefined,
  customRenderers: Record<string, (value: unknown, attrs?: AttributeMap) => string>,
  useLatexDelimiters: boolean = false,
  blockHandlers?: BlockHandlerRegistry,
  prettyHtml: boolean = false,
  registry?: Registry,
  softBreakStyle: 'spaces' | 'html' = 'spaces',
  inTableCell: boolean = false,
  codeWidgetEmbedUrl?: CodeWidgetEmbedUrlFn,
): string {
  const entries = Object.entries(embed);
  if (entries.length === 0) return '';

  const firstEntry = entries[0];
  if (!firstEntry) return '';

  const embedType: string = firstEntry[0];
  const embedValue: unknown = firstEntry[1];

  // Soft line break (Phase 7 Part 0) — handled here (before registry
  // / custom-renderer lookup) so the caller-controlled `softBreakStyle`
  // option always wins over any registered `Format.toMarkdown`.
  // Inside table cells, GFM forbids raw `\n`, so the embed is always
  // rendered as inline `<br>` regardless of the style preference.
  if (embedType === 'softBreak') {
    if (inTableCell) return '<br>';
    return softBreakStyle === 'html' ? '<br>' : '  \n';
  }

  // Handle block embeds via BlockHandler
  if (embedType === 'block' && blockHandlers) {
    const blockData = embedValue as Record<string, unknown>;
    if (blockData && typeof blockData.type === 'string') {
      const handler = blockHandlers.get(blockData.type);
      if (handler) {
        const opAttrs = attributes ? { opAttributes: attributes as Record<string, unknown> } : {};

        // Try toMarkdown first — renderDelta produces Markdown
        if (handler.toMarkdown) {
          const mdContext: BlockContext = {
            registry: undefined as never,
            renderDelta: (ops: Op[]): string => deltaToMarkdown(new Delta(ops), { blockHandlers }),
            wrapCellBackground: currentCellBackgroundWrapper,
            ...opAttrs,
          };
          const md = handler.toMarkdown(blockData, mdContext);
          if (md !== null) return md;
        }

        // Fallback: render as HTML directly in Markdown (valid per CommonMark).
        // renderDelta must produce HTML so cell content is proper HTML, not
        // Markdown syntax that would be lost during htmlToDelta roundtrip.
        const htmlContext: BlockContext = {
          registry: undefined as never,
          ...(prettyHtml ? { options: { pretty: true } } : {}),
          renderDelta: (ops: Op[]): string =>
            deltaToHtml(new Delta(ops), { blockHandlers, pretty: prettyHtml }),
          ...opAttrs,
        };
        return '\n' + handler.toHtml(blockData, htmlContext) + '\n';
      }
    }
    return '';
  }

  // Check for custom renderer
  const customRenderer = customRenderers[embedType];
  if (customRenderer) {
    return customRenderer(embedValue, attributes);
  }

  // Check registry format toMarkdown() / render() fallback
  if (registry) {
    const format = registry.get(embedType);
    if (format) {
      // Try toMarkdown first
      if (format.toMarkdown) {
        const md = format.toMarkdown(embedValue, attributes);
        if (md !== null) return md;
      }
      // Fallback to render() as HTML-in-Markdown
      if (format.render) {
        return format.render(
          embedValue,
          attributes,
          codeWidgetEmbedUrl != null ? { codeWidgetEmbedUrl } : undefined,
        );
      }
    }
  }

  // Built-in embed handling
  if (embedType === 'image') {
    const src = typeof embedValue === 'string' ? embedValue : '';
    const alt = typeof attributes?.alt === 'string' ? attributes.alt : undefined;
    const title = typeof attributes?.title === 'string' ? attributes.title : undefined;

    // When float/width/height are present, use HTML <img> to preserve attributes
    const hasFloat =
      attributes?.float != null &&
      typeof attributes.float === 'string' &&
      attributes.float !== 'none';
    const hasWidth = attributes?.width != null;
    const hasHeight = attributes?.height != null;

    if (hasFloat || hasWidth || hasHeight) {
      const altAttr = alt ? ` alt="${escapeHtml(alt)}"` : '';
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      const floatAttr = hasFloat ? ` data-float="${escapeHtml(String(attributes.float))}"` : '';
      const widthAttr = hasWidth ? ` width="${escapeHtml(String(attributes.width))}"` : '';
      const heightAttr = hasHeight ? ` height="${escapeHtml(String(attributes.height))}"` : '';
      return `<img src="${escapeHtml(src)}"${altAttr}${titleAttr}${floatAttr}${widthAttr}${heightAttr}>`;
    }

    return renderImage(src, alt, title);
  }

  if (embedType === 'video') {
    const src = typeof embedValue === 'string' ? embedValue : '';

    // When float/width/height are present, use HTML to preserve attributes
    const hasFloat =
      attributes?.float != null &&
      typeof attributes.float === 'string' &&
      attributes.float !== 'none';
    const hasWidth = attributes?.width != null;
    const hasHeight = attributes?.height != null;

    if (hasFloat || hasWidth || hasHeight) {
      const floatAttr = hasFloat ? ` data-float="${escapeHtml(String(attributes.float))}"` : '';
      const styles: string[] = [];
      if (hasWidth) {
        const w =
          typeof attributes.width === 'string' || typeof attributes.width === 'number'
            ? String(attributes.width)
            : '';
        if (w && w !== 'auto') styles.push(`width: ${/^\d+$/.test(w) ? w + 'px' : w}`);
      }
      if (hasHeight) {
        const h =
          typeof attributes.height === 'string' || typeof attributes.height === 'number'
            ? String(attributes.height)
            : '';
        if (h && h !== 'auto') styles.push(`height: ${/^\d+$/.test(h) ? h + 'px' : h}`);
      }
      const styleAttr = styles.length > 0 ? ` style="${styles.join('; ')}"` : '';
      const embedSrc = toVideoEmbedUrl(src);
      if (embedSrc) {
        return `<iframe src="${escapeHtml(embedSrc)}" frameborder="0" allowfullscreen${floatAttr}${styleAttr}></iframe>`;
      }
      return `<video src="${escapeHtml(src)}" controls${floatAttr}${styleAttr}></video>`;
    }

    // Simple video without attributes → readable Markdown (like images)
    const videoTitle = typeof attributes?.title === 'string' ? attributes.title : undefined;
    return `![Video](${src}${markdownTitle(videoTitle)})`;
  }

  if (embedType === 'audio') {
    const src = typeof embedValue === 'string' ? embedValue : '';
    const audioTitle = typeof attributes?.title === 'string' ? attributes.title : undefined;
    return `![Audio](${src}${markdownTitle(audioTitle)})`;
  }

  // Code Widget embed (Phase 8 Part 3.5) — mirrors video's float/width/height
  // handling. When attributes are present, emit HTML with the data-code-widget
  // marker so HTML → Delta routes it back to codeWidget (not video).
  if (embedType === 'codeWidget') {
    const src = typeof embedValue === 'string' ? embedValue : '';

    const hasFloat =
      attributes?.float != null &&
      typeof attributes.float === 'string' &&
      attributes.float !== 'none';
    const hasWidth = attributes?.width != null;
    const hasHeight = attributes?.height != null;

    if (hasFloat || hasWidth || hasHeight) {
      const floatAttr = hasFloat ? ` data-float="${escapeHtml(String(attributes.float))}"` : '';
      const styles: string[] = [];
      if (hasWidth) {
        const w =
          typeof attributes.width === 'string' || typeof attributes.width === 'number'
            ? String(attributes.width)
            : '';
        if (w && w !== 'auto') styles.push(`width: ${/^\d+$/.test(w) ? w + 'px' : w}`);
      }
      if (hasHeight) {
        const h =
          typeof attributes.height === 'string' || typeof attributes.height === 'number'
            ? String(attributes.height)
            : '';
        if (h && h !== 'auto') styles.push(`height: ${/^\d+$/.test(h) ? h + 'px' : h}`);
      }
      const styleAttr = styles.length > 0 ? ` style="${styles.join('; ')}"` : '';
      const embedSrc = codeWidgetEmbedUrl ? codeWidgetEmbedUrl(src) : src;
      return `<iframe data-code-widget src="${escapeHtml(embedSrc)}" frameborder="0" allowfullscreen${floatAttr}${styleAttr}></iframe>`;
    }

    // Simple widget without attributes → readable Markdown (like images)
    return `![Widget](${src})`;
  }

  if (embedType === 'formula') {
    const latex = typeof embedValue === 'string' ? embedValue : '';
    return useLatexDelimiters ? `\\(${latex}\\)` : `$${latex}$`;
  }

  if (embedType === 'diagram') {
    // Diagram embed → render as fenced code block with appropriate language
    const source = typeof embedValue === 'string' ? embedValue : '';
    const lang = source.trimStart().startsWith('@startuml') ? 'plantuml' : 'mermaid';
    return `\n\`\`\`${lang}\n${source}\n\`\`\`\n`;
  }

  if (embedType === 'drawio') {
    // Draw.io embeds use image-like syntax in Markdown (file reference)
    const src = typeof embedValue === 'string' ? embedValue : '';
    const alt = typeof attributes?.alt === 'string' ? attributes.alt : undefined;
    return renderImage(src, alt);
  }

  if (embedType === 'footnote-ref') {
    // Footnote reference: [^id]
    const id = typeof embedValue === 'string' ? embedValue : String(embedValue);
    return `[^${id}]`;
  }

  if (embedType === 'divider') {
    return '\n---\n';
  }

  // Unknown embed - skip
  return '';
}

/**
 * Render block formatting (headers, lists, etc.)
 */
function renderBlockFormat(
  content: string,
  attributes: AttributeMap,
  orderedIndex: number,
  _strict: boolean,
): string {
  const indent = typeof attributes.indent === 'number' ? attributes.indent : 0;
  const indentPrefix = getIndentPrefix(indent);

  // Header
  const header = typeof attributes.header === 'number' ? attributes.header : undefined;
  if (header) {
    const prefixFn = BLOCK_FORMAT_PREFIX.header;
    if (typeof prefixFn === 'function') {
      let line = prefixFn(header) + content;
      // The flag rides as an attribute. The digits are painted later, not stored.
      const headerNumbered = attributes['header-numbered'];
      if (headerNumbered === true || headerNumbered === false) {
        line += ` {header-numbered="${headerNumbered ? 'true' : 'false'}"}`;
      }
      // Append custom header-id if present. It stays last so `{#id}` still matches.
      const headerId = attributes['header-id'];
      if (typeof headerId === 'string' && headerId.length > 0) {
        line += ` {#${headerId}}`;
      }
      return line;
    }
  }

  // Blockquote
  if (attributes.blockquote) {
    return '> ' + content;
  }

  // List
  const listType = typeof attributes.list === 'string' ? attributes.list : undefined;
  if (listType) {
    const prefixDef = LIST_TYPE_PREFIX[listType];
    let prefix: string;

    if (typeof prefixDef === 'function') {
      prefix = prefixDef(orderedIndex - 1);
    } else if (prefixDef) {
      prefix = prefixDef;
    } else {
      prefix = '- ';
    }

    return indentPrefix + prefix + content;
  }

  // Align - not supported in basic Markdown, skip
  // content remains unchanged

  // Regular paragraph
  return content;
}
