import { defineFunction } from '@aws-amplify/backend';

export const guestLookup = defineFunction({
  name: 'guest-lookup',
  entry: './handler.ts',
  runtime: 24, // highest value defineFunction accepts; deployed as nodejs26.x (see amplify/backend.ts)
  timeoutSeconds: 10,
  memoryMB: 256,
  resourceGroupName: 'data',
});
