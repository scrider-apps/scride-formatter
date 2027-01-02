/**
 * HTML → Delta Conversion
 *
 * Converts HTML string to a Delta document.
 */

import { Delta } from '@scrider/delta';
import type { AttributeMap, Op } from '@scrider/delta';
import type { DOMAdapter, DOMNode, DOMElement } from '../adapters/types';
import { NODE_TYPE, isElement } from '../adapters/types';
import { getAdapter } from '../adapters';
import type { BlockHandlerRegistry } from '../../schema/BlockHandlerRegistry';
import type { BlockContext } from '../../schema/BlockHandler';
import type { Registry } from '../../schema/Registry';
import {
  COLUMN_SECTION_ATTR,
  isColumnSection,
  type ColumnSection,
} from '../../schema/formats/block/column-section';
import { columnSectionLines } from '../column-section-lines';
import {
  TAG_TO_INLINE_FORMAT,
  TAG_TO_BLOCK_FORMAT,
  CSS_ALIGN_TO_FORMAT,
  fromVideoEmbedUrl,
} from './config';
import { slugify } from '../utils/slugify';
import {
  CELL_BACKGROUND_ATTR,
  enrichTableBlockFromHost,
  type TableBlockData,
} from '../../schema/blocks/table';
import { parseCellBackground } from '../markdown/table-cell-background';
import { audioAttrs, audioSrc } from '../../schema/formats/embed/audio';
import { ACCORDION_MAX_LEVEL } from '../../schema/formats/block/accordion';
import {
  ACCORDION_ATTR,
  ACCORDION_BODY_ATTR,
  ACCORDION_COLLAPSED_ATTR,
  ACCORDION_FLOAT_ATTR,
  ACCORDION_LANG_ATTR,
  ACCORDION_WIDTH_ATTR,
} from '../accordion';
import { parseBlockBoxFloat, parseBlockBoxLength } from '../../schema/formats/block/block-box';
import { readPlateBoxAttributes } from '../plateBox';
import { parsePlateLang } from '../../schema/formats/block/plate-values';
import {
  QUIZ_FLOAT_ATTR,
  QUIZ_ID_ATTR,
  QUIZ_LANG_ATTR,
  QUIZ_LIMIT_ATTR,
  QUIZ_PHASE_ATTR,
  QUIZ_PICK_ATTR,
  QUIZ_ROLE_ATTR,
  QUIZ_TIME_ATTR,
  QUIZ_VIEW_ATTR,
  QUIZ_WIDTH_ATTR,
  readQuizLimit,
  readQuizPhase,
  readQuizPick,
  readQuizRole,
  readQuizTime,
  type QuizView,
} from '../quiz';

function parseAccordionLevel(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  return Math.min(ACCORDION_MAX_LEVEL, Number.parseInt(value, 10));
}

/**
 * Options for HTML → Delta conversion
 */
export interface HtmlToDeltaOptions {
  /**
   * DOM adapter to use (defaults to auto-detected)
   */
  adapter?: DOMAdapter;

  /**
   * Normalize whitespace (collapse multiple spaces, trim)
   * @default true
   */
  normalizeWhitespace?: boolean;

  /**
   * Custom tag handlers for special elements
   */
  tagHandlers?: Record<string, TagHandler>;

  /**
   * Block handler registry for Extended Table and other block embeds.
   * When provided and a handler for 'table' is registered,
   * `<table>` elements will be parsed as block embeds instead of Simple Table.
   */
  blockHandlers?: BlockHandlerRegistry;

  /**
   * Format registry for custom embed matching.
   *
   * When provided, embed formats with a `match()` method are tried
   * before falling back to built-in tag handlers (img, video, iframe, etc.).
   * This enables extensibility without modifying converter internals.
   */
  registry?: Registry;
}

/**
 * Custom tag handler function
 */
export type TagHandler = (element: DOMElement, context: ParserContext) => void;

/**
 * Parser context passed to tag handlers
 */
export interface ParserContext {
  delta: Delta;
  attributes: AttributeMap;
  blockAttributes: AttributeMap;
  pushText(text: string): void;
  pushEmbed(embed: Record<string, unknown>, attrs?: AttributeMap): void;
  pushNewline(): void;
}

/** Block children of `<blockquote>` that already emit their own `\n`. */
const BLOCKQUOTE_INNER_BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'pre',
  'blockquote',
  'table',
]);

/** CSS-wide keywords that must not become Delta `font` / `size` / color attrs. */
function isCssWideKeyword(value: string): boolean {
  return /^(inherit|initial|unset|revert|revert-layer)$/i.test(value.trim());
}

/**
 * First concrete family from a CSS `font-family` list; null for keywords /
 * empty / generics-only (LMS paste often stamps `font: inherit`).
 */
function cleanPastedFontFamily(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed || isCssWideKeyword(trimmed)) return null;

  const first = trimmed
    .split(',')
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .find((part) => part && !isCssWideKeyword(part) && !part.startsWith('var('));
  if (!first) return null;
  const lower = first.toLowerCase();
  if (
    lower === 'serif' ||
    lower === 'sans-serif' ||
    lower === 'monospace' ||
    lower === 'cursive' ||
    lower === 'fantasy' ||
    lower === 'system-ui'
  ) {
    return null;
  }
  return first;
}

/** Drop CSS-wide / relative size keywords; keep concrete lengths (px → pt). */
function cleanPastedFontSize(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed || isCssWideKeyword(trimmed)) return null;
  if (/^(medium|smaller|larger|xx-small|x-small|small|large|x-large|xx-large)$/i.test(trimmed)) {
    return null;
  }
  const px = trimmed.match(/^([\d.]+)\s*px$/i);
  if (px?.[1]) {
    const pt = Math.round((Number(px[1]) * 72) / 96);
    return pt > 0 ? `${pt}pt` : null;
  }
  return trimmed;
}

/**
 * Browser selection highlight baked into clipboard HTML (not author intent).
 * Light blue-gray fills like Chrome/Edge `rgb(221, 228, 235)`.
 */
function isSelectionBackgroundColor(value: string): boolean {
  const m = value.trim().match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return false;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  if (![r, g, b].every((n) => Number.isFinite(n))) return false;
  // Light cool gray/blue — typical ::selection on light themes.
  return r >= 180 && g >= 180 && b >= 180 && b >= r - 5 && b >= g - 5 && b - Math.min(r, g) <= 40;
}

/**
 * Convert HTML string to Delta
 *
 * @param html - The HTML string to convert
 * @param options - Conversion options
 * @returns Delta document
 *
 * @example
 * ```typescript
 * const html = '<p><strong>Hello</strong> World</p>';
 * const delta = htmlToDelta(html);
 * // { ops: [
 * //   { insert: 'Hello', attributes: { bold: true } },
 * //   { insert: ' World\n' }
 * // ]}
 * ```
 */
