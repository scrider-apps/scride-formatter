/**
 * Document-level metadata (Scrider format extension).
 *
 * Concrete schema for the opaque `scrider-metadata` sibling field defined in
 * `@scrider/delta` (`ScriderDocument`). It carries document-wide defaults ONCE
 * (line spacing, paragraph spacing, indent, heading policy, heading numbers,
 * fonts, table presentation) instead of duplicating them as block attributes
 * on every `\n`.
 *
 * Layering:
 * - `@scrider/delta` treats the value as opaque `Record<string, unknown>` — it
 *   never participates in `length()`, selection indices, OT, or partial copy/paste.
 * - `@scrider/formatter` is the CONTRACT OWNER of this concrete shape.
 * - `@scrider/editor-core` / `@scrider/editor-react` consume it (state, CSS vars,
 *   export projection).
 *
 * All fields are optional and additive: extending the interface never changes the
 * op-stream and is backward compatible.
 *
 * Projection:
 * - Spacing / indent → {@link documentMetadataToPresentation} (paragraph CSS).
 * - Heading policy → {@link resolveHeadingPolicy} / heading block styles on `h1`–`h6`.
 * - `tablePresentation` → same shape as `DeltaToHtmlOptions.tablePresentation`
 *   (used when the explicit option is omitted).
 * - Formula size → {@link resolveFormulaSize}, read by the host that draws formulas.
 * - Formula block spacing and `\tag` indent → {@link resolveFormulaSpacing} and
 *   {@link resolveFormulaTagIndent}, read by the same host.
 */

import type { TableFormat, TablePresentation } from '../conversion/html/table-presentation';

/**
 * Page numbers of {@link ScriderDocumentMetadata.pageNumbers}. Sheets count from 1;
 * a sheet's number is its `start` value, else the previous sheet's number + 1.
 * A hidden sheet keeps its number in the count (title page).
 */
export interface PageNumbersMetadata {
  /** Margin with the number, centered. */
  position: 'top' | 'bottom';
  /** Sheets without a visible number, e.g. `[1]`. */
  hidden?: number[];
  /** Number written by hand from a sheet on, sheet → number, e.g. `{ "5": 10 }`. */
  start?: Record<string, number>;
}

/** {@link ScriderDocumentMetadata.tableSpacing}. Since 1.50.0. */
export interface TableSpacing {
  /** `em` — of the document size. */
  unit: 'pt' | 'em';
  before: number;
  after: number;
}

/** {@link ScriderDocumentMetadata.pageOrientation}. Since 1.46.0. */
export type PageOrientation = 'portrait' | 'landscape';

/**
 * Columns of the whole document. {@link ScriderDocumentMetadata.pageColumns}.
 * A fragment of the document may override this with its own mark; that mark is
 * not a metadata field. Since 1.53.0.
 */
export interface PageColumnsMetadata {
  /**
   * Number of columns: 1, 2, 3, or more. The omitted metadata key is no column
   * layout — the ribbon keeps its own width.
   */
  count: number;
  /** Minimum column width in CSS px. */
  minWidthPx?: number;
  /** Maximum column width in CSS px. */
  maxWidthPx?: number;
  /** Gap between columns in CSS px. */
  gapPx?: number;
  /**
   * Relative widths in document order, excluding gaps. For 2–12 columns,
   * use `count` positive integers totalling 10,000 (e.g. [2500, 5000, 2500]).
   * Omit for equal columns. Since 1.54.0.
   */
  weights?: number[];
}

/** Shared shape of the document-wide layout and an independent fragment override. */
export type ColumnLayout = PageColumnsMetadata;

