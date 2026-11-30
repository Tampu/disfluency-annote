/* Anonymous session + reliable interaction log, shared by all study pages (never loaded by signup.html). */
(function(){
const C=window.FS_CONFIG,mem={};
const get=k=>{try{const v=localStorage.getItem(k);return v===null?(mem[k]??null):v;}catch(_){return mem[k]??null;}};
const set=(k,v)=>{mem[k]=v;try{localStorage.setItem(k,v);}catch(_){}};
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
function endSession(){["fs_sid","fs_seq","fs_step","fs_order","fs_xi","fs_bg","fs_survey"].forEach(del);
  try{Object.keys(localStorage).filter(k=>k.startsWith("fs_x_")).forEach(del);}catch(_){}}
window.FS={cfg:C,ctx,get,set,del,uuid,rpc,log,flush,need,endSession,pending:()=>readQ().length,src:()=>src};
})();