export function htmlToDelta(html: string, options: HtmlToDeltaOptions = {}): Delta {
  const adapter = options.adapter ?? getAdapter();
  const normalizeWhitespace = options.normalizeWhitespace ?? true;
  const tagHandlers = { ...DEFAULT_TAG_HANDLERS, ...options.tagHandlers };

  // Parse HTML
  const fragment = adapter.parseHTML(html);

  // Initialize delta and state
  const delta = new Delta();
  let currentAttributes: AttributeMap = {};
  let currentBlockAttributes: AttributeMap = {};
  let quizFrame: { id: string | null; view: QuizView | null } | null = null;
  let pendingText = '';
  let atLineStart = true; // Track if we're at the start of a line
  // Per-block code-block id counter (each <pre> = one distinct block).
  let codeBlockIdSeq = 0;
  // Open `<details>` nesting; lines inside get `accordion-body` of the innermost.
  let accordionDepth = 0;
  let accordionBodyLevel: number | null = null;
  let newlineCount = 0;
  let insideColumnSection = false;
  const columnSections: { start: number; end: number; section: ColumnSection }[] = [];
  const columnBreaks = new Set<number>();

  // Context for tag handlers
  const context: ParserContext = {
    delta,
    get attributes() {
      return { ...currentAttributes };
    },
    get blockAttributes() {
      return { ...currentBlockAttributes };
    },
    pushText(text: string) {
      if (normalizeWhitespace) {
        text = normalizeText(text, pendingText, atLineStart);
      }
      if (text) {
        pendingText += text;
        atLineStart = false;
      }
    },
    pushEmbed(embed: Record<string, unknown>, attrs?: AttributeMap) {
      // Flush pending text first
      flushText();
      const finalAttrs = { ...currentAttributes, ...attrs };
      if (Object.keys(finalAttrs).length > 0) {
        delta.insert(embed, finalAttrs);
      } else {
        delta.insert(embed);
      }
      atLineStart = false;
    },
    pushNewline() {
      flushText();
      const attrs = { ...currentBlockAttributes };
      if (
        accordionBodyLevel !== null &&
        attrs[ACCORDION_ATTR] === undefined &&
        attrs[ACCORDION_BODY_ATTR] === undefined
      ) {
        attrs[ACCORDION_BODY_ATTR] = accordionBodyLevel;
      }
      if (Object.keys(attrs).length > 0) {
        delta.insert('\n', attrs);
      } else {
        delta.insert('\n');
      }
      newlineCount++;
      currentBlockAttributes = {};
      atLineStart = true;
    },
  };

  /**
   * Flush pending text to delta
   */
  function flushText(): void {
    if (pendingText) {
      const attrs = { ...currentAttributes };
      if (Object.keys(attrs).length > 0) {
        delta.insert(pendingText, attrs);
      } else {
        delta.insert(pendingText);
      }
      pendingText = '';
      // Note: atLineStart is NOT reset here - we're still on the same line
    }
  }

  /**
   * Open a fresh line for a `{ block }` container embed.
   *
   * A container embed owns the `\n` that follows it, so it must start its own
   * line. Source HTML does not always close the preceding block: pasting a
   * markdown document that carries raw `<table>` markup leaves the prose
   * before the table as loose text, and the embed then lands mid-line. The
   * text loses its own terminator, a heading before the table collapses into
   * the table's line (dropping its `header` attribute), and every index below
   * the embed shifts by one on the HTML→Delta round-trip.
   *
   * Same guard the block-level `divider` embed already applies; well-formed
   * HTML is unaffected because the block close already left us at line start.
   */
  function beginBlockEmbedLine(): void {
    flushText();
    if (!atLineStart) {
      context.pushNewline();
    }
  }

  /**
   * Process a node recursively
   */
  function processNode(node: DOMNode): void {
    // Text node
    if (node.nodeType === NODE_TYPE.TEXT_NODE) {
      const text = node.textContent ?? '';
      context.pushText(text);
      return;
    }

    // Element node
    if (!isElement(node)) return;

    const tagName = node.tagName.toLowerCase();

    // Check for custom handler (supports "tag" and "tag.class" keys)
    const handler = findTagHandler(tagHandlers, node, tagName);
    if (handler) {
      handler(node, context);
      return;
    }

    if (tagName === 'div' && !insideColumnSection) {
      const encoded = node.getAttribute('data-scrider-column-section');
      if (encoded !== null) {
        let section: unknown;
        try {
          section = JSON.parse(encoded);
        } catch {
          // Invalid attributes leave the children as ordinary HTML.
        }
        if (isColumnSection(section)) {
          beginBlockEmbedLine();
          const start = delta.length();
          insideColumnSection = true;
          processChildren(node);
          beginBlockEmbedLine();
          insideColumnSection = false;
          const end = delta.length();
          if (start < end) columnSections.push({ start, end, section });
          return;
        }
        beginBlockEmbedLine();
        processChildren(node);
        beginBlockEmbedLine();
        return;
      }
    }

    if (
      tagName === 'div' &&
      insideColumnSection &&
      node.getAttribute('data-scrider-column-break') === 'before'
    ) {
      beginBlockEmbedLine();
      const start = delta.length();
      processChildren(node);
      beginBlockEmbedLine();
      if (start < delta.length()) columnBreaks.add(start);
      return;
    }

    if (tagName === 'details') {
      processDetailsElement(node);
      return;
    }

    // Check for block element
    const blockFormat = TAG_TO_BLOCK_FORMAT[tagName];
    if (blockFormat) {
      processBlockElement(node, blockFormat);
      return;
    }

    // Check for list element
    if (tagName === 'ul' || tagName === 'ol') {
      processListElement(node, tagName);
      return;
    }

    // Check for inline element
    const inlineFormat = TAG_TO_INLINE_FORMAT[tagName];
    if (inlineFormat) {
      processInlineElement(node, inlineFormat);
      return;
    }

    // Check for link
    if (tagName === 'a') {
      processLinkElement(node);
      return;
    }

    // Check for span with styles
    if (tagName === 'span') {
      processSpanElement(node);
      return;
    }

    // Check for table
    if (tagName === 'table') {
      processTableElement(node);
      return;
    }

    // Check registry embed formats (custom match before hardcoded handlers)
    if (options.registry) {
      const embedFormats = options.registry.getByScope('embed');
      for (const format of embedFormats) {
        if (format.match) {
          const result = format.match(node);
          if (result != null) {
            // Block-level embeds (e.g. `divider` → `<hr>`) must sit on their
            // own line. If pending inline text hasn't been terminated by a
            // block close (common with pasted table/chat HTML where `<hr>`
            // follows text without a clean `</p>`), terminate it first so the
            // embed doesn't glue onto the preceding paragraph's line. Without
            // this the leading `\n` is dropped on every HTML→Delta round-trip,
            // shortening the reconciled Delta and drifting the caret for
            // everything after the divider.
            if (format.blockLevel && !atLineStart) {
              context.pushNewline();
            }
            context.pushEmbed({ [format.name]: result.value }, result.attributes);
            // Block-level embeds also own their paragraph-terminating `\n`.
            // Mirrors the hardcoded `<hr>` handler below (dead once a registry
            // with the divider format is supplied, which the editor always does).
            if (format.blockLevel) {
              context.pushNewline();
            }
            return;
          }
        }
      }
    }

    // Check for embeds
    if (tagName === 'img') {
      processImageElement(node);
      return;
    }

    if (tagName === 'video' || tagName === 'iframe') {
      processVideoElement(node);
      return;
    }

    if (tagName === 'audio') {
      const src = audioSrc(node);
      if (src) context.pushEmbed({ audio: src }, audioAttrs(node));
      return;
    }

    if (tagName === 'hr') {
      // A divider must start its own line — terminate any un-closed preceding
      // block first (see the registry branch above for the round-trip rationale).
      if (!atLineStart) {
        context.pushNewline();
      }
      context.pushEmbed({ divider: true });
      context.pushNewline();
      return;
    }

    // Check for footnotes section: <section class="footnotes">
    if (tagName === 'section' || tagName === 'div' || tagName === 'nav') {
      const className = node.getAttribute('class') || '';
      if (className.includes('footnotes')) {
        processFootnotesSection(node);
        return;
      }
      if (node.hasAttribute('data-scrider-toc') || className.split(/\s+/).includes('scrider-toc')) {
        processTocElement(node);
        return;
      }
      if (className.includes('markdown-alert')) {
        processAlertElement(node);
        return;
      }
      if (/\bcolumns\b/.test(className)) {
        processColumnsElement(node);
        return;
      }
      if (className.includes('inline-box')) {
        processBoxElement(node);
        return;
      }
      if (className.includes('scrider-quiz')) {
        processQuizElement(node);
        return;
      }
      if (node.hasAttribute('data-scrider-ext-table')) {
        processExtTableHostElement(node);
        return;
      }
    }

    // Check for paragraph/div (default block)
    if (tagName === 'p' || tagName === 'div') {
      processDefaultBlock(node);
      return;
    }

    // Check for br
    if (tagName === 'br') {
      // Soft line break disambiguation (Phase 7 Part 0):
      //   1. `<br data-scrider-embed>` — explicit marker emitted by our own
      //      `deltaToHtml` for a `{ softBreak: true }` embed. Always treated
      //      as an embed, regardless of position.
      //   2. `<br>` between content (sibling-aware heuristic) — typical for
      //      browser-inserted Shift+Enter (`<p>foo<br>bar</p>`) or copy-paste
      //      from rich-text sources. Treated as a softBreak embed.
      //   3. `<br>` at the start of a block / placeholder — treated as a
      //      regular newline to preserve historical behaviour for the
      //      `<p><br>text</p>` shape. The `<p><br></p>` (br-only) shape is
      //      already short-circuited earlier by `processDefaultBlock`.
      //   4. Browser-added trailing line-box filler `<br>` (Phase 7 Part 0,
      //      v1.3.3): a plain `<br>` whose immediately-preceding element is
      //      ALSO a `<br>` and that has no semantic content after it inside
      //      its parent block. contenteditable browsers append this marker
      //      to give a trailing empty line a visual line-box; admitting it
      //      as a softBreak embed corrupts the Delta (extra soft break that
      //      survives subsequent edits and de-styles the parent block when
      //      the user presses Enter/Backspace nearby).
      const hasMarker = node.hasAttribute('data-scrider-embed');
      if (hasMarker) {
        context.pushEmbed({ softBreak: true });
        return;
      }
      if (isBrowserEmptyLineFiller(node)) {
        // silently drop — it has no semantic meaning
        return;
      }
      if (hasMeaningfulPrevSibling(node)) {
        context.pushEmbed({ softBreak: true });
      } else {
        context.pushNewline();
      }
      return;
    }

    // Unknown element - process children
    processChildren(node);
  }

  /**
   * Process children of a node
   */
  function processChildren(node: DOMNode): void {
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child) processNode(child);
    }
  }

  /**
   * Process a block element (h1, blockquote, pre, etc.)
   */
  function processBlockElement(
    element: DOMElement,
    format: { format: string; value: unknown },
  ): void {
    // Special handling for <pre> — code blocks
    if (format.format === 'code-block') {
      processCodeBlockElement(element);
      return;
    }

    const prevBlockAttrs = { ...currentBlockAttributes };
    currentBlockAttributes[format.format] = format.value;

    // Add alignment if present
    const align = getAlignment(element);
    if (align) {
      currentBlockAttributes.align = align;
    }
    applyBlockIndentFromMargin(element);
    applyCoverRole(element);

    // Extract custom header id (only if different from computed slug)
    if (format.format === 'header') {
      const id = element.getAttribute('id');
      if (id) {
        const text = element.textContent || '';
        const computedSlug = slugify(text);
        if (id !== computedSlug) {
          currentBlockAttributes['header-id'] = id;
        }
      }
      const numbered = element.getAttribute('data-header-numbered');
      if (numbered === 'true' || numbered === 'false') {
        currentBlockAttributes['header-numbered'] = numbered === 'true';
      }
    }

    processChildren(element);
    applyPlateLine(element);
    // Nested `<p>` / other blocks already emit their own `\n`. A trailing
    // newline here would add an extra empty quote line after
    // `<blockquote><p>A</p><p>B</p></blockquote>`. Legacy inline-only
    // `<blockquote>Quote</blockquote>` still needs this terminator.
    if (!(format.format === 'blockquote' && hasBlockChildElement(element))) {
      context.pushNewline();
    }

    currentBlockAttributes = prevBlockAttrs;
  }

  /**
   * True when a block has a block-level element child (not just inline text).
   */
  function hasBlockChildElement(element: DOMElement): boolean {
    const children = element.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child || !isElement(child)) continue;
      const tag = child.tagName.toLowerCase();
      if (BLOCKQUOTE_INNER_BLOCK_TAGS.has(tag)) return true;
    }
    return false;
  }

  /**
   * Process a code block element (<pre>, possibly with <code> child)
   */
  function processCodeBlockElement(element: DOMElement): void {
    const prevBlockAttrs = { ...currentBlockAttributes };

    // Extract language from <code class="language-xxx"> or <pre data-language="xxx">
    let language: string | undefined;

    // Check <pre data-language="xxx">
    const dataLang = element.getAttribute('data-language');
    if (dataLang) {
      language = dataLang;
    }

    // Check for <code class="language-xxx"> child
    const children = element.childNodes;
    let codeElement: DOMElement | null = null;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child && isElement(child) && child.tagName.toLowerCase() === 'code') {
        codeElement = child;
        break;
      }
    }

    if (codeElement && !language) {
      const className = codeElement.getAttribute('class') || '';
      const match = className.match(/language-(\S+)/);
      if (match?.[1]) {
        language = match[1];
      }
    }

    // Set code-block attribute with language or true, plus a per-block id so
    // two pasted <pre> blocks stay two distinct blocks. Reuse an explicit
    // data-code-block-id (round-trip from our own deltaToHtml) when present,
    // otherwise mint a fresh one.
    const codeBlockValue: unknown = language || true;
    currentBlockAttributes['code-block'] = codeBlockValue;
    const existingId = element.getAttribute('data-code-block-id');
    currentBlockAttributes['code-block-id'] = existingId || `cb-${++codeBlockIdSeq}`;

    // Plate size and position from our own deltaToHtml or the editor's live <pre>.
    const width = parseBlockBoxLength(element.getAttribute('data-scrider-cb-width'));
    const height = parseBlockBoxLength(element.getAttribute('data-scrider-cb-height'));
    const float = parseBlockBoxFloat(element.getAttribute('data-float'));
    if (width !== null) currentBlockAttributes['code-block-width'] = String(width);
    if (height !== null) currentBlockAttributes['code-block-height'] = String(height);
    if (float !== null) currentBlockAttributes['code-block-float'] = float;

    // Get text content from the code element or pre directly
    const sourceElement = codeElement || element;
    const rawText = sourceElement.textContent ?? '';

    // Remove trailing newline (code blocks always end with \n in the HTML)
    const text = rawText.endsWith('\n') ? rawText.slice(0, -1) : rawText;

    // Split by lines — each line gets its own code-block attribute
    const codeLines = text.split('\n');
    for (let i = 0; i < codeLines.length; i++) {
      const line = codeLines[i];
      if (line !== undefined && line.length > 0) {
        flushText();
        pendingText = line;
      }
      flushText();
      const attrs = { ...currentBlockAttributes };
      if (Object.keys(attrs).length > 0) {
        delta.insert('\n', attrs);
      } else {
        delta.insert('\n');
      }
      atLineStart = true;
    }

    currentBlockAttributes = prevBlockAttrs;
  }

  /**
   * Process a list element (ul/ol)
   */
  function processListElement(element: DOMElement, listTag: string, indent: number = 0): void {
    const children = element.childNodes;

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child || !isElement(child)) continue;

      const childTag = child.tagName.toLowerCase();
      if (childTag === 'li') {
        processListItem(child, listTag, indent);
      } else if (childTag === 'ul' || childTag === 'ol') {
        // Nested list without li wrapper - increment indent
        processListElement(child, childTag, indent + 1);
      }
    }
  }

  /**
   * Process a list item
   */
  function processListItem(element: DOMElement, listTag: string, indent: number): void {
    const prevBlockAttrs = { ...currentBlockAttributes };

    // Determine list type
    let listType = listTag === 'ol' ? 'ordered' : 'bullet';

    // Check for checkbox (task list)
    const dataChecked = element.getAttribute('data-checked');
    if (dataChecked === 'true') {
      listType = 'checked';
    } else if (dataChecked === 'false') {
      listType = 'unchecked';
    }

    const parent = element.parentNode;
    if (
      listType !== 'checked' &&
      listType !== 'unchecked' &&
      parent &&
      isElement(parent) &&
      parent.getAttribute('data-list') === 'alpha'
    ) {
      listType = 'alpha';
    }

    currentBlockAttributes.list = listType;
    const align = getAlignment(element);
    if (align) {
      currentBlockAttributes.align = align;
    }
    applyQuizMarkers(element);
    applyPlateLine(element);
    if (indent > 0) {
      currentBlockAttributes.indent = indent;
    }

    // Process content, but handle nested lists specially
    const children = element.childNodes;
    let hasNestedList = false;

    // Check if this is an empty list item with only <br> for visibility
    // (generated by deltaToHtml for empty lines, or by browser on Enter)
    const firstChild = children[0];
    const isBrOnlyListItem =
      children.length === 1 &&
      firstChild !== undefined &&
      isElement(firstChild) &&
      firstChild.tagName.toLowerCase() === 'br';

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child) continue;

      if (isElement(child)) {
        const childTag = child.tagName.toLowerCase();
        if (childTag === 'ul' || childTag === 'ol') {
          // Flush current content before nested list
          if (!hasNestedList) {
            context.pushNewline();
            hasNestedList = true;
          }
          // Process nested list with increased indent
          processNestedList(child, childTag, indent + 1);
          continue;
        }
      }

      // Skip processing <br> in empty list items
      if (!hasNestedList && !isBrOnlyListItem) {
        processNode(child);
      }
    }

    if (!hasNestedList) {
      context.pushNewline();
    }

    currentBlockAttributes = prevBlockAttrs;
  }

  /**
   * Process a nested list
   */
  function processNestedList(element: DOMElement, listTag: string, indent: number): void {
    const children = element.childNodes;

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child || !isElement(child)) continue;

      const childTag = child.tagName.toLowerCase();
      if (childTag === 'li') {
        processListItem(child, listTag, indent);
      }
    }
  }

  /**
   * Process an inline element (strong, em, etc.)
   */
  function processInlineElement(
    element: DOMElement,
    format: { format: string; value: unknown },
  ): void {
    // Flush before changing attributes
    flushText();

    const prevAttrs = { ...currentAttributes };
    currentAttributes[format.format] = format.value;

    processChildren(element);

    // Flush before restoring attributes
    flushText();
    currentAttributes = prevAttrs;
  }

  /**
   * Process a link element
   */
  function processLinkElement(element: DOMElement): void {
    const href = element.getAttribute('href');
    if (!href) {
      processChildren(element);
      return;
    }

    // Flush before changing attributes
    flushText();

    const prevAttrs = { ...currentAttributes };
    currentAttributes.link = href;

    processChildren(element);

    // Flush before restoring attributes
    flushText();
    currentAttributes = prevAttrs;
  }

  /**
   * Process a span element (for styles)
   */
  function processSpanElement(element: DOMElement): void {
    // Flush before changing attributes
    flushText();

    const prevAttrs = { ...currentAttributes };

    // Extract color
    const color = element.style?.color || element.style?.getPropertyValue?.('color');
    if (color && !isCssWideKeyword(color)) {
      currentAttributes.color = color;
    }

    // Extract background (skip clipboard selection chrome)
    const bg =
      element.style?.backgroundColor || element.style?.getPropertyValue?.('background-color');
    if (bg && !isCssWideKeyword(bg) && !isSelectionBackgroundColor(bg)) {
      currentAttributes.background = bg;
    }

    // Extract font-family (skip CSS-wide keywords from LMS `font: inherit`)
    const fontFamily =
      element.style?.fontFamily || element.style?.getPropertyValue?.('font-family');
    const cleanedFont = cleanPastedFontFamily(fontFamily);
    if (cleanedFont) {
      currentAttributes.font = cleanedFont;
    }

    // Extract font-size
    const fontSize = element.style?.fontSize || element.style?.getPropertyValue?.('font-size');
    const cleanedSize = cleanPastedFontSize(fontSize);
    if (cleanedSize) {
      currentAttributes.size = cleanedSize;
    }

    // Word / Rise often use style font-weight instead of <strong>/<b>
    const fontWeight =
      element.style?.fontWeight || element.style?.getPropertyValue?.('font-weight');
    if (
      fontWeight === 'bold' ||
      fontWeight === 'bolder' ||
      (fontWeight != null && Number.parseInt(String(fontWeight), 10) >= 600)
    ) {
      currentAttributes.bold = true;
    }

    const fontStyle = element.style?.fontStyle || element.style?.getPropertyValue?.('font-style');
    if (fontStyle === 'italic' || fontStyle === 'oblique') {
      currentAttributes.italic = true;
    }

    processChildren(element);

    // Flush before restoring attributes
    flushText();
    currentAttributes = prevAttrs;
  }

  /**
   * Process an image element
   */
  function processImageElement(element: DOMElement): void {
    const src = element.getAttribute('src');
    if (!src) return;

    // Rise / Articulate (and similar LMS) paste decorative banners as
    // `<img style="opacity: 0">` placeholders. Importing them creates a
    // real image embed that users cannot meaningfully select/delete.
    const style = element.getAttribute('style') || '';
    if (/(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?\s*(?:;|$)/i.test(style)) {
      return;
    }

    const attrs: AttributeMap = {};
    const alt = element.getAttribute('alt');
    const width = element.getAttribute('width');
    const height = element.getAttribute('height');
    const float = element.getAttribute('data-float');
    const title = element.getAttribute('title');

    if (alt) attrs.alt = alt;
    if (title) attrs.title = title;
    if (width) attrs.width = parseInt(width, 10);
    if (height) attrs.height = parseInt(height, 10);
    if (float) attrs.float = float;

    context.pushEmbed({ image: src }, attrs);
  }

  /**
   * Process a video/iframe element.
   * Converts embed URLs back to canonical form (e.g. youtube.com/embed/X → youtube.com/watch?v=X).
   */
  function processVideoElement(element: DOMElement): void {
    const src = element.getAttribute('src');
    if (!src) return;

    const attrs: AttributeMap = {};
    const float = element.getAttribute('data-float');
    const title = element.getAttribute('title');
    const style = element.getAttribute('style') || '';

    if (float) attrs.float = float;
    if (title && element.getAttribute('data-code-widget') === null) attrs.title = title;

    // Extract width/height from inline style (used for floated videos)
    // Strip 'px' suffix to store clean numeric strings for roundtrip consistency
    const widthMatch = style.match(/(?:^|;\s*)width:\s*([^;]+)/);
    if (widthMatch?.[1]) attrs.width = widthMatch[1].trim().replace(/px$/, '');
    const heightMatch = style.match(/(?:^|;\s*)height:\s*([^;]+)/);
    if (heightMatch?.[1]) attrs.height = heightMatch[1].trim().replace(/px$/, '');

    const embedAttrs = Object.keys(attrs).length > 0 ? attrs : undefined;

    // Code Widget embeds (Phase 8 Part 3.5) reuse <iframe> with a
    // `data-code-widget` marker. Without a registry the codeWidgetFormat is
    // not consulted, so route marked iframes here to avoid mis-tagging them
    // as video. Src is kept verbatim (embed URLs are idempotent).
    if (element.getAttribute('data-code-widget') !== null) {
      context.pushEmbed({ codeWidget: src }, embedAttrs);
      return;
    }

    context.pushEmbed({ video: fromVideoEmbedUrl(src) }, embedAttrs);
  }

  /**
   * Process a <section class="footnotes"> element.
   * If blockHandlers has a 'footnotes' handler registered, parse as block embed.
   * Otherwise, process children normally (graceful fallback).
   */
  function processFootnotesSection(section: DOMElement): void {
    const footnotesHandler = options.blockHandlers?.get('footnotes');
    if (footnotesHandler) {
      const blockContext: BlockContext = {
        registry: undefined as never, // Registry not needed for fromHtml parsing
        parseElement: (el: DOMElement): Op[] => {
          // Recursive: parse element's inner HTML → Delta ops
          const innerHtml = el.innerHTML ?? '';
          if (!innerHtml) return [{ insert: '\n' }];
          return htmlToDelta(innerHtml, options).ops;
        },
      };
      const data = footnotesHandler.fromHtml(section, blockContext);
      if (data) {
        beginBlockEmbedLine();
        delta.insert({ block: data });
        delta.insert('\n');
        atLineStart = true;
        return;
      }
    }

    // Fallback: process children normally
    processChildren(section);
  }

  /**
   * Process a contents block: `<div class="scrider-toc">` or `<nav data-scrider-toc>`.
   * If blockHandlers has a 'toc' handler registered, parse as a block embed.
   * Otherwise, process children normally (graceful fallback).
   */
  function processTocElement(element: DOMElement): void {
    const tocHandler = options.blockHandlers?.get('toc');
    if (tocHandler) {
      const blockContext: BlockContext = {
        registry: undefined as never,
      };
      const data = tocHandler.fromHtml(element, blockContext);
      if (data) {
        beginBlockEmbedLine();
        delta.insert({ block: data });
        delta.insert('\n');
        atLineStart = true;
        return;
      }
    }

    processChildren(element);
  }

  /**
   * Process a <div class="markdown-alert markdown-alert-{type}"> element.
   * If blockHandlers has an 'alert' handler registered, parse as block embed.
   * Otherwise, process children normally (graceful fallback).
   */
  function processAlertElement(element: DOMElement): void {
    const alertHandler = options.blockHandlers?.get('alert');
    if (alertHandler) {
      const blockContext: BlockContext = {
        registry: undefined as never,
        parseElement: (el: DOMElement): Op[] => {
          const innerHtml = el.innerHTML ?? '';
          if (!innerHtml) return [{ insert: '\n' }];
          return htmlToDelta(innerHtml, options).ops;
        },
      };
      const data = alertHandler.fromHtml(element, blockContext);
      if (data) {
        beginBlockEmbedLine();
        delta.insert({ block: data });
        delta.insert('\n');
        atLineStart = true;
        return;
      }
    }

    // Fallback: process children normally
    processChildren(element);
  }

  /**
   * Process a <div class="columns"> element.
   * If blockHandlers has a 'columns' handler registered, parse as block embed.
   * Otherwise, process children normally (graceful fallback).
   */
  function processColumnsElement(element: DOMElement): void {
    const columnsHandler = options.blockHandlers?.get('columns');
    if (columnsHandler) {
      const blockContext: BlockContext = {
        registry: undefined as never,
        parseElement: (el: DOMElement): Op[] => {
          const innerHtml = el.innerHTML ?? '';
          if (!innerHtml) return [{ insert: '\n' }];
          return htmlToDelta(innerHtml, options).ops;
        },
      };
      const data = columnsHandler.fromHtml(element, blockContext);
      if (data) {
        beginBlockEmbedLine();
        delta.insert({ block: data });
        delta.insert('\n');
        atLineStart = true;
        return;
      }
    }

    // Fallback: process children normally
    processChildren(element);
  }

  /**
   * Process a <div class="inline-box"> element.
   * If blockHandlers has a 'box' handler registered, parse as block embed.
   * Extracts op attributes (float, width, height, overflow) from HTML data-attrs and style.
   * Otherwise, process children normally (graceful fallback).
   */
  function processBoxElement(element: DOMElement): void {
    const boxHandler = options.blockHandlers?.get('box');
    if (boxHandler) {
      const blockContext: BlockContext = {
        registry: undefined as never,
        parseElement: (el: DOMElement): Op[] => {
          const innerHtml = el.innerHTML ?? '';
          if (!innerHtml) return [{ insert: '\n' }];
          return htmlToDelta(innerHtml, options).ops;
        },
      };
      const data = boxHandler.fromHtml(element, blockContext);
      if (data) {
        beginBlockEmbedLine();

        // Extract op attributes from HTML element
        const opAttrs: Record<string, string> = {};

        const dataFloat = element.getAttribute('data-float');
        if (dataFloat) opAttrs.float = dataFloat;

        const dataOverflow = element.getAttribute('data-overflow');
        if (dataOverflow) opAttrs.overflow = dataOverflow;

        // Extract width/height from inline style
        const style = element.getAttribute('style') || '';
        const widthMatch = style.match(/(?:^|;\s*)width:\s*([^;]+)/);
        if (widthMatch?.[1]) opAttrs.width = widthMatch[1].trim();

        const heightMatch = style.match(/(?:^|;\s*)height:\s*([^;]+)/);
        if (heightMatch?.[1]) opAttrs.height = heightMatch[1].trim();

        const hasAttrs = Object.keys(opAttrs).length > 0;
        delta.insert({ block: data }, hasAttrs ? opAttrs : undefined);
        delta.insert('\n');
        atLineStart = true;
        return;
      }
    }

    // Fallback: process children normally
    processChildren(element);
  }

  /**
   * Process Extended Table host wrapper (`data-scrider-ext-table` + inner `<table>`).
   */
  function processExtTableHostElement(host: DOMElement): void {
    let table: DOMElement | null = null;
    const children = host.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child && isElement(child) && child.tagName.toLowerCase() === 'table') {
        table = child;
        break;
      }
    }
    if (table && insertExtendedTableBlock(table, host)) return;
    processDefaultBlock(host);
  }

  function makeTableBlockParseContext(): BlockContext {
    return {
      registry: undefined as never,
      parseElement: (el: DOMElement): Op[] => {
        const innerHtml = el.innerHTML ?? '';
        if (!innerHtml) return [{ insert: '\n' }];
        return htmlToDelta(innerHtml, options).ops;
      },
    };
  }

  function insertExtendedTableBlock(table: DOMElement, host: DOMElement | null): boolean {
    const tableHandler = options.blockHandlers?.get('table');
    if (!tableHandler) return false;

    let data = tableHandler.fromHtml(table, makeTableBlockParseContext()) as TableBlockData | null;
    if (!data) return false;
    if (host) data = enrichTableBlockFromHost(data, host);

    beginBlockEmbedLine();
    delta.insert({ block: data });
    delta.insert('\n');
    atLineStart = true;
    return true;
  }

  /**
   * Process a <table> element.
   * If blockHandlers has a 'table' handler registered, parse as Extended Table (block embed).
   * Otherwise, fall back to Simple Table (linear block attributes).
   */
  function processTableElement(table: DOMElement): void {
    if (insertExtendedTableBlock(table, null)) return;

    // Simple Table: linear block attributes
    let rowIdx = 0;

    // Iterate over direct children: <thead>, <tbody>, or direct <tr>
    const tableChildren = table.childNodes;
    for (let i = 0; i < tableChildren.length; i++) {
      const section = tableChildren[i];
      if (!section || !isElement(section)) continue;

      const sectionTag = section.tagName.toLowerCase();

      if (sectionTag === 'thead' || sectionTag === 'tbody' || sectionTag === 'tfoot') {
        const isHeader = sectionTag === 'thead';
        const sectionChildren = section.childNodes;
        for (let j = 0; j < sectionChildren.length; j++) {
          const row = sectionChildren[j];
          if (!row || !isElement(row) || row.tagName.toLowerCase() !== 'tr') continue;
          processTableRow(row, rowIdx, isHeader);
          rowIdx++;
        }
      } else if (sectionTag === 'tr') {
        // Direct <tr> without <thead>/<tbody> wrapper
        processTableRow(section, rowIdx, false);
        rowIdx++;
      }
    }
  }

  /**
   * Process a single <tr> element
   */
  function processTableRow(tr: DOMElement, rowIdx: number, isHeader: boolean): void {
    let colIdx = 0;

    const cells = tr.childNodes;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell || !isElement(cell)) continue;

      const cellTag = cell.tagName.toLowerCase();
      if (cellTag !== 'td' && cellTag !== 'th') continue;

      const cellIsHeader = isHeader || cellTag === 'th';

      // Extract column alignment from style
      const textAlign = cell.style?.textAlign || cell.style?.getPropertyValue?.('text-align');
      const colAlign =
        textAlign && (textAlign === 'left' || textAlign === 'center' || textAlign === 'right')
          ? textAlign
          : undefined;

      // Save and set block attributes for this cell
      const prevBlockAttrs = { ...currentBlockAttributes };
      currentBlockAttributes['table-row'] = rowIdx;
      currentBlockAttributes['table-col'] = colIdx;
      if (cellIsHeader) {
        currentBlockAttributes['table-header'] = true;
      }
      if (colAlign) {
        currentBlockAttributes['table-col-align'] = colAlign;
      }
      const background = parseCellBackground(cell.getAttribute(CELL_BACKGROUND_ATTR));
      if (background) {
        currentBlockAttributes['table-cell-background'] = background;
      }

      // Process cell content (inline elements)
      processChildren(cell);
      context.pushNewline();

      currentBlockAttributes = prevBlockAttrs;
      colIdx++;
    }
  }

  /** True when this element wraps other blocks, so it is not itself a plate line. */
  function containsBlockChild(element: DOMElement): boolean {
    for (let i = 0; i < element.childNodes.length; i++) {
      const child = element.childNodes[i];
      if (!child || !isElement(child)) continue;
      const tag = child.tagName.toLowerCase();
      if (
        tag === 'p' ||
        tag === 'div' ||
        tag === 'ul' ||
        tag === 'ol' ||
        tag === 'li' ||
        tag === 'blockquote' ||
        tag === 'pre' ||
        tag === 'table' ||
        tag === 'details' ||
        /^h[1-6]$/.test(tag)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Process a default block element (p, div)
   */
  function processDefaultBlock(element: DOMElement): void {
    const prevBlockAttrs = { ...currentBlockAttributes };

    // Check for alignment
    const align = getAlignment(element);
    if (align) {
      currentBlockAttributes.align = align;
    }
    applyBlockIndentFromMargin(element);
    applyCoverRole(element);
    applyAccordionLineMarkers(element);
    applyQuizMarkers(element);

    // Check if this is an empty paragraph with only <br> for visibility
    // (generated by deltaToHtml for empty lines).
    //
    // Exception (Phase 7 Part 0 — softBreak): a lone `<br data-scrider-embed>`
    // inside `<p>` is NOT a placeholder. It encodes a `{ softBreak: true }`
    // embed that happens to occupy an otherwise empty paragraph (e.g. the
    // output of `softBreakFormat.render()` followed by the block `\n`, or a
    // copy-paste of a structurally-isolated soft line break). The short-
    // circuit below would otherwise skip `processChildren`, the `br` branch
    // in `processNode` would never run, and the embed would silently
    // degrade to a plain block newline. Keep `processChildren` for that
    // case so the marker is honoured.
    const children = element.childNodes;
    const firstChild = children[0];
    const isBrOnlyParagraph =
      children.length === 1 &&
      firstChild !== undefined &&
      isElement(firstChild) &&
      firstChild.tagName.toLowerCase() === 'br' &&
      !firstChild.hasAttribute('data-scrider-embed');

    if (!isBrOnlyParagraph) {
      processChildren(element);
    }
    applyPlateLine(element);
    context.pushNewline();

    currentBlockAttributes = prevBlockAttrs;
  }

  /**
   * Dialog / Voice keys of the line that paints them. A wrapper that only
   * contains other blocks keeps its own trailing newline free of them.
   */
  /** `data-titul` / `data-subtitul` on a block. Anything but `true` is ignored. */
  function applyCoverRole(element: DOMElement): void {
    if (element.getAttribute('data-titul') === 'true') currentBlockAttributes.titul = true;
    if (element.getAttribute('data-subtitul') === 'true') currentBlockAttributes.subtitul = true;
  }

  function applyPlateLine(element: DOMElement): void {
    if (containsBlockChild(element)) return;
    for (const [key, value] of Object.entries(readPlateBoxAttributes(element))) {
      currentBlockAttributes[key] = value;
    }
  }

  /**
   * Get alignment from element style
   */
  function getAlignment(element: DOMElement): string | null {
    const textAlign = element.style?.textAlign || element.style?.getPropertyValue?.('text-align');

    if (textAlign && CSS_ALIGN_TO_FORMAT[textAlign]) {
      return CSS_ALIGN_TO_FORMAT[textAlign];
    }

    return null;
  }

  /**
   * Tab / block indent. `deltaToHtml` writes `margin-left: N*2em` on non-list
   * blocks. List nest stays structural (`<ul>`/`<ol>` depth). `cm` is Settings
   * list-block indent on wrappers — not a paragraph indent.
   */
  function parseIndentEm(raw: string | null | undefined): number | null {
    if (!raw) return null;
    const match = raw.trim().match(/^(-?[\d.]+)em$/i);
    if (!match) return null;
    const em = Number.parseFloat(match[1]!);
    if (!Number.isFinite(em) || em <= 0) return null;
    const level = Math.round(em / 2);
    if (level < 1 || level > 8) return null;
    return level;
  }

  function getIndentFromMarginLeft(element: DOMElement): number | null {
    const fromAttr = (element.getAttribute?.('style') ?? '').match(
      /(?:^|;)\s*margin-left:\s*([^;]+)/i,
    )?.[1];
    const fromStyle = element.style?.getPropertyValue?.('margin-left');
    return parseIndentEm(fromAttr) ?? parseIndentEm(fromStyle);
  }

  function applyBlockIndentFromMargin(element: DOMElement): void {
    if (currentBlockAttributes.list != null) return;
    const indent = getIndentFromMarginLeft(element);
    if (indent != null) currentBlockAttributes.indent = indent;
  }

  function processQuizElement(element: DOMElement): void {
    const prev = quizFrame;
    const view = element.getAttribute('data-quiz-view');
    quizFrame = {
      id: element.getAttribute('data-quiz-id'),
      view: view === 'interactive' || view === 'text' ? view : null,
    };
    processChildren(element);
    quizFrame = prev;
  }

  function applyQuizMarkers(element: DOMElement): void {
    const id = element.getAttribute('data-quiz-id') || quizFrame?.id || null;
    const role = readQuizRole({ [QUIZ_ROLE_ATTR]: element.getAttribute('data-quiz-role') });
    const viewAttr = element.getAttribute('data-quiz-view');
    const view =
      viewAttr === 'interactive' || viewAttr === 'text' ? viewAttr : (quizFrame?.view ?? null);
    if (id) currentBlockAttributes[QUIZ_ID_ATTR] = id;
    if (role) currentBlockAttributes[QUIZ_ROLE_ATTR] = role;
    if (view) currentBlockAttributes[QUIZ_VIEW_ATTR] = view;
    const width = parseBlockBoxLength(element.getAttribute('data-quiz-width'));
    const float = parseBlockBoxFloat(element.getAttribute('data-quiz-float'));
    const pick = readQuizPick({ [QUIZ_PICK_ATTR]: element.getAttribute('data-quiz-pick') });
    const phase = readQuizPhase({ [QUIZ_PHASE_ATTR]: element.getAttribute('data-quiz-phase') });
    const limit = readQuizLimit({ [QUIZ_LIMIT_ATTR]: element.getAttribute('data-quiz-limit') });
    const time = readQuizTime({ [QUIZ_TIME_ATTR]: element.getAttribute('data-quiz-time') });
    if (width != null) currentBlockAttributes[QUIZ_WIDTH_ATTR] = String(width);
    if (float) currentBlockAttributes[QUIZ_FLOAT_ATTR] = float;
    if (pick) currentBlockAttributes[QUIZ_PICK_ATTR] = pick;
    if (phase) currentBlockAttributes[QUIZ_PHASE_ATTR] = phase;
    if (limit != null) currentBlockAttributes[QUIZ_LIMIT_ATTR] = String(limit);
    if (time != null) currentBlockAttributes[QUIZ_TIME_ATTR] = String(time);
    const lang = role === 'title' ? parsePlateLang(element.getAttribute('data-quiz-lang')) : null;
    if (lang) currentBlockAttributes[QUIZ_LANG_ATTR] = lang;
  }

  /** Language of an accordion title, from `<p>` or `<details>`. */
  function applyAccordionLang(element: DOMElement): void {
    const lang = parsePlateLang(element.getAttribute('data-accordion-lang'));
    if (lang) currentBlockAttributes[ACCORDION_LANG_ATTR] = lang;
  }

  /** Width and position of a level-0 accordion, from `<p>` or `<details>`. */
  function applyAccordionBox(element: DOMElement): void {
    const width = parseBlockBoxLength(element.getAttribute('data-accordion-width'));
    const float = parseBlockBoxFloat(element.getAttribute('data-accordion-float'));
    if (width !== null) currentBlockAttributes[ACCORDION_WIDTH_ATTR] = String(width);
    if (float !== null) currentBlockAttributes[ACCORDION_FLOAT_ATTR] = float;
  }

  /**
   * Editor markup: `<p data-accordion="L">` / `<p data-accordion-body="L">`.
   * Width and position are read from the level-0 title; the scope lines repeat them.
   */
  function applyAccordionLineMarkers(element: DOMElement): void {
    const title = parseAccordionLevel(element.getAttribute('data-accordion'));
    if (title !== null) {
      currentBlockAttributes[ACCORDION_ATTR] = title;
      if (element.getAttribute('data-accordion-collapsed') === 'true') {
        currentBlockAttributes[ACCORDION_COLLAPSED_ATTR] = true;
      }
      if (title === 0) applyAccordionBox(element);
      applyAccordionLang(element);
      return;
    }
    const body = parseAccordionLevel(element.getAttribute('data-accordion-body'));
    if (body !== null) currentBlockAttributes[ACCORDION_BODY_ATTR] = body;
  }

  /**
   * `<details>` → accordion: `<summary>` is the title line (level = nesting
   * depth, collapsed unless `open`), every other line inside is body of that
   * level. Nesting deeper than the last level folds into its body as text.
   */
  function processDetailsElement(element: DOMElement): void {
    beginBlockEmbedLine();
    const prevBlockAttrs = { ...currentBlockAttributes };
    const prevBodyLevel = accordionBodyLevel;
    const level = accordionDepth;
    const nested = level <= ACCORDION_MAX_LEVEL;

    let summary: DOMElement | undefined;
    for (let i = 0; i < element.childNodes.length; i++) {
      const child = element.childNodes[i];
      if (child && isElement(child) && child.tagName.toLowerCase() === 'summary') {
        summary = child;
        break;
      }
    }

    currentBlockAttributes = {};
    if (nested) {
      currentBlockAttributes[ACCORDION_ATTR] = level;
      if (!element.hasAttribute('open')) currentBlockAttributes[ACCORDION_COLLAPSED_ATTR] = true;
      if (level === 0) applyAccordionBox(element);
      applyAccordionLang(element);
    }
    const newlinesBefore = newlineCount;
    if (summary) processChildren(summary);
    flushText();
    if (newlineCount === newlinesBefore || !atLineStart) context.pushNewline();

    if (nested) {
      accordionDepth++;
      accordionBodyLevel = level;
    }
    for (let i = 0; i < element.childNodes.length; i++) {
      const child = element.childNodes[i];
      if (child && child !== summary) processNode(child);
    }
    flushText();
    if (!atLineStart) context.pushNewline();
    if (nested) accordionDepth--;

    accordionBodyLevel = prevBodyLevel;
    currentBlockAttributes = prevBlockAttrs;
  }

  // Process all nodes in fragment
  const children = fragment.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child) processNode(child);
  }

  // Flush any remaining text
  flushText();

  // Ensure document ends with newline if not empty
  if (delta.ops.length > 0) {
    const lastOp = delta.ops[delta.ops.length - 1];
    if (lastOp && 'insert' in lastOp) {
      const lastInsert = lastOp.insert as string | Record<string, unknown>;
      if (typeof lastInsert === 'string' && !lastInsert.endsWith('\n')) {
        delta.insert('\n');
      }
    }
  }

  if (columnSections.length === 0) return delta;
  const change = new Delta();
  let patched = 0;
  let sectionIndex = 0;
  for (const { start, end, newline } of columnSectionLines(delta)) {
    while (columnSections[sectionIndex] && start >= columnSections[sectionIndex]!.end)
      sectionIndex++;
    const range = columnSections[sectionIndex];
    if (!range) break;
    if (!newline || start < range.start || end > range.end) continue;
    const attrs: AttributeMap = { [COLUMN_SECTION_ATTR]: range.section };
    if (columnBreaks.has(start)) attrs['column-break'] = 'before';
    change.retain(end - 1 - patched).retain(1, attrs);
    patched = end;
  }
  return delta.compose(change);
}

