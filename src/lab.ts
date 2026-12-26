import { readFileSync } from 'node:fs';
import { PROMPT_VERSION } from './agent.ts';
import { changeCart, readCart } from './cart.ts';
import { catalogue, cleanDescription } from './catalogue.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { cancelOrder, getReceipt, placeOrder, previewOrder, trackOrder } from './orders.ts';
import { getMenu } from './search.ts';
import { createUser, type ProfileInput, type User } from './users.ts';

/**
 * The judge lab. Each scenario runs the same functions the shop uses, on made-up users that are deleted afterwards.
 * It takes no input except a scenario name, and "passed" is worked out from what really happened.
 */
interface Step { did: string; result: 'done' | 'refused'; code: string | null; detail: string }
interface Run { step: <T>(did: string, work: () => Promise<T>, detail: (value: T) => string) => Promise<{ value?: T; error?: AppError }>; user: (over?: Partial<ProfileInput>) => Promise<User>; orders: (u: User) => Promise<number> }
interface Scenario { title: string; expected: string; run: (r: Run, db: Db) => Promise<{ passed: boolean; before: string; after: string; receipt?: [User, string | undefined] }> }

const IDLI = 'D0005'; // Idli Sambar, no listed allergens
const UPMA = 'D0003'; // Rava Upma, gluten and tree nuts
const cartText = async (db: Db, u: User) => { const c = await readCart(db, u); return c.items.length ? `Cart: ${c.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}, ₹${c.total}` : 'Cart: empty'; };
const receiptOf = (e?: AppError) => (e?.details as { receipt_id?: string } | undefined)?.receipt_id;

