import { join } from 'node:path';
import type { Config } from './config';
import type { Deps, IdentityAdmin } from './context';
import { cognitoVerifier, devVerifier } from './lib/auth';
import { CursorCodec } from './lib/cursor';
import { LocalMediaStore, type MediaStore } from './lib/media';
import { MemoryTable } from './store/memory';
import type { Table } from './store/table';

const noopIdentityAdmin: IdentityAdmin = { deleteIdentity: async () => undefined };

/** Local development wiring: file-backed memory table, local media, dev tokens. */
export function localDeps(config: Config, dataDir: string): Deps & { table: MemoryTable } {
  if (config.stage !== 'local' && config.stage !== 'test') throw new Error('localDeps is for local development only');
  const table = new MemoryTable(join(dataDir, 'db.json'));
  return {
    config,
    table,
    cursors: new CursorCodec(config.cursorSecret),
    media: new LocalMediaStore(join(dataDir, 'media')),
    identityAdmin: noopIdentityAdmin,
    verifyToken: devVerifier(config.devJwtSecret!),
    now: () => new Date(),
  };
}

/** AWS wiring. Imports are dynamic so local runs never load the AWS SDK. */
export async function awsDeps(config: Config): Promise<Deps> {
  if (!config.tableName || !config.mediaBucket || !config.cognito) {
    throw new Error('TABLE_NAME, MEDIA_BUCKET and Cognito settings are required in AWS');
  }
  const [{ DynamoTable }, { S3MediaStore }, cognito] = await Promise.all([
    import('./store/dynamo'),
    import('./lib/s3media'),
    import('@aws-sdk/client-cognito-identity-provider'),
  ]);
  const table: Table = new DynamoTable(config.tableName);
  const media: MediaStore = new S3MediaStore(config.mediaBucket);
  const idp = new cognito.CognitoIdentityProviderClient({ region: config.cognito.region });
  const poolId = config.cognito.userPoolId;
  return {
    config,
    table,
    cursors: new CursorCodec(config.cursorSecret),
    media,
    identityAdmin: {
      async deleteIdentity({ provider, subject }) {
        if (provider !== 'cognito') return;
        // Cognito usernames for federated users differ from the sub; look the user up by sub.
        const found = await idp.send(new cognito.ListUsersCommand({ UserPoolId: poolId, Filter: `sub = "${subject.replace(/"/g, '')}"`, Limit: 1 }));
        const username = found.Users?.[0]?.Username;
        if (username) await idp.send(new cognito.AdminDeleteUserCommand({ UserPoolId: poolId, Username: username }));
      },
    },
    verifyToken: cognitoVerifier(config.cognito),
    now: () => new Date(),
  };
}
