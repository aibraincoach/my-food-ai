import {ioError} from "@/lib/worker/errors";

// This is our deadline, not a model refusal or provider HTTP response.
export function resolutionBudgetError(): Error {
  return ioError("fdc: Food resolution budget was exhausted.", undefined, 503);
}
