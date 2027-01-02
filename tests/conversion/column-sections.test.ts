import { Delta } from '@scrider/delta';
import { describe, expect, it } from 'vitest';
import {
  applyColumnSection,
  COLUMN_SECTION_ATTR,
  createDefaultRegistry,
  deltaToDom,
  deltaToHtml,
  htmlToDelta,
  isColumnSection,
  parseSmdColumnSection,
  writeSmdColumnSections,
} from '../../src';

const section = { id: 'c1', layout: { count: 2, gapPx: 0, weights: [6500, 3500] } };
const attrs = { [COLUMN_SECTION_ATTR]: section };
const createId = (): string => 'generated';

describe('column-section', () => {
  it('registers a single block format and validates ids, 1–4 columns and widths', () => {
    expect(createDefaultRegistry().get(COLUMN_SECTION_ATTR)?.scope).toBe('block');
    expect(isColumnSection(section)).toBe(true);
    expect(isColumnSection({ id: 'c2', layout: { count: 1, minWidthPx: 80 } })).toBe(true);
    for (const invalid of [
      { id: 'bad"id', layout: { count: 2 } },
      { id: 'c1', layout: { count: 5 } },
      { id: 'c1', layout: { count: 1, weights: [10_000] } },
      { id: 'c1', layout: { count: 2, weights: [6500, 3501] } },
      { id: 'c1', layout: { count: 2, gapPx: -1 } },
      { id: 'c1', layout: { count: 2, minWidthPx: 0 } },
      { id: 'c1', layout: { count: 2, maxWidthPx: Infinity } },
    ]) {
      expect(isColumnSection(invalid)).toBe(false);
    }
  });

  it('writes SMD containers for independent adjacent sections and keeps column breaks for the body writer', () => {
    const delta = new Delta()
      .insert('Before\n')
      .insert({ image: '/left.png' }, { alt: 'Left' })
      .insert('\n', attrs)
      .insert('Left caption')
      .insert('\n', attrs)
      .insert({ image: '/right.png' }, { alt: 'Right' })
      .insert('\n', { ...attrs, 'column-break': 'before' })
      .insert('Right caption')
      .insert('\n', attrs)
      .insert('Adjacent section')
      .insert('\n', { [COLUMN_SECTION_ATTR]: { ...section, id: 'c2' } })
      .insert('After');
    const bodies: Delta[] = [];
    const smd = writeSmdColumnSections(delta, (body) => {
      bodies.push(body);
      return [
        'Before',
        '![Left](/left.png)\n\nLeft caption\n\n![Right](/right.png) {column-break="before"}\n\nRight caption',
        'Adjacent section',
        'After',
      ][bodies.length - 1]!;
    });
    expect(smd).toBe(
      [
        'Before',
        '::: {column-count="2" column-id="c1" column-gap="0" column-weights="6500,3500"}\n![Left](/left.png)\n\nLeft caption\n\n![Right](/right.png) {column-break="before"}\n\nRight caption\n:::',
        '::: {column-count="2" column-id="c2" column-gap="0" column-weights="6500,3500"}\nAdjacent section\n:::',
        'After',
      ].join('\n\n'),
    );
    const parsed = parseSmdColumnSection(
      { 'column-id': 'c1', 'column-count': '2', 'column-gap': '0', 'column-weights': '6500,3500' },
      createId,
    );
    expect(parsed).toEqual(section);
    expect(applyColumnSection(bodies[1]!, parsed!).ops).toEqual(delta.slice(7, 38).ops);
    expect(bodies[3]!.ops).toEqual([{ insert: 'After' }]);
    expect(parseSmdColumnSection({ 'column-count': '4' }, createId)).toEqual({
      id: 'generated',
      layout: { count: 4 },
    });
    expect(
      parseSmdColumnSection({ 'column-count': '2', 'column-weights': '5,5' }, createId),
    ).toBeNull();
  });

  it('round-trips HTML pictures and captions, including a column break', () => {
    const delta = new Delta()
      .insert('Before\n')
      .insert({ image: '/left.png' }, { alt: 'Left' })
      .insert('\n', attrs)
      .insert('Left caption')
      .insert('\n', attrs)
      .insert({ image: '/right.png' }, { alt: 'Right' })
      .insert('\n', { ...attrs, 'column-break': 'before' })
      .insert('Right caption')
      .insert('\n', attrs)
      .insert('After\n');
    expect(htmlToDelta(deltaToHtml(delta)).ops).toEqual(delta.ops);
    expect(htmlToDelta(deltaToHtml(delta, { pretty: true })).ops).toEqual(delta.ops);
    expect(deltaToDom(delta)).not.toContain('data-scrider-column-section');
  });

  it('applies the HTML wrapper to all constituent lines of lists, code and tables', () => {
    const body =
      '<ul><li>One</li><li>Two</li></ul><pre><code>let x = 1;\nlet y = 2;</code></pre>' +
      '<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></tbody></table>';
    const source = applyColumnSection(htmlToDelta(body), section);
    const html = deltaToHtml(source);
    expect(html.match(/data-scrider-column-section=/g)).toHaveLength(1);
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html.match(/<pre/g)).toHaveLength(1);
    expect(html.match(/<ul/g)).toHaveLength(1);
    expect(htmlToDelta(html).ops).toEqual(source.ops);
  });

  it('keeps the text when an HTML section attribute is invalid', () => {
    const delta = htmlToDelta(
      '<div data-scrider-column-section="{bad"><p>Text</p></div><p>Outside</p>',
    );
    expect(delta.ops).toEqual([{ insert: 'Text\nOutside\n' }]);
  });
});
