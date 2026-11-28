/**
 * Values of the plate keys that are not a box: language, speech model, voice
 * and the sound of a cue. The schema validates with them and HTML is written
 * and read back with them, so a value the schema drops is never painted.
 */

/** BCP 47 subset, lower case: `ru`, `en-us`, `zh-hant-tw`. */
export function parsePlateLang(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toLowerCase();
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/.test(code) ? code : null;
}

/** Speech model id, such as `yandex/yandex-tts`. `auto` is no model: the plate uses Auto. */
export function parsePlateModel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id.toLowerCase() === 'auto') return null;
  return /^[\w./:@+-]{1,120}$/.test(id) ? id : null;
}

/** Voice id, such as `marina`. `auto` is not an id. */
export function parsePlateVoice(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (!id || id.toLowerCase() === 'auto') return null;
  return /^[\w.-]{1,64}$/.test(id) ? id : null;
}

const MAX_SRC_LENGTH = 2048;

/** Sound of a cue: a link the host gave. No whitespace or control characters. */
export function parsePlateSrc(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const src = value.trim();
  if (src.length === 0 || src.length > MAX_SRC_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  return /[\s\u0000-\u001f\u007f]/.test(src) ? null : src;
}

const MAX_HASH_LENGTH = 64;

/** Fingerprint of the text, voice and model a SoundBox sound was made from: letters, digits, `_`, `-`. */
export function parseSoundboxHash(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hash = value.trim();
  if (hash.length === 0 || hash.length > MAX_HASH_LENGTH) return null;
  return /^[A-Za-z0-9_-]+$/.test(hash) ? hash : null;
}
