import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import type { Access, User } from './access.ts';
import type { Assistant } from './assistant.ts';
import type { Search, Source } from './store.ts';

const text = (min: number, max: number, name: string) => z.string().trim()
  .min(min, `Please write at least ${min} characters in ${name}.`).max(max, `Please keep ${name} under ${max.toLocaleString('en')} characters.`);
const AskBody = z.object({ mode: z.enum(['learn', 'script']), question: text(5, 1500, 'your question') });
const QuestionBody = z.object({ topic: text(2, 100, 'the topic'), earlier: z.array(z.string().max(600)).max(10).default([]) });
const CheckBody = z.object({ question: text(5, 600, 'the question'), answer: text(10, 3000, 'your answer') });
const LoginBody = z.object({ code: z.string().trim().min(1, 'Please enter your access code.').max(100, 'This access code is not correct.') });
const InviteBody = z.object({ name: text(2, 60, 'the name'), dailyLimit: z.number().int().min(1, 'The daily limit must be from 1 to 50.').max(50, 'The daily limit must be from 1 to 50.') });
const ActiveBody = z.object({ active: z.boolean() });

declare module 'fastify' { interface FastifyRequest { user: User | null } }
const COOKIE = 'session';

type Options = {
  search: Search; assistant: Assistant; access: Access; docCount?: number;
  loginTries?: number; proxyHops?: number; secureCookie?: boolean; logger?: boolean;
};
const problem = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

export async function createApp({ search, assistant, access, docCount = 0, loginTries = 10, proxyHops = 0, secureCookie = false, logger = false }: Options) {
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

  async function useRequest(user: User) {
    const result = await access.take(user);
    if (result.ok) return;
    if (result.reason === 'person') throw problem(429, `You have used your ${user.limit} requests for today. The count starts again at 00:00 UTC (8:00 AM in the Philippines).`);
    throw problem(503, 'The free AI allowance for today is used up. The count starts again at 00:00 UTC (8:00 AM in the Philippines).');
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

  const setCookie = (reply: FastifyReply, value: string, seconds: number) =>
    reply.header('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secureCookie ? '; Secure' : ''}`);
  const describe = async (user: User) => ({ role: user.role, name: user.name, limit: user.limit, used: await access.usedToday(user) });

  await app.register(async (open) => {
    await open.register(rateLimit, {
      max: loginTries, timeWindow: '15 minutes',
      errorResponseBuilder: () => problem(429, 'Too many tries. Please wait 15 minutes and try again.'),
    });
    open.post('/api/login', checked(LoginBody), async (req, reply) => {
      const user = await access.login((req.body as z.infer<typeof LoginBody>).code);
      if (!user) throw problem(401, 'This access code is not correct, or it was turned off.');
      setCookie(reply, access.session(user), access.sessionSeconds);
      return describe(user);
    });
  });
  app.post('/api/logout', async (_req, reply) => { setCookie(reply, '', 0); return { ok: true }; });

  // Everything inside this block needs a login.
  await app.register(async (ai) => {
    ai.decorateRequest('user', null);
    ai.addHook('onRequest', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      req.user = await access.fromSession(req.headers.cookie?.match(/(?:^|; )session=([^;]+)/)?.[1]);
      if (!req.user) throw problem(401, 'Please enter your access code.');
    });

    ai.get('/api/me', async (req) => describe(req.user!));

    ai.post('/api/ask', checked(AskBody), async (req, reply) => {
      const { mode, question } = req.body as z.infer<typeof AskBody>;
      await useRequest(req.user!);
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
      await useRequest(req.user!);
      const { usable, question } = await assistant.question(topic, earlier, await search(`Playwright ${topic}`, 6));
      if (!usable || !question.trim()) throw problem(400, 'Please choose a topic about Playwright or test automation.');
      return { question };
    });

    ai.post('/api/check', checked(CheckBody), async (req) => {
      const { question, answer } = req.body as z.infer<typeof CheckBody>;
      await useRequest(req.user!);
      const sources = await search(question, 6);
      return { ...await assistant.check(question, answer, sources), sources: links(sources) };
    });

    // Only the owner can see and change the codes.
    await ai.register(async (admin) => {
      admin.addHook('onRequest', async (req) => { if (req.user?.role !== 'owner') throw problem(403, 'Only the owner can open this page.'); });
      admin.get('/api/admin', async () => access.overview());
      admin.post('/api/admin/codes', checked(InviteBody), async (req) => {
        const { name, dailyLimit } = req.body as z.infer<typeof InviteBody>;
        return access.invite(name, dailyLimit);
      });
      admin.post<{ Params: { id: string } }>('/api/admin/codes/:id', checked(ActiveBody), async (req) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1 || id > 2 ** 31 - 1 || !await access.setActive(id, (req.body as z.infer<typeof ActiveBody>).active)) throw problem(404, 'This code does not exist.');
        return { ok: true };
      });
    });
  });

  app.get('/api/health', async () => ({ ok: true, docs: docCount }));
  return app;
}
