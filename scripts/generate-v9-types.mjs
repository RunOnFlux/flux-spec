#!/usr/bin/env node
/**
 * Generate the v9 types from the v9 JSON schemas into packages/spec/src/v9Types.js.
 *
 * The schemas are the one definition of a v9 document; this writes the TypeScript type
 * each part describes, as plain named JSDoc typedefs, so a consumer reads ready types and
 * nothing is derived where they compile. Each schema is read through
 * scripts/v9-types/adapter.d.ts (what a type can state of it) with TypeBox's `XStatic`.
 *
 * The canonical schema gives the `Data` names (a document as stored, every default in
 * place), the submission schema the `Wire` names (a document as submitted). A part both
 * describe identically has one name, its `Data` name. A definition that is only a string,
 * a number, a boolean or a list is written in place; one that states only rules is no type.
 *
 * Usage: node scripts/generate-v9-types.mjs [--check]
 *   --check  exit 1 when the committed file differs from what the schemas give
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SCHEMAS = join(ROOT, 'packages/spec/schemas/v9');
const OUT = join(ROOT, 'packages/spec/src/v9Types.js');
const WORK = join(ROOT, 'node_modules/.cache/generate-v9-types');

/** Each schema, and the name its root and its parts take. */
const FAMILIES = [
  { schema: 'canonical', root: 'V9Document', suffix: 'Data' },
  { schema: 'submission', root: 'V9Submission', suffix: 'Wire' },
];

/**
 * The parts named, by definition or by path into the schema, and their names as
 * [canonical, submission]. A path that ends in a `oneOf` branch names that branch.
 */
const NAMES = [
  { def: 'component', names: ['AppComponentV9Data', 'AppComponentV9Wire'] },
  { def: 'persistentStorage', names: ['PersistentStorageData', 'PersistentStorageWire'] },
  { def: 'mount', names: ['MountData', 'MountWire'] },
  { def: 'crossComponentMount', names: ['CrossComponentMountData', 'CrossComponentMountWire'] },
  { def: 'portEntry', names: ['PortData', 'PortWire'] },
  { def: 'meshPortEntry', names: ['MeshPortData', 'MeshPortWire'] },
  { def: 'loadBalancingEntry', names: ['LoadBalancingEntryData', 'LoadBalancingEntryWire'] },
  { def: 'haproxyHttp', names: ['HAProxyHttpEntry', 'HAProxyHttpWire'] },
  { def: 'haproxyTcp', names: ['HAProxyTcpEntry', 'HAProxyTcpWire'] },
  { def: 'powerdnsDns', names: ['PowerDnsEntry', 'PowerDnsWire'] },
  { def: 'dependencyEdge', names: ['DependencyEdge', 'DependencyEdgeWire'] },
  { def: 'geoEntry', names: ['GeoEntry', 'GeoEntryWire'] },
  { def: ['telemetryDatadog', 'telemetryDatadogSubmission'], names: ['DatadogEntry', 'DatadogWire'] },
  { def: ['telemetryOtlp', 'telemetryOtlpSubmission'], names: ['OtlpEntry', 'OtlpWire'] },
  { path: ['properties', 'network'], names: ['V9Network', 'V9NetworkWire'] },
  { path: ['properties', 'placement'], names: ['PlacementData', 'PlacementWire'] },
  { path: ['properties', 'assignment', 'oneOf', 1], names: ['AssignmentData', 'AssignmentWire'] },
  { path: ['properties', 'contacts'], names: ['V9Contacts', 'V9ContactsWire'] },
  { path: ['properties', 'marketplace', 'oneOf', 1], names: ['V9Marketplace', 'V9MarketplaceWire'] },
  { path: ['properties', 'content', 'oneOf', 1], names: ['V9Content', 'V9ContentWire'] },
  { path: ['properties', 'grants', 'oneOf', 1], names: ['V9Grants', 'V9GrantsWire'] },
  { path: ['properties', 'activation'], names: ['V9Activation', 'V9ActivationWire'] },
  { path: ['$defs', 'component', 'properties', 'livenessProbe', 'oneOf', 1], names: ['LivenessProbeData', 'LivenessProbeWire'] },
  { path: ['$defs', 'component', 'properties', 'preStop', 'oneOf', 1], names: ['PreStopHookData', 'PreStopHookWire'] },
  { path: ['$defs', 'component', 'properties', 'shutdown', 'oneOf', 1], names: ['ShutdownData', 'ShutdownWire'] },
  { path: ['$defs', 'component', 'properties', 'replicaOverrides', 'additionalProperties'], names: ['ReplicaOverrideData', 'ReplicaOverrideWire'] },
];

