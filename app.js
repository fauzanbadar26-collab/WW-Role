// The Werewolf Lobby V2
// Isi Project URL dan publishable/anon key dari Supabase > Project Settings > API.
const SUPABASE_URL = "https://cciwqswkbkwrmuqnvtwf.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_FttvuJ3YWihR26b-W1UBbA_3gm43oYm";
const client = (window.supabase && SUPABASE_URL.startsWith("https://") && !SUPABASE_ANON_KEY.startsWith("YOUR_"))
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
const views = ["homeView","createView","joinView","moderatorView","playerView"];
let roleRows = [];
let activeGame = null;
let pollTimer = null;
let currentPlayerToken = null;
let noteSaveTimer = null;
let noteLoadVersion = 0;
let isLoadingNote = false;

function show(view){ views.forEach(v=>$(v).classList.toggle("hidden",v!==view)); hideNotice(); }
function notice(message,success=false){const n=$("notice");n.textContent=message;n.className="notice"+(success?" success":"");}
function hideNotice(){$("notice").classList.add("hidden");}
function requireClient(){if(!client){notice("Supabase belum dikonfigurasi. Periksa URL dan key.");return false;}return true;}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function addRole(name="",team="good",description=""){roleRows.push({name,team,description});renderRoles();}
function roleFormValid(){const count=Number($("playerCount").value);return roleRows.length===count && !roleRows.some(r=>!r.name.trim()) && new Set(roleRows.map(r=>r.name.trim().toLowerCase())).size===roleRows.length;}
function renderRoleTotalsOnly(){
  $("roleTotal").textContent=roleRows.length;
  const count=Number($("playerCount").value);
  $("roleCheck").textContent=roleRows.length===count?"Jumlah role sudah sesuai.":`Butuh ${count} role unik.`;
  $("createGame").disabled=!roleFormValid();
}
function renderRoles(){
  $("roleRows").innerHTML=roleRows.map((r,i)=>`<div class="role-row">
    <input aria-label="Nama role" data-name="${i}" placeholder="Nama role" value="${escapeHtml(r.name)}">
    <select aria-label="Tim" data-team="${i}"><option value="good" ${r.team==="good"?"selected":""}>Good</option><option value="evil" ${r.team==="evil"?"selected":""}>Evil</option></select>
    <button class="remove-role" data-remove="${i}" title="Hapus role">×</button>
    <input class="role-description-input" aria-label="Deskripsi role" data-desc="${i}" placeholder="Penjelasan kemampuan role" value="${escapeHtml(r.description)}">
  </div>`).join("");
  renderRoleTotalsOnly();
}
$("roleRows").addEventListener("input",e=>{
  const i=Number(e.target.dataset.name??e.target.dataset.desc);
  if(!Number.isNaN(i)){if(e.target.dataset.name!==undefined)roleRows[i].name=e.target.value;if(e.target.dataset.desc!==undefined)roleRows[i].description=e.target.value;renderRoleTotalsOnly();}
});
$("roleRows").addEventListener("change",e=>{if(e.target.dataset.team!==undefined){roleRows[Number(e.target.dataset.team)].team=e.target.value;}});
$("roleRows").addEventListener("click",e=>{if(e.target.dataset.remove!==undefined){roleRows.splice(Number(e.target.dataset.remove),1);renderRoles();}});
$("playerCount").addEventListener("input",renderRoleTotalsOnly);
$("showCreate").onclick=()=>{show("createView");if(!roleRows.length){for(let i=0;i<8;i++)addRole();}};
$("showJoin").onclick=()=>show("joinView");
document.querySelectorAll("[data-back]").forEach(b=>b.onclick=()=>show("homeView"));
$("addRole").onclick=()=>addRole();

async function rpc(name,args){const {data,error}=await client.rpc(name,args);if(error)throw error;return data;}

$("createGame").onclick=async()=>{
  if(!requireClient())return;
  if(!roleFormValid()){notice("Jumlah role harus sesuai dengan jumlah pemain dan nama role tidak boleh kosong/duplikat.");return;}
  const roles=roleRows.map(r=>({name:r.name.trim(),team:r.team,description:r.description.trim()}));
  try{
    $("createGame").disabled=true;
    const result=await rpc("create_werewolf_game",{p_player_count:Number($("playerCount").value),p_roles:roles});
    activeGame={code:result.game_code,moderatorToken:result.moderator_token};
    $("modGameCode").textContent=result.game_code;$("shareCode").textContent=result.game_code;
    const invite=new URL(window.location.href);invite.searchParams.set("game",result.game_code);
    $("inviteLink").value=invite.toString();
    show("moderatorView");await refreshModerator();pollTimer=setInterval(refreshModerator,3000);
  }catch(e){notice(e.message||"Gagal membuat game.");}
  finally{renderRoleTotalsOnly();}
};

