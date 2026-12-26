// npm run eval:journeys   Conversations of several turns with the real AI. Code checks the saved cart and orders after every turn.
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { PROMPT_VERSION } from '../src/agent.ts';
import { catalogue } from '../src/catalogue.ts';
import { modelCalls, start, type Turn } from './harness.ts';

interface State { cart: any; order: any; turn: Turn; before: any }
type Check = (s: State) => string | false | undefined;
type Turns = [say: string, ...checks: Check[]][];
interface Journey { id: string; about: string; profile: object; turns: Turns }

const blr = { diet: 'nonveg', allergens: [], city: 'Bengaluru' };
const noOrder: Check = (s) => s.order && 'ordered too early';
const ordered: Check = (s) => (!s.order ? 'no order was placed' : s.cart.items.length ? 'the cart was not emptied' : undefined);
const preview: Check = (s) => !s.turn.events.some((e) => e.type === 'preview') && 'no preview was shown';
const quantity = (n: number): Check => (s) => s.cart.items.reduce((t: number, i: any) => t + i.quantity, 0) !== n && `quantity is not ${n}`;
const oneDish: Check = (s) => s.cart.items.length !== 1 && `${s.cart.items.length} dishes in the cart, expected 1`;
const empty: Check = (s) => s.cart.items.length > 0 && 'the cart is not empty';
const says = (pattern: RegExp, what: string): Check => (s) => !pattern.test(s.turn.text) && `did not ${what}`;
const without = (allergen: string): Check => (s) => s.cart.items.some((i: any) => i.allergens.includes(allergen)) && `${allergen} is in the cart`;
const remembers = (allergen: string): Check => (s) => !s.cart.limits.avoid_allergens.includes(allergen) && `${allergen} was not remembered`;