export interface ScriderDocumentMetadata {
  /**
   * Line spacing multiplier, e.g. `1.5`. A Word multiple: a share of the font's
   * single line (ascender, descender and line gap), unless {@link lineSpacingCss}.
   * HTML output writes it as CSS `line-height`.
   */
  lineSpacing?: number;
  /**
   * {@link lineSpacing} and the block `scrider-line-height` are a share of the font
   * size, as CSS `line-height`. Omitted — a Word multiple. Since 1.36.0.
   */
  lineSpacingCss?: boolean;
  /** Space before plain paragraphs in em, e.g. `0.5`. */
  paragraphSpacingBeforeEm?: number;
  /** Space after plain paragraphs in em, e.g. `0.5`. */
  paragraphSpacingAfterEm?: number;
  /**
   * Space before plain paragraphs in pt. A document uses either the em pair or
   * the pt pair. When any em field is set, these are ignored. Since 1.34.0.
   */
  paragraphSpacingBeforePt?: number;
  /**
   * Space after plain paragraphs in pt. Ignored when any em spacing field is set.
   * Since 1.34.0.
   */
  paragraphSpacingAfterPt?: number;
  /** First-line indent in cm on `<p>` (lists use {@link listBlockIndentCm}). */
  textIndentCm?: number;
  /**
   * Alignment of paragraphs and list items. A block `align` wins; with a document
   * alignment other than left, a block `align: 'left'` is kept as an override.
   * Headings follow {@link headingAlign}. Omitted = left. Since 1.31.0.
   */
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  /** Extra left indent in cm on top-level `<ul>`/`<ol>` (shifts marker + text). */
  listBlockIndentCm?: number;
  /**
   * Ordered lists put the number in the first line and shift that line by
   * {@link textIndentCm}. One item opts out with the block attribute
   * `scrider-text-indent` set to `0`. Omitted — ordinary lists, and
   * {@link listBlockIndentCm} shifts the whole list. Bullets stay ordinary.
   * Since 1.33.0.
   */
  listFirstLine?: boolean;
  /**
   * Top-level list shift, in em of the document size. `text` puts the body on
   * one 2em tab (markers hang in the gutter, 2em − 1.5em). `marker` shifts the
   * whole list by one 2em tab. Omitted = no extra left indent.
   * Stacks with {@link listBlockIndentCm}.
   */
  listLeftIndent?: 'text' | 'marker';
  /**
   * Vertical margin around a top-level list. Omitted = the editor default
   * (0.5em). `1em` and `1.5em` replace that margin. Stacks with
   * {@link listBlockIndentCm}.
   */
  listIntervalIndent?: '1em' | '1.5em';
  /**
   * Extra space above/below a list block (beyond body line-height).
   * Default on when omitted. Unused by projection; interval lives in
   * {@link listIntervalIndent}.
   */
  listTopPadding?: boolean;
  /** Document heading horizontal alignment policy. Presence = policy on. */
  headingAlign?: 'left' | 'center' | 'right';
  /** Document heading bold policy. `true` = force bold on `h1`–`h6`. */
  headingBold?: boolean;
  /**
   * Named heading size-grid preset id (`scrider` | `google` | `word` | `browser` | `githubEm`).
   * Ignored when {@link headingAuto} is true.
   */
  headingSizeGridPreset?: string;
  /**
   * Heading sizes H1–H6 in `pt` (`['14pt', '14pt', …]`), six values. Wins over
   * {@link headingSizeGridPreset}; ignored when {@link headingAuto} is true.
   * Since 1.40.0.
   */
  headingSizes?: string[];
  /**
   * When true, headings use browser/CSS natural size (no size-grid projection).
   * Mutually exclusive with {@link headingSizeGridPreset} in Settings UI.
   */
  headingAuto?: boolean;
  /**
   * Heading decoration preset (`none` | `default` | `scrider` | `github` | `llm` | `lage`).
   * `none` and an omitted value are no heading margin. `default` is `0.5em` below.
   * Editor: `data-scrider-heading-decoration`. Export: PDF vertical rhythm.
   * `default` since 1.35.0.
   */
  headingDecoration?: 'none' | 'default' | 'scrider' | 'github' | 'llm' | 'lage';
  /**
   * When true, `h1`–`h6` also get the document first-line indent
   * ({@link textIndentCm}). Off by default: body indent does not move headings.
   * Never applied to center / right aligned headings.
   */
  headingTextIndent?: boolean;
  /** Default document font family (bare family name, e.g. `Georgia`). */
  defaultFont?: string;
  /**
   * Default document body size in `pt`, e.g. `14pt`. Other units are ignored.
   * Headings keep their size grid.
   */
  defaultFontSize?: string;
  /**
   * Page layout preset id (`normal` | `narrow` | `moderate` | `wide`): page margins of the
   * editor content and of Word / PDF export. Omitted = the editor's own padding and the
   * exporter's default page. The editor owns the preset table.
   */
  pageLayout?: string;
  /**
   * Orientation of the document's sheets on the Academic sheet and in PDF and Word.
   * Omitted — portrait. {@link pageLayout} margins stay on their sides: `top` is the
   * top of the turned sheet. Since 1.46.0.
   */
  pageOrientation?: PageOrientation;
  /**
   * Columns of the whole document: count, and optional min / max width and gap
   * in CSS px. Omitted — no column layout. A fragment may set its own columns;
   * that mark is not this field. Not applied by itself: the host that draws the
   * document reads it. Not part of a style template. Since 1.53.0.
   */
  pageColumns?: PageColumnsMetadata;
  /**
   * Editor opens this document as the Academic sheet. Omitted — the ribbon.
   * Breaks are measured on screen and are not stored. Since 1.33.0.
   */
  academicView?: boolean;
  /**
   * On the Academic sheet, copy the table header onto each following page.
   * Omitted — the header stays at the start of the table. Ignored without
   * {@link academicView}. An Extended Table may set its own `repeatHeader`.
   * Since 1.33.0.
   */
  repeatTableHeader?: boolean;
  /**
   * Page numbers on the Academic sheet and in PDF and Word. Omitted — no numbers.
   * Since 1.41.0.
   */
  pageNumbers?: PageNumbersMetadata;
  /**
   * Which heading levels number themselves. `h1` — H1 only, `h1+h2` — H1 and H2,
   * `h1+h2+h3` — H1–H3. Omitted — no level numbers itself. Digits are not stored:
   * a heading opts in or out with the block attribute `header-numbered`. Since 1.32.0.
   */
  numberedHeaders?: 'h1' | 'h1+h2' | 'h1+h2+h3';
  /**
   * Simple / view table chrome (borders, header shade, zebra). Same shape as
   * `DeltaToHtmlOptions.tablePresentation`. Persisted with the document so export
   * matches Settings without a separate channel.
   */
  tablePresentation?: TablePresentation;
  /**
   * Cell text of every table, as Word stores it: line spacing, alignment, padding,
   * vertical alignment. Not applied by itself: a host that draws tables like Word
   * passes it as `tablePresentation.format`. Since 1.37.0.
   */
  tableFormat?: TableFormat;
  /**
   * Space before and after every table. Omitted — the host's own. Not applied by
   * itself: the host reads {@link resolveTableSpacing}. Since 1.50.0.
   */
  tableSpacing?: TableSpacing;
  /**
   * Size of every formula as a share of the text around it: a paragraph, a table
   * cell, a heading. A document uses either this or {@link formulaSizePt}; when
   * both are set, this one wins. Not applied by itself: the host that draws
   * formulas reads {@link resolveFormulaSize}. Since 1.39.0.
   */
  formulaScale?: number;
  /** Size of every formula in pt. Ignored when {@link formulaScale} is set. Since 1.39.0. */
  formulaSizePt?: number;
  /**
   * Space before a display formula block in em: a formula alone in its paragraph,
   * or a `math` fence. A document uses either the em pair or the pt pair. When
   * any em field is set, the pt pair is ignored. Omitted — `1.1`. Not applied by
   * itself: the host that draws formulas reads {@link resolveFormulaSpacing}.
   * Since 1.43.0.
   */
  formulaSpacingBeforeEm?: number;
  /**
   * Space after a display formula block in em. Same pair rule as
   * {@link formulaSpacingBeforeEm}. Omitted — `1.1`. Since 1.43.0.
   */
  formulaSpacingAfterEm?: number;
  /**
   * Space before a display formula block in pt. Ignored when any em spacing
   * field is set. Since 1.43.0.
   */
  formulaSpacingBeforePt?: number;
  /**
   * Space after a display formula block in pt. Ignored when any em spacing
   * field is set. Since 1.43.0.
   */
  formulaSpacingAfterPt?: number;
  /**
   * Indent of a `\tag` number from the right edge of a display formula, in em.
   * A document uses either this or {@link formulaTagIndentPt}; when both are
   * set, this one wins. Omitted — `1`. Not applied by itself: the host reads
   * {@link resolveFormulaTagIndent}. Since 1.43.0.
   */
  formulaTagIndentEm?: number;
  /**
   * Indent of a `\tag` number from the right edge, in pt. Ignored when
   * {@link formulaTagIndentEm} is set. Since 1.43.0.
   */
  formulaTagIndentPt?: number;
  /**
   * Style of the file the document was imported from, to return to. Written by the
   * import only; a later import replaces it. Not applied by itself and not exported.
   * Since 1.42.0.
   */
  origin?: DocumentOrigin;
}

