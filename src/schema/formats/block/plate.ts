import type { Format } from '../../Format';
import { isBlockBoxFloat, isBlockBoxLength } from './block-box';
import {
  parsePlateLang,
  parsePlateModel,
  parsePlateSrc,
  parsePlateVoice,
  parseSoundboxHash,
} from './plate-values';

/** A string key checked and cleaned by one of the plate value parsers. */
function parsedFormat(name: string, parse: (value: unknown) => string | null): Format<string> {
  return {
    name,
    scope: 'block',
    validate(value: string): boolean {
      return parse(value) != null;
    },
    normalize(value: string): string {
      return parse(value) ?? value;
    },
  };
}

function oneOfFormat(name: string, values: readonly string[]): Format<string> {
  return {
    name,
    scope: 'block',
    validate(value: string): boolean {
      return values.includes(value);
    },
  };
}

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

export const PLATE_ROLES = ['title', 'cue'] as const;
export const DIALOG_VIEWS = ['text', 'dialog'] as const;
export const VOICE_VIEWS = ['text', 'voice'] as const;

/**
 * Id of a Dialog plate. Every line of the plate carries the same id.
 *
 * Delta: { insert: "\n", attributes: { "dialog-id": "d1", "dialog-role": "title" } }
 */
export const dialogIdFormat = parsedFormat('dialog-id', nonEmpty);

/** `title` — the header line; `cue` — one turn of the script. */
export const dialogRoleFormat = oneOfFormat('dialog-role', PLATE_ROLES);

/** Text / Dialog mode, stored on every line of the plate. */
export const dialogViewFormat = oneOfFormat('dialog-view', DIALOG_VIEWS);

/** Language of the plate, on the title line: `ru`, `en-us`. */
export const dialogLangFormat = parsedFormat('dialog-lang', parsePlateLang);

/** Speech model of the plate, on the title line. Absent = Auto. */
export const dialogModelFormat = parsedFormat('dialog-model', parsePlateModel);

/** Voice of a cue. Absent = the first voice of the model. */
export const dialogVoiceFormat = parsedFormat('dialog-voice', parsePlateVoice);

/** Sound of a cue: a link the host gave. */
export const dialogSrcFormat = parsedFormat('dialog-src', parsePlateSrc);

/** The first answer is voice only. On the title line; only `true` is stored. */
export const dialogReadonlyFormat: Format<boolean> = {
  name: 'dialog-readonly',
  scope: 'block',
  validate(value: boolean): boolean {
    return value === true;
  },
};

/**
 * Id of a Voice plate. Every line of the plate carries the same id.
 *
 * Delta: { insert: "\n", attributes: { "voice-id": "v1", "voice-role": "cue" } }
 */
export const voiceIdFormat = parsedFormat('voice-id', nonEmpty);

/** `title` — the header line; `cue` — one turn of the script. */
export const voiceRoleFormat = oneOfFormat('voice-role', PLATE_ROLES);

/** Text / Voice mode, stored on every line of the plate. */
export const voiceViewFormat = oneOfFormat('voice-view', VOICE_VIEWS);

/** Language of the plate, on the title line. */
export const voiceLangFormat = parsedFormat('voice-lang', parsePlateLang);

/** Speech model of the plate, on the title line. Absent = Auto. */
export const voiceModelFormat = parsedFormat('voice-model', parsePlateModel);

/** Voice of a cue. Absent = the first voice of the model. */
export const voiceVoiceFormat = parsedFormat('voice-voice', parsePlateVoice);

/** Sound of a cue: a link the host gave. */
export const voiceSrcFormat = parsedFormat('voice-src', parsePlateSrc);

/** Language of a quiz, on its title line. */
export const quizLangFormat = parsedFormat('quiz-lang', parsePlateLang);

/** Language of a level-0 accordion, on its title line. */
export const accordionLangFormat = parsedFormat('accordion-lang', parsePlateLang);

/**
 * Width of a Dialog plate, CSS px. Absent = full column. Lives on the title line.
 *
 * Delta: { insert: "\n", attributes: { "dialog-role": "title", "dialog-width": "320" } }
 */
export const dialogWidthFormat: Format<string | number> = {
  name: 'dialog-width',
  scope: 'block',

  validate(value: string | number): boolean {
    return isBlockBoxLength(value);
  },
};

/**
 * Position of a Dialog plate: `left` / `center` / `right`. Absent = in the line.
 * Lives on the title line.
 *
 * Delta: { insert: "\n", attributes: { "dialog-role": "title", "dialog-float": "left" } }
 */
export const dialogFloatFormat: Format<string> = {
  name: 'dialog-float',
  scope: 'block',

  validate(value: string): boolean {
    return isBlockBoxFloat(value);
  },
};

/**
 * Width of a Voice plate, CSS px. Absent = full column. Lives on the title line.
 *
 * Delta: { insert: "\n", attributes: { "voice-role": "title", "voice-width": "320" } }
 */
export const voiceWidthFormat: Format<string | number> = {
  name: 'voice-width',
  scope: 'block',

  validate(value: string | number): boolean {
    return isBlockBoxLength(value);
  },
};

/**
 * Position of a Voice plate: `left` / `center` / `right`. Absent = in the line.
 * Lives on the title line.
 *
 * Delta: { insert: "\n", attributes: { "voice-role": "title", "voice-float": "right" } }
 */
export const voiceFloatFormat: Format<string> = {
  name: 'voice-float',
  scope: 'block',

  validate(value: string): boolean {
    return isBlockBoxFloat(value);
  },
};

/**
 * Id of a SoundBox. Every line of the block carries the same id; the other keys live on
 * the first line that has them.
 *
 * Delta: { insert: "
", attributes: { "soundbox-id": "s1", "soundbox-src": "/api/media/…" } }
 */
export const soundboxIdFormat = parsedFormat('soundbox-id', nonEmpty);

/** Baked sound of the block: a link the host gave. Absent = not baked yet. */
export const soundboxSrcFormat = parsedFormat('soundbox-src', parsePlateSrc);

/** Model that voiced the block: written by the host when it bakes, never by hand. */
export const soundboxModelFormat = parsedFormat('soundbox-model', parsePlateModel);

/** Voice of the block. Absent = the first voice of the model for the language. */
export const soundboxVoiceFormat = parsedFormat('soundbox-voice', parsePlateVoice);

/** Language of the block: `ru`, `en-us`. Absent = the language of the interface. */
export const soundboxLangFormat = parsedFormat('soundbox-lang', parsePlateLang);

/** Fingerprint of the text, voice and model the sound was made from. */
export const soundboxHashFormat = parsedFormat('soundbox-hash', parseSoundboxHash);

/**
 * Width of a SoundBox, CSS px. Absent = full column.
 *
 * Delta: { insert: "
", attributes: { "soundbox-id": "s1", "soundbox-width": "320" } }
 */
export const soundboxWidthFormat: Format<string | number> = {
  name: 'soundbox-width',
  scope: 'block',

  validate(value: string | number): boolean {
    return isBlockBoxLength(value);
  },
};

/** Position of a SoundBox: `left` / `center` / `right`. Absent = in the line. */
export const soundboxFloatFormat: Format<string> = {
  name: 'soundbox-float',
  scope: 'block',

  validate(value: string): boolean {
    return isBlockBoxFloat(value);
  },
};