/** The keywords that give a definition a shape; one with none states only rules. */
const SHAPE_KEYWORDS = ['type', 'properties', 'items', 'enum', 'const', 'anyOf', 'oneOf', 'allOf', 'additionalProperties', '$ref'];
/** A definition of one of these types is written in place rather than named. */
const INLINE_TYPES = ['string', 'number', 'integer', 'boolean', 'array'];

/**
 * @param {Record<string, any>} schema
 * @param {readonly (string|number)[]} path
 */
const at = (schema, path) => path.reduce((node, key) => node[key], schema);

/**
 * A copy of the schema for reading types: each named path lifted into `$defs` and
 * referenced; a reference to a definition that states only rules dropped; a reference
 * to a definition written in place replaced by its content.
 * @param {Record<string, any>} schema
 * @param {string} family - the schema's name
 * @returns {{schema: Record<string, any>, named: Map<string, string>}} the copy, and each definition named → its index in NAMES
 */
function typingCopy(schema, family) {
  const copy = structuredClone(schema);
  /** @type {Map<string, number>} */
  const named = new Map();
  NAMES.forEach((entry, i) => {
    if (entry.def) {
      const def = (Array.isArray(entry.def) ? entry.def : [entry.def]).find((name) => name in copy.$defs);
      if (!def) throw new Error(`${family}: no definition ${entry.def}`);
      named.set(def, i);
      return;
    }
    const id = `__named${i}`;
    const parent = at(copy, entry.path.slice(0, -1));
    const key = entry.path.at(-1);
    copy.$defs[id] = parent[key];
    parent[key] = { $ref: `#/$defs/${id}` };
    named.set(id, i);
  });
  const ruleOnly = Object.keys(copy.$defs).filter((d) => !SHAPE_KEYWORDS.some((k) => k in copy.$defs[d]));
  const scalar = Object.keys(copy.$defs).filter((d) => !named.has(d) && !ruleOnly.includes(d)
    && INLINE_TYPES.includes(copy.$defs[d].type) && !('properties' in copy.$defs[d]));
  const unnamed = Object.keys(copy.$defs).filter((d) => !named.has(d) && !ruleOnly.includes(d) && !scalar.includes(d));
  if (unnamed.length) throw new Error(`${family}: definitions with a shape and no name: ${unnamed.join(', ')}`);
  /** @param {any} node @returns {any} */
  const rewrite = (node) => {
    if (Array.isArray(node)) return node.map(rewrite);
    if (!node || typeof node !== 'object') return node;
    let out = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, rewrite(v)]));
    const target = typeof out.$ref === 'string' ? out.$ref.replace('#/$defs/', '') : null;
    if (target && ruleOnly.includes(target)) {
      const { $ref, ...rest } = out;
      out = rest;
    } else if (target && scalar.includes(target)) {
      const { $ref, ...rest } = out;
      out = { ...rewrite(copy.$defs[target]), ...rest };
    }
    return out;
  };
  const result = rewrite(copy);
  for (const d of [...ruleOnly, ...scalar]) delete result.$defs[d];
  return { schema: result, named: new Map([...named].map(([d, i]) => [d, String(i)])) };
}

/**
 * The type of each named part of one schema, as TypeScript type text with every
 * reference written as a placeholder naming its part.
 * @param {{schema: string, root: string, suffix: string}} family
 * @returns {Promise<Map<string, string>>} part key (the root, or a NAMES index) → type text
 */
