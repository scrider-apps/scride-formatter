import type { Format } from '../../Format';
import { isBlockBoxFloat, isBlockBoxLength } from './block-box';
import { parsePlateLang, parsePlateModel, parsePlateSrc, parsePlateVoice } from './plate-values';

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