/**
 * Normalize whitespace in text
 */
function normalizeText(text: string, pendingText: string, atLineStart: boolean): string {
  // Replace multiple whitespace with single space
  text = text.replace(/[\t\n\r]+/g, ' ');

  // Collapse multiple spaces
  text = text.replace(/ +/g, ' ');

  // Trim leading space only if at start of line AND no pending text
  if (atLineStart && pendingText === '' && text.startsWith(' ')) {
    text = text.slice(1);
  }

  return text;
}

/**
 * Sibling-aware heuristic for `<br>` disambiguation.
 *
 * Returns `true` when the given `<br>` node has at least one previous
 * sibling that contributes content (non-whitespace text or any element).
 * Such a `<br>` is treated as a soft line break embed; otherwise it is
 * treated as a regular newline (preserving historical behaviour for
 * placeholder shapes like `<p><br>text</p>`).
 *
 * The DOMAdapter interface does not expose `previousSibling`, so we walk
 * the parent's `childNodes` list up to the current node.
 */
function hasMeaningfulPrevSibling(brNode: DOMElement): boolean {
  const parent = brNode.parentNode;
  if (!parent) return false;
  const children = parent.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child) continue;
    if (child === brNode) return false; // reached <br> with no prior content
    if (child.nodeType === NODE_TYPE.TEXT_NODE) {
      const text = child.textContent ?? '';
      if (text.trim().length > 0) return true;
    } else if (isElement(child)) {
      return true;
    }
  }
  return false;
}

