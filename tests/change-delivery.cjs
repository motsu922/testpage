const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function loadModule(path){const ctx={module:{exports:{}}};vm.runInNewContext(fs.readFileSync(path,'utf8'),ctx);return ctx.module.exports;}
const core=loadModule(__dirname+'/../change-delivery-core.js');
const {deliveryForPart}=loadModule(__dirname+'/../qr-change-delivery.js');
const eq=(a,b)=>a===b;
const detail=(date,bin,part='P')=>({meta:{deliveryDate:date,deliveryBin:bin},lines:[{partNo:part}]});
assert.equal(deliveryForPart({details:[detail('20261201','1')],meta:{}},'P',eq).deliveryDate,'2026-12-01');
assert.equal(deliveryForPart({details:[detail('20261201','1','OTHER'),detail('20261202','2')]},'P',eq).deliveryBin,'2');
assert.throws(()=>deliveryForPart({details:[detail('20261201','1'),detail('20261201','2')]},'P',eq));
for(const d of [detail('20260230','1'),detail('20261201',''),detail('','1')])assert.throws(()=>deliveryForPart({details:[d]},'P',eq));
assert.throws(()=>deliveryForPart({details:[detail('20261201','1','OTHER')],meta:detail('20261201','9').meta},'P',eq));
assert.equal(deliveryForPart({details:[],sourceHashes:{one:true},meta:detail('20261201','1').meta},'P',eq).deliveryBin,'1');
assert.throws(()=>deliveryForPart({details:[],sourceHashes:{one:true,two:true},meta:detail('20261201','1').meta},'P',eq));

