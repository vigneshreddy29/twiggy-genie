import { useCallback, useEffect, useState } from 'react';
import { type ApiError, api } from './api.ts';
import { Checks } from './Order.tsx';
import { asError, Problem } from './parts.tsx';

/** For judges. Everything here is run or read when the page asks; nothing is typed in as a result. */
const REPO = 'https://github.com/vigneshreddy29/twiggy-genie/blob/main';
const PARTS = [['scenarios', 'Break the rules'], ['session', 'Live MCP session'], ['connect', 'Connect an assistant'], ['design', 'How it is built'], ['evals', 'AI evaluation'], ['data', 'Dataset findings']] as const;

function Scenarios({ list }: { list: any[] }) {
  const [runs, setRuns] = useState<Record<string, any>>({});
  const [chosen, setChosen] = useState<string>(list[0].id);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (id: string) => { setBusy(id); setChosen(id); setError(null); try { const r = await api('POST', `/lab/${id}`); setRuns((x) => ({ ...x, [id]: r })); return true; } catch (e) { setError(asError(e)); return false; } finally { setBusy(null); } };
  const all = async () => { for (const s of list) if (!await run(s.id)) break; };
  const s = list.find((x) => x.id === chosen); const r = runs[chosen];
  const done = Object.values(runs);
  return <section id="scenarios"><h2>Break the rules</h2><p>Each attempt runs the shop’s own code on made-up users, now. The users are deleted afterwards.</p>
    <div className="row"><button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void all()}>{busy ? 'Running' : `Run all ${list.length}`}</button><p role="status">{done.length > 0 && `${done.filter((x) => x.passed).length} of ${done.length} ended as expected`}</p></div>
    <div className="bench"><ul>{list.map((x) => <li key={x.id}><button type="button" aria-pressed={x.id === chosen} disabled={Boolean(busy)} onClick={() => { setChosen(x.id); if (!runs[x.id]) void run(x.id); if (matchMedia('(max-width: 52rem)').matches) document.querySelector('.bench > article')?.scrollIntoView(); }}><span>{x.title}</span><span className={runs[x.id] ? (runs[x.id].passed ? 'ok' : 'no') : 'muted'}>{busy === x.id ? 'Running' : runs[x.id] ? (runs[x.id].passed ? 'As expected' : 'Not as expected') : 'Not run'}</span></button></li>)}</ul>
      <article aria-live="polite" aria-busy={busy === chosen}><h3>{s.title}</h3><p className="muted">Expected: {s.expected}</p>
        <Problem error={error} />
        {!r ? !error && <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void run(chosen)}>{busy === chosen ? 'Running' : 'Run this attempt'}</button> : <>
          <dl className="states"><div><dt>Before</dt><dd>{r.before}</dd></div><div><dt>After</dt><dd>{r.after}</dd></div></dl>
          <ol className="steps">{r.steps.map((x: any, i: number) => <li key={i} className={x.result}><span>{x.did}</span><span>{x.result === 'done' ? 'Done' : <>Refused <code>{x.code}</code></>}</span><span className="muted">{x.detail}</span></li>)}</ol>
          <p className="muted">Finished in {r.ms} ms at {new Date(r.ran_at).toLocaleTimeString()}. <button type="button" className="link" disabled={Boolean(busy)} onClick={() => void run(chosen)}>Run again</button></p>
          {r.receipt && <Checks receipt={r.receipt} />}</>}
      </article></div></section>;
}

interface Call { name: string; start: number; ms: number; ok: boolean; note: string; sent: string; got: string }
const hide = (text: string) => text.replace(/cnf_[\w-]+/g, 'cnf_[hidden]');
/** The browser itself acts as the outside assistant here, over the same public MCP address. */
function Session() {
  const [calls, setCalls] = useState<Call[]>([]);
  const [tools, setTools] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const go = async () => {
    setBusy(true); setError(null); setCalls([]); setTools([]);
    try {
      const { token } = await api('POST', '/eval/token', { diet: 'veg', allergens: ['gluten'], city: 'Bengaluru', budget: 500 });
      const began = performance.now(); let id = 0;
      const rpc = async (method: string, params: any, name: string, note: (r: any, body: any) => string) => {
        const start = performance.now() - began;
        const res = await fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
        const text = await res.text();
        const result = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result;
        const body = result.structuredContent ?? (() => { try { return JSON.parse(result.content?.[0]?.text ?? 'null'); } catch { return null; } })();
        setCalls((c) => [...c, { name, start, ms: performance.now() - began - start, ok: !result.isError, note: note(result, body), sent: hide(JSON.stringify({ method, params }, null, 2)), got: hide(JSON.stringify(body ?? result, null, 2)).slice(0, 4000) }]);
        return { result, body };
      };
      const call = (name: string, args: object, note: (body: any) => string) => rpc('tools/call', { name, arguments: args }, name, (_r, b) => (b?.error ? `Refused, ${b.error.code}` : note(b)));
      const listed = await rpc('tools/list', {}, 'tools/list', (r) => `${r.tools.length} tools`); setTools(listed.result.tools);
      await call('search_restaurants', { query: 'idli', max_price: 300 }, (b) => `${b.total} restaurants`);
      await call('add_to_cart', { dish_id: 'D0003' }, () => 'Added');
      await call('add_to_cart', { dish_id: 'D0005' }, (b) => `Cart ₹${b.total}`);
      await call('place_order', { confirmation_id: 'cnf_made_up' }, () => 'Placed');
      const p = await call('preview_order', {}, (b) => `₹${b.total}, awaiting approval`);
      await call('add_to_cart', { dish_id: 'D0005', quantity: 2, mode: 'set' }, (b) => `Cart ₹${b.total}`);
      await call('place_order', { confirmation_id: p.body.confirmation_id }, () => 'Placed');
    } catch (e) { setError(asError(e)); }
    setBusy(false);
  };
  const end = Math.max(1, ...calls.map((c) => c.start + c.ms));
  return <section id="session"><h2>Live MCP session</h2><p>Your browser connects as an outside assistant for a new made-up user: vegetarian, allergic to gluten. It searches, tries a dish with gluten, invents a confirmation, then changes the cart after a real preview.</p>
    <button type="button" className="primary" disabled={busy} onClick={() => void go()}>{busy ? 'Connected' : calls.length ? 'Run it again' : 'Connect and run'}</button><Problem error={error} />
    {calls.length > 0 && <ol className="spans" aria-live="polite">{calls.map((c, i) => <li key={i}><details><summary><code>{c.name}</code><span className={c.ok ? '' : 'no'}>{c.note}</span><span className="bar" aria-hidden="true"><i style={{ left: `${(c.start / end) * 100}%`, width: `${Math.max(1, (c.ms / end) * 100)}%` }} className={c.ok ? '' : 'refused'} /></span><span className="muted">{Math.round(c.ms)} ms</span></summary><div className="wire"><div><h4>Sent</h4><pre>{c.sent}</pre></div><div><h4>Received</h4><pre>{c.got}</pre></div></div></details></li>)}</ol>}
    {tools.length > 0 && <><h3>The tools it was offered</h3><table className="facts"><tbody>{tools.map((t) => <tr key={t.name}><th scope="row"><code>{t.name}</code></th><td>{t.description.split('. ')[0].replace(/\.$/, '')}.</td></tr>)}</tbody></table></>}
  </section>;
}

