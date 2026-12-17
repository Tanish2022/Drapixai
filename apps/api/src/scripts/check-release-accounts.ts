import { PrismaClient } from '@prisma/client';
import { countFixtureAccounts } from '../lib/release-accounts';

const db = new PrismaClient();
async function main() {
  try {
    const count = await countFixtureAccounts(db);
    if (count) throw new Error();
    console.log('Passed production account inventory check for reserved test domains.');
  } catch {
    console.error('Release blocked. Verify database connectivity and review reserved-domain test accounts.');
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
void main();
