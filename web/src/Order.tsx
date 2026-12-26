import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import { type ApiError, api, nice, rupees } from './api.ts';
import { DishArt, Scooter } from './Art.tsx';
import { asError, Problem } from './parts.tsx';

const STAMP: Record<string, string> = {
  awaiting_confirmation: 'Waiting for your yes', stale: 'Out of date', expired: 'Expired', ordered: 'Ordered',
  committed: 'Ordered', cancelled: 'Cancelled', rejected: 'Refused', needs_second_yes: 'Needs a second yes',
};
const MARK: Record<string, string> = { compatible: 'Passed', incompatible: 'Failed', unverified: 'Not in the data', warning: 'Note' };

export function Checks({ receipt }: { receipt: any }) {
  return <details className="checks-made"><summary>What the server checked</summary>
    <ul>{receipt.policy.map((p: any, i: number) => <li key={i}><b className={`state ${p.state}`}>{MARK[p.state] ?? p.state}</b> {p.detail}</li>)}</ul>
    {receipt.limitations.map((l: string) => <p className="muted" key={l}>{l}</p>)}
    <p className="muted">Record {receipt.receipt_id}. Menu data {receipt.versions.data}, rules version {receipt.versions.rules}.</p>
  </details>;
}
const Lines = ({ items }: { items: any[] }) => <ul className="lines">{items.map((i) => <li key={i.dish_id}><span>{i.quantity} × {i.name}</span><i /><span>{rupees(i.price * i.quantity)}</span></li>)}</ul>;
const People = ({ list }: { list: any[] }) => <ul className="people">{list.map((a, i) => <li key={i}><b>{a.name}</b> gets {a.quantity} × {a.dish_name}</li>)}</ul>;

