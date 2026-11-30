
const TYPES=[["sound_rep","S"],["word_rep","W"],["prolongation","P"],["block","B"],["other_disfluency","O"],["uncertain","U"]];
const CONF=["high","medium","low"];
const LAB={sound_rep:"Sound / syllable rep",word_rep:"Whole-word rep",prolongation:"Prolongation",block:"Block",
  other_disfluency:"Other disfluency",uncertain:"Unsure"};
const COL={sound_rep:"--t-rep",word_rep:"--t-rep",prolongation:"--t-pro",block:"--t-blk"};
const SHORT={sound_rep:"Sound rep",word_rep:"Word rep",prolongation:"Prolongation",block:"Block",other_disfluency:"Other",uncertain:"Unsure"};
const TCOL={sound_rep:"--t-rep",word_rep:"--t-rep",prolongation:"--t-pro",block:"--t-blk",other_disfluency:"--t-oth",uncertain:"--t-unk"};
let queueMode=false,lastT=0,zoom=0;
const STATUSES=["all","removed"];
let HALF=3;                       // the waveform and spectrogram show the playhead +-3 s
const $=s=>document.querySelector(s);
const fmt=t=>(t<0?"-":"")+Math.floor(Math.abs(t)/60)+":"+String(Math.floor(Math.abs(t)%60)).padStart(2,"0");
const esc=s=>(s||"").replace(/[&<>]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[m]));
const cs=v=>getComputedStyle(document.documentElement).getPropertyValue(v).trim()||"#888";
let SPK=null,R=null,G=null,A=new Audio(),draft=null,follow=true,curTok=-1,dirty=false,view="panel";
let focus=null,focusPad=0.3,focusLoop=false,regionTimer=null,suppressDraft=false,drag=null;
let fType=new Set(),fStatus="all",sortMode="time";

/* event status classes: retained = FBT event untouched, modified = FBT event you changed,
   added = new in this review, removed = soft-deleted (kept, never exported as an event) */
const live=e=>e.status!=="rejected";
const cls=e=>e.status==="rejected"?"removed":e.status==="inherited"?"retained":e.status==="modified"?"modified":"added";

/* ---------- data: one excerpt at a time, everything held in memory ---------- */
let XS={},XI=0,ORDER=[],XID=null,PCM=null,PHASE="listen",heard=new Set(),shownAt=0,blobUrl=null;
const QS=new URLSearchParams(location.search),DEMO=QS.has("demo"),REC=QS.has("explore");
FS.ctx.playhead=()=>R?A.currentTime:null;if(DEMO)FS.ctx.off=true;
const skey=()=>"fs_x_"+XID;
let unsynced=false,pushing=null;
const stateNow=()=>({G,phase:PHASE,heard:[...heard],sum:{n:decided(),ev:G.events.filter(live).length,done:!!G.done,cov:+coverage().toFixed(2)}});
function save(){if(DEMO||!XID||!R)return;FS.set(skey(),JSON.stringify(stateNow()));unsynced=true;}
/* server copy, so the work can be picked up later in any browser */
async function push(){
  if(DEMO||!XID||!R||!unsynced)return true;
  if(pushing){await pushing;return push();}
  const st=stateNow(),id=XID;unsynced=false;
  pushing=FS.rpc("save_state",{p_sid:FS.get("fs_sid"),p_item:id,p_state:st}).then(()=>true,()=>{if(XID===id)unsynced=true;return false;});
  const ok=await pushing;pushing=null;return ok;
}
setInterval(push,8000);document.addEventListener("visibilitychange",()=>{if(document.hidden)push();});
function touch(){save();}
async function openExcerpt(id){
  stopRegion();A.pause();draft=null;focus=null;SP=null;PEAKS=null;R=null;XID=id;SPK=id;FS.ctx.excerpt_id=id;
  const x=XS[id],res=await fetch(x.audio_url);if(!res.ok)throw new Error("audio "+res.status);
  const buf=await res.arrayBuffer(),v=new DataView(buf),flac=v.getUint32(0,false)===0x664c6143;let n;
  if(flac){PCM=(await new OfflineAudioContext(1,1,16000).decodeAudioData(buf.slice(0))).getChannelData(0);n=PCM.length;}
  else{let p=12;         // find the WAV data chunk
  while(v.getUint32(p,false)!==0x64617461)p+=8+v.getUint32(p+4,true);
  n=Math.floor(Math.min(v.getUint32(p+4,true),buf.byteLength-p-8)/2);PCM=new Float32Array(n);
  for(let i=0;i<n;i++)PCM[i]=v.getInt16(p+8+i*2,true)/32768;}
  if(blobUrl)URL.revokeObjectURL(blobUrl);blobUrl=URL.createObjectURL(new Blob([buf],{type:flac?"audio/flac":"audio/wav"}));
  const pps=100,step=160,pk=[];let mx=1e-6;
  for(let i=0;i<n;i+=step){let m=0;for(let k=i;k<Math.min(n,i+step);k++)m=Math.max(m,Math.abs(PCM[k]));pk.push(m);mx=Math.max(mx,m);}
  PEAKS={spk:id,peaks_per_s:pps,peaks:pk.map(m=>m/mx)};
  let st=null;try{st=JSON.parse(FS.get(skey())||"null");}catch(_){}
  if(!st&&!DEMO)st=await FS.rpc("load_state",{p_sid:FS.get("fs_sid"),p_item:id});
  G=st&&!DEMO?st.G:{events:[],candidate_status:{}};heard=new Set(st&&!DEMO?st.heard:[]);
  R=x.payload;A.src=blobUrl;A.load();queueMode=false;lastT=0;curTok=-1;fType.clear();fStatus="all";view="panel";
  $("#spkname").innerHTML=DEMO?"<b>Demo</b>":REC?"Recording <b>"+id.slice(1)+"</b>":`Excerpt <b>${XI+1} of ${ORDER.length}</b>`;
  const hasOut=R.tokens.some(t=>t.outside);$("#showOutWrap").style.display=hasOut?"":"none";
  document.body.classList.remove("norec");closeDraft();
  FS.log("excerpt_start",{after:{index:XI,resumed:!!st},src:"system"});
  setPhase(REC?"explore":st&&!DEMO?st.phase:"listen",true);
}
const editing=()=>PHASE!=="listen";
const decided=()=>R.candidates.filter(c=>G.candidate_status[c.id]).length;
const coverage=()=>heard.size/Math.ceil(R.duration*2);
const PTXT={listen:["1","Listen","Play the excerpt once from start to end. Don't annotate yet; get a feel for the speaker."],
 review:["2","Review","Go through every AI suggestion: Confirm, Correct type, or Not a stutter. Some are wrong. Use Unsure if you can't decide."],
 explore:["","Explore","Choose any recording on the left. Listen, review suggestions, add or edit annotations. Stop whenever you like; your work is saved."],
 update:["3","Update","Fix what the AI got wrong or missed. Set each onset to the start of the disfluency, adjust offsets, and add missed stutters."]};
