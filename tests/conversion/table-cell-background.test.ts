import { describe, expect, it } from 'vitest';
import { Delta } from '@scrider/delta';
import type { InsertOp } from '@scrider/delta';
import { deltaToHtml } from '../../src/conversion/html/delta-to-html';
import { htmlToDelta } from '../../src/conversion/html/html-to-delta';
import { deltaToMarkdown } from '../../src/conversion/markdown/delta-to-markdown';
import { markdownToDelta } from '../../src/conversion/markdown/markdown-to-delta';
import { tableCellBackgroundFormat } from '../../src/schema/formats/block';

const KEY = 'table-cell-background';

function table(): Delta {
  return new Delta()
    .insert('Risk')
    .insert('\n', { 'table-row': 0, 'table-col': 0, 'table-header': true })
    .insert('High')
    .insert('\n', { 'table-row': 1, 'table-col': 0, 'table-col-align': 'center', [KEY]: '#fde2e1' })
    .insert('\n', { 'table-row': 2, 'table-col': 0, [KEY]: '#e3f4e4' });
}

const fills = (delta: Delta): unknown[] =>
  delta.ops
    .filter((op): op is InsertOp => 'insert' in op && op.insert === '\n')
    .map((op) => op.attributes?.[KEY]);

const cell = async (content: string): Promise<InsertOp[]> => {
  const delta = await markdownToDelta(`| H |\n| --- |\n| ${content} |`);
  const ops = delta.ops as InsertOp[];
  return ops.slice(ops.findIndex((op) => op.attributes?.['table-header'] === true) + 1);
};

describe('Simple Table cell background', () => {
  it('normalizes a color to hex and rejects the rest', () => {
    expect(tableCellBackgroundFormat.normalize!('rgb(255, 0, 0)')).toBe('#ff0000');
    expect(tableCellBackgroundFormat.validate!('pink')).toBe(true);
    expect(tableCellBackgroundFormat.validate!('red;x')).toBe(false);
  });

  it('round-trips through HTML', () => {
    const html = deltaToHtml(table());
    expect(html).toContain(
      '<td data-cell-background="#fde2e1" data-cell-tone="light" style="text-align: center; background-color: #fde2e1">High</td>',
    );
    expect(fills(htmlToDelta(html))).toEqual([undefined, '#fde2e1', '#e3f4e4']);
  });

  it('names the tone of the fill', () => {
    const html = deltaToHtml(
      new Delta().insert('A').insert('\n', { 'table-row': 0, 'table-col': 0, [KEY]: '#365b85' }),
    );
    expect(html).toContain('data-cell-tone="dark"');
  });

  it('wins over zebra and does not take table look for a fill', () => {
    const html = deltaToHtml(table(), {
      tablePresentation: { zebraRows: true, headerShade: true },
    });
    expect(html).not.toContain('#f6f8fa');
    expect(html).toContain('background-color: #e3f4e4');
    expect(fills(htmlToDelta(html))[0]).toBeUndefined();
  });

  it('never lets a bad value into style', () => {
    const delta = new Delta()
      .insert('A')
      .insert('\n', { 'table-row': 0, 'table-col': 0, [KEY]: 'red;x"' });
    expect(deltaToHtml(delta)).toBe('<table><tbody><tr><td>A</td></tr></tbody></table>');
  });

  it('round-trips through pipes, an empty cell too', async () => {
    const md = deltaToMarkdown(table());
    expect(md).toContain('| <span style="background-color: #fde2e1">High</span> |');
    expect(md).toContain('| <span style="background-color: #e3f4e4"></span> |');
    expect(fills(await markdownToDelta(md))).toEqual([undefined, '#fde2e1', '#e3f4e4']);
  });

  it('keeps an empty filled header cell empty', async () => {
    const delta = new Delta()
      .insert('\n', { 'table-row': 0, 'table-col': 0, 'table-header': true, [KEY]: '#e0e6ef' })
      .insert('A')
      .insert('\n', { 'table-row': 1, 'table-col': 0 });
    expect((await markdownToDelta(deltaToMarkdown(delta))).ops).toEqual(delta.ops);
  });

  it('leaves the other styles of the span on the text', async () => {
    const [text, end] = await cell('<span style="color: #900; background: pink">**Hi**</span>');
    expect(text!.attributes).toEqual({ color: '#900', bold: true });
    expect(end!.attributes?.[KEY]).toBe('#ffc0cb');
  });

  it('keeps a background of a part of the cell on the text', async () => {
    for (const content of [
      '<span style="background-color: #fcc">A</span> b',
      '<span style="background-color: #fcc">A</span> <span style="background-color: #cfc">B</span>',
    ]) {
      const ops = await cell(content);
      expect(ops[0]!.attributes?.background).toBe('#fcc');
      expect(ops[ops.length - 1]!.attributes).not.toHaveProperty(KEY);
    }
  });

  it('keeps a text background inside a filled cell', async () => {
    const delta = new Delta()
      .insert('H')
      .insert('\n', { 'table-row': 0, 'table-col': 0, 'table-header': true })
      .insert('A', { background: '#ffff00' })
      .insert('\n', { 'table-row': 1, 'table-col': 0, [KEY]: '#e0e6ef' });
    expect((await markdownToDelta(deltaToMarkdown(delta))).ops).toEqual(delta.ops);
  });
});
