import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Render a public policy only. No AWS calls, certificate creation or deployment.
const args = process.argv.slice(2);
const anchor = args.find(arg => arg.startsWith('--anchor-arn='))?.slice('--anchor-arn='.length) || '';
const subject = args.find(arg => arg.startsWith('--linux-subject-cn='))?.slice('--linux-subject-cn='.length) || '';
const scope = /^arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
if (args.length !== 2 || !scope.test(anchor) || anchor !== anchor.trim() ||
    !/^DrapixAI-CpuStaging-Linux-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subject) ||
    subject !== subject.trim() || subject.length > 64) {
  process.stderr.write('Use --anchor-arn=<exact staging anchor> and --linux-subject-cn=<exact Linux staging certificate CN>\n');
  process.exitCode = 1;
} else {
  const policy = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../staging/storage-runtime-trust.template.json', import.meta.url)), 'utf8'));
  for (const statement of policy.Statement) {
    statement.Condition.ArnEquals['aws:SourceArn'] = anchor;
    const conditions = statement.Condition.StringEquals;
    if (conditions['aws:PrincipalTag/x509Subject/CN'] === 'REPLACE_WITH_EXACT_LINUX_SUBJECT_CN') {
      conditions['aws:PrincipalTag/x509Subject/CN'] = subject;
    }
  }
  process.stdout.write(JSON.stringify(policy, null, 2) + '\n');
}
