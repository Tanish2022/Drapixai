import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const renderer = fileURLToPath(new URL('./render-ca-overlap.mjs', import.meta.url));
const oldAnchor = 'arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor/d74aba83-7e91-41d9-9727-652b968273aa';
const newAnchor = oldAnchor.replace('d74aba83-7e91-41d9-9727-652b968273aa', '11111111-1111-4111-8111-111111111111');
const template = readFileSync(new URL('../../staging/storage-runtime-trust.template.json', import.meta.url), 'utf8');
const baseline = () => JSON.parse(template
  .replaceAll(/arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor\/REPLACE_WITH_CREATED_ANCHOR_UUID/g, oldAnchor)
  .replace('REPLACE_WITH_EXACT_LINUX_SUBJECT_CN', 'DrapixAI-CpuStaging-Linux-antpc'));
const run = (doc, ...args) => spawnSync(process.execPath, [renderer, ...args], {
  input: JSON.stringify(doc), encoding: 'utf8',
});
const reject = (doc, ...args) => {
  const result = run(doc, ...args);
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
};

test('preserves both original statements and adds a single pinned Linux chain, including on retry', () => {
  const prior = baseline();
  prior.Statement.reverse();
  prior.Statement[0].Action.reverse();
  const result = run(prior, newAnchor);
  assert.equal(result.status, 0, result.stderr);
  const overlap = JSON.parse(result.stdout);
  assert.deepEqual(overlap.Statement.slice(0, 2), prior.Statement);
  assert.equal(overlap.Statement.length, 3);
  assert.deepEqual(overlap.Statement[2], {
    Effect: 'Allow',
    Principal: { Service: 'rolesanywhere.amazonaws.com' },
    Action: ['sts:AssumeRole', 'sts:TagSession', 'sts:SetSourceIdentity'],
    Condition: {
      ArnEquals: { 'aws:SourceArn': newAnchor },
      StringEquals: {
        'aws:SourceAccount': '323965931786',
        'aws:PrincipalTag/x509Issuer/CN': 'DrapixAI-CpuStaging-CA-20270104',
        'aws:PrincipalTag/x509Subject/CN': 'DrapixAI-CpuStaging-Linux-antpc',
      },
    },
  });
  const retry = run(overlap, newAnchor);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(retry.stdout), overlap);
});

test('rejects an old, wrong-account/region, wildcard, malformed or ambiguous anchor', () => {
  for (const input of [oldAnchor, newAnchor.replace('323965931786', '000000000000'),
    newAnchor.replace('ap-south-1', 'us-east-1'), newAnchor.replace(/trust-anchor\/.+/, 'trust-anchor/*'),
    newAnchor + '/extra', newAnchor + '\n', '']) {
    reject(baseline(), input);
  }
  reject(baseline());
  reject(baseline(), newAnchor, oldAnchor);
});

test('fails closed on drift including added grants, alternate subjects and condition operators', () => {
  for (const change of [
    doc => { doc.Id = 'unexpected'; },
    doc => { doc.Statement.pop(); },
    doc => { doc.Statement[0] = structuredClone(doc.Statement[1]); },
    doc => { doc.Statement[0].Principal = '*'; },
    doc => { doc.Statement[1].Action.push('sts:*'); },
    doc => { doc.Statement[1].Condition.StringLike = { 'aws:PrincipalTag/x509Subject/CN': '*' }; },
    doc => { delete doc.Statement[1].Condition.ArnEquals; },
    doc => { doc.Statement[1].Condition.StringEquals['aws:SourceAccount'] = '*'; },
    doc => { doc.Statement[1].Condition.StringEquals['aws:PrincipalTag/x509Subject/CN'] = '*'; },
    doc => { doc.Statement.push({ Effect: 'Allow', Action: '*', Principal: '*' }); },
  ]) {
    const doc = baseline();
    change(doc);
    reject(doc, newAnchor);
  }
});
