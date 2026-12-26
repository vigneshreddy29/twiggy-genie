import { useCallback, useEffect, useState } from 'react';
import { type ApiError, api } from './api.ts';
import { Checks } from './Order.tsx';
import { asError, Problem } from './parts.tsx';

const REPO = 'https://github.com/vigneshreddy29/twiggy-genie/blob/main';
function Scenario({ s }: { s: any }) {
  const [run, setRun] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const go = async () => { setBusy(true); setError(null); setRun(null); try { setRun(await api('POST', `/lab/${s.id}`)); } catch (e) { setError(asError(e)); } setBusy(false); };
  return <article className="scenario"><header><div><h3>{s.title}</h3><p className="muted">Expected: {s.expected}</p></div><button type="button" className="secondary" disabled={busy} onClick={() => void go()} aria-label={`Run: ${s.title}`}>{busy ? 'Running' : run ? 'Run again' : 'Run'}</button></header>
    <Problem error={error} />
    <div aria-live="polite">{run && <><p className={`result ${run.passed ? 'ok' : 'no'}`}>{run.passed ? 'As expected' : 'Not as expected'}, in {run.ms} ms</p>
      <p>Before. {run.before}</p>
      <ol>{run.steps.map((x: any, i: number) => <li key={i}>{x.did}: {x.result === 'done' ? 'done' : <b className="reason">refused, {x.code}</b>}. {x.detail}</li>)}</ol>
      <p>After. {run.after}</p>{run.receipt && <Checks receipt={run.receipt} />}</>}</div></article>;
}
const Report = ({ name, r, file }: { name: string; r: any; file: string }) => !r ? null : <><h3>{name}</h3><p>{r.passed && `Passed ${r.passed}. `}Run on {r.run}, with Genie's instructions {r.prompt_version}. {r.is_current ? 'These are the instructions running now.' : 'The instructions have changed since, so this does not measure the current version.'} <a href={`${REPO}/evals/${file}`}>Every request and result</a></p>
  {r.measures.length > 0 && <table className="facts"><tbody>{r.measures.map(([k, v]: string[]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>}</>;

export function Judge() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = useCallback(() => { setError(null); api('GET', '/evidence').then(setData, (e) => setError(asError(e))); }, []);
  useEffect(load, [load]);
  return <><header className="plain-top"><span className="brand">Twiggy Genie</span><a href="/">Open the app</a></header><main className="page">
    <h1>Check the rules yourself</h1><p>Each button runs the shop's real code on made-up users, now, and shows what happened. The users are deleted afterwards.</p>
    <Problem error={error} retry={load} />{!data && !error && <p role="status">Loading</p>}
    {data && <>{data.scenarios.map((s: any) => <Scenario key={s.id} s={s} />)}
      <h2>Connect your own AI assistant</h2><p>MCP server: <code>{location.origin}/mcp</code>. Get a token for a fresh user:</p>
      <p><code>curl -X POST {location.origin}/api/eval/token -H "content-type: application/json" -d '{'{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'}'</code></p><p><a href={`${REPO}/docs/MCP.md`}>Full instructions and tool list</a></p>
      <h2>Tests with the real AI</h2><Report name="The 40 official sample requests" r={data.requests} file="results.md" /><Report name="Conversations of several turns" r={data.conversations} file="journeys.md" />
      <p><a href={`${REPO}/docs/EVAL_FAILURES.md`}>What went wrong and what changed</a></p></>}
  </main></>;
}
