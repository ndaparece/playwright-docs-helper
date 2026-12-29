import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyError, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import type { Assistant } from './assistant.ts';
import type { Search, Source } from './store.ts';

const text = (min: number, max: number, name: string) => z.string().trim()
  .min(min, `Please write at least ${min} characters in ${name}.`).max(max, `Please keep ${name} under ${max.toLocaleString('en')} characters.`);
const AskBody = z.object({ mode: z.enum(['learn', 'script']), question: text(5, 1500, 'your question') });
const QuestionBody = z.object({ topic: text(2, 100, 'the topic'), earlier: z.array(z.string().max(600)).max(10).default([]) });
const CheckBody = z.object({ question: text(5, 600, 'the question'), answer: text(10, 3000, 'your answer') });

type Options = {
  search: Search; assistant: Assistant; docCount?: number;
  requestsPerVisitor?: number; requestsPerDay?: number; proxyHops?: number; logger?: boolean;
};
const problem = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

export async function createApp({ search, assistant, docCount = 0, requestsPerVisitor = 20, requestsPerDay = 80, proxyHops = 0, logger = false }: Options) {
  // Fastify ignores a plain hop number, so count the proxies ourselves.
  const app = Fastify({ logger, bodyLimit: 32 * 1024, trustProxy: proxyHops > 0 ? (_address: string, hop: number) => hop < proxyHops : false });
  await app.register(fastifyStatic, { root: fileURLToPath(new URL('../public/', import.meta.url)) });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  });
  const friendly = (err: { statusCode?: number; status?: number; message: string }) => {
    if (err.statusCode && err.statusCode < 500) return { code: err.statusCode, message: err.message };
    if (err.status === 429) return { code: 503, message: 'The free AI allowance is used up or busy. Please try again later.' };
    if (err.statusCode === 503) return { code: 503, message: err.message };
    return { code: 502, message: 'The AI service or database did not answer. Please try again.' };
  };
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const { code, message } = friendly(err);
    if (code >= 500) req.log.error(err);
    reply.code(code).send({ error: message });
  });

  const today = { day: '', count: 0 };
  function useDailyRequest() {
    const day = new Date().toISOString().slice(0, 10); // the free AI allowance resets at 00:00 UTC
    if (today.day !== day) Object.assign(today, { day, count: 0 });
    if (today.count >= requestsPerDay) throw problem(503, 'The free AI allowance for today is used up. It resets at 00:00 UTC.');
    today.count++;
  }
  // Checks the input first, so a mistake does not use up a request.
  const checked = (schema: z.ZodType) => ({
    preValidation: async (req: FastifyRequest) => {
      const result = schema.safeParse(req.body);
      if (!result.success) throw problem(400, result.error.issues[0].message);
      req.body = result.data;
    },
  });
  const links = (sources: Source[]) => sources.map(({ page, title, url }) => ({ page, title, url }));

  // Every route inside this block shares one limit per visitor.
  await app.register(async (ai) => {
    await ai.register(rateLimit, {
      max: requestsPerVisitor, timeWindow: '1 day', hook: 'preHandler',
      errorResponseBuilder: () => problem(429, `You have used your ${requestsPerVisitor} free requests for today. Please come back tomorrow.`),
    });

    ai.post('/api/ask', checked(AskBody), async (req, reply) => {
      const { mode, question } = req.body as z.infer<typeof AskBody>;
      useDailyRequest();
      const sources = await search(question, mode === 'script' ? 8 : 6);
      const stop = new AbortController();
      reply.hijack();
      reply.raw.on('close', () => stop.abort()); // the visitor left, so stop using the AI
      reply.raw.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const send = (event: object) => { if (!reply.raw.destroyed) reply.raw.write(`${JSON.stringify(event)}\n`); };
      try {
        send({ sources: links(sources) });
        for await (const part of assistant.answer(mode, question, sources, stop.signal)) send({ text: part });
        send({ done: true });
      } catch (err) {
        if (!stop.signal.aborted) { req.log.error(err); send({ error: friendly(err as Error).message }); }
      }
      reply.raw.end();
    });

    ai.post('/api/question', checked(QuestionBody), async (req) => {
      const { topic, earlier } = req.body as z.infer<typeof QuestionBody>;
      useDailyRequest();
      const { usable, question } = await assistant.question(topic, earlier, await search(`Playwright ${topic}`, 6));
      if (!usable || !question.trim()) throw problem(400, 'Please choose a topic about Playwright or test automation.');
      return { question };
    });

    ai.post('/api/check', checked(CheckBody), async (req) => {
      const { question, answer } = req.body as z.infer<typeof CheckBody>;
      useDailyRequest();
      const sources = await search(question, 6);
      return { ...await assistant.check(question, answer, sources), sources: links(sources) };
    });
  });

  app.get('/api/health', async () => ({ ok: true, docs: docCount }));
  return app;
}
