/**
 * Markdown → Delta Conversion
 *
 * Converts Markdown string to a Delta document using remark (unified).
 */

import { Delta, isInsert } from '@scrider/delta';
import type { AttributeMap } from '@scrider/delta';
import type { BlockHandlerRegistry } from '../../schema/BlockHandlerRegistry';
import { htmlToDelta } from '../html/html-to-delta';
import { unescapeHtml } from '../html/config';
import { takeCellBackground } from './table-cell-background';
import { normalizeImportedTableOps } from './table-header-normalize';
import { ACCORDION_MAX_LEVEL } from '../../schema/formats/block/accordion';
import { ACCORDION_ATTR, ACCORDION_BODY_ATTR, ACCORDION_COLLAPSED_ATTR } from '../accordion';
import { getNodeRequire } from '../node-require';

const ACCORDION_TAG_RE = /<\/?details\b|<summary\b/i;
const ACCORDION_TOKEN_RE =
  /<details\b([^>]*)>|<\/details\s*>|<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/;

/**
 * Options for Markdown → Delta conversion
 */
export interface MarkdownToDeltaOptions {
  /**
   * Enable GFM (GitHub Flavored Markdown) extensions
   * Includes: tables, strikethrough, task lists, autolinks
   * @default true
   */
  gfm?: boolean;

  /**
   * Display math rendering mode
   * - true (default): $$...$$ / ```math → code-block "math" in Delta
   * - false: $$...$$ / ```math → inline { formula } embed in Delta
   *
   * Does NOT affect inline math ($...$) — always becomes { formula } embed
   * @default true
   */
  mathBlock?: boolean;

  /**
   * Mermaid diagram rendering mode
   * - true (default): ```mermaid → code-block "mermaid" in Delta
   * - false: ```mermaid → inline { diagram } embed in Delta
   * @default true
   */
  mermaidBlock?: boolean;

  /**
   * PlantUML diagram rendering mode
   * - true (default): ```plantuml → code-block "plantuml" in Delta
   * - false: ```plantuml → inline { diagram } embed in Delta
   * @default true
   */
  plantumlBlock?: boolean;

  /**
   * Custom node handlers for special elements
   */
  nodeHandlers?: Record<string, NodeHandler>;

  /**
   * Block handler registry for Extended Table and other block embeds.
   * Reserved for future use — GFM tables don't support Extended Table features.
   * HTML tables in Markdown are parsed via htmlToDelta when blockHandlers is provided.
   */
  blockHandlers?: BlockHandlerRegistry;
}

/**
 * MDAST node type (simplified)
 */
interface MdastNode {
  type: string;
  children?: MdastNode[];
  value?: string;
  url?: string;
  alt?: string;
  title?: string;
  lang?: string;
  meta?: string;
  depth?: number;
  ordered?: boolean;
  checked?: boolean | null;
  spread?: boolean;
  /** Footnote identifier (for footnoteReference / footnoteDefinition) */
  identifier?: string;
  /** Footnote label (for footnoteReference / footnoteDefinition) */
  label?: string;
}

/** Private marker so `A)` survives remark, which only numbers `1.` / `1)`. */
const ALPHA_SENTINEL = '\uE000';

/**
 * Rewrite quiz letter markers into ordered items remark will nest.
 * Leaves fenced code alone. `htmlToDelta` still owns plates emitted as HTML.
 */
function encodeAlphaListMarkers(markdown: string): string {
  let fence: string | null = null;
  return markdown
    .split('\n')
    .map((line) => {
      const fenceMatch = /^( {0,3})(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        const marker = fenceMatch[2]![0]!;
        if (fence === null) fence = marker;
        else if (marker === fence && line.trim().startsWith(fenceMatch[2]!)) fence = null;
        return line;
      }
      if (fence) return line;
      return line.replace(
        /^([ \t]*)([A-Z]+)\)[ \t]*(.*)$/,
        (_match, indent: string, _letter: string, rest: string) =>
          `${indent}1. ${ALPHA_SENTINEL}${rest}`,
      );
    })
    .join('\n');
}

function consumeAlphaSentinel(item: MdastNode): boolean {
  const para = item.children?.find((child) => child.type === 'paragraph');
  const text = para?.children?.find((child) => child.type === 'text');
  if (!text?.value?.startsWith(ALPHA_SENTINEL)) return false;
  text.value = text.value.slice(ALPHA_SENTINEL.length);
  return true;
}

/**
 * Custom node handler function
 */
export type NodeHandler = (node: MdastNode, context: ParserContext) => void;

/**
 * Parser context for building Delta
 */
export interface ParserContext {
  delta: Delta;
  pushText(text: string, attrs?: AttributeMap): void;
  pushEmbed(embed: Record<string, unknown>, attrs?: AttributeMap): void;
  pushNewline(attrs?: AttributeMap): void;
}

// Lazy-loaded remark modules
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let remarkParse: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let remarkGfm: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let remarkMath: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let unified: any = null;

/**
 * Check if remark is available for synchronous use.
 *
 * Returns true if either:
 *   - remark modules have been preloaded (via {@link preloadRemark} or a prior
 *     `markdownToDelta` / `markdownToDeltaSync` call), OR
 *   - Node.js can resolve `unified` and `remark-parse` synchronously (CJS
 *     `require`, or `createRequire` in ESM on Node.js 20.16+).
 *
 * In browsers this returns `false` until {@link preloadRemark} has been
 * awaited at least once.
 */
