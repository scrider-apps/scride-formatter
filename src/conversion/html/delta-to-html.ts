/**
 * Delta → HTML Conversion
 *
 * Converts a Delta document to an HTML string.
 */

import { deepEqual, Delta, isInsert, isEmbedInsert } from '@scrider/delta';
import {
  COLUMN_SECTION_ATTR,
  isColumnSection,
  type ColumnSection,
} from '../../schema/formats/block/column-section';
import type { Op, AttributeMap } from '@scrider/delta';
import type { BlockHandlerRegistry } from '../../schema/BlockHandlerRegistry';
import type { BlockContext } from '../../schema/BlockHandler';
import type { Registry } from '../../schema/Registry';
import type {
  CodeWidgetEmbedUrlFn,
  EmbedIsolationOptions,
  FormatRenderContext,
} from '../../schema/Format';
import {
  INLINE_FORMAT_ORDER,
  INLINE_FORMAT_TAGS,
  INLINE_STYLE_FORMATS,
  BLOCK_FORMAT_TAGS,
  LIST_WRAPPER_TAGS,
  listWrapperFamily,
  EMBED_RENDERERS,
  escapeHtml,
} from './config';
import { slugifyWithDedup } from '../utils/slugify';
import {
  blockPresentationStyleParts,
  blockTextAlignStyleParts,
  documentFontStyleParts,
  documentMetadataToPresentation,
  documentPresentationListWrapperStyleParts,
  joinStyleParts,
  resolveDocumentPresentation,
  type DocumentPresentation,
} from './document-presentation';
import {
  headingPolicyStyleParts,
  resolveHeadingPolicy,
  type ResolvedHeadingPolicy,
} from './heading-presentation';
import type { ScriderDocumentMetadata } from '../../schema/document-metadata';
import {
  buildTableCellStyleAttr,
  resolveTablePresentation,
  tableOpenTag,
  type TableCellAlign,
  type TableFormat,
  type TablePresentation,
} from './table-presentation';
import { cellBackgroundAttrs } from '../../schema/blocks/table';
import { parseCellBackground } from '../markdown/table-cell-background';
import { collectAdjacentTableLines } from '../markdown/table-region';
import {
  ACCORDION_FLOAT_ATTR,
  ACCORDION_LANG_ATTR,
  ACCORDION_WIDTH_ATTR,
  AccordionLineResolver,
  buildAccordionTree,
  hasAccordionAttributes,
  normalizeAccordionLineAttributes,
  type AccordionLineInfo,
  type AccordionNode,
} from '../accordion';
import {
  parseBlockBoxFloat,
  parseBlockBoxLength,
  type BlockBoxFloat,
} from '../../schema/formats/block/block-box';
import { plateBoxMarkup } from '../plateBox';
import { parsePlateLang } from '../../schema/formats/block/plate-values';
import {
  alphaMarker,
  quizMarkerAttrs,
  readQuizFloat,
  readQuizId,
  readQuizView,
  readQuizWidth,
} from '../quiz';

export type { TableCellAlign, TableFormat, TablePresentation, DocumentPresentation };
export type { ResolvedHeadingPolicy };
export {
  resolveHeadingPolicy,
  headingPolicyStyleParts,
  HEADER_SIZE_PRESETS,
} from './heading-presentation';

export type { EmbedIsolationOptions };

/**
 * Options for Delta → HTML conversion
 */
export interface DeltaToHtmlOptions {
  /**
   * Pretty print output with indentation
   * @default false
   */
  pretty?: boolean;

  /**
   * Custom embed renderers (merged with defaults)
   */
  embedRenderers?: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>;

  /**
   * Wrap output in a container element
   * @default undefined (no wrapper)
   */
  wrapper?: string;

  /**
   * Use semantic HTML5 elements
   * @default true
   */
  semantic?: boolean;

  /**
   * Use hierarchical numbering for ordered lists (e.g., 1, 1.1, 1.1.1)
   * When enabled, list items get data-number attribute with calculated number
   * @default false
   */
  hierarchicalNumbers?: boolean;

  /**
   * Block handler registry for complex block embeds (Extended Table, etc.)
   * When provided, `{ insert: { block: { type, ... } } }` ops are dispatched
   * to the matching BlockHandler.toHtml() for rendering.
   */
  blockHandlers?: BlockHandlerRegistry;

  /**
   * Generate anchor link `id` attributes on heading elements (`<h1>`-`<h6>`).
   *
   * When enabled, headings get an `id` computed via slugify(text).
   * If a heading has an explicit `header-id` attribute in Delta, that id is used instead.
   * Duplicate slugs are deduplicated with `-1`, `-2` suffixes.
   *
   * @default false
   */
  anchorLinks?: boolean;

  /**
   * Format registry for custom embed rendering.
   *
   * When provided, embed formats with a `render()` method are used
   * before falling back to built-in EMBED_RENDERERS.
   * This enables extensibility without modifying converter internals.
   */
  registry?: Registry;

  /**
   * Simple Table presentation (borders, shades, header style) as inline CSS for
   * Office/HTML export and clipboard. Does not change Delta; omitted = legacy bare `<table>`.
   */
  tablePresentation?: TablePresentation;

  /**
   * Document-level paragraph styles (line spacing, first-line indent) as inline CSS for
   * Office/HTML export and clipboard. Does not change Delta.
   */
  documentPresentation?: DocumentPresentation;

  /**
   * Document-level metadata (Scrider format extension, `scrider-metadata`).
   *
   * When {@link documentPresentation} is not provided, spacing/indent fields are
   * projected via `documentMetadataToPresentation`. Heading policy
   * (`headingAlign` / `headingBold` / `headingSizeGridPreset` / `headingAuto`)
   * is projected onto `h1`–`h6`. When {@link tablePresentation} is omitted,
   * `metadata.tablePresentation` is used. An explicit `documentPresentation` /
   * `tablePresentation` always takes precedence. Does not change Delta.
   */
  documentMetadata?: ScriderDocumentMetadata;

  /**
   * Cross-origin iframe isolation for embed formats (codeWidget, video iframe).
   * Default: both off — standard third-party iframes load with browser cookies.
   * Enable when the host page is cross-origin-isolated (COOP + COEP).
   */
  embed?: EmbedIsolationOptions;

  /**
   * Share→embed URL transform for `{ codeWidget }` iframes (arch-set1 D2).
   * Default: passthrough (stored URL unchanged). Provider rules belong in the
   * host — inject e.g. `@scrider/editor-react`'s `toCodeWidgetEmbedUrl`.
   */
  codeWidgetEmbedUrl?: CodeWidgetEmbedUrlFn;

