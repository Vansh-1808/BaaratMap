import { defineFunction } from '@aws-amplify/backend';

export const planOps = defineFunction({
  name: 'plan-ops',
  entry: './handler.ts',
  runtime: 24, // highest value defineFunction accepts; deployed as nodejs26.x (see amplify/backend.ts)
  timeoutSeconds: 20,
  memoryMB: 1024,
  // Lives in the data stack: it is both an AppSync resolver and a reader/writer of the data tables.
  resourceGroupName: 'data',
});
