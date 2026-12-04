#!/usr/bin/env node
/**
 * Assert that the declarations a package ships give its consumers no `any`.
 *
 * The declarations are generated from JSDoc. `tsc --checkJs --strict` refuses an
 * implicit `any`, but an explicit one (`{*}`, `{Object}`, `{any}`, `{Array}`) and
 * one inferred from an untyped expression both pass it, and either reaches a
 * TypeScript consumer as a value nothing is checked against. This reads what is
 * actually shipped: every `.d.ts` under each named package's `types/`.
 *
 * A declaration fails when its type contains `any` or the bare `Function` type, or
 * hands a consumer a bare `unknown`: a return, property or variable typed
 * `unknown` (or a union with it), which is what an untyped getter leaves. A
 * parameter of type `unknown` accepts a value of any shape, and a type argument or
 * index signature of `unknown` (`Record<string, unknown>`) describes a container
 * of arbitrary values; both pass. One whose value really is arbitrary is named in
 * ALLOWED with the reason, and its JSDoc says so too.
 *
 * Run after `npm run build:types`.
 *
 * Usage: node scripts/check-declarations.mjs <package dir under packages/>...
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');

/**
 * Declarations whose loose type is the truth, keyed `<file under packages/>#<declaration
 * path>` → reason. The declaration path is the chain of named declarations enclosing
 * the type, joined with `.`; an entry naming a declaration covers everything in it.
 */
const ALLOWED = new Map([
  ...['validateContentManifest.manifest', 'assertValidContentManifest.manifest'].map((at) => [
    `spec/types/src/contentManifest.d.ts#${at}`,
    'judges an untrusted value of any shape; for a caller `any` and `unknown` admit the same arguments',
  ]),
  ['spec/types/src/ownerGenerationRecord.d.ts#generationRecordWellFormed.record',
    'judges an untrusted value of any shape; for a caller `any` and `unknown` admit the same arguments'],
  ['spec/types/src/types.d.ts#ComponentResources', 'describes input of any version, whose reader checks each field'],
  ['spec/types/src/types.d.ts#PortedComponent', 'describes input of any version, whose reader checks each field'],
  ['spec/types/src/deepMerge.d.ts#deepMerge', 'merges two values of any shape'],
  ['spec/types/src/types.d.ts#ErrorEntryInput.value', 'the value a thrower names, normalised before it reaches a caller'],
  ['spec/types/src/inputGuards.d.ts#DocumentNode.value', 'holds a value of any shape by nature'],
  ['spec/types/src/errorPath.d.ts#resolvePointer.value', 'holds a value of any shape by nature'],
  ['spec-backend/types/src/provider/query.d.ts#valueAt',
    "reads a record's field by path; the field holds whatever the record's writer stored there"],
  ['spec-backend/types/src/decision/types.d.ts#DecideNameResult.blocked.error',
    'whatever a rule or chain callback threw: a thrown value of any shape'],
  ...['LegacySpecFields._hash', 'LegacySpecFields._height', 'FluxAppSpecV8Fields.datacenter',
    'FluxAppSpecV8Fields._enterpriseSentinel'].map((at) => [
    `spec-backend/types/src/spec/types.d.ts#${at}`,
    'a v1-v8 spec stores the value as its document carries it, which the door does not parse',
  ]),
]);

/** @param {string} dir */
async function* declarationFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* declarationFiles(path);
    else if (entry.name.endsWith('.d.ts')) yield path;
  }
}

/** @param {ts.Node} node */
const nameOf = (node) => {
  const { name } = /** @type {{name?: ts.Node}} */ (node);
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name)) return name.text;
  return name.getText();
};

/**
 * Whether a type node sits in a parameter, or in a type parameter's constraint or
 * default: what a caller supplies rather than what it receives.
 * @param {ts.Node} node
 */
const suppliedByCaller = (node) => {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isParameter(at) || ts.isTypeParameterDeclaration(at)) return true;
  }
  return false;
};

/**
 * Whether an `unknown` is a container's element: a type argument, an index
 * signature's value, or an array's element.
 * @param {ts.Node} node
 */
const containedValue = (node) => {
  let at = node.parent;
  while (at && (ts.isUnionTypeNode(at) || ts.isParenthesizedTypeNode(at))) at = at.parent;
  if (!at) return false;
  if (ts.isArrayTypeNode(at) || ts.isIndexSignatureDeclaration(at)) return true;
  if (ts.isTypeReferenceNode(at) || ts.isExpressionWithTypeArguments(at) || ts.isImportTypeNode(at)) {
    return Boolean(at.typeArguments?.some((arg) => arg.pos <= node.pos && node.end <= arg.end));
  }
  return false;
};

/** @param {ts.Node} node */
const declarationPath = (node) => {
  const names = [];
  for (let at = node.parent; at; at = at.parent) {
    const name = nameOf(at);
    if (name !== null) names.unshift(name);
  }
  return names.join('.') || '(module)';
};

const packages = process.argv.slice(2);
if (packages.length === 0) {
  console.error('usage: node scripts/check-declarations.mjs <package dir>...');
  process.exit(2);
}

const failures = [];
const allowedSeen = new Set();
for (const pkg of packages) {
  const typesDir = join(ROOT, 'packages', pkg, 'types');
  for await (const file of declarationFiles(typesDir)) {
    const text = await readFile(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const rel = relative(join(ROOT, 'packages'), file);
    /** @param {ts.Node} node */
    const visit = (node) => {
      const loose = node.kind === ts.SyntaxKind.AnyKeyword
        || (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)
          && node.typeName.text === 'Function' && !node.typeArguments)
        || (node.kind === ts.SyntaxKind.UnknownKeyword && !suppliedByCaller(node) && !containedValue(node));
      if (loose) {
        const path = declarationPath(node).split('.');
        const key = path.map((_, i) => `${rel}#${path.slice(0, i + 1).join('.')}`).find((k) => ALLOWED.has(k));
        if (key) allowedSeen.add(key);
        else {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          failures.push(`${rel}:${line + 1} ${node.getText()} in ${declarationPath(node)}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

for (const key of ALLOWED.keys()) {
  const pkg = key.split('/')[0];
  if (packages.includes(pkg) && !allowedSeen.has(key)) {
    failures.push(`${key} is allowed but carries no any: remove it from ALLOWED`);
  }
}

if (failures.length > 0) {
  console.error(`${failures.length} loose type(s) in shipped declarations:`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`declarations of ${packages.join(', ')}: no any, no unknown handed out`);
