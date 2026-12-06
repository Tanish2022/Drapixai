// Offline review only. Standard input is the current role's decoded trust policy.
// The sole argument is the exact ARN read back for the new staging trust anchor.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const account = '323965931786';
const originalAnchor = 'arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor/d74aba83-7e91-41d9-9727-652b968273aa';
const anchorPattern = /^arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const oldIssuer = 'DrapixAI-CpuStaging-CA-20261024';
const newIssuer = 'DrapixAI-CpuStaging-CA-20270104';
const linuxSubject = 'DrapixAI-CpuStaging-Linux-antpc';

function trust(subject, issuer, anchor) {
  return {
    Effect: 'Allow',
    Principal: { Service: 'rolesanywhere.amazonaws.com' },
    Action: ['sts:AssumeRole', 'sts:TagSession', 'sts:SetSourceIdentity'],
    Condition: {
      ArnEquals: { 'aws:SourceArn': anchor },
      StringEquals: {
        'aws:SourceAccount': account,
        'aws:PrincipalTag/x509Issuer/CN': issuer,
        'aws:PrincipalTag/x509Subject/CN': subject,
      },
    },
  };
}

function sameStatement(actual, expected) {
  if (!Array.isArray(actual?.Action)) return false;
  return isDeepStrictEqual(
    { ...actual, Action: [...actual.Action].sort() },
    { ...expected, Action: [...expected.Action].sort() },
  );
}

try {
  const [newAnchor] = process.argv.slice(2);
  if (process.argv.length !== 3 || !newAnchor || newAnchor.trim() !== newAnchor ||
      !anchorPattern.test(newAnchor) || newAnchor === originalAnchor) {
    throw new Error('Supply one distinct, exact staging trust anchor ARN in Mumbai.');
  }
  const input = readFileSync(0, 'utf8').replace(/^\uFEFF/, '');
  const current = JSON.parse(input);
  if (!current || !isDeepStrictEqual(Object.keys(current).sort(), ['Statement', 'Version']) ||
      current.Version !== '2012-10-17' || !Array.isArray(current.Statement)) {
    throw new Error('Unexpected trust policy document.');
  }
  const added = trust(linuxSubject, newIssuer, newAnchor);
  const expected = [
    trust('DrapixAI-CpuStaging-Windows-20261024', oldIssuer, originalAnchor),
    trust(linuxSubject, oldIssuer, originalAnchor),
  ];
  // Allow a retry with the exact reviewed overlap; reject unknown or duplicate statements.
  if (current.Statement.length === 3) expected.push(added);
  if (current.Statement.length !== expected.length ||
      !expected.every(row => current.Statement.some(actual => sameStatement(actual, row)))) {
    throw new Error('The current staging trust differs from the approved baseline or exact overlap.');
  }
  if (current.Statement.length === 2) current.Statement.push(added);
  process.stdout.write(JSON.stringify(current, null, 2) + '\n');
} catch (error) {
  // JSON parser diagnostics may contain excerpts of the caller's input.
  process.stderr.write((error instanceof SyntaxError ? 'Invalid trust policy JSON.' : error.message) + '\n');
  process.exitCode = 1;
}