/**
 * Phase 7 Part 0 (v1.3.3) — detect a browser-added trailing line-box
 * filler `<br>`.
 *
 * contenteditable engines (Chrome especially) append a plain `<br>` after
 * a "real" `<br>` to give the trailing empty line a visual line-box. This
 * filler carries no user intent — keeping it as a `softBreak` embed in the
 * Delta corrupts subsequent edits (extra embed shifts caret positions and
 * makes `splitBlock` / `deleteBackward` operate on the wrong newline).
 *
 * A `<br>` qualifies as a filler when ALL of:
 *   - it has NO `data-scrider-embed` attribute (caller checks first);
 *   - its immediately-preceding sibling element is also a `<br>` (with or
 *     without the marker — either kind of "real" line break is OK);
 *   - any sibling that comes AFTER it is whitespace-only text, a ZWSP
 *     (`\u200B`, our own caret slot), or another filler `<br>` — i.e. no
 *     semantic content follows it inside the parent block.
 *
 * The check ignores ZWSP/whitespace so the renderToDOM caret-slot ZWSP
 * appended by ScriderEditor does not defeat the heuristic.
 */
function isBrowserEmptyLineFiller(brNode: DOMElement): boolean {
  const parent = brNode.parentNode;
  if (!parent) return false;
  const children = parent.childNodes;

  let prevElement: DOMElement | null = null;
  let foundCurrent = false;

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child) continue;
    if (child === brNode) {
      foundCurrent = true;
      continue;
    }
    if (!foundCurrent) {
      // BEFORE current: track the immediate preceding element. Skip pure
      // whitespace text. Any non-whitespace text RESETS the element chain
      // (the preceding <br> would no longer be "immediate" if real text
      // sits between them).
      if (child.nodeType === NODE_TYPE.TEXT_NODE) {
        const text = (child.textContent ?? '').replace(/[\s\u200B]/g, '');
        if (text.length > 0) prevElement = null;
      } else if (isElement(child)) {
        prevElement = child;
      }
    } else {
      // AFTER current: any semantic content disqualifies the filler.
      if (child.nodeType === NODE_TYPE.TEXT_NODE) {
        const text = (child.textContent ?? '').replace(/[\s\u200B]/g, '');
        if (text.length > 0) return false;
      } else if (isElement(child)) {
        const tag = child.tagName?.toLowerCase();
        // Another <br> after us is also filler-shaped (browsers sometimes
        // emit a chain), so don't disqualify on that alone.
        if (tag !== 'br') return false;
      }
    }
  }

  if (!prevElement) return false;
  return prevElement.tagName?.toLowerCase() === 'br';
}

