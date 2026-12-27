import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { type ApiError, api, rupees } from './api.ts';
import { asError, Photo, Problem, VegMark } from './parts.tsx';
import { Ledger, merged, Rule } from './Rules.tsx';
import { Usual } from './Usual.tsx';

/** What the server says about a decision, in the words the whole app uses. */
export const STAMP: Record<string, string> = {
  awaiting_confirmation: 'Awaiting your approval', stale: 'No longer valid', expired: 'Expired', ordered: 'Approved and ordered',
  committed: 'Approved', cancelled: 'Cancelled', rejected: 'Refused', needs_second_yes: 'Needs a second approval',
};
const STATE: Record<string, string> = { compatible: 'Compatible with the data', incompatible: 'Incompatible', unverified: 'Not enough evidence', warning: 'Worth knowing' };
const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The decision receipt, readable. Every line is the server's own. */
export function Checks({ receipt, open }: { receipt: any; open?: boolean }) {
  const list = <>
    {['incompatible', 'unverified', 'warning', 'compatible'].map((state) => { const rows = receipt.policy.filter((p: any) => p.state === state); return rows.length > 0 && <div key={state} className={`checked ${state}`}><h3>{STATE[state]}</h3><ul>{rows.map((p: any, i: number) => <li key={i}>{p.detail}</li>)}</ul></div>; })}
    {receipt.limitations.map((l: string) => <p className="muted" key={l}>{l}</p>)}
    <p className="muted record">Receipt <code>{receipt.receipt_id}</code>, menu data <code>{receipt.versions.data}</code>, rules version {receipt.versions.rules}{receipt.digest_matches ? ', seal intact' : ''}</p>
  </>;
  return open ? <div className="checks-made">{list}</div> : <details className="checks-made"><summary>What the server checked</summary>{list}</details>;
}
const People = ({ list }: { list: any[] }) => <ul className="people">{list.map((a, i) => <li key={i}><b>{a.name}</b><span>{a.quantity} × {a.dish_name}</span></li>)}</ul>;

/** Follows one preview. Its status is the server's own answer, asked again after every change and when it runs out. */
export function useReceipt(preview: any, version: number, onStatus: (now: string) => void) {
  const [receipt, setReceipt] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const id = preview?.receipt_id as string | undefined;
  const check = useCallback(() => { if (!id) { setReceipt(null); return; } api('GET', `/receipts/${id}`).then((r) => { setReceipt(r); setError(null); onStatus(r.now); }, (e) => { setReceipt(null); setError(asError(e)); }); }, [id, onStatus]);
  useEffect(check, [check, version]);
  useEffect(() => { if (!preview) return; const t = setTimeout(check, Math.max(0, Date.parse(preview.expires_at) - Date.now()) + 500); return () => clearTimeout(t); }, [check, preview]);
  return { receipt: receipt?.receipt_id === id ? receipt : null, error, check };
}

