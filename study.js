/* Anonymous session + reliable interaction log, shared by all study pages (never loaded by signup.html). */
(function(){
const C=window.FS_CONFIG,mem={};
const get=k=>{try{const v=localStorage.getItem(k);return v===null?(mem[k]??null):v;}catch(_){return mem[k]??null;}};
const set=(k,v)=>{mem[k]=v;try{localStorage.setItem(k,v);}catch(_){try{localStorage.removeItem(k);}catch(__){}}};
const del=k=>{delete mem[k];try{localStorage.removeItem(k);}catch(_){}};
const uuid=()=>crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16));
const page=location.pathname.split("/").pop().replace(".html","")||"index";
const ctx={excerpt_id:null,phase:null,playhead:()=>null,off:false};
async function rpc(fn,body,keepalive){
  const h={"Content-Type":"application/json"};if(C.API_KEY)h.apikey=C.API_KEY;
  const r=await fetch(C.API_BASE+"/rest/v1/rpc/"+fn,{method:"POST",headers:h,keepalive:!!keepalive,body:JSON.stringify({p_code:get("fs_code"),...body})});
  if(!r.ok){const e=new Error((await r.text()).slice(0,200));e.status=r.status;throw e;}
  const t=await r.text();return t?JSON.parse(t):null;
}
const readQ=()=>{try{return JSON.parse(get("fs_q")||"[]");}catch(_){return [];}};
let src="system";
addEventListener("keydown",()=>{src="key";},true);
addEventListener("mousedown",()=>{src="click";},true);
function log(type,o={}){
  const sid=get("fs_sid");if(!sid||ctx.off)return;
  const seq=+(get("fs_seq")||0)+1;set("fs_seq",String(seq));
  const ph=ctx.playhead();
  const row={eid:uuid(),session_id:sid,seq,ts:Date.now(),page,excerpt_id:ctx.excerpt_id,phase:ctx.phase,event_type:type,
    target_id:o.target??null,before:o.before??null,after:o.after??null,playhead_s:ph==null?null:+ph.toFixed(3),ui_source:o.src||src};
  const q=readQ();q.push(row);set("fs_q",JSON.stringify(q));
}
let flushing=null;
function flush(keepalive){
  if(flushing&&!keepalive)return flushing;
  const run=(async()=>{
    for(;;){
      let batch=readQ().slice(0,keepalive?25:100);if(!batch.length)return true;
      while(keepalive&&batch.length>1&&JSON.stringify(batch).length>50000)batch.pop();   // keepalive bodies are capped at 64 KB
      await rpc("log_events",{p_rows:batch},keepalive);
      const ok=new Set(batch.map(r=>r.eid));set("fs_q",JSON.stringify(readQ().filter(r=>!ok.has(r.eid))));
      if(keepalive)return true;
    }
  })().catch(()=>false);
  if(!keepalive){flushing=run;run.finally(()=>{flushing=null;});}
  return run;
}
setInterval(()=>{if(readQ().length)flush();},4000);
document.addEventListener("visibilitychange",()=>{log(document.hidden?"tab_hidden":"tab_visible",{src:"system"});if(document.hidden)flush(true);});
addEventListener("pagehide",()=>{flush(true);});
addEventListener("focus",()=>log("window_focus",{src:"system"}));addEventListener("blur",()=>log("window_blur",{src:"system"}));
/* every button press, by its fixed id only: never typed text */
addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("button,a,label,[data-log]");if(!b||b.dataset.nolog!==undefined)return;
  const id=b.dataset.log||b.id||Object.entries(b.dataset).map(([k,v])=>k+":"+v).join(",");if(id)log("ui_click",{target:id.slice(0,40)});},true);
addEventListener("error",e=>log("js_error",{after:{m:String(e.message).slice(0,200),l:e.lineno},src:"system"}));
const need=()=>{if(!get("fs_sid")||!get("fs_code")){location.replace("index.html");return false;}return true;};
const KEEP=["fs_code","fs_q"];
function endSession(){try{Object.keys(localStorage).filter(k=>k.startsWith("fs_")&&!KEEP.includes(k)&&k!=="fs-theme").forEach(del);}catch(_){}
  Object.keys(mem).filter(k=>k.startsWith("fs_")&&!KEEP.includes(k)).forEach(k=>delete mem[k]);}
/* 12 characters, no look-alikes: long enough that it cannot be guessed */
const newReturn=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>"23456789ABCDEFGHJKMNPQRSTVWXYZ"[b%30]).join("");
const showReturn=()=>(get("fs_ret")||"").replace(/(.{4})(?=.)/g,"$1-");
const meta=()=>({order:get("fs_order"),xi:get("fs_xi"),step:get("fs_step"),tut:get("fs_x_tut"),lastrec:get("fs_lastrec")});
const setStep=s=>{set("fs_step",s);return saveMeta();};
async function saveMeta(){try{await rpc("save_state",{p_sid:get("fs_sid"),p_item:"_meta",p_state:meta()});return true;}catch(_){return false;}}
function adopt(sid,who,m){endSession();set("fs_sid",sid);set("fs_who",who);set("fs_seq",String(Math.floor((Date.now()-1.79e12)/100)));   // seq keeps rising across devices
  m=m||{};set("fs_order",m.order||"AB");set("fs_xi",m.xi||"0");set("fs_step",m.step||"explore");if(m.tut)set("fs_x_tut",m.tut);if(m.lastrec)set("fs_lastrec",m.lastrec);}
const stepUrl=()=>({task:"task.html",survey:"survey.html",done:"done.html",choose:"explore.html",explore:"task.html?explore=1"})[get("fs_step")]||"task.html";
if(get("fs_sid")&&!get("fs_who"))endSession();   // left over from an older version of this site
window.FS={cfg:C,ctx,get,set,del,uuid,rpc,log,flush,need,endSession,newReturn,showReturn,setStep,saveMeta,adopt,stepUrl,pending:()=>readQ().length,src:()=>src};
})();
