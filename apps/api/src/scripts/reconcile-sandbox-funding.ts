import { createPublicKey } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { reconcileFunding } from '../lib/developer-funding';

// Signed input via stdin. Deposits require a fresh Razorpay test-mode read. The private signing key must never be available here.
async function main() {
  const url = process.env.DRAPIXAI_FUNDING_DATABASE_URL;
  const publicKey = process.env.DRAPIXAI_FUNDING_PUBLIC_KEY;
  if (process.env.DRAPIXAI_API_ENVIRONMENT !== 'sandbox' || !url || !publicKey ||
      !publicKey.startsWith('-----BEGIN PUBLIC KEY-----') || new URL(url).username !== 'drapixai_staging_funding')
    throw Error('SANDBOX_REQUIRED');
  let input = Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    if (input.length + chunk.length > 8192) throw Error('STATEMENT_TOO_LARGE');
    input=Buffer.concat([input,chunk]);
  }
  const {bodyBase64,signatureBase64} = JSON.parse(input.toString('utf8'));
  const db=new PrismaClient({datasourceUrl:url});
  try {
    const status=await reconcileFunding(db,Buffer.from(bodyBase64,'base64'),Buffer.from(signatureBase64,'base64'),createPublicKey(publicKey));
    console.log(JSON.stringify({status}));
  } finally {
    await db.$disconnect();
  }
}
main().catch(()=>{ console.error('Funding statement rejected or unconfirmed. Reconcile the same operation before retrying.'); process.exitCode=1; });