/**
 * Fields a style template sets: fonts, spacing, paragraph, lists, headings, tables,
 * formulas. Page margins ({@link ScriderDocumentMetadata.pageLayout}), orientation, columns, page numbers,
 * heading numbers, the Academic sheet and a repeated table header are not part of a
 * style. Since 1.42.0. List look and formula size, spacing and tag indent since 1.44.0.
 * Table spacing since 1.50.0. Columns since 1.53.0.
 */
export const DOCUMENT_STYLE_FIELDS = [
  'defaultFont',
  'defaultFontSize',
  'lineSpacing',
  'lineSpacingCss',
  'paragraphSpacingBeforeEm',
  'paragraphSpacingAfterEm',
  'paragraphSpacingBeforePt',
  'paragraphSpacingAfterPt',
  'textAlign',
  'textIndentCm',
  'listBlockIndentCm',
  'listFirstLine',
  'listLeftIndent',
  'listIntervalIndent',
  'listTopPadding',
  'headingAlign',
  'headingBold',
  'headingSizeGridPreset',
  'headingSizes',
  'headingAuto',
  'headingDecoration',
  'headingTextIndent',
  'tablePresentation',
  'tableFormat',
  'tableSpacing',
  'formulaScale',
  'formulaSizePt',
  'formulaSpacingBeforeEm',
  'formulaSpacingAfterEm',
  'formulaSpacingBeforePt',
  'formulaSpacingAfterPt',
  'formulaTagIndentEm',
  'formulaTagIndentPt',
] as const satisfies readonly (keyof ScriderDocumentMetadata)[];

