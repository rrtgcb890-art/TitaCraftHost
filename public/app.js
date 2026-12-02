const $ = (s) => document.querySelector(s);
let token = "";
async function api(path, options={}) {
  const response = await fetch(path,{...options,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(options.headers||{})}});
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw new Error(data.error||"Request failed ("+response.status+")");
  return data;
}
function show(message,error=false){const el=$("#result");el.hidden=false;el.className="result"+(error?" error":"");el.textContent=message}
async function refreshStatus(){try{const s=await api("/api/status");$("#connection").textContent=s.configured?"Panel settings detected":"Backend needs setup";$("#connection").className="status "+(s.configured?"good":"bad")}catch{$("#connection").textContent="Backend unavailable"}}
async function loadServers(){
 const el=$("#servers");el.textContent="Loading…";
 try{const servers=await api("/api/servers");el.replaceChildren();if(!servers.length){el.textContent="No servers found for the configured panel user.";return}
 for(const s of servers){const row=document.createElement("div");row.className="server";const info=document.createElement("div");const name=document.createElement("strong");name.textContent=s.name;const meta=document.createElement("small");meta.textContent=(s.identifier||"")+" · "+(s.status||"status unavailable");info.append(name,meta);const actions=document.createElement("div");for(const signal of ["start","restart","stop"]){const b=document.createElement("button");b.className="secondary";b.textContent=signal;b.onclick=async()=>{try{await api("/api/servers/"+encodeURIComponent(s.identifier)+"/power",{method:"POST",body:JSON.stringify({signal})});show(signal+" command sent.")}catch(e){show(e.message,true)}};actions.append(b)}row.append(info,actions);el.append(row)}
 }catch(e){el.textContent=e.message}
}
$("#login-form").addEventListener("submit",async e=>{e.preventDefault();const password=new FormData(e.currentTarget).get("password");try{const r=await api("/api/login",{method:"POST",body:JSON.stringify({password})});token=r.token;$("#login-panel").hidden=true;$("#dashboard").hidden=false;await refreshStatus();await loadServers()}catch(err){$("#login-message").textContent=err.message}});
$("#create-form").addEventListener("submit",async e=>{e.preventDefault();const btn=$("#create-btn");btn.disabled=true;try{const body=Object.fromEntries(new FormData(e.currentTarget));for(const k of ["memoryMb","diskMb","maxPlayers"])body[k]=Number(body[k]);const r=await api("/api/servers",{method:"POST",body:JSON.stringify(body)});show(r.message+"\n"+JSON.stringify(r.server,null,2)+"\n"+r.note);await loadServers()}catch(err){show(err.message,true)}finally{btn.disabled=false}});
$("#refresh").onclick=loadServers;
$("#logout").onclick=()=>{token="";$("#dashboard").hidden=true;$("#login-panel").hidden=false;$("#login-form").reset()};