  /**
   * Accordion markup (`accordion` / `accordion-body` lines).
   *
   * - `details`: nested `<details><summary>` — self-contained, works without CSS/JS.
   * - `flat`: one `<p>` per line with `data-accordion*` attributes and computed
   *   `data-accordion-hidden` — for contenteditable, where the host draws the
   *   controls and hides collapsed scopes via CSS.
   *
   * @default 'details' (`editor` profile: 'flat')
   */
  accordionMarkup?: 'details' | 'flat';
}

/**
 * Line content with its formatting
 */
interface LineContent {
  ops: Op[];
  attributes: AttributeMap | undefined;
}

/**
 * Convert a Delta to an HTML string
 *
 * @param delta - The Delta to convert
 * @param options - Conversion options
 * @returns HTML string
 *
 * @example
 * ```typescript
 * const delta = new Delta()
 *   .insert('Hello ', { bold: true })
 *   .insert('World')
 *   .insert('\n', { header: 1 });
 *
 * const html = deltaToHtml(delta);
 * // '<h1><strong>Hello </strong>World</h1>'
 * ```
 */
export function deltaToHtml(delta: Delta, options: DeltaToHtmlOptions = {}): string {
  return convertDeltaToHtml(delta, options, true);
}

function convertDeltaToHtml(
  delta: Delta,
  options: DeltaToHtmlOptions,
  preserveSections: boolean,
): string {
  const lines = splitIntoLines(delta);
  const embedRenderers = { ...EMBED_RENDERERS, ...options.embedRenderers };
  const pretty = options.pretty ?? false;
  const hierarchicalNumbers = options.hierarchicalNumbers ?? false;
  const blockHandlers = options.blockHandlers;
  const anchorLinks = options.anchorLinks ?? false;
  const resolvedDocumentPresentation = resolveDocumentPresentation(
    options.documentPresentation ?? documentMetadataToPresentation(options.documentMetadata),
  );
  const resolvedHeadingPolicy = resolveHeadingPolicy(options.documentMetadata);
  /** Explicit `tablePresentation` wins; else persistable metadata field. */
  const effectiveTablePresentation =
    options.tablePresentation ?? options.documentMetadata?.tablePresentation;
  const optionsWithTable: DeltaToHtmlOptions = {
    ...options,
    ...(effectiveTablePresentation !== undefined
      ? { tablePresentation: effectiveTablePresentation }
      : {}),
  };

  let html = '';
  let listStack: { type: string; indent: number }[] = [];

  // Hierarchical numbering counters: counters[0] = top level, counters[1] = first nested, etc.
  let counters: number[] = [];
  // Letter markers for `list: "alpha"` (A, B, C). Independent of ordered 1.1.1.
  let alphaCounters: number[] = [];
  let openQuizId: string | null = null;
  let columnSection: ColumnSection | undefined;
  let openColumn = false;

  const closeOpenLists = (): void => {
    html += closeAllLists(listStack, pretty);
    listStack = [];
    counters = [];
    alphaCounters = [];
  };

  const closeQuiz = (): void => {
    if (!openQuizId) return;
    closeOpenLists();
    html += '</div>';
    if (pretty) html += '\n';
    openQuizId = null;
  };

  const closeColumn = (): void => {
    closeQuiz();
    closeOpenLists();
    if (openColumn) html += pretty ? '</div>\n' : '</div>';
    openColumn = false;
  };

  const syncColumnSection = (attributes: AttributeMap | undefined): void => {
    const raw = attributes?.[COLUMN_SECTION_ATTR];
    const section = isColumnSection(raw) ? raw : undefined;
    if (!deepEqual(section, columnSection)) {
      closeColumn();
      if (columnSection) html += pretty ? '</div>\n' : '</div>';
      if (section) {
        html += `<div data-scrider-column-section="${escapeHtml(JSON.stringify(section))}">`;
        if (pretty) html += '\n';
      }
      columnSection = section;
    }
    if (section && attributes?.['column-break'] === 'before') {
      closeColumn();
      html += pretty
        ? '<div data-scrider-column-break="before">\n'
        : '<div data-scrider-column-break="before">';
      openColumn = true;
    }
  };

  const syncQuiz = (attributes: AttributeMap | undefined): void => {
    const id = readQuizId(attributes);
    if (id === openQuizId) return;
    closeQuiz();
    if (!id) return;
    // closeQuiz only closes lists inside a plate. The list before this one is still open.
    closeOpenLists();
    const view = readQuizView(attributes) ?? 'text';
    const width = readQuizWidth(attributes);
    const float = readQuizFloat(attributes);
    let open = `<div class="scrider-quiz" data-quiz-id="${escapeHtml(id)}" data-quiz-view="${view}"`;
    if (width != null) open += ` data-quiz-width="${width}" style="width: ${width}px"`;
    if (float) open += ` data-quiz-float="${float}"`;
    html += `${open}>`;
    if (pretty) html += '\n';
    openQuizId = id;
  };

  // Slug deduplication map for anchor links on headings
  const slugUsageMap = new Map<string, number>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    if (preserveSections) syncColumnSection(line.attributes);
    syncQuiz(line.attributes);

    // Accordion lines win over table / quote / code formats (text-only model).
    if (hasAccordionAttributes(line.attributes)) {
      html += closeAllLists(listStack, pretty);
      listStack = [];
      counters = [];
      alphaCounters = [];

      const accordionLines = collectAccordionLines(lines, i);
      html +=
        options.accordionMarkup === 'flat'
          ? renderAccordionFlat(
              accordionLines,
              embedRenderers,
              pretty,
              blockHandlers,
              options,
              resolvedDocumentPresentation,
            )
          : renderAccordionDetails(
              accordionLines,
              embedRenderers,
              pretty,
              blockHandlers,
              options,
              resolvedDocumentPresentation,
            );
      i += accordionLines.length - 1;
      continue;
    }

    // Handle table grouping (adjacent lines with table-row attribute)
    if (isTableLine(line)) {
      html += closeAllLists(listStack, pretty);
      listStack = [];
      counters = [];
      alphaCounters = [];

      const tableLines = collectAdjacentTableLines(lines, i);
      html += renderTable(tableLines, embedRenderers, pretty, blockHandlers, optionsWithTable);
      i += tableLines.length - 1;
      continue;
    }

    const { tag, isList, listType, indent, isCodeBlock, isBlockquote } = getBlockInfo(
      line.attributes,
    );

    // Consecutive `{ blockquote: true }` lines share one <blockquote> (like lists).
    if (isBlockquote) {
      html += closeAllLists(listStack, pretty);
      listStack = [];
      counters = [];
      alphaCounters = [];

      const quoteLines = collectBlockquoteLines(lines, i);
      html += renderBlockquote(
        quoteLines,
        embedRenderers,
        pretty,
        blockHandlers,
        options,
        resolvedDocumentPresentation,
      );
      i += quoteLines.length - 1;
      continue;
    }

    // Handle code block grouping (similar to lists)
    if (isCodeBlock) {
      // Close any open lists first
      html += closeAllLists(listStack, pretty);
      listStack = [];
      counters = [];
      alphaCounters = [];

      // Collect all adjacent code-block lines
      const codeLines = collectCodeBlockLines(lines, i);
      const language = getCodeBlockLanguage(line.attributes);
      const codeBlockId = getCodeBlockId(line.attributes);
      html += renderCodeBlock(
        codeLines,
        language,
        embedRenderers,
        pretty,
        blockHandlers,
        options,
        codeBlockId,
      );
      i += codeLines.length - 1; // Skip processed lines
      continue;
    }

    // Handle block-level embeds (e.g. <hr>) — render directly without <p> wrapper
    if (!isList && isBlockLevelEmbedLine(line)) {
      html += closeAllLists(listStack, pretty);
      listStack = [];
      counters = [];
      alphaCounters = [];
      html += renderLineContent(line.ops, embedRenderers, blockHandlers, options);
      if (pretty) html += '\n';
      continue;
    }

    // Handle list nesting
    if (isList) {
      html += handleListOpen(listStack, listType!, indent, pretty, resolvedDocumentPresentation);

      // Update hierarchical counters for ordered lists
      if (hierarchicalNumbers && listType === 'ordered') {
        // Trim counters if we went back to a higher level
        if (counters.length > indent + 1) {
          counters = counters.slice(0, indent + 1);
        }
        // Extend counters if we went deeper
        // Use 1 for skipped parent levels (handles broken lists starting with nested items)
        while (counters.length < indent) {
          counters.push(1);
        }
        if (counters.length === indent) {
          counters.push(0); // Current level starts at 0, will be incremented below
        }
        // Increment counter at current level
        counters[indent] = (counters[indent] || 0) + 1;
      }
      if (listType === 'alpha') {
        if (alphaCounters.length > indent + 1) {
          alphaCounters = alphaCounters.slice(0, indent + 1);
        }
        while (alphaCounters.length < indent) {
          alphaCounters.push(0);
        }
        if (alphaCounters.length === indent) {
          alphaCounters.push(0);
        }
        alphaCounters[indent] = (alphaCounters[indent] || 0) + 1;
      } else {
        alphaCounters = alphaCounters.slice(0, indent);
      }
    } else {
      html += closeAllLists(listStack, pretty);
      listStack = [];
      // Reset counters when exiting list context
      counters = [];
      alphaCounters = [];
    }

    // Render line content
    const content = renderLineContent(line.ops, embedRenderers, blockHandlers, options);

    // Wrap in block tag
    if (isList) {
      let listItemAttrs = getListItemAttributes(line.attributes);
      const indentLevel = listStack.length;

      // Calculate hierarchical number if enabled. Alpha draws A) B) C), not 1.1.
      let hierarchicalNumber: string | undefined;
      if (hierarchicalNumbers && listType === 'ordered') {
        hierarchicalNumber = counters.slice(0, indent + 1).join('.');
      }
      if (listType === 'alpha') {
        const letter = alphaMarker(alphaCounters[indent] || 1);
        listItemAttrs += ` data-marker="${letter}"`;
      }
      listItemAttrs += quizMarkerAttrs(line.attributes);
      // A cue may be a list item; its box keys (title only) have no width style here.
      listItemAttrs += plateBoxMarkup(line.attributes).markers;

      html += renderListItem(
        content,
        listItemAttrs,
        line.attributes,
        pretty,
        indentLevel,
        hierarchicalNumber,
        resolvedDocumentPresentation,
      );
    } else {
      // Generate anchor id for headings
      let headingId: string | undefined;
      if (line.attributes?.header) {
        const customId = line.attributes['header-id'];
        if (typeof customId === 'string' && customId.length > 0) {
          headingId = customId;
        } else if (anchorLinks) {
          const plainText = extractPlainText(line.ops);
          headingId = slugifyWithDedup(plainText, slugUsageMap);
        }
      }
      html += renderBlock(
        content,
        tag,
        line.attributes,
        pretty,
        headingId,
        resolvedDocumentPresentation,
        resolvedHeadingPolicy,
      );
    }
  }

  // Close a quiz plate (and its lists) before any leftover list.
  if (columnSection) syncColumnSection(undefined);
  closeQuiz();
  html += closeAllLists(listStack, pretty);

  // Wrap in container if specified
  if (options.wrapper) {
    html = `<${options.wrapper}>${html}</${options.wrapper}>`;
  }

  return html;
}

