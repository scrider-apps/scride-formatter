// Core types and classes
export type {
  ColumnLayout,
  DocumentOrigin,
  DocumentStyle,
  FormulaGap,
  FormulaSize,
  FormulaSpacing,
  PageColumnsMetadata,
  PageNumbersMetadata,
  PageOrientation,
  ScriderDocumentMetadata,
  TableSpacing,
} from './document-metadata';
export {
  COLUMN_SECTION_ATTR,
  COLUMN_SECTION_MAX_COUNT,
  columnSectionFormat,
  isColumnSection,
  type ColumnSection,
} from './formats/block/column-section';
export {
  DOCUMENT_STYLE_FIELDS,
  FORMULA_SPACING_DEFAULT_EM,
  FORMULA_TAG_INDENT_DEFAULT_EM,
  documentStyle,
  resolveFormulaSize,
  resolveFormulaSpacing,
  resolveFormulaTagIndent,
  resolveTableSpacing,
  sameDocumentStyle,
  withDocumentStyle,
} from './document-metadata';
export type {
  CodeWidgetEmbedUrlFn,
  EmbedIsolationOptions,
  Format,
  FormatDefinition,
  FormatMatchResult,
  FormatRenderContext,
  FormatScope,
} from './Format';
export { Registry } from './Registry';

// Block handler infrastructure
export type { BlockHandler, BlockContext, BlockRenderOptions } from './BlockHandler';
export { BlockHandlerRegistry } from './BlockHandlerRegistry';

// Block implementations
export type {
  TableBlockData,
  CellData,
  CellAlign,
  CellHorizontalAlign,
  CellVerticalAlign,
  TableBlockFloat,
} from './blocks/table';
export {
  tableBlockHandler,
  enrichTableBlockFromHost,
  EXT_TABLE_HOST_ATTR,
  EXT_TABLE_HOST_CLASS,
  CELL_BACKGROUND_ATTR,
  CELL_TONE_ATTR,
  cellBackgroundAttrs,
  TABLE_BORDER_COLOR_ATTR,
  TABLE_BORDER_COLOR_VAR,
  TABLE_BORDER_NONE,
  TABLE_CELL_PADDING_ATTR,
  TABLE_REPEAT_HEADER_ATTR,
} from './blocks/table';
export type { FootnotesBlockData } from './blocks/footnotes';
export { footnotesBlockHandler } from './blocks/footnotes';
export type { AlertBlockData, AlertType } from './blocks/alert';
export { ALERT_TYPES, alertBlockHandler } from './blocks/alert';
export type { ColumnsBlockData } from './blocks/columns';
export { columnsBlockHandler } from './blocks/columns';
export type { BoxBlockData, BoxFloat, BoxOverflow, BoxOpAttributes } from './blocks/box';
export {
  BOX_FLOAT_VALUES,
  BOX_OVERFLOW_VALUES,
  boxBlockHandler,
  extractBoxOpAttributes,
} from './blocks/box';
export type { TocBlockData, TocEntry } from './blocks/toc';
export {
  TOC_ATTR,
  TOC_CLASS,
  TOC_LEADER_CLASS,
  TOC_LINE_CLASS,
  TOC_PAGE_CLASS,
  TOC_TITLE_CLASS,
  tocBlockHandler,
} from './blocks/toc';

// Default registry
export {
  createDefaultRegistry,
  createDefaultBlockHandlers,
  defaultBlockFormats,
  defaultEmbedFormats,
  defaultFormats,
  defaultInlineFormats,
} from './defaults';

// All formats
export * from './formats';

// Utilities
export * from './utils';
