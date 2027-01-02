import { deepEqual, Delta, isInsert } from '@scrider/delta';
import type { ColumnLayout } from '../../schema/document-metadata';
import {
  COLUMN_SECTION_ATTR,
  isColumnSection,
  type ColumnSection,
} from '../../schema/formats/block/column-section';
import { columnSectionLines } from '../column-section-lines';

const sizes = [
  ['column-min-width', 'minWidthPx'],
  ['column-max-width', 'maxWidthPx'],
  ['column-gap', 'gapPx'],
] as const;

/** Decode the attributes on an SMD section opener. The caller supplies a fresh id if omitted. */
export function parseSmdColumnSection(
  attributes: Readonly<Record<string, string | undefined>>,
  createId: () => string,
): ColumnSection | null {
  const count = attributes['column-count'];
  if (!count || !/^\d+$/.test(count)) return null;
  const layout: ColumnLayout = { count: Number(count) };
  for (const [name, key] of sizes) {
    const raw = attributes[name];
    if (raw === undefined) continue;
    if (!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return null;
    layout[key] = Number(raw);
  }
  const weights = attributes['column-weights'];
  if (weights !== undefined) {
    if (!/^\d+(,\d+)*$/.test(weights)) return null;
    layout.weights = weights.split(',').map(Number);
  }
  const section = { id: attributes['column-id'] ?? createId(), layout };
  return isColumnSection(section) ? section : null;
}

/** Apply a parsed section to its body, without inserting any boundary lines. */
export function applyColumnSection(delta: Delta, section: ColumnSection): Delta {
  const result = new Delta();
  for (const { content, newline } of columnSectionLines(delta)) {
    for (const op of content) result.push(op);
    result.insert('\n', { ...newline, [COLUMN_SECTION_ATTR]: section });
  }
  return result;
}

/** Write a flat Delta as SMD sections, delegating the ordinary block syntax to the SMD writer. */
export function writeSmdColumnSections(delta: Delta, writeBody: (delta: Delta) => string): string {
  if (
    !delta.ops.some((op) => isInsert(op) && isColumnSection(op.attributes?.[COLUMN_SECTION_ATTR]))
  ) {
    return writeBody(delta);
  }
  const output: string[] = [];
  let run = new Delta();
  let section: ColumnSection | undefined;
  const flush = (): void => {
    if (run.ops.length === 0) return;
    const body = writeBody(run);
    if (!section) {
      output.push(body);
      return;
    }
    const attrs = [`column-count="${section.layout.count}"`, `column-id="${section.id}"`];
    for (const [name, key] of sizes) {
      const value = section.layout[key];
      if (value !== undefined) attrs.push(`${name}="${value}"`);
    }
    if (section.layout.weights) attrs.push(`column-weights="${section.layout.weights.join(',')}"`);
    // Use a longer fence than any directive inside the section.
    let longestFence = 2;
    for (const match of body.matchAll(/^[ \t]*(:{3,})/gm)) {
      longestFence = Math.max(longestFence, match[1]!.length);
    }
    const fence = ':'.repeat(longestFence + 1);
    output.push(`${fence} {${attrs.join(' ')}}\n${body}\n${fence}`);
  };
  for (const { content, newline } of columnSectionLines(delta)) {
    const value = newline?.[COLUMN_SECTION_ATTR];
    const next = isColumnSection(value) ? value : undefined;
    if (!deepEqual(next, section)) {
      flush();
      run = new Delta();
      section = next;
    }
    for (const op of content) run.push(op);
    if (newline) {
      const bodyAttrs = { ...newline };
      delete bodyAttrs[COLUMN_SECTION_ATTR];
      run.insert('\n', bodyAttrs);
    }
  }
  flush();
  return output.join('\n\n');
}