/**
 * Rendering profile: how a Delta is turned into markup.
 *
 * - `export`: full fidelity for clipboard / Office / HTML export. Document-level
 *   presentation (line/paragraph spacing, first-line/list indent) and table
 *   presentation are projected to inline CSS so the markup is self-contained.
 * - `editor`: markup for the editor's contenteditable surface. Document-level
 *   presentation and table presentation are intentionally dropped — the editor
 *   applies them live via CSS custom properties on the container, so inline
 *   copies would double-apply and fight the Settings panel. Per-block baked
 *   attributes (`scrider-line-height`, `scrider-margin-*`, `scrider-text-indent`)
 *   still render, since they are part of the document content.
 */
export type RenderProfile = 'export' | 'editor';

/**
 * Strip document/table presentation for the `editor` profile — those are applied
 * live via CSS vars on the editor container, not inline.
 */
function stripPresentationForEditor(options: DeltaToHtmlOptions): DeltaToHtmlOptions {
  const rest: DeltaToHtmlOptions = { ...options };
  delete rest.documentPresentation;
  delete rest.documentMetadata;
  delete rest.tablePresentation;
  rest.accordionMarkup ??= 'flat';
  return rest;
}

/**
 * Render a Delta with an explicit {@link RenderProfile}.
 *
 * Thin dispatcher over {@link deltaToHtml} (the export core). See
 * {@link RenderProfile} for how the profiles differ.
 */
export function renderDelta(
  delta: Delta,
  profile: RenderProfile,
  options: DeltaToHtmlOptions = {},
): string {
  return profile === 'editor'
    ? convertDeltaToHtml(delta, stripPresentationForEditor(options), false)
    : deltaToHtml(delta, options);
}

/**
 * Render a Delta for the editor's contenteditable surface (`editor` profile).
 *
 * Equivalent to `renderDelta(delta, 'editor', options)`. Document-level and table
 * presentation are dropped (applied live via CSS vars); the built-in `softBreak`
 * renderer already emits `<br data-scrider-embed>`, so the editor needs no
 * embed-renderer override.
 */