export function isRemarkAvailable(): boolean {
  if (unified && remarkParse) return true;
  const nodeRequire = getNodeRequire();
  if (!nodeRequire) return false;
  try {
    nodeRequire.resolve('unified');
    nodeRequire.resolve('remark-parse');
    return true;
  } catch {
    return false;
  }
}

/**
 * Preload remark modules (`unified`, `remark-parse`, `remark-gfm`, optionally
 * `remark-math`) asynchronously. After this resolves successfully, the
 * synchronous {@link markdownToDeltaSync} is usable in environments where
 * `require()` is not available (e.g. browser ESM).
 *
 * Safe to call multiple times: subsequent calls short-circuit if modules are
 * already loaded.
 *
 * @returns `true` if mandatory modules (`unified`, `remark-parse`,
 *   `remark-gfm`) are now loaded; `false` if any required module is missing.
 *   The function never throws — callers can branch on the boolean for
 *   graceful degradation.
 *
 * @example
 * // On editor mount:
 * useEffect(() => {
 *   preloadRemark();
 * }, []);
 */
export async function preloadRemark(): Promise<boolean> {
  if (unified && remarkParse && remarkGfm) return true;

  try {
    const [unifiedMod, remarkParseMod, remarkGfmMod] = await Promise.all([
      import('unified'),
      import('remark-parse'),
      import('remark-gfm'),
    ]);
    unified = unifiedMod.unified;
    remarkParse = remarkParseMod.default;
    remarkGfm = remarkGfmMod.default;
  } catch {
    return false;
  }

  // remark-math is optional — enables $...$ and $$...$$ syntax
  if (!remarkMath) {
    try {
      const remarkMathMod = await import('remark-math');
      remarkMath = remarkMathMod.default;
    } catch {
      // remark-math not installed — $...$ will be treated as plain text
    }
  }

  return true;
}

/**
 * A fenced block, a code span (it does not cross a blank line), `\\`, `\(…\)` (group 3),
 * `\[…\]` (group 4). Only the last two start with a backslash and are not `\\`.
 */
