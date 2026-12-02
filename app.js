const $ = (s) => document.querySelector(s);
const result = $("#result");
async function api(path, options={}) {
  const r = await fetch(path, { headers: {"Content-Type":"application/json"}, ...options });
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}
function show(message, error=false) {
  result.hidden=false; result.className="result"+(error?" error":""); result.textContent=message;
}
async function status() {
  try {
    const s=await api("/api/status");
    $("#connection").textContent=s.configured?"Backend configured":"Backend not configured";
    $("#connection").className="status "+(s.configured?"good":"bad");
  } catch {
    $("#connection").textContent="Backend unavailable";
    $("#connection").className="status bad";
  }
}
async function loadServers() {
  const el=$("#servers"); el.textContent="Loading…";
  try {
    const servers=await api("/api/servers");
    if(!servers.length){el.textContent="No servers found yet.";return;}
    el.innerHTML="";
    for(const s of servers){
      const row=document.createElement("div"); row.className="server";
      const info=document.createElement("div"); info.innerHTML="";
      const name=document.createElement("strong"); name.textContent=s.name;
      const meta=document.createElement("small"); meta.textContent=`${s.identifier} · ${s.status||"status unavailable"}`;
      info.append(name,meta);
      const actions=document.createElement("div");
      for(const signal of ["start","restart","stop"]){
        const b=document.createElement("button"); b.className="secondary"; b.textContent=signal;
        b.onclick=async()=>{b.disabled=true;try{await api(`/api/servers/${encodeURIComponent(s.identifier)}/power`,{method:"POST",body:JSON.stringify({signal})});await loadServers()}catch(e){show(e.message,true)}finally{b.disabled=false}};
        actions.append(b);
      }
      row.append(info,actions);el.append(row);
    }
  } catch(e){el.textContent=e.message}
}
$("#create-form").addEventListener("submit",async e=>{
  e.preventDefault(); const btn=$("#create-btn");btn.disabled=true;btn.textContent="Sending request…";
  try{
    const f=new FormData(e.currentTarget);const body=Object.fromEntries(f.entries());
    for(const k of ["memoryMb","diskMb","maxPlayers"])body[k]=Number(body[k]);
    const r=await api("/api/servers",{method:"POST",body:JSON.stringify(body)});
    show(`${r.message}\n${JSON.stringify(r.server,null,2)}\n${r.note}`);
    await loadServers();
  }catch(err){show(err.message,true)}
  finally{btn.disabled=false;btn.innerHTML='Create Minecraft server <span>↗</span>'}
});
$("#refresh").onclick=loadServers;
status();loadServers();