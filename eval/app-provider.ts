// Lets promptfoo ask the real app code: search the docs, then write the answer.
import { CloudflareEmbeddings, createChat } from '../src/ai.ts';
import { createAssistant } from '../src/assistant.ts';
import { config } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createSearch, type Search } from '../src/store.ts';

let search: Promise<Search> | undefined;
const openSearch = async () => createSearch(await openDatabase({ url: config.databaseUrl, localPath: config.localDb }), new CloudflareEmbeddings(config));

export default class AppProvider {
  id = () => 'docs-helper';
  callApi = async (question: string) => {
    try {
      const sources = await (await (search ??= openSearch()))(question);
      let output = '';
      for await (const part of createAssistant(createChat(config)).answer('learn', question, sources)) output += part;
      return { output, metadata: { pages: sources.map((s) => s.url), embedModel: config.embedModel } };
    } catch (err) { return { error: (err as Error).message }; }
  };
}
