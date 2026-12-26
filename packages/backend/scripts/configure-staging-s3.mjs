import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  CreateBucketCommand, GetBucketEncryptionCommand, GetBucketOwnershipControlsCommand,
  GetPublicAccessBlockCommand, PutPublicAccessBlockCommand, S3Client,
} from '@aws-sdk/client-s3';

const backendDir = fileURLToPath(new URL('../', import.meta.url));
const profile = 'vanto-staging';
const region = 'ap-southeast-2';
const bucket = 'vanto-staging-artifacts-7b36c912';
const cli = process.argv[2] || 'aws';
const account = execFileSync(cli, [
  'sts', 'get-caller-identity', '--profile', profile, '--region', region, '--query', 'Account', '--output', 'text',
], { encoding: 'utf8' }).trim();
if (!/^\d{12}$/.test(account)) throw new Error('Could not verify the staging AWS account.');
const client = new S3Client({ region, profile });
const target = { Bucket: bucket, ExpectedBucketOwner: account };
try {
  await client.send(new CreateBucketCommand({
    Bucket: bucket, ObjectOwnership: 'BucketOwnerEnforced',
    CreateBucketConfiguration: { LocationConstraint: region },
  }));
} catch (err) {
  if (err.name !== 'BucketAlreadyOwnedByYou') throw err;
}
const privateSettings = {
  BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true,
};
await client.send(new PutPublicAccessBlockCommand({ ...target, PublicAccessBlockConfiguration: privateSettings }));
const [block, ownership, encryption] = await Promise.all([
  client.send(new GetPublicAccessBlockCommand(target)),
  client.send(new GetBucketOwnershipControlsCommand(target)),
  client.send(new GetBucketEncryptionCommand(target)),
]);
if (!Object.keys(privateSettings).every(k => block.PublicAccessBlockConfiguration?.[k] === true)) {
  throw new Error('AWS did not confirm all four public access blocks.');
}
if (!ownership.OwnershipControls?.Rules?.some(r => r.ObjectOwnership === 'BucketOwnerEnforced')) {
  throw new Error('The staging bucket requires bucket-owner enforced object ownership.');
}
const algorithm = encryption.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm;
if (!['AES256', 'aws:kms', 'aws:kms:dsse'].includes(algorithm)) throw new Error('Default bucket encryption is unverified.');
console.log(`Verified ${bucket} in ${region}: all four public access blocks enabled, ACLs disabled, encryption ${algorithm}.`);

const runtimeProfile = 'vanto-staging-storage';
const settings = {
  STORAGE_PROVIDER: 's3', AWS_PROFILE: runtimeProfile, AWS_REGION: region, S3_BUCKET: bucket,
  AWS_SHARED_CREDENTIALS_FILE: join(homedir(), '.aws', 'vanto-staging-storage.credentials').replaceAll('\\', '/'),
};
const runtimeIdentity = execFileSync(cli, [
  'sts', 'get-caller-identity', '--profile', runtimeProfile, '--region', region, '--query', 'Arn', '--output', 'text',
], { encoding: 'utf8', env: { ...process.env, ...settings } }).trim();
if (runtimeIdentity !== `arn:aws:iam::${account}:user/vanto-staging-storage`) {
  throw new Error('Staging requires its dedicated bucket-scoped AWS identity.');
}
execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'src/__tests__/staging-s3.test.ts'], {
  cwd: backendDir, env: { ...process.env, ...settings, RUN_STAGING_S3: '1' }, stdio: 'inherit',
});
// Publish only nonsecret settings, and only after the backend's live storage check passed.
const file = fileURLToPath(new URL('../.env.staging.s3', import.meta.url));
const temporary = file + '.' + randomUUID();
try {
  await writeFile(temporary, Object.entries(settings).map(([k, v]) => k + '=' + v).join('\n') + '\n', { flag: 'wx' });
  await rename(temporary, file);
} finally {
  await rm(temporary, { force: true });
}