function setPhase(p,init){
  const was=PHASE;PHASE=p;FS.ctx.phase=p;stopRegion();pauseQuiet();if(draft)closeDraft();clearFocus();queueMode=false;
  document.body.dataset.phase=p;
  if(!init||was!==p)FS.log("phase_start",{before:init?null:was,after:p});
  $("#steps").innerHTML=Object.entries(PTXT).filter(([k])=>REC?k==="explore":k!=="explore").sort((a,b)=>a[1][0]<b[1][0]?-1:1).map(([k,[n,t]])=>`<span class="st1 ${k===p?"on":""}">${n?`<i>${n}</i>`:""}${t}</span>`).join("");
  $("#stepTxt").textContent=PTXT[p][2];
  if(!init||p==="listen")A.currentTime=0;
  if(p==="review"){view="recon";lastT=-1;}else view="panel";
  renderTranscript();renderFocus();panel();refresh();gate();save();
}
function gate(){
  if(!R)return;const b=$("#btnNext"),n=R.candidates.length,d=decided();
  if(REC){b.textContent=G.done?"✓ Done":"Mark done";b.disabled=false;b.classList.toggle("primary",!G.done);}
  else if(PHASE==="listen"){const c=coverage();b.textContent=c>=.9?"Start reviewing":`Listen first · ${Math.min(99,Math.round(c*100))}%`;b.disabled=c<.9;}
  else if(PHASE==="review"){b.textContent=d<n?`${n-d} suggestions left`:"Next: update";b.disabled=d<n;}
  else{b.textContent=DEMO?"End of demo":XI+1<ORDER.length?"Finish excerpt":"Finish";b.disabled=DEMO;}
  $("#btnBackPhase").style.display=PHASE==="update"?"":"none";$("#btnSkipL").style.display=PHASE==="listen"?"":"none";
}
async function finishExcerpt(){
  if(decided()<R.candidates.length){flash("Some suggestions are undecided again. Go back to Review.");return;}
  if(draft){flash("Save or cancel the open annotation first");return;}
  if(!confirm("Did you add any stutters the AI missed?\n\nPress OK to finish this excerpt. You can't come back to it."))return;
  A.pause();FS.log("excerpt_finish",{after:{events:G.events,candidate_status:G.candidate_status,coverage:+coverage().toFixed(3)}});
  const last=XI+1>=ORDER.length;
  save();await push();
  if(!last){XI++;FS.set("fs_xi",String(XI));FS.saveMeta();FS.flush();return start();}
  FS.log("task_done");XI++;FS.set("fs_xi",String(XI));return toSurvey();
}
async function toSurvey(){
  $("#gateMsg").classList.remove("hide");$("#gateText").textContent="Saving your work…";$("#gateBtn").classList.add("hide");
  if(!await FS.flush()){$("#gateText").textContent="Some activity could not be sent yet. Check your connection and try again. Nothing is lost while this page stays open.";$("#gateBtn").textContent="Try again";$("#gateBtn").classList.remove("hide");$("#gateBtn").onclick=toSurvey;return;}
  if(FS.cfg.SURVEY_URL){const sid=FS.get("fs_sid"),u=new URL(FS.cfg.SURVEY_URL);u.searchParams.set("sid",sid);await FS.setStep("done");location.replace(u);}
  else{await FS.setStep("survey");location.replace("survey.html");}
}
/* ---------- explore: 36 recordings, any order ---------- */
let LIB=[],PROG={},recBusy=false;
async function startExplore(){
  document.body.classList.add("explore");document.body.dataset.phase="explore";FS.ctx.phase="explore";
  $("#steps").innerHTML='<span class="st1 on" style="padding-left:12px">Explore</span>';$("#stepTxt").textContent=PTXT.explore[2];
  LIB=await FS.rpc("get_library",{});PROG=await FS.rpc("get_progress",{p_sid:FS.get("fs_sid")});
  $("#gateMsg").classList.add("hide");$("#spkname").innerHTML="All recordings";$("#btnBackPhase").style.display=$("#btnSkipL").style.display="none";
  $("#tx").innerHTML=`<div class="empty"><div class="big">${LIB.length?"Choose a recording":"No recordings are available yet"}</div><div>${LIB.length?"Pick any recording on the left. You can switch at any time.":""}</div></div>`;
  listRecs();FS.log("explore_open",{src:"system"});
  const l=FS.get("fs_lastrec");if(l&&LIB.some(r=>r.id===l))await openRec(l);else if(!FS.get("fs_x_tut"))tutorial();
}
function listRecs(){
  if(!REC)return;
  if(R&&XID)PROG[XID]=stateNow().sum;
  const D=LIB.filter(r=>(PROG[r.id]||{}).done).length,S=LIB.filter(r=>{const p=PROG[r.id];return p&&!p.done&&(p.n||p.ev);}).length;
  $("#spkSum").textContent=`${D} done · ${S} in progress · ${LIB.length} total`;
  $("#spkList").innerHTML=LIB.map(r=>{const p=PROG[r.id]||{},m=Math.floor(r.duration/60)+":"+String(Math.floor(r.duration%60)).padStart(2,"0");
    return `<button class="s ${r.id===XID?"sel":""}" data-log="open:${r.id}" data-rid="${r.id}"><span class=top><b>Recording ${r.id.slice(1)}</b>${p.done?"<span class=chk>✓</span>":""}<span class=meta>${m}</span></span><span class=bar style="display:block"><i style="width:${p.done?100:Math.round(100*(p.n||0)/Math.max(1,r.n))}%"></i></span></button>`;}).join("");
  $("#spkList").querySelectorAll("[data-rid]").forEach(b=>b.onclick=()=>openRec(b.dataset.rid));
}
function snapshot(){if(!R||DEMO)return;FS.log("recording_snapshot",{src:"system",after:{events:G.events.filter(live).slice(0,250).map(e=>({type:e.type,onset:e.onset,offset:e.offset,candidate:e.candidate})),n_events:G.events.filter(live).length,n_decided:decided(),coverage:+coverage().toFixed(3)}});}
async function openRec(id){
  if(recBusy||(id===XID&&R))return;
  if(draft){flash("Save or cancel the open annotation first");return;}
  recBusy=true;A.pause();$("#gateText").textContent="Saving and opening…";$("#gateBtn").classList.add("hide");$("#gateMsg").classList.remove("hide");
  try{
    if(R){snapshot();PROG[XID]=stateNow().sum;const old=skey();if(await push()){R=null;FS.del(old);}delete XS[XID];}   // kept in this browser if the server copy failed
    const x=await FS.rpc("get_recording",{p_id:id});if(!x)throw new Error("not found");XS[id]=x;
    await openExcerpt(id);FS.set("fs_lastrec",id);FS.saveMeta();$("#gateMsg").classList.add("hide");listRecs();
    const el=$(`[data-rid="${id}"]`);if(el)el.scrollIntoView({block:"nearest"});
    if(!FS.get("fs_x_tut"))tutorial();
  }catch(e){XID=null;R=null;FS.log("load_error",{after:{m:String(e.message).slice(0,120)},src:"system"});
    $("#gateText").textContent="This recording could not be opened. Check your connection.";$("#gateBtn").textContent="Try again";$("#gateBtn").classList.remove("hide");$("#gateBtn").onclick=()=>openRec(id);}
  finally{recBusy=false;}
}
/* ---------- save & stop: available at any time ---------- */
async function saveAndStop(){
  if(DEMO){flash("Nothing is recorded in the demo");return;}
  A.pause();if(draft&&draft.type&&(!draft.candidate||draft.editId))commit();if(draft)cancelDraft();$("#stop").classList.remove("hide");$("#stopT").textContent="Saving…";$("#stopB").textContent="";
  $("#stopDone").disabled=$("#stopSurvey").disabled=true;$("#stopSurvey").style.display=REC?"none":"";
  if(R){save();if(REC)snapshot();else FS.log("trial_snapshot",{src:"system",after:{events:G.events,candidate_status:G.candidate_status,phase:PHASE,coverage:+coverage().toFixed(3)}});}
  FS.log("stop_saved",{after:{decided:R?decided():0}});
  const ok=(await push())&(await FS.flush())&(await FS.saveMeta());
  $("#stopDone").disabled=$("#stopSurvey").disabled=!ok;
  $("#stopT").textContent=ok?"Your work is saved":"Not everything is saved yet";
  $("#stopB").innerHTML=!ok?"Check your connection, then choose Keep going and try Save &amp; stop again. Your work is still in this browser.":
   FS.get("fs_who")==="email"?"Come back any time with your email and PIN.":`Come back any time in this browser. From another browser or computer, use this return code:<p><b style="font-size:17px">${esc(FS.showReturn())}</b></p>`;
}
$("#btnStop").onclick=saveAndStop;
$("#stopKeep").onclick=()=>$("#stop").classList.add("hide");
$("#stopDone").onclick=async()=>{FS.log("session_stop");await FS.flush();location.href="index.html";};
$("#stopSurvey").onclick=async()=>{FS.log("trial_ended_early",{after:{excerpt_index:XI,phase:PHASE}});$("#stop").classList.add("hide");toSurvey();};
async function start(){
  $("#gateMsg").classList.remove("hide");$("#gateBtn").classList.add("hide");$("#gateText").textContent="Loading audio…";
  try{
    if(REC)return await startExplore();
    if(!XS.A&&!XS.D)(await FS.rpc("get_study",{})).forEach(x=>XS[x.id]=x);
    ORDER=DEMO?["D"]:(FS.get("fs_order")||"AB").split("");XI=DEMO?0:+(FS.get("fs_xi")||0);
    if(XI>=ORDER.length)return toSurvey();
    await openExcerpt(ORDER[XI]);$("#gateMsg").classList.add("hide");
    if(!DEMO&&!FS.get("fs_x_tut"))tutorial();
  }catch(e){FS.log("load_error",{after:{m:String(e.message).slice(0,120)},src:"system"});
    $("#gateText").textContent="The excerpt could not be loaded. Check your connection and try again.";$("#gateBtn").textContent="Try again";$("#gateBtn").classList.remove("hide");$("#gateBtn").onclick=start;}
}
/* one-minute tutorial */
const TUT=[["Listen first","Play each excerpt from start to end. The spectrogram, waveform and transcript move together."],
 ["Dashed = AI suggestion","<span class='demo d'>a-a-and</span> The AI thinks this may be a stutter. It can be wrong, so listen and decide for yourself."],
 ["Solid = your decision","<span class='demo s'>a-a-and</span> Press <kbd>enter</kbd> to confirm, <kbd>C</kbd> to correct the type, <kbd>F</kbd> for not a stutter, <kbd>U</kbd> if unsure."],
 ["Onset = where the disfluency starts","Mark the moment the disfluency itself begins, not the tension or hesitation before it. Drag the region's edges, or press <kbd>[</kbd> and <kbd>]</kbd> at the playhead."],
 ["Add what the AI missed","Drag across the waveform, or pause and press <kbd>A</kbd>. Choose a type and save. Press <kbd>?</kbd> any time for the shortcuts."]];
