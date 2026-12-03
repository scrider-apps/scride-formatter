/**
 * Synchronous `require` for optional Node.js peers (jsdom, remark).
 *
 * The CJS build has a real `require`. In the ESM build the bundler replaces a bare
 * `require` with a shim that throws, so one is created from `import.meta.url`.
 * `node:module` is reached through `process.getBuiltinModule` (Node.js 20.16+)
 * rather than a static import, which would break browser bundles.
 */

export type NodeRequire = ((id: string) => unknown) & { resolve(id: string): string };

interface NodeModuleBuiltin {
  createRequire(url: string): NodeRequire;
}

interface NodeProcessLike {
  getBuiltinModule?: (id: string) => unknown;
}

let cachedRequire: NodeRequire | null | undefined;

/** `require` usable from this module, or `null` in browsers and older Node.js. */
export function getNodeRequire(): NodeRequire | null {
  if (cachedRequire === undefined) cachedRequire = createNodeRequire();
  return cachedRequire;
}

function createNodeRequire(): NodeRequire | null {
  if (typeof require === 'function' && typeof require.resolve === 'function') {
    return require as NodeRequire;
  }
  const proc = (globalThis as { process?: NodeProcessLike }).process;
  const builtin = proc?.getBuiltinModule?.('module') as NodeModuleBuiltin | undefined;
  if (!builtin?.createRequire) return null;
  try {
    return builtin.createRequire(import.meta.url);
  } catch {
    return null;
  }
}
