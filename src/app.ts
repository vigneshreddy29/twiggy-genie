import { requireBearerAuth } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, OAuthError, OAuthErrorCode, type AuthInfo } from '@modelcontextprotocol/server';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as z from 'zod/v4';
import { connectTools, newChat, PROMPT_VERSION, runTurn, wantsToOrder, type AgentEvent, type ChatState } from './agent.ts';
import { changeCart, clearCart, readCart } from './cart.ts';
import { endLimits, listConstraints, readLimits, recordConstraints, removeConstraint, searchFor, type Source } from './constraints.ts';
import { limitChanges, limitsEnded } from './limits.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import type { Model } from './llm.ts';
import { buildMcpServer, cartInput, searchInput } from './mcp.ts';
import { newsSince, cancelOrder, orderFrom, orderNews, placeOrder, previewOrder, trackOrder, getReceipt } from './orders.ts';
import { listReceipts } from './receipts.ts';
import { evidence, runScenario } from './lab.ts';
import { MAX_QUANTITY_EACH } from './allocate.ts';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { catalogue, cities } from './catalogue.ts';
import { LABELLED } from './safety.ts';
import { changeGroup, changeOwnEntry, choose, createGroup, placesToChoose, readChoices, join, peek, propose, readGroup, removeMember, latestGroup } from './groups.ts';
import { getMenu, readAs } from './search.ts';
import { changeUsual, readUsual } from './usual.ts';
import { createUser, issueToken, logIn, revokeAssistants, revokeToken, updateProfile, verifyToken, type TokenKind, type User } from './users.ts';

const HTTP_STATUS: Record<string, number> = {
  BAD_LOGIN: 401, LOGIN_REQUIRED: 401, PERSON_ONLY: 403, CONSTRAINT_NOT_FOUND: 404, CONTRADICTORY_FILTERS: 400, INVALID_LOCATION: 400, RESTAURANT_NOT_FOUND: 404, DISH_NOT_FOUND: 404, ORDER_NOT_FOUND: 404, RECEIPT_NOT_FOUND: 404, SCENARIO_NOT_FOUND: 404, NOT_FOUND: 404, GROUP_NOT_FOUND: 404, MEMBER_NOT_FOUND: 404,
  INVALID_DIET: 400, INVALID_CITY: 400, INVALID_INPUT: 400, TOO_MANY_REQUESTS: 429,
};

const profileShape = z.object({
  diet: z.string().max(20), allergens: z.array(z.string().max(40)).max(20).optional(), city: z.string().max(60),
  budget: z.number().int().positive().max(100_000).optional(), address: z.string().max(200).optional(), name: z.string().max(60).optional(),
  lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
});
const loginShape = z.object({ email: z.email().max(200), password: z.string().min(8).max(200) });

const taste = z.enum(['spicy', 'mild']).nullable().optional();
const portions = z.number().int().min(1).max(MAX_QUANTITY_EACH).optional();
const groupShape = z.object({ budget: z.number().int().positive().max(20_000), max_eta_minutes: z.number().int().positive().max(300).nullable().optional(), shared_dish: z.boolean().optional() });
const picksShape = z.object({ picks: z.array(z.object({ dish_id: z.string().max(20), quantity: z.number().int().min(1).max(MAX_QUANTITY_EACH) })).max(5) });
const memberShape = z.object({ name: z.string().trim().min(1).max(40), diet: z.string().max(20), allergens: z.array(z.string().max(40)).max(20).optional(), prefers: taste, quantity: portions });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw new AppError('INVALID_INPUT', result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
}

/** Counts per user when logged in, so people sharing one office network do not block each other; otherwise per address. */
function limiter(perMinute: number) {
  let hits = new Map<string, number>();
  setInterval(() => { hits = new Map(); }, 60_000).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const who: string = (res.locals.user as User | undefined)?.id ?? req.ip ?? '';
    const count = (hits.get(who) ?? 0) + 1;
    hits.set(who, count);
    if (count > perMinute) res.set('retry-after', '60');
    next(count > perMinute ? new AppError('TOO_MANY_REQUESTS', 'Too many requests. Wait a minute and try again.') : undefined);
  };
}

