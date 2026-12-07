#!/usr/bin/env node
/**
 * Assert that a consumer can write out every type the public API hands it, through
 * a package entry.
 *
 * A consumer that emits its own declarations writes the types it inferred from ours
 * as `import("<specifier>").Name`. A type declared in a module that no `exports`
 * entry re-exports comes out as a path into our `types/` directory, which a consumer
 * of that consumer cannot resolve (`exports` does not expose it); inside a
 * workspace the build fails with TS2742. Re-exporting an alias does not help: the
 * compiler names a type by the module that declares it. A type the public API uses
 * is therefore declared where an entry re-exports it whole.
 *
 * This runs the compiler's own declaration emit, as a consumer's build does. Inside
 * a project with the packed packages installed (verify-publish's consumer) it
 * writes a TypeScript file that infers, for every export of every entry, each
 * public member, each function's whole signature, each class's constructor
 * parameters and each exported union's members, and emits its declarations, once
 * as an ES module and once as CommonJS. It
 * fails on a declaration diagnostic, and on any emitted import of something other
 * than an entry. A type the public API reaches is either written inline, named
 * through an entry (and then inferred from as an export of its own), or named by a
 * path this rejects; so one level per export covers all of it.
 *
 * Usage: node scripts/check-public-types.mjs <consumer dir>
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SCOPE = '@runonflux';

const consumer = process.argv[2];
if (!consumer) {
  console.error('usage: node scripts/check-public-types.mjs <consumer dir>');
  process.exit(2);
}

/** @param {unknown} node */
const hasTypes = (node) => Boolean(node) && typeof node === 'object'
  && Object.entries(/** @type {object} */ (node)).some(([key, value]) => key === 'types' || hasTypes(value));

/** Every installed entry that ships declarations, as the specifier a consumer imports. */
const specifiers = readdirSync(join(consumer, 'node_modules', SCOPE)).flatMap((name) => {
  const manifest = JSON.parse(readFileSync(join(consumer, 'node_modules', SCOPE, name, 'package.json'), 'utf8'));
  return Object.entries(manifest.exports ?? {})
    .filter(([, value]) => hasTypes(value))
    .map(([subpath]) => `${SCOPE}/${name}${subpath === '.' ? '' : subpath.slice(1)}`);
});

const OPTIONS = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ES2022,
  strict: true,
  skipLibCheck: true,
  types: ['node'],
  typeRoots: [join(ROOT, 'node_modules', '@types')],
};

const HELPERS = `
declare function signatureOf<A extends unknown[], R>(f: (...args: A) => R): (...args: A) => R;
declare function constructorOf<A extends unknown[], R>(c: abstract new (...args: A) => R): (...args: A) => R;
declare function membersOf<T>(value: T): T extends unknown ? [T] : never;
`;

/** Read the entries' exports once, to know what each one offers. */
const importsFile = join(consumer, 'public-types-imports.ts');
writeFileSync(importsFile, specifiers.map((s, i) => `import * as m${i} from '${s}';\nexport { m${i} };\n`).join(''));
const reader = ts.createProgram([importsFile], { ...OPTIONS, noEmit: true });
const checker = reader.getTypeChecker();
const importsSource = /** @type {ts.SourceFile} */ (reader.getSourceFile(importsFile));

/** @param {ts.Symbol} member */
const isPublic = (member) => {
  const name = member.getName();
  if (name.startsWith('#') || name.startsWith('__#') || name === 'prototype') return false;
  return !member.declarations?.some((d) => ts.getCombinedModifierFlags(/** @type {ts.Declaration} */ (d))
    & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected));
};

/** Whether a type is declared in one of these packages; a library type is named, not opened. */
const isOurs = (/** @type {ts.Type} */ type) => {
  const symbol = type.aliasSymbol ?? type.getSymbol();
  return Boolean(symbol?.declarations?.some((d) => d.getSourceFile().fileName.includes(`/node_modules/${SCOPE}/`)));
};

/** @param {ts.Type} type */
const isCallable = (type) => type.getCallSignatures().length > 0;

