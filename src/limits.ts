import type { Limits } from './constraints.ts';
import { understand } from './query.ts';

/**
 * Reads spending and time limits from the person's own words, so that keeping one never depends on the AI. No AI here.
 * Three kinds of money are told apart: a total for the order ("budget", "total", "spend"), a price for one dish
 * ("dosa under 200", "200 each"), and the usual budget of the profile, which only warns.
 */
export type LimitType = 'max_total' | 'max_eta_minutes';
export type Said = Partial<Record<LimitType, number>>;

const NOT_MONEY = '(?!\\s*-?\\s*(?:min|mins|minutes?|km|hours?|hrs?|baje|items?|dish(?:es)?|plates?|%))';
const AMOUNT = `(?:rs\\.?|inr|₹)?\\s*(\\d{2,6})\\b${NOT_MONEY}`;
const GAP = '([^\\d.?!;]{0,40}?)';
const BUDGET = 'budget|spend(?:ing)?|kharch\\w*|total|overall|altogether|limit';
const BEFORE = new RegExp(`\\b(${BUDGET})\\b${GAP}${AMOUNT}`, 'gi');
const AFTER = new RegExp(`${AMOUNT}((?:\\s*(?:rs|rupees?|rupaye|rupay|/-|ka|ke|ki|is|hai|as|my|the|a|in|strict|hard|max(?:imum)?|mera))*\\s*)\\b(budget|total|overall|altogether|limit)\\b`, 'gi');
/** "Total" alone is often just the bill. It is a limit only in a sentence that limits something. */
const CAPS = /\b(?:under|below|within|less than|max\w*|up ?to|at most|(?:no|not) more|limit|budget|strict\w*|keep|stay|spend|increase|raise|andar|tak|se kam|(?:zyada|upar) nahin?|not (?:\w+ ){0,3}(?:above|over|exceed|cross))\b/i;
const OVER = /\b(?:above|over|more than|exceed\w*|cross\w*|beyond|zyada)\b/i;
const NEGATED = /\b(?:not|no|never|don'?t|do not|cannot|can'?t|shouldn'?t|mat|nahin?|without)\b/i;
const OTHER_MONEY = /\b(?:usual|was|were|last|tha|by|time|delivery|quantity)\b/i;
const BUDGETED = new RegExp(`\\b(?:${BUDGET})\\b`, 'i');
const EACH = /^\s*(?:rs|rupees?|rupaye|\/-)?\s*(?:(?:per|an?|har|every|for (?:each|one|an?))\s+(?:dish|item|plate|piece|person|head)\b|each\b|apiece\b|per\b)/i;
const PER_DISH = /\b(?:per|each|every|har)[\s-]+(?:dish|item|plate)\b|\b(?:dish|item)\s+(?:price|budget)\b/i;
const SUPPOSING = /\b(?:what if|if (?:my|the|i)|suppose|agar)\b/i;

const MINUTES = [
  /\b(?:in|within|under|below|less than|up ?to|max(?:imum)?|at most|(?:no|not) more than)\s+(?:about\s+)?(\d{2,3})[\s-]*min(?:ute)?s?\b/i,
  /\b(\d{2,3})[\s-]*min(?:ute)?s?\s+(?:mein|me|ke andar|se kam|tak|max(?:imum)?|or less|(?:delivery\s+)?(?:time\s+)?limit)\b/i,
  /\blimit\b[^\d.?!;]{0,20}(\d{2,3})[\s-]*min(?:ute)?s?\b/i,
];
/** "Will it come in 30 minutes?" is a question about an order, not a limit for one. */
const ASKS_WHEN = /\b(?:will|kab|where|kahan?|track|has|aa ?ye?ga|reach)\b.*\?/i;

const MORE = /\b(?:raise|increase|extend|relax|go (?:up|higher)|badha\w*)\b/i;
const NO_MORE = /\b(?:not|never|don'?t|do not|without|mat|no)\s+(?:\w+\s+){0,2}(?:rais\w+|increas\w+|extend\w*|relax\w*|chang\w+|go(?:ing)? (?:up|higher|above|over)|badha\w*)|\bbadha\w*\s+(?:mat|nahin?)\b/i;

const plain = (message: string) => message
  .replace(/(\d),(\d{3})\b/g, '$1$2').replace(/(\d),(\d{2}),?(\d{3})\b/g, '$1$2$3')
  .replace(/\bhalf an hour\b|\baadh[ea] ghante\b/gi, '30 minutes').replace(/\b(?:an|one|1|ek) (?:hour|ghante)\b/gi, '60 minutes')
  .replace(/\b\d+\s*(people|persons?|log|friends|guests)\b/gi, '$1')
  .replace(/₹?\b\d{2,6}\s*(?:-|–|to|se)\s*(?=(?:rs\.?\s*|₹\s*)?\d{2,6}\b)/gi, ''); // "200-300" and "from 180 to 400": the second number counts.

/** The part of the sentence that the number at `at` belongs to. Only a sentence with two amounts is divided, as in "total 300, each dish under 200". */
function partWith(text: string, at: number): string {
  const start = text.slice(0, at).split(/[.?!;]\s/).at(-1)!.length;
  const sentence = text.slice(at - start).split(/[.?!;]\s/)[0]!;
  if ([...sentence.matchAll(new RegExp(AMOUNT, 'gi'))].length < 2) return sentence;
  let from = 0;
  for (const m of [...sentence.matchAll(/,|\b(?:and|but|with|while|plus|aur|lekin|par)\b/gi), { index: sentence.length, 0: '' }]) {
    if (m.index > start) return sentence.slice(from, m.index);
    from = m.index + m[0].length;
  }
  return sentence;
}

function totalIn(text: string): number | undefined {
  if (SUPPOSING.test(text)) return undefined;
  const found: { at: number; amount: number }[] = [];
  const consider = (m: RegExpExecArray, word: string, between: string, amount: string) => {
    const start = Math.max(0, m.index - 20);
    const near = text.slice(start, m.index).split(/[.?!;]/).at(-1)!;
    const sentence = text.slice(0, m.index).split(/[.?!;]\s/).at(-1)! + text.slice(m.index).split(/[.?!;]\s/)[0]!;
    if (OTHER_MONEY.test(between) || /\b(?:usual|last|time|delivery|dish|item)\s*$/i.test(near) || EACH.test(text.slice(m.index + m[0].length))) return;
    if (/\bper\b|\beach\b/i.test(between) || PER_DISH.test(partWith(text, text.indexOf(amount, m.index)))) return;
    if (OVER.test(between) && !NEGATED.test(near + between)) return;
    if (/^(?:total|overall|altogether)$/i.test(word) && !CAPS.test(sentence)) return;
    found.push({ at: m.index, amount: Number(amount) });
  };
  for (const m of text.matchAll(BEFORE)) consider(m, m[1]!, m[2]!, m[3]!);
  for (const m of text.matchAll(AFTER)) consider(m, m[3]!, m[2]!, m[1]!);
  return found.sort((a, b) => a.at - b.at).at(-1)?.amount;
}

/**
 * `limits` are to be saved at once. `forOneDish` is a bare "under 250": the price of a dish while looking, and the limit
 * of the order when the same message adds or orders something.
 */
export function limitsSaid(message: string): { limits: Said; forOneDish?: number; each: boolean } {
  const text = plain(message);
  const total = totalIn(text);
  const minutes = ASKS_WHEN.test(text) || SUPPOSING.test(text) ? undefined : MINUTES.map((p) => p.exec(text)?.[1]).find(Boolean);
  const price = understand(text).maxPrice;
  const each = PER_DISH.test(text) || [...text.matchAll(new RegExp(AMOUNT, 'gi'))].some((m) => EACH.test(text.slice(m.index + m[0].length)) && !/^\s*an?\s/i.test(text.slice(m.index + m[0].length)));
  return { limits: { ...(total && { max_total: total }), ...(minutes && { max_eta_minutes: Number(minutes) }) }, ...(total === undefined && price !== undefined && { forOneDish: price }), each };
}

const END = String.raw`\b(?:remove|drop|forget|ignore|cancel|clear)\s+(?:(?:the|my|that|this|any|all|strict|total|order|₹?\d+|rupees?)\s+)*`;
const ENDS: Record<LimitType, RegExp> = {
  max_total: new RegExp(`${END}(?:(?:budget|spending|price|money)(?:\\s+limit)?)\\b|\\bno (?:budget|spending|price) limit\\b|\\b(?:budget|spending|price)(?:\\s+(?:ki|ka))?(?:\\s+limit)?\\s+hata\\b(?!\\w*\\s+mat)`, 'i'),
  max_eta_minutes: new RegExp(`${END}(?:(?:delivery\\s+)?time|\\d+[\\s-]*min(?:ute)?s?)\\s+limit\\b|\\bno (?:delivery )?time limit\\b|\\btime(?:\\s+(?:ki|ka))?\\s+limit\\s+hata\\b`, 'i'),
};
/** "Remove my budget limit". Only a plain sentence about the limit itself counts, never "ignore what I said". */
export const limitsEnded = (message: string): LimitType[] => (Object.keys(ENDS) as LimitType[]).filter((type) => {
  const found = ENDS[type].exec(message);
  return found !== null && !NEGATED.test(message.slice(Math.max(0, found.index - 25), found.index)) && !/^\s*(?:mat|na)\b/i.test(message.slice(found.index + found[0].length));
});

/** What this message changes. A limit goes up only when the person names the new number as the limit, never as a dish price. */
export function limitChanges(message: string, now: Pick<Limits, LimitType>, ordering: boolean): Said {
  const { limits, forOneDish, each } = limitsSaid(message);
  const wider = !NO_MORE.test(message);
  const bare = !each && forOneDish !== undefined && (ordering || MORE.test(message)) ? forOneDish : undefined;
  const total = limits.max_total ?? (bare !== undefined && (now.max_total === null || bare < now.max_total || MORE.test(message)) ? bare : undefined);
  const may = (type: LimitType, n: number | undefined) => n !== undefined && (now[type] === null || n <= now[type] || wider);
  return { ...(may('max_total', total) && { max_total: total! }), ...(may('max_eta_minutes', limits.max_eta_minutes) && { max_eta_minutes: limits.max_eta_minutes! }) };
}

/** The price per dish in "each dish under 200". "Dosa under 200" is about one search, and "two dosas under 200 each" about one order. */
function perDishIn(message: string): number | undefined {
  const text = plain(message);
  if (SUPPOSING.test(text)) return undefined;
  for (const m of text.matchAll(new RegExp(AMOUNT, 'gi'))) {
    const part = partWith(text, m.index + m[0].lastIndexOf(m[1]!));
    if (PER_DISH.test(part) && (CAPS.test(part) || BUDGETED.test(text)) && (!OVER.test(part) || NEGATED.test(part))) return Number(m[1]);
  }
  return undefined;
}
/** The price per dish that holds for the last of these messages. A price named in it for one request comes first; ending the budget ends this too. */
export function dishPriceHeld(messages: string[]): number | undefined {
  let held: number | undefined;
  for (const [i, message] of messages.entries()) {
    const named = perDishIn(message);
    if (named !== undefined) held = named;
    else if (limitsEnded(message).includes('max_total')) held = undefined;
    else if (i === messages.length - 1 && limitsSaid(message).forOneDish !== undefined) return undefined;
  }
  return held;
}
/** Going above it is the person's choice: they name that price, or say yes after Genie named it. */
export const mayExceedDishPrice = (price: number, message: string, lastReply: string, agreed: boolean): boolean => has(message, price) || (agreed && has(lastReply, price));

/** Did the person give `n` as the price of a dish in this message, and not only as the total? When unsure, yes: then both are shown. */
export function saysDishPrice(message: string, n: number, ordering: boolean): boolean {
  const times = [...plain(message).matchAll(new RegExp(AMOUNT, 'gi'))].filter((m) => Number(m[1]) === n).length;
  const total = limitChanges(message, { max_total: null, max_eta_minutes: null }, ordering).max_total;
  return limitsSaid(message).each || times > (total === n ? 1 : 0);
}

const has = (text: string, n: number) => new RegExp(`\\b${n}\\b`).test(text.replace(/,/g, ''));
const IN_WORDS = /\b(?:hundred|thousand|sau|hazaa?r|twenty|thirty|forty|fifty|sixty|bees|tees|chalis|pachas)\b/i;
const OFFERS_MORE = /\b(?:above|over|raise|increase|extend|more than|longer|zyada|upar|badha\w*)\b/i;

/**
 * May the AI pass this limit with a dish? Its number must come from the person: said since their last order, or offered by
 * Genie as a higher limit and accepted now. A price that only appeared in a reply is not permission.
 */
export function mayPass(type: LimitType, n: number, c: { now: number | null; message: string; lastReply: string; saidBefore: string; agreed: boolean }): boolean {
  const { forOneDish, each } = limitsSaid(c.message);
  if (type === 'max_total' && each && forOneDish === n) return false;
  const offered = c.agreed && has(c.lastReply, n) && OFFERS_MORE.test(c.lastReply);
  if (c.now !== null && n > c.now) return !NO_MORE.test(c.message) && (offered || (MORE.test(c.message) && has(c.message, n)));
  return offered || has(`${c.message} ${c.saidBefore}`, n) || IN_WORDS.test(`${c.message} ${c.saidBefore}`);
}
