#!/usr/bin/env node

import { Writer } from './output.js';
import { run } from './program.mjs';

process.exitCode = await run(process.argv, new Writer());