/** The order slip. Its stamp is the server's own answer about this preview, asked again after every change. */
export function Slip({ preview, version, refresh, onAgain, onPlaced, onStatus }: { preview: any; version: number; refresh: () => Promise<void>; onAgain: () => void; onPlaced: () => void; onStatus: (now: string) => void }) {
  const [receipt, setReceipt] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [second, setSecond] = useState(false);
  const [busy, setBusy] = useState(false);
  const check = useCallback(() => api('GET', `/receipts/${preview.receipt_id}`).then((r) => { setReceipt(r); setError(null); onStatus(r.now); }, (e) => { setReceipt(null); setError(asError(e)); }), [preview.receipt_id, onStatus]);
  useEffect(() => { void check(); }, [check, version]);
  useEffect(() => { const t = setTimeout(() => void check(), Math.max(0, Date.parse(preview.expires_at) - Date.now()) + 500); return () => clearTimeout(t); }, [check, preview.expires_at]);
  useEffect(() => setSecond(false), [preview.confirmation_id]);

  const place = async () => {
    setBusy(true); setError(null);
    try {
      await api('POST', '/orders', { confirmation_id: preview.confirmation_id, ...(second && { acknowledge_high_value: true }) });
      onPlaced(); await refresh();
    } catch (e) {
      const problem = asError(e);
      if (problem.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') setSecond(true); else { setError(problem); await refresh(); }
    }
    setBusy(false);
  };
  const now: string | undefined = receipt?.now;
  const open = now === 'awaiting_confirmation';
  return <section className={`slip ${now ?? 'checking'}`} aria-label="Order preview">
    <header><h2>{preview.restaurant_name}</h2><span className="stamp" role="status">{now ? STAMP[now] : error ? 'Could not check' : 'Checking'}</span></header>
    <Lines items={preview.items} />
    <p className="total"><span>Total</span><span>{rupees(preview.total)}</span></p>
    {preview.group && <People list={preview.group.assignments} />}
    <p>To {preview.address}, in about {preview.eta_minutes} minutes.</p>
    <ul className="notes">{preview.safety_receipt.map((c: any) => <li key={c.check} className={c.result}>{c.detail}</li>)}</ul>
    {receipt && <Checks receipt={receipt} />}
    <Problem error={error} retry={receipt ? undefined : () => void check()} />
    {second && open && <p className="second" role="alert">This is a large order: {rupees(preview.total)}. Confirm once more to place it.</p>}
    {open && <><button type="button" className="primary" disabled={busy} onClick={() => void place()}>{busy ? 'Placing order' : second ? `Yes, place this ${rupees(preview.total)} order` : 'Place order'}</button>
      <p className="muted">Nothing is ordered until you press this or tell Genie yes. Valid until {new Date(preview.expires_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p></>}
    {(now === 'stale' || now === 'expired') && <><p>{now === 'stale' ? 'Something changed after this preview, so it can no longer be ordered.' : 'This preview is more than 10 minutes old.'}</p><button type="button" className="primary" onClick={onAgain}>Review the order again</button></>}
  </section>;
}

export function Requirements({ rules, refresh, onEditProfile }: { rules: any; refresh: () => Promise<void>; onEditProfile: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const words = (r: any) => (r.type === 'diet' ? `${r.value === 'nonveg' ? 'Any' : r.value[0].toUpperCase() + r.value.slice(1)} diet` : r.type === 'allergen' ? `No ${nice(r.value)}` : r.type === 'max_total' ? `Up to ${rupees(Number(r.value))}` : `Within ${r.value} minutes`);
  const remove = async (id: string) => { setError(null); try { await api('DELETE', `/constraints/${id}`); setAsking(null); await refresh(); } catch (e) { setError(asError(e)); } };
  return <section className="rules"><h2>Genie is looking out for</h2>
    <ul>{rules.active.map((r: any) => <li key={r.id}>
      <span><b>{words(r)}</b> <span className="muted">{r.source === 'profile' ? 'from your profile' : r.source === 'app' ? 'you set this' : 'you said this in a chat'}</span></span>
      {r.source === 'profile' ? <button type="button" className="link" onClick={onEditProfile} aria-label={`Change ${words(r)} in your profile`}>Change</button>
        : asking === r.id ? <span className="ask">{r.type === 'allergen' ? 'Dishes with it will be allowed.' : 'Remove it?'} <button type="button" onClick={() => void remove(r.id)}>Remove</button><button type="button" onClick={() => setAsking(null)}>Keep</button></span>
          : <button type="button" className="link" onClick={() => setAsking(r.id)} aria-label={`Remove ${words(r)}`}>Remove</button>}
    </li>)}</ul>
    <Problem error={error} />
  </section>;
}

export function CartPanel({ cart, refresh, onReview, onMenu }: { cart: any; refresh: () => Promise<void>; onReview: () => Promise<void>; onMenu: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => setError(null), [cart.version]);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(asError(e)); } setBusy(false); };
  const set = (dish_id: string, quantity: number) => run(async () => { await api('POST', '/cart', { dish_id, quantity, mode: 'set' }); await refresh(); });
  if (!cart.items.length) return <section className="cart"><h2>Your cart is hungry too</h2><p>Tell Genie what you feel like, or <button type="button" className="link" onClick={onMenu}>look through the menu</button>.</p></section>;
  return <section className="cart" aria-busy={busy}><h2>Your cart</h2><p className="muted">{cart.restaurant_name}, about {cart.eta_minutes} minutes</p>
    <ul className="items">{cart.items.map((i: any) => <li key={i.dish_id}><DishArt name={i.name} size={44} /><span className="grow">{i.name}<span className="muted"> {rupees(i.price)} each</span></span>
      {cart.group ? <span>{i.quantity}</span> : <span className="stepper"><button type="button" disabled={busy} onClick={() => void set(i.dish_id, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`}>−</button><span aria-live="polite">{i.quantity}</span><button type="button" disabled={busy} onClick={() => void set(i.dish_id, i.quantity + 1)} aria-label={`One more ${i.name}`}>+</button></span>}
      <span className="money">{rupees(i.line_total)}</span></li>)}</ul>
    {cart.group && <><People list={cart.group.assignments} />{!cart.group.up_to_date && <p className="reason">Someone changed their entry. Ask for a new proposal on the group page.</p>}</>}
    <p className="total"><span>Total</span><span>{rupees(cart.total)}</span></p>
    <Problem error={error} />
    <button type="button" className="primary" disabled={busy} onClick={() => void run(onReview)}>Review order</button>
    <button type="button" className="link" disabled={busy} onClick={() => void run(async () => { await api('DELETE', '/cart'); await refresh(); })}>Empty cart</button>
  </section>;
}

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const STAGE_WORDS: Record<string, string> = { PLACED: 'Placed', ACCEPTED: 'Accepted by the restaurant', PREPARING: 'Being prepared', OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
export function Tracking({ order, refresh }: { order: any; refresh: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [receipt, setReceipt] = useState<any>(null);
  useEffect(() => { setReceipt(null); if (order.receipt_id) api('GET', `/receipts/${order.receipt_id}`).then(setReceipt, () => {}); }, [order.receipt_id]);
  const reached = new Map<string, string>(order.history.map((h: any) => [h.status, h.at]));
  const cancel = async () => { setError(null); try { await api('POST', `/orders/${order.order_id}/cancel`); } catch (e) { setError(asError(e)); } setAsking(false); await refresh(); };
  const cancelled = order.status === 'CANCELLED';
  return <section className="tracking"><h2>{cancelled ? 'Order cancelled' : order.status === 'DELIVERED' ? 'Delivered. Enjoy your meal!' : 'Your food is on its way'}</h2>
    <p>{order.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ')} from {order.restaurant_name}, {rupees(order.total)}</p>
    {order.assignments && <People list={order.assignments} />}
    {!cancelled && <div className="road" style={{ '--way': STAGES.indexOf(order.status) / (STAGES.length - 1) } as CSSProperties}><Scooter /></div>}
    <ol className="stages">{(cancelled ? [...STAGES.filter((s) => reached.has(s)), 'CANCELLED'] : STAGES).map((s) => <li key={s} className={reached.has(s) ? 'done' : ''} aria-current={s === order.status ? 'step' : undefined}>{STAGE_WORDS[s]}{reached.has(s) && <time>{new Date(reached.get(s)!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>}</li>)}</ol>
    <p className="muted">Order {order.order_id}. Delivery is simulated and runs faster than a real one.</p>
    {receipt && <Checks receipt={receipt} />}
    <Problem error={error} />
    {(order.status === 'PLACED' || order.status === 'ACCEPTED') && (asking ? <p className="ask">Cancel this order? <button type="button" onClick={() => void cancel()}>Cancel order</button><button type="button" onClick={() => setAsking(false)}>Keep it</button></p>
      : <button type="button" className="link" onClick={() => setAsking(true)}>Cancel order</button>)}
  </section>;
}
