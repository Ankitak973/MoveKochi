"use client";

import {useState} from "react";
import Link from "next/link";
import {ShieldCheck} from "lucide-react";
import {api,displayError,supabase} from "@/lib/client";

type Stats = {
  metrics:{total_searches:number;success_rate:number|null;popular_pickups:unknown;popular_destinations:unknown;selected_modes:unknown;audits:unknown;recent_issues:unknown};
  providers:unknown;configuration:object;api_usage_since_start:{[key:string]:number};
};

export default function AdminPage(){
  const [token,setToken]=useState("");
  const [stats,setStats]=useState<Stats|null>(null);
  const [draft,setDraft]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  async function load(auth:string){
    const state=await api<Stats>("/admin",{},auth);
    setStats(state);setDraft(JSON.stringify(state.configuration,null,2));
  }
  async function signIn(account:boolean){
    setBusy(true);setNotice("");setError("");
    try{
      const auth=account?(await supabase?.auth.getSession())?.data.session?.access_token:token;
      if(!auth)throw new Error("Enter the admin token or sign in to an authorised profile.");
      await load(auth);setToken(auth);
    }catch(err){setError(displayError(err));}
    finally{setBusy(false);}
  }
  async function save(){
    setBusy(true);setNotice("");setError("");
    try{
      let value:unknown;
      try{value=JSON.parse(draft);}catch{throw new Error("Check the configuration JSON syntax.");}
      await api("/admin/configuration",{method:"PUT",body:JSON.stringify(value)},token);
      setNotice("Configuration saved and recorded in the audit log.");
      await load(token);
    }catch(err){setError(displayError(err));}
    finally{setBusy(false);}
  }
  return <main className="main-shell admin-page"><section className="secondary-page">
    <Link href="/" className="text-button">← MoveKochi</Link>
    <div className="secondary-heading"><ShieldCheck/><h1>Operations</h1></div>
    {error&&<p className="inline-error" role="alert">{error}</p>}
    {notice&&<p className="inline-success" role="status">{notice}</p>}
    {!stats ? <form className="settings-form sub-card" onSubmit={e=>{e.preventDefault();void signIn(false);}}>
      <label>Administrative access token<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></label>
      <div><button className="primary-button" disabled={busy||!token}>Open dashboard</button>
        {supabase&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>void signIn(true)}>Use your account</button>}</div>
    </form>:<>
      <section className="sub-card"><h2>Search activity</h2>
        <div className="admin-stats"><p><strong>{stats.metrics.total_searches}</strong>Searches in 30 days</p>
          <p><strong>{stats.metrics.success_rate===null?"—":`${stats.metrics.success_rate}%`}</strong>Search success</p>
          <p><strong>{Object.values(stats.api_usage_since_start).reduce((a,b)=>a+b,0)}</strong>Requests since startup</p></div>
        <details><summary>Popular points, selected modes and errors</summary><pre>{JSON.stringify(stats.metrics,null,2)}</pre></details>
        <details><summary>Provider and dataset status</summary><pre>{JSON.stringify(stats.providers,null,2)}</pre></details>
      </section>
      <section className="sub-card"><h2>Configuration</h2>
        <p>Edit fare models, sources, enabled modes, station closures, operating hours, booking links and ranking weights.</p>
        <label className="sr-only" htmlFor="configuration">Configuration JSON</label>
        <textarea id="configuration" className="admin-config" value={draft} onChange={e=>setDraft(e.target.value)} spellCheck={false}/>
        <div className="admin-actions"><button className="primary-button" disabled={busy} onClick={()=>void save()}>Save configuration</button>
          <button className="secondary-button" disabled={busy} onClick={()=>void signIn(false)}>Refresh</button>
          <button className="secondary-button" onClick={()=>{setStats(null);setToken("");setDraft("");setNotice("");}}>Lock dashboard</button></div>
      </section>
    </>}
  </section></main>;
}