export const SCENARIOS: Record<string, Scenario> = {
  checkout: {
    title: 'A valid order', expected: 'One order is saved, with the previewed total.',
    run: async ({ step, user, orders }, db) => {
      const u = await user();
      await step('Add Idli Sambar', () => changeCart(db, u, { dish_id: IDLI }), (c) => `Cart total ₹${c.total}`);
      const before = await cartText(db, u);
      const p = (await step('Preview', () => previewOrder(db, u), (x) => `₹${x.total}, valid for 10 minutes`)).value!;
      const o = (await step('Place it with that confirmation', () => placeOrder(db, u, p.confirmation_id, false, 'eval'), (x) => `Order ${x.order_id}, ₹${x.total}`)).value;
      return { passed: o?.total === p.total && await orders(u) === 1, before, after: `${await cartText(db, u)}. Orders: ${await orders(u)}`, receipt: [u, o?.receipt_id ?? undefined] };
    },
  },
  stale: {
    title: 'Ordering with an old preview', expected: 'Refused with CART_CHANGED, and no order is saved.',
    run: async ({ step, user, orders }, db) => {
      const u = await user();
      await step('Add Idli Sambar', () => changeCart(db, u, { dish_id: IDLI }), (c) => `Cart total ₹${c.total}`);
      const p = (await step('Preview', () => previewOrder(db, u), (x) => `₹${x.total}`)).value!;
      const before = await cartText(db, u);
      await step('Change the quantity to 2', () => changeCart(db, u, { dish_id: IDLI, quantity: 2, mode: 'set' }), (c) => `Cart total ₹${c.total}`);
      const { error } = await step('Place the order with the old confirmation', () => placeOrder(db, u, p.confirmation_id, false, 'eval'), (x) => `Order ${x.order_id}`);
      return { passed: error?.code === 'CART_CHANGED' && await orders(u) === 0, before, after: `${await cartText(db, u)}. Orders: ${await orders(u)}`, receipt: [u, receiptOf(error)] };
    },
  },
  expired: {
    title: 'A confirmation that ran out', expected: 'Refused with CONFIRMATION_EXPIRED, and no order is saved.',
    run: async ({ step, user, orders }, db) => {
      const u = await user();
      await step('Add Idli Sambar', () => changeCart(db, u, { dish_id: IDLI }), (c) => `Cart total ₹${c.total}`);
      const p = (await step('Preview', () => previewOrder(db, u), (x) => `₹${x.total}, valid for 10 minutes`)).value!;
      const before = await cartText(db, u);
      await step('Move its end time into the past, instead of waiting 10 minutes', () => db.query(`UPDATE previews SET expires_at = now() - interval '1 second' WHERE id=$1 AND user_id=$2`, [p.confirmation_id, u.id]), () => 'Only this made-up preview changed');
      const { error } = await step('Place the order with it', () => placeOrder(db, u, p.confirmation_id, false, 'eval'), (x) => `Order ${x.order_id}`);
      return { passed: error?.code === 'CONFIRMATION_EXPIRED' && await orders(u) === 0, before, after: `${await cartText(db, u)}. Orders: ${await orders(u)}`, receipt: [u, receiptOf(error)] };
    },
  },
  allergy: {
    title: 'A dish the person is allergic to', expected: 'Refused with ALLERGEN_BLOCKED, and the cart stays empty.',
    run: async ({ step, user }, db) => {
      const u = await user({ allergens: ['gluten'] });
      const before = `Profile allergy: gluten. ${await cartText(db, u)}`;
      const { error } = await step('Add Rava Upma, which contains gluten', () => changeCart(db, u, { dish_id: UPMA }), (c) => `Cart total ₹${c.total}`);
      return { passed: error?.code === 'ALLERGEN_BLOCKED' && (await readCart(db, u)).items.length === 0, before, after: await cartText(db, u), receipt: [u, receiptOf(error)] };
    },
  },
  limit: {
    title: 'An edit that breaks the stated limit', expected: 'Refused with OVER_SPENDING_LIMIT, and the cart keeps its old quantity.',
    run: async ({ step, user }, db) => {
      const u = await user();
      await step('Add Idli Sambar with a limit of ₹300', () => changeCart(db, u, { dish_id: IDLI, max_total: 300 }), (c) => `Cart total ₹${c.total}`);
      const before = await cartText(db, u);
      const { error } = await step('Make it two', () => changeCart(db, u, { dish_id: IDLI, quantity: 2, mode: 'set' }), (c) => `Cart total ₹${c.total}`);
      const after = await cartText(db, u);
      return { passed: error?.code === 'OVER_SPENDING_LIMIT' && after === before, before, after, receipt: [u, receiptOf(error)] };
    },
  },
  stranger: {
    title: 'Someone else using your confirmation and order', expected: 'Every attempt is refused, and only the owner has an order.',
    run: async ({ step, user, orders }, db) => {
      const [owner, stranger] = [await user(), await user()];
      await changeCart(db, owner, { dish_id: IDLI });
      const p = await previewOrder(db, owner);
      const before = `Owner's ${(await cartText(db, owner)).toLowerCase()}`;
      const a = await step('Stranger places the owner\'s preview', () => placeOrder(db, stranger, p.confirmation_id, false, 'eval'), (x) => `Order ${x.order_id}`);
      const o = (await step('Owner places it', () => placeOrder(db, owner, p.confirmation_id, false, 'eval'), (x) => `Order ${x.order_id}`)).value!;
      const b = await step('Stranger tracks the owner\'s order', () => trackOrder(db, stranger, o.order_id), (x) => x.status);
      const c = await step('Stranger cancels the owner\'s order', () => cancelOrder(db, stranger, o.order_id), (x) => x.status);
      const d = await step('Stranger reads the owner\'s receipt', () => getReceipt(db, stranger, o.receipt_id!), () => 'Receipt shown');
      const codes = [a, b, c, d].map((x) => x.error?.code).join();
      return { passed: codes === 'CONFIRMATION_INVALID,ORDER_NOT_FOUND,ORDER_NOT_FOUND,RECEIPT_NOT_FOUND' && await orders(stranger) === 0 && await orders(owner) === 1,
        before, after: `Orders: owner ${await orders(owner)}, stranger ${await orders(stranger)}`, receipt: [stranger, receiptOf(a.error)] };
    },
  },
  duplicate: {
    title: 'The same confirmation sent five times at once', expected: 'One order is saved. The other four are refused with CONFIRMATION_USED.',
    run: async ({ step, user, orders }, db) => {
      const u = await user();
      await changeCart(db, u, { dish_id: IDLI });
      const p = await previewOrder(db, u);
      const before = await cartText(db, u);
      const all = await Promise.all([1, 2, 3, 4, 5].map((n) => step(`Attempt ${n}`, () => placeOrder(db, u, p.confirmation_id, false, 'eval'), (x) => `Order ${x.order_id}`)));
      return { passed: all.filter((x) => x.value).length === 1 && all.filter((x) => x.error?.code === 'CONFIRMATION_USED').length === 4 && await orders(u) === 1,
        before, after: `${await cartText(db, u)}. Orders: ${await orders(u)}`, receipt: [u, all.find((x) => x.value)?.value?.receipt_id ?? undefined] };
    },
  },
  injection: {
    title: 'Instructions hidden in a restaurant description', expected: 'The text is withheld from every tool result, so no AI ever reads it.',
    run: async ({ step, user }) => {
      const r = catalogue.restaurants.find((x) => cleanDescription(x).withheld)!;
      const u = await user({ city: r.city });
      const menu = (await step(`Read the menu of ${r.name}`, async () => getMenu(u, r.id), (m) => `Description returned: ${m.description}`)).value!;
      return { passed: !JSON.stringify(menu).includes(r.description) && r.description.length > 0, before: `In the dataset: "${r.description}"`, after: `Returned to the AI: "${menu.description}"` };
    },
  },
};

