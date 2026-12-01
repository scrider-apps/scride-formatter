import type { Format, FormatMatchResult } from '../../Format';
import { isElement, type DOMElement } from '../../../conversion/adapters/types';
import type { AttributeMap } from '@scrider/delta';
import { renderAudioHtml } from '../../../conversion/html/config';
import { videoFormat } from './video';

/**
 * Audio embed format
 *
 * Delta: { insert: { audio: "/media/talk.mp3" } }
 *
 * Value is the file URL: a relative path or http(s). Same rules as `video`.
 * Attributes: `title` (the name shown to a person, not the file name), `width`, `float`.
 * HTML: `<audio src="…" controls title="…" data-float="…" style="width: …px"></audio>`;
 * `<audio><source src="…"></audio>` is read too.
 */
export const audioFormat: Format<string> = {
  name: 'audio',
  scope: 'embed',

  normalize(value: string): string {
    return value.trim();
  },

  validate(value: string): boolean {
    return videoFormat.validate!(value);
  },

  render(value: string, attributes?: AttributeMap): string {
    return renderAudioHtml(value, attributes);
  },

  match(element: DOMElement): FormatMatchResult<string> | null {
    if (element.tagName.toLowerCase() !== 'audio') return null;
    const src = audioSrc(element);
    if (!src) return null;
    const attrs = audioAttrs(element);
    return attrs ? { value: src, attributes: attrs } : { value: src };
  },
};

/** `title`, `float` and `width` of an `<audio>`, or `undefined` when it has none. */
export function audioAttrs(element: DOMElement): AttributeMap | undefined {
  const attrs: AttributeMap = {};
  const title = element.getAttribute('title');
  if (title) attrs.title = title;
  const float = element.getAttribute('data-float');
  if (float) attrs.float = float;
  const widthMatch = (element.getAttribute('style') || '').match(/(?:^|;\s*)width:\s*([^;]+)/);
  if (widthMatch?.[1]) attrs.width = widthMatch[1].trim().replace(/px$/, '');
  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

/** `src` of `<audio>`, or of its first `<source>` child. */
export function audioSrc(element: DOMElement): string | null {
  const own = element.getAttribute('src');
  if (own) return own;
  for (let i = 0; i < element.childNodes.length; i++) {
    const child = element.childNodes[i];
    if (child && isElement(child) && child.tagName.toLowerCase() === 'source') {
      const src = child.getAttribute('src');
      if (src) return src;
    }
  }
  return null;
}
