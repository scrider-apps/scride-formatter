/**
 * Document-level HTML presentation for deltaToHtml (clipboard, export).
 * Mirrors editor Settings when block attrs are absent.
 * Per-block line spacing: {@link blockLineHeightStyleParts} (`scrider-line-height` on `\n`).
 * Per-block paragraph spacing: {@link blockParagraphMarginStyleParts}
 * (`scrider-margin-before` / `scrider-margin-after` on `\n`).
 */

import type { AttributeMap } from '@scrider/delta';

import type { ScriderDocumentMetadata } from '../../schema/document-metadata';

import {
  blockLineHeightStyleParts,
  blockParagraphMarginStyleParts,
  blockTextIndentStyleParts,
  LINE_HEIGHT_BLOCK_TAGS,
} from './block-presentation';

export interface DocumentPresentation {
  /** Line spacing multiplier, e.g. 1.5 */
  lineSpacing?: number;
  /** Space after plain paragraphs in em, e.g. 0.5 */
  paragraphSpacingAfterEm?: number;
  /** Space before plain paragraphs in em, e.g. 0.5 */
  paragraphSpacingBeforeEm?: number;
  /**
   * Space after plain paragraphs in pt. Ignored when any em spacing field is set.
   */
  paragraphSpacingAfterPt?: number;
  /**
   * Space before plain paragraphs in pt. Ignored when any em spacing field is set.
   */
  paragraphSpacingBeforePt?: number;
  /** First-line indent in cm on `<p>` only (lists: use listBlockIndentCm). */
  textIndentCm?: number;
  /** Alignment of `<p>` and `<li>` without their own `align`. */
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  /** Extra left padding on top-level `<ul>`/`<ol>` — shifts marker + text as a block. */
  listBlockIndentCm?: number;
  /** Top-level list shift. See {@link ScriderDocumentMetadata.listLeftIndent}. */
  listLeftIndent?: 'text' | 'marker';
  /** Vertical margin around a top-level list. Omitted = editor default 0.5em. */
  listIntervalIndent?: '1em' | '1.5em';
  /** Document font family (bare name). Text blocks and headings. */
  fontFamily?: string;
  /** Document body size in pt, e.g. `14pt`. Text blocks, not headings. */
  fontSize?: string;
}

export interface ResolvedDocumentPresentation {
  lineSpacing: number | undefined;
  paragraphSpacingAfterEm: number | undefined;
  paragraphSpacingBeforeEm: number | undefined;
  /** Set only when the document has no em paragraph spacing. */
  paragraphSpacingAfterPt: number | undefined;
  /** Set only when the document has no em paragraph spacing. */
  paragraphSpacingBeforePt: number | undefined;
  textIndentCm: number | undefined;
  textAlign: 'center' | 'right' | 'justify' | undefined;
  listBlockIndentCm: number | undefined;
  listLeftIndent: 'text' | 'marker' | undefined;
  listIntervalIndent: '1em' | '1.5em' | undefined;
  fontFamily: string | undefined;
  fontSize: string | undefined;
}

const PT_SIZE_RE = /^\d+(\.\d+)?pt$/;

function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Em is the document schema when either em field is a number ≥ 0.
 * Pt fields are then dropped, including a side that has only pt.
 */
function paragraphSpacingUsesEm(presentation: DocumentPresentation): boolean {
  return (
    nonNegative(presentation.paragraphSpacingBeforeEm) !== undefined ||
    nonNegative(presentation.paragraphSpacingAfterEm) !== undefined
  );
}

/** `14pt` → `14pt`; any other unit or junk → undefined. */
export function normalizeDocumentFontSize(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return PT_SIZE_RE.test(trimmed) && Number.parseFloat(trimmed) > 0 ? trimmed : undefined;
}

/** Bare family name; empty or CSS keyword → undefined. */
export function normalizeDocumentFontFamily(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || /^(inherit|initial|unset|revert|revert-layer)$/i.test(trimmed)) return undefined;
  return trimmed;
}

