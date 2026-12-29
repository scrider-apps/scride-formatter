/**
 * Contents block conversion tests.
 *
 * - Schema validation
 * - Delta → HTML
 * - HTML → Delta
 * - Markdown HTML fallback and roundtrip
 */

import { describe, expect, it } from 'vitest';
import { Delta } from '@scrider/delta';
import type { InsertOp } from '@scrider/delta';
import { deltaToHtml } from '../../src/conversion/html/delta-to-html';
import { htmlToDelta } from '../../src/conversion/html/html-to-delta';
import { deltaToMarkdown } from '../../src/conversion/markdown/delta-to-markdown';
import {
  isRemarkAvailable,
  markdownToDelta,
} from '../../src/conversion/markdown/markdown-to-delta';
import { createDefaultBlockHandlers } from '../../src/schema/defaults';
import { tocBlockHandler } from '../../src/schema/blocks/toc';
import type { TocBlockData } from '../../src/schema/blocks/toc';

const blockHandlers = createDefaultBlockHandlers();
const runTests = isRemarkAvailable();

const sample: TocBlockData = {
  type: 'toc',
  title: 'Оглавление',
  entries: [
    { level: 1, text: 'Введение', href: '#vvedenie', page: 3 },
    { level: 1, text: '1 ЭТАП ПРОЕКТИРОВАНИЯ', href: '#etap', page: 4 },
    {
      level: 2,
      text: '1.1 Исследование предметной области и требования',
      href: '#research',
      page: 4,
    },
  ],
};

function tocDelta(data: TocBlockData = sample): Delta {
  return new Delta([{ insert: { block: data } }, { insert: '\n' }]);
}

function readToc(delta: Delta): TocBlockData | undefined {
  const blockOp = delta.ops.find(
    (op) =>
      'insert' in op && typeof op.insert === 'object' && op.insert !== null && 'block' in op.insert,
  );
  if (!blockOp) return undefined;
  return ((blockOp as InsertOp).insert as Record<string, unknown>).block as TocBlockData;
}

describe('TocBlockHandler: validate', () => {
  it('accepts a contents block with heading lines', () => {
    expect(tocBlockHandler.validate(sample)).toBe(true);
  });

  it('accepts a title with no lines', () => {
    expect(tocBlockHandler.validate({ type: 'toc', title: 'Contents', entries: [] })).toBe(true);
  });

  it('accepts an empty title and a block without one', () => {
    expect(tocBlockHandler.validate({ ...sample, title: '' })).toBe(true);
    expect(tocBlockHandler.validate({ type: 'toc', entries: sample.entries })).toBe(true);
  });

  it('rejects a title that is not text', () => {
    expect(tocBlockHandler.validate({ ...sample, title: 5 as never })).toBe(false);
    expect(tocBlockHandler.validate({ ...sample, title: null as never })).toBe(false);
  });

  it('rejects a level outside 1–6', () => {
    expect(
      tocBlockHandler.validate({
        ...sample,
        entries: [{ level: 7, text: 'A', href: '#a', page: 1 }],
      }),
    ).toBe(false);
  });

  it('rejects a page below 1 and a non-hash href', () => {
    expect(
      tocBlockHandler.validate({
        ...sample,
        entries: [{ level: 1, text: 'A', href: '#a', page: 0 }],
      }),
    ).toBe(false);
    expect(
      tocBlockHandler.validate({
        ...sample,
        entries: [{ level: 1, text: 'A', href: 'https://example.com', page: 1 }],
      }),
    ).toBe(false);
  });
});

describe('TocBlockHandler: normalize', () => {
  it('trims the title and the line text', () => {
    const normalized = tocBlockHandler.normalize!(
      {
        type: 'toc',
        title: '  Оглавление  ',
        entries: [{ level: 1, text: '  Введение  ', href: '#vvedenie', page: 3 }],
      },
      undefined as never,
    );
    expect(normalized.title).toBe('Оглавление');
    expect(normalized.entries[0]?.text).toBe('Введение');
  });

  it('keeps a missing title missing', () => {
    const normalized = tocBlockHandler.normalize!(
      { type: 'toc', entries: [{ level: 1, text: ' A ', href: '#a', page: 1 }] },
      undefined as never,
    );
    expect(normalized).toEqual({
      type: 'toc',
      entries: [{ level: 1, text: 'A', href: '#a', page: 1 }],
    });
  });
});

