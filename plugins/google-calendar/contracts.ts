import { contracts as runtime } from "./operations.ts";
import { calendarOperations } from "./calendar-schema.ts";

// The isolated host supplies the same schemas from its contract registry.
export const contracts = {
  ...runtime,
  operations: Object.fromEntries(Object.entries(runtime.operations).map(
    ([name, op]) => [name, { ...op, ...calendarOperations[name] }],
  )),
};