export function resolveDocumentPresentation(
  presentation?: DocumentPresentation,
): ResolvedDocumentPresentation | undefined {
  if (!presentation) return undefined;

  const lineSpacing =
    typeof presentation.lineSpacing === 'number' && presentation.lineSpacing > 0
      ? presentation.lineSpacing
      : undefined;
  const textIndentCm =
    typeof presentation.textIndentCm === 'number' && presentation.textIndentCm > 0
      ? presentation.textIndentCm
      : undefined;
  const textAlign =
    presentation.textAlign === 'center' ||
    presentation.textAlign === 'right' ||
    presentation.textAlign === 'justify'
      ? presentation.textAlign
      : undefined;
  const listBlockIndentCm =
    typeof presentation.listBlockIndentCm === 'number' && presentation.listBlockIndentCm > 0
      ? presentation.listBlockIndentCm
      : undefined;
  const listLeftIndent =
    presentation.listLeftIndent === 'text' || presentation.listLeftIndent === 'marker'
      ? presentation.listLeftIndent
      : undefined;
  const listIntervalIndent =
    presentation.listIntervalIndent === '1em' || presentation.listIntervalIndent === '1.5em'
      ? presentation.listIntervalIndent
      : undefined;
  const usesEm = paragraphSpacingUsesEm(presentation);
  const paragraphSpacingAfterEm = usesEm
    ? nonNegative(presentation.paragraphSpacingAfterEm)
    : undefined;
  const paragraphSpacingBeforeEm = usesEm
    ? nonNegative(presentation.paragraphSpacingBeforeEm)
    : undefined;
  const paragraphSpacingAfterPt = usesEm
    ? undefined
    : nonNegative(presentation.paragraphSpacingAfterPt);
  const paragraphSpacingBeforePt = usesEm
    ? undefined
    : nonNegative(presentation.paragraphSpacingBeforePt);
  const fontFamily = normalizeDocumentFontFamily(presentation.fontFamily);
  const fontSize = normalizeDocumentFontSize(presentation.fontSize);

  if (
    lineSpacing === undefined &&
    paragraphSpacingAfterEm === undefined &&
    paragraphSpacingBeforeEm === undefined &&
    paragraphSpacingAfterPt === undefined &&
    paragraphSpacingBeforePt === undefined &&
    textIndentCm === undefined &&
    textAlign === undefined &&
    listBlockIndentCm === undefined &&
    listLeftIndent === undefined &&
    listIntervalIndent === undefined &&
    fontFamily === undefined &&
    fontSize === undefined
  ) {
    return undefined;
  }

  return {
    lineSpacing,
    paragraphSpacingAfterEm,
    paragraphSpacingBeforeEm,
    paragraphSpacingAfterPt,
    paragraphSpacingBeforePt,
    textIndentCm,
    textAlign,
    listBlockIndentCm,
    listLeftIndent,
    listIntervalIndent,
    fontFamily,
    fontSize,
  };
}

/**
 * Project {@link ScriderDocumentMetadata} onto an HTML {@link DocumentPresentation}
 * (export / clipboard inline CSS for paragraphs/lists).
 *
 * Maps line/paragraph spacing, indent and document font. Both em and pt spacing
 * fields are copied; {@link resolveDocumentPresentation} keeps em when both are set.
 * Heading policy is projected
 * separately via {@link resolveHeadingPolicy} / {@link headingPolicyStyleParts}
 * onto `h1`–`h6`. `tablePresentation` is read from metadata in `deltaToHtml`
 * when the explicit option is omitted. Returns `undefined` when nothing maps.
 */
export function documentMetadataToPresentation(
  metadata: ScriderDocumentMetadata | undefined,
): DocumentPresentation | undefined {
  if (!metadata) return undefined;

  const presentation: DocumentPresentation = {};
  if (typeof metadata.lineSpacing === 'number') {
    presentation.lineSpacing = metadata.lineSpacing;
  }
  if (typeof metadata.paragraphSpacingBeforeEm === 'number') {
    presentation.paragraphSpacingBeforeEm = metadata.paragraphSpacingBeforeEm;
  }
  if (typeof metadata.paragraphSpacingAfterEm === 'number') {
    presentation.paragraphSpacingAfterEm = metadata.paragraphSpacingAfterEm;
  }
  if (typeof metadata.paragraphSpacingBeforePt === 'number') {
    presentation.paragraphSpacingBeforePt = metadata.paragraphSpacingBeforePt;
  }
  if (typeof metadata.paragraphSpacingAfterPt === 'number') {
    presentation.paragraphSpacingAfterPt = metadata.paragraphSpacingAfterPt;
  }
  if (typeof metadata.textIndentCm === 'number') {
    presentation.textIndentCm = metadata.textIndentCm;
  }
  if (
    metadata.textAlign === 'left' ||
    metadata.textAlign === 'center' ||
    metadata.textAlign === 'right' ||
    metadata.textAlign === 'justify'
  ) {
    presentation.textAlign = metadata.textAlign;
  }
  if (typeof metadata.listBlockIndentCm === 'number') {
    presentation.listBlockIndentCm = metadata.listBlockIndentCm;
  }
  if (metadata.listLeftIndent === 'text' || metadata.listLeftIndent === 'marker') {
    presentation.listLeftIndent = metadata.listLeftIndent;
  }
  if (metadata.listIntervalIndent === '1em' || metadata.listIntervalIndent === '1.5em') {
    presentation.listIntervalIndent = metadata.listIntervalIndent;
  }
  const fontFamily = normalizeDocumentFontFamily(metadata.defaultFont);
  if (fontFamily !== undefined) presentation.fontFamily = fontFamily;
  const fontSize = normalizeDocumentFontSize(metadata.defaultFontSize);
  if (fontSize !== undefined) presentation.fontSize = fontSize;

  return Object.keys(presentation).length > 0 ? presentation : undefined;
}

