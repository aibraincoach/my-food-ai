#!/usr/bin/env node
// Pages the planner and builder when photo screening stalls or the check breaks
// (#1737). The logic is in tools/lib, so this entry always runs: a wrapper,
// symlink or renamed copy can never turn the alarm into a silent exit 0.
// Exit codes: 0 clear, 1 the check is broken (paged as broken), 2 stalled (paged).
// A failed delivery never lowers the code, so cron must alert on any non-zero exit.
import {main} from './lib/screening-stall-alarm.mjs';
process.exitCode = main(process.argv.slice(2));
