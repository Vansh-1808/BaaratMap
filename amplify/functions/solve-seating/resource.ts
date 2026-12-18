import { defineFunction } from '@aws-amplify/backend';

export const solveSeating = defineFunction({
  name: 'solve-seating',
  entry: './handler.ts',
  timeoutSeconds: 30,
  memoryMB: 1024,
});
