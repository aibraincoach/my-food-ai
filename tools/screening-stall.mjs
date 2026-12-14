#!/usr/bin/env node
// Photo screening stall check (#1693). The logic is in tools/lib, so this entry
// runs however it is started: no "am I the main module" test can skip it.
import {run,safeMessage} from './lib/screening-stall.mjs';
try { process.exitCode=run(); }
catch (error) { console.error(`Photo screening check failed · ${safeMessage(error)}`); process.exitCode=1; }
