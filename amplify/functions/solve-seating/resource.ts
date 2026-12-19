import { defineFunction } from '@aws-amplify/backend';

export const solveSeating = defineFunction({
  name: 'solve-seating',
  entry: './handler.ts',
  runtime: 24, // highest value defineFunction accepts; deployed as nodejs26.x (see amplify/backend.ts)
  timeoutSeconds: 30,
  memoryMB: 1024,
});
