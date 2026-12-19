import { defineFunction } from '@aws-amplify/backend';

export const BEDROCK_MODEL_ID = 'us.amazon.nova-lite-v1:0';

export const parseRules = defineFunction({
  name: 'parse-rules',
  entry: './handler.ts',
  runtime: 24, // highest value defineFunction accepts; deployed as nodejs26.x (see amplify/backend.ts)
  timeoutSeconds: 30,
  memoryMB: 512,
  environment: {
    // US cross-region inference profile for Amazon Nova Lite. For Mumbai (ap-south-1) use
    // "apac.amazon.nova-lite-v1:0" here AND in backend.ts (the IAM policy is scoped to this profile).
    BEDROCK_MODEL_ID,
  },
});