/**
 * Find a matching tag handler for an element.
 * Supports keys in formats:
 * - "tag" — matches by tag name only
 * - "tag.class" — matches by tag name AND CSS class
 * Class-specific handlers take priority over tag-only handlers.
 */
function findTagHandler(
  handlers: Record<string, TagHandler>,
  element: DOMElement,
  tagName: string,
): TagHandler | null {
  // First try class-specific handlers (tag.class)
  const className = element.getAttribute('class');
  if (className) {
    const classes = className.split(/\s+/);
    for (const cls of classes) {
      const key = `${tagName}.${cls}`;
      if (handlers[key]) {
        return handlers[key];
      }
    }
  }

  // Then try tag-only handler
  if (handlers[tagName]) {
    return handlers[tagName];
  }

  return null;
}

/**
 * Default tag handlers
 */
const DEFAULT_TAG_HANDLERS: Record<string, TagHandler> = {
  // Formula span
  'span.formula': (element, context) => {
    const formula = element.getAttribute('data-formula');
    if (formula) {
      context.pushEmbed({ formula });
    }
  },

  // Diagram (Mermaid) span — inline mode
  'span.diagram': (element, context) => {
    const diagram = element.getAttribute('data-diagram');
    if (diagram) {
      context.pushEmbed({ diagram });
    }
  },

  // Draw.io diagram span — file reference
  'span.drawio': (element, context) => {
    const src = element.getAttribute('data-drawio-src');
    if (src) {
      const attrs: Record<string, unknown> = {};
      const alt = element.getAttribute('data-alt');
      if (alt) attrs.alt = alt;
      context.pushEmbed({ drawio: src }, Object.keys(attrs).length > 0 ? attrs : undefined);
    }
  },

  // Footnote reference: <sup class="footnote-ref"><a href="#fn-{id}">{label}</a></sup>
  'sup.footnote-ref': (element, context) => {
    // Extract id from the nested <a> href="#fn-{id}"
    const children = element.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child && isElement(child) && child.tagName.toLowerCase() === 'a') {
        const href = child.getAttribute('href') || '';
        const match = href.match(/#fn-(.+)/);
        if (match?.[1]) {
          context.pushEmbed({ 'footnote-ref': match[1] });
          return;
        }
      }
    }
    // Fallback: try id attribute on <sup> itself
    const id = element.getAttribute('id') || '';
    const refMatch = id.match(/^fnref-(.+)/);
    if (refMatch?.[1]) {
      context.pushEmbed({ 'footnote-ref': refMatch[1] });
    }
  },
};