export function deltaToDom(delta: Delta, options: DeltaToHtmlOptions = {}): string {
  return renderDelta(delta, 'editor', options);
}

/**
 * Get indentation string for pretty printing
 */
function getIndent(level: number): string {
  return '  '.repeat(level);
}

/**
 * Split Delta into lines based on \n characters
 */
function splitIntoLines(delta: Delta): LineContent[] {
  const lines: LineContent[] = [];
  let currentOps: Op[] = [];

  for (const op of delta.ops) {
    if (!isInsert(op)) continue;

    if (isEmbedInsert(op)) {
      // Embeds are inline, add to current line
      currentOps.push(op);
      continue;
    }

    // Text insert - split by newlines
    const text = op.insert as string;
    const parts = text.split('\n');

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === undefined) continue;

      // Add text content to current line
      if (part.length > 0) {
        currentOps.push({
          insert: part,
          ...(op.attributes && { attributes: op.attributes }),
        });
      }

      // If not the last part, this is a line break
      if (i < parts.length - 1) {
        lines.push({
          ops: currentOps,
          attributes: op.attributes, // Line attributes come from the \n op
        });
        currentOps = [];
      }
    }
  }

  // Handle remaining content (no trailing \n)
  if (currentOps.length > 0) {
    lines.push({
      ops: currentOps,
      attributes: undefined,
    });
  }

  return lines;
}

/**
 * Check if a line contains only a block-level embed (e.g. divider/hr).
 * These embeds should be rendered directly without a <p> wrapper,
 * since they are block-level void elements in HTML.
 *
 * Embeds with a `float` attribute are also treated as block-level,
 * because floated elements (images, videos) should not be wrapped in `<p>`.
 */
const BLOCK_LEVEL_EMBEDS = new Set(['divider', 'block']);

function isBlockLevelEmbedLine(line: LineContent): boolean {
  if (line.ops.length !== 1) return false;
  const op = line.ops[0];
  if (!op || !isEmbedInsert(op)) return false;
  const embed = op.insert as Record<string, unknown>;
  const embedType = Object.keys(embed)[0];
  if (!!embedType && BLOCK_LEVEL_EMBEDS.has(embedType)) return true;
  // Embeds with float attribute are block-level (no <p> wrapper needed)
  const attrs = op.attributes as Record<string, unknown> | undefined;
  if (attrs && typeof attrs.float === 'string' && attrs.float !== 'none') return true;
  return false;
}

/**
 * Check if a line is a table cell
 */
function isTableLine(line: LineContent): boolean {
  return (
    line.attributes != null &&
    typeof line.attributes['table-row'] === 'number' &&
    typeof line.attributes['table-col'] === 'number'
  );
}

/**
 * Grouped cell data for rendering
 */
interface TableCell {
  ops: Op[];
  colAlign?: string | undefined;
  background?: string | undefined;
}

/**
 * Render a group of table lines as an HTML <table>
 */
function renderTable(
  tableLines: LineContent[],
  embedRenderers: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>,
  pretty: boolean,
  blockHandlers?: BlockHandlerRegistry,
  options?: DeltaToHtmlOptions,
): string {
  // Group lines by row, preserving column order
  const rows = new Map<number, { isHeader: boolean; cells: Map<number, TableCell> }>();

  for (const line of tableLines) {
    const attrs = line.attributes!;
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

  const indent = pretty ? '  ' : '';
  const nl = pretty ? '\n' : '';
  const usePresentation = options?.tablePresentation !== undefined;
  const presentation = usePresentation ? resolveTablePresentation(options.tablePresentation) : null;
  const headerRowCount = headerRows.length;

  let html =
    usePresentation && presentation ? `${tableOpenTag(presentation)}${nl}` : `<table>${nl}`;

  // Render <thead>
  if (headerRows.length > 0) {
    html += `${indent}<thead>${nl}`;
    for (const [, row] of headerRows) {
      html += renderTableRow(
        row.cells,
        maxCol,
        'th',
        embedRenderers,
        pretty,
        2,
        blockHandlers,
        options,
        presentation,
        headerRowCount,
      );
    }
    html += `${indent}</thead>${nl}`;
  }

  // Render <tbody>
  if (bodyRows.length > 0) {
    html += `${indent}<tbody>${nl}`;
    let bodyRowIndex = 0;
    for (const [, row] of bodyRows) {
      html += renderTableRow(
        row.cells,
        maxCol,
        'td',
        embedRenderers,
        pretty,
        2,
        blockHandlers,
        options,
        presentation,
        headerRowCount,
        bodyRowIndex,
      );
      bodyRowIndex += 1;
    }
    html += `${indent}</tbody>${nl}`;
  }

  html += `</table>`;
  if (pretty) html += '\n';
  return html;
}

/**
 * Render a single table row (<tr>)
 */
function renderTableRow(
  cells: Map<number, TableCell>,
  maxCol: number,
  cellTag: 'th' | 'td',
  embedRenderers: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>,
  pretty: boolean,
  depth: number,
  blockHandlers?: BlockHandlerRegistry,
  options?: DeltaToHtmlOptions,
  presentation?: ReturnType<typeof resolveTablePresentation> | null,
  headerRowCount = 0,
  bodyRowIndex?: number,
): string {
  const indent = pretty ? '  '.repeat(depth) : '';
  const cellIndent = pretty ? '  '.repeat(depth + 1) : '';
  const nl = pretty ? '\n' : '';

  let html = `${indent}<tr>${nl}`;
  const fontParts = documentFontStyleParts(
    cellTag,
    resolveDocumentPresentation(
      options?.documentPresentation ?? documentMetadataToPresentation(options?.documentMetadata),
    ),
  );

  for (let col = 0; col <= maxCol; col++) {
    const cell = cells.get(col);
    const content = cell ? renderLineContent(cell.ops, embedRenderers, blockHandlers, options) : '';
    let styleAttr = '';
    if (presentation) {
      styleAttr = buildTableCellStyleAttr({
        presentation,
        cellTag,
        colAlign: cell?.colAlign,
        background: cell?.background,
        headerRowCount,
        bodyRowIndex: cellTag === 'td' ? bodyRowIndex : undefined,
      });
    } else {
      const parts: string[] = [];
      if (cell?.colAlign && cell.colAlign !== 'left') parts.push(`text-align: ${cell.colAlign}`);
      if (cell?.background) parts.push(`background-color: ${cell.background}`);
      styleAttr = joinStyleParts(parts);
    }
    if (fontParts.length > 0) {
      styleAttr = styleAttr
        ? `${styleAttr.slice(0, -1)}; ${fontParts.join('; ')}"`
        : joinStyleParts(fontParts);
    }
    const fill = cell?.background ? ` ${cellBackgroundAttrs(cell.background)}` : '';
    html += `${cellIndent}<${cellTag}${fill}${styleAttr}>${content}</${cellTag}>${nl}`;
  }

  html += `${indent}</tr>${nl}`;
  return html;
}

/**
 * Get block element info from line attributes
 */
function getBlockInfo(attributes: AttributeMap | undefined): {
  tag: string;
  isList: boolean;
  isCodeBlock: boolean;
  isBlockquote: boolean;
  listType: string | undefined;
  indent: number;
} {
  if (!attributes) {
    return {
      tag: 'p',
      isList: false,
      isCodeBlock: false,
      isBlockquote: false,
      listType: undefined,
      indent: 0,
    };
  }

  const indent = typeof attributes.indent === 'number' ? attributes.indent : 0;

  // Check for code block (handled separately with grouping)
  if (attributes['code-block']) {
    return {
      tag: 'pre',
      isList: false,
      isCodeBlock: true,
      isBlockquote: false,
      listType: undefined,
      indent,
    };
  }

  // Check for list
  if (attributes.list) {
    const listVal = attributes.list;
    const listType = typeof listVal === 'string' ? listVal : 'bullet';
    return { tag: 'li', isList: true, isCodeBlock: false, isBlockquote: false, listType, indent };
  }

  // Consecutive quote lines are grouped (see collectBlockquoteLines).
  if (attributes.blockquote) {
    return {
      tag: 'blockquote',
      isList: false,
      isCodeBlock: false,
      isBlockquote: true,
      listType: undefined,
      indent,
    };
  }

  // Check for other block formats
  for (const [format, tagOrFn] of Object.entries(BLOCK_FORMAT_TAGS)) {
    if (format in attributes && format !== 'list' && format !== 'code-block') {
      const tag = typeof tagOrFn === 'function' ? tagOrFn(attributes[format]) : tagOrFn;
      return {
        tag,
        isList: false,
        isCodeBlock: false,
        isBlockquote: false,
        listType: undefined,
        indent,
      };
    }
  }

  return {
    tag: 'p',
    isList: false,
    isCodeBlock: false,
    isBlockquote: false,
    listType: undefined,
    indent,
  };
}

/**
 * Collect consecutive lines that share `{ blockquote: true }`.
 * A plain paragraph (or any other block) breaks the group — same rule as lists.
 */
function collectBlockquoteLines(lines: LineContent[], startIndex: number): LineContent[] {
  const quoteLines: LineContent[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.attributes?.blockquote) break;
    quoteLines.push(line);
  }

  return quoteLines;
}

