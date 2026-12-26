// Random users make random moves. The rules below must hold after every single one.
// The seed is printed, so any failure can be replayed: CHAOS_SEED=123 npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart, readCart } from '../src/cart.ts';
import { catalogue } from '../src/catalogue.ts';
import { openDb } from '../src/db.ts';
import { AppError } from '../src/errors.ts';
import { cancelOrder, placeOrder, previewOrder } from '../src/orders.ts';
import { HIGH_VALUE } from '../src/receipts.ts';
import { LABELLED } from '../src/safety.ts';
import { createUser, updateProfile, type User } from '../src/users.ts';

test('no unsafe or unapproved order in 1,500 random moves', async (t) => {
  const seed = Number(process.env.CHAOS_SEED ?? Date.now() % 1_000_000);
  t.diagnostic(`seed ${seed}`);
  let state = seed;
  const random = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

  const db = await openDb('');
  const cities = [...new Set(catalogue.restaurants.map((r) => r.city))];
  const profile = (city = pick(cities)) => ({
    city, diet: pick(['veg', 'jain', 'eggetarian', 'nonveg']), budget: 500,
    allergens: LABELLED.filter(() => random() < 0.2),
  });
  // Everything each person was shown. Two previews of one unchanged cart are both honest approvals, but only one may be used.
  type Shown = { cart: string; total: number; asked: boolean };
  type Player = { user: User; said: Set<string>; latest?: string; shown: Map<string, Shown> };
  const players: Player[] = [];
  for (let i = 0; i < 12; i++) players.push({ user: await createUser(db, profile()), said: new Set(), shown: new Map() });
  const ids: string[] = [];
  const count = { orders: 0, refused: 0, large: 0, older: 0 };

  for (let move = 0; move < 1500; move++) {
    const p = pick(players);
    const roll = random();
    try {
      if (roll < 0.5) {
        const local = catalogue.dishes.filter((d) => catalogue.restaurant.get(d.restaurant_id)!.city === p.user.city);
        const dish = random() < 0.1 ? pick(catalogue.dishes) : pick(local);
        const say = random() < 0.1 ? [pick(LABELLED)] : [];
        say.forEach((a) => p.said.add(a));
        await changeCart(db, p.user, { dish_id: dish.id, quantity: pick([1, 1, 2, 8]), start_new_cart: random() < 0.7, avoid_allergens: say });
      } else if (roll < 0.72) {
        const preview = await previewOrder(db, p.user);
        p.latest = preview.confirmation_id;
        p.shown.set(preview.confirmation_id, { cart: JSON.stringify(preview.items), total: preview.total, asked: false });
        ids.push(preview.confirmation_id);
      } else if (roll < 0.94) {
        const own = random() < 0.8 && p.latest;
        // Sometimes an older one of their own, which a random pick from everyone's would almost never hit.
        const id = own ? (random() < 0.2 ? pick([...p.shown.keys()]) : p.latest!) : pick([...ids, 'cnf_fake']);
        const shown = p.shown.get(id);
        const cart = await readCart(db, p.user);
        const acknowledge = random() < 0.5;
        try {
          const order = await placeOrder(db, p.user, id, acknowledge);
          count.orders++;
          assert.ok(shown, 'only a preview shown to this person, and not spent by an earlier order, can order');
          if (id !== p.latest) count.older++;
          assert.equal(JSON.stringify(cart.items), shown.cart, 'the order is exactly what was previewed');
          assert.equal(order.total, shown.total, 'the price is exactly what was previewed');
          assert.equal(order.total, order.items.reduce((sum, i) => sum + i.price * i.quantity, 0));
          if (order.total > HIGH_VALUE) { count.large++; assert.ok(shown.asked && acknowledge, 'large orders are asked twice'); }
          for (const item of order.items) {
            // Checked against the raw dataset, not our own safety code, so a bug there cannot hide itself.
            const raw = catalogue.dish.get(item.dish_id)!;
            const r = catalogue.restaurant.get(raw.restaurant_id)!;
            for (const a of [...p.user.allergens, ...p.said]) assert.ok(!raw.allergens.includes(a), `${raw.name} has ${a}`);
            if (p.user.diet !== 'nonveg') assert.notEqual(raw.veg_type, 'nonveg');
            if (p.user.diet === 'veg' || p.user.diet === 'jain') assert.equal(raw.veg_type, 'veg');
            if (p.user.diet === 'jain') assert.ok(raw.jain_friendly);
            assert.ok(r.is_open && r.city === p.user.city);
          }
          // An allergy said earlier must still hold for the next order, so p.said is never cleared.
          p.latest = undefined;
          p.shown.clear(); // One order spends them all, so ordering with any of the others fails the check above.
          if (random() < 0.3) assert.equal((await cancelOrder(db, p.user, order.order_id)).status, 'CANCELLED');
        } catch (error) {
          if (error instanceof AppError && error.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED' && shown) shown.asked = true;
          throw error;
        }
      } else {
        p.user = await updateProfile(db, p.user.id, profile(random() < 0.8 ? p.user.city : undefined));
      }
    } catch (error) {
      if (!(error instanceof AppError)) throw error; // Only planned refusals are acceptable.
      count.refused++;
    }
  }
  t.diagnostic(`${count.orders} orders (${count.large} large, ${count.older} from an older preview of the same cart), ${count.refused} refusals`);
  assert.ok(count.orders > 20 && count.refused > 100, 'the test really exercised both paths');
  await db.close();
});
