/**
 * Heading numbers are a flag, not digits.
 * `header-numbered` survives sanitize and HTML / Markdown roundtrip.
 * The painted number (`1`, `1.1`) is not written by the formatter.
 */

import { describe, expect, it } from 'vitest';
import { Delta } from '@scrider/delta';
import type { InsertOp } from '@scrider/delta';

import { deltaToHtml, htmlToDelta } from '../../src/conversion/html';
import { deltaToMarkdown } from '../../src/conversion/markdown/delta-to-markdown';
import {
  isRemarkAvailable,
  markdownToDelta,
} from '../../src/conversion/markdown/markdown-to-delta';
import { sanitizeDelta } from '../../src/conversion/sanitize';
import { createDefaultRegistry } from '../../src/schema';

const runMarkdown = isRemarkAvailable();

function newlineAttrs(delta: Delta): Record<string, unknown> | undefined {
  const op = delta.ops[delta.ops.length - 1] as InsertOp | undefined;
  return op?.attributes as Record<string, unknown> | undefined;
}

describe('header-numbered', () => {
  it('sanitize keeps true and false and drops anything else', () => {
    const kept = new Delta()
      .insert('Глава')
      .insert('\n', { header: 1, 'header-numbered': true })
      .insert('Заключение')
      .insert('\n', { header: 1, 'header-numbered': false });
    expect(sanitizeDelta(kept, createDefaultRegistry()).ops).toEqual(kept.ops);

    const invalid = new Delta()
      .insert('Глава')
      .insert('\n', { header: 1, 'header-numbered': 'yes' });
    expect(sanitizeDelta(invalid, createDefaultRegistry()).ops).toEqual([
      { insert: 'Глава' },
      { insert: '\n', attributes: { header: 1 } },
    ]);
  });

  it('HTML carries the flag and no number text', () => {
    const delta = new Delta()
      .insert('Глава 1')
      .insert('\n', { header: 1, 'header-numbered': true })
      .insert('Заключение')
      .insert('\n', { header: 1, 'header-numbered': false });
    const html = deltaToHtml(delta);
    expect(html).toContain('<h1 data-header-numbered="true">Глава 1</h1>');
    expect(html).toContain('<h1 data-header-numbered="false">Заключение</h1>');
    expect(html).not.toContain('scrider-heading-number');
    expect(html).not.toMatch(/>1\s/);

    const back = htmlToDelta(html);
    expect(newlineAttrs(back)).toEqual({ header: 1, 'header-numbered': false });
    const firstBreak = back.ops[1] as InsertOp;
    expect(firstBreak.attributes).toEqual({ header: 1, 'header-numbered': true });
  });

  it('a heading without the flag has no data attribute', () => {
    const html = deltaToHtml(new Delta().insert('Введение').insert('\n', { header: 1 }));
    expect(html).toBe('<h1>Введение</h1>');
  });

  (runMarkdown ? it : it.skip)(
    'Markdown carries the flag and leaves a typed number as text',
    async () => {
      const delta = new Delta()
        .insert('Глава 1')
        .insert('\n', { header: 1, 'header-numbered': true, 'header-id': 'ch1' })
        .insert('Заключение')
        .insert('\n', { header: 1, 'header-numbered': false });
      const md = deltaToMarkdown(delta);
      expect(md).toContain('# Глава 1 {header-numbered="true"} {#ch1}');
      expect(md).toContain('# Заключение {header-numbered="false"}');
      expect(md).not.toMatch(/^# 1 /m);

      const back = await markdownToDelta(md);
      const breaks = back.ops.filter((op): op is InsertOp => 'insert' in op && op.insert === '\n');
      expect(breaks[0]?.attributes).toEqual({
        header: 1,
        'header-numbered': true,
        'header-id': 'ch1',
      });
      expect(breaks[1]?.attributes).toEqual({ header: 1, 'header-numbered': false });
    },
  );

  (runMarkdown ? it : it.skip)('a number typed in the heading stays text', async () => {
    const back = await markdownToDelta('# 1 Введение {header-numbered="true"}');
    const text = back.ops
      .filter(
        (op): op is InsertOp & { insert: string } =>
          'insert' in op && typeof op.insert === 'string' && op.insert !== '\n',
      )
      .map((op) => op.insert)
      .join('');
    expect(text).toBe('1 Введение');
    expect(newlineAttrs(back)).toEqual({ header: 1, 'header-numbered': true });
  });
});