$("joinGame").onclick=async()=>{
  if(!requireClient())return;
  const code=$("joinCode").value.trim().toUpperCase(),name=$("playerName").value.trim();
  if(!code||!name){notice("Isi kode game dan nama pemain.");return;}
  try{
    const result=await rpc("join_werewolf_game",{p_game_code:code,p_player_name:name});
    currentPlayerToken=result.player_token;activeGame={code};
    $("playerWelcome").textContent=`Halo, ${name}`;$("playerLobbyCode").textContent=code;
    $("waitingState").classList.remove("hidden");$("roleReveal").classList.add("hidden");$("endedState").classList.add("hidden");
    show("playerView");startPlayerPolling();
  }catch(e){notice(e.message||"Tidak bisa bergabung ke game.");}
};

function renderPlayers(players){
  $("playerList").innerHTML=players.map(p=>`<div class="player-item"><span class="player-dot"></span>${escapeHtml(p.name)}<small>JOINED</small></div>`).join("")||'<p class="muted small">Belum ada pemain bergabung.</p>';
}
function renderAssignments(players){
  $("assignmentRows").innerHTML=players.map(p=>{
    const r=p.role||{};
    const team=r.team==="evil"?"EVIL":"GOOD";
    return `<tr><td>${escapeHtml(p.name)}</td><td><strong>${escapeHtml(r.name||"—")}</strong></td><td><span class="team-tag ${team.toLowerCase()}">${team}</span></td><td>${escapeHtml(r.description||"—")}</td></tr>`;
  }).join("");
}
async function refreshModerator(){
  if(!activeGame?.moderatorToken)return;
  try{
    const data=await rpc("get_werewolf_lobby",{p_game_code:activeGame.code,p_moderator_token:activeGame.moderatorToken});
    $("playerProgress").textContent=`${data.players.length} / ${data.player_count}`;
    renderPlayers(data.players);
    $("gameStatus").textContent=data.status.toUpperCase();
    const started=data.status==="started";
    const ended=data.status==="ended";
    $("startGame").classList.toggle("hidden",started||ended);
    $("startGame").disabled=data.players.length!==data.player_count;
    $("modHint").textContent=ended?"Sesi telah diakhiri.":started?"Game sedang berjalan. Moderator dapat melihat assignment dan mencatat kejadian malam.":`Menunggu ${data.player_count-data.players.length} pemain lagi.`;
    $("assignmentSection").classList.toggle("hidden",!started);
    $("notesSection").classList.toggle("hidden",!started);
    $("sessionControls").classList.toggle("hidden",ended);
    $("assignmentRows").innerHTML=started?data.players.map(p=>{
      const r=p.role||{};const team=r.team==="evil"?"EVIL":"GOOD";
      return `<tr><td>${escapeHtml(p.name)}</td><td><strong>${escapeHtml(r.name||"—")}</strong></td><td><span class="team-tag ${team.toLowerCase()}">${team}</span></td><td>${escapeHtml(r.description||"—")}</td></tr>`;
    }).join(""):"";
    if(started && !isLoadingNote && !$("nightNotes").dataset.loaded){await loadNightNote();}
  }catch(e){notice(e.message||"Gagal memperbarui lobby.");}
}
$("startGame").onclick=async()=>{
  if(!activeGame?.moderatorToken)return;
  try{await rpc("start_werewolf_game",{p_game_code:activeGame.code,p_moderator_token:activeGame.moderatorToken});$("nightNotes").dataset.loaded="";await refreshModerator();notice("Game dimulai! Role telah diacak.",true);}
  catch(e){notice(e.message||"Gagal memulai game.");}
};
$("copyCode").onclick=async()=>{try{await navigator.clipboard.writeText($("inviteLink").value);notice("Link undangan berhasil disalin.",true);}catch{notice("Link undangan: "+$("inviteLink").value);}};
$("newGame").onclick=()=>{clearInterval(pollTimer);clearTimeout(noteSaveTimer);activeGame=null;show("homeView");};

