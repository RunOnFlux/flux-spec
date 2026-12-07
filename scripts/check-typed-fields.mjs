#!/usr/bin/env node
/**
 * Assert that every class field declares its type.
 *
 * A field without a JSDoc `@type` takes the type of whatever is first assigned to
 * it. That is not an implicit `any`, so `tsc --strict` accepts it, and the class's
 * contract is then whatever the assignment happened to produce: a `string` where
 * the field holds one of a few values, `{}` (anything but null) where it holds an
 * empty record. Declaring it states the contract, and the assignment is checked
 * against it.
 *
 * Usage: node scripts/check-typed-fields.mjs <package dir under packages/>...
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');

/** @param {string} dir @returns {string[]} */
const sources = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return path.endsWith('.js') ? [path] : [];
});

const packages = process.argv.slice(2);
if (packages.length === 0) {
  console.error('usage: node scripts/check-typed-fields.mjs <package dir>...');
  process.exit(2);
}

const untyped = [];
for (const pkg of packages) {
  for (const file of sources(join(ROOT, 'packages', pkg, 'src'))) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    /** @param {ts.Node} node */
    const visit = (node) => {
      if (ts.isPropertyDeclaration(node) && !ts.getJSDocType(node)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        untyped.push(`${relative(ROOT, file)}:${line + 1} ${node.name.getText()}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

if (untyped.length > 0) {
  console.error(`${untyped.length} class field(s) declare no type:`);
  for (const field of untyped) console.error(`  ${field}`);
  process.exit(1);
}
console.log(`every class field in ${packages.join(', ')} declares its type`);