/** @param {string} name */
const access = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`);

/**
 * Type arguments that instantiate a generic declaration for a probe: `unknown`
 * for a free parameter, `any` for a constrained one, which meets any constraint.
 * Read from the declaration, so an alias whose body is a generic instance takes none.
 * @param {ts.Symbol} symbol
 */
const typeArgumentsOf = (symbol) => {
  const declaration = symbol.declarations?.find((d) => ts.isTypeAliasDeclaration(d)
    || ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d));
  const parameters = declaration?.typeParameters ?? [];
  return parameters.length > 0
    ? `<${parameters.map((parameter) => (parameter.constraint ? 'any' : 'unknown')).join(', ')}>`
    : '';
};

/**
 * Whether a consumer can name a class's constructor: not when every one is private or protected.
 * @param {ts.Symbol} symbol
 */
const hasPublicConstructor = (symbol) => {
  const constructors = symbol.members?.get(ts.InternalSymbolName.Constructor)?.declarations ?? [];
  return !constructors.length
    || constructors.some((d) => !(ts.getCombinedModifierFlags(/** @type {ts.Declaration} */ (d)) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)));
};

/** Each probe: [name, expression or declaration lines, where it came from]. */
const lines = [];
/** @type {Map<string, string>} */
const origin = new Map();
let counter = 0;
/**
 * @param {string} expression
 * @param {string} where
 */
const probe = (expression, where) => {
  const name = `p${counter++}`;
  lines.push(`export const ${name} = ${expression};`);
  origin.set(name, where);
};
/**
 * Probe every public member of a value of `type`, reached by `base`.
 * @param {string} base
 * @param {ts.Type} type
 * @param {string} where
 */
const probeMembers = (base, type, where) => {
  if (!isOurs(type)) return;
  for (const member of checker.getPropertiesOfType(type)) {
    if (!isPublic(member) || member.getName().startsWith('__@')) continue;
    const memberType = checker.getTypeOfSymbolAtLocation(member, importsSource);
    const expression = `${base}${access(member.getName())}`;
    probe(isCallable(memberType) ? `signatureOf(${expression})` : expression, `${where}.${member.getName()}`);
  }
};

importsSource.statements.forEach((statement) => {
  if (!ts.isImportDeclaration(statement)) return;
  const moduleSymbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
  if (!moduleSymbol) {
    console.error(`${/** @type {ts.StringLiteral} */ (statement.moduleSpecifier).text} does not resolve from ${consumer}`);
    process.exit(2);
  }
  const ns = `m${specifiers.indexOf(/** @type {ts.StringLiteral} */ (statement.moduleSpecifier).text)}`;
  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    let symbol = exported;
    while (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const name = exported.getName();
    const where = `${/** @type {ts.StringLiteral} */ (statement.moduleSpecifier).text}#${name}`;
    const ref = `${ns}${access(name)}`;
    if (symbol.flags & ts.SymbolFlags.Class) {
      const staticType = checker.getTypeOfSymbol(symbol);
      if (staticType.getConstructSignatures().length > 0 && hasPublicConstructor(symbol)) {
        probe(`constructorOf(${ref})`, `${where}.constructor`);
      }
      probeMembers(ref, staticType, where);
      const instance = `i${counter++}`;
      lines.push(`declare const ${instance}: ${ns}.${name}${typeArgumentsOf(symbol)};`);
      probeMembers(instance, checker.getDeclaredTypeOfSymbol(symbol), `${where}.prototype`);
    } else if (symbol.flags & ts.SymbolFlags.Function) {
      probe(`signatureOf(${ref})`, where);
    } else if (symbol.flags & ts.SymbolFlags.Variable) {
      const type = checker.getTypeOfSymbol(symbol);
      if (isCallable(type)) probe(`signatureOf(${ref})`, where);
      else {
        probe(ref, where);
        probeMembers(ref, type, where);
      }
    } else if (symbol.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface)) {
      const value = `t${counter++}`;
      lines.push(`declare const ${value}: ${ns}.${name}${typeArgumentsOf(symbol)};`);
      const type = checker.getDeclaredTypeOfSymbol(symbol);
      probe(`membersOf(${value})`, where);
      if (isCallable(type)) probe(`signatureOf(${value})`, where);
      if (!(type.flags & ts.TypeFlags.Union)) probeMembers(value, type, where);
    }
  }
});

// Each probe is compiled as an ES module and as CommonJS, the two ways a consumer's
// file can load these packages; each names a type through an entry differently.
const probeSource = [
  ...specifiers.map((s, i) => `import * as m${i} from '${s}';`),
  HELPERS,
  ...lines,
].join('\n');
const probeFiles = ['mts', 'cts'].map((extension) => {
  const file = join(consumer, `public-types-check.${extension}`);
  writeFileSync(file, probeSource);
  return file;
});

const outDir = join(consumer, 'public-types-out');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir);
const program = ts.createProgram(probeFiles, {
  ...OPTIONS, declaration: true, emitDeclarationOnly: true, outDir,
});
/** @param {string} fileName */
const formOf = (fileName) => (fileName.endsWith('cts') ? 'CommonJS' : 'ES module');
const problems = [];
const describe = (/** @type {ts.Diagnostic} */ d) => {
  const text = ts.flattenDiagnosticMessageText(d.messageText, ' ');
  if (!d.file || d.start === undefined) return text;
  const { line } = d.file.getLineAndCharacterOfPosition(d.start);
  const probeName = d.file.getFullText().split('\n')[line].match(/^export const (p\d+)/)?.[1];
  return `${formOf(d.file.fileName)}: ${probeName ? origin.get(probeName) : `line ${line + 1}`}: ${text}`;
};
for (const d of [...program.getSemanticDiagnostics(), ...program.getDeclarationDiagnostics()]) {
  problems.push(describe(d));
}
program.emit(undefined, (fileName, text) => {
  let name;
  for (const line of text.split('\n')) {
    name = line.match(/^export declare const (p\d+)/)?.[1] ?? name;
    for (const [, specifier, typeName] of line.matchAll(/import\("([^"]+)"[^)]*\)\.([\w$.]+)/g)) {
      if (!specifiers.includes(specifier)) {
        problems.push(`${formOf(fileName)}: ${name ? origin.get(name) : 'declaration'}: ${typeName} is written as import("${specifier}")`);
      }
    }
  }
});

const unique = [...new Set(problems)];
if (unique.length > 0) {
  console.error(`${unique.length} type(s) a consumer cannot write out through an entry:`);
  for (const problem of unique) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`a consumer, as an ES module and as CommonJS, writes out every type the public API of ${specifiers.join(', ')} hands it, through an entry (${counter} probes)`);
