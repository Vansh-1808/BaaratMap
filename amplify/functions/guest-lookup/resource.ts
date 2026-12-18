import { defineFunction } from '@aws-amplify/backend';

export const guestLookup = defineFunction({
  name: 'guest-lookup',
  entry: './handler.ts',
  timeoutSeconds: 10,
  memoryMB: 256,
  resourceGroupName: 'data',
});
