const $ = s => document.querySelector(s);
const KEY = "titancrafthost-demo-servers";
let servers = [];
try { servers = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { servers = []; }
function save(){ localStorage.setItem(KEY, JSON.stringify(servers)); }
function safe(s){ return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function render(){
 const root = $("#servers");
 if(!servers.length){ root.className="empty"; root.textContent="No demo servers yet. Create one above!"; return; }
 root.className="";
 root.innerHTML=servers.map(s=>'<article class="server"><div><strong>'+safe(s.name)+'</strong><small>'+safe(s.game.toUpperCase())+' · '+safe(s.version)+' · '+s.memoryMb+' MB RAM · '+s.maxPlayers+' players</small><small>Demo server · '+safe(s.status)+'</small></div><div class="server-actions"><button class="secondary" data-action="start" data-id="'+s.id+'">Start</button><button class="secondary" data-action="restart" data-id="'+s.id+'">Restart</button><button class="secondary" data-action="stop" data-id="'+s.id+'">Stop</button><button class="danger" data-action="delete" data-id="'+s.id+'">Delete</button></div></article>').join("");
}
$("#create-form").addEventListener("submit", e=>{
 e.preventDefault();
 const data=Object.fromEntries(new FormData(e.currentTarget));
 const server={id:crypto.randomUUID(),name:data.name.trim(),game:data.game,version:data.version.trim(),memoryMb:Number(data.memoryMb),diskMb:Number(data.diskMb),maxPlayers:Number(data.maxPlayers),status:"Stopped"};
 servers.unshift(server); save(); render();
 $("#result").hidden=false; $("#result").textContent="Demo server created! This is a browser preview only—not a live Minecraft server.";
 e.currentTarget.reset();
});
$("#servers").addEventListener("click", e=>{
 const b=e.target.closest("button[data-action]"); if(!b)return;
 const s=servers.find(x=>x.id===b.dataset.id); if(!s)return;
 if(b.dataset.action==="delete") servers=servers.filter(x=>x.id!==s.id);
 else s.status=b.dataset.action==="stop"?"Stopped":"Running (simulated)";
 save(); render();
});
$("#refresh").addEventListener("click",render);
render();