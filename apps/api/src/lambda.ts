import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import { handle } from 'hono/aws-lambda';
import type { LambdaEvent } from 'hono/aws-lambda';
import { createApp } from './app';
import { loadConfig } from './config';
import { awsDeps } from './deps';
import { handlePurgeMessages, isSqsEvent, type SqsEvent } from './domain/purge-queue';

/**
 * AWS Lambda entry point: API Gateway HTTP API (payload v2) requests, and account-purge
 * messages from SQS (event source mapping on the same "live" alias, so deploys and rollbacks
 * move both together). Secrets live in SSM Parameter Store (SecureString), read once per cold start.
 */
async function init() {
  const env = { ...process.env };
  const names = (process.env.SECRET_PARAMETERS ?? '').split(',').filter(Boolean);
  if (names.length) {
    const ssm = new SSMClient({});
    const out = await ssm.send(new GetParametersCommand({ Names: names, WithDecryption: true }));
    for (const p of out.Parameters ?? []) {
      const envName = p.Name!.split('/').pop()!.toUpperCase().replace(/-/g, '_');
      env[envName] = p.Value;
    }
    if (out.InvalidParameters?.length) throw new Error(`Missing SSM parameters: ${out.InvalidParameters.join(', ')}`);
  }
  const config = loadConfig(env);
  const deps = await awsDeps(config);
  const app = createApp(deps, {
    getIp: (c) => {
      const event = (c as { env?: { event?: { requestContext?: { http?: { sourceIp?: string } } } } }).env?.event;
      return event?.requestContext?.http?.sourceIp ?? 'unknown';
    },
  });
  return { deps, http: handle(app) };
}

const ready = init();

export const handler = async (event: LambdaEvent | SqsEvent, context: unknown) => {
  const { deps, http } = await ready;
  if (isSqsEvent(event)) return handlePurgeMessages(deps, event.Records);
  return http(event as LambdaEvent, context as never);
};
