#!/usr/bin/env node
/**
 * Memory and load guard for anything that opens browser tabs or spawns heavy processes (npx, builds, runners).
 * RT rule10, Dec7: pressure reduces concurrency to one; it never refuses work.
 * Module:  import { assertMemory } from "./mem-guard.mjs"; assertMemory({ tabs: 5 });
 * Command: node tools/mem-guard.mjs [tabs]
 * Env: PPLX_FLOOR_MB (default 2048), PPLX_PER_TAB_MB (default 350), PPLX_MAX_LOAD (default 3 x cores).
 */
import { readFileSync } from "node:fs";
import { cpus } from "node:os";

export function readMemAvailableMb() {
  const text = readFileSync("/proc/meminfo", "utf8");
  const m = text.match(/^MemAvailable:\s+(\d+)\s+kB/m);
  if (!m) throw new Error("MemAvailable not found in /proc/meminfo");
  return Math.floor(Number(m[1]) / 1024);
}

export function readLoad1() {
  return Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]);
}

/** Pure assessment for the runner's sequential fallback; no resource IO here. */
export function resourceSchedule({tabs=1,floorMb,perTabMb,maxLoad,haveMb,load}) {
  const needMb = floorMb + tabs * perTabMb;
  const finite = [tabs,floorMb,perTabMb,maxLoad,haveMb,load,needMb].every(Number.isFinite);
  const overloaded = !finite || haveMb < needMb || load > maxLoad;
  return {needMb,haveMb,load,recommendedTabs:overloaded?1:Math.max(1,tabs),overloaded};
}

export function assertMemory({ tabs = 1 } = {}) {
  const floorMb = Number(process.env.PPLX_FLOOR_MB || 2048);
  const perTabMb = Number(process.env.PPLX_PER_TAB_MB || 350);
  const maxLoad = Number(process.env.PPLX_MAX_LOAD || 3 * cpus().length);
  let haveMb, load;
  try { haveMb = readMemAvailableMb(); load = readLoad1(); }
  catch { haveMb = null; load = null; }
  const schedule = resourceSchedule({tabs,floorMb,perTabMb,maxLoad,haveMb,load});
  console.error(`resource scheduling: ${schedule.recommendedTabs} job(s); requested ${tabs}; available ${haveMb} MB; load ${load}`);
  return schedule;
}

if (process.argv[1] && process.argv[1].endsWith("mem-guard.mjs")) {
  try {
    assertMemory({ tabs: Number.parseInt(process.argv[2] || "1", 10) });
  } catch (e) {
    console.error(String(e.message || e));
    process.exit(e.exitCode ?? 2);
  }
}
