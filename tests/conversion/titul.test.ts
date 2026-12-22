/**
 * Cover lines are paragraph flags. HTML keeps them. GFM markdown does not.
 */

import { describe, expect, it } from 'vitest';
import { Delta } from '@scrider/delta';

import { deltaToHtml, htmlToDelta } from '../../src/conversion/html';
import { deltaToMarkdown } from '../../src/conversion/markdown/delta-to-markdown';
import { sanitizeDelta } from '../../src/conversion/sanitize';
import { createDefaultRegistry } from '../../src/schema';

describe('titul and subtitul', () => {
  it('sanitize keeps true and drops anything else', () => {
    const kept = new Delta()
      .insert('Название')
      .insert('\n', { titul: true, align: 'center' })
      .insert('Подзаголовок')
      .insert('\n', { subtitul: true });
    expect(sanitizeDelta(kept, createDefaultRegistry()).ops).toEqual(kept.ops);

    const invalid = new Delta().insert('Название').insert('\n', { titul: 'true', subtitul: false });
    expect(sanitizeDelta(invalid, createDefaultRegistry()).ops).toEqual([{ insert: 'Название\n' }]);
  });

  it('round-trips the flags through HTML', () => {
    const delta = new Delta()
      .insert('Название')
      .insert('\n', { titul: true, align: 'center' })
      .insert('Подзаголовок')
      .insert('\n', { subtitul: true });
    const html = deltaToHtml(delta);
    expect(html).toContain('<p data-titul="true"');
    expect(html).toContain('text-align: center');
    expect(html).toContain('<p data-subtitul="true">Подзаголовок</p>');

    const back = htmlToDelta(html);
    expect(back.ops).toEqual(delta.ops);
  });

  it('GFM markdown does not write the flags', () => {
    const md = deltaToMarkdown(
      new Delta().insert('Название').insert('\n', { titul: true, align: 'center' }),
    );
    expect(md).not.toContain('titul');
    expect(md).toContain('Название');
  });
});
