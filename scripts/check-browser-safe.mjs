#!/usr/bin/env node
/**
 * Assert that the packages a browser imports use nothing that exists only in Node.
 *
 * `@runonflux/flux-spec` and `@runonflux/flux-spec-crypto` are bundled into the
 * frontend. A Node-only reference inside them loads fine under every unit suite,
 * which runs in Node, and fails in a browser only when the line runs: an import of
 * `node:fs` breaks the bundle, a call reaching `Buffer.from` throws
 * `ReferenceError` at a user. Nothing else in the repository sees either.
 *
 * Every source file of those packages is parsed, so a word in a comment or a string
 * is never mistaken for code. A file fails when it:
 *
 *   - imports, re-exports or dynamically imports `node:*` or a Node built-in;
 *   - references a Node-only global (`Buffer`, `process`, `require`, ...) that the
 *     file does not declare itself, directly or as a property of `globalThis`.
 *
 * A file that is Node-only by nature is named in NODE_ONLY with the reason.
 *
 * Usage: node scripts/check-browser-safe.mjs
 */

import { readdir, readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { ancestor } from 'acorn-walk';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');

/** The packages a browser imports, by directory under packages/. */
const BROWSER_PACKAGES = ['spec', 'spec-crypto'];

/** Source files, repository-relative, that run only in Node: path → reason. */
const NODE_ONLY = new Map();

const NODE_GLOBALS = new Set([
  'Buffer', 'process', 'require', 'module', 'exports', '__dirname', '__filename',
  'global', 'setImmediate', 'clearImmediate',
]);

const BUILTINS = new Set(builtinModules);

const isNodeModule = (source) => typeof source === 'string'
  && (source.startsWith('node:') || BUILTINS.has(source) || BUILTINS.has(source.split('/')[0]));

async function sourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(entries.map((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(m?js)$/.test(entry.name) ? [path] : [];
  }));
  return files.flat();
}

/** Every name the file binds anywhere: a local of that name is not the Node global. */
function declaredNames(ast) {
  const names = new Set();
  const addPattern = (node) => {
    if (!node) return;
    if (node.type === 'Identifier') names.add(node.name);
    else if (node.type === 'ObjectPattern') node.properties.forEach((p) => addPattern(p.type === 'RestElement' ? p.argument : p.value));
    else if (node.type === 'ArrayPattern') node.elements.forEach(addPattern);
    else if (node.type === 'RestElement') addPattern(node.argument);
    else if (node.type === 'AssignmentPattern') addPattern(node.left);
  };
  ancestor(ast, {
    VariableDeclarator(node) { addPattern(node.id); },
    Function(node) { if (node.id) names.add(node.id.name); node.params.forEach(addPattern); },
    Class(node) { if (node.id) names.add(node.id.name); },
    CatchClause(node) { addPattern(node.param); },
    ImportSpecifier(node) { names.add(node.local.name); },
    ImportDefaultSpecifier(node) { names.add(node.local.name); },
    ImportNamespaceSpecifier(node) { names.add(node.local.name); },
  });
  return names;
}

function violations(source) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const declared = declaredNames(ast);
  const found = [];
  const at = (node, what) => found.push(`${node.loc.start.line}:${node.loc.start.column + 1} ${what}`);
  const moduleSource = (node) => {
    if (node.source && isNodeModule(node.source.value)) at(node, `imports Node module "${node.source.value}"`);
  };

  ancestor(ast, {
    ImportDeclaration: moduleSource,
    ExportNamedDeclaration: moduleSource,
    ExportAllDeclaration: moduleSource,
    ImportExpression(node) {
      if (node.source.type === 'Literal' && isNodeModule(node.source.value)) {
        at(node, `imports Node module "${node.source.value}"`);
      }
    },
    // acorn-walk reaches an Identifier here only in a reference position: never as a
    // declaration, a non-computed property or key, or a label.
    Identifier(node) {
      if (NODE_GLOBALS.has(node.name) && !declared.has(node.name)) at(node, `references Node global "${node.name}"`);
    },
    MemberExpression(node) {
      if (node.object.type === 'Identifier' && node.object.name === 'globalThis'
        && !node.computed && NODE_GLOBALS.has(node.property.name)) {
        at(node, `references Node global "globalThis.${node.property.name}"`);
      }
    },
  });
  return found;
}

let failed = 0;
let checked = 0;
for (const pkg of BROWSER_PACKAGES) {
  for (const file of await sourceFiles(join(ROOT, 'packages', pkg, 'src'))) {
    const rel = relative(ROOT, file);
    if (NODE_ONLY.has(rel)) continue;
    checked += 1;
    for (const v of violations(await readFile(file, 'utf8'))) {
      console.log(`  FAIL ${rel}:${v}`);
      failed += 1;
    }
  }
}

if (failed) {
  console.log(`\n${failed} Node-only reference(s) in browser-imported packages`);
  process.exit(1);
}
console.log(`  ok   ${checked} source files in ${BROWSER_PACKAGES.join(', ')} use nothing Node-only`);
