/**
 * Dialog, Voice and SoundBox lines in HTML. Every plate line carries its plate id, role and
 * view; the title carries language, model, box and (Dialog) voice-only answer; a
 * cue carries its voice and sound. A SoundBox line carries its id, and the line that
 * holds them also its sound, model, voice, language and hash. They are written as `data-*`
 * on the line, the same way `quizMarkerAttrs` marks a quiz line, and read back from that
 * line only.
 */

import type { AttributeMap } from '@scrider/delta';

import { parseBlockBoxFloat, parseBlockBoxLength } from '../schema/formats/block/block-box';
import {
  parsePlateLang,
  parsePlateModel,
  parsePlateSrc,
  parsePlateVoice,
  parseSoundboxHash,
} from '../schema/formats/block/plate-values';

export const DIALOG_WIDTH_ATTR = 'dialog-width';
export const DIALOG_FLOAT_ATTR = 'dialog-float';
export const VOICE_WIDTH_ATTR = 'voice-width';
export const VOICE_FLOAT_ATTR = 'voice-float';
export const SOUNDBOX_WIDTH_ATTR = 'soundbox-width';
export const SOUNDBOX_FLOAT_ATTR = 'soundbox-float';

interface PlateSpec {
  prefix: 'dialog' | 'voice';
  views: readonly string[];
  /** Dialog only: the first answer is voice only. */
  readonly: boolean;
}

const PLATES: readonly PlateSpec[] = [
  { prefix: 'dialog', views: ['text', 'dialog'], readonly: true },
  { prefix: 'voice', views: ['text', 'voice'], readonly: false },
];

const BOXES = [
  { width: DIALOG_WIDTH_ATTR, float: DIALOG_FLOAT_ATTR },
  { width: VOICE_WIDTH_ATTR, float: VOICE_FLOAT_ATTR },
  { width: SOUNDBOX_WIDTH_ATTR, float: SOUNDBOX_FLOAT_ATTR },
] as const;

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function plateRole(value: unknown): 'title' | 'cue' | null {
  return value === 'title' || value === 'cue' ? value : null;
}

function plateId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Keys of one plate line, cleaned. `null` when the line is not a plate line. */
function readPlateLine(
  spec: PlateSpec,
  get: (key: string) => unknown,
): Record<string, string | true> | null {
  const id = plateId(get('id'));
  const role = plateRole(get('role'));
  if (!id || !role) return null;
  const out: Record<string, string | true> = { id, role };
  const view = get('view');
  if (typeof view === 'string' && spec.views.includes(view)) out.view = view;
  const lang = parsePlateLang(get('lang'));
  if (lang) out.lang = lang;
  const model = parsePlateModel(get('model'));
  if (model) out.model = model;
  const voice = parsePlateVoice(get('voice'));
  if (voice) out.voice = voice;
  const src = parsePlateSrc(get('src'));
  if (src) out.src = src;
  const readonly = get('readonly');
  if (spec.readonly && (readonly === true || readonly === 'true')) out.readonly = true;
  return out;
}

/**
 * Keys of one SoundBox line, cleaned, as `soundbox-*` names. `null` when the line has no id.
 * No role and no view: the mode of a SoundBox is never stored.
 */
function readSoundboxLine(get: (key: string) => unknown): Record<string, string> | null {
  const id = plateId(get('id'));
  if (!id) return null;
  const out: Record<string, string> = { id };
  const src = parsePlateSrc(get('src'));
  if (src) out.src = src;
  const model = parsePlateModel(get('model'));
  if (model) out.model = model;
  const voice = parsePlateVoice(get('voice'));
  if (voice) out.voice = voice;
  const lang = parsePlateLang(get('lang'));
  if (lang) out.lang = lang;
  const hash = parseSoundboxHash(get('hash'));
  if (hash) out.hash = hash;
  return out;
}

/**
 * `data-dialog-*` / `data-voice-*` / `data-soundbox-*` of one line, plus the box (`data-*-width`, `-float`)
 * and its width style. Empty when the line is not part of a plate and has no box.
 */
export function plateBoxMarkup(attrs: AttributeMap | undefined): {
  markers: string;
  styles: string[];
} {
  let markers = '';
  const styles: string[] = [];
  for (const spec of PLATES) {
    const line = readPlateLine(spec, (key) => attrs?.[`${spec.prefix}-${key}`]);
    if (!line) continue;
    for (const [key, value] of Object.entries(line)) {
      markers += ` data-${spec.prefix}-${key}="${value === true ? 'true' : escapeAttr(value)}"`;
    }
  }
  const soundbox = readSoundboxLine((key) => attrs?.[`soundbox-${key}`]);
  if (soundbox) {
    for (const [key, value] of Object.entries(soundbox)) {
      markers += ` data-soundbox-${key}="${escapeAttr(value)}"`;
    }
  }
  for (const box of BOXES) {
    const width = parseBlockBoxLength(attrs?.[box.width]);
    const float = parseBlockBoxFloat(attrs?.[box.float]);
    if (width != null) {
      markers += ` data-${box.width}="${width}"`;
      styles.push(`width: ${width}px`);
    }
    if (float) markers += ` data-${box.float}="${float}"`;
  }
  return { markers, styles };
}

/** Plate keys painted on this element. A wrapper does not lend them to the lines inside. */
export function readPlateBoxAttributes(element: {
  getAttribute(name: string): string | null;
}): AttributeMap {
  const result: AttributeMap = {};
  for (const spec of PLATES) {
    const line = readPlateLine(spec, (key) => element.getAttribute(`data-${spec.prefix}-${key}`));
    if (!line) continue;
    for (const [key, value] of Object.entries(line)) result[`${spec.prefix}-${key}`] = value;
  }
  const soundbox = readSoundboxLine((key) => element.getAttribute(`data-soundbox-${key}`));
  if (soundbox) {
    for (const [key, value] of Object.entries(soundbox)) result[`soundbox-${key}`] = value;
  }
  for (const box of BOXES) {
    const width = parseBlockBoxLength(element.getAttribute(`data-${box.width}`));
    const float = parseBlockBoxFloat(element.getAttribute(`data-${box.float}`));
    if (width != null) result[box.width] = String(width);
    if (float) result[box.float] = float;
  }
  return result;
}
