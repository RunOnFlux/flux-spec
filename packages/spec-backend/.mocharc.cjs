'use strict';

// Loaded by every mocha invocation in this package, whatever spec/glob the
// caller passes — the FLUX_SPEC_INTEGRATION marker requirement cannot be
// bypassed by accident. See test/integration-gate.cjs.
module.exports = {
  require: ['test/integration-gate.cjs'],
};