describe('Contents: Delta → HTML', () => {
  it('renders the title, the link, the leader and the page', () => {
    const html = deltaToHtml(tocDelta(), { blockHandlers });
    expect(html).toContain('class="scrider-toc"');
    expect(html).toContain('data-scrider-toc=""');
    expect(html).toContain('<p class="scrider-toc-title">Оглавление</p>');
    expect(html).toContain('data-level="2"');
    expect(html).toContain('href="#research"');
    expect(html).toContain('1.1 Исследование предметной области и требования');
    expect(html).toContain('class="scrider-toc-leader"');
    expect(html).toContain('<span class="scrider-toc-page">4</span>');
    expect(html).not.toContain('<h1');
  });

  it('escapes the title and the line text', () => {
    const html = deltaToHtml(
      tocDelta({
        type: 'toc',
        title: 'A <B>',
        entries: [{ level: 1, text: 'C & D', href: '#c', page: 1 }],
      }),
      { blockHandlers },
    );
    expect(html).toContain('A &lt;B&gt;');
    expect(html).toContain('C &amp; D');
  });

  it('skips an invalid contents block', () => {
    const html = deltaToHtml(tocDelta({ type: 'toc', title: 5 as never, entries: [] }), {
      blockHandlers,
    });
    expect(html).not.toContain('scrider-toc');
  });

  it('renders an empty line for an empty title and none without a title', () => {
    const empty = deltaToHtml(tocDelta({ ...sample, title: '' }), { blockHandlers });
    expect(empty).toContain('<p class="scrider-toc-title"><br></p>');
    expect(empty).toContain('href="#research"');
    const absent = deltaToHtml(tocDelta({ type: 'toc', entries: sample.entries }), {
      blockHandlers,
    });
    expect(absent).not.toContain('scrider-toc-title');
    expect(absent).toContain('href="#research"');
  });
});

describe('Contents: HTML → Delta', () => {
  it('round-trips the rendered block', () => {
    const html = deltaToHtml(tocDelta(), { blockHandlers });
    const delta = htmlToDelta(html, { blockHandlers });
    expect(readToc(delta)).toEqual(sample);
  });

  it('round-trips an empty title and a missing one', () => {
    for (const data of [
      { ...sample, title: '' },
      { type: 'toc' as const, entries: sample.entries },
    ]) {
      const html = deltaToHtml(tocDelta(data), { blockHandlers });
      expect(readToc(htmlToDelta(html, { blockHandlers }))).toStrictEqual(data);
    }
  });

  it('reads a nav root marked with data-scrider-toc', () => {
    const html = `
      <nav data-scrider-toc="">
        <p class="scrider-toc-title">Contents</p>
        <p class="scrider-toc-line" data-level="1">
          <a href="#intro">Introduction</a>
          <span class="scrider-toc-leader"></span>
          <span class="scrider-toc-page">2</span>
        </p>
      </nav>
    `;
    expect(readToc(htmlToDelta(html, { blockHandlers }))).toEqual({
      type: 'toc',
      title: 'Contents',
      entries: [{ level: 1, text: 'Introduction', href: '#intro', page: 2 }],
    });
  });

  it('leaves the markup as ordinary blocks when the handler is absent', () => {
    const html = deltaToHtml(tocDelta(), { blockHandlers });
    const delta = htmlToDelta(html);
    expect(readToc(delta)).toBeUndefined();
    const text = delta.ops
      .filter((op) => 'insert' in op && typeof op.insert === 'string')
      .map((op) => (op as InsertOp).insert as string)
      .join('');
    expect(text).toContain('Оглавление');
    expect(text).toContain('Введение');
  });
});

describe('Contents: Markdown', () => {
  it('writes the contents as HTML', () => {
    const md = deltaToMarkdown(tocDelta(), { blockHandlers });
    expect(md).toContain('class="scrider-toc"');
    expect(md).toContain('Оглавление');
    expect(md).toContain('scrider-toc-page');
  });

  (runTests ? it : it.skip)('reads that HTML back as a contents block', async () => {
    const md = deltaToMarkdown(tocDelta(), { blockHandlers });
    const delta = await markdownToDelta(md, { blockHandlers });
    expect(readToc(delta)).toEqual(sample);
  });
});
