// The judge: a free Cloudflare model that reads each answer and says pass or fail with a reason.
import { createChat } from '../src/ai.ts';
import { config } from '../src/config.ts';

export default class Judge {
  id = () => 'cloudflare-judge';
  callApi = async (prompt: string) => {
    try {
      let messages = prompt;
      try { messages = JSON.parse(prompt); } catch { /* plain text */ }
      return { output: (await createChat(config).invoke(messages)).text };
    } catch (err) { return { error: (err as Error).message }; }
  };
}
