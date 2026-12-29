// check-web-budgets.mjs <.next folder> <performance-budgets.json>
// The JavaScript a page loads first: the files every page needs plus its own,
// without those of the layouts around it.
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

export function pageChunks(nextDir, page) {
  const { rootMainFiles } = JSON.parse(readFileSync(resolve(nextDir, 'build-manifest.json'), 'utf8'));
  const context = Object.create(null);
  const reference = resolve(nextDir, `server/app${page}_client-reference-manifest.js`);
  runInNewContext(readFileSync(reference, 'utf8'), context, { timeout: 1000 });
  const own = Object.values(context.__RSC_MANIFEST?.[page]?.clientModules ?? {})
    .map(({ chunks }) => (chunks ?? []).filter((file) => file.endsWith('.js')).map(decodeURIComponent))
    .filter((chunks) => chunks.some((file) => file.startsWith(`static/chunks/app${page}-`)));
  if (!rootMainFiles?.length || own.length === 0) {
    throw new Error(`Next.js does not say which files ${page} loads.`);
  }
  return [...new Set([...rootMainFiles.filter((file) => file.endsWith('.js')).map(decodeURIComponent), ...own.flat()])];
}

export function tooLarge(nextDir, budgets) {
  return Object.entries(budgets).filter(([page, limit]) => {
    const bytes = pageChunks(nextDir, page).reduce((total, file) => total + statSync(resolve(nextDir, file)).size, 0);
    console.log(`${page}: ${bytes} of ${limit} bytes`);
    return bytes > limit;
  }).map(([page]) => page);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [nextDir, budgets] = process.argv.slice(2);
  const pages = tooLarge(nextDir, JSON.parse(readFileSync(budgets, 'utf8')));
  if (pages.length > 0) {
    console.error(`Too much JavaScript: ${pages.join(', ')}`);
    process.exit(1);
  }
}
