import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const renderer = fileURLToPath(new URL('./render-staging-storage-trust.mjs', import.meta.url));
const anchor = 'arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor/11111111-1111-4111-8111-111111111111';
const linux = 'DrapixAI-CpuStaging-Linux-fixture';
const render = (...args) => spawnSync(process.execPath, [renderer, ...args], { encoding: 'utf8' });
test('both workloads require the exact anchor, account, issuer and respective certificate subject', () => {
  const valid = render(`--anchor-arn=${anchor}`, `--linux-subject-cn=${linux}`);
  assert.equal(valid.status, 0);
  const expected = ['DrapixAI-CpuStaging-Windows-20261024', linux].map(subject => ({
    Effect: 'Allow', Principal: { Service: 'rolesanywhere.amazonaws.com' },
    Action: ['sts:AssumeRole', 'sts:TagSession', 'sts:SetSourceIdentity'],
    Condition: {
      ArnEquals: {'aws:SourceArn': anchor},
      StringEquals: {
        'aws:SourceAccount': '323965931786',
        'aws:PrincipalTag/x509Subject/CN': subject,
        'aws:PrincipalTag/x509Issuer/CN': 'DrapixAI-CpuStaging-CA-20261024',
      },
    },
  }));
  assert.deepEqual(JSON.parse(valid.stdout), { Version: '2012-10-17', Statement: expected });
});
test('incomplete or overbroad renderer inputs emit no policy', () => {
  const reject = (...args) => {
    const result = render(...args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  };
  reject(`--anchor-arn=${anchor}`);
  reject(`--linux-subject-cn=${linux}`);
  reject(`--anchor-arn=${anchor}`, `--linux-subject-cn=${linux}`, `--linux-subject-cn=${linux}`);
  for (const value of ['', '*', linux + '*', linux + '\n', 'DrapixAI-CpuStaging-Windows-20261024', linux + 'a'.repeat(64)]) {
    reject(`--anchor-arn=${anchor}`, `--linux-subject-cn=${value}`);
  }
  for (const value of ['', anchor.replace('323965931786', '000000000000'), anchor.replace('ap-south-1', 'us-east-1'), anchor.replace(/trust-anchor\/.+/, 'trust-anchor/*'), anchor + '/extra']) {
    reject(`--anchor-arn=${value}`, `--linux-subject-cn=${linux}`);
  }
});
test('proposed policy allow statements stay within staging prefixes and omit storage administration', () => {
  // A policy scope/contract check, not an IAM permission simulator.
  const policy = JSON.parse(fs.readFileSync(new URL('../staging/storage-runtime-policy.proposed.json', import.meta.url), 'utf8'));
  const bucket = 'arn:aws:s3:::drapixai-cpu-staging-323965931786-ap-south-1';
  const allowedActions = new Set(['s3:GetBucketLocation', 's3:GetBucketVersioning', 's3:ListBucket', 's3:ListBucketVersions', 's3:GetObject', 's3:GetObjectVersion', 's3:PutObject', 's3:DeleteObject', 's3:DeleteObjectVersion']);
  assert.ok(policy.Statement.some(s => s.Effect === 'Deny' && s.Action === 's3:*' && JSON.stringify(s.NotResource) === JSON.stringify([bucket, `${bucket}/*`])));
  for (const statement of policy.Statement.filter(s => s.Effect === 'Allow')) {
    for (const action of [statement.Action].flat()) assert.ok(allowedActions.has(action));
    for (const resource of [statement.Resource].flat()) assert.ok([bucket, ...['garments', 'tryon-review', 'staging-verification'].map(prefix => `${bucket}/${prefix}/*`)].includes(resource));
    if ([statement.Action].flat().includes('s3:PutObject')) assert.equal(statement.Condition.StringEquals['s3:x-amz-server-side-encryption'], 'AES256');
    if ([statement.Action].flat().includes('s3:ListBucketVersions')) assert.deepEqual(statement.Condition.StringLike['s3:prefix'], ['garments/*', 'tryon-review/*', 'staging-verification/*']);
  }
});
test('proposed profile is initially disabled, permits one role and maps both constrained CNs', () => {
  const profile = JSON.parse(fs.readFileSync(new URL('../staging/storage-runtime-profile.proposed.json', import.meta.url), 'utf8'));
  assert.equal(profile.enabled, false);
  assert.equal(profile.durationSeconds, 900);
  assert.equal(profile.acceptRoleSessionName, false);
  assert.deepEqual(profile.roleArns, ['arn:aws:iam::323965931786:role/drapixai-cpu-staging-storage']);
  assert.deepEqual(profile.attributeMappings, ['x509Subject','x509Issuer'].map(certificateField => ({certificateField, mappingRules:[{specifier:'CN'}]})));
});