/** Collect consecutive lines that carry `accordion` or `accordion-body`. */
function collectAccordionLines(lines: LineContent[], startIndex: number): LineContent[] {
  const result: LineContent[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !hasAccordionAttributes(line.attributes)) break;
    result.push(line);
  }

  return result;
}

type EmbedRendererMap = Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>;

interface AccordionBox {
  width: number | null;
  float: BlockBoxFloat | null;
}

function readAccordionBox(attrs: AttributeMap | undefined): AccordionBox {
  return {
    width: parseBlockBoxLength(attrs?.[ACCORDION_WIDTH_ATTR]),
    float: parseBlockBoxFloat(attrs?.[ACCORDION_FLOAT_ATTR]),
  };
}

/** Language of an accordion title. */
function accordionLangMarkup(attrs: AttributeMap | undefined): string {
  const lang = parsePlateLang(attrs?.[ACCORDION_LANG_ATTR]);
  return lang ? ` data-accordion-lang="${lang}"` : '';
}

/** The editor reads these attributes back from its live DOM. */
function accordionBoxMarkup(box: AccordionBox | null): { markers: string; styles: string[] } {
  let markers = '';
  const styles: string[] = [];
  if (box?.width != null) {
    markers += ` data-accordion-width="${box.width}"`;
    styles.push(`width: ${box.width}px`);
  }
  if (box?.float != null) markers += ` data-accordion-float="${box.float}"`;
  return { markers, styles };
}

/**
 * Editor markup: one `<p>` per line, levels resolved, collapsed scopes marked
 * `data-accordion-hidden`. Orphan body lines render as plain paragraphs.
 * Every line of a sized level-0 scope carries the title's width and position.
 */
function renderAccordionFlat(
  accordionLines: LineContent[],
  embedRenderers: EmbedRendererMap,
  pretty: boolean,
  blockHandlers: BlockHandlerRegistry | undefined,
  options: DeltaToHtmlOptions | undefined,
  resolvedDocumentPresentation: ReturnType<typeof resolveDocumentPresentation> | undefined,
): string {
  const resolver = new AccordionLineResolver();
  const nl = pretty ? '\n' : '';
  let html = '';
  let box: AccordionBox | null = null;

  for (const line of accordionLines) {
    const info = resolver.next(line.attributes);
    const attrs = normalizeAccordionLineAttributes(line.attributes, info);
    const content = renderLineContent(line.ops, embedRenderers, blockHandlers, options) || '<br>';

    if (!info) {
      box = null;
      const styleAttr = getBlockStyleAttribute('p', attrs, resolvedDocumentPresentation);
      html += `<p${styleAttr}>${content}</p>${nl}`;
      continue;
    }
    if (info.role === 'title' && info.level === 0) box = readAccordionBox(attrs);

    const boxMarkup = accordionBoxMarkup(box);
    const styleAttr = getBlockStyleAttribute(
      'p',
      attrs,
      resolvedDocumentPresentation,
      undefined,
      boxMarkup.styles,
    );
    let markers =
      info.role === 'title'
        ? ` class="scrider-accordion-title" data-accordion="${info.level}"`
        : ` class="scrider-accordion-body" data-accordion-body="${info.level}"`;
    if (info.collapsed) markers += ' data-accordion-collapsed="true"';
    if (info.role === 'title') markers += accordionLangMarkup(attrs);
    if (info.hidden) markers += ' data-accordion-hidden="true"';
    markers += boxMarkup.markers;
    html += `<p${markers}${styleAttr}>${content}</p>${nl}`;
  }

  return html;
}

/**
 * Export markup: nested `<details class="scrider-accordion">`, the title in
 * `<summary>`, body lines as `<p>`. Expanded titles get `open`.
 */
