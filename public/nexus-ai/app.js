const $ = selector => document.querySelector(selector);
const loginView = $("#login-view");
const workspaceView = $("#workspace-view");
const loginForm = $("#login-form");
const loginError = $("#login-error");
const logoutButton = $("#logout-button");
const installButton = $("#install-button");
const agentsList = $("#agents-list");
const missionsList = $("#missions-list");
const preparationPanel = $("#preparation-panel");
let deferredInstallPrompt = null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
async function api(path, options = {}) {
  const response = await fetch(path, {credentials:"same-origin",cache:"no-store",...options,headers:{...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(data.error || "Une erreur est survenue."); error.status=response.status; throw error; }
  return data;
}
function showLogin(message = "") {
  loginView.classList.remove("hidden"); workspaceView.classList.add("hidden"); logoutButton.classList.add("hidden"); loginError.textContent=message;
}
function showWorkspace() {
  loginView.classList.add("hidden"); workspaceView.classList.remove("hidden"); logoutButton.classList.remove("hidden"); $("#connection-status").innerHTML="<i></i> Espace connecté";
}
async function loadAgents() {
  const data=await api("/api/nexus-ai/agents"); const agents=data.agents||[]; $("#agent-count").textContent=String(agents.length);
  agentsList.innerHTML=agents.length?agents.map(agent=>'<article class="agent-card"><div class="agent-top"><span class="agent-icon">✦</span><span class="agent-state">'+(agent.executionEnabled?"PRÊT":"CONFIGURATION")+'</span></div><div class="agent-category">'+escapeHtml(agent.category)+'</div><h3>'+escapeHtml(agent.name)+'</h3><p>'+escapeHtml(agent.description)+'</p></article>').join(""):'<div class="empty-state">Aucun agent disponible.</div>';
}
async function loadMissions() {
  const data=await api("/api/nexus-ai/missions"); const missions=data.missions||[]; $("#mission-count").textContent=String(missions.length);
  if(!missions.length){missionsList.innerHTML='<div class="empty-state">Aucune mission pour le moment.<br>Créez votre première mission à gauche.</div>';return;}
  missionsList.innerHTML=missions.map(mission=>'<article class="mission-item"><div class="mission-item-head"><div><h4>'+escapeHtml(mission.title)+'</h4><p>'+escapeHtml(mission.brief)+'</p></div><span class="draft-tag">BROUILLON</span></div><button type="button" data-prepare="'+escapeHtml(mission.id)+'">Préparer la mission →</button></article>').join("");
}
function renderPreparation(data) {
  const prep=data.preparation;
  const scenes=(prep.scriptTemplate||[]).map(scene=>'<div class="scene"><strong>Scène '+scene.scene+' · '+escapeHtml(scene.role)+' · '+escapeHtml(scene.duration)+'</strong><p><b>Visuel :</b> '+escapeHtml(scene.visual)+'</p><p><b>Voix off :</b> '+escapeHtml(scene.voiceover)+'</p></div>').join("");
  preparationPanel.innerHTML='<div class="eyebrow">FICHE DE PRÉPARATION</div><h3>'+escapeHtml(prep.mission.title)+'</h3><p>'+escapeHtml(prep.notice)+'</p><h4>Plan de mission</h4><ul>'+(prep.plan||[]).map(item=>'<li>'+escapeHtml(item)+'</li>').join("")+'</ul><h4>Trame du script</h4>'+scenes+'<h4>Vérifications avant publication</h4><ul>'+(prep.checklist||[]).map(item=>'<li>'+escapeHtml(item)+'</li>').join("")+'</ul><p><b>Validation humaine obligatoire.</b> Cette fiche est un modèle de préparation ; aucune génération IA ni publication automatique n’est activée.</p>';
  preparationPanel.classList.remove("hidden"); preparationPanel.scrollIntoView({behavior:"smooth",block:"start"});
}
async function connect() {
  try { await api("/api/nexus-ai/session"); showWorkspace(); await Promise.all([loadAgents(),loadMissions()]); }
  catch(error){if(error.status===401)showLogin();else if(error.status===403)showLogin("Ce compte n’a pas les droits administrateur nécessaires pour NEXUS AI.");else showLogin(error.message);}
}
loginForm.addEventListener("submit",async event=>{
  event.preventDefault(); const submit=loginForm.querySelector("button[type=submit]"); submit.disabled=true; loginError.textContent="Connexion en cours…";
  try { await api("/api/login",{method:"POST",body:JSON.stringify({email:$("#email").value.trim(),password:$("#password").value})}); $("#password").value=""; await connect(); }
  catch(error){showLogin(error.message);} finally{submit.disabled=false;}
});
logoutButton.addEventListener("click",async()=>{try{await api("/api/logout",{method:"POST"});}catch{}showLogin("Vous êtes déconnecté.");});
$("#mission-form").addEventListener("submit",async event=>{
  event.preventDefault();const form=event.currentTarget;const button=form.querySelector("button[type=submit]");const message=$("#mission-error");button.disabled=true;message.textContent="Enregistrement…";
  try{await api("/api/nexus-ai/missions",{method:"POST",body:JSON.stringify({title:$("#mission-title").value.trim(),brief:$("#mission-brief").value.trim()})});form.reset();message.textContent="Mission créée.";message.style.color="#5be0bd";await loadMissions();}
  catch(error){message.textContent=error.message;message.style.color="#ff879b";}finally{button.disabled=false;}
});
missionsList.addEventListener("click",async event=>{
  const button=event.target.closest("[data-prepare]");if(!button)return;button.disabled=true;
  try{const data=await api("/api/nexus-ai/missions/"+encodeURIComponent(button.dataset.prepare)+"/prepare",{method:"POST",body:"{}"});renderPreparation(data);}
  catch(error){button.insertAdjacentText("afterend"," "+error.message);}finally{button.disabled=false;}
});
$("#refresh-button").addEventListener("click",async()=>{try{await Promise.all([loadAgents(),loadMissions()]);}catch(error){showLogin(error.message);}});
window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();deferredInstallPrompt=event;installButton.classList.remove("hidden");});
installButton.addEventListener("click",async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;installButton.classList.add("hidden");});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/nexus-ai/sw.js",{scope:"/nexus-ai/"}).catch(()=>{}));
connect();