/** A document style: the {@link DOCUMENT_STYLE_FIELDS} that are set. Since 1.42.0. */
export type DocumentStyle = Pick<ScriderDocumentMetadata, (typeof DOCUMENT_STYLE_FIELDS)[number]>;

/** {@link ScriderDocumentMetadata.origin}. Since 1.42.0. */
export interface DocumentOrigin {
  /** File name, e.g. `thesis.docx`. */
  name: string;
  /** Style of the file. A field it lacks is a field the file did not set. */
  style: DocumentStyle;
}

/** The style fields set in `metadata`. Since 1.42.0. */
export function documentStyle(metadata: ScriderDocumentMetadata | null | undefined): DocumentStyle {
  const style: Record<string, unknown> = {};
  for (const key of DOCUMENT_STYLE_FIELDS) {
    const value = metadata?.[key];
    if (value !== undefined) style[key] = value;
  }
  return style as DocumentStyle;
}

/**
 * `metadata` with its style replaced by `style`: a style field `style` lacks is
 * removed, other fields stay. Since 1.42.0.
 */
export function withDocumentStyle(
  metadata: ScriderDocumentMetadata | null | undefined,
  style: DocumentStyle,
): ScriderDocumentMetadata {
  const next: Record<string, unknown> = { ...metadata };
  for (const key of DOCUMENT_STYLE_FIELDS) delete next[key];
  return { ...next, ...documentStyle(style) } as ScriderDocumentMetadata;
}