let ti=0;
function tutorial(){ti=0;FS.log("tutorial_start",{src:"system"});$("#tut").classList.remove("hide");drawTut();}
function drawTut(){$("#tutN").textContent=`${ti+1} of ${TUT.length}`;$("#tutT").textContent=TUT[ti][0];$("#tutB").innerHTML=TUT[ti][1];$("#tutNext").textContent=ti+1<TUT.length?"Next":"Start";}
function endTut(how){FS.log(how,{after:{step:ti+1}});$("#tut").classList.add("hide");if(!DEMO){FS.set("fs_x_tut","1");FS.saveMeta();}}
$("#tutNext").onclick=()=>{if(++ti<TUT.length)drawTut();else{ti=TUT.length-1;endTut("tutorial_completed");}};
$("#tutSkip").onclick=()=>endTut("tutorial_skipped");
$("#btnNext").onclick=()=>{if(REC){G.done=!G.done;FS.log("recording_done",{after:G.done});save();gate();push().then(listRecs);return;}if(PHASE==="listen")setPhase("review");else if(PHASE==="review")setPhase("update");else finishExcerpt();};
$("#btnBackPhase").onclick=()=>setPhase("review");
$("#btnSkipL").onclick=()=>{FS.log("listen_skipped",{after:{coverage:+coverage().toFixed(3)}});setPhase("review");};
let toastT=null;function flash(m){const t=$("#toast");t.textContent=m;t.classList.add("show");clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove("show"),2200);}

/* ---------- transcript ---------- */
function candsByTok(){const m={};(R.candidates||[]).forEach(c=>{if(c.token!=null)(m[c.token]=m[c.token]||[]).push(c);});return m;}
function renderTranscript(){
  const cm=candsByTok(),out=[],evs=G.events.filter(live);let seg=null;
  R.tokens.forEach(t=>{
    if(t.segid!==seg){seg=t.segid;const o=t.outside;
      out.push(`<span class="seg${o?" out":""}">${o?"Other speaker":esc(seg)}</span>`);}
    const c=["w"];let at="";
    if(t.outside)c.push("out");
    const ev=evs.find(e=>e.onset<t.t1-0.01&&e.offset>t.t0+0.01);
    if(ev){c.push("ev");at=` data-lab="${LAB[ev.type]||ev.type}" style="--tc:var(${TCOL[ev.type]||"--t-unk"})"`;}
    else{const k=editing()&&(cm[t.i]||[]).find(k=>!G.candidate_status[k.id]);
      if(k){c.push("ai");at=` data-c="${k.id}" data-lab="AI · ${LAB[k.type]}" style="--tc:var(${COL[k.type]})"`;}}
    out.push(`<span class="${c.join(" ")}" data-i="${t.i}"${at} title="${t.t0.toFixed(2)} s">${esc(t.text)||"·"}</span> `);
  });
  $("#tx").innerHTML=out.join("");
  $("#tx").querySelectorAll("span.w").forEach(s=>s.onclick=()=>s.dataset.c?focusCand(s.dataset.c):wordClick(+s.dataset.i));
  updateProgress();markTokens();
}
function updateProgress(){
  if(!R)return;const n=R.candidates.length,d=decided();$("#pDone").textContent=d;$("#pLeft").textContent=n-d;$("#pBar").style.width=(n?100*d/n:100)+"%";gate();
}
function nextCand(){
  if(!R||!editing())return;
  const left=R.candidates.filter(c=>!G.candidate_status[c.id]).sort((a,b)=>a.t0-b.t0);
  if(!left.length){queueMode=false;flash(PHASE==="review"?"All suggestions reviewed. Continue to Update.":"All suggestions reviewed");return;}
  const c=left.find(c=>c.t0>lastT+1e-3)||left[0];
  focusCand(c.id);
}
function afterDecision(){if(queueMode){const x=XID;setTimeout(()=>{if(XID===x&&queueMode&&!draft)nextCand();},150);}}
/* click a word: if it is part of an event (an FBT repetition, or one you added), select that event --
   its onset/offset appear on the spectrogram, its table row is highlighted, and only that span plays */
function wordClick(i){
  const t=R.tokens[i];
  const hit=x=>live(x)&&x.onset<=t.t1+0.001&&x.offset>=t.t0-0.001;
  const e=editing()&&G.events.find(hit);
  if(e)selectEvent(e.id);else{stopRegion();clearFocus();seek(t.t0);}
}
function markTokens(){
  document.querySelectorAll("#tx span.w.hl").forEach(e=>e.classList.remove("hl"));
  if(!focus)return;
  document.querySelectorAll("#tx span.w.first").forEach(e=>e.classList.remove("first"));let first=true;
  R.tokens.forEach(t=>{if(t.t1>focus.t0&&t.t0<focus.t1){const e=$(`#tx [data-i="${t.i}"]`);if(e){e.classList.add("hl");if(first){e.classList.add("first");first=false;}}}});
}
function highlight(t){
  let lo=0,hi=R.tokens.length-1,k=-1;
  while(lo<=hi){const m=(lo+hi)>>1;if(R.tokens[m].t0<=t){k=m;lo=m+1}else hi=m-1;}
  if(k===curTok)return;const sp=$("#tx");
  if(curTok>=0){const e=sp.querySelector(`[data-i="${curTok}"]`);if(e)e.classList.remove("cur");}
  curTok=k;
  if(k>=0){const e=sp.querySelector(`[data-i="${k}"]`);if(e){e.classList.add("cur");
    if(follow&&e.offsetParent!==null){const r=e.getBoundingClientRect(),p=sp.getBoundingClientRect();
      if(r.top<p.top+40||r.bottom>p.bottom-40)e.scrollIntoView({block:"center"});}}}
}
$("#tx").addEventListener("wheel",()=>{follow=false;});
$("#showOut").onchange=e=>{document.body.classList.toggle("hideout",!e.target.checked);FS.log("show_other_speakers",{after:e.target.checked});};

/* ---------- canvases ---------- */
function fit(c){const r=c.getBoundingClientRect();if(c.width!==Math.floor(r.width))c.width=Math.floor(r.width);if(r.height>4&&c.height!==Math.floor(r.height))c.height=Math.floor(r.height);return c.getContext("2d");}
let PEAKS=null;
async function peaks(){return PEAKS;}
/* while a mouse drag is in progress the view is frozen, so pixel<->time stays exact even if audio is playing */
const viewCenter=()=>drag?drag.c:A.currentTime;

async function drawOverview(){
  if(!R||!PEAKS)return;const c=$("#ov"),g=fit(c),p=PEAKS,W=c.width,H=c.height,D=R.duration;
  g.clearRect(0,0,W,H);g.fillStyle=cs("--wave");
  for(let x=0;x<W;x++){const i=Math.floor(x/W*p.peaks.length),v=p.peaks[i]||0,h=Math.max(1,v*H);g.fillRect(x,(H-h)/2,1,h);}
  g.fillStyle=cs("--mut");g.globalAlpha=.55;
  R.segments.forEach(s=>g.fillRect(s.start/D*W,5,Math.max(1,(s.end-s.start)/D*W),3));
  if(editing())R.candidates.forEach(k=>{g.fillStyle=cs(COL[k.type]);g.globalAlpha=G.candidate_status[k.id]?.25:(k.outside?.35:.9);
    g.fillRect(k.t0/D*W,H-5,Math.max(1,(k.t1-k.t0)/D*W),4);});
  g.globalAlpha=1;
  G.events.filter(live).forEach(e=>{g.fillStyle=cs(TCOL[e.type]||"--t-unk");g.fillRect(e.onset/D*W,0,Math.max(1,(e.offset-e.onset)/D*W),4);});
  if(focus){g.fillStyle=cs("--foc");g.fillRect(focus.t0/D*W-1,0,Math.max(3,(focus.t1-focus.t0)/D*W+2),H);}
  if(PHASE==="listen"){g.fillStyle=cs("--hi");g.globalAlpha=.16;heard.forEach(i=>g.fillRect(i/2/D*W,0,Math.ceil(.5/D*W),H));g.globalAlpha=1;}
  g.fillStyle=cs("--fg");g.fillRect(A.currentTime/D*W,0,1.5,H);
}
$("#ov").onclick=e=>{const r=e.target.getBoundingClientRect();seek((e.clientX-r.left)/r.width*R.duration);};

