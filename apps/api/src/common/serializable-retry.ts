import { Prisma } from '@botparty/prisma';

/** Prisma reports P2034, except for raw queries: those carry the PostgreSQL code. */
function isSerializationFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034') return true;
  return error.code === 'P2010' && /\b(40001|40P01)\b/.test(`${error.message} ${JSON.stringify(error.meta)}`);
}

/** Runs a transaction again when it only failed because of another one at the same time. */
export async function withSerializableRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isSerializationFailure(error) || attempt >= 8) {
        throw error;
      }
      const backoffMs = Math.min(250, 5 * 2 ** attempt) + Math.floor(Math.random() * 10);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
}