/** The review page. It shows and asks; only the server can turn the approval into an order. */
export function Checkout({ cart, onCart, preview, status, active, refresh, onAgain, onPlaced, onBack, onProfile }: { cart: any; onCart: () => void; preview: any; status: ReturnType<typeof useReceipt>; active: any[]; refresh: () => Promise<unknown>; onAgain: () => Promise<void>; onPlaced: (order: any) => void; onBack: () => void; onProfile: () => void }) {
  const [error, setError] = useState<ApiError | null>(null);
  const [second, setSecond] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSecond(false); setError(null); }, [preview.confirmation_id]);
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) {
    const problem = asError(e);
    if (problem.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') setSecond(true); else { setError(problem); await refresh(); }
  } setBusy(false); };
  const place = () => run(async () => { const order = await api('POST', '/orders', { confirmation_id: preview.confirmation_id, ...(second && { acknowledge_high_value: true }) }); onPlaced(order); await refresh(); });
  const { receipt } = status;
  const now: string | undefined = receipt?.now;
  const open = now === 'awaiting_confirmation';
  const old = now === 'stale' || now === 'expired';
  const stranded = cart?.deliverable === false;
  return <section className={`checkout ${now ?? ''}`}><header><button type="button" className="link" onClick={onBack}>Back to Genie</button><h1>Review your order</h1></header>
    {stranded ? <div className="invalid" role="alert"><p><b>You changed the delivery city to {cart.deliver_to}.</b> {cart.restaurant_name} is in {cart.restaurant_city} and cannot deliver there, so this order can no longer be approved.</p><button type="button" className="primary" onClick={onCart}>See your options</button></div> : old && <div className="invalid" role="alert"><p><b>{now === 'stale' ? 'Your order changed after this preview.' : 'This preview is more than 10 minutes old.'}</b> It can no longer be approved. Check the order again to see the current items, price and rules.</p><button type="button" className="primary" disabled={busy} onClick={() => void run(onAgain)}>{busy ? 'Checking' : 'Check the order again'}</button></div>}
    <div className="checkout-items" aria-disabled={old}>
      <h2>{preview.restaurant_name}</h2>
      <ul>{preview.items.map((i: any) => <li key={i.dish_id}><Photo name={i.name} id={i.dish_id} /><span className="grow"><b>{i.veg_type && <VegMark type={i.veg_type} />}{i.name}</b><span className="muted">{rupees(i.price)} × {i.quantity}</span></span><span className="money">{rupees(i.price * i.quantity)}</span></li>)}</ul>
      {preview.group && <><h2>Who gets what</h2><People list={preview.group.assignments} /></>}
      <dl><div><dt>Deliver to</dt><dd>{preview.address} <button type="button" className="link" onClick={onProfile}>Change</button></dd></div><div><dt>Arrives in</dt><dd>About {preview.eta_minutes} minutes</dd></div></dl>
      <dl className="price"><div><dt>Food</dt><dd>{rupees(preview.total)}</dd></div><div><dt>Delivery fee and tax</dt><dd>None in this demo</dd></div><div className="sum"><dt>To pay</dt><dd>{rupees(preview.total)}</dd></div></dl>
    </div>
    <div className="decision" aria-label="Decision">
      <p className="status" role="status"><span>Decision</span><b>{now ? STAMP[now] : status.error ? 'Could not check' : 'Checking'}</b></p>
      <div className="applied">{merged([], active.filter((r) => r.level !== 'preference')).length > 0 && <><span className="label">Your rules</span><ul>{merged([], active.filter((r) => r.level !== 'preference')).map((r) => <li key={r.type + r.value}><Rule type={r.type} value={r.value} /></li>)}</ul></>}</div>
      {receipt ? <Checks receipt={receipt} open /> : <Problem error={status.error} retry={status.check} />}
      <Problem error={error} />
      {open && <div className="approve">{second && <p className="second" role="alert">This is a large order: <b>{rupees(preview.total)}</b>. Approve it once more to place it.</p>}
        <button type="button" className="primary" disabled={busy} onClick={() => void place()}>{busy ? 'Placing order' : second ? `Yes, place this ${rupees(preview.total)} order` : `Approve and place order, ${rupees(preview.total)}`}</button>
        <p className="muted">Nothing has been ordered yet. This approval works once, for exactly this order, until {clock(preview.expires_at)}.</p></div>}
    </div>
  </section>;
}

