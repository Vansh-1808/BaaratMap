import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { parseRulesOffline, sanitizeConstraints } from '../../../shared/rules';
import type { Guest } from '../../../shared/types';

const client = new BedrockRuntimeClient({});

const asObject = <T>(v: unknown): T => {
  let x = v;
  for (let k = 0; k < 2 && typeof x === 'string'; k++) x = JSON.parse(x);
  return x as T;
};

const SYSTEM = `You convert wedding seating wishes into JSON rules.
Allowed rule shapes:
  {"type":"apart","a":"<guestId>","b":"<guestId>","note":"<original wish>"}
  {"type":"together","a":"<guestId>","b":"<guestId>","note":"<original wish>"}
  {"type":"warm","guest":"<guestId>","note":"<original wish>"}       (away from doors / draught / cold)
  {"type":"nearStage","guest":"<guestId>","note":"<original wish>"}
Use ONLY guest ids from the provided list. Indian relationship words (uncle, aunty, dadi, nani, mama, chacha, ajji...)
are honorifics; when a first name is ambiguous, prefer the guest tagged "elder" for such words.
If several people must all be apart from each other, output one "apart" rule per pair.
If you cannot identify a person, add their phrase to "unmatched".
Reply with ONLY a JSON object: {"constraints":[...],"unmatched":["..."]}`;

export const handler = async (event: { arguments: { text: string; guests: unknown } }) => {
  const text = String(event.arguments.text ?? '').slice(0, 4000);
  const guests = asObject<Guest[]>(event.arguments.guests) ?? [];

  // Compact guest directory for the model
  const directory = guests
    .filter((g) => g.rsvp !== 'no')
    .map((g) => `${g.id}\t${g.name}\t${g.family}\t${g.tags.join(',')}`)
    .join('\n');

  try {
    const res = await client.send(
      new ConverseCommand({
        modelId: process.env.BEDROCK_MODEL_ID,
        system: [{ text: SYSTEM }],
        messages: [
          {
            role: 'user',
            content: [{ text: `GUESTS (id, name, family, tags):\n${directory}\n\nWISHES:\n${text}` }],
          },
        ],
        inferenceConfig: { maxTokens: 2000, temperature: 0 },
      }),
    );
    const out = res.output?.message?.content?.map((c) => c.text ?? '').join('') ?? '';
    const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const constraints = sanitizeConstraints(json.constraints, guests);
    const unmatched = Array.isArray(json.unmatched) ? json.unmatched.map(String) : [];
    return JSON.stringify({ constraints, unmatched, engine: 'bedrock' });
  } catch (err) {
    // Bedrock not enabled / no model access -> fall back to the rule-based parser
    console.warn('Bedrock failed, using offline parser:', err);
    const r = parseRulesOffline(text, guests);
    return JSON.stringify({ ...r, engine: 'offline' });
  }
};
