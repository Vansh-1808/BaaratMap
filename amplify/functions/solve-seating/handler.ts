import { solve } from '../../../shared/solver';
import { DEFAULT_SETTINGS, type SolveInput } from '../../../shared/types';

/** AWSJSON arguments may arrive as a string or as an already-parsed object. */
const asObject = <T>(v: unknown): T => {
  let x = v;
  for (let k = 0; k < 2 && typeof x === 'string'; k++) x = JSON.parse(x);
  return x as T;
};

export const handler = async (event: { arguments: { input: unknown } }) => {
  const input = asObject<SolveInput>(event.arguments.input);
  if (!input || !Array.isArray(input.guests) || !Array.isArray(input.tables)) {
    throw new Error('input must contain guests[] and tables[]');
  }
  if (input.guests.length > 5000 || input.tables.length > 1000) {
    throw new Error('Too large: max 5000 guests and 1000 tables');
  }
  const result = solve({
    ...input,
    constraints: Array.isArray(input.constraints) ? input.constraints : [],
    settings: { ...DEFAULT_SETTINGS, ...(input.settings ?? {}) },
  });
  return JSON.stringify(result);
};
