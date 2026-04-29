const DEFAULT_PLAYERS = ["Finn","Yoda","Joker","Frenchie","Christina","SOQ","Sam","All-Day","LPQ","Q2B","Teddy","J2C","7x","S-King","Stu","Emily","B-Widow","Matty-ICE","Cephus"];
const STORAGE_KEY = "npl_multifile_final_state";
const MEMORY_KEY = "npl_multifile_partner_memory";
const ROSTER_KEY = "npl_saved_rosters";
const LAST_ROSTER_KEY = "npl_last_roster";
const LAST_PLAYERS_KEY = "npl_last_players";
const uid = () => Math.random().toString(36).slice(2,10);

let memory = loadJSON(MEMORY_KEY, {});
let state = loadJSON(STORAGE_KEY, freshState());
let pendingPartnerPlayer = null;

function loadJSON(key, fallback){
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function saveJSON(key, value){ localStorage.setItem(key, JSON.stringify(value)); }
function save(){ saveJSON(STORAGE_KEY, state); }
function saveMemory(){ saveJSON(MEMORY_KEY, memory); }

function freshState(){
  const players = DEFAULT_PLAYERS.map(name => ({id: uid(), name, coupleId: null}));
  return {
    players, attendance:{}, checkedIn:[], activeCouplesToday:[], tables:[], chips:{},
    outOrder:[], bounties:{}, bountyLog:[],
    config:{ totalLeaguePlayers: players.length, finalTableSize: 10 },
    week:{ currentWeek: 1, playersPerTable: 9, coupleRuleEnabled: true, bountyValue: 5, payouts:[100,40,20,0,0], startingStack:7000 },
    game:{ level:1, smallBlind:100, bigBlind:200, levelSecondsRemaining:1200, attendanceLocked:false, finished:false, oneMinuteWarningShown:false },
    weeksArchive:[], pendingBounty:null, editingBountyFor:null, view:"board", swapMode:false, swapIndex:null, mode:"season", seatingLocked:false, tapMode:false, rosterLoaded:false
  };
}

function player(id){ return state.players.find(p => p.id === id); }
function nameOf(id){ return player(id)?.name || ""; }
function present(){ return state.players.filter(p => state.attendance[p.id] === "P"); }
function absent(){ return state.players.filter(p => state.attendance[p.id] === "A"); }
function remaining(){ return present().filter(p => !state.outOrder.includes(p.id)); }
function clamp(n,min,max){ return Math.max(min, Math.min(max, Number(n)||min)); }
function seconds(s){ return Math.floor(s/60)+":"+String(s%60).padStart(2,"0"); }

function applyMemoryLinks(){
  state.players.forEach(p => {
    const partnerName = memory[p.name];
    if(partnerName){
      const q = state.players.find(x => x.name === partnerName);
      if(q && !p.coupleId && !q.coupleId){
        const cid = uid();
        p.coupleId = cid;
        q.coupleId = cid;
      }
    }
  });
}

function initTablesFor(count){
  const per = clamp(state.week.playersPerTable,2,10);
  const tableCount = Math.max(1, Math.ceil(count/per));
  state.tables = Array.from({length:tableCount},(_,i)=>({
    id:i+1,
    seats:Array.from({length:per},(_,seatIndex)=>({seatIndex,playerId:null}))
  }));
}
function occupied(t){ return t.seats.filter(s=>s.playerId).length; }
function isFinalTable(){ return remaining().length <= state.config.finalTableSize; }
function isCoupleActive(p){ return state.week.coupleRuleEnabled && p.coupleId && state.activeCouplesToday.includes(p.coupleId); }
function canSeat(t,p,allowCouples){
  if(occupied(t) >= state.week.playersPerTable) return false;
  if(!allowCouples && isCoupleActive(p)){
    return !t.seats.some(s => {
      if(!s.playerId) return false;
      const o = player(s.playerId);
      return o && isCoupleActive(o) && o.coupleId === p.coupleId;
    });
  }
  return true;
}
function seatPair(pid1, pid2){
  state.tables.forEach(t=>t.seats.forEach(s=>{
    if(s.playerId===pid1 || s.playerId===pid2) s.playerId = null;
  }));

  const table = state.tables
    .filter(t=>t.seats.filter(s=>!s.playerId).length >= 2)
    .sort((a,b)=>occupied(a)-occupied(b))[0];

  if(!table){
    autoSeat(pid1);
    autoSeat(pid2);
    return;
  }

  const seats = table.seats.filter(s=>!s.playerId);
  seats[0].playerId = pid1;
  seats[1].playerId = pid2;
}
function autoSeat(pid){
  const p = player(pid); if(!p) return;

  state.tables.forEach(t=>t.seats.forEach(s=>{ if(s.playerId===pid) s.playerId=null; }));

  if(p.coupleId){
    const partner = state.players.find(x=>x.coupleId===p.coupleId && x.id!==pid && state.attendance[x.id]==="P" && !state.outOrder.includes(x.id));
    if(partner){
      const partnerAlreadySeated = state.tables.some(t=>t.seats.some(s=>s.playerId===partner.id));
      if(partnerAlreadySeated){
        const partnerTable = state.tables.find(t=>t.seats.some(s=>s.playerId===partner.id));
        const empty = partnerTable.seats.find(s=>!s.playerId);
        if(empty){ empty.playerId = pid; return; }
      }
    }
  }

  const candidates = state.tables.filter(t=>occupied(t)<state.week.playersPerTable).sort((a,b)=>occupied(a)-occupied(b));
  const target = candidates.find(t=>canSeat(t,p,isFinalTable())) || candidates[0];
  if(!target) return;
  const seat = target.seats.find(s=>!s.playerId);
  if(seat) seat.playerId = pid;
}
function rebalanceAll(){
  if(state.seatingLocked){
    alert("Seating is locked after Level 2");
    return;
  }

  const active = remaining();
  initTablesFor(active.length || 1);

  const seated = new Set();

  active.forEach(p=>{
    if(seated.has(p.id)) return;

    if(p.coupleId){
      const partner = active.find(x=>x.coupleId===p.coupleId && x.id!==p.id);
      if(partner && !seated.has(partner.id)){
        seatPair(p.id, partner.id);
        seated.add(p.id);
        seated.add(partner.id);
        return;
      }
    }

    autoSeat(p.id);
    seated.add(p.id);
  });

  save();
}

function checkIn(pid, withPartner){
  if(state.game.attendanceLocked) return;

  if(!state.checkedIn.includes(pid)) state.checkedIn.push(pid);
  state.attendance[pid] = "P";
  state.chips[pid] = state.chips[pid] || Number(state.week.startingStack);

  const p = player(pid);
  if(withPartner && p.coupleId){
    const partner = state.players.find(x => x.coupleId === p.coupleId && x.id !== pid);
    if(partner){
      if(!state.checkedIn.includes(partner.id)) state.checkedIn.push(partner.id);
      state.attendance[partner.id] = "P";
      state.chips[partner.id] = state.chips[partner.id] || Number(state.week.startingStack);
      if(!state.activeCouplesToday.includes(p.coupleId)) state.activeCouplesToday.push(p.coupleId);
      if(!state.seatingLocked){
        autoSeat(pid);
        autoSeat(partner.id);
      }
    }
  } else {
    if(!state.seatingLocked) autoSeat(pid);
  }

  save();
  render(); refreshLeagueDropdown();
}
function handlePlayerClick(pid){
  if(state.game.attendanceLocked) return;
  if(state.attendance[pid] === "P") return;
  const p = player(pid);
  const saved = memory[p.name];
  if(saved){
    const q = state.players.find(x => x.name === saved);
    if(q){
      const cid = p.coupleId || q.coupleId || uid();
      p.coupleId = cid; q.coupleId = cid;
      checkIn(pid,true);
      return;
    }
  }
  checkIn(pid,false);
}
function quickLinkPartner(pid){
  pendingPartnerPlayer = pid;
  const select = byId("partnerSelect");
  select.innerHTML = state.players
    .filter(p => p.id !== pid && state.attendance[p.id] !== "P")
    .map(p => `<option value="${p.id}">${p.name}</option>`)
    .join("");
  byId("partnerModal").classList.add("open");
}
function confirmPartner(){
  if(!pendingPartnerPlayer) return;
  const partnerId = byId("partnerSelect").value;
  if(!partnerId) return;
  const p1 = player(pendingPartnerPlayer), p2 = player(partnerId);
  const cid = p1.coupleId || p2.coupleId || uid();
  p1.coupleId = cid; p2.coupleId = cid;
  memory[p1.name] = p2.name; memory[p2.name] = p1.name;
  saveMemory();
  closePartnerModal();
  checkIn(pendingPartnerPlayer,true);
}
function closePartnerModal(){
  pendingPartnerPlayer = null;
  byId("partnerModal").classList.remove("open");
}
function linkPartner(){
  const a = byId("partnerA").value, b = byId("partnerB").value;
  if(!a || !b || a === b) return alert("Choose two different players.");
  memory[nameOf(a)] = nameOf(b);
  memory[nameOf(b)] = nameOf(a);
  saveMemory();
  restorePartnersFromMemory();
  save();
  render();
}
function unlinkPartner(playerId){
  const p = player(playerId);
  if(!p || !p.coupleId) return;

  const linked = state.players.filter(x => x.coupleId === p.coupleId);
  linked.forEach(x => {
    delete memory[x.name];
    x.coupleId = null;
  });

  saveMemory();
  save();
  render();
}

function lockAttendance(){
  state.players.forEach(p => {
    if(!state.checkedIn.includes(p.id)) state.attendance[p.id] = "A";
  });
  state.game.attendanceLocked = true;
  rebalanceAll();
}
function nextLevel(){
  state.game.level++;
  state.game.smallBlind *= 2;
  state.game.bigBlind *= 2;
  state.game.levelSecondsRemaining = 1200;
  state.game.oneMinuteWarningShown = false;

  if(state.game.level === 2){
    lockAttendance();
    state.seatingLocked = true;
  }

  save();
  render(); refreshLeagueDropdown();
}
function oneMinuteWarning(){
  state.game.levelSecondsRemaining = 60;
  state.game.oneMinuteWarningShown = true;
  save(); render(); refreshLeagueDropdown();
}

function eliminate(pid){
  if(state.attendance[pid] !== "P" || state.game.finished) return;
  if(state.outOrder.includes(pid)) return;
  if(state.outOrder.length >= present().length - 1) return; // winner protected

  const beforeRemaining = remaining();
  state.outOrder.push(pid);
  state.chips[pid] = 0;

  // If only two players were left, the other remaining player is automatically the eliminator.
  if(beforeRemaining.length === 2){
    const eliminator = beforeRemaining.find(p => p.id !== pid);
    if(eliminator){
      state.bounties[eliminator.id] = (state.bounties[eliminator.id] || 0) + 1;
      state.bountyLog.push({
        eliminatedId: pid,
        byPlayerId: eliminator.id,
        ts: Date.now(),
        autoFinal: true
      });
    }
    state.pendingBounty = null;
    state.editingBountyFor = null;
  } else {
    state.pendingBounty = pid;
    state.editingBountyFor = null;
  }

  rebalanceAll();
  render(); refreshLeagueDropdown();
}
function undoLastOut(){
  const pid = state.outOrder.pop();
  if(pid) state.chips[pid] = Number(state.week.startingStack);
  if(pid){
    const idx = state.bountyLog.findIndex(b=>b.eliminatedId===pid);
    if(idx >= 0){
      const b = state.bountyLog[idx];
      state.bountyLog.splice(idx,1);
      state.bounties[b.byPlayerId] = Math.max(0,(state.bounties[b.byPlayerId]||0)-1);
    }
  }
  state.swapIndex = null; state.game.finished = false;
  rebalanceAll(); render(); refreshLeagueDropdown();
}
function toggleSwapMode(){
  state.swapMode = !state.swapMode;
  state.swapIndex = null;
  save(); render(); refreshLeagueDropdown();
}
function selectOutSlot(index){
  const pid = state.outOrder[index];
  if(!pid) return;
  if(state.swapMode){
    if(state.swapIndex === null || state.swapIndex === undefined){
      state.swapIndex = index; render(); refreshLeagueDropdown(); return;
    }
    const t = state.outOrder[index];
    state.outOrder[index] = state.outOrder[state.swapIndex];
    state.outOrder[state.swapIndex] = t;
    state.swapIndex = null; state.swapMode = false;
    save(); render(); refreshLeagueDropdown(); return;
  }
  state.pendingBounty = pid;
  state.editingBountyFor = pid;
  render(); refreshLeagueDropdown();
}
function editOutSlot(index){
  const current = state.outOrder[index];
  const newName = prompt("Replace with present player name:", nameOf(current));
  if(!newName) return;
  const np = state.players.find(p => p.name.toLowerCase() === newName.toLowerCase() && state.attendance[p.id] === "P");
  if(!np) return alert("Present player not found");
  const existing = state.outOrder.indexOf(np.id);
  if(existing !== -1) state.outOrder.splice(existing,1);
  state.outOrder[index] = np.id;
  state.swapIndex = null;
  save(); render(); refreshLeagueDropdown();
}
function recordBounty(byId){
  if(!state.pendingBounty || !byId) return;
  if(state.editingBountyFor){
    const idx = state.bountyLog.findIndex(b=>b.eliminatedId===state.editingBountyFor);
    if(idx >= 0){
      const old = state.bountyLog[idx];
      state.bounties[old.byPlayerId] = Math.max(0,(state.bounties[old.byPlayerId]||0)-1);
      state.bountyLog.splice(idx,1);
    }
  }
  state.bounties[byId] = (state.bounties[byId] || 0) + 1;
  state.bountyLog.push({eliminatedId: state.pendingBounty, byPlayerId: byId, ts: Date.now()});
  state.pendingBounty = null;
  state.editingBountyFor = null;
  save(); render(); refreshLeagueDropdown();
}
function skipBounty(){
  state.pendingBounty = null;
  state.editingBountyFor = null;
  save(); render(); refreshLeagueDropdown();
}

function calculatePoints(){
  const res = {};
  const a = absent(), p = present();
  a.forEach(x => res[x.id] = state.config.totalLeaguePlayers);
  const start = p.length - 1;
  state.outOrder.forEach((pid,i)=>res[pid]=start-i);
  const winner = p.find(x=>!state.outOrder.includes(x.id));
  if(winner) res[winner.id] = 0;
  return res;
}
function calculatePayouts(points){
  const sorted = Object.entries(points).sort((x,y)=>x[1]-y[1]);
  const out = {};
  sorted.forEach(([pid],i)=>out[pid]=Number(state.week.payouts[i]||0));
  return out;
}
function bountyTotals(){
  const out = {};
  Object.entries(state.bounties).forEach(([pid,c])=>out[pid]=Number(c)*Number(state.week.bountyValue));
  return out;
}
function finishGame(){
  const missing = state.outOrder.filter(pid=>!state.bountyLog.some(b=>b.eliminatedId===pid));
  if(missing.length && !confirm("Missing bounties for: "+missing.map(nameOf).join(", ")+" — save anyway?")) return;
  if(state.game.finished) return;
  if(!state.game.attendanceLocked) lockAttendance();

  const points = calculatePoints(), payouts = calculatePayouts(points), bounties = bountyTotals();
  localStorage.setItem(LAST_PLAYERS_KEY, JSON.stringify(state.players));

  if(state.mode === "single"){
    const summary = Object.entries(points)
      .map(([pid,pts])=>({name:nameOf(pid), pts, bounty:bounties[pid]||0, payout:payouts[pid]||0, total:(bounties[pid]||0)+(payouts[pid]||0)}))
      .sort((a,b)=>a.pts-b.pts);
    alert("Single Game Summary:\n" + summary.map(s=>`${s.name}: ${s.pts} pts | $${s.total}`).join("\n"));
    state.game.finished = true;
    save();
    render(); refreshLeagueDropdown();
    return;
  }

  state.weeksArchive.push({
    week: state.week.currentWeek, date: new Date().toISOString(),
    points,payouts,bounties,
    outOrder:[...state.outOrder],
    attendance:{...state.attendance},
    bountyLog:[...state.bountyLog]
  });
  state.game.finished = true;
  save(); render(); refreshLeagueDropdown();
}
function startNextWeek(){
  if(!state.game.finished){
    alert("Finish or update the current week before starting the next.");
    return;
  }
  state.week.currentWeek = nextWeekNumber();
  resetLiveWeek();
  applyMemoryLinks();
  save(); render(); refreshLeagueDropdown();
}
function nextWeekNumber(){
  const maxWeek = state.weeksArchive.reduce((m,w)=>Math.max(m, Number(w.week)||0), 0);
  return maxWeek + 1;
}
function resetLiveWeek(){
  state.attendance={}; state.checkedIn=[]; state.activeCouplesToday=[]; state.tables=[];
  state.chips={}; state.outOrder=[]; state.bounties={}; state.bountyLog=[];
  state.pendingBounty=null; state.editingBountyFor=null; state.swapIndex=null; state.swapMode=false;
  state.seatingLocked=false;
  state.game={level:1,smallBlind:100,bigBlind:200,levelSecondsRemaining:1200,attendanceLocked:false,finished:false,oneMinuteWarningShown:false};
  state.seatingLocked=false;
}
function resetCurrentWeek(){
  if(!confirm("Reset current unsaved week?")) return;
  resetLiveWeek(); applyMemoryLinks(); save(); render(); refreshLeagueDropdown();
}

function loadSelectedWeek(){
  const i = Number(byId("weekSelect").value);
  const w = state.weeksArchive[i];
  if(!w) return alert("No saved week selected.");
  state.week.currentWeek = w.week;
  state.attendance = {...(w.attendance || {})};
  state.checkedIn = Object.keys(state.attendance).filter(id=>state.attendance[id]==="P");
  state.outOrder = [...(w.outOrder || [])];
  state.bountyLog = [...(w.bountyLog || [])];
  state.bounties = {};
  state.bountyLog.forEach(b=>state.bounties[b.byPlayerId]=(state.bounties[b.byPlayerId]||0)+1);
  state.pendingBounty=null; state.editingBountyFor=null; state.swapMode=false;
  state.seatingLocked=false; state.swapIndex=null;
  state.game.finished = false; state.game.attendanceLocked = true;
  rebalanceAll(); save(); render(); refreshLeagueDropdown();
}
function updateSelectedWeek(){
  const i = Number(byId("weekSelect").value);
  const original = state.weeksArchive[i];
  if(!original) return alert("No saved week selected.");
  const points = calculatePoints(), payouts = calculatePayouts(points), bounties = bountyTotals();
  state.weeksArchive[i] = {
    week: original.week, date: original.date,
    points,payouts,bounties,
    outOrder:[...state.outOrder],
    attendance:{...state.attendance},
    bountyLog:[...state.bountyLog]
  };
  state.game.finished = true;
  save(); render(); refreshLeagueDropdown();
  alert("Week "+original.week+" updated correctly.");
}

function exportSeason(){
  const data = {
    version:"npl-multifile-final-v1",
    exportedAt:new Date().toISOString(),
    memory,
    state
  };
  const blob = new Blob([JSON.stringify(data,null,2)], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "newfound_league_backup.json";
  a.click();
}
function importSeason(e){
  const file = e.target.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if(data.state) state = data.state;
      else state = {...freshState(), ...data};
      if(data.memory) memory = data.memory;
      saveMemory();
      applyMemoryLinks();

      // If there are saved weeks, load the latest editable state so the screen is not empty.
      if(state.weeksArchive && state.weeksArchive.length){
        const last = state.weeksArchive[state.weeksArchive.length-1];
        state.week.currentWeek = last.week;
        state.attendance = {...(last.attendance || {})};
        state.checkedIn = Object.keys(state.attendance).filter(id=>state.attendance[id]==="P");
        state.outOrder = [...(last.outOrder || [])];
        state.bountyLog = [...(last.bountyLog || [])];
        state.bounties = {};
        state.bountyLog.forEach(b=>state.bounties[b.byPlayerId]=(state.bounties[b.byPlayerId]||0)+1);
        state.game.finished = false;
        state.game.attendanceLocked = true;
      }

      state.pendingBounty=null; state.editingBountyFor=null; state.swapMode=false;
  state.seatingLocked=false; state.swapIndex=null;
      rebalanceAll(); save(); render(); refreshLeagueDropdown();
      alert("League fully restored.");
    } catch(err) {
      alert("Invalid backup file.");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
}

function exportPNG(){
  const c=document.createElement("canvas"); c.width=1200; c.height=800; const x=c.getContext("2d");
  x.fillStyle="#070909"; x.fillRect(0,0,1200,800);
  x.fillStyle="#e7782e"; x.font="bold 48px Arial"; x.fillText("NEWFOUND POKER LEAGUE",50,70);
  x.fillStyle="#fff"; x.font="24px Arial"; x.fillText("Week "+state.week.currentWeek+" Summary",50,115);
  const points=calculatePoints(), payouts=calculatePayouts(points), b=bountyTotals();
  const rows=state.players.map(p=>({name:p.name,pts:points[p.id]??"-",b:b[p.id]||0,p:payouts[p.id]||0})).sort((a,b)=>(Number(a.pts)||999)-(Number(b.pts)||999));
  x.font="bold 22px Arial"; x.fillStyle="#e7782e";
  x.fillText("Player",60,180); x.fillText("Pts",440,180); x.fillText("Bounty",560,180); x.fillText("Payout",720,180); x.fillText("Total",880,180);
  x.font="20px Arial";
  rows.slice(0,18).forEach((r,i)=>{const y=220+i*30;x.fillStyle=i%2?"#141819":"#0f1213";x.fillRect(50,y-22,1000,28);x.fillStyle="#fff";x.fillText(r.name,60,y);x.fillText(String(r.pts),440,y);x.fillText("$"+r.b,560,y);x.fillText("$"+r.p,720,y);x.fillText("$"+(r.b+r.p),880,y)});
  x.fillStyle="#e7782e"; x.font="bold 26px Arial"; x.fillText("SRL • Newfound Poker League",760,760);
  const a=document.createElement("a"); a.href=c.toDataURL("image/png"); a.download="newfound-week-"+state.week.currentWeek+"-summary.png"; a.click();
}


function refreshPlayerManager(){
  const listEl = byId("playerManagerList");
  const partnerSelect = byId("newPlayerPartner");
  if(!listEl || !partnerSelect) return;

  listEl.innerHTML = state.players.map(p=>{
    const partner = state.players.find(x=>x.coupleId && x.coupleId===p.coupleId && x.id!==p.id);
    return `<div class="pmItem">
      <span>${p.name}${partner ? " ❤️ " + partner.name : ""}</span>
      <span>
        <button class="secondary" data-unlink="${p.id}">Unlink</button>
        <button class="secondary" data-remove-player="${p.id}">Remove</button>
      </span>
    </div>`;
  }).join("") || "<p>No players yet.</p>";

  partnerSelect.innerHTML = '<option value="">No Partner</option>' +
    state.players.map(p=>`<option value="${p.id}">${p.name}</option>`).join("");

  refreshRosterDropdown();
}

function addPlayerFromUI(){
  const nameInput = byId("newPlayerName");
  const partnerSelect = byId("newPlayerPartner");
  if(!nameInput || !partnerSelect) return;

  const name = nameInput.value.trim();
  const partnerId = partnerSelect.value;

  if(!name) return alert("Enter player name.");
  if(state.players.some(p=>p.name.toLowerCase()===name.toLowerCase())){
    return alert("Player already exists.");
  }

  const newPlayer = { id: uid(), name, coupleId: null };
  state.players.push(newPlayer);

  if(partnerId){
    const partner = player(partnerId);
    if(partner){
      memory[newPlayer.name] = partner.name;
      memory[partner.name] = newPlayer.name;
      saveMemory();
      restorePartnersFromMemory();
    }
  }

  state.config.totalLeaguePlayers = state.players.length;
  nameInput.value = "";
  partnerSelect.value = "";
  save();
  render();
}

function removePlayer(id){
  const p = player(id);
  if(!p) return;
  if(!confirm("Remove " + p.name + "?")) return;

  if(p.coupleId){
    state.players.filter(x=>x.coupleId===p.coupleId).forEach(x=>{
      delete memory[x.name];
      x.coupleId = null;
    });
    saveMemory();
  }

  state.players = state.players.filter(x=>x.id!==id);
  delete state.attendance[id];
  state.checkedIn = state.checkedIn.filter(x=>x!==id);
  state.outOrder = state.outOrder.filter(x=>x!==id);
  delete state.chips[id];
  delete state.bounties[id];
  state.bountyLog = state.bountyLog.filter(b=>b.eliminatedId!==id && b.byPlayerId!==id);
  state.tables.forEach(t=>t.seats.forEach(s=>{ if(s.playerId===id) s.playerId=null; }));

  state.config.totalLeaguePlayers = state.players.length;
  rebalanceAll();
  save();
  render(); refreshLeagueDropdown();
}

function saveRoster(){
  const input = byId("rosterName");
  const name = input.value.trim();
  if(!name) return alert("Enter roster name.");

  const rosters = loadJSON(ROSTER_KEY, {});
  rosters[name] = {
    players: state.players.map(p=>({...p})),
    memory: {...memory}
  };
  saveJSON(ROSTER_KEY, rosters);
  localStorage.setItem(LAST_ROSTER_KEY, name);
  input.value = "";
  refreshRosterDropdown();
  alert("Roster saved.");
}

function loadRoster(){
  const select = byId("rosterSelect");
  const name = select.value;
  const rosters = loadJSON(ROSTER_KEY, {});
  const roster = rosters[name];
  if(!roster) return alert("No roster selected.");

  if(!confirm("Load roster '" + name + "'? This will reset the current unsaved game.")) return;

  state.players = (roster.players || []).map(p=>({...p}));
  memory = {...(roster.memory || {})};
  saveMemory();
  restorePartnersFromMemory();

  state.config.totalLeaguePlayers = state.players.length;
  resetLiveWeek();
  applyMemoryLinks();
  rebalanceAll();
  save();
  render();
}

function refreshRosterDropdown(){
  const select = byId("rosterSelect");
  if(!select) return;
  const current = select.value;
  const rosters = loadJSON(ROSTER_KEY, {});
  select.innerHTML = Object.keys(rosters).map(name=>`<option value="${name}">${name}</option>`).join("");
  if(current && select.querySelector(`option[value="${current}"]`)) select.value = current;
}


function setMode(mode){
  state.mode = mode;
  if(mode === "single"){
    resetLiveWeek();
  }
  save();
  render(); refreshLeagueDropdown();
}

function startNewLeague(){
  if(!confirm("Start a new league?")) return;
  state.mode = "season";
  state.week.currentWeek = 1;
  state.weeksArchive = [];

  const lastRoster = localStorage.getItem(LAST_ROSTER_KEY);
  if(lastRoster){
    const loadIt = confirm("Load last roster: " + lastRoster + "?");
    if(loadIt){
      const rosters = loadJSON(ROSTER_KEY, {});
      const roster = rosters[lastRoster];
      if(roster){
        state.players = (roster.players || []).map(p=>({...p}));
        memory = {...(roster.memory || {})};
        saveMemory();
        state.config.totalLeaguePlayers = state.players.length;
      }
    }
  }

  resetLiveWeek();
  state.rosterLoaded = true;
  applyMemoryLinks();
  rebalanceAll();
  save();
  render(); refreshLeagueDropdown();
}

function startNewGame(){
  if(!confirm("Start a new single game?")) return;
  state.mode = "single";
  resetLiveWeek();
  applyMemoryLinks();
  rebalanceAll();
  save();
  render(); refreshLeagueDropdown();
}

function updateModeIndicator(){
  const el = byId("modeIndicator");
  if(!el) return;
  const isSeason = state.mode !== "single";
  el.innerText = isSeason ? "League Mode" : "Single Game Mode";
  el.style.background = isSeason ? "#1b5e20" : "#0d47a1";
  el.style.color = "#fff";
}

function updateSeatingStatus(){
  const el = byId("seatingStatus");
  if(!el) return;
  const locked = !!state.seatingLocked;
  el.innerText = locked ? "🔒 Seating Locked" : "🟢 Seating Open";
  el.style.color = locked ? "#ff5252" : "#4caf50";
}

function getMissingPlayers(){
  const last = loadJSON(LAST_PLAYERS_KEY, []);
  const currentNames = state.players.map(p=>p.name);
  return last.filter(p => !currentNames.includes(p.name));
}

function showMissingPlayers(){
  const box = byId("missingPlayersBox");
  if(!box) return;
  const missing = getMissingPlayers();
  if(!missing.length){
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `<div class="missingPanel">
    <strong>Missing players from last session:</strong><br>
    <button class="addAllMissing" type="button" data-add-all-missing="+">+ Add All Missing Players</button><br>
    ${missing.map(p=>`<button type="button" data-add-missing="${p.name}" style="margin:3px;">+ ${p.name}</button>`).join("")}
  </div>`;
}

function addMissingPlayer(name){
  if(state.players.some(p=>p.name===name)) return;
  state.players.push({id:uid(), name, coupleId:null});
  state.config.totalLeaguePlayers = state.players.length;
  restorePartnersFromMemory();
  save();
  render(); refreshLeagueDropdown();
}

function addAllMissingPlayers(){
  const missing = getMissingPlayers();
  missing.forEach(p=>{
    if(!state.players.some(x=>x.name===p.name)){
      state.players.push({id:uid(), name:p.name, coupleId:null});
    }
  });
  state.config.totalLeaguePlayers = state.players.length;
  restorePartnersFromMemory();
  save();
  render();
}

function restorePartnersFromMemory(){
  state.players.forEach(p => p.coupleId = null);
  const used = new Set();

  Object.entries(memory || {}).forEach(([a,b])=>{
    if(used.has(a) || used.has(b)) return;

    const p1 = state.players.find(p=>p.name === a);
    const p2 = state.players.find(p=>p.name === b);

    if(p1 && p2){
      const cid = uid();
      p1.coupleId = cid;
      p2.coupleId = cid;
      used.add(a);
      used.add(b);
    }
  });
}

function render(){
  byId("coupleRule").checked = state.week.coupleRuleEnabled;
  byId("playersPerTable").value = state.week.playersPerTable;
  byId("startingStack").value = state.week.startingStack;
  byId("bountyValue").value = state.week.bountyValue;
  byId("swapModeLabel").innerText = state.swapMode ? "On" : "Off";

  byId("topStats").innerHTML = `<div>Week <b>${state.week.currentWeek}</b></div><div>Players <b>${state.config.totalLeaguePlayers}</b></div><div>Level <b>${state.game.level}</b></div><div>Blinds <b>${state.game.smallBlind}/${state.game.bigBlind}</b></div><div>Timer <b>${seconds(state.game.levelSecondsRemaining)}</b></div>`;
  byId("tableSub").textContent = `${state.tables.length||0} tables • max ${state.week.playersPerTable}`;

  byId("gameStatus").innerHTML = infoRows([["Checked in",state.checkedIn.length],["Absent",absent().length],["In play",present().length],["Out",state.outOrder.length],["Remaining",remaining().length],["Lock",state.game.attendanceLocked?"Locked":"Level 2"]]);
  byId("blindStatus").innerHTML = infoRows([["Level",state.game.level],["Small Blind",state.game.smallBlind],["Big Blind",state.game.bigBlind],["Timer",seconds(state.game.levelSecondsRemaining)],["Warning",state.game.oneMinuteWarningShown?"Shown":"Ready"]]);
  const bt=bountyTotals();
  byId("bountyStatus").innerHTML = infoRows([["Bounty value","$"+state.week.bountyValue],["Total bounties",Object.values(state.bounties).reduce((a,b)=>a+b,0)],["Bounty pool","$"+Object.values(bt).reduce((a,b)=>a+b,0)]]);

  renderPlayers();
  renderPartners();
  renderTables();
  renderOutOrder();
  renderBountyPrompt();
  renderPayoutInputs();
  renderBoard();
  renderRaceBoard();
  if(state.view==="graph") renderGraph();
  populateWeekDropdown();
  showMissingPlayers();
  updateSeatingStatus();
  updateModeIndicator();
  refreshPlayerManager();
}
function renderPlayers(){
  byId("playerList").innerHTML = state.players.map(p=>{
    const st = state.attendance[p.id] || "N";
    const heart = p.coupleId ? " ❤️" : "";
    return `<div class="playerRow" data-click-checkin="${p.id}">
      <span class="avatar">${p.name[0]}</span><b>${p.name}${heart}</b><span class="status ${st}">${st==="P"?"Present":st==="A"?"Absent":"Tap"}</span>
      <div class="playerActions" data-stop>
        <button data-here="${p.id}" ${state.game.attendanceLocked?"disabled":""}>Here</button>
        <button data-with-partner="${p.id}" ${state.game.attendanceLocked?"disabled":""}>With Partner</button>
        <button class="secondary" data-unlink="${p.id}">Unlink</button>
      </div>
    </div>`;
  }).join("");
}
function renderPartners(){
  const opts = state.players.map(p=>`<option value="${p.id}">${p.name}</option>`).join("");
  byId("partnerA").innerHTML = opts;
  byId("partnerB").innerHTML = opts;
  byId("partnerList").innerHTML = renderPartnerList();
}
function renderTables(){ byId("tables").innerHTML = state.tables.map(tableHtml).join(""); }
function renderOutOrder(){
  byId("remainingButtons").innerHTML = remaining().map(p=>`<button data-out="${p.id}">${p.name}</button>`).join("");
  const win = remaining().length===1 && present().length>0 ? remaining()[0] : null;
  byId("winnerBanner").classList.toggle("hidden", !win);
  byId("winnerBanner").innerHTML = win ? `🏆 Winner: ${win.name} (0 pts)` : "";
  byId("outSlots").innerHTML = state.outOrder.map((pid,i)=>{
    const has = state.bountyLog.some(b=>b.eliminatedId===pid);
    return `<div class="slot filled ${state.swapIndex===i?"selected":""} ${has?"":"missing"}" data-slot="${i}">${i+1}<br>${nameOf(pid)}</div>`;
  }).join("") + (win ? `<div class="slot winner">Winner<br>${win.name}</div>` : "");
}
function renderBountyPrompt(){
  if(!state.pendingBounty){
    byId("bountyPrompt").innerHTML = "<p>Click any eliminated player slot to assign or edit bounty.</p>";
    byId("recentBounties").innerHTML = state.bountyLog.slice(-6).map(b=>`<p>${nameOf(b.byPlayerId)} took out ${nameOf(b.eliminatedId)}</p>`).join("") || "<p>No bounties yet.</p>";
    return;
  }
  const candidates = remaining().filter(p=>p.id!==state.pendingBounty);
  byId("bountyPrompt").innerHTML = `<div class="bountyPrompt"><b>${nameOf(state.pendingBounty)} is out</b> ${state.editingBountyFor?'<small style="color:#ff8c42">(editing)</small>':''}<input id="bountySearch" placeholder="Start typing eliminator..."><div class="suggestions" id="bountySuggestions">${candidates.map(p=>`<button data-bounty="${p.id}">${p.name}</button>`).join("")}</div><button class="secondary" id="skipBountyBtn">Skip bounty</button></div>`;
  byId("recentBounties").innerHTML = state.bountyLog.slice(-6).map(b=>`<p>${nameOf(b.byPlayerId)} took out ${nameOf(b.eliminatedId)}</p>`).join("") || "<p>No bounties yet.</p>";
}
function renderPayoutInputs(){
  byId("payoutInputs").innerHTML = state.week.payouts.map((v,i)=>`<label>${i+1} Place <input type="number" data-payout="${i}" value="${v}"></label>`).join("");
}
function infoRows(rows){ return rows.map(([a,b])=>`<div class="infoRow"><span>${a}</span><b>${b}</b></div>`).join(""); }
function tableHtml(t){
  return `<div class="tableCard"><h3>Table ${t.id} (${occupied(t)} players)</h3><div class="oval"><div class="tableLogoBg"></div>${t.seats.map((s,i)=>{
    const p=s.playerId?player(s.playerId):null; const angle=-90+(360/t.seats.length)*i; const rad=angle*Math.PI/180; const left=50+Math.cos(rad)*43; const top=50+Math.sin(rad)*36;
    return `<div class="seat ${p?"occupied":""} ${p&&p.coupleId?"coupleSeat":""}" style="left:${left}%;top:${top}%"><span class="seatNum">${i+1}</span>${p?`<b>${p.name}</b>${p.coupleId?`<small>❤️ ${state.players.find(x=>x.coupleId===p.coupleId&&x.id!==p.id)?.name||""}</small>`:""}<small>${state.chips[p.id]||0}</small>`:"<small>Open</small>"}</div>`;
  }).join("")}</div></div>`;
}
function renderPartnerList(){
  const seen=new Set(), lines=[];
  state.players.forEach(p=>{
    if(p.coupleId && !seen.has(p.coupleId)){
      const pair=state.players.filter(x=>x.coupleId===p.coupleId).map(x=>x.name).join(" + ");
      seen.add(p.coupleId); lines.push("❤️ "+pair);
    }
  });
  return lines.join("<br>") || "No partner links yet.";
}
function renderBoard(){
  const weeks=state.weeksArchive;
  const rows=state.players.map(p=>{
    const scores=weeks.map(w=>w.points[p.id]??state.config.totalLeaguePlayers);
    const drop=scores.length?Math.max(...scores):0;
    const total=scores.reduce((a,b)=>a+b,0)-drop;
    const money=weeks.reduce((sum,w)=>sum+Number(w.payouts?.[p.id]||0)+Number(w.bounties?.[p.id]||0),0);
    return {p,scores,drop,total,money};
  }).sort((a,b)=>(a.scores.length?a.total:9999)-(b.scores.length?b.total:9999));
  const leader=rows.length&&rows[0].scores.length?rows[0].total:0;
  let html=`<table><thead><tr><th>Player</th>`;
  weeks.forEach(w=>html+=`<th>W${w.week}</th>`);
  html+=`<th>Drop</th><th>Total</th><th>Behind</th><th>Money</th></tr></thead><tbody>`;
  rows.forEach(r=>{
    html+=`<tr><td>${r.p.name}</td>`;
    r.scores.forEach(s=>html+=`<td style="${s===r.drop&&r.scores.length?'color:#ff5757;text-decoration:line-through;':''}">${s}</td>`);
    html+=`<td>${r.scores.length?r.drop:"-"}</td><td>${r.scores.length?r.total:"-"}</td><td>${r.scores.length?(r.total-leader===0?"-":r.total-leader):"-"}</td><td>$${r.money}</td></tr>`;
  });
  html+=`</tbody></table>`;
  byId("boardView").innerHTML=html;
}
function renderGraph(){
  const weeks=state.weeksArchive;
  if(!weeks.length){ byId("graphView").innerHTML="<p>No saved weeks yet.</p>"; return; }
  let html="";
  state.players.forEach(p=>{
    const vals=weeks.map(w=>w.points[p.id]??state.config.totalLeaguePlayers);
    const max=Math.max(...vals,1);
    html+=`<div class="graphLine"><span style="width:90px">${p.name}</span><div class="spark">${vals.map((v,i)=>`<span class="dot" style="left:${weeks.length===1?50:(i/(weeks.length-1)*100)}%;top:${10+(v/max*14)}px"></span>`).join("")}</div></div>`;
  });
  byId("graphView").innerHTML=html;
}
function renderRaceBoard(){
  const weeks=state.weeksArchive;
  if(!weeks.length){ byId("raceBoard").innerHTML="<p>No saved weeks yet.</p>"; return; }
  const rows=state.players.map(p=>{
    const scores=weeks.map(w=>w.points[p.id]??state.config.totalLeaguePlayers);
    const drop=scores.length?Math.max(...scores):0;
    return {name:p.name,total:scores.reduce((a,b)=>a+b,0)-drop};
  }).sort((a,b)=>a.total-b.total);
  const max=Math.max(...rows.map(r=>r.total),1);
  byId("raceBoard").innerHTML = rows.map((r,i)=>{
    const progress=max===0?100:100-(r.total/max*100);
    return `<div class="raceLane"><div class="raceTop"><span>${i+1}. ${r.name}</span><span>${r.total} pts</span></div><div class="raceBar"><div class="raceFill" style="width:${progress}%"></div></div></div>`;
  }).join("");
}
function populateWeekDropdown(){
  const sel=byId("weekSelect");
  const current=sel.value;
  sel.innerHTML=state.weeksArchive.map((w,i)=>`<option value="${i}">Week ${w.week}</option>`).join("");
  if(current && sel.querySelector(`option[value="${current}"]`)) sel.value=current;
}
function setView(v){
  state.view=v;
  byId("boardView").classList.toggle("hidden", v!=="board");
  byId("graphView").classList.toggle("hidden", v!=="graph");
  byId("boardTab").classList.toggle("tabActive", v==="board");
  byId("graphTab").classList.toggle("tabActive", v==="graph");
  save(); if(v==="graph") renderGraph();
}
function byId(id){ return document.getElementById(id); }

document.addEventListener("click", e=>{
  const t=e.target;
  const row=t.closest("[data-click-checkin]");
  if(row && !t.closest("[data-stop]")) handlePlayerClick(row.dataset.clickCheckin);
  if(t.dataset.here) checkIn(t.dataset.here,false);
  if(t.dataset.withPartner) quickLinkPartner(t.dataset.withPartner);
  if(t.dataset.unlink) unlinkPartner(t.dataset.unlink);
  if(t.dataset.removePlayer) removePlayer(t.dataset.removePlayer);
  if(t.dataset.addMissing) addMissingPlayer(t.dataset.addMissing);
  if(t.dataset.addAllMissing) addAllMissingPlayers();
  if(t.dataset.out) eliminate(t.dataset.out);
  if(t.dataset.bounty) recordBounty(t.dataset.bounty);
  const slot=t.closest("[data-slot]");
  if(slot) selectOutSlot(Number(slot.dataset.slot));
});
document.addEventListener("dblclick", e=>{
  const slot=e.target.closest("[data-slot]");
  if(slot) editOutSlot(Number(slot.dataset.slot));
});
document.addEventListener("input", e=>{
  if(e.target.id==="bountySearch"){
    const q=e.target.value.toLowerCase();
    byId("bountySuggestions").innerHTML=remaining().filter(p=>p.id!==state.pendingBounty && p.name.toLowerCase().includes(q)).map(p=>`<button data-bounty="${p.id}">${p.name}</button>`).join("");
  }
  if(e.target.dataset.payout){
    state.week.payouts[Number(e.target.dataset.payout)] = Number(e.target.value);
    save();
  }
});
byId("newLeagueBtn") && (byId("newLeagueBtn").onclick=startNewLeague);
byId("newGameBtn") && (byId("newGameBtn").onclick=startNewGame);
byId("linkPartnerBtn").onclick=linkPartner;
byId("rebalanceBtn").onclick=()=>{rebalanceAll();render(); refreshLeagueDropdown();};
byId("undoOutBtn").onclick=undoLastOut;
byId("swapModeBtn").onclick=toggleSwapMode;
byId("finishGameBtn").onclick=finishGame;
byId("nextLevelBtn").onclick=nextLevel;
byId("warningBtn").onclick=oneMinuteWarning;
byId("startNextWeekBtn").onclick=startNextWeek;
byId("resetWeekBtn").onclick=resetCurrentWeek;
byId("exportGameBtn") && (byId("exportGameBtn").onclick=exportSingleGame);
byId("confirmPartnerBtn").onclick=confirmPartner;
byId("cancelPartnerBtn").onclick=closePartnerModal;
byId("skipBountyBtn")?.addEventListener("click", skipBounty);
byId("coupleRule").onchange=e=>{state.week.coupleRuleEnabled=e.target.checked;rebalanceAll();render(); refreshLeagueDropdown();};
byId("playersPerTable").onchange=e=>{state.week.playersPerTable=clamp(e.target.value,2,10);rebalanceAll();render(); refreshLeagueDropdown();};
byId("startingStack").onchange=e=>{state.week.startingStack=Number(e.target.value);save();render(); refreshLeagueDropdown();};
byId("bountyValue").onchange=e=>{state.week.bountyValue=Number(e.target.value);save();render(); refreshLeagueDropdown();};
byId("boardTab").onclick=()=>setView("board");
byId("graphTab").onclick=()=>setView("graph");
byId("printBoardBtn").onclick=()=>window.print();
byId("exportPngBtn").onclick=exportPNG;
byId("exportSeasonBtn").onclick=exportSeason;
byId("importSeasonBtn").onclick=()=>byId("importFile").click();
byId("importFile").onchange=importSeason;

byId("addPlayerBtn") && (byId("addPlayerBtn").onclick = addPlayerFromUI);
byId("saveRosterBtn") && (byId("saveRosterBtn").onclick = saveRoster);
byId("loadRosterBtn") && (byId("loadRosterBtn").onclick = loadRoster);

byId("loadWeekBtn").onclick=loadSelectedWeek;
byId("updateWeekBtn").onclick=updateSelectedWeek;

applyMemoryLinks();
if(!state.tables.length) rebalanceAll();
render(); refreshLeagueDropdown();
setView(state.view||"board");

function exportSingleGame(){
  const points = calculatePoints();
  const payouts = calculatePayouts(points);
  const bounties = bountyTotals();
  const data = Object.entries(points).map(([pid,pts])=>({
    name: nameOf(pid),
    pts,
    bounty: bounties[pid]||0,
    payout: payouts[pid]||0,
    total: (bounties[pid]||0)+(payouts[pid]||0)
  }));
  const blob = new Blob([JSON.stringify(data,null,2)], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "single_game_result.json";
  a.click();
}


const LEAGUES_KEY = "npl_leagues";
const CURRENT_LEAGUE_KEY = "npl_current_league";

function saveLeague(name){
  let leagues = JSON.parse(localStorage.getItem(LEAGUES_KEY)) || {};
  leagues[name] = { state: state };
  localStorage.setItem(LEAGUES_KEY, JSON.stringify(leagues));
  localStorage.setItem(CURRENT_LEAGUE_KEY, name);
}

function loadLeague(name){
  let leagues = JSON.parse(localStorage.getItem(LEAGUES_KEY)) || {};
  if(!leagues[name]) return;
  state = leagues[name].state;
  restorePartnersFromMemory();
  localStorage.setItem(CURRENT_LEAGUE_KEY, name);
  save();
  render();
}

function createLeague(){
  const name = document.getElementById("leagueName").value.trim();
  if(!name) return alert("Enter league name");

  state = freshState();
  saveLeague(name);
  refreshLeagueDropdown();
  render(); refreshLeagueDropdown();
}

function switchLeague(){
  const name = document.getElementById("leagueSelect").value;
  loadLeague(name);
}

function refreshLeagueDropdown(){
  let leagues = JSON.parse(localStorage.getItem(LEAGUES_KEY)) || {};
  document.getElementById("leagueSelect").innerHTML =
    Object.keys(leagues).map(n=>`<option value="${n}">${n}</option>`).join("");
}

document.getElementById("createLeagueBtn")?.addEventListener("click", createLeague);
document.getElementById("loadLeagueBtn")?.addEventListener("click", switchLeague);