/** One ticket from request to delivery: the rules, then the food, then the approval, then the order. */
export function Ticket({ data, preview, status, refresh, onReview, onOpen, onMenu, onProfile, onMove, usual }: { usual?: number; onMove: (city: string) => Promise<void>; data: any; preview: any; status: ReturnType<typeof useReceipt>; refresh: () => Promise<unknown>; onReview: () => Promise<void>; onOpen: () => void; onMenu: () => void; onProfile: () => void }) {
  const { cart, rules, order } = data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => setError(null), [cart.version]);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(asError(e)); } setBusy(false); };
  const set = (dish_id: string, quantity: number) => run(async () => { await api('POST', '/cart', { dish_id, quantity, mode: 'set' }); await refresh(); });
  const moving = order && !['DELIVERED', 'CANCELLED'].includes(order.status);
  const now = preview && status.receipt?.now;
  const stranded = !cart.deliverable;
  const count = cart.items.reduce((n: number, i: any) => n + i.quantity, 0);
  const limit = cart.limits?.max_total as number | null | undefined;
  // With nothing in the cart, the order on its way is what the person came to see.
  const orderFirst = moving && !cart.items.length;
  return <div className="ticket">
    <Ledger active={rules.active} refresh={refresh} onEditProfile={onProfile} />
    {orderFirst && <Tracking order={order} refresh={refresh} />}
    <section className="food" aria-busy={busy} aria-label="Cart"><h2>{cart.items.length ? cart.restaurant_name : 'Your cart'}</h2>
      {!cart.items.length ? <p className="muted">Nothing here yet. Ask Genie, or <button type="button" className="link" onClick={onMenu}>browse the menu</button>.</p> : null}
      {!cart.items.length ? usual !== undefined && <Usual refresh={refresh} version={usual} /> : <>
        <ul className="items">{cart.items.map((i: any) => <li key={i.dish_id}><span className="grow"><VegMark type={i.veg_type} />{i.name}</span><span className="money">{rupees(i.line_total)}</span>
          <span className="muted">{rupees(i.price)} × {i.quantity}</span>{!cart.group && !stranded && <span className="stepper"><button type="button" disabled={busy} onClick={() => void set(i.dish_id, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`}>−</button><span aria-live="polite" key={i.quantity}>{i.quantity}</span><button type="button" disabled={busy} onClick={() => void set(i.dish_id, i.quantity + 1)} aria-label={`One more ${i.name}`}>+</button></span>}</li>)}</ul>
        {cart.group && <><People list={cart.group.assignments} />{!cart.group.up_to_date && <p className="reason">Someone changed their entry. Choose dishes again on the group page.</p>}</>}
        <p className="total"><span>Total<span className="muted">{count} {count === 1 ? 'item' : 'items'}{!stranded && `, about ${cart.eta_minutes} min`}</span></span><b key={cart.total}>{rupees(cart.total)}</b></p>
        {limit && <p className={cart.total > limit ? 'reason' : 'muted'}>{cart.total > limit ? `${rupees(cart.total - limit)} over your ${rupees(limit)} limit` : `${rupees(limit - cart.total)} left of your ${rupees(limit)} limit`}</p>}
        <Problem error={error} />
        {stranded ? <div className="caution" role="status"><p><b>{cart.restaurant_name} is in {cart.restaurant_city}</b> and cannot deliver to {cart.deliver_to}. Nothing here can be ordered.</p>
          <button type="button" className="primary wide" disabled={busy} onClick={() => void run(async () => { await api('DELETE', '/cart'); await refresh(); onMenu(); })}>Start again in {cart.deliver_to}</button>
          <button type="button" className="link" disabled={busy} onClick={() => void run(() => onMove(cart.restaurant_city))}>Deliver in {cart.restaurant_city} instead</button></div> : <>
        {(now === 'stale' || now === 'expired') && <p className="reason" role="status">{now === 'stale' ? 'You changed the order, so the last preview is no longer valid.' : 'The last preview has expired.'}</p>}
        {now === 'awaiting_confirmation' ? <button type="button" className="primary wide" onClick={onOpen}>Review and approve</button> : <button type="button" className="primary wide" disabled={busy} onClick={() => void run(onReview)}>{busy ? 'Checking' : now ? 'Check the order again' : 'Review order'}</button>}
        <button type="button" className="link" disabled={busy} onClick={() => void run(async () => { await api('DELETE', '/cart'); await refresh(); })}>Empty cart</button></>}
      </>}
    </section>
    {order && !orderFirst && (moving || !cart.items.length) && <Tracking order={order} refresh={refresh} />}
  </div>;
}

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const STAGE_WORDS: Record<string, string> = { PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Preparing', OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
/** The heading says the step the order has really reached. */
const REACHED: Record<string, string> = { PLACED: 'Order placed', ACCEPTED: 'Order accepted', PREPARING: 'Being prepared', OUT_FOR_DELIVERY: 'Out for delivery' };
export function Tracking({ order, refresh, full }: { order: any; refresh: () => Promise<unknown>; full?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [receipt, setReceipt] = useState<any>(null);
  useEffect(() => { setReceipt(null); if (full && order.receipt_id) api('GET', `/receipts/${order.receipt_id}`).then(setReceipt, () => {}); }, [order.receipt_id, full]);
  // The approval button was at the bottom of the review, and this page must start with the status.
  useLayoutEffect(() => { if (full) window.scrollTo(0, 0); }, [full]);
  const reached = new Map<string, string>(order.history.map((h: any) => [h.status, h.at]));
  const cancel = async () => { setError(null); try { await api('POST', `/orders/${order.order_id}/cancel`); } catch (e) { setError(asError(e)); } setAsking(false); await refresh(); };
  const cancelled = order.status === 'CANCELLED';
  const Title = full ? 'h1' : 'h2';
  return <section className={full ? 'tracking full' : 'tracking'} aria-label="Order status"><Title>{cancelled ? 'Order cancelled' : order.status === 'DELIVERED' ? 'Delivered' : full ? `${STAGE_WORDS[order.status]} by ${order.restaurant_name}`.replace('Out for delivery by', 'Out for delivery from').replace('Placed by', 'Order placed with').replace('Preparing by', 'Being prepared by') : REACHED[order.status]}</Title>
    {!cancelled && order.status !== 'DELIVERED' && <p className="thanks" role="status"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4.5 8.5h15l1 12h-17z" fill="currentColor" /><path d="M8.5 11V7a3.5 3.5 0 0 1 7 0v4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg><span><b>Thanks for ordering with Twiggy Genie!</b> {order.restaurant_name} has your order.</span></p>}
    <ol className="stages">{(cancelled ? [...STAGES.filter((s) => reached.has(s)), 'CANCELLED'] : STAGES).map((s) => <li key={s} className={`${reached.has(s) ? 'done' : ''}${s === 'CANCELLED' ? ' stopped' : ''}`} aria-current={s === order.status ? 'step' : undefined}><span>{STAGE_WORDS[s]}</span>{reached.has(s) && <time>{clock(reached.get(s)!)}</time>}</li>)}</ol>
    <div className="order-parts"><div className="ordered">
    {full ? <h2>{cancelled || order.status === 'DELIVERED' ? order.restaurant_name : 'What you ordered'}</h2> : <h3>{order.restaurant_name}</h3>}
    <ul className="items">{order.items.map((i: any) => <li key={i.dish_id}><span className="grow">{i.quantity} × {i.name}</span><span className="money">{rupees(i.price * i.quantity)}</span>{i.quantity > 1 && <span className="muted">{rupees(i.price)} each</span>}</li>)}</ul>
    <p className="total"><span>Total</span><b>{rupees(order.total)}</b></p>
    {full && <dl><div><dt>Placed</dt><dd>{new Date(order.history[0].at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</dd></div>
      <div><dt>Deliver to</dt><dd>{order.address}</dd></div>{!cancelled && order.status !== 'DELIVERED' && <div><dt>Estimate when ordered</dt><dd>About {order.eta_minutes} minutes</dd></div>}</dl>}
    {order.assignments && <People list={order.assignments} />}
    <p className="muted">Order <code>{order.order_id}</code>. Delivery is simulated and runs faster than a real one.</p>
    <Problem error={error} />
    {(order.status === 'PLACED' || order.status === 'ACCEPTED') && (asking ? <p className="ask">Cancel this order? <button type="button" onClick={() => void cancel()}>Cancel order</button><button type="button" onClick={() => setAsking(false)}>Keep it</button></p>
      : <button type="button" className="link" onClick={() => setAsking(true)}>Cancel order</button>)}</div>
    {receipt && <div className="decision"><p className="status"><span>Decision</span><b>{STAMP[receipt.outcome]}</b></p><Checks receipt={receipt} open /></div>}</div>
  </section>;
}
