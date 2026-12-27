/**
 * Simple Table HTML presentation options for deltaToHtml (clipboard, export).
 * Structural data stays in Delta (table-row, table-col-align); this only affects inline styles.
 */

/** Column/cell horizontal alignment (GFM subset). */
export type TableCellAlign = 'left' | 'center' | 'right';

/**
 * Cell text of every table in the document, as Word stores it on the paragraphs
 * of a cell and on the cell. Since 1.37.0.
 */
export interface TableFormat {
  /** Line spacing multiplier, read as the document `lineSpacing` (with `lineSpacingCss`). */
  lineSpacing?: number;
  /** Cells without `table-col-align`, header cells too. Omitted = left. */
  align?: 'left' | 'center' | 'right' | 'justify';
  /** Cell padding in pt: top, right, bottom, left. */
  cellPaddingPt?: [number, number, number, number];
  /** Omitted = top. */
  verticalAlign?: 'top' | 'middle' | 'bottom';
  /**
   * Font size of cell text in pt, the size of the cell paragraph in Word. Omitted = the
   * document size. Since 1.38.0.
   */
  fontSizePt?: number;
}

/** Optional styling when serializing Simple Tables to HTML. */
export interface TablePresentation {
  /** Full 1px border on all cell sides. When true, `line` is ignored. */
  grid?: boolean;
  /** Bottom border only (DeepSeek / ChatGPT). Used when `grid` is not true. */
  line?: boolean;
  /** Border color as explicit hex (e.g. `#e7e7e7`). */
  borderColor?: string;
  /** Background on header cells (`th`). */
  headerShade?: boolean;
  /** Background on even table rows in the body (see `isZebraBodyRow`). */
  zebraRows?: boolean;
  /** `font-weight: bold` on `th`. */
  headerBold?: boolean;
  /** `text-align: center` on `th` (GitHub-style header). */
  headerCenter?: boolean;
  /**
   * Alignment for cells without `table-col-align` in Delta. Never overrides GFM column align.
   * @default 'left'
   */
  defaultCellAlign?: TableCellAlign;
  /**
   * Cell text as in Word. When set, wins over the padding, `headerCenter` and
   * `defaultCellAlign`. Since 1.37.0.
   */
  format?: TableFormat;
}

/** Default table border (HTML / clipboard / PDF host should share). */
export const TABLE_BORDER_COLOR = '#e7e7e7';
/** Header shade fill — matches editor light `--color-bg-hover` (`#e9ecef`). */
export const TABLE_HEADER_BG = '#e9ecef';
/**
 * Zebra body-row fill — canon aligned with editor/demo light
 * `--color-table-zebra` (`#f6f8fa`, arch-set1 #12).
 */
export const TABLE_ZEBRA_BG = '#f6f8fa';

const DEFAULT_BORDER_COLOR = TABLE_BORDER_COLOR;
const DEFAULT_HEADER_BG = TABLE_HEADER_BG;
const DEFAULT_ZEBRA_BG = TABLE_ZEBRA_BG;
const CELL_PADDING = '6px 13px';

export interface ResolvedTablePresentation {
  grid: boolean;
  line: boolean;
  borderColor: string;
  headerShade: boolean;
  zebraRows: boolean;
  headerBold: boolean;
  headerCenter: boolean;
  defaultCellAlign: TableCellAlign;
  format: TableFormat | undefined;
}

export function resolveTablePresentation(
  presentation?: TablePresentation,
): ResolvedTablePresentation {
  return {
    grid: presentation?.grid === true,
    line: presentation?.line === true && presentation?.grid !== true,
    borderColor: presentation?.borderColor ?? DEFAULT_BORDER_COLOR,
    headerShade: presentation?.headerShade === true,
    zebraRows: presentation?.zebraRows === true,
    headerBold: presentation?.headerBold === true,
    headerCenter: presentation?.headerCenter === true,
    defaultCellAlign: presentation?.defaultCellAlign ?? 'left',
    format: presentation?.format,
  };
}

/**
 * Match editor/CSS zebra on `tbody tr:nth-child(even) td`.
 * First body row stays light; 2nd, 4th, … get {@link TABLE_ZEBRA_BG}.
 * `headerRowCount` is unused (thead/tbody split) — kept for call-site stability.
 */
export function isZebraBodyRow(_headerRowCount: number, bodyRowIndex: number): boolean {
  return bodyRowIndex % 2 === 1;
}

function isTableCellAlign(value: string | undefined): value is TableCellAlign {
  return value === 'left' || value === 'center' || value === 'right';
}

export function tableOpenTag(presentation: ResolvedTablePresentation): string {
  if (!presentation.grid && !presentation.line) {
    return '<table>';
  }
  return `<table style="border-collapse: collapse">`;
}

export interface TableCellStyleParams {
  presentation: ResolvedTablePresentation;
  cellTag: 'th' | 'td';
  colAlign?: string | undefined;
  /** Own fill of the cell (hex); wins over the header shade and zebra. Since 1.47.0. */
  background?: string | undefined;
  headerRowCount: number;
  /** Index among body rows only (0 = first `<tr>` in `<tbody>`). */
  bodyRowIndex?: number | undefined;
}

export function buildTableCellStyleAttr(params: TableCellStyleParams): string {
  const { presentation, cellTag, colAlign, headerRowCount, bodyRowIndex } = params;
  const parts: string[] = [];
  const format = presentation.format;

  const pad = format?.cellPaddingPt;
  parts.push(`padding: ${pad ? pad.map((pt) => `${pt}pt`).join(' ') : CELL_PADDING}`);

  const color = presentation.borderColor;
  if (presentation.grid) {
    parts.push(`border: 1px solid ${color}`);
  } else if (presentation.line) {
    const width = cellTag === 'th' ? '1px' : '0.5px';
    parts.push(`border-bottom: ${width} solid ${color}`);
  }

  let textAlign: TableCellAlign | 'justify' | undefined;
  if (format) {
    textAlign = isTableCellAlign(colAlign) ? colAlign : (format.align ?? 'left');
  } else if (cellTag === 'th' && presentation.headerCenter) {
    textAlign = 'center';
  } else if (isTableCellAlign(colAlign)) {
    textAlign = colAlign;
  } else if (colAlign == null || colAlign === 'left') {
    textAlign = presentation.defaultCellAlign;
  }

  if (textAlign && (textAlign !== 'left' || (format && cellTag === 'th'))) {
    parts.push(`text-align: ${textAlign}`);
  }
  if (format?.fontSizePt !== undefined) {
    parts.push(`font-size: ${format.fontSizePt}pt`);
  }
  if (format?.lineSpacing !== undefined) {
    parts.push(`line-height: ${format.lineSpacing}`);
  }
  if (format?.verticalAlign && format.verticalAlign !== 'top') {
    parts.push(`vertical-align: ${format.verticalAlign}`);
  }

  if (cellTag === 'th' && presentation.headerBold) {
    parts.push('font-weight: bold');
  }

  if (params.background) {
    parts.push(`background-color: ${params.background}`);
  } else if (cellTag === 'th' && presentation.headerShade) {
    parts.push(`background-color: ${DEFAULT_HEADER_BG}`);
  } else if (
    cellTag === 'td' &&
    presentation.zebraRows &&
    bodyRowIndex !== undefined &&
    isZebraBodyRow(headerRowCount, bodyRowIndex)
  ) {
    parts.push(`background-color: ${DEFAULT_ZEBRA_BG}`);
  }

  return ` style="${parts.join('; ')}"`;
}
