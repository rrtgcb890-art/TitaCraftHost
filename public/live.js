const $ = s => document.querySelector(s);
let token = "";
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function safe(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c])); }
async function refresh() {
  const data = await api("/api/servers");
  const root = $("#servers");
  if (!data.servers?.length) { root.className = "empty"; root.textContent = "No servers yet. Create your first one."; }
  else {
    root.className = "";
    root.innerHTML = data.servers.map(s => `<article class="server"><div><strong>${safe(s.name || s.id)}</strong><small>${safe((s.edition || "").toUpperCase())} · ${safe(s.version || "version unknown")} · ${safe(s.state || s.status)}</small><small>Server ID: ${safe(s.id)}</small></div><div class="server-actions"><button class="secondary" data-action="start" data-id="${safe(s.id)}">Start</button><button class="secondary" data-action="restart" data-id="${safe(s.id)}">Restart</button><button class="secondary" data-action="stop" data-id="${safe(s.id)}">Stop</button></div></article>`).join("");
  }
  $("#console-server").innerHTML = '<option value="">Choose a server</option>' + (data.servers || []).map(s => `<option value="${safe(s.id)}">${safe(s.name || s.id)}</option>`).join("");
}
$("#login-form").addEventListener("submit", async e => {
  e.preventDefault(); $("#login-message").textContent = "Signing in…";
  try {
    const password = new FormData(e.currentTarget).get("password");
    const data = await api("/api/login", { method: "POST", body: JSON.stringify({ password }) });
    token = data.token; e.currentTarget.reset(); $("#login-panel").hidden = true; $("#dashboard").hidden = false;
    const status = await api("/api/status").catch(() => ({ ok: false, note: "Node is offline or unreachable." }));
    $("#node-status").textContent = status.ok ? "Node online" : "Node offline";
    $("#node-status").className = status.ok ? "status good" : "status";
    await refresh();
  } catch (err) { $("#login-message").textContent = err.message; }
});
$("#create-form").addEventListener("submit", async e => {
  e.preventDefault(); $("#create-message").textContent = "Creating server…";
  const data = Object.fromEntries(new FormData(e.currentTarget));
  for (const key of ["memoryMb","diskGb","maxPlayers"]) data[key] = Number(data[key]);
  try { const result = await api("/api/servers", { method: "POST", body: JSON.stringify(data) }); $("#create-message").textContent = `Server ${result.id} created. Address: ${result.address}:${result.port}. State: ${result.state}.`; e.currentTarget.reset(); await refresh(); }
  catch (err) { $("#create-message").textContent = err.message; }
});
$("#servers").addEventListener("click", async e => {
  const button = e.target.closest("button[data-action]"); if (!button) return;
  button.disabled = true;
  try { await api(`/api/servers/${encodeURIComponent(button.dataset.id)}/${button.dataset.action}`, { method: "POST" }); await refresh(); }
  catch (err) { alert(err.message); }
  finally { button.disabled = false; }
});
$("#refresh").addEventListener("click", () => refresh().catch(e => $("#servers").textContent = e.message));
$("#load-console").addEventListener("click", async () => {
  const id = $("#console-server").value; if (!id) return;
  $("#console-output").textContent = "Loading…";
  try { const data = await api(`/api/servers/${encodeURIComponent(id)}/console`); $("#console-output").textContent = data.logs || "(No output yet)"; }
  catch (e) { $("#console-output").textContent = e.message; }
});

$("#command-form").addEventListener("submit", async e => {
  e.preventDefault();
  const id = $("#console-server").value;
  const command = new FormData(e.currentTarget).get("command");
  if (!id) { $("#console-output").textContent = "Choose a server first."; return; }
  $("#console-output").textContent = "Sending command…";
  try { const result = await api(`/api/servers/${encodeURIComponent(id)}/command`, { method: "POST", body: JSON.stringify({ command }) }); $("#console-output").textContent = result.output || "Command sent."; e.currentTarget.reset(); }
  catch (e) { $("#console-output").textContent = e.message; }
});
async function loadPlugins() {
  const id = $("#console-server").value;
  const root = $("#plugin-list");
  if (!id) { root.textContent = "Choose a Java server to view plugins."; return; }
  try {
    const data = await api(`/api/servers/${encodeURIComponent(id)}/plugins`);
    root.innerHTML = data.plugins.length ? data.plugins.map(name => `<div class="server"><strong>${safe(name)}</strong><button class="danger" data-remove-plugin="${safe(name)}" type="button">Remove</button></div>`).join("") : "No plugins installed.";
  } catch (e) { root.textContent = e.message; }
}
$("#console-server").addEventListener("change", loadPlugins);
$("#plugin-form").addEventListener("submit", async e => {
  e.preventDefault();
  const id = $("#console-server").value, file = new FormData(e.currentTarget).get("plugin");
  if (!id || !file || !file.name.toLowerCase().endsWith(".jar")) { $("#plugin-message").textContent = "Choose a Java server and a .jar file."; return; }
  if (file.size > 9 * 1024 * 1024) { $("#plugin-message").textContent = "Maximum plugin size is 9 MB."; return; }
  $("#plugin-message").textContent = "Uploading…";
  try {
    const base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = reject; reader.readAsDataURL(file); });
    await api(`/api/servers/${encodeURIComponent(id)}/plugins`, { method: "POST", body: JSON.stringify({ name: file.name, base64 }) });
    $("#plugin-message").textContent = "Plugin uploaded. Restart the server to load it.";
    e.currentTarget.reset(); await loadPlugins();
  } catch (err) { $("#plugin-message").textContent = err.message; }
});
$("#plugin-list").addEventListener("click", async e => {
  const button = e.target.closest("[data-remove-plugin]");
  if (!button) return;
  if (!confirm("Remove this plugin JAR?")) return;
  try { const id = $("#console-server").value; await api(`/api/servers/${encodeURIComponent(id)}/plugins/${encodeURIComponent(button.dataset.removePlugin)}`, { method: "DELETE" }); await loadPlugins(); }
  catch (err) { $("#plugin-message").textContent = err.message; }
});

$("#logout").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST" }); } catch {}
  token = ""; $("#dashboard").hidden = true; $("#login-panel").hidden = false; $("#login-message").textContent = "Signed out.";
});
