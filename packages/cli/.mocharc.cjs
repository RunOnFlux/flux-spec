'use strict';

// Every test here spawns the CLI as a subprocess — cli.mjs calls process.exit on all
// its terminal paths, so it cannot be driven in-process without killing the runner.
// A node start-up costs ~300ms, and a test comparing two invocations pays it twice,
// which the 2s default does not allow for.
module.exports = {
  timeout: 15000,
};
