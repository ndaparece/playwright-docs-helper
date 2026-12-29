// Who may use the app: the owner (ADMIN_CODE) and people the owner gives a code to.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';

export type User = { role: 'owner' | 'invited'; key: string; name: string; limit: number };
export type Invite = { id: number; name: string; dailyLimit: number; active: boolean; usedToday: number; usedTotal: number };
export type Take = { ok: true; used: number } | { ok: false; reason: 'person' | 'day' };

type Options = {
  pool: Pool; adminCode: string;
  ownerPerDay?: number; // requests for the owner
  allPerDay?: number; // requests for everybody together
  keptForOwner?: number; // part of allPerDay that invited people cannot use
  now?: () => Date;
};

const SESSION_DAYS = 30;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L, so a code is easy to type
const sha = (text: string) => createHash('sha256').update(text).digest();
const normal = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const newCode = () => Array.from({ length: 16 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + LETTERS[randomInt(LETTERS.length)]).join('');

export async function createAccess({ pool, adminCode, ownerPerDay = 50, allPerDay = 80, keptForOwner = 30, now = () => new Date() }: Options) {
  if (normal(adminCode).length < 16) throw new Error('ADMIN_CODE must have at least 16 letters and numbers. Run: npm run admin-code');
  const adminHash = sha(normal(adminCode));
  const sessionKey = createHmac('sha256', normal(adminCode)).update('session').digest(); // a new ADMIN_CODE ends all sessions
  const today = () => now().toISOString().slice(0, 10); // the free AI allowance resets at 00:00 UTC

  await pool.query(`CREATE TABLE IF NOT EXISTS access_codes (
    id serial PRIMARY KEY, name text NOT NULL, code_hash text NOT NULL UNIQUE, daily_limit int NOT NULL,
    active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query('CREATE TABLE IF NOT EXISTS daily_usage (day date, who text, count int NOT NULL, PRIMARY KEY (day, who))');
  // Checks and counts in one step inside the database, so requests at the same moment cannot pass a limit.
  await pool.query(`CREATE OR REPLACE FUNCTION take_request(p_day date, p_who text, p_limit int, p_all int, p_invited int)
    RETURNS int LANGUAGE plpgsql AS $$
    DECLARE mine int; everyone int; invited int;
    BEGIN
      PERFORM pg_advisory_xact_lock(780010);
      SELECT coalesce(sum(count) FILTER (WHERE who = p_who), 0), coalesce(sum(count), 0), coalesce(sum(count) FILTER (WHERE who <> 'owner'), 0)
        INTO mine, everyone, invited FROM daily_usage WHERE day = p_day;
      IF mine >= p_limit THEN RETURN -1; END IF;
      IF everyone >= p_all OR (p_who <> 'owner' AND invited >= p_invited) THEN RETURN -2; END IF;
      INSERT INTO daily_usage VALUES (p_day, p_who, 1) ON CONFLICT (day, who) DO UPDATE SET count = daily_usage.count + 1;
      RETURN mine + 1;
    END $$`);

  const owner: User = { role: 'owner', key: 'owner', name: 'Owner', limit: ownerPerDay };
  const invited = (row: { id: number; name: string; daily_limit: number }): User =>
    ({ role: 'invited', key: `code:${row.id}`, name: row.name, limit: row.daily_limit });
  const sign = (text: string) => createHmac('sha256', sessionKey).update(text).digest('base64url');

  return {
    sessionSeconds: SESSION_DAYS * 86_400,

    async login(code: string): Promise<User | null> {
      const hash = sha(normal(code));
      if (timingSafeEqual(hash, adminHash)) return owner;
      const { rows } = await pool.query('SELECT id, name, daily_limit FROM access_codes WHERE code_hash = $1 AND active', [hash.toString('hex')]);
      return rows[0] ? invited(rows[0]) : null;
    },
    // The session is a signed text, so nobody can change it. It does not contain the code.
    session(user: User): string {
      const text = `${user.key}.${Math.floor(now().getTime() / 1000) + SESSION_DAYS * 86_400}`;
      return `${text}.${sign(text)}`;
    },
    async fromSession(session: string | undefined): Promise<User | null> {
      const [key, expires, signature] = session?.split('.') ?? [];
      if (!key || !expires || !signature) return null;
      if (!timingSafeEqual(sha(signature), sha(sign(`${key}.${expires}`))) || Number(expires) * 1000 < now().getTime()) return null;
      if (key === 'owner') return owner;
      // Look it up every time, so a code that is turned off stops at once.
      const { rows } = await pool.query('SELECT id, name, daily_limit FROM access_codes WHERE id = $1 AND active', [Number(key.slice(5))]);
      return rows[0] ? invited(rows[0]) : null;
    },
    async take(user: User): Promise<Take> {
      const { rows } = await pool.query('SELECT take_request($1, $2, $3, $4, $5) AS used', [today(), user.key, user.limit, allPerDay, allPerDay - keptForOwner]);
      const used = Number(rows[0].used);
      return used > 0 ? { ok: true, used } : { ok: false, reason: used === -1 ? 'person' : 'day' };
    },
    async usedToday(user: User): Promise<number> {
      const { rows } = await pool.query('SELECT count FROM daily_usage WHERE day = $1 AND who = $2', [today(), user.key]);
      return rows[0]?.count ?? 0;
    },
    async invite(name: string, dailyLimit: number): Promise<{ id: number; code: string }> {
      const code = newCode(); // shown once: the database keeps only its hash
      const { rows } = await pool.query('INSERT INTO access_codes (name, code_hash, daily_limit) VALUES ($1, $2, $3) RETURNING id',
        [name, sha(normal(code)).toString('hex'), dailyLimit]);
      return { id: rows[0].id, code };
    },
    async setActive(id: number, active: boolean): Promise<boolean> {
      return Boolean((await pool.query('UPDATE access_codes SET active = $2 WHERE id = $1 RETURNING id', [id, active])).rows.length);
    },
    async overview() {
      const [codes, days, mine] = await Promise.all([
        pool.query(`SELECT c.id, c.name, c.daily_limit AS "dailyLimit", c.active,
            coalesce(sum(u.count) FILTER (WHERE u.day = $1), 0)::int AS "usedToday", coalesce(sum(u.count), 0)::int AS "usedTotal"
          FROM access_codes c LEFT JOIN daily_usage u ON u.who = 'code:' || c.id GROUP BY c.id ORDER BY c.id DESC`, [today()]),
        pool.query(`SELECT day::text AS day, sum(count)::int AS count FROM daily_usage WHERE day > $1::date - 7 GROUP BY day ORDER BY day DESC`, [today()]),
        this.usedToday(owner),
      ]);
      const total: number = days.rows.find((d) => d.day === today())?.count ?? 0;
      return { today: { total, limit: allPerDay, owner: mine, ownerLimit: ownerPerDay }, days: days.rows as { day: string; count: number }[], codes: codes.rows as Invite[] };
    },
  };
}
export type Access = Awaited<ReturnType<typeof createAccess>>;
