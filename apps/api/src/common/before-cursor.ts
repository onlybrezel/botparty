import { inputError } from './input-error';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Rows older than the cursor. It is a date, or a date and an ID so that rows of the same moment are not lost. */
export function olderThan(before: string | undefined) {
  if (!before) return {};
  const [date = '', id] = before.split('_');
  const createdAt = new Date(date);
  if (Number.isNaN(createdAt.getTime()) || (id !== undefined && !UUID.test(id))) {
    throw inputError('before', 'before is not valid.');
  }
  if (id === undefined) return { createdAt: { lt: createdAt } };
  return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] };
}

/** Takes one row more than fits on the page to know whether there is another page. */
export function toPage<T extends { id: string; createdAt: Date }>(rows: T[], size: number) {
  const page = rows.slice(0, size);
  const last = page.at(-1);
  return {
    page,
    nextBefore: rows.length > size && last ? `${last.createdAt.toISOString()}_${last.id}` : null,
  };
}
