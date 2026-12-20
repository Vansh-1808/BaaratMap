/**
 * DynamoDB implementation of the ops Repo, using the tables Amplify created for the models.
 * Items keep the fields AppSync needs (id, owner, __typename, createdAt, updatedAt) so owners can
 * also read their records through the GraphQL API.
 */
import { DynamoDBClient, ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { OpError, type Repo, type StoredEvent, type StoredInvitation, type StoredVersion } from '../../shared/ops';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const T = {
  event: process.env.EVENT_TABLE!,
  version: process.env.VERSION_TABLE!,
  invitation: process.env.INVITATION_TABLE!,
};
const parse = <X,>(item: Record<string, unknown> | undefined): X | undefined => {
  if (!item) return undefined;
  let d = item.data;
  for (let k = 0; k < 2 && typeof d === 'string'; k++) d = JSON.parse(d);
  return d as X;
};
const now = () => new Date().toISOString();

async function queryAll(table: string, index: string, key: string, value: string) {
  const out: Record<string, unknown>[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const r = await doc.send(new QueryCommand({ TableName: table, IndexName: index, KeyConditionExpression: '#k = :v', ExpressionAttributeNames: { '#k': key }, ExpressionAttributeValues: { ':v': value }, ExclusiveStartKey }));
    out.push(...((r.Items as Record<string, unknown>[]) ?? []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey && out.length < 5000);
  return out;
}

/** Large weddings have hundreds of links. Writing them one by one could outlast the Lambda. */
export async function inBatches<T>(items: T[], run: (x: T) => Promise<unknown>, size = 25) {
  for (let k = 0; k < items.length; k += size) await Promise.all(items.slice(k, k + size).map(run));
}

export const dynamoRepo: Repo = {
  async getEvent(id) {
    const r = await doc.send(new GetCommand({ TableName: T.event, Key: { id }, ConsistentRead: true }));
    return parse<StoredEvent>(r.Item);
  },
  async putEvent(e, expectedRevision) {
    try {
      await doc.send(
        new PutCommand({
          TableName: T.event,
          Item: { id: e.id, __typename: 'Event', owner: e.owner, title: e.title, revision: e.revision, publishedVersionId: e.publishedVersionId ?? null, data: JSON.stringify(e), createdAt: e.createdAt, updatedAt: now() },
          ...(expectedRevision === null
            ? { ConditionExpression: 'attribute_not_exists(id)' }
            : { ConditionExpression: '#r = :r', ExpressionAttributeNames: { '#r': 'revision' }, ExpressionAttributeValues: { ':r': expectedRevision } }),
        }),
      );
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) throw new OpError('CONFLICT', 'The event changed concurrently. Reload and try again.');
      throw err;
    }
  },
  async listEventsByOwner(owner) {
    return (await queryAll(T.event, 'byOwner', 'owner', owner)).map((i) => parse<StoredEvent>(i)!);
  },
  async deleteEvent(id) {
    await inBatches(await queryAll(T.version, 'byEvent', 'eventId', id), (v) => doc.send(new DeleteCommand({ TableName: T.version, Key: { id: v.id } })));
    await inBatches(await queryAll(T.invitation, 'byEventId', 'eventId', id), (i) => doc.send(new DeleteCommand({ TableName: T.invitation, Key: { id: i.id } })));
    await doc.send(new DeleteCommand({ TableName: T.event, Key: { id } }));
  },
  async getVersion(id) {
    const r = await doc.send(new GetCommand({ TableName: T.version, Key: { id }, ConsistentRead: true }));
    return parse<StoredVersion>(r.Item);
  },
  async putVersion(v) {
    await doc.send(new PutCommand({ TableName: T.version, Item: { id: v.id, __typename: 'PlanVersion', owner: v.owner, eventId: v.eventId, versionNo: v.versionNo, state: v.state, data: JSON.stringify(v), createdAt: v.createdAt, updatedAt: now() } }));
  },
  async listVersions(eventId) {
    return (await queryAll(T.version, 'byEvent', 'eventId', eventId)).map((i) => parse<StoredVersion>(i)!);
  },
  async putInvitations(list) {
    await inBatches(list, (i) => doc.send(new PutCommand({ TableName: T.invitation, Item: { id: i.id, __typename: 'Invitation', owner: i.owner, eventId: i.eventId, tokenHash: i.tokenHash, data: JSON.stringify(i), createdAt: i.createdAt, updatedAt: now() } })));
  },
  async getInvitationByHash(hash) {
    const items = await queryAll(T.invitation, 'byTokenHash', 'tokenHash', hash);
    return parse<StoredInvitation>(items[0]);
  },
  async listInvitations(eventId) {
    return (await queryAll(T.invitation, 'byEventId', 'eventId', eventId)).map((i) => parse<StoredInvitation>(i)!);
  },
};
