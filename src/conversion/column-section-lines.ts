import {
  isInsert,
  isTextInsert,
  type AttributeMap,
  type Delta,
  type InsertOp,
} from '@scrider/delta';

/** Walk actual newline positions, including multiple lines in a single text op. */
export function* columnSectionLines(delta: Delta): Generator<{
  content: InsertOp[];
  start: number;
  end: number;
  newline: AttributeMap | null;
}> {
  let content: InsertOp[] = [];
  let start = 0;
  let offset = 0;
  for (const op of delta.ops) {
    if (!isInsert(op)) continue;
    if (!isTextInsert(op)) {
      content.push(op);
      offset++;
      continue;
    }
    let from = 0;
    for (let at = op.insert.indexOf('\n'); at !== -1; at = op.insert.indexOf('\n', from)) {
      if (at > from) content.push({ ...op, insert: op.insert.slice(from, at) });
      const end = offset + at + 1;
      yield { content, start, end, newline: op.attributes ?? {} };
      content = [];
      start = end;
      from = at + 1;
    }
    if (from < op.insert.length) content.push({ ...op, insert: op.insert.slice(from) });
    offset += op.insert.length;
  }
  if (content.length) yield { content, start, end: offset, newline: null };
}
