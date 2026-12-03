/**
 * Built package in plain Node.js. Vitest provides `require`, so only a separate
 * process shows whether the ESM and CJS builds load jsdom and remark synchronously.
 * Runs after `pnpm build`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const esmEntry = resolve(__dirname, '../dist/index.js');
const cjsEntry = resolve(__dirname, '../dist/index.cjs');
const hasBuild = existsSync(esmEntry) && existsSync(cjsEntry);
const hasBuiltinModule =
  typeof (process as { getBuiltinModule?: unknown }).getBuiltinModule === 'function';

const PROBE = `
  console.log(JSON.stringify([
    f.htmlToDelta('<p><b>hi</b></p>').ops,
    f.markdownToDeltaSync('**hi**').ops,
  ]));
`;

const EXPECTED = [
  [{ insert: 'hi', attributes: { bold: true } }, { insert: '\n' }],
  [{ insert: 'hi', attributes: { bold: true } }, { insert: '\n' }],
];

function run(args: string[]): unknown {
  return JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));
}

describe.runIf(hasBuild && hasBuiltinModule)('dist in plain Node.js', () => {
  it('ESM build converts synchronously without preloading', () => {
    const url = pathToFileURL(esmEntry).href;
    const out = run(['--input-type=module', '-e', `import * as f from '${url}';${PROBE}`]);
    expect(out).toEqual(EXPECTED);
  });

  it('CJS build converts synchronously without preloading', () => {
    const path = JSON.stringify(cjsEntry);
    const out = run(['-e', `const f = require(${path});${PROBE}`]);
    expect(out).toEqual(EXPECTED);
  });
});