function tag(g,x,y,text,color,align){
  g.font="11px system-ui,sans-serif";g.textBaseline="top";
  const w=Math.ceil(g.measureText(text).width)+8,W=g.canvas.width;
  let x0=align==="right"?x-w:x;x0=Math.max(0,Math.min(W-w,x0));
  g.fillStyle="rgba(20,20,26,.82)";g.fillRect(x0,y,w,15);g.fillStyle=color;g.fillText(text,x0+4,y+2);
}
/* everything drawn on top of the waveform AND the spectrogram, in the same +-3 s window */
function overlays(g,W,H,c,candAlpha){
  const a=c-HALF,b=c+HALF,X=t=>(t-a)/(b-a)*W;
  /* AI suggestions: faint fill + dashed outline. Verified annotations: solid fill + solid caps + label. */
  if(editing())R.candidates.forEach(k=>{if(G.candidate_status[k.id]||k.t1<a||k.t0>b)return;
    const x0=X(k.t0),w=Math.max(3,X(k.t1)-x0),col=cs(COL[k.type]);
    g.globalAlpha=candAlpha;g.fillStyle=col;g.fillRect(x0,0,w,H);
    g.globalAlpha=.85;g.strokeStyle=col;g.lineWidth=1.25;g.setLineDash([4,3]);g.strokeRect(x0+.5,1.5,w-1,H-3);g.setLineDash([]);});
  g.globalAlpha=1;
  G.events.forEach(e=>{if(e.offset<a||e.onset>b)return;const x0=X(e.onset),w=Math.max(3,X(e.offset)-x0);
    if(!live(e)){g.globalAlpha=.45;g.strokeStyle=cs("--mut");g.lineWidth=1;g.setLineDash([2,3]);g.strokeRect(x0,2,w,H-4);g.setLineDash([]);g.globalAlpha=1;return;}
    const col=cs(TCOL[e.type]||"--t-unk");
    g.globalAlpha=.22;g.fillStyle=col;g.fillRect(x0,0,w,H);g.globalAlpha=1;g.fillRect(x0,0,w,3);g.fillRect(x0,H-3,w,3);
    if(H>90&&w>24){g.font="600 10.5px Inter,system-ui";g.textBaseline="top";g.fillStyle=col;g.fillText(SHORT[e.type]||e.type,x0+4,7);}});
  if(focus&&focus.t1>=a&&focus.t0<=b){                       // the segment you clicked: amber, on top
    g.fillStyle=cs("--foc");g.globalAlpha=.30;g.fillRect(X(focus.t0),0,Math.max(2,X(focus.t1)-X(focus.t0)),H);
    g.globalAlpha=1;g.fillRect(X(focus.t0)-1,0,2,H);g.fillRect(X(focus.t1)-1,0,2,H);
    if(!draft){tag(g,X(focus.t0)-3,2,"on "+focus.t0.toFixed(2),cs("--foc"),"right");
    tag(g,X(focus.t1)+3,2,"off "+focus.t1.toFixed(2),cs("--foc"),"left");}}
  if(draft){const x0=X(draft.onset),x1=X(draft.offset);
    g.strokeStyle=cs("--warn");g.lineWidth=2;g.setLineDash([5,3]);
    g.strokeRect(x0,2,Math.max(3,x1-x0),H-4);g.setLineDash([]);
    g.fillStyle=cs("--warn");g.fillRect(x0-3,0,6,H);g.fillRect(x1-3,0,6,H);   // drag these
    tag(g,x0-5,H-17,"on "+draft.onset.toFixed(2),cs("--warn"),"right");
    tag(g,x1+5,H-17,"off "+draft.offset.toFixed(2),cs("--warn"),"left");}
  g.fillStyle=cs("--fg");g.fillRect(X(A.currentTime)-.75,0,1.5,H);
}
async function drawLocal(){
  if(!R||!PEAKS)return;
  const c=$("#loc"),g=fit(c),p=PEAKS,W=c.width,H=c.height,ctr=viewCenter(),a=ctr-HALF,b=ctr+HALF;
  g.clearRect(0,0,W,H);g.fillStyle=cs("--wave");
  for(let x=0;x<W;x++){const i=Math.floor((a+(b-a)*x/W)*p.peaks_per_s);
    const v=(i>=0&&i<p.peaks.length)?p.peaks[i]:0,h=Math.max(1,v*H*.95);g.fillRect(x,(H-h)/2,1,h);}
  overlays(g,W,H,ctr,.10);drawRuler();
}
function drawRuler(){
  const c=$("#ruler");if(!c||!R)return;const g=fit(c),W=c.width,H=c.height,ctr=viewCenter(),a=ctr-HALF,b=ctr+HALF;
  g.clearRect(0,0,W,H);g.font="500 10.5px 'JetBrains Mono',ui-monospace,monospace";g.textBaseline="top";g.fillStyle=cs("--mut");
  for(let k=Math.ceil(a*4);k<=Math.floor(b*4);k++){const t=k/4;if(t<0)continue;const x=Math.round((t-a)/(b-a)*W),maj=k%4===0;
    g.globalAlpha=maj?.9:.4;g.fillRect(x,0,1,maj?7:4);
    if(maj){g.globalAlpha=.9;g.fillText(Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0"),x+4,6);}}
  g.globalAlpha=1;g.fillStyle=cs("--fg");g.fillRect(Math.round((A.currentTime-a)/(b-a)*W)-1,0,2,H);
}

/* spectrogram, decoded in the browser from 16 s of 16-bit PCM around the playhead and cached */
const NFFT=256,HOPN=96;
let SP=null,specBusy=false,specDirty=false,specRef=1e-9;
function fftMag(re){const N=re.length,im=new Float32Array(N);
  for(let i=1,j=0;i<N;i++){let b=N>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){[re[i],re[j]]=[re[j],re[i]];}}
  for(let len=2;len<=N;len<<=1){const ang=-2*Math.PI/len,wr=Math.cos(ang),wi=Math.sin(ang);
    for(let i=0;i<N;i+=len){let cr=1,ci=0;
      for(let k=0;k<len/2;k++){const ur=re[i+k],ui=im[i+k],
        vr=re[i+k+len/2]*cr-im[i+k+len/2]*ci,vi=re[i+k+len/2]*ci+im[i+k+len/2]*cr;
        re[i+k]=ur+vr;im[i+k]=ui+vi;re[i+k+len/2]=ur-vr;im[i+k+len/2]=ui-vi;
        const ncr=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=ncr;}}}
  const m=new Float32Array(N/2);for(let i=0;i<N/2;i++)m[i]=Math.hypot(re[i],im[i]);return m;}
async function loadSpec(c){
  const s0=Math.max(0,Math.floor((c-8)*16000)),n=16*16000;
  const pcm=PCM.subarray(Math.min(s0,PCM.length),Math.min(PCM.length,s0+n)),len=pcm.length;
  const win=new Float32Array(NFFT);for(let i=0;i<NFFT;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/NFFT);
  const cols=Math.max(0,Math.floor((len-NFFT)/HOPN)),M=new Array(cols);let mx=1e-9;
  for(let k=0;k<cols;k++){const fr=new Float32Array(NFFT);
    for(let i=0;i<NFFT;i++)fr[i]=pcm[k*HOPN+i]*win[i];
    const m=fftMag(fr);M[k]=m;for(let i=0;i<m.length;i++)if(m[i]>mx)mx=m[i];}
  specRef=Math.max(specRef*0.98,mx);           // stable brightness across reloads
  SP={spk:SPK,t0:s0/16000,dur:len/16000,M};
}
async function drawSpec(){
  if(!R||!SPK)return;
  if(specBusy){specDirty=true;return;}
  specBusy=true;
  try{
    const cv=$("#spec"),g=fit(cv),W=cv.width,H=cv.height,ctr=viewCenter();if(!W||!H)return;
    const lo=Math.max(0,ctr-HALF),hi=Math.min(R.duration-.05,ctr+HALF);
    if(!SP||SP.spk!==SPK||SP.t0>lo+1e-3||SP.t0+SP.dur<hi-1e-3)await loadSpec(ctr);
    const img=g.createImageData(W,H);
    for(let x=0;x<W;x++){const tt=ctr-HALF+2*HALF*x/W,k=Math.floor((tt-SP.t0)*16000/HOPN),m=SP.M[k];
      for(let y=0;y<H;y++){const p=(y*W+x)*4;
        if(!m){img.data[p+3]=255;continue;}
        const f=Math.floor((1-y/H)*(NFFT/2-1)*0.55);
        const v=Math.max(0,Math.min(1,(20*Math.log10((m[f]||1e-9)/specRef)+62)/62)),c1=Math.floor(255*Math.pow(v,.75));
        img.data[p]=c1;img.data[p+1]=Math.floor(c1*.75);img.data[p+2]=Math.floor(255*Math.pow(v,1.6));img.data[p+3]=255;}}
    g.putImageData(img,0,0);
    overlays(g,W,H,ctr,.08);
  }finally{specBusy=false;if(specDirty){specDirty=false;drawSpec();}}
}

/* ---------- dragging on the waveform / spectrogram ---------- */
/* drag an amber/orange edge to move onset or offset; drag inside the box to move it; drag on empty
   waveform to sweep a new span; a plain click still just seeks */
function wireDrag(cv){
  cv.addEventListener("mousemove",e=>{
    if(drag||!R)return;
    const r=cv.getBoundingClientRect(),c=A.currentTime,W=r.width,x=e.clientX-r.left,X=t=>(t-(c-HALF))/(2*HALF)*W;
    let cur="crosshair";
    if(draft){if(Math.abs(X(draft.onset)-x)<8||Math.abs(X(draft.offset)-x)<8)cur="ew-resize";
      else if(x>X(draft.onset)&&x<X(draft.offset))cur="grab";}
    cv.style.cursor=cur;
  });
  cv.addEventListener("mousedown",e=>{
    if(!R||e.button!==0)return;e.preventDefault();if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
    const r=cv.getBoundingClientRect(),c=A.currentTime,W=r.width,x=e.clientX-r.left;
    const X=t=>(t-(c-HALF))/(2*HALF)*W,T=px=>c-HALF+(px-r.left)/W*2*HALF,t=T(e.clientX);
    let kind="new";
    if(draft){if(Math.abs(X(draft.onset)-x)<8)kind="on";else if(Math.abs(X(draft.offset)-x)<8)kind="off";
      else if(t>draft.onset&&t<draft.offset)kind="move";}
    drag={kind,had:!!draft,c,T,t0:t,x0:e.clientX,moved:false,on0:draft?draft.onset:0,off0:draft?draft.offset:0};
  });
}
wireDrag($("#loc"));wireDrag($("#spec"));
let raf=0;
const redrawDrag=()=>{if(raf)return;raf=requestAnimationFrame(()=>{raf=0;drawLocal();drawSpec();updatePill();});};
addEventListener("mousemove",e=>{
  if(!drag)return;
  if(!drag.moved&&Math.abs(e.clientX-drag.x0)<4)return;
  if(!editing())return;
  drag.moved=true;
  const t=Math.max(0,Math.min(R.duration,drag.T(e.clientX)));
  if(drag.kind==="on"&&draft)draft.onset=Math.max(0,Math.min(t,draft.offset-0.02));
  else if(drag.kind==="off"&&draft)draft.offset=Math.min(R.duration,Math.max(t,draft.onset+0.02));
  else if(drag.kind==="move"&&draft){const len=drag.off0-drag.on0,on=Math.max(0,Math.min(R.duration-len,drag.on0+(t-drag.t0)));
    draft.onset=on;draft.offset=on+len;}
  else{                                                      // sweep a new span
    const a=Math.min(drag.t0,t),b=Math.max(drag.t0,t)+0.02;
    if(!draft)makeDraft({onset:a,offset:b});else{draft.onset=a;draft.offset=b;}
  }
  redrawDrag();
});
addEventListener("mouseup",()=>{
  if(!drag)return;const d=drag;drag=null;
  if(!d.moved){seek(d.t0);return;}
  if(draft){if(d.kind==="new")logDraft("region_marked",d.had?{onset:d.on0,offset:d.off0}:null);else logDraft("boundary_changed",{onset:d.on0,offset:d.off0},d.kind);
    renderDraft();flash("span "+draft.onset.toFixed(2)+" → "+draft.offset.toFixed(2)+" s");}
  refresh();
});

/* ---------- playback ---------- */
function seek(t,why){const was=A.currentTime;stopRegion();A.currentTime=Math.max(0,Math.min(R.duration-0.05,t));follow=true;FS.log(why||"seek",{before:+was.toFixed(2),after:+A.currentTime.toFixed(2)});refresh();}
function refresh(){if(!R)return;highlight(A.currentTime);drawOverview();drawLocal();drawSpec();
  $("#clock").textContent=fmt(A.currentTime)+" / "+fmt(R.duration);}
let lastHeard=null;
A.addEventListener("seeking",()=>{lastHeard=null;});
A.addEventListener("ended",()=>{heard.add(Math.ceil(R.duration*2)-1);gate();save();});
A.addEventListener("timeupdate",()=>{
  if(!R)return;
  if(!A.paused){const t=A.currentTime;if(lastHeard!=null&&t>lastHeard&&t-lastHeard<1.2*Math.max(1,A.playbackRate))for(let i=Math.floor(lastHeard*2);i<=Math.floor(t*2);i++)heard.add(i);lastHeard=t;if(PHASE==="listen")gate();}
  refresh();});
A.addEventListener("play",()=>{follow=true;FS.log("play",{after:{region:!!regionTimer,rate:A.playbackRate}});$("#play").innerHTML='<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></svg>';});
A.addEventListener("pause",()=>{$("#play").innerHTML='<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>';
  FS.log("pause",{after:{region:!!suppressDraft}});suppressDraft=false;lastHeard=null;touch();});
const pauseQuiet=()=>{if(!A.paused){suppressDraft=true;A.pause();}};
function toggle(){if(!R)return;const inRegion=!!regionTimer;stopRegion();if(inRegion){pauseQuiet();return;}if(A.paused){A.play().catch(()=>{});}else A.pause();}
$("#play").onclick=toggle;
$("#slower").onclick=()=>{const was=A.playbackRate;A.playbackRate=was===1?0.75:was===0.75?0.5:1;FS.log("speed_change",{before:was,after:A.playbackRate});$("#slower").textContent=A.playbackRate+"×";};
setInterval(()=>{if(R&&(!A.paused||drag)){drawLocal();drawSpec();}},110);   // smooth scrolling while playing

/* play exactly one region, then stop (optionally loop). Never counts as listening-through, never opens a draft. */
function stopRegion(){if(regionTimer){clearInterval(regionTimer);regionTimer=null;}}
function playRegion(a,b,loop,parkAt){
  if(!R)return;stopRegion();
  a=Math.max(0,a);b=Math.min(R.duration,b);
  A.currentTime=a;A.play().catch(()=>{});
  regionTimer=setInterval(()=>{
    if(A.paused){stopRegion();return;}
    if(A.currentTime>=b){
      if(loop){A.currentTime=a;return;}
      stopRegion();pauseQuiet();if(parkAt!=null)A.currentTime=parkAt;refresh();}
  },30);
}
function playFocus(){if(focus)FS.log("region_play",{target:focus.id});if(focus)playRegion(focus.t0-focusPad,focus.t1+focusPad,focusLoop,(focus.t0+focus.t1)/2);}
function playDraftSpan(){if(draft)FS.log("region_play",{target:draft.candidate||draft.editId||"new"});if(draft)playRegion(draft.onset-0.15,draft.offset+0.15,false,(draft.onset+draft.offset)/2);}

/* ---------- focus: highlight one candidate/event and listen to only that segment ---------- */
function setFocus(f){focus=f;renderFocus();markTokens();refresh();}
function renderFocus(){
  const b=$("#focusbar");
  if(!focus){b.classList.add("hide");b.innerHTML="";return;}
  b.classList.remove("hide");
  b.innerHTML=`<b>${esc(focus.label)}</b>
    <span class=pill>${focus.t0.toFixed(2)}s → ${focus.t1.toFixed(2)}s · ${((focus.t1-focus.t0)*1000).toFixed(0)} ms</span>
    <button class=foc id=fPlay>▶ Play <kbd>V</kbd></button>
    <button class="foc ${focusLoop?"on":""}" id=fLoop>⟲ Loop</button>
    <span style="color:#9aa1b2">pad</span>
    ${[0,0.3,0.6].map(p=>`<button class="chip ${focusPad===p?"on":""}" data-pad="${p}">${p} s</button>`).join("")}
    <button id=fClear title="Clear selection">✕</button>`;
  $("#fPlay").onclick=playFocus;
  $("#fLoop").onclick=()=>{focusLoop=!focusLoop;renderFocus();};
  $("#fClear").onclick=()=>{stopRegion();setFocus(null);};
  b.querySelectorAll("[data-pad]").forEach(x=>x.onclick=()=>{focusPad=+x.dataset.pad;renderFocus();});
}
function focusCand(id){
  const c=R.candidates.find(x=>x.id===id);if(!c)return;
  if(!editing())return;
  document.body.classList.add("evcollapsed");
  stopRegion();pauseQuiet();if(draft)logDraft("draft_abandoned");draft=null;shownAt=Date.now();FS.log("suggestion_shown",{target:c.id,after:{type:c.type,onset:c.t0,offset:c.t1}});
  setFocus({t0:c.t0,t1:c.t1,id:c.id,label:`AI suggestion · ${LAB[c.type]}`});queueMode=true;lastT=c.t0;G.shown=G.shown||{};
  A.currentTime=(c.t0+c.t1)/2;
  const sg=suggestType(c);makeDraft({onset:c.t0,offset:c.t1,candidate:c.id,type:sg,sug:sg});          // pre-filled: drag the edges if it is off
  playFocus();
}
function selectEvent(id){
  const e=G.events.find(x=>x.id===id);if(!e)return;
  stopRegion();pauseQuiet();
  view="panel";if(PHASE!=="review")setCollapsed(false);
  if(!(fStatus==="all"?live(e):cls(e)===fStatus)||(fType.size&&!fType.has(e.type))){fStatus=live(e)?"all":"removed";fType.clear();}
  if(draft){logDraft("draft_abandoned");closeDraft();}queueMode=false;FS.log("annotation_selected",{target:e.candidate||e.id});setFocus({t0:e.onset,t1:e.offset,id:e.id,label:LAB[e.type]});
  A.currentTime=(e.onset+e.offset)/2;
  panel();scrollToRow(`tr[data-ev="${id}"]`);playFocus();
}
/* the table is deliberately small (about 3 rows); scroll inside it so the selected row is in view */
function scrollToRow(sel){
  const r=$("#panel "+sel),c=$("#tbl");
  if(!r||!c)return;                       // land on a row boundary with the selected row in the middle of 3
  const head=c.querySelector("th").offsetHeight;
  c.scrollTop=Math.max(0,r.offsetTop-head-r.offsetHeight);
}

/* ---------- draft event ---------- */
function makeDraft(o){
  draft=Object.assign({sug:null,correcting:false,type:null,onset:0,offset:0.4,confidence:"high",notes:"",candidate:null,origin:"human",editId:null},o);
  draft.role="target";draft.inSeg=true;draft.start={type:draft.type,onset:draft.onset,offset:draft.offset,confidence:draft.confidence};
  renderDraft();
}
function openDraft(){           // a new annotation never attaches itself to an AI suggestion
  if(!R||draft||!editing())return;
  const t=A.currentTime;pauseQuiet();queueMode=false;makeDraft({onset:Math.max(0,t-0.25),offset:Math.min(R.duration,t+0.35)});FS.log("draft_opened",{target:"new"});
}
const dstate=()=>draft?{type:draft.type,onset:+draft.onset.toFixed(3),offset:+draft.offset.toFixed(3),confidence:draft.confidence}:null;
function logDraft(type,before,edge){FS.log(type,{target:draft&&(draft.candidate||draft.editId)||"new",before:before||(draft&&draft.start)||null,after:{...dstate(),edge}});}
const setType=k=>{const b=draft.type;draft.type=k;FS.log("type_selected",{target:draft.candidate||draft.editId||"new",before:b,after:k});renderDraft();};
const setConf=k=>{const b=draft.confidence;draft.confidence=k;FS.log("confidence_selected",{target:draft.candidate||draft.editId||"new",before:b,after:k});renderDraft();};
const toggleCorrect=()=>{draft.correcting=!draft.correcting;FS.log("correct_opened",{target:draft.candidate,after:draft.correcting});renderDraft();};
const skip=()=>{FS.log("suggestion_skipped",{target:draft.candidate});stopRegion();clearFocus();closeDraft();nextCand();};
function closeDraft(){draft=null;$("#draft").classList.add("hide");document.body.classList.remove("hasdraft");refresh();}
function pillText(){return `${draft.onset.toFixed(2)}s → ${draft.offset.toFixed(2)}s (${((draft.offset-draft.onset)*1000).toFixed(0)} ms)`;}
function updatePill(){const el=$("#dpill");if(el&&draft)el.textContent=pillText();}
const suggestType=c=>c?c.type:null;
function renderDraft(){
  const d=$("#draft");
  if(!draft){d.classList.add("hide");document.body.classList.remove("hasdraft");return;}
  d.classList.remove("hide");document.body.classList.add("hasdraft");
  const c=draft.candidate?R.candidates.find(x=>x.id===draft.candidate):null;
  const ai=!!(c&&!draft.editId);
  const grid=`<div class="types">${TYPES.map(([k,key])=>`<button data-t="${k}" class="${draft.type===k?"on":""}" style="--tc:var(${TCOL[k]})">${LAB[k]}<kbd>${key}</kbd></button>`).join("")}</div>`;
  const top=ai?`
    <div class="eyebrow ai"><span class=aimark></span>AI suggestion${G.candidate_status[c.id]?" · reviewed":""}</div>
    <div class=ttl>${draft.sug?LAB[draft.sug]:(LAB[c.type])}</div>
    <div class=meta><span id=dpill>${pillText()}</span></div>
    <div class=acts>
      <button class=a-ok data-a=save ${draft.type?"":"disabled"}>✓ ${draft.type&&draft.type!==draft.sug?"Confirm as "+LAB[draft.type]:"Confirm"}<kbd>enter</kbd></button>
      <button class="a-fix ${draft.correcting||!draft.sug?"on":""}" data-a=correct>✎ Correct type<kbd>C</kbd></button>
      <button class=a-no data-a=reject>✕ Not a stutter<kbd>F</kbd></button>
      <button class=a-no data-a=unsure>? Unsure<kbd>U</kbd></button>
    </div>
    ${draft.correcting||!draft.sug?grid:""}`
  :`
    <div class=eyebrow>${draft.editId?"Verified annotation":"New annotation"}</div>
    <div class=ttl>${draft.type?LAB[draft.type]:"Choose a type"}</div>
    <div class=meta><span id=dpill>${pillText()}</span></div>
    ${grid}
    <div class=acts2><button class=a-ok data-a=save>Save<kbd>enter</kbd></button><button data-a=cancel>Cancel<kbd>esc</kbd></button></div>`;
  d.innerHTML=top+`
    <div class=sec>Boundaries</div>
    <div class=grid2><button data-a="on">⇤ Onset here<kbd>[</kbd></button><button data-a="off">Offset here ⇥<kbd>]</kbd></button>
      <button data-a="span">▶ Play<kbd>V</kbd></button><button data-a="loop">⟲ Loop<kbd>L</kbd></button></div>
    <div class=hintline>Or drag the region edges on the spectrogram or waveform.</div>
    <div class=sec>Confidence</div>
    <div class=seg3>${CONF.map(k=>`<button data-c="${k}" class="${draft.confidence===k?"on":""}">${k[0].toUpperCase()+k.slice(1)}</button>`).join("")}</div>
    <input type=text id=dnotes maxlength=300 placeholder="Note (optional, no names)" value="${esc(draft.notes).replace(/"/g,"&quot;")}">
    ${ai?`<div class=acts2><button class=ghost data-a=cancel>Close<kbd>esc</kbd></button><button class=ghost data-a=next>Skip<kbd>N</kbd></button></div>`:""}`;
  d.querySelectorAll("[data-t]").forEach(b=>b.onclick=()=>setType(b.dataset.t));
  d.querySelectorAll("[data-c]").forEach(b=>b.onclick=()=>setConf(b.dataset.c));
  d.querySelectorAll("[data-a]").forEach(b=>b.onclick=()=>({on:()=>setBound("on"),off:()=>setBound("off"),
    span:playDraftSpan,loop:loopDraft,save:commit,cancel:cancelDraft,reject:reject,
    correct:toggleCorrect,unsure:()=>{setType("uncertain");commit();},
    next:skip}[b.dataset.a]()));
  $("#dnotes").oninput=e=>draft.notes=e.target.value;
  drawLocal();drawSpec();
}
/* [ and ] work WITHOUT pausing: with no draft open they start one at the playhead and playback continues.
   Each key sets its own edge exactly; the other edge only moves if it would end up on the wrong side. */
function setBound(w){
  if(!editing())return;
  const t=A.currentTime,b4=dstate();
  if(!draft){
    queueMode=false;makeDraft({onset:w==="on"?t:Math.max(0,t-0.4),offset:w==="off"?t:t+0.4});
  }else if(w==="on"){draft.onset=t;if(draft.offset<t+0.05)draft.offset=t+0.4;renderDraft();}
  else{draft.offset=t;if(draft.onset>t-0.05)draft.onset=Math.max(0,t-0.4);renderDraft();}
  logDraft(b4?"boundary_changed":"region_marked",b4,w);
  flash((w==="on"?"onset":"offset")+" set to "+t.toFixed(2)+" s");
}
function loopDraft(){if(draft)playRegion(draft.onset-0.6,draft.offset+0.6,true,null);}
function clearFocus(){if(focus){focus=null;renderFocus();markTokens();}}
function cancelDraft(){if(regionTimer)pauseQuiet();if(draft)logDraft("draft_cancelled");queueMode=false;stopRegion();clearFocus();const was=draft&&draft.editId;closeDraft();}
function commit(){
  if(!draft)return;
  var draft_msg=draft.candidate?"Saved · "+LAB[draft.type]:"Annotation saved";
  if(!draft.type){flash("Pick a disfluency type first (S/W/P/B/O/U), or F if it is not a stutter");return;}
  stopRegion();pauseQuiet();
  const on=+draft.onset.toFixed(3),off=+draft.offset.toFixed(3);
  if(draft.editId){
    const e=G.events.find(x=>x.id===draft.editId);
    if(e){
      const was={type:e.type,onset:e.onset,offset:e.offset,confidence:e.confidence};
      const changed=e.type!==draft.type||Math.abs(e.onset-on)>0.0005||Math.abs(e.offset-off)>0.0005;
      if((e.status==="inherited"||e.status==="modified")&&changed){
        if(!e.orig)e.orig={type:e.type,onset:e.onset,offset:e.offset};
        e.status="modified";}
      e.type=draft.type;e.onset=on;e.offset=off;e.confidence=draft.confidence;e.notes=draft.notes;e.speaker_role=draft.role;
      FS.log("annotation_edited",{target:e.candidate||e.id,before:was,after:{type:e.type,onset:on,offset:off,confidence:e.confidence}});
    }
    G.events.sort((a,b)=>a.onset-b.onset);clearFocus();closeDraft();touch();renderTranscript();panel();return;
  }
  const cc=draft.candidate&&R.candidates.find(x=>x.id===draft.candidate);
  if(cc)FS.log(draft.type==="uncertain"?"decision_unsure":draft.type!==cc.type?"decision_correct_type":"decision_confirm",{target:cc.id,before:{type:cc.type,onset:cc.t0,offset:cc.t1},after:{type:draft.type,onset:on,offset:off,confidence:draft.confidence,ms:Date.now()-shownAt}});
  else FS.log("annotation_added",{target:"new",after:{type:draft.type,onset:on,offset:off,confidence:draft.confidence}});
  G.events.push({id:"h"+Date.now().toString(36),type:draft.type,onset:on,offset:off,confidence:draft.confidence,
    notes:draft.notes,origin:draft.candidate?"candidate":"human",candidate:draft.candidate,status:"confirmed",
    speaker_role:draft.role,in_fbt_segment:draft.inSeg});
  if(draft.candidate)G.candidate_status[draft.candidate]="confirmed";
  G.events.sort((a,b)=>a.onset-b.onset);
  clearFocus();closeDraft();touch();renderTranscript();panel();flash(draft_msg);afterDecision();
}
function reject(){
  if(!draft)return;
  if(draft.editId){flash("Use Remove in the list to delete an annotation");return;}
  if(!draft.candidate){cancelDraft();return;}
  FS.log("decision_not_stutter",{target:draft.candidate,before:draft.start,after:{ms:Date.now()-shownAt}});
  G.candidate_status[draft.candidate]="rejected";
  stopRegion();pauseQuiet();clearFocus();closeDraft();touch();renderTranscript();panel();flash("Marked not a stutter");afterDecision();
}
function reopen(id){
  const gone=G.events.filter(e=>e.candidate===id);FS.log("decision_reopened",{target:id,before:{status:G.candidate_status[id],events:gone}});
  G.events=G.events.filter(e=>e.candidate!==id);delete G.candidate_status[id];touch();renderTranscript();panel();focusCand(id);
}
function editEvent(id){
  const e=G.events.find(x=>x.id===id);if(!e||!editing())return;
  stopRegion();pauseQuiet();queueMode=false;FS.log("edit_opened",{target:e.candidate||e.id});
  setFocus({t0:e.onset,t1:e.offset,id:e.id,label:`Editing · ${LAB[e.type]}`});
  A.currentTime=(e.onset+e.offset)/2;
  makeDraft({type:e.type,onset:e.onset,offset:e.offset,confidence:e.confidence||"high",notes:e.notes||"",
             editId:e.id,role:e.speaker_role||"target",candidate:e.candidate||null});
}

/* ---------- events panel: filter by type and by what happened to it ---------- */
const SLAB={all:"All",added:"Yours",retained:"Original",modified:"Edited",removed:"Removed"};
function setCollapsed(v){document.body.classList.toggle("evcollapsed",v);FS.log("drawer",{after:v?"closed":"open"});}
function wireDrawer(){$("#dtog").onclick=()=>setCollapsed(!document.body.classList.contains("evcollapsed"));}
function panel(){
  if(view==="recon")return recon();
  const ev=G.events;
  const okStatus=e=>fStatus==="all"?live(e):cls(e)===fStatus;
  const okType=e=>!fType.size||fType.has(e.type);
  const nStatus=k=>ev.filter(e=>okType(e)&&(k==="all"?live(e):cls(e)===k)).length;
  const nType=t=>ev.filter(e=>okStatus(e)&&e.type===t).length;
  const rows=ev.filter(e=>okStatus(e)&&okType(e))
    .sort(sortMode==="time"?(a,b)=>a.onset-b.onset:(a,b)=>(a.id<b.id?1:-1));
  $("#panel").innerHTML=`
   <div class="row dhead"><button class=dtog id=dtog><span class=chev>▼</span> Annotations <span class=cnt>${ev.filter(live).length}</span></button>
     <span class=dfl><button class="chip ${fType.size?"":"on"}" data-ft="__all">All</button>
     ${TYPES.map(([k])=>`<button class="chip ${fType.has(k)?"on":""}" data-ft="${k}"><i class=dot style="background:var(${TCOL[k]})"></i>${LAB[k]} <span class=n>${nType(k)}</span></button>`).join("")}</span>
     <span style="flex:1"></span>
     <button class="chip" id=openQ>Review queue ›</button></div>
   <div class="row dbody"><span class=dfl>${STATUSES.map(k=>`<button class="chip ${fStatus===k?"on":""}" data-fs="${k}" title="${
       {all:"Everything except removed",added:"Annotations created in this review",retained:"Original FBT annotations left unchanged",
        modified:"Original annotations whose type or boundaries you changed",removed:"Removed annotations (kept for provenance, not exported)"}[k]}">${SLAB[k]} <span class=n>${nStatus(k)}</span></button>`).join("")}</span>
     <span style="flex:1"></span>
     <select id=sortsel><option value=time ${sortMode==="time"?"selected":""}>By time</option>
       <option value=new ${sortMode==="new"?"selected":""}>Recently added</option></select></div>
   <div class="tbl dbody" id="tbl">${rows.length?`<table><tr><th>Onset</th><th>Offset</th><th>Dur</th><th>Type</th><th>Confidence</th><th>Status</th><th>Notes</th><th></th></tr>
   ${rows.map(e=>`<tr class="click ${focus&&focus.id===e.id?"sel":""}" data-ev="${e.id}">
     <td>${e.onset.toFixed(2)}</td><td>${e.offset.toFixed(2)}</td><td>${Math.round((e.offset-e.onset)*1000)} ms</td>
     <td><i class=dot style="background:var(${TCOL[e.type]||"--t-unk"});margin-right:7px"></i>${LAB[e.type]||e.type}${e.speaker_role==="other"?"<span class=tag>other speaker</span>":""}${
        e.origin==="candidate"?"<span class=tag>from AI</span>":""}${e.orig?`<span class=tag title="was ${e.orig.type} ${e.orig.onset.toFixed(2)}–${e.orig.offset.toFixed(2)}">edited</span>`:""}</td>
     <td>${e.confidence[0].toUpperCase()+e.confidence.slice(1)}</td><td class="st ${cls(e)}">${SLAB[cls(e)]}</td><td>${esc(e.notes||"")}</td>
     <td style="white-space:nowrap;text-align:right">${live(e)?`<button data-edit="${e.id}">Edit</button><button data-del="${e.id}">Remove</button>`
        :`<button data-restore="${e.id}">Restore</button>`}</td></tr>`).join("")}</table>`:`<div class=emptyrow>No annotations match these filters.</div>`}</div>`;
  wireDrawer();
  $("#openQ").onclick=()=>{view="recon";setCollapsed(false);panel();};
  $("#sortsel").onchange=e=>{sortMode=e.target.value;panel();};
  $("#panel").querySelectorAll("[data-ft]").forEach(b=>b.onclick=()=>{
    const k=b.dataset.ft;if(k==="__all")fType.clear();else if(fType.has(k))fType.delete(k);else fType.add(k);FS.log("annotation_filter",{after:[...fType]});panel();});
  $("#panel").querySelectorAll("[data-fs]").forEach(b=>b.onclick=()=>{fStatus=b.dataset.fs;FS.log("status_filter",{after:fStatus});panel();});
  $("#panel").querySelectorAll("[data-ev]").forEach(r=>r.onclick=()=>selectEvent(r.dataset.ev));
  $("#panel").querySelectorAll("[data-edit]").forEach(b=>b.onclick=x=>{x.stopPropagation();editEvent(b.dataset.edit);});
  $("#panel").querySelectorAll("[data-del]").forEach(b=>b.onclick=x=>{x.stopPropagation();
    const e=G.events.find(y=>y.id===b.dataset.del);if(!e)return;if(draft&&draft.editId===e.id)closeDraft();FS.log("annotation_deleted",{target:e.candidate||e.id,before:{type:e.type,onset:e.onset,offset:e.offset}});e.prev_status=e.status;e.status="rejected";
    touch();panel();renderTranscript();refresh();flash("Annotation removed");});
  $("#panel").querySelectorAll("[data-restore]").forEach(b=>b.onclick=x=>{x.stopPropagation();
    const e=G.events.find(y=>y.id===b.dataset.restore);if(!e)return;e.status=e.prev_status||"confirmed";delete e.prev_status;FS.log("annotation_restored",{target:e.candidate||e.id});
    touch();panel();renderTranscript();refresh();});
}
function recon(){
  const n=R.candidates.length,left=n-decided();
  const lab=c=>{const s=G.candidate_status[c.id];if(!s)return "<span class=mut>To review</span>";if(s==="rejected")return "Not a stutter";
    const e=G.events.find(e=>e.candidate===c.id&&live(e));return e?(e.type==="uncertain"?"Unsure":e.type===c.type?"Confirmed":"Corrected: "+LAB[e.type]):"Removed";};
  $("#panel").innerHTML=`<div class="row dhead"><button class=dtog id=dtog><span class=chev>▼</span> Review queue <span class=cnt>${left} left</span></button>
    <span style="flex:1"></span><button class="chip" id="back">Annotations</button><button class="primary" id="startQ" style="padding:5px 12px" ${left?"":"disabled"}>${left===n?"Start":"Next"}<kbd style="color:inherit;border-color:currentColor;opacity:.6">N</kbd></button></div>
    <div class="tbl dbody" id="tbl"><table><tr><th>Time</th><th>AI suggestion</th><th>Your decision</th><th></th></tr>
    ${R.candidates.map(c=>`<tr class="click ${focus&&focus.id===c.id?"sel":""}" data-cand="${c.id}"><td>${fmt(c.t0)}</td>
      <td><i class=dot style="background:var(${COL[c.type]});margin-right:7px"></i>${LAB[c.type]}</td><td>${lab(c)}</td>
      <td style="text-align:right">${G.candidate_status[c.id]?`<button data-reopen="${c.id}">Reopen</button>`:""}</td></tr>`).join("")}</table></div>`;
  wireDrawer();$("#back").onclick=()=>{view="panel";panel();};$("#startQ").onclick=nextCand;
  $("#panel").querySelectorAll("[data-cand]").forEach(r=>r.onclick=()=>{if(G.candidate_status[r.dataset.cand])return;focusCand(r.dataset.cand);recon();});
  $("#panel").querySelectorAll("[data-reopen]").forEach(b=>b.onclick=x=>{x.stopPropagation();reopen(b.dataset.reopen);});
}
$("#prog").onclick=nextCand;
/* ---------- keys ---------- */
addEventListener("keydown",e=>{
  if(!$("#stop").classList.contains("hide")||!$("#tut").classList.contains("hide")||!$("#gateMsg").classList.contains("hide"))return;
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==="?"&&!(e.target.tagName==="INPUT"&&e.target.type==="text")){$("#help").classList.toggle("hide");FS.log("help");return;}
  if(!$("#help").classList.contains("hide")){if(e.key==="Escape")$("#help").classList.add("hide");return;}
  if(e.target.tagName==="INPUT"&&e.target.type==="text"){if(e.key==="Escape"||e.key==="Enter")e.target.blur();return;}
  if(!R||e.target.tagName==="SELECT")return;
  const k=e.key.toLowerCase();
  if(e.key===" "){e.preventDefault();if(!e.repeat)toggle();return;}
  if(e.key==="ArrowLeft"){e.preventDefault();seek(A.currentTime-(e.shiftKey?5:1));return;}
  if(e.key==="ArrowRight"){e.preventDefault();seek(A.currentTime+(e.shiftKey?5:1));return;}
  const bl=e.key==="["||e.code==="BracketLeft",br=e.key==="]"||e.code==="BracketRight";
  if(e.repeat)return;
  if(bl||br){e.preventDefault();setBound(bl?"on":"off");return;}
  if(k==="v"){if(focus)playFocus();else playDraftSpan();return;}
  if(e.key==="Escape"&&!draft){stopRegion();setFocus(null);return;}
  if(k==="n"){e.preventDefault();if(draft&&draft.candidate&&!draft.editId){skip();return;}if(draft){flash("Save or cancel the open annotation first");return;}nextCand();return;}
  if(k==="a"&&!draft){openDraft();return;}
  if(!draft)return;
  if(k==="c"&&draft.candidate&&!draft.editId){toggleCorrect();return;}
  const hit=TYPES.find(([,key])=>key.toLowerCase()===k);
  if(hit){setType(hit[0]);return;}
  if(k==="f"){reject();return;}
  if(k==="l"){loopDraft();return;}
  if(k==="1"||k==="2"||k==="3"){setConf(CONF[+k-1]);return;}
  if(e.key==="Enter"){e.preventDefault();commit();return;}
  if(e.key==="Escape"){cancelDraft();return;}
});
/* a clicked button/checkbox must not keep focus and swallow Space/Enter */
addEventListener("click",e=>{const t=e.target;
  if(t.tagName==="BUTTON"||(t.tagName==="INPUT"&&t.type==="checkbox"))setTimeout(()=>t.blur(),0);});
addEventListener("resize",()=>{if(R)refresh();});
$("#back5").onclick=()=>{if(R)seek(A.currentTime-5,"rewind_5s");};
$("#btnHelp").onclick=()=>{$("#help").classList.remove("hide");FS.log("help");};
$("#zoom").onchange=e=>{const b=HALF;HALF=+e.target.value;SP=null;FS.log("zoom",{before:b,after:HALF});e.target.blur();refresh();};
$("#helpClose").onclick=()=>$("#help").classList.add("hide");
$("#help").onclick=e=>{if(e.target.id==="help")$("#help").classList.add("hide");};
try{const th=localStorage.getItem("fs-theme");if(th)document.documentElement.dataset.theme=th;}catch(_){}
$("#btnTheme").onclick=()=>{const d=document.documentElement,cur=d.dataset.theme||"dark";
  d.dataset.theme=cur==="dark"?"light":"dark";try{localStorage.setItem("fs-theme",d.dataset.theme)}catch(_){}if(R)refresh();};
if(DEMO&&!FS.get("fs_code"))FS.set("fs_code",prompt("Class code")||"");
if(DEMO||FS.need())start();
