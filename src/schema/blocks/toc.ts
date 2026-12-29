import type { BlockContext, BlockHandler } from '../BlockHandler';
import type { DOMElement } from '../../conversion/adapters/types';
import { isElement } from '../../conversion/adapters/types';
import { escapeHtml } from '../../conversion/html/config';

// ============================================================================
// Types
// ============================================================================

/** Marker class of the contents block. Since 1.51.0. */
export const TOC_CLASS = 'scrider-toc';
/** Attribute on the contents root, so a host can find the block. Since 1.51.0. */
export const TOC_ATTR = 'data-scrider-toc';
export const TOC_TITLE_CLASS = 'scrider-toc-title';
export const TOC_LINE_CLASS = 'scrider-toc-line';
export const TOC_LEADER_CLASS = 'scrider-toc-leader';
export const TOC_PAGE_CLASS = 'scrider-toc-page';

/**
 * One line of the contents.
 *
 * `text` is the line as shown, including a heading number when the document
 * writes one (`1.1 Исследование`). `href` is a hash of that heading (`#id`).
 * `page` is the sheet number already resolved by the host.
 */
export interface TocEntry {
  /** Heading level, 1–6. The host chooses which levels to include. */
  level: number;
  text: string;
  href: string;
  page: number;
}

/**
 * Contents block. Stored in Delta as `{ insert: { block: <TocBlockData> } }`.
 *
 * The title is part of the block, not a document heading. Leader dots are
 * drawn by the host from {@link TOC_LEADER_CLASS}; the page number stays in
 * the markup so a copy and an export keep it.
 *
 * Since 1.51.0. An empty or absent title: since 1.52.0.
 */
export interface TocBlockData {
  type: 'toc';
  /** `''` keeps an empty title line, as a blank title field in Word. Absent: no title line. */
  title?: string;
  entries: TocEntry[];
}

// ============================================================================
// Validation
// ============================================================================

const HASH_HREF = /^#[^\s#]+$/;

function isTocLevel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}

function isTocPage(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isTocHref(value: unknown): value is string {
  return typeof value === 'string' && HASH_HREF.test(value);
}

function isTocEntry(value: unknown): value is TocEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    isTocLevel(entry.level) &&
    typeof entry.text === 'string' &&
    isTocHref(entry.href) &&
    isTocPage(entry.page)
  );
}

// ============================================================================
// HTML
// ============================================================================

function classHas(element: DOMElement, token: string): boolean {
  const className = element.getAttribute('class') || '';
  return className.split(/\s+/).includes(token);
}

function isTocRoot(element: DOMElement): boolean {
  const tag = element.tagName.toLowerCase();
  if (tag !== 'div' && tag !== 'nav') return false;
  return element.hasAttribute(TOC_ATTR) || classHas(element, TOC_CLASS);
}

function childElements(element: DOMElement): DOMElement[] {
  const found: DOMElement[] = [];
  const children = element.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child && isElement(child)) found.push(child);
  }
  return found;
}

function findByClass(root: DOMElement, token: string): DOMElement | null {
  if (classHas(root, token)) return root;
  for (const child of childElements(root)) {
    const nested = findByClass(child, token);
    if (nested) return nested;
  }
  return null;
}

function linesOf(root: DOMElement): DOMElement[] {
  const lines: DOMElement[] = [];
  const walk = (element: DOMElement): void => {
    for (const child of childElements(element)) {
      if (classHas(child, TOC_LINE_CLASS)) lines.push(child);
      else walk(child);
    }
  };
  walk(root);
  return lines;
}

function linkOf(line: DOMElement): DOMElement | null {
  if (line.tagName.toLowerCase() === 'a') return line;
  for (const child of childElements(line)) {
    const nested = linkOf(child);
    if (nested) return nested;
  }
  return null;
}

function readLevel(line: DOMElement): number | null {
  const raw = line.getAttribute('data-level');
  if (raw == null || raw === '') return 1;
  const level = Number(raw);
  return isTocLevel(level) ? level : null;
}

