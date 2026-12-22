import 'server-only';
import {readUnopenedReportCount} from './console';

export type ReportsNavState = {ok: true; count: number} | {ok: false};

export async function loadReportsNavState(signal: AbortSignal): Promise<ReportsNavState> {
  try {
    return {ok: true, count: await readUnopenedReportCount(signal)};
  } catch {
    return {ok: false};
  }
}