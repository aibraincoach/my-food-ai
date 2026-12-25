// #1920 + #1597: which lines a not-finished meal card shows under its foods.
import { legacyPostWaitingView } from './wait-state';

export type PostWaitingView = {
  message: 'databaseOutage' | 'databaseBusy' | null;
  workingOut: boolean;
};

export function postWaitingView(failReason?: string | null): PostWaitingView {
  return legacyPostWaitingView(failReason);
}