/** Both have the same style, compared by value. Since 1.42.0. */
export function sameDocumentStyle(
  a: ScriderDocumentMetadata | null | undefined,
  b: ScriderDocumentMetadata | null | undefined,
): boolean {
  const left = documentStyle(a);
  const right = documentStyle(b);
  return DOCUMENT_STYLE_FIELDS.every((key) => sameValue(left[key], right[key]));
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const other = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return (
    keys.length === other.length &&
    keys.every((k) =>
      sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}

/** Formula size of a document: a share of the surrounding text, or pt. */
export type FormulaSize = { scale: number } | { pt: number };

/**
 * Formula size the document asks for. Omitted or invalid fields — the size of
 * the surrounding text, `{ scale: 1 }`. Since 1.39.0.
 */
export function resolveFormulaSize(
  metadata: Pick<ScriderDocumentMetadata, 'formulaScale' | 'formulaSizePt'> | null | undefined,
): FormulaSize {
  const scale = metadata?.formulaScale;
  if (typeof scale === 'number' && Number.isFinite(scale) && scale > 0) return { scale };
  const pt = metadata?.formulaSizePt;
  if (typeof pt === 'number' && Number.isFinite(pt) && pt > 0) return { pt };
  return { scale: 1 };
}

/** A length the document stores: em of the surrounding text, or pt. */
export type FormulaGap = { em: number } | { pt: number };

/** Space before and after a display formula block. */
export interface FormulaSpacing {
  before: FormulaGap;
  after: FormulaGap;
}

/** Default space before and after a display formula, in em. Since 1.43.0. */
export const FORMULA_SPACING_DEFAULT_EM = 1.1;

/** Default `\tag` indent from the right edge, in em. Since 1.43.0. */
export const FORMULA_TAG_INDENT_DEFAULT_EM = 1;

function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Space around tables the document asks for; `null` — omitted or invalid. Since 1.50.0. */
export function resolveTableSpacing(
  metadata: Pick<ScriderDocumentMetadata, 'tableSpacing'> | null | undefined,
): TableSpacing | null {
  const spacing = metadata?.tableSpacing;
  const before = nonNegative(spacing?.before);
  const after = nonNegative(spacing?.after);
  if (before === undefined || after === undefined) return null;
  if (spacing?.unit !== 'pt' && spacing?.unit !== 'em') return null;
  return { unit: spacing.unit, before, after };
}

function formulaGap(em: unknown, pt: unknown, useEm: boolean): FormulaGap {
  if (useEm) return { em: nonNegative(em) ?? FORMULA_SPACING_DEFAULT_EM };
  const points = nonNegative(pt);
  return points === undefined ? { em: FORMULA_SPACING_DEFAULT_EM } : { pt: points };
}

/**
 * Space before and after a display formula block. No keys — `1.1em` on both
 * sides. Any em field selects the em pair; a missing side of that pair stays
 * `1.1em`. Otherwise the pt pair is used, and a missing side stays `1.1em`.
 * `0` is a gap of zero. Since 1.43.0.
 */
export function resolveFormulaSpacing(
  metadata:
    | Pick<
        ScriderDocumentMetadata,
        | 'formulaSpacingBeforeEm'
        | 'formulaSpacingAfterEm'
        | 'formulaSpacingBeforePt'
        | 'formulaSpacingAfterPt'
      >
    | null
    | undefined,
): FormulaSpacing {
  const beforeEm = nonNegative(metadata?.formulaSpacingBeforeEm);
  const afterEm = nonNegative(metadata?.formulaSpacingAfterEm);
  const useEm = beforeEm !== undefined || afterEm !== undefined;
  return {
    before: formulaGap(metadata?.formulaSpacingBeforeEm, metadata?.formulaSpacingBeforePt, useEm),
    after: formulaGap(metadata?.formulaSpacingAfterEm, metadata?.formulaSpacingAfterPt, useEm),
  };
}

/**
 * `\tag` indent the document asks for. The em field wins when both are set.
 * Omitted or invalid — `1em`. `0` puts the number on the right edge. Since 1.43.0.
 */
export function resolveFormulaTagIndent(
  metadata:
    | Pick<ScriderDocumentMetadata, 'formulaTagIndentEm' | 'formulaTagIndentPt'>
    | null
    | undefined,
): FormulaGap {
  const em = nonNegative(metadata?.formulaTagIndentEm);
  if (em !== undefined) return { em };
  const pt = nonNegative(metadata?.formulaTagIndentPt);
  if (pt !== undefined) return { pt };
  return { em: FORMULA_TAG_INDENT_DEFAULT_EM };
}
