#!/usr/bin/env node

import { CliError } from './errors.js';
import { Writer, red, dim } from './output.js';
import { buildProgram } from './program.mjs';

const writer = new Writer();
const program = buildProgram(writer);

// ── Entry ────────────────────────────────────────────────────────────────────

// The one place that decides how a failure reaches the operator and what the process
// returns. Handlers throw; nothing below them touches an exit code or a stream.
//
// A CliError is a failure the operator can act on, so it prints as a message. Anything
// else escaping a handler is a defect in this tool, and printing it as a plain message
// would hide that — those keep their stack, because someone needs to read it.
try {
  await program.parseAsync(process.argv);
} catch (error) {
  if (error instanceof CliError) {
    if (!error.quiet) {
      writer.err(red(error.prefix ? `Error: ${error.message}` : error.message));
      if (error.detail) writer.err(dim(error.detail));
    }
    process.exitCode = error.exitCode;
  } else {
    throw error;
  }
}