function renderAccordionDetails(
  accordionLines: LineContent[],
  embedRenderers: EmbedRendererMap,
  pretty: boolean,
  blockHandlers: BlockHandlerRegistry | undefined,
  options: DeltaToHtmlOptions | undefined,
  resolvedDocumentPresentation: ReturnType<typeof resolveDocumentPresentation> | undefined,
): string {
  const nl = pretty ? '\n' : '';

  const renderParagraph = (
    line: LineContent,
    depth: number,
    info: AccordionLineInfo | null,
  ): string => {
    const attrs = normalizeAccordionLineAttributes(line.attributes, info);
    const content = renderLineContent(line.ops, embedRenderers, blockHandlers, options) || '<br>';
    const styleAttr = getBlockStyleAttribute('p', attrs, resolvedDocumentPresentation);
    return `${pretty ? '  '.repeat(depth) : ''}<p${styleAttr}>${content}</p>${nl}`;
  };

  const renderNodes = (nodes: AccordionNode<LineContent>[], depth: number): string => {
    let html = '';
    for (const node of nodes) {
      if (node.kind === 'line') {
        html += renderParagraph(node.line, depth, node.info);
        continue;
      }
      const pad = pretty ? '  '.repeat(depth) : '';
      const innerPad = pretty ? '  '.repeat(depth + 1) : '';
      const open = node.info.collapsed ? '' : ' open';
      const summary = renderLineContent(node.line.ops, embedRenderers, blockHandlers, options);
      const boxMarkup = accordionBoxMarkup(
        node.info.level === 0
          ? readAccordionBox(normalizeAccordionLineAttributes(node.line.attributes, node.info))
          : null,
      );
      const boxAttrs =
        boxMarkup.markers +
        accordionLangMarkup(node.line.attributes) +
        joinStyleParts(boxMarkup.styles);
      html += `${pad}<details class="scrider-accordion" data-level="${node.info.level}"${boxAttrs}${open}>${nl}`;
      html += `${innerPad}<summary>${summary}</summary>${nl}`;
      html += renderNodes(node.children, depth + 1);
      html += `${pad}</details>${nl}`;
    }
    return html;
  };

  return renderNodes(
    buildAccordionTree(accordionLines, (line) => line.attributes),
    0,
  );
}

/**
 * Render consecutive quote lines as one `<blockquote>` wrapping inner `<p>`s.
 *
 * Delta stays per-line `{ blockquote: true }` on `\n`. Grouping is render-only.
 * Per-line align / line-height live on the inner `<p>` (styled as a quote, not a
 * plain paragraph — no document-level paragraph spacing). Shared indent sits on
 * the wrapper so the left bar moves with the quote.
 */
function renderBlockquote(
  quoteLines: LineContent[],
  embedRenderers: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>,
  pretty: boolean,
  blockHandlers: BlockHandlerRegistry | undefined,
  options: DeltaToHtmlOptions | undefined,
  resolvedDocumentPresentation: ReturnType<typeof resolveDocumentPresentation> | undefined,
): string {
  const firstAttrs = quoteLines[0]?.attributes;
  const wrapperIndent =
    firstAttrs && typeof firstAttrs.indent === 'number' && firstAttrs.indent > 0
      ? ` style="margin-left: ${firstAttrs.indent * 2}em"`
      : '';

  const nl = pretty ? '\n' : '';
  const innerIndent = pretty ? '  ' : '';
  let html = `<blockquote${wrapperIndent}>${nl}`;

  for (const line of quoteLines) {
    const content = renderLineContent(line.ops, embedRenderers, blockHandlers, options);
    html += `${innerIndent}${renderBlockquoteParagraph(content, line.attributes, resolvedDocumentPresentation)}${nl}`;
  }

  html += `</blockquote>`;
  return pretty ? html + '\n' : html;
}

/**
 * Inner quote line. Styles use the `blockquote` tag policy (line-height, align)
 * so document paragraph spacing / first-line indent do not leak onto quote lines.
 */
function renderBlockquoteParagraph(
  content: string,
  attributes: AttributeMap | undefined,
  resolvedDocumentPresentation?: ReturnType<typeof resolveDocumentPresentation>,
): string {
  const styleSource: AttributeMap | undefined = attributes
    ? { ...attributes, indent: undefined }
    : undefined;
  const styleAttr = getBlockStyleAttribute('blockquote', styleSource, resolvedDocumentPresentation);
  const innerContent = content || '<br>';
  return `<p${styleAttr}>${innerContent}</p>`;
}

/**
 * Collect consecutive code block lines that belong to the SAME block.
 *
 * Two adjacent code-block lines are considered the same block only when they
 * share both the language AND the `code-block-id`. The id makes a block
 * first-class so two distinct diagrams/snippets never fuse into one <pre>,
 * even when placed back-to-back with no separator paragraph. Lines without an
 * id (legacy documents) group by language alone — `undefined === undefined`.
 */
function collectCodeBlockLines(lines: LineContent[], startIndex: number): LineContent[] {
  const codeLines: LineContent[] = [];
  const startLine = lines[startIndex];
  if (!startLine) return codeLines;

  const startLang = getCodeBlockLanguage(startLine.attributes);
  const startId = getCodeBlockId(startLine.attributes);

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.attributes?.['code-block']) break;

    const lang = getCodeBlockLanguage(line.attributes);
    const id = getCodeBlockId(line.attributes);
    if (i > startIndex && (lang !== startLang || id !== startId)) break;

    codeLines.push(line);
  }

  return codeLines;
}

/**
 * Get language from code-block attribute
 */
function getCodeBlockLanguage(attributes: AttributeMap | undefined): string | undefined {
  if (!attributes) return undefined;
  const codeBlock = attributes['code-block'];
  if (typeof codeBlock === 'string' && codeBlock !== 'true') {
    return codeBlock;
  }
  return undefined;
}

/**
 * Get the per-block identity from the `code-block-id` attribute. Used to keep
 * two adjacent code blocks separate even when they share a language.
 */
function getCodeBlockId(attributes: AttributeMap | undefined): string | undefined {
  if (!attributes) return undefined;
  const id = attributes['code-block-id'];
  return typeof id === 'string' ? id : undefined;
}

/**
 * Plate size and position of a code block: the first line that carries a key
 * wins. The editor reads these attributes back from its live `<pre>`.
 */
function codeBlockBoxAttrs(codeLines: LineContent[]): string {
  let width: number | null = null;
  let height: number | null = null;
  let float: BlockBoxFloat | null = null;
  for (const line of codeLines) {
    width ??= parseBlockBoxLength(line.attributes?.['code-block-width']);
    height ??= parseBlockBoxLength(line.attributes?.['code-block-height']);
    float ??= parseBlockBoxFloat(line.attributes?.['code-block-float']);
  }
  let attrs = '';
  const styles: string[] = [];
  if (width !== null) {
    attrs += ` data-scrider-cb-width="${width}"`;
    styles.push(`width: ${width}px`);
  }
  if (height !== null) {
    attrs += ` data-scrider-cb-height="${height}"`;
    styles.push(`height: ${height}px`);
  }
  if (float !== null) attrs += ` data-float="${float}"`;
  return attrs + joinStyleParts(styles);
}

