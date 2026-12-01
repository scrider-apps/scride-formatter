/**
 * Media attributes: `title` on image, video and audio (the name an author gave, not the file
 * name); `width` and `float` on audio. HTML and Markdown, with and without a registry.
 */

import { describe, expect, it } from 'vitest';
import { Delta } from '@scrider/delta';

import { deltaToHtml, htmlToDelta } from '../../src/conversion/html';
import { deltaToMarkdown, isRemarkAvailable, markdownToDelta } from '../../src/conversion/markdown';
import { createDefaultRegistry } from '../../src/schema';

const AUDIO = '/api/media/7c1e0000-0000-4000-8000-000000000000';

function one(embed: Record<string, unknown>, attributes?: Record<string, unknown>): Delta {
  return new Delta().insert(embed, attributes).insert('\n');
}

const OPTIONS = [{}, { registry: createDefaultRegistry() }];

describe('media title in HTML', () => {
  it.each(OPTIONS)('audio keeps title, width and float', (options) => {
    const delta = one({ audio: AUDIO }, { title: 'Story, part 1', width: '320', float: 'right' });
    const html = deltaToHtml(delta, options);
    expect(html).toContain('title="Story, part 1"');
    expect(html).toContain('data-float="right"');
    expect(html).toContain('width: 320px');
    // A floated embed is block-level: no paragraph, so no closing newline comes back.
    expect(htmlToDelta(html, options).ops[0]).toEqual(delta.ops[0]);
  });

  it.each(OPTIONS)('audio without attributes is still the bare tag', (options) => {
    expect(deltaToHtml(one({ audio: AUDIO }), options)).toBe(
      `<p><audio src="${AUDIO}" controls></audio></p>`,
    );
  });

  it.each(OPTIONS)('image keeps title next to alt', (options) => {
    const delta = one({ image: '/a.png' }, { alt: 'A cat', title: 'The "cat"' });
    const html = deltaToHtml(delta, options);
    expect(html).toContain('title="The &quot;cat&quot;"');
    expect(htmlToDelta(html, options).ops).toEqual(delta.ops);
  });

  it.each(OPTIONS)('video and a video iframe keep title', (options) => {
    for (const src of ['/clip.mp4', 'https://www.youtube.com/watch?v=abc123DEF45']) {
      const delta = one({ video: src }, { title: 'Lesson 3' });
      const html = deltaToHtml(delta, options);
      expect(html).toContain('title="Lesson 3"');
      expect(htmlToDelta(html, options).ops).toEqual(delta.ops);
    }
  });
});

describe.runIf(isRemarkAvailable())('media title in Markdown', () => {
  it('writes the title as a link title and reads it back', async () => {
    for (const [embed, label] of [
      [{ audio: AUDIO }, 'Audio'],
      [{ video: '/clip.mp4' }, 'Video'],
    ] as const) {
      const delta = one(embed, { title: 'Say "hi"' });
      const md = deltaToMarkdown(delta);
      expect(md).toContain(`![${label}](`);
      expect(md).toContain('"Say \\"hi\\""');
      expect((await markdownToDelta(md)).ops).toEqual(delta.ops);
    }
  });

  it('image: title next to alt, also in the HTML form used for float and width', async () => {
    const plain = one({ image: '/a.png' }, { alt: 'A cat', title: 'Tom' });
    expect(deltaToMarkdown(plain)).toContain('![A cat](/a.png "Tom")');
    expect((await markdownToDelta(deltaToMarkdown(plain))).ops).toEqual(plain.ops);

    const boxed = one(
      { image: '/a.png' },
      { alt: 'A cat', title: 'Tom', float: 'left', width: 200 },
    );
    const md = deltaToMarkdown(boxed);
    expect(md).toContain('title="Tom"');
    const back = (await markdownToDelta(md)).ops;
    expect((back[0] as { attributes?: Record<string, unknown> }).attributes).toMatchObject({
      alt: 'A cat',
      title: 'Tom',
      float: 'left',
    });
  });

  it('a media without title is written as before', () => {
    expect(deltaToMarkdown(one({ audio: AUDIO }))).toContain(`![Audio](${AUDIO})`);
  });
});