/** Block tags that receive the document font family. */
const FONT_FAMILY_TAGS = new Set([
  'p',
  'li',
  'blockquote',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

/** Block tags that receive the document body size (headings keep their grid). */
const FONT_SIZE_TAGS = new Set(['p', 'li', 'blockquote', 'td', 'th']);

function cssFontFamilyValue(family: string): string {
  return /^[\w-]+$/.test(family) ? family : `'${family.replace(/'/g, "\\'")}'`;
}

/** Document font family / body size on text blocks. Inline `font` / `size` spans win. */
export function documentFontStyleParts(
  tag: string,
  resolved: ResolvedDocumentPresentation | undefined,
): string[] {
  if (!resolved) return [];
  const parts: string[] = [];
  if (resolved.fontFamily !== undefined && FONT_FAMILY_TAGS.has(tag)) {
    parts.push(`font-family:${cssFontFamilyValue(resolved.fontFamily)}`);
  }
  if (resolved.fontSize !== undefined && FONT_SIZE_TAGS.has(tag)) {
    parts.push(`font-size:${resolved.fontSize}`);
  }
  return parts;
}

/** Block tags that receive document first-line indent. */
const TEXT_INDENT_TAGS = new Set(['p']);

/** Block tags that receive the document text alignment. */
const TEXT_ALIGN_TAGS = new Set(['p', 'li']);

/**
 * `text-align` of a block: its own `align`, else the document alignment.
 * An own `align: 'left'` is written too: it overrides a document alignment, and an
 * editor that paints the document alignment by CSS needs it on the element.
 */
export function blockTextAlignStyleParts(
  tag: string,
  blockAttributes: AttributeMap | undefined,
  resolved: ResolvedDocumentPresentation | undefined,
): string[] {
  const own = blockAttributes?.align;
  const documentAlign = resolved?.textAlign;
  if (typeof own === 'string' && own) return [`text-align: ${own}`];
  return documentAlign !== undefined && TEXT_ALIGN_TAGS.has(tag)
    ? [`text-align: ${documentAlign}`]
    : [];
}

/** One tab. `marker` shifts the whole list by this; `text` is this minus the 1.5em gutter. */
const LIST_LEFT_TAB = '2em';
const LIST_LEFT_TEXT = '0.5em';

/**
 * Extra padding and margin on top-level `<ul>`/`<ol>`.
 * List-block cm shifts marker + text. Left indent stacks on that margin
 * (`marker` = 2em, `text` = 2em − 1.5em gutter). Interval replaces the
 * vertical margin only when set to 1em or 1.5em.
 */
export function documentPresentationListWrapperStyleParts(
  resolved: ResolvedDocumentPresentation | undefined,
): string[] {
  if (!resolved) return [];
  const parts: string[] = [];
  if (resolved.listBlockIndentCm) {
    parts.push('padding-left:1.25em');
  }
  const leftEm =
    resolved.listLeftIndent === 'marker'
      ? LIST_LEFT_TAB
      : resolved.listLeftIndent === 'text'
        ? LIST_LEFT_TEXT
        : undefined;
  if (resolved.listBlockIndentCm !== undefined && leftEm !== undefined) {
    parts.push(`margin-left:calc(${resolved.listBlockIndentCm}cm + ${leftEm})`);
  } else if (resolved.listBlockIndentCm !== undefined) {
    parts.push(`margin-left:${resolved.listBlockIndentCm}cm`);
  } else if (leftEm !== undefined) {
    parts.push(`margin-left:${leftEm}`);
  }
  if (resolved.listIntervalIndent === '1em' || resolved.listIntervalIndent === '1.5em') {
    parts.push(`margin-top:${resolved.listIntervalIndent}`);
    parts.push(`margin-bottom:${resolved.listIntervalIndent}`);
  }
  return parts;
}

/**
 * Document-level first-line indent only (no per-block attr).
 *
 * @deprecated Superseded by {@link blockTextIndentStyleParts}, which resolves the
 * per-block `scrider-text-indent` attr with the document default as fallback and
 * is what {@link blockPresentationStyleParts} now uses. Kept exported for
 * backward compatibility; output is unchanged for document-only callers.
 */
export function documentPresentationStyleParts(
  tag: string,
  resolved: ResolvedDocumentPresentation | undefined,
): string[] {
  if (!resolved) return [];

  const parts: string[] = [];

  if (resolved.textIndentCm !== undefined && TEXT_INDENT_TAGS.has(tag)) {
    parts.push(`text-indent:${resolved.textIndentCm}cm`);
  }

  return parts;
}

/**
 * All block presentation styles for deltaToHtml: Delta attrs, then document defaults.
 *
 * First-line indent now resolves per-block: baked `scrider-text-indent` wins over
 * the document `textIndentCm` default (previously the per-block attr was dropped
 * on export). Output for document-only paragraphs is unchanged.
 */
export function blockPresentationStyleParts(
  tag: string,
  blockAttributes: AttributeMap | undefined,
  resolved: ResolvedDocumentPresentation | undefined,
): string[] {
  return [
    ...blockLineHeightStyleParts(tag, blockAttributes, resolved),
    ...blockParagraphMarginStyleParts(tag, blockAttributes, resolved),
    ...blockTextIndentStyleParts(tag, blockAttributes, resolved),
    ...documentFontStyleParts(tag, resolved),
  ];
}

export { LINE_HEIGHT_BLOCK_TAGS };

export function joinStyleParts(parts: string[]): string {
  return parts.length > 0 ? ` style="${parts.join('; ')}"` : '';
}