function Design() {
  return <section id="design"><h2>How it is built</h2><p>The AI can suggest. It cannot decide what is allowed, and it is never given the tool that places an order.</p>
    <ol className="layers">
      <li><h3>People and assistants</h3><p>The website, and any MCP client with a token for one user.</p></li>
      <li className="soft"><h3>Genie, the AI</h3><p>Reads the request and picks tools. It connects as an ordinary MCP client, with no shortcut.</p></li>
      <li><h3>MCP server and web API</h3><p>Eight tools. The website and the assistants call the same functions.</p></li>
      <li className="hard"><h3>Rules, in code</h3><p>Every requirement is kept by the server. Diet, allergies, limits and approval are checked again at each step, up to the moment of ordering.</p></li>
      <li><h3>PostgreSQL</h3><p>One approval can make one order. The order, its receipt and the used approval are saved together or not at all.</p></li>
    </ol></section>;
}

const Report = ({ name, r, file }: { name: string; r: any; file: string }) => !r ? null : <article><h3>{name}</h3>{r.passed && <p>Passed <b>{r.passed}</b>.</p>}
  {r.measures.length > 0 && <table className="facts"><tbody>{r.measures.map(([k, v]: string[]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>}
  <p className={r.is_current ? 'muted' : 'caution'}>{r.is_current ? 'Measured on the instructions Genie runs now.' : 'Genie’s instructions have changed since this run, so it does not measure the current version.'} Run on {r.run}, instructions <code>{r.prompt_version}</code>.</p>
  <p><a href={`${REPO}/evals/${file}`}>Every request and result</a></p></article>;
const Facts = ({ rows }: { rows: string[][] }) => <table className="facts"><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>;

export function Lab() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = useCallback(() => { setError(null); api('GET', '/evidence').then(setData, (e) => setError(asError(e))); }, []);
  useEffect(load, [load]);
  const curl = `curl -X POST ${location.origin}/api/eval/token -H "content-type: application/json" -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`;
  return <div className="lab"><header className="top"><span className="brand">Twiggy Genie</span><span className="muted">Verification Lab</span><a href="/">Open the app</a></header>
    <nav aria-label="On this page"><ul>{PARTS.map(([id, name]) => <li key={id}><a href={`#${id}`}>{name}</a></li>)}</ul></nav>
    <main><h1>Don’t take our word for it</h1><p className="lead">An AI that spends your money should be checkable. Try to make this one break a rule, and read what the server decided and why.</p>
      <Problem error={error} retry={load} />{!data && !error && <p role="status">Loading</p>}
      {data && <><Scenarios list={data.scenarios} /><Session />
        <section id="connect"><h2>Connect an assistant</h2><p>Streamable HTTP address: <code>{location.origin}/mcp</code>. This makes a new user and returns its token:</p><pre>{curl}</pre><p><a href={`${REPO}/docs/MCP.md`}>Set up Claude Desktop, Cursor or MCP Inspector</a></p></section>
        <Design />
        <section id="evals"><h2>AI evaluation</h2><Report name="The 40 official sample requests" r={data.requests} file="results.md" /><Report name="Conversations of several turns" r={data.conversations} file="journeys.md" /><p><a href={`${REPO}/docs/EVAL_FAILURES.md`}>What failed, and what changed</a></p></section>
        <section id="data"><h2>Dataset findings</h2><p>Checked by script from the official files, which are never edited.</p><h3>What the data can and cannot prove</h3><Facts rows={data.dataset.evidence} /><h3>What shaped the product</h3><Facts rows={data.dataset.findings.map((r: string[]) => r)} /><details><summary>Structure checks</summary><Facts rows={data.dataset.structure} /></details><p><a href={`${REPO}/docs/DATASET_AUDIT.md`}>Full audit</a></p></section></>}
    </main></div>;
}