function readPage(line: DOMElement): number | null {
  const pageEl = findByClass(line, TOC_PAGE_CLASS);
  const raw = (pageEl?.textContent ?? '').trim();
  if (!/^\d+$/.test(raw)) return null;
  const page = Number(raw);
  return isTocPage(page) ? page : null;
}

function readEntry(line: DOMElement): TocEntry | null {
  const level = readLevel(line);
  const page = readPage(line);
  const link = linkOf(line);
  const href = link?.getAttribute('href') ?? '';
  const text = (link?.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (level == null || page == null || !isTocHref(href) || text.length === 0) return null;
  return { level, text, href, page };
}

// ============================================================================
// TocBlockHandler
// ============================================================================

/**
 * BlockHandler for a table of contents.
 *
 * HTML:
 * ```html
 * <div class="scrider-toc" data-scrider-toc="">
 *   <p class="scrider-toc-title">Оглавление</p>
 *   <p class="scrider-toc-line" data-level="1">
 *     <a href="#vvedenie">Введение</a>
 *     <span class="scrider-toc-leader" aria-hidden="true"></span>
 *     <span class="scrider-toc-page">3</span>
 *   </p>
 * </div>
 * ```
 *
 * Markdown has no contents field, so `toMarkdown` returns null and the
 * converter writes this HTML.
 */
export const tocBlockHandler: BlockHandler<TocBlockData> = {
  type: 'toc',

  validate(data: TocBlockData): boolean {
    if (!data || typeof data !== 'object' || data.type !== 'toc') return false;
    if (data.title !== undefined && typeof data.title !== 'string') return false;
    if (!Array.isArray(data.entries)) return false;
    return data.entries.every(isTocEntry);
  },

  toHtml(data: TocBlockData, context: BlockContext): string {
    const pretty = context.options?.pretty ?? false;
    const nl = pretty ? '\n' : '';
    const ind = (level: number): string => (pretty ? '  '.repeat(level) : '');

    let html = `<div class="${TOC_CLASS}" ${TOC_ATTR}="">${nl}`;
    if (data.title !== undefined) {
      // `<br>` gives the empty line its height and a place for the caret.
      const title = data.title.trim() === '' ? '<br>' : escapeHtml(data.title);
      html += `${ind(1)}<p class="${TOC_TITLE_CLASS}">${title}</p>${nl}`;
    }
    for (const entry of data.entries) {
      html += `${ind(1)}<p class="${TOC_LINE_CLASS}" data-level="${entry.level}">`;
      html += `<a href="${escapeHtml(entry.href)}">${escapeHtml(entry.text)}</a>`;
      html += `<span class="${TOC_LEADER_CLASS}" aria-hidden="true"></span>`;
      html += `<span class="${TOC_PAGE_CLASS}">${entry.page}</span>`;
      html += `</p>${nl}`;
    }
    html += `</div>`;
    return html;
  },

  fromHtml(element: DOMElement, _context: BlockContext): TocBlockData | null {
    if (!isTocRoot(element)) return null;
    const titleEl = findByClass(element, TOC_TITLE_CLASS);
    const title = titleEl ? (titleEl.textContent ?? '').replace(/\s+/g, ' ').trim() : undefined;

    const entries: TocEntry[] = [];
    for (const line of linesOf(element)) {
      const entry = readEntry(line);
      if (!entry) return null;
      entries.push(entry);
    }
    if (!title && entries.length === 0) return null;
    return { type: 'toc', ...(title !== undefined ? { title } : {}), entries };
  },

  toMarkdown(): string | null {
    return null;
  },

  normalize(data: TocBlockData): TocBlockData {
    const title = data.title?.trim();
    let changed = title !== data.title;
    const entries = data.entries.map((entry) => {
      const text = entry.text.trim();
      if (text === entry.text) return entry;
      changed = true;
      return { ...entry, text };
    });
    if (!changed) return data;
    return { ...data, ...(title !== undefined ? { title } : {}), entries };
  },
};