async function typesOf(family) {
  const { default: schema } = await import(pathToFileURL(join(SCHEMAS, `${family.schema}.schema.js`)).href);
  const { schema: copy, named } = typingCopy(schema, family.schema);
  mkdirSync(WORK, { recursive: true });
  const schemaFile = join(WORK, `${family.schema}.ts`);
  const entryFile = join(WORK, `${family.schema}-entry.ts`);
  writeFileSync(schemaFile, `export const schema = ${JSON.stringify(copy)} as const;\n`);
  let entry = `import type { V9Type } from '../../../scripts/v9-types/adapter.js';\nimport type { schema } from './${family.schema}.js';\n`;
  entry += 'export declare const root: V9Type<Omit<typeof schema, \'$defs\'>>;\n';
  for (const [def, key] of named) entry += `export declare const part${key}: V9Type<typeof schema.$defs.${def}>;\n`;
  writeFileSync(entryFile, entry);
  const program = ts.createProgram([entryFile], {
    strict: true, exactOptionalPropertyTypes: true, noEmit: true, skipLibCheck: true,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) {
    throw new Error(diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('\n'));
  }
  const checker = program.getTypeChecker();
  const printer = ts.createPrinter({ removeComments: true });
  const source = /** @type {ts.SourceFile} */ (program.getSourceFile(entryFile));
  const flags = ts.NodeBuilderFlags.NoTruncation | ts.NodeBuilderFlags.InTypeAlias | ts.NodeBuilderFlags.MultilineObjectLiterals;
  /** @type {Map<string, string>} */
  const types = new Map();
  ts.forEachChild(source, (node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const decl of node.declarationList.declarations) {
      const typeNode = checker.typeToTypeNode(checker.getTypeAtLocation(decl), undefined, flags);
      if (!typeNode) throw new Error(`${family.schema}: no type for ${decl.name.getText()}`);
      const name = decl.name.getText();
      types.set(name === 'root' ? 'root' : name.replace('part', ''), printer.printNode(ts.EmitHint.Unspecified, typeNode, source));
    }
  });
  return new Map([...types].map(([key, text]) => [key, text.replace(/"\$ref:([A-Za-z0-9_]+)"/g, (_, d) => `\u0000${named.get(d)}\u0000`)]));
}

/** @returns {Promise<string>} the generated module */
async function generate() {
  const [canonical, submission] = await Promise.all(FAMILIES.map(typesOf));
  /** @type {Array<{family: number, key: string, text: string}>} */
  const parts = [];
  const nameOf = (/** @type {number} */ family, /** @type {string} */ key) => (key === 'root'
    ? FAMILIES[family]?.root
    : NAMES[Number(key)]?.names[family]);
  const resolve = (/** @type {number} */ family, /** @type {string} */ text) => text.replace(/\u0000(\d+)\u0000/g, (_, k) => `${shared(Number(k), family)}`);
  // A part both schemas describe identically is written once, under its canonical name.
  const shared = (/** @type {number} */ k, /** @type {number} */ family) => {
    const same = canonical.get(String(k)) !== undefined
      && resolve(0, /** @type {string} */ (canonical.get(String(k)))) === resolve(1, /** @type {string} */ (submission.get(String(k))));
    return same ? NAMES[k]?.names[0] : NAMES[k]?.names[family];
  };
  for (const [family, types] of [canonical, submission].entries()) {
    for (const [key, text] of types) {
      if (family === 1 && key !== 'root' && shared(Number(key), 1) === NAMES[Number(key)]?.names[0]) continue;
      parts.push({ family, key, text: resolve(family, text) });
    }
  }
  const order = (/** @type {{family: number, key: string}} */ p) => (p.key === 'root' ? -1 : Number(p.key));
  parts.sort((a, b) => a.family - b.family || order(a) - order(b));
  let out = '// Generated from packages/spec/schemas/v9 by scripts/generate-v9-types.mjs. Do not edit:\n'
    + '// change the schema and run `npm run generate:v9-types`.\n\n';
  for (const part of parts) {
    const name = nameOf(part.family, part.key);
    const source = part.key === 'root' ? `the v9 ${FAMILIES[part.family]?.schema} schema` : `\`${NAMES[Number(part.key)]?.def ?? NAMES[Number(part.key)]?.path?.join('.')}\` in the v9 ${FAMILIES[part.family]?.schema} schema`;
    const body = part.text.split('\n').map((line, i) => (i === 0 ? line : ` * ${line}`)).join('\n');
    out += `/**\n * What ${source} describes.\n * @typedef {${body}} ${name}\n */\n\n`;
  }
  return `${out}export {};\n`;
}

const generated = await generate();
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== generated) {
    console.error('packages/spec/src/v9Types.js is not what the v9 schemas give: run `npm run generate:v9-types`');
    process.exit(1);
  }
  console.log('packages/spec/src/v9Types.js is what the v9 schemas give');
} else {
  writeFileSync(OUT, generated);
  console.log(`wrote packages/spec/src/v9Types.js (${generated.split('\n').length} lines)`);
}
