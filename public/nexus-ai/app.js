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
let currentSession = null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function api(path, options = {}) {
  return fetch(path, {credentials:"same-origin",cache:"no-store",...options,headers:{...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}})
    .then(async response => {
      const data=await response.json().catch(()=>({}));
      if(!response.ok){const error=new Error(data.error||"Une erreur est survenue.");error.status=response.status;throw error;}
      return data;
    });
}
function showLogin(message = "") {
  loginView.classList.remove("hidden"); workspaceView.classList.add("hidden"); logoutButton.classList.add("hidden"); loginError.textContent=message;
}
function showWorkspace() {
  loginView.classList.add("hidden"); workspaceView.classList.remove("hidden"); logoutButton.classList.remove("hidden");
  $("#connection-status").innerHTML="<i></i> Espace connecté";
  const labels={administrateur:"Administrateur",editeur:"Éditeur",lecteur:"Lecteur"};
  $("#role-status").textContent="Votre rôle : "+(labels[currentSession?.role]||"Non défini");
  $("#mission-form").classList.toggle("hidden",!currentSession?.canEdit);
}
async function loadAgents() {
  const data=await api("/api/nexus-ai/agents"); const agents=data.agents||[];
  $("#agent-count").textContent=String(agents.length);
  agentsList.innerHTML=agents.length?agents.map(agent=>'<article class="agent-card"><div class="agent-top"><span class="agent-icon">✦</span><span class="agent-state">'+(agent.executionEnabled?"ACTIF":"CONFIGURATION")+'</span></div><div class="agent-category">'+escapeHtml(agent.category)+'</div><h3>'+escapeHtml(agent.name)+'</h3><p>'+escapeHtml(agent.description)+'</p><p class="agent-model">Modèle : '+escapeHtml(agent.model||"Non configuré")+'</p></article>').join(""):'<div class="empty-state">Aucun agent disponible.</div>';
}
async function loadRoles() {
  const panel=$("#role-management");
  if(currentSession?.role!=="administrateur"){panel.classList.add("hidden");return;}
  panel.classList.remove("hidden");
  const data=await api("/api/nexus-ai/roles");
  const members=data.members||[];
  $("#roles-list").innerHTML=members.map(member=>{
    const options=(member.role==="non_configure"?'<option value="non_configure" selected disabled>Choisir un rôle</option>':"")+[["administrateur","Administrateur"],["editeur","Éditeur"],["lecteur","Lecteur"]]
      .map(([value,label])=>'<option value="'+value+'" '+(member.role===value?"selected":"")+'>'+label+'</option>').join("");
    return '<div class="role-row"><div><strong>'+escapeHtml(member.full_name||member.email||member.id)+'</strong><small>'+escapeHtml(member.email)+' · compte 221 Cloud : '+escapeHtml(member.platform_role)+'</small></div><select data-role-select="'+escapeHtml(member.id)+'">'+options+'</select><button type="button" data-save-role="'+escapeHtml(member.id)+'">Enregistrer</button></div>';
  }).join("")||'<p class="muted">Aucun compte actif trouvé.</p>';
}
function statusOptions(selected) {
  return ["En préparation","À vérifier","Validée"].map(status=>'<option value="'+escapeHtml(status)+'" '+(status===selected?"selected":"")+'>'+escapeHtml(status)+'</option>').join("");
}
async function loadMissions() {
  const data=await api("/api/nexus-ai/missions"); const missions=data.missions||[];
  $("#mission-count").textContent=String(missions.length);
  if(!missions.length){missionsList.innerHTML='<div class="empty-state">Aucune mission pour le moment.</div>';return;}
  missionsList.innerHTML=missions.map(mission=>{
    const type=mission.mission_type==="futpulse"?"FUTPULSE":"VIDÉO";
    const status=currentSession?.canEdit?'<div class="mission-status-editor"><select data-status="'+escapeHtml(mission.id)+'">'+statusOptions(mission.status)+'</select><button type="button" data-save-status="'+escapeHtml(mission.id)+'">Enregistrer le statut</button></div>':'';
    const run=currentSession?.canEdit?'<button type="button" data-run="'+escapeHtml(mission.id)+'">Lancer l’agent IA →</button>':'';
    const content=mission.content?'<details class="mission-content"><summary>Consulter le dernier dossier</summary><pre class="ai-output">'+escapeHtml(mission.content)+'</pre></details>':'';
    return '<article class="mission-item"><div class="mission-item-head"><div><div class="agent-category">'+type+'</div><h4>'+escapeHtml(mission.title)+'</h4><p>'+escapeHtml(mission.brief)+'</p></div><span class="draft-tag">'+escapeHtml(mission.status||"En préparation")+'</span></div>'+status+run+content+'</article>';
  }).join("");
}
function renderPreparation(data) {
  const run=data.run;
  const sources=(run.sources||[]).map(source=>'<li><a href="'+escapeHtml(source.url)+'" target="_blank" rel="noopener noreferrer">'+escapeHtml(source.title||source.url)+'</a></li>').join("");
  preparationPanel.innerHTML='<div class="eyebrow">RÉSULTAT DE L’AGENT IA</div><h3>'+escapeHtml(run.mission_title||"Mission NEXUS")+'</h3><p class="muted">Agent : '+escapeHtml(run.agent_id||"NEXUS")+' · Modèle : '+escapeHtml(run.model)+'</p><pre class="ai-output">'+escapeHtml(run.output)+'</pre>'+(sources?'<h4>Sources retournées par Tavily</h4><ul>'+sources+'</ul>':'')+'<p class="validation-note"><b>Validation humaine obligatoire.</b> '+escapeHtml(data.notice||"Vérifiez les faits et les droits avant toute publication.")+'</p>';
  preparationPanel.classList.remove("hidden"); preparationPanel.scrollIntoView({behavior:"smooth",block:"start"});
}
async function connect() {
  try {
    currentSession=await api("/api/nexus-ai/session");
    showWorkspace();
    await Promise.all([loadAgents(),loadMissions(),loadRoles()]);
  } catch(error) {
    currentSession=null;
    if(error.status===401)showLogin();
    else if(error.status===403)showLogin(error.message);
    else showLogin(error.message);
  }
}
loginForm.addEventListener("submit",async event=>{
  event.preventDefault();const submit=loginForm.querySelector("button[type=submit]");submit.disabled=true;loginError.textContent="Connexion en cours…";
  try{await api("/api/nexus-ai/auth/login",{method:"POST",body:JSON.stringify({email:$("#email").value.trim(),password:$("#password").value})});$("#password").value="";await connect();}
  catch(error){showLogin(error.message);}finally{submit.disabled=false;}
});
logoutButton.addEventListener("click",async()=>{try{await api("/api/nexus-ai/auth/logout",{method:"POST"});}catch{}currentSession=null;showLogin("Vous êtes déconnecté.");});
$("#mission-type").addEventListener("change",()=>{
  const futpulse=$("#mission-type").value==="futpulse";
  $("#video-options").classList.toggle("hidden",futpulse);
  $("#futpulse-options").classList.toggle("hidden",!futpulse);
});
$("#mission-form").addEventListener("submit",async event=>{
  event.preventDefault();const form=event.currentTarget;const button=form.querySelector("button[type=submit]");const message=$("#mission-error");button.disabled=true;message.textContent="Enregistrement…";
  const type=$("#mission-type").value;
  const metadata={topic:$("#mission-title").value.trim(),audience:$("#mission-audience").value.trim(),platform:$("#mission-platform").value.trim(),notes:$("#mission-brief").value.trim()};
  if(type==="video")metadata.duration=Number($("#mission-duration").value);
  else metadata.content_type=$("#mission-content-type").value;
  try{
    await api("/api/nexus-ai/missions",{method:"POST",body:JSON.stringify({mission_type:type,title:$("#mission-title").value.trim(),brief:$("#mission-brief").value.trim(),metadata})});
    form.reset();$("#mission-type").value=type;$("#mission-type").dispatchEvent(new Event("change"));
    message.textContent="Mission créée dans l’espace partagé.";message.style.color="#5be0bd";await loadMissions();
  }catch(error){message.textContent=error.message;message.style.color="#ff879b";}
  finally{button.disabled=false;}
});
$("#roles-list").addEventListener("click",async event=>{
  const button=event.target.closest("[data-save-role]");if(!button)return;
  const id=button.dataset.saveRole;
  const selected=$("#roles-list").querySelector('[data-role-select="'+CSS.escape(id)+'"]');
  if(!selected)return;
  button.disabled=true;
  try{
    await api("/api/nexus-ai/roles/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify({role:selected.value})});
    button.textContent="Enregistré";
  }catch(error){button.insertAdjacentText("afterend"," "+error.message);}
  finally{button.disabled=false;}
});
missionsList.addEventListener("click",async event=>{
  const statusButton=event.target.closest("[data-save-status]");
  if(statusButton){
    statusButton.disabled=true;
    try{
      const id=statusButton.dataset.saveStatus;
      await api("/api/nexus-ai/missions/"+encodeURIComponent(id)+"/status",{method:"PATCH",body:JSON.stringify({status:missionsList.querySelector('[data-status="'+CSS.escape(id)+'"]').value})});
      await loadMissions();
    }catch(error){statusButton.insertAdjacentText("afterend"," "+error.message);}
    finally{statusButton.disabled=false;}
    return;
  }
  const button=event.target.closest("[data-run]");if(!button)return;
  button.disabled=true;const oldText=button.textContent;button.textContent="Génération en cours…";
  try{const data=await api("/api/nexus-ai/missions/"+encodeURIComponent(button.dataset.run)+"/run",{method:"POST",body:"{}"});renderPreparation(data);await loadMissions();}
  catch(error){button.insertAdjacentText("afterend"," "+error.message);}
  finally{button.disabled=false;button.textContent=oldText;}
});
$("#refresh-button").addEventListener("click",async()=>{try{await Promise.all([loadAgents(),loadMissions()]);}catch(error){showLogin(error.message);}});
window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();deferredInstallPrompt=event;installButton.classList.remove("hidden");});
installButton.addEventListener("click",async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;installButton.classList.add("hidden");});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/nexus-ai/sw.js",{scope:"/nexus-ai/"}).catch(()=>{}));
connect();
