'use strict';

// Root-hook backstop for the FLUX_SPEC_INTEGRATION marker: any test living
// under test/integration/ skips unless the marker is set, no matter what
// glob mocha was invoked with. The per-file module-load gate is what spares
// the fixture-parse cost; this hook makes the policy hold even for a future
// integration file that forgets to carry it.
const path = require('node:path');

const INTEGRATION_SEGMENT = `${path.sep}test${path.sep}integration${path.sep}`;

module.exports.mochaHooks = {
  beforeEach() {
    const file = this.currentTest && this.currentTest.file;
    if (file && file.includes(INTEGRATION_SEGMENT) && process.env.FLUX_SPEC_INTEGRATION !== '1') {
      this.skip();
    }
  },
};
