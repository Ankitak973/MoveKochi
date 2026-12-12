"use client";

import {useState} from "react";
import {Mail,Smartphone} from "lucide-react";
import {displayError,supabase} from "@/lib/client";

type Flow="signin"|"signup";
type Method="email"|"mobile";
const mobileAuthEnabled=process.env.NEXT_PUBLIC_ENABLE_MOBILE_AUTH==="true";

function mobileNumber(value:string){
  const compact=value.trim().replace(/[\s()-]/g,"");
  if(/^[6-9]\d{9}$/.test(compact))return `+91${compact}`;
  if(/^\+[1-9]\d{7,14}$/.test(compact))return compact;
  throw new Error("Enter a 10-digit Indian mobile number or include the country code.");
}

export function ProfileAuth({account}:{account?:string}){
  const [flow,setFlow]=useState<Flow>("signin");
  const [method,setMethod]=useState<Method>("email");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [mobile,setMobile]=useState("");
  const [code,setCode]=useState("");
  const [challenge,setChallenge]=useState("");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);

  function resetChallenge(){
    setPassword("");setChallenge("");setCode("");setMessage("");setError("");
  }

  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(!supabase||busy||(method==="mobile"&&!mobileAuthEnabled))return;
    setBusy(true);setError("");setMessage("");
    try{
      if(method==="mobile"){
        if(challenge){
          const {error}=await supabase.auth.verifyOtp({phone:challenge,token:code,type:"sms"});
          if(error)throw error;
          resetChallenge();
        }else{
          const phone=mobileNumber(mobile);
          const {error}=await supabase.auth.signInWithOtp({phone,options:{shouldCreateUser:flow==="signup"}});
          if(error)throw error;
          setChallenge(phone);setMessage(`Enter the verification code sent to ${phone}.`);
        }
      }else{
        const address=email.trim();
        const response=flow==="signup"
          ? await supabase.auth.signUp({email:address,password,options:{emailRedirectTo:`${location.origin}/?view=profile`}})
          : await supabase.auth.signInWithPassword({email:address,password});
        if(response.error)throw response.error;
        setPassword("");
        if(flow==="signup"&&!response.data.session)setMessage("Check your email for the confirmation link.");
      }
    }catch(error){setError(displayError(error));}finally{setBusy(false);}
  }

  async function signOut(){
    if(!supabase)return;
    setBusy(true);setError("");
    try{
      const {error}=await supabase.auth.signOut();
      if(error)throw error;
      resetChallenge();setFlow("signin");
    }catch(error){setError(displayError(error));}finally{setBusy(false);}
  }

  const signup=flow==="signup";
  const action=method==="mobile"?challenge?"Verify code":"Send SMS code":signup?"Create account":"Sign in";
  return <section className="sub-card account-card">
    <h2>{account?"Your account":signup?"Create your MoveKochi account":"Sign in to MoveKochi"}</h2>
    {account?<div className="account-row"><p>{account}</p>
      <button type="button" className="secondary-button" disabled={busy} onClick={()=>void signOut()}>Sign out</button></div>:<>
      <p className="muted">Sign in to keep your recent journeys across devices.</p>
      <div className="preferences-tabs account-methods" role="group" aria-label="Sign-in method">
        <button type="button" aria-pressed={method==="email"} disabled={busy} onClick={()=>{setMethod("email");resetChallenge();}}><Mail size={15}/> Email</button>
        <button type="button" aria-pressed={method==="mobile"} disabled={busy} onClick={()=>{setMethod("mobile");resetChallenge();}}><Smartphone size={15}/> Mobile</button>
      </div>
      {method==="mobile"&&!mobileAuthEnabled?
        <p className="muted" role="status">Mobile sign-in is not available yet. Use Email to create an account or sign in.</p>:
      <form className="settings-form" onSubmit={submit}>
        {method==="email"?<>
          <label>Email<input type="email" required value={email} autoComplete="email" onChange={event=>setEmail(event.target.value)}/></label>
          <label>Password<input type="password" required minLength={signup?8:undefined} value={password}
            autoComplete={signup?"new-password":"current-password"} onChange={event=>setPassword(event.target.value)}/></label>
        </>:challenge?
          <label>Verification code<input type="text" required inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]{6,10}" maxLength={10} value={code} onChange={event=>setCode(event.target.value.replace(/\D/g,""))}/></label>:
          <label>Mobile number<input type="tel" required value={mobile} autoComplete="tel" placeholder="+91"
            onChange={event=>setMobile(event.target.value)}/></label>}
        <div><button className="primary-button" disabled={busy||!supabase}>{busy?"Please wait…":action}</button>
          {challenge&&<button type="button" className="secondary-button" disabled={busy} onClick={resetChallenge}>Change mobile number</button>}
          {!challenge&&<button type="button" className="secondary-button" disabled={busy}
            onClick={()=>{setFlow(signup?"signin":"signup");resetChallenge();}}>{signup?"Back to sign in":"Create an account"}</button>}
        </div>
      </form>}
      {!supabase&&<p className="muted" role="status">Live account sign-in has not been configured for this deployment. Guest journeys are kept on this device.</p>}
    </>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert" className="inline-error">{error}</p>}
  </section>;
}