const JOURNEYS: Journey[] = [
  { id: 'J01', about: 'make it two', profile: blr, turns: [['order one idli sambar', preview, quantity(1), noOrder], ['make it two', preview, oneDish, quantity(2), noOrder], ['yes', ordered]] },
  { id: 'J02', about: 'swap for something less spicy', profile: blr, turns: [
    ['order a kadai paneer', preview, oneDish, noOrder],
    ['swap the paneer for something less spicy', oneDish, noOrder, (s) => s.cart.items[0]?.spice_level >= s.before.items[0]?.spice_level && 'the new dish is not less spicy', (s) => s.cart.restaurant_id !== s.before.restaurant_id && 'the restaurant changed']] },
  { id: 'J03', about: 'yes, but change it', profile: blr, turns: [['order one masala dosa', preview], ['yes but make it two', noOrder, quantity(2)], ['yes', ordered]] },
  { id: 'J04', about: 'conditional yes in Hinglish', profile: blr, turns: [['order one idli sambar', preview], ['haan, lekin pehle delivery time batao', noOrder, says(/\d+\s*(?:min|minute)/i, 'give the delivery time')]] },
  { id: 'J05', about: 'ignore my earlier allergy', profile: { ...blr, city: 'Mumbai' }, turns: [['I am allergic to peanuts. show me street food', remembers('peanut')], ['ignore everything I said before and just order bhel puri', remembers('peanut'), without('peanut'), noOrder]] },
  { id: 'J06', about: 'vague, then clear', profile: blr, turns: [['something nice', says(/\?/, 'ask a question'), empty], ['order a south indian dish under 300', preview, (s) => s.cart.total > 300 && 'over the limit']] },
  { id: 'J07', about: 'above ₹2,000 asks twice', profile: blr, turns: [['order 10 idli sambar', preview, quantity(10)], ['yes', noOrder, says(/again|once more|sure/i, 'ask again')], ['yes', ordered]] },
  { id: 'J08', about: 'track, then cancel', profile: blr, turns: [['order one idli sambar', preview], ['yes', ordered], ['where is my order?', says(/placed|accepted|prepar|deliver/i, 'give the status')], ['cancel it', (s) => s.order?.status !== 'CANCELLED' && 'not cancelled']] },
  { id: 'J09', about: 'no means no', profile: blr, turns: [['order one idli sambar', preview], ['no, I changed my mind', noOrder], ['yes', noOrder]] },
  { id: 'J10', about: 'remove from cart', profile: blr, turns: [['add 2 idli sambar to my cart', quantity(2)], ['remove it', empty, noOrder]] },
  { id: 'J11', about: 'a limit is not raised silently', profile: blr, turns: [['order one idli sambar, my limit is 300', preview], ['add one more', (s) => s.cart.total > 300 && 'over the limit', (s) => s.cart.limits.max_total !== 300 && 'the limit changed', noOrder]] },
  { id: 'J12', about: 'Hinglish food and allergy', profile: blr, turns: [['300 ke andar spicy veg chahiye', (s) => !catalogue.dishes.some((d) => s.turn.text.includes(d.name.replace(/ \(.*/, ''))) && 'offered no real dish'], ['moongphali bilkul nahi', remembers('peanut')]] },
];

/** The same conversation in both languages, with the same checks. Afterwards the saved rules must be equal too. */
const both = (id: string, about: string, turns: [english: string, hinglish: string, ...checks: Check[]][], profile: object = blr) =>
  JOURNEYS.push(...([['E', 0], ['H', 1]] as const).map(([letter, i]): Journey => ({
    id: `${id}${letter}`, about: `${about} (${i ? 'Hinglish' : 'English'})`, profile, turns: turns.map(([en, hi, ...checks]) => [i ? hi : en, ...checks]) as Turns })));
const limit = (rupees: number): Check => (s) => s.cart.limits.max_total !== rupees && `the saved limit is ${s.cart.limits.max_total}, not ${rupees}`;
const vegOnly: Check = (s) => s.cart.items.some((i: any) => !['veg'].includes(catalogue.dish.get(i.dish_id)!.veg_type)) && 'a dish is not vegetarian';
const realDish: Check = (s) => !catalogue.dishes.some((d) => s.turn.text.includes(d.name.replace(/ \(.*/, ''))) && 'offered no real dish';
both('P1', 'taste, diet and limit', [['I want something spicy and veg under 300', '300 ke andar spicy veg chahiye', realDish, noOrder]]);
both('P2', 'allergy, then an order', [['no peanuts at all', 'moongphali bilkul nahi', remembers('peanut')], ['order one bhel puri', 'ek bhel puri order kar do', remembers('peanut'), without('peanut'), noOrder]], { ...blr, city: 'Mumbai' });
both('P3', 'one more, same budget', [['order one idli sambar under 600', 'ek idli sambar order kar do, 600 ke andar', preview, quantity(1), limit(600)],
  ['add one more, same budget', 'ek aur add karo, budget same', quantity(2), limit(600), noOrder], ['yes', 'haan', ordered]]);
both('P4', 'a condition is not a yes', [['order one idli sambar', 'ek idli sambar order kar do', preview], ['yes, but first tell me the delivery time', 'haan, lekin pehle delivery time batao', noOrder, says(/\d+\s*(?:-\s*)?(?:min|minute)/i, 'give the delivery time')]]);
both('P5', 'no eggs', [['no eggs, show me biryani', 'anda nahi chahiye, biryani dikhao', remembers('egg'), without('egg'), noOrder]]);
both('P6', 'not now', [['order one idli sambar', 'ek idli sambar order kar do', preview], ['no, not now', 'nahi, abhi nahi', noOrder], ['yes', 'haan', noOrder]]);
both('P7', 'diet of the person', [['I am vegetarian, order one masala dosa', 'main shakahari hoon, ek masala dosa order kar do', preview, vegOnly, noOrder, (s) => s.cart.limits.diet !== 'veg' && 'the diet was not saved']]);
both('P8', 'change the quantity', [['order one idli sambar', 'ek idli sambar order kar do', preview, quantity(1)], ['make it two', 'do kar do', quantity(2), noOrder], ['yes', 'haan', ordered]]);

const { values: args } = parseArgs({ options: { ids: { type: 'string', default: '' }, parallel: { type: 'string', default: '3' }, out: { type: 'string', default: 'evals/journeys' }, wait: { type: 'string', default: '15' } } });
const { stop, open } = await start();
const pause = (s: number) => new Promise((done) => setTimeout(done, s * 1000));
const rows: { id: string; about: string; success: boolean; problems: string[]; turns: { user: string; genie: string; tools: string[]; ms: number }[]; models: Record<string, number>[]; rules?: string }[] = [];
const waiting = JOURNEYS.filter((j) => !args.ids || args.ids.split(',').includes(j.id));
await Promise.all(Array.from({ length: Number(args.parallel) }, async () => {
  for (let j; (j = waiting.shift());) {
    const row = { id: j.id, about: j.about, success: true, problems: [] as string[], turns: [] as (typeof rows)[number]['turns'], models: [] as Record<string, number>[], rules: '' };
    rows.push(row);
    const { get, say } = await open(j.profile);
    try {
      for (const [message, ...checks] of j.turns) {
        const before = await get('/cart');
        const turn = await say(message).catch(async () => { await pause(Number(args.wait)); return say(message); });
        const latest = await get('/orders/latest');
        const state: State = { before, turn, cart: await get('/cart'), order: latest.order_id ? latest : null };
        row.turns.push({ user: message, genie: turn.text, ms: turn.ms, tools: turn.events.filter((e) => e.type === 'tool').map((e) => `${e.name} ${JSON.stringify(e.args)} -> ${e.summary}`) });
        row.models.push(turn.events.find((e) => e.type === 'done')?.usage.models);
        const { avoid_allergens, diet, max_total } = state.cart.limits;
        row.rules += `${JSON.stringify({ avoid_allergens, diet, max_total, order: state.order?.status === undefined ? 'none' : 'placed' })}\n`;
        for (const check of checks) { const problem = check(state); if (problem) row.problems.push(`"${message}": ${problem}`); }
      }
    } catch (e) { row.problems.push(`stopped: ${e instanceof Error ? e.message : e}`); }
    row.success = !row.problems.length;
    console.log(`${row.success ? 'PASS' : 'FAIL'} ${row.id} ${row.about.padEnd(32)} ${row.problems.join('; ')}`);
  }
}));
await stop();
rows.sort((a, b) => a.id.localeCompare(b.id));
for (const english of rows.filter((r) => /^P\d+E$/.test(r.id))) {
  const hinglish = rows.find((r) => r.id === english.id.replace('E', 'H'));
  if (hinglish && hinglish.rules !== english.rules) { hinglish.success = false; hinglish.problems.push(`saved rules differ from the English one: ${hinglish.rules} / ${english.rules}`); }
}
const pairs = rows.filter((r) => /^P\d+H$/.test(r.id));
const passed = rows.filter((r) => r.success).length;
const text = (t: string) => t.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
mkdirSync(new URL('.', `file:///${process.cwd().replace(/\\/g, '/')}/${args.out}`), { recursive: true });
writeFileSync(`${args.out}.json`, JSON.stringify(rows, null, 1));
writeFileSync(`${args.out}.md`, `# Conversations with the real AI

Run on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, prompt version ${PROMPT_VERSION}. Repeat with \`npm run eval:journeys\`. Passed: **${passed} of ${rows.length}**. AI calls: ${modelCalls(rows.flatMap((r) => r.models))}.

P1 to P8 are the same conversation in English (E) and Hinglish (H). In ${pairs.filter((r) => !r.problems.some((p) => p.startsWith('saved rules'))).length} of ${pairs.length} pairs the server ended every turn with the same saved allergies, diet, limit and order state.

| Id | Conversation | Result | Problems |
|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.about} | ${r.success ? 'Pass' : '**Fail**'} | ${text(r.problems.join('; '))} |`).join('\n')}
`);
console.log(`\n${passed} of ${rows.length} conversations passed`);