const LATEX_DELIMITERS_RE =
  /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$|(`+)(?:(?!\n[ \t]*\n)[\s\S])*?\2|\\\\|\\\((.+?)\\\)|\\\[([\s\S]+?)\\\]/gm;

/**
 * `\[…\]` content that reads as LaTeX: a command, `^`, `_`, `=`, braces, or several lines.
 * Markdown writes a literal bracket as `\[`, so `\[24\]` is the text `[24]`, not a formula.
 */
function looksLikeDisplayMath(content: string): boolean {
  if (content.includes('\n')) return true;
  const bare = content.replace(/\\[\\`*_[\]<>#|~$]/g, '');
  return /\\[a-zA-Z]+|[\^_={}]/.test(bare);
}

/**
 * Preprocess markdown before parsing:
 * - Convert LaTeX math delimiters \(...\) → $...$ and \[...\] → $$...$$
 * - When mathBlock=true, promote standalone $...$ (entire line) to $$...$$ display math
 *
 * LaTeX delimiters are widely used by LLMs (DeepSeek, ChatGPT, Claude)
 * and are safe to convert since \( \) in plain Markdown is just escaped parens.
 *
 * Note: standalone <br> tags are replaced with <!--empty-line--> HTML comment sentinels
 * surrounded by blank lines. This makes remark parse them as block-level HTML nodes
 * (not inline HTML within a paragraph), avoiding newline duplication during roundtrip.
 * The sentinel is detected in processInlineHtml() which calls pushNewline().
 */
function preprocessMarkdown(markdown: string, mathBlock: boolean): string {
  // \(...\) → $...$ (inline math, single line); \[...\] → $$...$$ (display math, may span lines)
  // when it reads as LaTeX. Code and an escaped backslash (`\\[`) are left as written.
  markdown = markdown.replace(
    LATEX_DELIMITERS_RE,
    (match, _fence, _span, inline: string | undefined, display: string | undefined) => {
      if (!match.startsWith('\\') || match === '\\\\') return match;
      if (inline !== undefined) return `$${inline}$`;
      return display !== undefined && looksLikeDisplayMath(display) ? `$$${display}$$` : match;
    },
  );

  // When mathBlock=true, promote standalone $...$ to $$\n...\n$$ (display math)
  // A line containing ONLY a single $...$ formula → display math block
  // remark-math requires $$ on separate lines for display math recognition
  // This handles DeepSeek/LLM output where $...$ is used on its own line for display formulas
  if (mathBlock) {
    markdown = markdown.replace(
      /^\$([^$\n]+)\$\s*$/gm,
      (_match, content: string) => `$$\n${content}\n$$`,
    );
  }

  // Replace standalone <br> with <!--empty-line--> sentinel surrounded by blank lines.
  // <br> tags are emitted by deltaToMarkdown(preserveEmptyLines: true) to represent
  // empty lines in the Delta. We convert them to block-level HTML comments so remark
  // creates a separate 'html' AST node (not inline HTML merged with paragraph text).
  // The sentinel is detected in processInlineHtml() which calls pushNewline(),
  // producing exactly one \n per <br> — preserving empty lines through roundtrip.
  return markdown.replace(/^<br\s*\/?>$/gim, '\n<!--empty-line-->\n');
}

/**
 * Convert Markdown to Delta (async)
 */
export async function markdownToDelta(
  markdown: string,
  options: MarkdownToDeltaOptions = {},
): Promise<Delta> {
  const {
    gfm = true,
    mathBlock = true,
    mermaidBlock = true,
    plantumlBlock = true,
    nodeHandlers = {},
  } = options;

  markdown = preprocessMarkdown(markdown, mathBlock);

  const loaded = await preloadRemark();
  if (!loaded || !unified || !remarkParse) {
    throw new Error(
      'remark is not installed. Install with: pnpm add unified remark-parse remark-gfm',
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
  let processor = unified().use(remarkParse);

  if (gfm && remarkGfm) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    processor = processor.use(remarkGfm);
  }

  if (remarkMath) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    processor = processor.use(remarkMath);
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
  const tree = processor.parse(encodeAlphaListMarkers(markdown)) as MdastNode;

  return astToDelta(
    tree,
    nodeHandlers,
    mathBlock,
    mermaidBlock,
    plantumlBlock,
    options.blockHandlers,
  );
}

/**
 * Synchronous version (requires remark to be pre-loaded or uses require)
 */
export function markdownToDeltaSync(markdown: string, options: MarkdownToDeltaOptions = {}): Delta {
  const {
    gfm = true,
    mathBlock = true,
    mermaidBlock = true,
    plantumlBlock = true,
    nodeHandlers = {},
  } = options;

  markdown = preprocessMarkdown(markdown, mathBlock);

  if (!unified || !remarkParse) {
    const nodeRequire = getNodeRequire();
    if (!nodeRequire) {
      throw new Error(
        'markdownToDeltaSync requires remark to be preloaded in this environment. ' +
          'Synchronous `require()` is not available (browser, or Node.js older than 20.16). ' +
          'Call `await preloadRemark()` once on application startup before using the sync API, ' +
          'or use the async `markdownToDelta()` instead.',
      );
    }
    try {
      const unifiedMod = nodeRequire('unified') as { unified: unknown };
      const remarkParseMod = nodeRequire('remark-parse') as { default: unknown };
      const remarkGfmMod = nodeRequire('remark-gfm') as { default: unknown };

      unified = unifiedMod.unified;
      remarkParse = remarkParseMod.default;
      remarkGfm = remarkGfmMod.default;
    } catch {
      throw new Error(
        'remark is not installed. Install with: pnpm add unified remark-parse remark-gfm',
      );
    }

    // remark-math is optional
    if (!remarkMath) {
      try {
        const remarkMathMod = nodeRequire('remark-math') as { default: unknown };
        remarkMath = remarkMathMod.default;
      } catch {
        // remark-math not installed
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
  let processor = unified().use(remarkParse);

  if (gfm && remarkGfm) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    processor = processor.use(remarkGfm);
  }

  if (remarkMath) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    processor = processor.use(remarkMath);
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
  const tree = processor.parse(encodeAlphaListMarkers(markdown)) as MdastNode;

  return astToDelta(
    tree,
    nodeHandlers,
    mathBlock,
    mermaidBlock,
    plantumlBlock,
    options.blockHandlers,
  );
}

/**
 * Convert MDAST to Delta
 */
function astToDelta(
  tree: MdastNode,
  customHandlers: Record<string, NodeHandler>,
  mathBlock: boolean,
  mermaidBlock: boolean,
  plantumlBlock: boolean,
  blockHandlers?: BlockHandlerRegistry,
): Delta {
  const delta = new Delta();
  let currentInlineAttrs: AttributeMap = {};
  let pendingText = '';
  // Stack for tracking which attributes each <span style> added (for correct nested span handling)
  const spanAttrStack: string[][] = [];

  // Footnote definitions collected during AST traversal (for finalization)
  const footnoteDefinitions = new Map<string, MdastNode>();

  // Monotonic counter for per-block code-block ids. Each fenced code node gets
  // a fresh id so two adjacent fences stay two distinct blocks after import
  // (and never re-fuse on the next render). Conversion-local → deterministic.
  let codeBlockIdSeq = 0;

  // Open `<details>` at root level. Their tags arrive as separate `html` nodes
  // around Markdown body content; every line in between is accordion body.
  const accordionStack: { level: number; collapsed: boolean; titled: boolean }[] = [];

  // Block attributes of the paragraph being read (blockquote, list item). A soft line
  // break inside it (`> a\n> b`, `- a\n  b`) arrives as `\n` in a text node; each such
  // line keeps the paragraph's block attributes instead of falling out as plain text.
  let softLineAttrs: AttributeMap | null = null;

  function insertNewline(attrs?: AttributeMap): void {
    attrs = withAccordionBody(attrs);
    if (attrs && Object.keys(attrs).length > 0) {
      delta.insert('\n', attrs);
    } else {
      delta.insert('\n');
    }
  }

  function insertText(text: string, attrs: AttributeMap): void {
    const lineAttrs = softLineAttrs;
    const parts = lineAttrs ? text.split('\n') : [text];
    parts.forEach((part, index) => {
      if (index > 0 && lineAttrs) insertNewline(lineAttrs);
      if (!part) return;
      if (Object.keys(attrs).length > 0) {
        delta.insert(part, attrs);
      } else {
        delta.insert(part);
      }
    });
  }

  function flushPendingText(): void {
    if (pendingText) {
      insertText(pendingText, currentInlineAttrs);
      pendingText = '';
    }
  }

  const context: ParserContext = {
    delta,
    pushText(text: string, attrs?: AttributeMap) {
      if (attrs && Object.keys(attrs).length > 0) {
        flushPendingText();
        insertText(text, { ...currentInlineAttrs, ...attrs });
      } else {
        pendingText += text;
      }
    },
    pushEmbed(embed: Record<string, unknown>, attrs?: AttributeMap) {
      flushPendingText();
      if (attrs && Object.keys(attrs).length > 0) {
        delta.insert(embed, attrs);
      } else {
        delta.insert(embed);
      }
    },
    pushNewline(attrs?: AttributeMap) {
      flushPendingText();
      insertNewline(attrs);
    },
  };

  // Heading ID extraction: parse {#custom-id} from heading text
  const HEADING_ID_RE = /\s*\{#([\w-]+)\}\s*$/;
  const HEADING_NUMBERED_RE = /\s*\{header-numbered="(true|false)"\}\s*$/;

  /**
   * Extract custom heading id from `{#id}` suffix in heading text.
   * Mutates the last text child to strip the `{#id}` part.
   * Returns the extracted id, or null if none found.
   */
  function extractHeadingId(heading: MdastNode): string | null {
    const children = heading.children;
    if (!children || children.length === 0) return null;

    // Find the last text node
    const lastChild = children[children.length - 1];
    if (!lastChild || lastChild.type !== 'text' || !lastChild.value) return null;

    const match = lastChild.value.match(HEADING_ID_RE);
    if (!match) return null;

    // Strip {#id} from the text node
    lastChild.value = lastChild.value.replace(HEADING_ID_RE, '');

    return match[1]!;
  }

  /**
   * Extract `{header-numbered="true|false"}` from heading text.
   * Mutates the last text child to strip the suffix. The number itself stays text.
   */
  function extractHeaderNumbered(heading: MdastNode): boolean | null {
    const children = heading.children;
    if (!children || children.length === 0) return null;

    const lastChild = children[children.length - 1];
    if (!lastChild || lastChild.type !== 'text' || !lastChild.value) return null;

    const match = lastChild.value.match(HEADING_NUMBERED_RE);
    if (!match) return null;

    lastChild.value = lastChild.value.replace(HEADING_NUMBERED_RE, '');
    return match[1] === 'true';
  }

  // Alert type detection: check if blockquote starts with [!TYPE]
  const ALERT_TYPE_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i;

  function extractAlertType(blockquote: MdastNode): string | null {
    const bqChildren = blockquote.children;
    if (!bqChildren || bqChildren.length === 0) return null;

    const firstChild = bqChildren[0];
    if (!firstChild || firstChild.type !== 'paragraph') return null;

    const paraChildren = firstChild.children;
    if (!paraChildren || paraChildren.length === 0) return null;

    const firstInline = paraChildren[0];
    if (!firstInline || firstInline.type !== 'text' || !firstInline.value) return null;

    const firstLine = firstInline.value.split('\n')[0] ?? '';
    const match = ALERT_TYPE_RE.exec(firstLine.trim());
    if (!match || !match[1]) return null;

    return match[1].toLowerCase();
  }

  function processAlertBlockquote(blockquote: MdastNode, alertType: string): void {
    // Build a synthetic root with the blockquote's content, minus the [!TYPE] tag
    const children: MdastNode[] = [...(blockquote.children || [])];

    const first = children[0];
    if (first && first.type === 'paragraph' && first.children) {
      const firstPara: MdastNode = { ...first, children: [...first.children] };
      const firstInline = firstPara.children![0];

      if (firstInline && firstInline.type === 'text' && firstInline.value) {
        // Remove the [!TYPE] line from the text
        const lines = firstInline.value.split('\n');
        lines.shift(); // remove "[!TYPE]" line
        const remaining = lines.join('\n');

        if (remaining.trim().length > 0) {
          firstPara.children![0] = { ...firstInline, value: remaining };
        } else {
          firstPara.children!.shift();
        }

        if (firstPara.children!.length === 0) {
          children.shift();
        } else {
          children[0] = firstPara;
        }
      }
    }

    // Convert remaining content to nested Delta
    const syntheticRoot: MdastNode = {
      type: 'root',
      children,
    };
    const contentDelta = astToDelta(
      syntheticRoot,
      customHandlers,
      mathBlock,
      mermaidBlock,
      plantumlBlock,
      blockHandlers,
    );

    context.pushEmbed({
      block: {
        type: 'alert',
        alertType,
        content: { ops: contentDelta.ops },
      },
    });
    context.pushNewline();
  }

  function processNode(node: MdastNode, blockAttrs: AttributeMap = {}): void {
    const customHandler = customHandlers[node.type];
    if (customHandler) {
      customHandler(node, context);
      return;
    }

    switch (node.type) {
      case 'root':
        processRootChildren(node, blockAttrs);
        break;

      case 'paragraph': {
        const outerSoftLineAttrs = softLineAttrs;
        softLineAttrs = Object.keys(blockAttrs).length > 0 ? blockAttrs : null;
        processChildren(node, blockAttrs);
        context.pushNewline(blockAttrs);
        softLineAttrs = outerSoftLineAttrs;
        break;
      }

      case 'heading': {
        const headerId = extractHeadingId(node);
        const headerNumbered = extractHeaderNumbered(node);
        processChildren(node, {});
        const headerAttrs: Record<string, unknown> = { header: node.depth ?? 1 };
        if (headerNumbered !== null) {
          headerAttrs['header-numbered'] = headerNumbered;
        }
        if (headerId) {
          headerAttrs['header-id'] = headerId;
        }
        context.pushNewline(headerAttrs);
        break;
      }

      case 'blockquote': {
        // Check for GitHub-style alert: > [!NOTE] / > [!TIP] / etc.
        const alertType = extractAlertType(node);
        if (alertType) {
          processAlertBlockquote(node, alertType);
        } else {
          processChildren(node, { blockquote: true });
        }
        break;
      }

      case 'list':
        processList(node);
        break;

      case 'listItem':
        break;

      case 'code':
        processCodeBlock(node);
        break;

      case 'table':
        processTable(node);
        break;

      case 'tableRow':
      case 'tableCell':
        // Handled inside processTable
        break;

      case 'thematicBreak':
        context.pushEmbed({ divider: true });
        context.pushNewline();
        break;

      case 'text':
        context.pushText(node.value ?? '');
        break;

      case 'strong':
        processInline(node, { bold: true });
        break;

      case 'emphasis':
        processInline(node, { italic: true });
        break;

      case 'delete':
        processInline(node, { strike: true });
        break;

      case 'inlineCode':
        context.pushText(node.value ?? '', { code: true });
        break;

      case 'link':
        processLink(node);
        break;

      case 'image':
        processImage(node);
        break;

      case 'inlineMath':
        // $...$ inline LaTeX formula → formula embed
        context.pushEmbed({ formula: node.value ?? '' });
        break;

      case 'math':
        // $$...$$ display math block → code-block with lang "math"
        processMathBlock(node);
        break;

      case 'footnoteReference':
        context.pushEmbed({ 'footnote-ref': node.identifier ?? '' });
        break;

      case 'footnoteDefinition':
        // Collect for post-processing — skip inline output
        footnoteDefinitions.set(node.identifier ?? '', node);
        break;

      case 'break':
        // GFM hard break (`  \n` or `\\\n`) — soft line break inside the
        // current block, NOT a paragraph split. Emitted as a `softBreak`
        // embed so that round-trip with HTML `<br>` and editor-driven
        // Shift+Enter is consistent.
        context.pushEmbed({ softBreak: true });
        break;

      case 'html': {
        const htmlContent = node.value ?? '';
        if (isBlockLevelHtml(htmlContent)) {
          processBlockHtml(htmlContent);
        } else {
          processInlineHtml(node);
        }
        break;
      }

      default:
        if (node.children) {
          processChildren(node, blockAttrs);
        }
    }
  }

  function processChildren(node: MdastNode, blockAttrs: AttributeMap): void {
    if (!node.children) return;
    for (const child of node.children) {
      processNode(child, blockAttrs);
    }
  }

  function processInline(node: MdastNode, attrs: AttributeMap): void {
    const prevAttrs = { ...currentInlineAttrs };

    flushPendingText();

    currentInlineAttrs = { ...currentInlineAttrs, ...attrs };

    if (node.children) {
      for (const child of node.children) {
        processNode(child);
      }
    }

    flushPendingText();

    currentInlineAttrs = prevAttrs;
  }

  function processLink(node: MdastNode): void {
    processInline(node, { link: node.url ?? '' });
  }

  function processImage(node: MdastNode): void {
    const url = node.url ?? '';
    const alt = node.alt ?? '';
    // `![alt](url "title")`: the title is the name an author gave the media.
    const titleAttrs: AttributeMap | undefined = node.title ? { title: node.title } : undefined;

    // ![Video](url) → video embed (case-insensitive: ![video], ![VIDEO])
    if (alt.toLowerCase() === 'video') {
      context.pushEmbed({ video: url }, titleAttrs);
      return;
    }

    // ![Audio](url) → audio embed (case-insensitive)
    if (alt.toLowerCase() === 'audio') {
      context.pushEmbed({ audio: url }, titleAttrs);
      return;
    }

    // ![Widget](url) → code widget embed (case-insensitive). Phase 8 Part 3.5.
    if (alt.toLowerCase() === 'widget') {
      context.pushEmbed({ codeWidget: url });
      return;
    }

    const attrs: AttributeMap = {};
    if (node.alt) attrs.alt = node.alt;
    if (node.title) attrs.title = node.title;

    // Detect .drawio files by extension — render as drawio embed instead of image
    if (url.toLowerCase().endsWith('.drawio')) {
      context.pushEmbed({ drawio: url }, Object.keys(attrs).length > 0 ? attrs : undefined);
    } else {
      context.pushEmbed({ image: url }, Object.keys(attrs).length > 0 ? attrs : undefined);
    }
  }

  function processList(node: MdastNode, indent = 0): void {
    if (!node.children) return;

    const ordered = node.ordered ?? false;

    for (const item of node.children) {
      if (item.type !== 'listItem') continue;

      const alpha = consumeAlphaSentinel(item);
      let listType: string;
      if (alpha) {
        listType = 'alpha';
      } else if (item.checked === true) {
        listType = 'checked';
      } else if (item.checked === false) {
        listType = 'unchecked';
      } else {
        listType = ordered ? 'ordered' : 'bullet';
      }

      const blockAttrs: AttributeMap = { list: listType };
      if (indent > 0) {
        blockAttrs.indent = indent;
      }

      if (item.children) {
        for (const child of item.children) {
          if (child.type === 'list') {
            processList(child, indent + 1);
          } else {
            processNode(child, blockAttrs);
          }
        }
      }
    }
  }

  function processCodeBlock(node: MdastNode): void {
    const code = node.value ?? '';
    const lang = node.lang;

    // Mermaid: when mermaidBlock=false, flatten to inline { diagram } embed
    if (lang === 'mermaid' && mermaidBlock === false) {
      context.pushEmbed({ diagram: code });
      context.pushNewline();
      return;
    }

    // PlantUML: when plantumlBlock=false, flatten to inline { diagram } embed
    if (lang === 'plantuml' && plantumlBlock === false) {
      context.pushEmbed({ diagram: code });
      context.pushNewline();
      return;
    }

    const lines = code.split('\n');
    const codeBlockAttr: AttributeMap = {
      'code-block': lang ?? true,
      'code-block-id': `cb-${++codeBlockIdSeq}`,
    };

    for (const line of lines) {
      context.pushText(line);
      context.pushNewline(codeBlockAttr);
    }
  }

  /**
   * Process $$...$$ display math block.
   * mathBlock=true  → code-block with lang "math"
   * mathBlock=false → inline { formula } embed
   */
  function processMathBlock(node: MdastNode): void {
    const value = node.value ?? '';

    if (mathBlock === false) {
      // Flatten display math to inline formula embed
      context.pushEmbed({ formula: value });
      context.pushNewline();
    } else {
      // Default: render as code-block "math"
      const lines = value.split('\n');
      const mathBlockAttr: AttributeMap = {
        'code-block': 'math',
        'code-block-id': `cb-${++codeBlockIdSeq}`,
      };

      for (const line of lines) {
        context.pushText(line);
        context.pushNewline(mathBlockAttr);
      }
    }
  }

  /**
   * Process GFM table node.
   * In MDAST, `table.align` is Array<'left'|'center'|'right'|null>.
   * First `tableRow` child is the header row.
   */
  function processTable(node: MdastNode): void {
    if (!node.children) return;

    const tableStart = delta.ops.length;

    // Table-level alignment array from remark-gfm
    const aligns: (string | null)[] = (node as unknown as { align: (string | null)[] }).align || [];

    for (let rowIdx = 0; rowIdx < node.children.length; rowIdx++) {
      const rowNode = node.children[rowIdx];
      if (!rowNode || rowNode.type !== 'tableRow') continue;

      const isHeader = rowIdx === 0; // GFM: first row is always header

      if (!rowNode.children) continue;

      for (let colIdx = 0; colIdx < rowNode.children.length; colIdx++) {
        const cellNode = rowNode.children[colIdx];
        if (!cellNode || cellNode.type !== 'tableCell') continue;

        // Build block attributes for this cell
        const cellBlockAttrs: AttributeMap = {
          'table-row': rowIdx,
          'table-col': colIdx,
        };
        if (isHeader) {
          cellBlockAttrs['table-header'] = true;
        }
        const colAlign = aligns[colIdx];
        if (colAlign) {
          cellBlockAttrs['table-col-align'] = colAlign;
        }

        const fill = takeCellBackground(cellNode.children ?? []);
        if (fill) {
          cellBlockAttrs['table-cell-background'] = fill.background;
        }

        // Process inline content of the cell
        for (const child of fill?.children ?? cellNode.children ?? []) {
          processNode(child);
        }

        context.pushNewline(cellBlockAttrs);
      }
    }

    const tableOps = delta.ops.splice(tableStart);
    for (const op of normalizeImportedTableOps(tableOps)) {
      if (!isInsert(op)) continue;
      if (op.attributes && Object.keys(op.attributes).length > 0) {
        delta.insert(op.insert, op.attributes);
      } else {
        delta.insert(op.insert);
      }
    }
  }

  /**
   * Check if HTML content starts with a block-level element tag.
   * Block-level HTML in Markdown is dispatched to htmlToDelta() for full parsing.
   */
  function isBlockLevelHtml(html: string): boolean {
    return /^\s*<(div|table|section|article|aside|nav|header|footer|figure|pre|hr|ol|ul|dl|details|iframe|video)\b/i.test(
      html,
    );
  }

  /**
   * Process block-level HTML by delegating to the existing htmlToDelta() converter.
   * This enables Markdown roundtrip for block embeds (Extended Table, Columns, Inline-Box, etc.)
   * that output HTML fallback in deltaToMarkdown.
   */
  function processBlockHtml(html: string): void {
    // Flush pending inline content
    flushPendingText();

    // Delegate to existing htmlToDelta with all registered block handlers
    const blockDelta = htmlToDelta(html, blockHandlers ? { blockHandlers } : {});

    // Merge ops from block conversion into current delta
    for (const op of blockDelta.ops) {
      if (
        accordionStack.length === 0 ||
        !isInsert(op) ||
        typeof op.insert !== 'string' ||
        !op.insert.includes('\n')
      ) {
        delta.push(op);
        continue;
      }
      const parts = op.insert.split('\n');
      parts.forEach((text, i) => {
        if (text) delta.insert(text, op.attributes);
        if (i < parts.length - 1) delta.insert('\n', withAccordionBody(op.attributes));
      });
    }
  }

  /** Adds `accordion-body` of the innermost open `<details>` to a line. */
  function withAccordionBody(attrs: AttributeMap | undefined): AttributeMap | undefined {
    const top = accordionStack[accordionStack.length - 1];
    if (
      !top ||
      attrs?.[ACCORDION_ATTR] !== undefined ||
      attrs?.[ACCORDION_BODY_ATTR] !== undefined
    ) {
      return attrs;
    }
    return { ...attrs, [ACCORDION_BODY_ATTR]: top.level };
  }

  function accordionTitleAttrs(entry: { level: number; collapsed: boolean }): AttributeMap {
    return entry.collapsed
      ? { [ACCORDION_ATTR]: entry.level, [ACCORDION_COLLAPSED_ATTR]: true }
      : { [ACCORDION_ATTR]: entry.level };
  }

  /** Body content before `<summary>` (or none at all) gets an empty title. */
  function ensureAccordionTitle(): void {
    const top = accordionStack[accordionStack.length - 1];
    if (!top || top.titled) return;
    flushPendingText();
    delta.insert('\n', accordionTitleAttrs(top));
    top.titled = true;
  }

  function processRootChildren(node: MdastNode, blockAttrs: AttributeMap): void {
    for (const child of node.children ?? []) {
      if (child.type === 'html' && ACCORDION_TAG_RE.test(child.value ?? '')) {
        processAccordionHtml(child.value ?? '');
        continue;
      }
      ensureAccordionTitle();
      processNode(child, blockAttrs);
    }
    while (accordionStack.length > 0) {
      ensureAccordionTitle();
      accordionStack.pop();
    }
  }

  /** Splits an `html` node on `<details>` / `<summary>` / `</details>` tokens. */
  function processAccordionHtml(html: string): void {
    const processSegment = (segment: string): void => {
      if (!segment.trim()) return;
      ensureAccordionTitle();
      processBlockHtml(segment);
    };

    const tokens = new RegExp(ACCORDION_TOKEN_RE.source, 'gi');
    let last = 0;
    for (let match = tokens.exec(html); match; match = tokens.exec(html)) {
      processSegment(html.slice(last, match.index));
      last = match.index + match[0].length;
      const token = match[0].toLowerCase();

      if (token.startsWith('<details')) {
        ensureAccordionTitle();
        accordionStack.push({
          level: Math.min(accordionStack.length, ACCORDION_MAX_LEVEL),
          collapsed: !/\bopen\b/i.test(match[1] ?? ''),
          titled: false,
        });
      } else if (token.startsWith('<summary')) {
        const top = accordionStack[accordionStack.length - 1];
        if (!top || top.titled) {
          processSegment(match[2] ?? '');
          continue;
        }
        flushPendingText();
        for (const op of htmlToDelta(match[2] ?? '').ops) {
          if (!isInsert(op)) continue;
          if (typeof op.insert !== 'string') {
            delta.insert(op.insert, op.attributes);
            continue;
          }
          const text = op.insert.replace(/\n/g, '');
          if (text) delta.insert(text, op.attributes);
        }
        delta.insert('\n', accordionTitleAttrs(top));
        top.titled = true;
      } else if (accordionStack.length > 0) {
        ensureAccordionTitle();
        accordionStack.pop();
      }
    }
    processSegment(html.slice(last));
  }

  /**
   * Map an HTML tag name to the corresponding Delta inline attribute.
   * Returns [attrName, attrValue] or null if not recognized.
   */
  function tagToInlineAttr(tag: string): [string, unknown] | null {
    switch (tag) {
      case 'u':
      case 'ins':
        return ['underline', true];
      case 'sub':
        return ['subscript', true];
      case 'sup':
        return ['superscript', true];
      case 'mark':
        return ['mark', true];
      case 'kbd':
        return ['kbd', true];
      case 'b':
      case 'strong':
        return ['bold', true];
      case 'i':
      case 'em':
        return ['italic', true];
      case 's':
      case 'del':
      case 'strike':
        return ['strike', true];
      default:
        return null;
    }
  }

  /**
   * Process inline HTML tags: <u>, <ins>, <sub>, <sup>, <mark>, <kbd>,
   * <b>, <strong>, <i>, <em>, <s>, <del>, <strike>, <span style="color/background">.
   */
  function processInlineHtml(node: MdastNode): void {
    // Trim whitespace: remark HTML-block nodes may carry trailing newlines
    // that would prevent our ^…$ regex anchors from matching.
    const html = (node.value ?? '').trim();

    // Match opening tags: simple inline format tags
    const openTagMatch = html.match(/^<(u|ins|sub|sup|mark|kbd|b|strong|i|em|s|del|strike)>$/i);
    if (openTagMatch) {
      const tag = openTagMatch[1]?.toLowerCase() ?? '';
      flushPendingText();
      const attr = tagToInlineAttr(tag);
      if (attr) {
        currentInlineAttrs = { ...currentInlineAttrs, [attr[0]]: attr[1] };
      }
      return;
    }

    // Match closing tags: simple inline format tags
    const closeTagMatch = html.match(/^<\/(u|ins|sub|sup|mark|kbd|b|strong|i|em|s|del|strike)>$/i);
    if (closeTagMatch) {
      const tag = closeTagMatch[1]?.toLowerCase() ?? '';
      flushPendingText();
      const attr = tagToInlineAttr(tag);
      if (attr) {
        const newAttrs = { ...currentInlineAttrs };
        delete newAttrs[attr[0]];
        currentInlineAttrs = newAttrs;
      }
      return;
    }

    // Opening <span style="..."> — extract color and/or background-color
    const spanMatch = html.match(/^<span\s+style="([^"]*)">/i);
    if (spanMatch) {
      flushPendingText();
      const style = spanMatch[1] ?? '';
      const addedKeys: string[] = [];

      const colorMatch = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      if (colorMatch) {
        currentInlineAttrs = { ...currentInlineAttrs, color: colorMatch[1]!.trim() };
        addedKeys.push('color');
      }

      const bgMatch = style.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i);
      if (bgMatch) {
        currentInlineAttrs = { ...currentInlineAttrs, background: bgMatch[1]!.trim() };
        addedKeys.push('background');
      }

      const fontMatch = style.match(/(?:^|;)\s*font-family\s*:\s*([^;]+)/i);
      if (fontMatch) {
        currentInlineAttrs = {
          ...currentInlineAttrs,
          font: fontMatch[1]!.trim().replace(/^["']|["']$/g, ''),
        };
        addedKeys.push('font');
      }

      const sizeMatch = style.match(/(?:^|;)\s*font-size\s*:\s*([^;]+)/i);
      if (sizeMatch) {
        currentInlineAttrs = { ...currentInlineAttrs, size: sizeMatch[1]!.trim() };
        addedKeys.push('size');
      }

      spanAttrStack.push(addedKeys);
      return;
    }

    // Closing </span> — pop attributes added by the matching opening <span>
    if (/^<\/span>$/i.test(html)) {
      flushPendingText();
      const keys = spanAttrStack.pop();
      if (keys) {
        const newAttrs = { ...currentInlineAttrs };
        for (const key of keys) delete newAttrs[key];
        currentInlineAttrs = newAttrs;
      }
      return;
    }

    // Handle <img> void element with attributes (float, width, height)
    // This enables roundtrip for floated images: Delta→MD outputs <img data-float="...">,
    // remark-parse sees it as inline HTML, and we reconstruct the image embed here.
    const imgMatch = html.match(/^<img\s+([^>]*)\/?>$/i);
    if (imgMatch) {
      const attrStr = imgMatch[1] ?? '';
      const srcMatch = attrStr.match(/src="([^"]*)"/);
      if (srcMatch) {
        flushPendingText();
        const attrs: AttributeMap = {};
        const altMatch = attrStr.match(/alt="([^"]*)"/);
        const titleMatch = attrStr.match(/(?:^|\s)title="([^"]*)"/);
        const floatMatch = attrStr.match(/data-float="([^"]*)"/);
        const widthMatch = attrStr.match(/width="([^"]*)"/);
        const heightMatch = attrStr.match(/height="([^"]*)"/);
        if (altMatch?.[1]) attrs.alt = altMatch[1];
        if (titleMatch?.[1]) attrs.title = unescapeHtml(titleMatch[1]);
        if (floatMatch?.[1]) attrs.float = floatMatch[1];
        if (widthMatch?.[1]) attrs.width = parseInt(widthMatch[1], 10) || widthMatch[1];
        if (heightMatch?.[1]) attrs.height = parseInt(heightMatch[1], 10) || heightMatch[1];
        context.pushEmbed(
          { image: srcMatch[1]! },
          Object.keys(attrs).length > 0 ? attrs : undefined,
        );
        // When <img> appears as a standalone HTML block (type-7), it needs a
        // trailing newline to close the Delta "line" — just like the original
        // Delta structure {insert:{image:…}} + {insert:"\n"}.
        context.pushNewline();
      }
      return;
    }

    // Handle <!--empty-line--> sentinel (from preprocessMarkdown <br> replacement)
    if (html.trim() === '<!--empty-line-->') {
      context.pushNewline();
      return;
    }

    // Handle <br> / <br/> / <br data-scrider-embed> — inline line break
    // (e.g. `text1<br>text2`). Always becomes a softBreak embed so that
    // the construct survives round-trip through HTML, Delta and Markdown.
    if (/^<br\b[^>]*\/?>$/i.test(html)) {
      context.pushEmbed({ softBreak: true });
      return;
    }

    // For other HTML, just output as text (or skip)
  }

  processNode(tree);

  // Finalization: create footnotes block embed from collected definitions
  if (footnoteDefinitions.size > 0) {
    const notes: Record<string, { ops: unknown[] }> = {};
    for (const [id, defNode] of footnoteDefinitions) {
      // Convert each definition's children to a separate Delta
      const syntheticRoot: MdastNode = {
        type: 'root',
        children: defNode.children || [],
      };
      const defDelta = astToDelta(
        syntheticRoot,
        customHandlers,
        mathBlock,
        mermaidBlock,
        plantumlBlock,
        blockHandlers,
      );
      notes[id] = { ops: defDelta.ops };
    }
    context.pushEmbed({ block: { type: 'footnotes', notes } });
    context.pushNewline();
  }

  if (delta.ops.length > 0) {
    const lastOp = delta.ops[delta.ops.length - 1];
    if (lastOp && 'insert' in lastOp) {
      const lastInsert = lastOp.insert;
      // Add trailing \n if the document doesn't end with one.
      // Covers both text not ending with \n and embed objects (which have no \n).
      if (typeof lastInsert !== 'string' || !lastInsert.endsWith('\n')) {
        delta.insert('\n');
      }
    }
  }

  return delta;
}