/**
 * Render a code block (grouped lines)
 */
function renderCodeBlock(
  codeLines: LineContent[],
  language: string | undefined,
  embedRenderers: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>,
  pretty: boolean,
  blockHandlers?: BlockHandlerRegistry,
  options?: DeltaToHtmlOptions,
  codeBlockId?: string,
): string {
  // Render each line's content (no HTML escaping of structure — just text)
  const lineContents = codeLines.map((line) =>
    renderLineContent(line.ops, embedRenderers, blockHandlers, options),
  );
  const code = lineContents.join('\n');

  const langClass = language ? ` class="language-${escapeHtml(language)}"` : '';
  const langAttr = language ? ` data-language="${escapeHtml(language)}"` : '';
  // Emit the per-block id so a DOM/HTML round-trip (e.g. the editor's
  // contenteditable reparse, or paste of rendered HTML) can keep two adjacent
  // blocks distinct. The id is intentionally absent from markdown output —
  // there it is regenerated per fence on import.
  const idAttr = codeBlockId ? ` data-code-block-id="${escapeHtml(codeBlockId)}"` : '';
  const html = `<pre${langAttr}${idAttr}${codeBlockBoxAttrs(codeLines)}><code${langClass}>${code}\n</code></pre>`;
  return pretty ? html + '\n' : html;
}

/**
 * Handle opening list tags based on indent level
 */
function handleListOpen(
  stack: { type: string; indent: number }[],
  listType: string,
  indent: number,
  pretty: boolean,
  resolvedDocumentPresentation?: ReturnType<typeof resolveDocumentPresentation>,
): string {
  let html = '';
  const wrapperTag = LIST_WRAPPER_TAGS[listType] || 'ul';

  const openWrapperTag = (): string => {
    const styleAttr =
      stack.length === 0
        ? joinStyleParts(documentPresentationListWrapperStyleParts(resolvedDocumentPresentation))
        : '';
    const kindAttr = listType === 'alpha' ? ' data-list="alpha"' : '';
    return `<${wrapperTag}${kindAttr}${styleAttr}>`;
  };

  // Close lists that are at higher indent levels
  while (stack.length > 0) {
    const last = stack[stack.length - 1];
    if (!last || last.indent <= indent) break;
    const closed = stack.pop();
    if (closed) {
      const closeTag = LIST_WRAPPER_TAGS[closed.type] || 'ul';
      if (pretty) html += getIndent(stack.length);
      html += `</${closeTag}>`;
      if (pretty) html += '\n';
    }
  }

  // Close and reopen only when the wrapper tag changes (ul ↔ ol).
  // `checked` / `unchecked` / `bullet` all share `<ul>` so a task-list
  // toggle does not split the list and shove neighbouring lines.
  const top = stack[stack.length - 1];
  if (top && top.indent === indent && listWrapperFamily(top.type) !== listWrapperFamily(listType)) {
    const closed = stack.pop();
    if (closed) {
      const closeTag = LIST_WRAPPER_TAGS[closed.type] || 'ul';
      if (pretty) html += getIndent(stack.length);
      html += `</${closeTag}>`;
      if (pretty) html += '\n';
    }
  }

  // Open new lists as needed
  while (true) {
    const last = stack[stack.length - 1];
    const currentIndent = last ? last.indent + 1 : 0;

    if (currentIndent > indent) break;

    if (pretty) html += getIndent(stack.length);
    html += openWrapperTag();
    if (pretty) html += '\n';
    stack.push({ type: listType, indent: currentIndent });

    if (currentIndent >= indent) break;
  }

  // Ensure list is open at current level
  const current = stack[stack.length - 1];
  if (!current || current.indent < indent) {
    if (pretty) html += getIndent(stack.length);
    html += openWrapperTag();
    if (pretty) html += '\n';
    stack.push({ type: listType, indent });
  }

  return html;
}

/**
 * Close all open lists
 */
function closeAllLists(stack: { type: string; indent: number }[], pretty: boolean): string {
  let html = '';
  while (stack.length > 0) {
    const closed = stack.pop()!;
    const closeTag = LIST_WRAPPER_TAGS[closed.type] || 'ul';
    if (pretty) html += getIndent(stack.length);
    html += `</${closeTag}>`;
    if (pretty) html += '\n';
  }
  return html;
}

/**
 * Get list item specific attributes (checked/unchecked)
 */
function getListItemAttributes(attributes: AttributeMap | undefined): string {
  if (!attributes) return '';

  const listType = attributes.list;
  if (listType === 'checked') {
    return ' data-checked="true"';
  }
  if (listType === 'unchecked') {
    return ' data-checked="false"';
  }

  return '';
}

/**
 * Render a list item
 */
function renderListItem(
  content: string,
  attrs: string,
  blockAttributes: AttributeMap | undefined,
  pretty: boolean,
  indentLevel: number,
  hierarchicalNumber?: string,
  resolvedDocumentPresentation?: ReturnType<typeof resolveDocumentPresentation>,
): string {
  const indent = pretty ? getIndent(indentLevel) : '';
  // Use <br> for empty list items so they have height in browser
  const innerContent = content || '<br>';

  // Add data-number attribute for hierarchical numbering
  let fullAttrs = attrs;
  if (hierarchicalNumber) {
    fullAttrs += ` data-number="${hierarchicalNumber}"`;
  }

  fullAttrs += getBlockStyleAttribute('li', blockAttributes, resolvedDocumentPresentation);

  const html = `${indent}<li${fullAttrs}>${innerContent}</li>`;
  return pretty ? html + '\n' : html;
}

/**
 * Heading number flag on `h1`–`h6`. The digits are not written here.
 */
function headerNumberedAttr(tag: string, attributes: AttributeMap | undefined): string {
  if (!/^h[1-6]$/.test(tag)) return '';
  const value = attributes?.['header-numbered'];
  if (value !== true && value !== false) return '';
  return ` data-header-numbered="${value ? 'true' : 'false'}"`;
}

/** Cover role on the block. The look stays in the line's own style. */
function coverRoleAttr(attributes: AttributeMap | undefined): string {
  let out = '';
  if (attributes?.titul === true) out += ' data-titul="true"';
  if (attributes?.subtitul === true) out += ' data-subtitul="true"';
  return out;
}

/**
 * Render a block element
 */
