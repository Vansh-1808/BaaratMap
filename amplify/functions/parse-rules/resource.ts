import { defineFunction } from '@aws-amplify/backend';

export const parseRules = defineFunction({
  name: 'parse-rules',
  entry: './handler.ts',
  timeoutSeconds: 30,
  memoryMB: 512,
  environment: {
    // Amazon Nova Lite. Change to any Bedrock model you have access to in your region,
    // e.g. "apac.amazon.nova-lite-v1:0" in Mumbai (ap-south-1) or a Claude model ID.
    BEDROCK_MODEL_ID: 'us.amazon.nova-lite-v1:0',
  },
});