/** How often an open page's connection looks for order news. */
const NEWS_EVERY_MS = 5000;
const cookieToken = (req: Request) => /(?:^|;\s*)twiggy=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];

export function createApp(db: Db, model?: Model) {
  const app = express();
  // How many proxies stand in front, so limits count the visitor. Too few counts a shared proxy; too many believes an invented address.
  app.set('trust proxy', Number(process.env.PROXY_HOPS ?? 1));
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use((_req, res, next) => {
    res.set({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'permissions-policy': 'geolocation=(self)', // the page may ask where someone is; anything embedded may not
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    next();
  });

  // Does not touch the database, so uptime checks do not use up its free monthly hours.
  // The host asks /healthz all day, so it must not keep the database awake. /readyz is for a person or a release check.
  app.get('/healthz', (_req, res) => { res.json({ ok: true }); });
  app.get('/readyz', limiter(30), async (_req, res) => {
    const ready = await db.query('SELECT 1').then(() => true, () => false);
    res.status(ready ? 200 : 503).json({ ready });
  });

  // --- MCP ---
  const mcp = toNodeHandler(createMcpHandler(({ authInfo }) => buildMcpServer(db, authInfo!.extra!.user as User, authInfo!.extra!.kind as TokenKind)));
  const bearer = requireBearerAuth({
    verifier: {
      async verifyAccessToken(token): Promise<AuthInfo> {
        const found = await verifyToken(db, token);
        // A browser session is not accepted here, so a stolen cookie value cannot drive the MCP server.
        if (!found || found.kind === 'session') throw new OAuthError(OAuthErrorCode.InvalidToken, 'Unknown or expired token');
        return { token, clientId: found.user.id, scopes: [], expiresAt: Math.floor(found.expiresAt.getTime() / 1000), extra: { user: found.user, kind: found.kind } };
      },
    },
  });
  // Generous for any assistant (Genie uses it too), but one runaway client cannot slow everyone down.
  app.all('/mcp', bearer, (req, res, next) => { res.locals.user = req.auth!.extra!.user; next(); }, limiter(600), (req, res) => void mcp(req, res, req.body));

  app.post('/api/eval/token', limiter(300), async (req, res) => {
    const user = await createUser(db, parse(profileShape, req.body));
    res.json({ token: await issueToken(db, user.id, 'eval') });
  });

  // --- Accounts ---
  app.get('/api/choices', (_req, res) => {
    // With the city centres the browser finds the nearest one itself, so nobody's coordinates need to be sent here.
    res.json({ cities: cities.map((c) => c.name).sort(), places: cities.toSorted((a, b) => a.name.localeCompare(b.name)), diets: ['nonveg', 'eggetarian', 'veg', 'jain'], allergens: [...LABELLED, 'fish'].sort() });
  });
  const startSession = async (res: Response, user: User) => {
    res.cookie('twiggy', await issueToken(db, user.id, 'session'), {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 14 * 86_400_000,
    });
    res.json({ user });
  };
  app.post('/api/signup', limiter(20), async (req, res) => {
    const input = parse(profileShape.extend(loginShape.shape), req.body);
    await startSession(res, await createUser(db, input, input));
  });
  // Someone who wants to look around first. Same rules, own cart; without an email the account cannot be opened again later.
  app.post('/api/guest', limiter(20), async (req, res) => { await startSession(res, await createUser(db, parse(profileShape, req.body))); });
  app.post('/api/login', limiter(20), async (req, res) => {
    const { email, password } = parse(loginShape, req.body);
    await startSession(res, await logIn(db, email, password));
  });
  app.post('/api/logout', async (req, res) => {
    const token = cookieToken(req);
    if (token) await revokeToken(db, token);
    res.clearCookie('twiggy').json({ ok: true });
  });

  // --- Everything below needs a logged-in user ---
  // --- For people with a group link. No account: the link opens the group, and a private key opens only your own entry. ---
  const memberKey = (req: Request) => req.get('x-member-key') ?? '';
  app.get('/api/join/:code', limiter(200), async (req, res) => { res.json(await peek(db, String(req.params.code))); });
  app.post('/api/join/:code', limiter(200), async (req, res) => { res.json(await join(db, String(req.params.code), parse(memberShape, req.body))); });
  app.put('/api/join/:code/me', limiter(200), async (req, res) => { res.json(await changeOwnEntry(db, String(req.params.code), memberKey(req), parse(memberShape, req.body))); });
  app.delete('/api/join/:code/me', limiter(200), async (req, res) => { res.json(await changeOwnEntry(db, String(req.params.code), memberKey(req), null)); });

  const friend = (req: Request) => ({ code: String(req.params.code), key: memberKey(req) });
  app.get('/api/join/:code/me/menu', limiter(200), async (req, res) => { res.json(await readChoices(db, friend(req))); });
  app.put('/api/join/:code/me/picks', limiter(200), async (req, res) => { res.json(await choose(db, friend(req), parse(picksShape, req.body).picks)); });

  // --- For judges: fixed scenarios on made-up users, and the saved reports. ---
  app.get('/api/evidence', limiter(60), (_req, res) => { res.json(evidence()); });
  app.post('/api/lab/:scenario', limiter(30), async (req, res) => { res.json(await runScenario(db, String(req.params.scenario))); });

  const api = express.Router();
  api.use(async (req, res, next) => {
    const token = cookieToken(req) ?? /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const found = token ? await verifyToken(db, token) : undefined;
    if (!found) throw new AppError('LOGIN_REQUIRED', 'Please log in.');
    res.locals.user = found.user;
    res.locals.kind = found.kind;
    res.locals.token = token;
    next();
  });
  const me = (res: Response) => res.locals.user as User;
  const kind = (res: Response) => res.locals.kind as TokenKind;
  const source = (res: Response): Source => (kind(res) === 'session' ? 'app' : 'assistant');
  /** Anything that loosens a rule needs the person's own browser login. An assistant's token is refused. */
  const personOnly = (_req: Request, res: Response, next: NextFunction) =>
    next(kind(res) === 'session' ? undefined : new AppError('PERSON_ONLY', 'Only the account owner can do this, on their own screen.'));

  // Past orders are the person's own business, so outside assistants cannot read or change this.
  api.get('/usual', personOnly, async (_req, res) => { res.json(await readUsual(db, me(res))); });
  api.put('/usual', personOnly, async (req, res) => { res.json(await changeUsual(db, me(res), parse(z.object({ enabled: z.boolean().optional(), clear: z.boolean().optional() }), req.body))); });
  api.get('/me', (_req, res) => { res.json({ user: me(res) }); });
  api.put('/me', personOnly, async (req, res) => { res.json({ user: await updateProfile(db, me(res).id, parse(profileShape.partial(), req.body)) }); });
  api.post('/mcp-token', personOnly, limiter(10), async (_req, res) => { res.json({ token: await issueToken(db, me(res).id, 'mcp') }); });
  api.delete('/mcp-token', personOnly, async (_req, res) => { await revokeAssistants(db, me(res).id); res.json({ ok: true }); });
  api.get('/constraints', async (_req, res) => { res.json(await listConstraints(db, me(res))); });
  api.delete('/constraints/:id', personOnly, async (req, res) => { await removeConstraint(db, me(res), String(req.params.id)); res.json(await listConstraints(db, me(res))); });
  api.post('/search', async (req, res) => {
    const filters = parse(searchInput, req.body ?? {});
    res.json({ ...await searchFor(db, me(res), filters, source(res)), asked: readAs(filters) });
  });
  api.get('/restaurants/:id/menu', async (req, res) => {
    const limits = await readLimits(db, me(res).id);
    res.json(getMenu(me(res), req.params.id, limits.avoid_allergens, limits.diet));
  });
  // The screen also needs to know if a cart was left behind in another city. The MCP tool's answer stays as it is.
  api.get('/cart', async (_req, res) => {
    const cart = await readCart(db, me(res));
    const city = cart.restaurant_id ? catalogue.restaurant.get(cart.restaurant_id)!.city : null;
    res.json({ ...cart, restaurant_city: city, deliver_to: me(res).city, deliverable: city === null || city === me(res).city });
  });
  api.post('/cart', async (req, res) => { res.json(await changeCart(db, me(res), parse(cartInput, req.body), source(res))); });
  // The person clearing their own cart also ends this order's limits. Allergies stay until removed one by one.
  api.delete('/cart', async (_req, res) => {
    await db.tx((sql) => clearCart(sql, me(res).id, kind(res) === 'session'));
    res.json(await readCart(db, me(res)));
  });
  // --- Genie ---
  // A yes typed here places an order as the person's own words, so only their own login may use this chat. An assistant's
  // token cannot speak, read, or leave a preview waiting for the person to approve. Assistants use /mcp, which records what they are.
  api.use('/chat', personOnly);
  const readChat = async (userId: string) =>
    (await db.query<{ state: ChatState }>('SELECT state FROM chats WHERE user_id=$1', [userId]))[0]?.state ?? newChat();
  const rulesMark = async (user: User) => `${user.version}.${(await readLimits(db, user.id)).version}.${user.city}`;
  const lastOrderAt = async (userId: string) =>
    (await db.query<{ placed_at: Date }>('SELECT placed_at FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT 1', [userId]))[0]?.placed_at.toISOString();
  const talking = new Map<string, string>(); // user id to the message being answered

  api.get('/chat', async (_req, res) => {
    const answering = talking.get(me(res).id) ?? null; // Read first: an answer that ends during this request is then already saved.
    const { history, pending, turns = 0 } = await readChat(me(res).id);
    const since = history.find((h) => h.at)?.at;
    const last = history.at(-1);
    // A way out belongs to the rules it was worked out for. After an order, or a change of rules, profile or city, it is only history.
    const offersOpen = Boolean(last?.view?.rules_mark && last.view.rules_mark === await rulesMark(me(res)) && !((await lastOrderAt(me(res).id) ?? '') > last.at!));
    // Offer a yes only while that preview can still be ordered. If it changed or ran out, asking would mislead.
    const [shown] = pending ? await db.query<{ receipt_id: string }>('SELECT receipt_id FROM previews WHERE id=$1 AND user_id=$2', [pending.confirmation_id, me(res).id]) : [];
    res.json({ history, waiting_for_yes: Boolean(shown && (await getReceipt(db, me(res), shown.receipt_id)).now === 'awaiting_confirmation'), answering, turns,
      offers_open: offersOpen, news: since ? await newsSince(db, me(res), since) : [] });
  });
  api.delete('/chat', async (_req, res) => {
    await db.query('DELETE FROM chats WHERE user_id=$1', [me(res).id]);
    res.json({ ok: true });
  });
  api.post('/chat', limiter(20), async (req, res) => {
    const user = me(res);
    const { message } = parse(z.object({ message: z.string().trim().min(1).max(1000) }), req.body);
    if (!model) throw new AppError('CHAT_UNAVAILABLE', 'Genie is not connected to an AI model yet. The menu and cart still work.');
    if (talking.has(user.id)) throw new AppError('CHAT_BUSY', 'Genie is still answering your last message.');
    talking.set(user.id, message);

    // Genie is an ordinary MCP client with its own short-lived token. It gets no shortcut around the rules.
    let token: string | undefined;
    let tools: Awaited<ReturnType<typeof connectTools>> | undefined;
    const start = Date.now();
    // One line per turn for diagnosis. It holds no message text, address, allergy, token or user id.
    const log: Record<string, unknown> = { event: 'chat', id: randomUUID(), prompt: PROMPT_VERSION, tools: [] as string[] };
    const send = (event: AgentEvent | { type: 'error'; message: string }) => {
      if (event.type === 'tool') (log.tools as string[]).push(event.ok ? event.name : `${event.name}:refused`);
      if (event.type === 'fallback') log.fallback = true;
      if (event.type === 'done') Object.assign(log, event.usage);
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    try {
      const state = await readChat(user.id);
      const confirming = state.pending?.confirmation_id;
      token = await issueToken(db, user.id, 'genie');
      tools = await connectTools(`http://127.0.0.1:${req.socket.localPort}/mcp`, token);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', 'x-turn': String((state.turns ?? 0) + 1) });
      try {
        state.seen = state.seen.filter((d) => catalogue.restaurant.get(catalogue.dish.get(d.dish_id)?.restaurant_id ?? '')?.city === user.city);
        // Code saves the limits in this message before the AI sees it, so they hold everywhere even if the AI forgets them.
        const changes = limitChanges(message, await readLimits(db, user.id), wantsToOrder(message));
        const over = limitsEnded(message).filter((type) => changes[type] === undefined);
        await endLimits(db, user, over);
        await recordConstraints(db, user, changes, 'chat');
        if (over.length || Object.keys(changes).length) send({ type: 'cart' });
        await runTurn(state, message, tools, model, send, user.city, (await readUsual(db, user)).suggestions, await lastOrderAt(user.id));
        const view = state.history.at(-1)?.view;
        if (view) {
          view.active = (await listConstraints(db, user)).active.map(({ id, type, value }) => ({ id: String(id), type, value }));
          view.rules_mark = await rulesMark(user);
        }
        state.turns = (state.turns ?? 0) + 1;
      } catch (error) {
        log.error = error instanceof Error ? error.message : 'unknown';
        // The order may have been saved even though the answer was lost, so look before saying anything about it.
        const placed = confirming ? await orderFrom(db, user, confirming) : undefined;
        if (placed) send({ type: 'order', order: placed });
        send({ type: 'error', message: placed
          ? `Your order ${placed.order_id} was placed, but Genie was interrupted. There is no need to order again.`
          : 'Genie could not answer just now. Your cart is saved and nothing was ordered. Please try again.' });
      }
      await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb) ON CONFLICT (user_id) DO UPDATE SET state=EXCLUDED.state',
        [user.id, JSON.stringify(state)]);
      res.end();
    } finally {
      console.log(JSON.stringify({ ...log, ms: Date.now() - start }));
      talking.delete(user.id);
      await tools?.close().catch(() => {});
      if (token) await revokeToken(db, token);
    }
  });

  // --- Group orders. Only the person signed in can run one; an assistant cannot create a group or speak for its members. ---
  api.post('/groups', personOnly, limiter(20), async (req, res) => { res.json(await createGroup(db, me(res), parse(groupShape, req.body))); });
  api.get('/groups', personOnly, async (_req, res) => { res.json({ group: await latestGroup(db, me(res)) }); });
  api.get('/groups/:id', personOnly, async (req, res) => { res.json(await readGroup(db, me(res), String(req.params.id))); });
  api.patch('/groups/:id', personOnly, async (req, res) => {
    const change = parse(groupShape.partial().extend({ restaurant_id: z.string().max(20).nullable().optional(), invite_open: z.boolean().optional(), close: z.boolean().optional(), host: z.object({ prefers: taste, quantity: portions }).optional() }), req.body);
    res.json(await changeGroup(db, me(res), String(req.params.id), change));
  });
  api.delete('/groups/:id/members/:member', personOnly, async (req, res) => { res.json(await removeMember(db, me(res), String(req.params.id), String(req.params.member))); });
  const hosting = (req: Request, res: Response) => ({ host: me(res), id: String(req.params.id) });
  api.get('/groups/:id/restaurants', personOnly, async (req, res) => { res.json(await placesToChoose(db, me(res), String(req.params.id))); });
  api.get('/groups/:id/menu', personOnly, async (req, res) => { res.json(await readChoices(db, hosting(req, res))); });
  api.put('/groups/:id/picks', personOnly, async (req, res) => { res.json(await choose(db, hosting(req, res), parse(picksShape, req.body).picks)); });
  api.post('/groups/:id/propose', personOnly, limiter(30), async (req, res) => {
    const { start_new_cart } = parse(z.object({ start_new_cart: z.boolean().optional() }), req.body ?? {});
    res.json(await propose(db, me(res), String(req.params.id), start_new_cart));
  });
  // Only the owner's own receipts. Someone else's id looks the same as one that does not exist.
  api.get('/receipts', async (_req, res) => { res.json(await listReceipts(db, me(res))); });
  api.get('/receipts/:id', async (req, res) => { res.json(await getReceipt(db, me(res), req.params.id)); });
  api.post('/orders/preview', async (_req, res) => { res.json(await previewOrder(db, me(res))); });
  api.post('/orders', async (req, res) => {
    const body = parse(z.object({ confirmation_id: z.string(), acknowledge_high_value: z.boolean().optional() }), req.body);
    res.json(await placeOrder(db, me(res), body.confirmation_id, body.acknowledge_high_value, kind(res)));
  });
  // Pushes each change of the latest order to its owner's page. The browser reconnects by itself and says what it saw last.
  api.get('/orders/events', personOnly, limiter(60), async (req, res) => {
    const user = me(res);
    await trackOrder(db, user); // Says clearly if there is nothing to follow, before the stream starts.
    let open = true;
    res.on('close', () => { open = false; });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    let turns = 0;
    // A quiet line keeps proxies from closing the connection. Logging out ends it.
    const goOn = async () => { if (open && ++turns % 3 === 0) res.write(': still here\n\n'); return open && Boolean(await verifyToken(db, res.locals.token)); };
    try {
      for await (const { id, order } of orderNews(db, user, req.get('last-event-id'), NEWS_EVERY_MS, goOn)) { if (!open) break; res.write(`id: ${id}\ndata: ${JSON.stringify(order)}\n\n`); }
    } catch (error) { console.error('order news stopped:', error instanceof Error ? error.message : 'unknown'); }
    res.end();
  });
  api.get('/orders/latest', async (_req, res) => { res.json(await trackOrder(db, me(res))); });
  api.get('/orders/:id', async (req, res) => { res.json(await trackOrder(db, me(res), req.params.id)); });
  api.post('/orders/:id/cancel', async (req, res) => { res.json(await cancelOrder(db, me(res), req.params.id)); });
  app.use('/api', api);
  app.use('/api', () => { throw new AppError('NOT_FOUND', 'There is no such address.'); });

  // The screens, once built with npm run build. Every page address opens the same app.
  const site = fileURLToPath(new URL('../dist/', import.meta.url));
  if (existsSync(site)) {
    app.use(express.static(site, { index: false, maxAge: '1y', immutable: true }));
    app.get('/{*page}', (_req, res) => { res.set('cache-control', 'no-cache').sendFile('index.html', { root: site }); });
  }

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof AppError)
      return void res.status(HTTP_STATUS[error.code] ?? 409).json({ error: { code: error.code, message: error.message, hint: error.hint, ...error.details } });
    const status = (error as { status?: number }).status;
    if (status && status < 500) return void res.status(status).json({ error: { code: 'INVALID_INPUT', message: 'The request could not be read.' } });
    console.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side.' } });
  });
  return app;
}
