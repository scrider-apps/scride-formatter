/**
 * Dialog, Voice, quiz and accordion language: the schema keeps the line keys,
 * HTML carries them on the line and reads them back from that line only.
 */

import { describe, expect, it } from 'vitest';
import { Delta, isTextInsert } from '@scrider/delta';
import type { AttributeMap } from '@scrider/delta';

import { deltaToHtml, htmlToDelta } from '../../src/conversion/html';
import { sanitizeDelta } from '../../src/conversion/sanitize';
import { createDefaultRegistry } from '../../src/schema';

/** Text and newline attributes of each line: HTML splits ops, the lines stay the same. */
function lines(delta: Delta): Array<[string, AttributeMap | undefined]> {
  const out: Array<[string, AttributeMap | undefined]> = [];
  let text = '';
  for (const op of delta.ops) {
    if (!isTextInsert(op)) continue;
    const attributes: AttributeMap | undefined = op.attributes;
    for (const ch of op.insert) {
      if (ch !== '\n') {
        text += ch;
        continue;
      }
      out.push([text, attributes]);
      text = '';
    }
  }
  return out;
}

function dialogDoc(): Delta {
  const plate = { 'dialog-id': 'd1', 'dialog-view': 'dialog' };
  return new Delta()
    .insert('Small talk\n', {
      ...plate,
      'dialog-role': 'title',
      'dialog-lang': 'en-us',
      'dialog-model': 'yandex/yandex-tts',
      'dialog-readonly': true,
      'dialog-width': '320',
      'dialog-float': 'right',
    })
    .insert('Hello!\n', {
      ...plate,
      'dialog-role': 'cue',
      'dialog-voice': 'marina',
      'dialog-src': '/api/media/abc?x=1&y=2',
    })
    .insert('Dynamic.\n', { ...plate, 'dialog-role': 'cue' });
}

function voiceDoc(): Delta {
  const plate = { 'voice-id': 'v1', 'voice-view': 'voice' };
  return new Delta()
    .insert('Read aloud\n', {
      ...plate,
      'voice-role': 'title',
      'voice-lang': 'ru',
      'voice-model': 'yandex/yandex-tts',
    })
    .insert('Open.\n', { ...plate, 'voice-role': 'cue', 'voice-voice': 'alena' })
    .insert('Say it\n', { ...plate, 'voice-role': 'cue', 'voice-src': 'https://s3/x.mp3' });
}

describe('dialog and voice plate lines', () => {
  it('keeps valid keys in the schema and drops invalid ones', () => {
    const registry = createDefaultRegistry();
    expect(sanitizeDelta(dialogDoc(), registry).ops).toEqual(dialogDoc().ops);
    expect(sanitizeDelta(voiceDoc(), registry).ops).toEqual(voiceDoc().ops);

    const invalid = new Delta().insert('Line\n', {
      'dialog-id': '',
      'dialog-role': 'speaker',
      'dialog-view': 'voice',
      'dialog-lang': 'english language',
      'dialog-model': 'has space',
      'dialog-voice': 'auto',
      'dialog-src': 'a b',
      'dialog-readonly': false,
      'voice-view': 'dialog',
    });
    expect(sanitizeDelta(invalid, registry).ops).toEqual([{ insert: 'Line\n' }]);
  });

  it('round-trips a dialog through HTML', () => {
    const html = deltaToHtml(dialogDoc());
    expect(html).toContain('data-dialog-id="d1"');
    expect(html).toContain('data-dialog-role="title"');
    expect(html).toContain('data-dialog-view="dialog"');
    expect(html).toContain('data-dialog-lang="en-us"');
    expect(html).toContain('data-dialog-model="yandex/yandex-tts"');
    expect(html).toContain('data-dialog-readonly="true"');
    expect(html).toContain('data-dialog-voice="marina"');
    expect(html).toContain('data-dialog-src="/api/media/abc?x=1&amp;y=2"');

    expect(lines(htmlToDelta(html))).toEqual(lines(dialogDoc()));
    expect(deltaToHtml(htmlToDelta(html))).toBe(html);
  });

  it('round-trips a voice plate through HTML', () => {
    const html = deltaToHtml(voiceDoc());
    expect(html).toContain('data-voice-id="v1"');
    expect(html).toContain('data-voice-view="voice"');
    expect(html).toContain('data-voice-voice="alena"');
    expect(html).toContain('data-voice-src="https://s3/x.mp3"');
    expect(html).not.toContain('data-voice-readonly');

    expect(lines(htmlToDelta(html))).toEqual(lines(voiceDoc()));
  });

  it('writes nothing for a line without an id and a role', () => {
    const html = deltaToHtml(new Delta().insert('Loose\n', { 'dialog-lang': 'ru' }));
    expect(html).not.toContain('data-dialog');
  });

  it('marks a plate line inside a list item', () => {
    const delta = new Delta().insert('Item\n', {
      list: 'bullet',
      'dialog-id': 'd1',
      'dialog-role': 'cue',
    });
    const html = deltaToHtml(delta);
    expect(html).toMatch(/<li[^>]*data-dialog-id="d1"/);
    expect(lines(htmlToDelta(html))).toEqual(lines(delta));
  });

  it('reads the keys from the line and not from a wrapper around it', () => {
    const wrapped = htmlToDelta(
      '<div data-dialog-id="d1" data-dialog-role="title"><p data-dialog-id="d1" data-dialog-role="cue">Hi</p><p>Bye</p></div>',
    );
    expect(wrapped.ops).toEqual([
      { insert: 'Hi' },
      { insert: '\n', attributes: { 'dialog-id': 'd1', 'dialog-role': 'cue' } },
      { insert: 'Bye\n\n' },
    ]);
  });
});

describe('quiz and accordion language', () => {
  it('round-trips quiz-lang on the title', () => {
    const zone = { 'quiz-id': 'q1', 'quiz-view': 'text' };
    const delta = new Delta()
      .insert('Tenses\n', { ...zone, 'quiz-role': 'title', 'quiz-lang': 'de' })
      .insert('Question\n', { ...zone, 'quiz-role': 'questions', list: 'ordered' });
    const html = deltaToHtml(delta);
    expect(html).toContain('data-quiz-lang="de"');
    expect(lines(htmlToDelta(html))).toEqual(lines(delta));
  });

  it('round-trips accordion-lang on the title in flat markup', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { accordion: 0, 'accordion-lang': 'fr' })
      .insert('Body')
      .insert('\n', { 'accordion-body': 0 });
    const html = deltaToHtml(delta, { accordionMarkup: 'flat' });
    expect(html).toContain('data-accordion-lang="fr"');
    expect(lines(htmlToDelta(html))).toEqual(lines(delta));
  });

  it('round-trips accordion-lang through details', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { accordion: 0, 'accordion-lang': 'fr' })
      .insert('Body')
      .insert('\n', { 'accordion-body': 0 });
    const html = deltaToHtml(delta);
    expect(html).toMatch(/<details[^>]*data-accordion-lang="fr"/);
    expect(lines(htmlToDelta(html))).toEqual(lines(delta));
  });
});
