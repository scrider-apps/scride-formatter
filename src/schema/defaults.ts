import type { Format } from './Format';
import { Registry } from './Registry';
import { columnSectionFormat } from './formats/block/column-section';

// Inline formats
import {
  backgroundFormat,
  boldFormat,
  codeFormat,
  colorFormat,
  fontFormat,
  italicFormat,
  kbdFormat,
  linkFormat,
  markFormat,
  sizeFormat,
  strikeFormat,
  subscriptFormat,
  superscriptFormat,
  underlineFormat,
} from './formats/inline';

// Block formats
import {
  accordionBodyFormat,
  accordionCollapsedFormat,
  accordionFloatFormat,
  accordionFormat,
  accordionLangFormat,
  accordionWidthFormat,
  alignFormat,
  blockquoteFormat,
  codeBlockFloatFormat,
  codeBlockFormat,
  codeBlockHeightFormat,
  codeBlockWidthFormat,
  dialogFloatFormat,
  dialogIdFormat,
  dialogLangFormat,
  dialogModelFormat,
  dialogReadonlyFormat,
  dialogRoleFormat,
  dialogSrcFormat,
  dialogViewFormat,
  dialogVoiceFormat,
  dialogWidthFormat,
  quizLangFormat,
  voiceIdFormat,
  voiceLangFormat,
  voiceModelFormat,
  voiceRoleFormat,
  voiceSrcFormat,
  voiceViewFormat,
  voiceVoiceFormat,
  quizFloatFormat,
  quizIdFormat,
  quizLimitFormat,
  quizPhaseFormat,
  quizPickFormat,
  quizRoleFormat,
  quizTimeFormat,
  quizViewFormat,
  quizWidthFormat,
  voiceFloatFormat,
  voiceWidthFormat,
  soundboxFloatFormat,
  soundboxHashFormat,
  soundboxIdFormat,
  soundboxLangFormat,
  soundboxModelFormat,
  soundboxSrcFormat,
  soundboxVoiceFormat,
  soundboxWidthFormat,
  headerFormat,
  headerIdFormat,
  headerNumberedFormat,
  titulFormat,
  subtitulFormat,
  indentFormat,
  listFormat,
  tableRowFormat,
  tableColFormat,
  tableHeaderFormat,
  tableColAlignFormat,
  tableCellBackgroundFormat,
} from './formats/block';

// Embed formats
import {
  audioFormat,
  blockFormat,
  codeWidgetFormat,
  dividerFormat,
  footnoteRefFormat,
  formulaFormat,
  imageFormat,
  softBreakFormat,
  videoFormat,
} from './formats/embed';

// Block handlers
import { BlockHandlerRegistry } from './BlockHandlerRegistry';
import { tableBlockHandler } from './blocks/table';
import { footnotesBlockHandler } from './blocks/footnotes';
import { alertBlockHandler } from './blocks/alert';
import { columnsBlockHandler } from './blocks/columns';
import { boxBlockHandler } from './blocks/box';
import { tocBlockHandler } from './blocks/toc';

/**
 * All default inline formats
 */
export const defaultInlineFormats: Format[] = [
  boldFormat,
  italicFormat,
  underlineFormat,
  strikeFormat,
  subscriptFormat,
  superscriptFormat,
  codeFormat,
  linkFormat,
  colorFormat,
  backgroundFormat,
  fontFormat,
  sizeFormat,
  markFormat,
  kbdFormat,
];

/**
 * All default block formats
 */
export const defaultBlockFormats: Format[] = [
  columnSectionFormat,
  headerFormat,
  headerIdFormat,
  headerNumberedFormat,
  titulFormat,
  subtitulFormat,
  blockquoteFormat,
  codeBlockFormat,
  codeBlockWidthFormat,
  codeBlockHeightFormat,
  codeBlockFloatFormat,
  listFormat,
  alignFormat,
  indentFormat,
  tableRowFormat,
  tableColFormat,
  tableHeaderFormat,
  tableColAlignFormat,
  tableCellBackgroundFormat,
  accordionFormat,
  accordionCollapsedFormat,
  accordionBodyFormat,
  accordionWidthFormat,
  accordionFloatFormat,
  quizIdFormat,
  quizRoleFormat,
  quizViewFormat,
  quizWidthFormat,
  quizFloatFormat,
  dialogWidthFormat,
  dialogFloatFormat,
  voiceWidthFormat,
  voiceFloatFormat,
  quizPickFormat,
  quizPhaseFormat,
  quizLimitFormat,
  quizTimeFormat,
  quizLangFormat,
  accordionLangFormat,
  dialogIdFormat,
  dialogRoleFormat,
  dialogViewFormat,
  dialogLangFormat,
  dialogModelFormat,
  dialogVoiceFormat,
  dialogSrcFormat,
  dialogReadonlyFormat,
  voiceIdFormat,
  voiceRoleFormat,
  voiceViewFormat,
  voiceLangFormat,
  voiceModelFormat,
  voiceVoiceFormat,
  voiceSrcFormat,
  soundboxFloatFormat,
  soundboxHashFormat,
  soundboxIdFormat,
  soundboxLangFormat,
  soundboxModelFormat,
  soundboxSrcFormat,
  soundboxVoiceFormat,
  soundboxWidthFormat,
];

/**
 * All default embed formats
 */
export const defaultEmbedFormats: Format[] = [
  imageFormat,
  videoFormat,
  audioFormat,
  codeWidgetFormat,
  formulaFormat,
  dividerFormat,
  softBreakFormat,
  blockFormat,
  footnoteRefFormat,
];

/**
 * All default formats combined
 */
export const defaultFormats: Format[] = [
  ...defaultInlineFormats,
  ...defaultBlockFormats,
  ...defaultEmbedFormats,
];

/**
 * Create a Registry with all default formats registered
 *
 * @returns Registry with standard formats
 *
 * @example
 * ```typescript
 * const registry = createDefaultRegistry();
 * registry.normalize({ color: 'red' }); // { color: '#ff0000' }
 * ```
 */
export function createDefaultRegistry(): Registry {
  return new Registry().register(defaultFormats);
}

/**
 * Create a BlockHandlerRegistry with default block handlers
 *
 * Includes:
 * - tableBlockHandler (Extended Table)
 * - footnotesBlockHandler (Footnotes)
 * - alertBlockHandler (Alerts/Admonitions)
 * - columnsBlockHandler (Columns Layout)
 * - boxBlockHandler (Inline-Box / Float Container)
 * - tocBlockHandler (Contents)
 *
 * @returns BlockHandlerRegistry with default handlers
 *
 * @example
 * ```typescript
 * const blockHandlers = createDefaultBlockHandlers();
 * blockHandlers.has('table'); // true
 * blockHandlers.has('footnotes'); // true
 * blockHandlers.has('alert'); // true
 * blockHandlers.has('columns'); // true
 * blockHandlers.has('box'); // true
 * blockHandlers.has('toc'); // true
 * ```
 */
export function createDefaultBlockHandlers(): BlockHandlerRegistry {
  return new BlockHandlerRegistry()
    .register(tableBlockHandler)
    .register(footnotesBlockHandler)
    .register(alertBlockHandler)
    .register(columnsBlockHandler)
    .register(boxBlockHandler)
    .register(tocBlockHandler);
}