function setup(item){
  const elements={},storage=new Map(),callbacks={},events=[],updates=[];
  function el(){return {hidden:false,style:{},textContent:'',before(){},querySelector(s){return elements[s]??=(el());}};}
  const doc={createElement:()=>el(),getElementById:()=>el()};
  const env={companyId:'cmp_mn4ei4sttmc5',session:{sessionId:'s1',lines:[{partNo:'P'}],details:[detail('20261201','1')]},betweenBoxes:true,worker:'test',matching:false};
  let live=item;
  const sdk={db:{},doc:(_,c,id)=>id,getDoc:async()=>({exists:()=>!!live,data:()=>live}),serverTimestamp:()=>'server',runTransaction:async (_,callback)=>callback({get:async()=>({exists:()=>!!live,data:()=>live}),update:(_,p)=>{updates.push(p);live={...live,...p};}})};
  let src=fs.readFileSync(__dirname+'/../qr-change-delivery.js','utf8');
  const start=src.indexOf('    async function client(){'),end=src.indexOf('    async function load(raw){',start);
  src=src.slice(0,start)+'    async function client(){return testSdk;}\n'+src.slice(end);
  sdk.getDocFromServer=sdk.getDoc;
  const ctx={ChangeDelivery:core,console,document:doc,testSdk:sdk,navigator:{onLine:true},TextEncoder,crypto:{subtle:require('node:crypto').webcrypto.subtle,randomUUID:()=>`event${events.push(1)}`},localStorage:{get length(){return storage.size;},key:i=>[...storage.keys()][i],getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},setInterval:fn=>callbacks.interval=fn,window:{addEventListener:(name,fn)=>callbacks[name]=fn}};
  vm.createContext(ctx);vm.runInContext(src,ctx);
  const bridge=ctx.createChangeDeliveryBridge({context:()=>env,equivalent:eq,focus(){}});
  return {ctx,bridge,elements,env,storage,updates,callbacks,setLive:x=>live=x};
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const item={deliveryTrackingEnabled:true,deliveryNotificationTargets:['工程変更'],serialNo:'123',department:'物流G',checklistItems:[{label:'明示添付'}],logisticsInstructionSelections:['明示添付','エフ添付','品質へ連絡'],logisticsInstruction:'初回便でサンプル提出'};
  let t=setup(item);
  assert.equal(t.bridge.intercept('MIYAMA-CP:1:abc'),true);assert.equal(t.bridge.intercept('KANBAN'),true);
  await turn();assert.match(t.elements['[data-content]'].textContent,/明示添付/);assert.match(t.elements['[data-content]'].textContent,/エフ添付/);assert.match(t.elements['[data-content]'].textContent,/品質へ連絡/);assert.equal(t.elements['[data-content]'].textContent.match(/明示添付/g).length,1);assert.match(t.elements['[data-content]'].textContent,/初回便でサンプル提出/);
  assert.equal(t.bridge.intercept('KANBAN'),true);t.elements['[data-confirm]'].onclick();assert.equal(t.bridge.intercept('KANBAN'),false);
  let meta=t.bridge.beforeMatch('P'),log={timestamp:'2026-12-01T01:00:00Z'};
  t.bridge.matched(true,log,meta);await turn();assert.equal(t.updates.length,1);assert.equal(log.changepointId,'abc');assert.equal(t.updates[0].deliverySwitch.deliveryBin,'1');
  t.env.session.details=[detail('20261202','2')];t.bridge.intercept('MIYAMA-CP:1:abc');await turn();t.elements['[data-confirm]'].onclick();log={timestamp:'2026-12-02T01:00:00Z'};t.bridge.matched(true,log,t.bridge.beforeMatch('P'));await turn();assert.equal(t.updates.length,1,'later read only log, never overwrite first');assert.equal(log.changeDelivery.deliveryBin,'2');
  t=setup({...item,deliveryTrackingEnabled:false});t.bridge.intercept('MIYAMA-CP:1:abc');await turn();assert.match(t.elements['[data-status]'].textContent,/不要/);assert.equal(t.updates.length,0);
  t=setup(item);t.bridge.intercept('MIYAMA-CP:1:abc');await turn();t.elements['[data-confirm]'].onclick();t.bridge.matched(false);assert.equal(t.bridge.beforeMatch('P'),null);assert.equal(t.updates.length,0);
  t=setup(item);t.bridge.intercept('MIYAMA-CP:1:abc');await turn();t.elements['[data-confirm]'].onclick();t.env.session.sessionId='different';assert.equal(t.bridge.intercept('KANBAN'),true);assert.equal(t.bridge.beforeMatch('P'),null);
  t=setup(item);t.bridge.intercept('MIYAMA-CP:1:abc');await turn();t.elements['[data-confirm]'].onclick();t.ctx.navigator.onLine=false;log={timestamp:'2026-12-01T01:00:00Z'};t.bridge.matched(true,log,t.bridge.beforeMatch('P'));await turn();assert.equal(t.updates.length,0);assert.equal(t.storage.size,1);t.ctx.navigator.onLine=true;await t.callbacks.online();assert.equal(t.updates.length,1);
  t=setup(item);t.bridge.intercept('MIYAMA-CP:1:abc');await turn();t.elements['[data-confirm]'].onclick();t.ctx.navigator.onLine=false;t.bridge.matched(true,{timestamp:'2026-12-01T01:00:00Z'},t.bridge.beforeMatch('P'));t.setLive({...item,deliveryTrackingEnabled:false});t.ctx.navigator.onLine=true;await t.callbacks.online();assert.equal(t.updates.length,0);assert.equal(t.storage.size,0,'disabled pending delivery discarded, never sent after future re-enable');
  t=setup(item);t.env.companyId='other';t.bridge.intercept('MIYAMA-CP:1:abc');await turn();assert.match(t.elements['[data-status]'].textContent,/ミヤマ/);assert.equal(t.updates.length,0);
  const hash=require('node:crypto').createHash('sha256').update('test|part|P').digest('hex');
  const fa={v:1,phase:'released',serial:'123',rev:3,salt:'test',partHash:hash,make:{lotHash:'l'},qc:{who:'a'},ship:{who:'b'}};
  const waitForCheck=async x=>{for(let i=0;i<60&&x.elements['[data-status]'].textContent==='変化点を読み込み中';i++)await new Promise(r=>setTimeout(r,5));};
  for(const firstArticle of [{...fa,phase:'hold'},{...fa,partHash:'mismatch'},{...fa,ship:{who:'a'}},null]){
    t=setup({...item,firstArticle});t.bridge.intercept('MIYAMA-CP:1:tr_test');await waitForCheck(t);
    assert.match(t.elements['[data-status]'].textContent,/出荷保留/);assert(t.bridge.intercept('KANBAN'));assert.equal(t.updates.length,0);
  }
  const qcOnly={v:1,serial:'123',rev:1,salt:'test',partHash:hash,qc:{who:'a',at:'time'},history:[{role:'qc',result:'OK',at:'time',who:'a'}]};
  for(const phase of ['released','waiting']){
    t=setup({...item,firstArticle:{...qcOnly,phase}});t.bridge.intercept('MIYAMA-CP:1:tr_test');await waitForCheck(t);
    assert(!t.elements['[data-confirm]'].hidden);t.elements['[data-confirm]'].onclick();
    assert.throws(()=>t.bridge.beforeMatch('OTHER'),/出荷保留/);
    const meta=t.bridge.beforeMatch('P');assert.equal(meta.articleRevision,1);
    t.bridge.matched(true,{timestamp:'2026-12-01T01:00:00Z'},meta);await turn();
    for(let i=0;i<50&&!t.updates.length;i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(t.updates.length,1);
  }
  for(const bad of [{phase:'hold'},{serial:'other'},{qc:null},{history:[]},{history:[{...qcOnly.history[0],result:'工変No.不一致'}]}]){
    t=setup({...item,firstArticle:{...qcOnly,phase:'released',...bad}});t.bridge.intercept('MIYAMA-CP:1:tr_test');await waitForCheck(t);
    assert.match(t.elements['[data-status]'].textContent,/出荷保留/);
    assert.equal(t.updates.length,0);
  }
  for(const hold of [false,true]){
    t=setup({...item,firstArticle:fa});t.bridge.intercept('MIYAMA-CP:1:tr_test');await waitForCheck(t);
    t.elements['[data-confirm]'].onclick();assert.throws(()=>t.bridge.beforeMatch('OTHER'),/出荷保留/);
    const meta=t.bridge.beforeMatch('P');assert.equal(meta.articleRevision,3);t.ctx.navigator.onLine=false;
    t.bridge.matched(true,{timestamp:'2026-12-01T01:00:00Z'},meta);
    if(hold)t.setLive({...item,firstArticle:{...fa,phase:'hold'}});
    t.ctx.navigator.onLine=true;await t.callbacks.online();assert.equal(t.updates.length,hold?0:1);
  }
  console.log('PASS QR delivery: exact detail/date/bin, ambiguous/missing blocked, instructions, confirm-before-scan, first-wins, history, disabled/NG/company/session isolation, offline retry.');
})().catch(error=>{console.error(error);process.exitCode=1;});
