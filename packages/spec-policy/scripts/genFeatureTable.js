import { FEATURE_REGISTRY } from '../src/features/registry.js';

/**
 * Regenerate the canonical feature-reference table from the feature registry, so
 * a doc's tag / bit / kind / gating claims can't drift from the source. Prints the
 * markdown table to stdout; paste it between the GENERATED feature-table markers
 * in the doc.
 *
 *   npm run gen:feature-table -w packages/spec-policy
 */

function gatingCell(entry) {
  if (entry.parent) {
    return `child of \`${entry.parent}\``;
  }
  if (Array.isArray(entry.requiresAny)) {
    const hosts = entry.requiresAny.map((h) => `\`${h}\``).join(' or ');
    return `requires ${hosts}`;
  }
  return '—';
}

const header = '| Feature | Group | Fee tag | Kind | Gate bit | Gating | Forces encryption |';
const divider = '|---|---|---|---|---|---|---|';

const rows = FEATURE_REGISTRY.map((e) => {
  const tag = `\`${e.feeTagName}\` (${e.feeTag})`;
  const bit = e.featureBit == null ? 'ungated' : String(e.featureBit);
  const forces = e.forcesEncryption === true ? 'yes' : '—';
  const row = `| \`${e.key}\` | ${e.group} | ${tag} | ${e.feeKind} | ${bit} | ${gatingCell(e)} | ${forces} |`;
  return row;
});

const table = [header, divider, ...rows].join('\n');
process.stdout.write(`${table}\n`);
