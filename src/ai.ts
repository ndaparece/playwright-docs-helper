// Connects LangChain to the free models on Cloudflare Workers AI.
import { Embeddings } from '@langchain/core/embeddings';
import { ChatOpenAI } from '@langchain/openai';
import type { Config } from './config.ts';

type Account = Pick<Config, 'accountId' | 'token' | 'chatModel' | 'embedModel'>;

// Cloudflare accepts OpenAI-style requests, so LangChain's OpenAI class can talk to it.
export function createChat(c: Account) {
  return new ChatOpenAI({
    model: c.chatModel,
    apiKey: c.token,
    configuration: { baseURL: `https://api.cloudflare.com/client/v4/accounts/${c.accountId}/ai/v1` },
    modelKwargs: { reasoning_effort: 'low' },
    maxTokens: 4000,
    maxRetries: 1,
    timeout: 90_000,
  });
}

export class CloudflareEmbeddings extends Embeddings {
  private account: Account;
  constructor(account: Account) { super({ maxConcurrency: 4, maxRetries: 2 }); this.account = account; }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    const batches: string[][] = [];
    for (let i = 0; i < texts.length; i += 40) batches.push(texts.slice(i, i + 40));
    return (await Promise.all(batches.map((b) => this.caller.call(() => this.request(b))))).flat();
  }
  async embedQuery(text: string): Promise<number[]> { return (await this.embedDocuments([text]))[0]; }

  private async request(text: string[]): Promise<number[][]> {
    const { accountId, token, embedModel } = this.account;
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${embedModel}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await res.json().catch(() => ({})) as { result?: { data?: number[][] }; errors?: { message: string }[] };
    if (!res.ok) throw Object.assign(new Error(`Embeddings HTTP ${res.status}: ${data.errors?.[0]?.message ?? 'no details'}`), { status: res.status });
    if (data.result?.data?.length !== text.length) throw new Error('Embeddings: unexpected response');
    return data.result.data;
  }
}

const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml',
};
// Turns a PDF into text, or lets a vision model write down what an image shows.
export async function convertFile({ accountId, token }: Pick<Account, 'accountId' | 'token'>, name: string, data: Uint8Array<ArrayBuffer>): Promise<string> {
  const form = new FormData();
  form.append('files', new Blob([data], { type: TYPES[name.split('.').at(-1)!.toLowerCase()] }), name);
  form.append('conversionOptions', JSON.stringify({ pdf: { metadata: false } }));
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/tomarkdown`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(120_000),
  });
  const body = await res.json().catch(() => ({})) as { result?: { format: string; data?: string; error?: string }[]; errors?: { message: string }[] };
  const file = body.result?.[0];
  if (!res.ok || !file) throw new Error(`Cloudflare could not read it (HTTP ${res.status}: ${body.errors?.[0]?.message ?? 'no details'}).`);
  if (file.format === 'error') throw new Error(`Cloudflare could not read it (${file.error ?? 'no details'}).`);
  return file.data ?? '';
}
