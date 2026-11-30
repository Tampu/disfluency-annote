/* renders survey.json; answers are kept locally until submitted so a refresh loses nothing */
window.FSForm={
 render(root,qs,key){
  const e=s=>s.replace(/[&<>"]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
  const radios=(n,vals)=>`<div class="r">${vals.map(v=>`<label data-nolog><input type="radio" name="${n}" value="${v}">${v}</label>`).join("")}</div>`;
  root.innerHTML=qs.map(q=>{
   if(q.type==="likert")return `<fieldset><legend>${e(q.q)}</legend><div class="ends"><span>1 = Strongly disagree</span><span>5 = Strongly agree</span></div>${q.items.map((t,i)=>`<div class="lk" role="radiogroup" aria-label="${e(t)}">${e(t)}${radios(q.id+"_"+(i+1),[1,2,3,4,5])}</div>`).join("")}</fieldset>`;
   if(q.type==="scale")return `<fieldset><legend>${e(q.q)}</legend>${radios(q.id,Array.from({length:q.max-q.min+1},(_,i)=>i+q.min))}<div class="ends"><span>${e(q.lo)}</span><span>${e(q.hi)}</span></div></fieldset>`;
   if(q.type==="text")return `<fieldset><legend><label for="${q.id}" data-nolog>${e(q.q)}</label></legend><textarea id="${q.id}" name="${q.id}" maxlength="2000"></textarea></fieldset>`;
   return `<fieldset class="opts"><legend>${e(q.q)}</legend>${q.options.map(o=>`<label data-nolog><input type="${q.type==="multi"?"checkbox":"radio"}" name="${q.id}" value="${e(o)}">${e(o)}</label>`).join("")}</fieldset>`;}).join("");
  let old={};try{old=JSON.parse(FS.get(key)||"{}");}catch(_){}
  root.querySelectorAll("input,textarea").forEach(i=>{const v=old[i.name];if(v===undefined)return;if(i.tagName==="TEXTAREA")i.value=v;else i.checked=Array.isArray(v)?v.includes(i.value):String(v)===i.value;});
  root.oninput=()=>FS.set(key,JSON.stringify(this.read(root)));
 },
 read(root){const o={};root.querySelectorAll("input,textarea").forEach(i=>{if(i.tagName==="TEXTAREA"){if(i.value.trim())o[i.name]=i.value.trim();}
  else if(i.checked){if(i.type==="checkbox")(o[i.name]=o[i.name]||[]).push(i.value);else o[i.name]=i.value;}});return o;}
};
