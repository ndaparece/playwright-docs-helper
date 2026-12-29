// Measures whether search finds the page a Playwright user would expect in the first 6 results.
import { CloudflareEmbeddings } from '../src/ai.ts';
import { config } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createSearch } from '../src/store.ts';

const SET: [string, RegExp][] = [
  ['What is auto-waiting?', /docs\/actionability/],
  ['How do I reuse a login so every test starts signed in?', /docs\/auth/],
  ['How do I mock an API response?', /docs\/(mock|network)|class-route/],
  ['How do I wait for an API response after clicking a button?', /waitforresponse|wait-for-response|docs\/(network|events)/],
  ['Difference between beforeEach and fixtures', /docs\/test-fixtures/],
  ['Run tests in parallel on many machines', /docs\/test-sharding/],
  ['Which locator should I use first?', /docs\/(locators|best-practices)/],
  ['How to handle an alert or confirm popup', /docs\/dialogs|class-dialog/],
  ['Upload a file', /docs\/input|set-input-files|class-filechooser/],
  ['Test is flaky, how do I retry it?', /docs\/test-retries/],
  ['Take a screenshot and compare with the old one', /docs\/test-snapshots|class-snapshotassertions|to-have-screenshot/],
  ['Work with elements inside an iframe', /docs\/frames|class-framelocator|frame-locator/],
  ['Run the same test with different data', /docs\/test-parameterize/],
  ['Test an API without opening the browser', /docs\/api-testing|class-apirequest/],
  ['See what happened after a test failed in CI', /docs\/(trace-viewer|ci)/],
  ['page object model example', /docs\/pom/],
  ['toBeVisible vs isVisible', /to-be-visible|docs\/(test-assertions|best-practices)|is-visible/],
  ['open a new tab and check it', /docs\/pages|expect-?event|waitforevent|wait-for-event|event-page|-page$/],
];
const pool = await openDatabase({ url: config.databaseUrl, localPath: config.localDb });
const embeddings = new CloudflareEmbeddings(config);
for (const wordWeight of process.argv.includes('--compare') ? [0, 0.25, 0.5, 1] : [0.25]) {
  const search = await createSearch(pool, embeddings, { wordWeight });
  let found = 0, top3 = 0;
  const misses: string[] = [];
  await Promise.all(SET.map(async ([question, expected]) => {
    const at = (await search(question)).findIndex((r) => expected.test(r.url));
    if (at >= 0) found++; else misses.push(question);
    if (at >= 0 && at < 3) top3++;
  }));
  console.log(`word weight ${wordWeight}: first 6 results ${found}/${SET.length}, first 3 results ${top3}/${SET.length}${misses.length ? `. Missed: ${misses.join('; ')}` : ''}`);
}
await pool.end();
