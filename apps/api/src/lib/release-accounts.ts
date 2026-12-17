import type { PrismaClient } from '@prisma/client';

// Reserved example domains identify synthetic accounts without selecting customer details.
export function countFixtureAccounts(db: PrismaClient) {
  return db.user.count({ where: { OR: [
    '.invalid', '.test', '@localhost', '@example.com', '@example.net', '@example.org',
  ].map(suffix => ({ email: { endsWith: suffix, mode: 'insensitive' as const } })) } });
}
