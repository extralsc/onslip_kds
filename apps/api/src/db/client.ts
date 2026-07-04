import { PrismaClient } from '@prisma/client';

/**
 * Shared Prisma client. Postgres owns all state (PROJECT.md non-negotiable #3);
 * every repository goes through this single instance.
 */
export const prisma = new PrismaClient();