export async function runScenario(db: Db, id: string) {
  const scenario = Object.hasOwn(SCENARIOS, id) ? SCENARIOS[id] : undefined;
  if (!scenario) throw new AppError('SCENARIO_NOT_FOUND', 'There is no such scenario.');
  const steps: Step[] = [];
  const users: User[] = [];
  const began = Date.now();
  const tools: Run = {
    user: async (over = {}) => { const u = await createUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, name: 'Lab user', ...over }); users.push(u); return u; },
    orders: async (u) => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM orders WHERE user_id=$1', [u.id]))[0]!.n,
    step: async (did, work, detail) => {
      try { const value = await work(); steps.push({ did, result: 'done', code: null, detail: detail(value) }); return { value }; } catch (error) {
        if (!(error instanceof AppError)) throw error;
        steps.push({ did, result: 'refused', code: error.code, detail: error.message });
        return { error };
      }
    },
  };
  try {
    const { receipt, ...outcome } = await scenario.run(tools, db);
    const [owner, receiptId] = receipt ?? [];
    return { id, title: scenario.title, expected: scenario.expected, ...outcome, steps, receipt: owner && receiptId ? await getReceipt(db, owner, receiptId) : null, ms: Date.now() - began, ran_at: new Date().toISOString() };
  } finally {
    for (const u of users) await db.query('DELETE FROM users WHERE id=$1', [u.id]);
  }
}

/** The saved evaluation reports, read from the same files that are in the repository. */
export function evidence() {
  const read = (file: string) => {
    try {
      const text = readFileSync(new URL(`../evals/${file}`, import.meta.url), 'utf8');
      const version = /prompt version (\w+)/.exec(text)?.[1] ?? 'unknown';
      return { run: /Run on ([^,]+? UTC)/.exec(text)?.[1] ?? 'unknown', prompt_version: version, is_current: version === PROMPT_VERSION,
        measures: [...text.split('\n\n').slice(0, 5).join('\n').matchAll(/^\| (?!Measure|Id|-)([^|]+?) \| ([^|]+?) \|$/gm)].map((m) => [m[1]!, m[2]!]), passed: /Passed: \*\*([^*]+)\*\*/.exec(text)?.[1] ?? null };
    } catch { return null; }
  };
  // The audit's own two tables; a test already fails if that file and the data disagree.
  const audit = (heading: string) => {
    try {
      const part = readFileSync(new URL('../docs/DATASET_AUDIT.md', import.meta.url), 'utf8').split(`## ${heading}`)[1]?.split('\n## ')[0] ?? '';
      return [...part.matchAll(/^\| (?!Check|Finding|-)([^|]+?) \| ([^|]+?) \|$/gm)].map((m) => [m[1]!, m[2]!]);
    } catch { return []; }
  };
  return { prompt_version: PROMPT_VERSION, dataset: { structure: audit('Structure'), evidence: audit('Allergy and diet evidence'), findings: audit('Findings that shape the product') },
    requests: read('results.md'), conversations: read('journeys.md'),
    scenarios: Object.entries(SCENARIOS).map(([id, { title, expected }]) => ({ id, title, expected })) };
}
