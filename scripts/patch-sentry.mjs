// Re-applies the local fix for MCP `isError` tool spans to the installed Sentry SDK bundle
// (the same change proposed upstream in upstream/sentry-javascript/). Idempotent.
//   node scripts/patch-sentry.mjs            apply
//   node scripts/patch-sentry.mjs --revert   restore the original bundle
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';

const file = 'node_modules/@sentry/server-utils/build/esm-flat/index.js';
const backup = `${file}.orig`;
const MARK = 'LOCAL PATCH (tool-hospital): MCP isError';

if (process.argv.includes('--revert')) {
  if (existsSync(backup)) copyFileSync(backup, file);
  console.log('reverted');
  process.exit(0);
}

let s = readFileSync(file, 'utf8');
if (s.includes(MARK)) {
  console.log('already patched');
  process.exit(0);
}
const re = /(\t*)if \(output\?\.type === "tool-error"\) captureToolError\(span, data, output\.error\);\n\t*else if \(recordOutputs\) span\.setAttribute\(([A-Za-z_$0-9]+), stringify\(result\.output \?\? result\)\);/;
const m = s.match(re);
if (!m) {
  console.warn('[patch-sentry] anchor not found: the Sentry SDK version changed. AI SDK MCP tool errors will not be marked. See upstream/sentry-javascript/.');
  process.exit(0);
}
const [, ind, attr] = m;
const patched =
  `${ind}if (output?.type === "tool-error") captureToolError(span, data, output.error);\n` +
  `${ind}else {\n` +
  `${ind}\tif ([output, output?.type === "tool-result" ? output.output : void 0].some((o) => o?.isError === true && Array.isArray(o.content))) span.setStatus({ code: SPAN_STATUS_ERROR, message: "tool_error" }); // ${MARK}\n` +
  `${ind}\tif (recordOutputs) span.setAttribute(${attr}, stringify(result.output ?? result));\n` +
  `${ind}}`;
if (!existsSync(backup)) copyFileSync(file, backup);
writeFileSync(file, s.replace(re, patched));
console.log('patched');