function renderBlock(
  content: string,
  tag: string,
  attributes: AttributeMap | undefined,
  pretty?: boolean,
  id?: string,
  resolvedDocumentPresentation?: ReturnType<typeof resolveDocumentPresentation>,
  resolvedHeadingPolicy?: ResolvedHeadingPolicy,
): string {
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const numberedAttr = headerNumberedAttr(tag, attributes);
  const coverAttr = coverRoleAttr(attributes);
  const quizAttr = quizMarkerAttrs(attributes);
  const box = plateBoxMarkup(attributes);
  const styleAttr = getBlockStyleAttribute(
    tag,
    attributes,
    resolvedDocumentPresentation,
    resolvedHeadingPolicy,
    box.styles,
  );
  // Use <br> for empty paragraphs so they have height in browser
  const innerContent = content || '<br>';
  const html = `<${tag}${idAttr}${numberedAttr}${coverAttr}${quizAttr}${box.markers}${styleAttr}>${innerContent}</${tag}>`;
  return pretty ? html + '\n' : html;
}

/**
 * Get style attribute for block element (alignment, document presentation, etc.)
 */
function getBlockStyleAttribute(
  tag: string,
  attributes: AttributeMap | undefined,
  resolvedDocumentPresentation?: ReturnType<typeof resolveDocumentPresentation>,
  resolvedHeadingPolicy?: ResolvedHeadingPolicy,
  extraStyles: readonly string[] = [],
): string {
  const styles: string[] = [
    ...blockPresentationStyleParts(tag, attributes, resolvedDocumentPresentation),
    ...headingPolicyStyleParts(tag, attributes, resolvedHeadingPolicy),
    ...extraStyles,
    ...blockTextAlignStyleParts(tag, attributes, resolvedDocumentPresentation),
  ];

  if (attributes) {
    if (attributes.indent && typeof attributes.indent === 'number') {
      // Skip indent for lists (handled by nesting)
      if (!attributes.list) {
        styles.push(`margin-left: ${attributes.indent * 2}em`);
      }
    }
  }

  return joinStyleParts(styles);
}

/**
 * Extract plain text from line ops (for slugify).
 * Walks insert ops, collecting text strings and ignoring embeds/formatting.
 */
function extractPlainText(ops: Op[]): string {
  let text = '';
  for (const op of ops) {
    if (isInsert(op) && typeof op.insert === 'string') {
      text += op.insert;
    }
  }
  return text;
}

/**
 * Render line content (inline elements and embeds)
 */
function renderLineContent(
  ops: Op[],
  embedRenderers: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>,
  blockHandlers?: BlockHandlerRegistry,
  options?: DeltaToHtmlOptions,
): string {
  let html = '';

  for (const op of ops) {
    if (!isInsert(op)) continue;

    if (isEmbedInsert(op)) {
      html += renderEmbed(
        op.insert as Record<string, unknown>,
        op.attributes,
        embedRenderers,
        blockHandlers,
        options,
      );
    } else {
      html += renderInlineText(op.insert as string, op.attributes);
    }
  }

  return html;
}

/**
 * Render inline text with formatting
 */
function renderInlineText(text: string, attributes: AttributeMap | undefined): string {
  if (!text) return '';

  let html = escapeHtml(text);

  if (!attributes) return html;

  // Tag-based formats first (inner → outer via reverse INLINE_FORMAT_ORDER).
  for (let i = INLINE_FORMAT_ORDER.length - 1; i >= 0; i--) {
    const format = INLINE_FORMAT_ORDER[i];
    if (!format) continue;
    if (!(format in attributes)) continue;

    const tag = INLINE_FORMAT_TAGS[format];
    if (!tag) continue;

    if (format === 'link') {
      const href = escapeHtml(String(attributes.link));
      html = `<a href="${href}">${html}</a>`;
    } else {
      html = `<${tag}>${html}</${tag}>`;
    }
  }

  // Style span outermost — matches markdown path and FGS-1:
  // `<span style="font-size"><s>…</s></span>` so text-decoration / <code>
  // inherit the large size (not `<s><span style="font-size">…</span></s>`).
  const styles: string[] = [];
  for (const [format, cssProperty] of Object.entries(INLINE_STYLE_FORMATS)) {
    if (format in attributes) {
      styles.push(`${cssProperty}: ${String(attributes[format])}`);
    }
  }

  if (styles.length > 0) {
    html = `<span style="${styles.join('; ')}">${html}</span>`;
  }

  return html;
}

/**
 * Render an embed
 */
function renderEmbed(
  value: Record<string, unknown>,
  attributes: AttributeMap | undefined,
  renderers: Record<string, (value: unknown, attrs?: Record<string, unknown>) => string>,
  blockHandlers?: BlockHandlerRegistry,
  options?: DeltaToHtmlOptions,
): string {
  const embedType: string | undefined = Object.keys(value)[0];
  if (!embedType) return '';

  // Block embed dispatch: { block: { type: "table", ... } }
  if (embedType === 'block' && blockHandlers) {
    const blockData = value.block as Record<string, unknown>;
    if (blockData && typeof blockData.type === 'string') {
      const handler = blockHandlers.get(blockData.type);
      if (handler) {
        // Validate block data before rendering — skip invalid blocks gracefully
        if (handler.validate && !handler.validate(blockData)) {
          return ''; // invalid block data — skip
        }
        const context: BlockContext = {
          registry: null as unknown as Registry,
          options: { pretty: options?.pretty ?? false },
          renderDelta: (ops: Op[]) => deltaToHtml(new Delta(ops), options ?? {}),
          ...(attributes ? { opAttributes: attributes as Record<string, unknown> } : {}),
        };
        return handler.toHtml(blockData, context);
      }
    }
    return ''; // unknown block type — graceful fallback
  }

  const embedValue: unknown = value[embedType];

  const embedContext: FormatRenderContext = {
    ...(options?.embed != null ? { embed: options.embed } : {}),
    ...(options?.codeWidgetEmbedUrl != null
      ? { codeWidgetEmbedUrl: options.codeWidgetEmbedUrl }
      : {}),
  };

  // Check registry format render() first
  const registry = options?.registry;
  if (registry) {
    const format = registry.get(embedType);
    if (format?.render) {
      return format.render(embedValue, attributes, embedContext);
    }
  }

  const renderer:
    | ((value: unknown, attrs?: Record<string, unknown>, context?: FormatRenderContext) => string)
    | undefined = renderers[embedType];
  if (renderer) {
    return renderer(embedValue, attributes as Record<string, unknown> | undefined, embedContext);
  }

  // Fallback: render as data attribute
  return `<span data-embed="${escapeHtml(embedType)}" data-value="${escapeHtml(String(embedValue))}"></span>`;
}
