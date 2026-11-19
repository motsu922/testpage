const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(__dirname+'/../qrcheck_v2.html','utf8');
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);
let saved='[]',writes=[];
const c={console,Date,Math,Set,Promise,setTimeout,clearTimeout,navigator:{onLine:true},database:{ref:path=>({set:async value=>{writes.push({path,value});},child:key=>({set:async value=>writes.push({path:path+'/'+key,value})})})},firebaseConnected:true,firebaseQueueFlushing:false,activeCompanyId:'test',FIREBASE_QUEUE_KEY:'queue',localStorage:{getItem:()=>saved,setItem:(k,v)=>{saved=v;}},renderOfflineQueueStatus(){},setSyncBadge(){},updateFirebaseStatus(){}};
vm.createContext(c);
for(const name of ['canSyncFirebase','awaitFirebaseWrite','getFirebaseQueue','saveFirebaseQueue','enqueueFirebaseWrite','queueLogWrite','flushFirebaseQueue']){
 const start=html.search(new RegExp('  (?:async )?function '+name+'\\('));assert.ok(start>=0,name);
 const end=html.indexOf('\n  }',start)+4;
 let code=html.slice(start,end);
 code=code.replace(/\n  let activeLogQuery = null;/,'');
 vm.runInContext(code,c);
}
(async()=>{
for(let i=0;i<650;i++)c.queueLogWrite('test',{logId:'log_'+i});
assert.equal(c.getFirebaseQueue().length,650);
c.firebaseConnected=false;await c.flushFirebaseQueue();assert.equal(writes.length,0);
c.firebaseConnected=true;await c.flushFirebaseQueue();assert.equal(writes.length,650);assert.equal(c.getFirebaseQueue().length,0);
assert.equal(writes[0].path,'qr_match_logs/test/log_0');
for(let i=0;i<10;i++)c.enqueueFirebaseWrite({type:'orderSessionMerge',path:'session/a',value:{scanned:i}});
assert.equal(c.getFirebaseQueue().length,1);assert.equal(c.getFirebaseQueue()[0].value.scanned,9);
saved='[]';c.queueLogWrite('test',{logId:'retry'});
c.database.ref=()=>({set:async()=>{throw Error('offline');}});
await c.flushFirebaseQueue();assert.equal(c.getFirebaseQueue().length,1);assert.equal(c.firebaseQueueFlushing,false);
c.database.ref=path=>({set:async()=>{writes.push({path});c.queueLogWrite('test',{logId:'during'});}});
await c.flushFirebaseQueue();assert.equal(c.getFirebaseQueue().length,1);assert.equal(c.getFirebaseQueue()[0].value.logId,'during');
console.log('PASS syntax, 650 pending logs retained, offline guard, stable retry keys, snapshot coalescing, failures, concurrent enqueue');
})().catch(e=>{console.error(e);process.exitCode=1;});