async function startPlayerPolling(){
  clearInterval(pollTimer);
  const check=async()=>{
    if(!currentPlayerToken||!activeGame)return;
    try{
      const data=await rpc("get_my_werewolf_role",{p_game_code:activeGame.code,p_player_token:currentPlayerToken});
      if(data?.status==="ended"){
        clearInterval(pollTimer);$("waitingState").classList.add("hidden");$("roleReveal").classList.add("hidden");$("endedState").classList.remove("hidden");
      }else if(data?.status==="started"&&data.role){
        $("waitingState").classList.add("hidden");$("endedState").classList.add("hidden");$("roleReveal").classList.remove("hidden");
        $("revealedRole").textContent=data.role.name;$("revealedTeam").textContent=data.role.team==="evil"?"EVIL ALIGNMENT":"GOOD ALIGNMENT";
        $("revealedDescription").textContent=data.role.description||"Tidak ada deskripsi untuk role ini.";
      }else{
        $("waitingState").classList.remove("hidden");$("roleReveal").classList.add("hidden");$("endedState").classList.add("hidden");
      }
    }catch(e){clearInterval(pollTimer);notice(e.message||"Tidak dapat memeriksa status game.");}
  };
  await check();pollTimer=setInterval(check,2500);
}

async function loadNightNote(){
  if(!activeGame?.moderatorToken)return;
  const version=++noteLoadVersion;isLoadingNote=true;
  try{
    const night=Math.max(1,Number($("nightNumber").value)||1);
    const data=await rpc("get_werewolf_night_note",{p_game_code:activeGame.code,p_moderator_token:activeGame.moderatorToken,p_night_number:night});
    if(version!==noteLoadVersion)return;
    $("nightNotes").value=data?.notes||"";$("nightNotes").dataset.loaded=String(night);
    $("notesSaveStatus").textContent="Catatan dimuat";
  }catch(e){notice(e.message||"Gagal memuat catatan malam.");}
  finally{isLoadingNote=false;}
}
async function saveNightNote(){
  if(!activeGame?.moderatorToken||isLoadingNote)return;
  const night=Math.max(1,Number($("nightNumber").value)||1),notes=$("nightNotes").value;
  $("notesSaveStatus").textContent="Menyimpan...";
  try{
    await rpc("save_werewolf_night_note",{p_game_code:activeGame.code,p_moderator_token:activeGame.moderatorToken,p_night_number:night,p_notes:notes});
    $("notesSaveStatus").textContent="Tersimpan ✓";
  }catch(e){$("notesSaveStatus").textContent="Gagal menyimpan";notice(e.message||"Gagal menyimpan catatan.");}
}
$("nightNotes").addEventListener("input",()=>{
  if(isLoadingNote)return;
  $("notesSaveStatus").textContent="Ada perubahan...";
  clearTimeout(noteSaveTimer);noteSaveTimer=setTimeout(saveNightNote,700);
});
$("loadNightNote").onclick=loadNightNote;
$("nightNumber").addEventListener("change",async()=>{
  clearTimeout(noteSaveTimer);
  await loadNightNote();
});

$("resetGame").onclick=async()=>{
  if(!activeGame?.moderatorToken)return;
  if(!confirm("Reset session? Semua pemain tetap di lobby, tetapi setiap orang akan mendapat role baru secara acak."))return;
  try{
    $("resetGame").disabled=true;
    await rpc("reset_werewolf_game",{p_game_code:activeGame.code,p_moderator_token:activeGame.moderatorToken});
    $("nightNumber").value=1;$("nightNotes").value="";$("nightNotes").dataset.loaded="";
    await refreshModerator();notice("Session berhasil di-reset. Semua role sudah diacak ulang.",true);
  }catch(e){notice(e.message||"Gagal reset session.");}
  finally{$("resetGame").disabled=false;}
};
$("endGame").onclick=async()=>{
  if(!activeGame?.moderatorToken)return;
  if(!confirm("Akhiri session secara permanen? Semua pemain tidak akan bisa melihat role lagi."))return;
  try{
    await rpc("end_werewolf_game",{p_game_code:activeGame.code,p_moderator_token:activeGame.moderatorToken});
    await refreshModerator();notice("Session telah diakhiri.",true);
  }catch(e){notice(e.message||"Gagal mengakhiri session.");}
};

renderRoles();
const invitedGame=new URLSearchParams(window.location.search).get("game");
if(invitedGame){$("joinCode").value=invitedGame.toUpperCase();show("joinView");}
