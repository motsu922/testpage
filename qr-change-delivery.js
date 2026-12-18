(function(root){
  'use strict';
  function deliveryDate(value){
    const text=String(value||'').trim(),m=/^(\d{4})-?(\d{2})-?(\d{2})$/.exec(text);
    if(!m)return '';
    const iso=m[1]+'-'+m[2]+'-'+m[3],date=new Date(iso+'T00:00:00Z');
    return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===iso?iso:'';
  }
  // Resolve only an unambiguous delivery from the source details, never the session's first header.
  function deliveryForPart(session,partNumber,equivalent){
    const details=session.details||[];
    const matching=details.filter(d=>(d.lines||[]).some(l=>!l.excluded&&[l.partNo,l.altPartNo].filter(Boolean).some(p=>equivalent(p,partNumber))));
    const sources=matching.length?matching:!details.length&&Object.keys(session.sourceHashes||{}).length<=1?[{meta:session.meta}]:[];
    if(!sources.length)throw Error('この品番の納入明細を特定できません。');
    const values=sources.map(d=>({...d.meta,deliveryDate:deliveryDate(d.meta?.deliveryDate)}));
    if(values.some(m=>!m.deliveryDate||!String(m.deliveryBin||'').trim()))throw Error('明細に有効な納入日・便がありません。切替便を登録できません。');
    if(new Set(values.map(m=>JSON.stringify([m.deliveryDate,String(m.deliveryBin),m.destinationCode||'',m.receivingCode||'']))).size!==1)throw Error('同じ品番に複数の納入便があります。対象便の明細だけで照合してください。');
    const m=values[0];
    return {deliveryDate:m.deliveryDate,deliveryBin:String(m.deliveryBin),destinationCode:String(m.destinationCode||''),receivingCode:String(m.receivingCode||''),orderNo:[...new Set(values.map(m=>String(m.orderNo||'')))].join(',').slice(0,200)};
  }
  if(typeof module==='object'&&module.exports){module.exports={deliveryForPart};return;}
  const articlePart=value=>String(value||'').normalize('NFKC').toUpperCase().replace(/\s/g,'').replace(/[‐‑‒–—−ー]/g,'-').replace(/-00$/,'').replace(/-/g,'');
  // Older records may still be waiting for a second scan after a successful QC check.
  function complete(a){
    if(a?.v!==1||!['waiting','released'].includes(a.phase)||!a.qc?.who)return false;
    if(a.ship)return a.phase==='released'&&!!a.make?.lotHash&&!!a.ship.who&&a.ship.who!==a.qc.who;
    return !!a.qc.at&&Array.isArray(a.history)&&a.history.some(e=>
      e.role==='qc'&&e.result==='OK'&&e.who===a.qc.who&&e.at===a.qc.at);
  }
  function released(item){
    return complete(item.firstArticle)&&item.firstArticle.serial===item.serialNo;
  }
  async function articleMatches(item,value){
    const a=item.firstArticle;
    if(!released(item)||!value)return false;
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(a.salt+'|part|'+articlePart(value)));
    return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')===a.partHash;
  }
  root.createChangeDeliveryBridge=function(options){
    let blocked=false,pending=null,loading=false,confirmed=false,revision=0,flushing=false,clientPromise=null,volatileEvent=null;
    const key='qrcheck_change_delivery_outbox_v1_';
    const section=document.createElement('section');section.hidden=true;section.id='changeDeliveryPanel';
    section.style.cssText='margin:10px 0;padding:12px;border:2px solid #b27700;border-radius:6px;background:#fff9df;color:#191919;overflow-wrap:anywhere;';
    section.innerHTML='<h3 style="font-size:18px;margin:0 0 8px">変化点・物流Gへの指示</h3><div data-content style="white-space:pre-wrap"></div><p data-status role="status"></p><button type="button" data-confirm>この製品箱を照合</button> <button type="button" data-cancel>紐付けを解除</button> <button type="button" data-retry>未送信分を再試行</button>';
    const anchor=document.getElementById('scanStateBanner');anchor.before(section);
    const content=section.querySelector('[data-content]'),status=section.querySelector('[data-status]'),confirm=section.querySelector('[data-confirm]'),cancel=section.querySelector('[data-cancel]');
    function message(text){section.hidden=false;status.textContent=text;}
    function clear(text){blocked=false;revision++;pending=null;confirmed=false;loading=false;confirm.hidden=true;cancel.hidden=true;if(text)message(text);}
    function queue(){
      const rows=[];
      for(let i=0;i<localStorage.length;i++){
        const name=localStorage.key(i);if(!name?.startsWith(key))continue;
        const raw=localStorage.getItem(name);if(!raw)continue;
        const value=JSON.parse(raw);if(!value?.eventId||name!==key+value.eventId)throw Error('切替便の未送信記録が不正です。管理者に確認してください。');rows.push(value);
      }
      return rows.sort((a,b)=>String(a.matchedAt).localeCompare(String(b.matchedAt)));
    }
    function storeEvent(event){localStorage.setItem(key+event.eventId,JSON.stringify(event));}
    async function client(){
      if(!clientPromise)clientPromise=(async()=>{
        const [appSdk,authSdk,dbSdk]=await Promise.all([
          import('https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js'),
          import('https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js'),
          import('https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js')]);
        const app=appSdk.initializeApp({apiKey:'AIzaSyA0YUIpIDh4WB4p1ewiNB0XfwHve0ByljU',authDomain:'abnreport-fd733.firebaseapp.com',projectId:'abnreport-fd733',appId:'1:349748947315:web:010cb671d2a95bcf1f7d06'},'changepoint-delivery');
        const auth=authSdk.getAuth(app);await auth.authStateReady();if(!auth.currentUser)await authSdk.signInAnonymously(auth);
        return {...dbSdk,db:dbSdk.getFirestore(app)};
      })().catch(error=>{clientPromise=null;throw error;});
      return clientPromise;
    }
    async function load(raw){
      const id=ChangeDelivery.qrId(raw),ctx=options.context();
      if(!id){message('変化点QRの形式が不正です。');return;}
      if(ctx.companyId!=='cmp_mn4ei4sttmc5'){message('この変化点QRはミヤマの会社設定で読み取ってください。');return;}
      if(loading||pending||volatileEvent){message('現在の紐付けを解除してから別の変化点QRを読み取ってください。');return;}
      if(!ctx.companyId||!ctx.session.sessionId||!ctx.session.lines.length||!ctx.betweenBoxes||ctx.matching){message('対象便の明細を読み込み、次の箱のかんばんを読む前に変化点QRを読み取ってください。');return;}
      blocked=id.startsWith('tr_');loading=true;const token=++revision;confirmed=false;confirm.hidden=true;cancel.hidden=false;content.textContent='';message('変化点を読み込み中');
      try{
        const sdk=await client(),snap=await (blocked?sdk.getDocFromServer:sdk.getDoc)(sdk.doc(sdk.db,'changepoints',id));
        if(token!==revision)return;
        if(!snap.exists())throw Error('変化点が見つかりません。');
        const item=snap.data();
        if(item.deliveryTrackingEnabled!==true)throw Error('この変化点は切替管理が不要です。');
        if(ChangeDelivery.canceled(item))throw Error('取消済みの変化点です。');
        let verifiedPart='';
        if(blocked||item.firstArticle){
          blocked=true;
          if(!released(item))throw Error('出荷保留。変化点管理ボードの「初品エフ照合」で品管の工変No.照合を完了してください。');
          const codes=[...new Set(ctx.session.lines.filter(l=>!l.excluded).flatMap(l=>[l.partNo,l.altPartNo]).filter(Boolean).map(articlePart))];
          const matches=await Promise.all(codes.map(code=>articleMatches(item,code)));
          if(token!==revision)return;
          verifiedPart=codes[matches.indexOf(true)];
          if(!verifiedPart)throw Error('出荷保留。工変初品の品番と一致する納入明細がありません。');
        }
        const now=options.context();if(now.companyId!==ctx.companyId||now.session.sessionId!==ctx.session.sessionId)throw Error('納入明細が変更されました。QRを読み直してください。');
        blocked=false;pending={id,item,verifiedPart,companyId:ctx.companyId,sessionId:ctx.session.sessionId};
        const checks=ChangeDelivery.instructions(item);
        content.textContent=[`整理No. ${item.serialNo||'-'} / ${item.lineName||'-'}`,`変化点：${item.content||'-'}`,'',...checks.map((x,i)=>`${i+1}. ${x}`),item.logisticsInstruction||(!checks.length?'物流Gへの指示なし':''),item.deliverySwitch?`切替便は登録済み：${item.deliverySwitch.deliveryDate} / ${item.deliverySwitch.deliveryBin}便`:''].filter(x=>x!=='').join('\n');
        confirm.hidden=false;message('対象の製品箱・整理No.と指示内容を確認してください。');
      }catch(error){
        if(token!==revision)return;
        if(blocked){message(error.message+' 対象箱を隔離し、確認後に〇初QRを再読取してください。');return;}
        clear(error.message||'読込に失敗しました。');
      }
      finally{if(token===revision)loading=false;}
    }
    confirm.onclick=()=>{if(!pending)return;confirmed=true;confirm.hidden=true;message('この箱の通常照合OKで切替便を記録します。');options.focus();};
    cancel.onclick=()=>{clear('変化点の紐付けを解除しました。');options.focus();};
    section.querySelector('[data-retry]').onclick=()=>flush();
    async function flush(){
      if(flushing||!navigator.onLine)return;
      flushing=true;
      try{
        if(volatileEvent){storeEvent(volatileEvent);volatileEvent=null;}
        const companyId=options.context().companyId;
        for(const event of queue().filter(x=>x.companyId===companyId)){
          const sdk=await client();let first,skipped='';
          await sdk.runTransaction(sdk.db,async tx=>{
            const ref=sdk.doc(sdk.db,'changepoints',event.changepointId),snap=await tx.get(ref);
            skipped='';
            if(!snap.exists()){skipped='対象が削除されたため切替便の送信を取り消しました。';return;}
            if(snap.data().deliveryTrackingEnabled!==true||ChangeDelivery.canceled(snap.data())){skipped='切替管理が不要、または取消済みのため切替便の送信を取り消しました。';return;}
            if((event.changepointId.startsWith('tr_')||snap.data().firstArticle)&&
              (!await articleMatches(snap.data(),event.partNumber)||event.articleRevision!==snap.data().firstArticle.rev)){
              skipped='出荷保留。工変初品の照合状態・品番が一致しないため切替便を記録しませんでした。';return;
            }
            const patch=ChangeDelivery.firstDeliveryPatch(snap.data(),event,sdk.serverTimestamp());
            if(patch)tx.update(ref,patch);
            first=patch?event:snap.data().deliverySwitch;
          });
          localStorage.removeItem(key+event.eventId);
          if(!pending&&!loading)message(skipped||`切替便の記録を確認：${first.deliveryDate} / ${first.deliveryBin}便。最初の便を保持しています。`);
        }
      }catch(error){message('切替便が未送信です（通常照合の結果は記録済み）。'+error.message);}
      finally{flushing=false;}
    }
    window.addEventListener('online',flush);setInterval(flush,30000);
    return {
      intercept(raw){
        if(String(raw).trim().startsWith('MIYAMA-CP:')){load(raw);return true;}
        if(blocked){message('出荷保留。対象箱を隔離し、初品エフ照合後に〇初QRを読み直してください。');return true;}
        if(loading||pending&&!confirmed||volatileEvent){message('変化点の確認・未送信記録の保存を完了してください。');return true;}
        if(pending){const c=options.context();if(c.companyId!==pending.companyId||c.session.sessionId!==pending.sessionId){clear('明細が変わったため紐付けを解除しました。変化点QRを読み直してください。');return true;}}
        return false;
      },
      beforeMatch(partNumber){
        if(!pending)return null;
        const c=options.context();
        if(!confirmed||pending.companyId!==c.companyId||pending.sessionId!==c.session.sessionId)throw Error('変化点QRを読み直してください。');
        if(pending.verifiedPart&&articlePart(partNumber)!==pending.verifiedPart)throw Error('出荷保留。〇初QRと現品の品番が異なります。');
        return {...deliveryForPart(c.session,partNumber,options.equivalent),...(pending.verifiedPart?{articleRevision:pending.item.firstArticle.rev}:{}),changepointId:pending.id,companyId:c.companyId,sessionId:c.session.sessionId,worker:c.worker,partNumber,serialNo:String(pending.item.serialNo||'')};
      },
      matched(ok,logEntry,meta){
        if(!pending)return;
        if(!ok){clear('照合が成立しなかったため変化点の紐付けを解除しました。再照合前に変化点QRを読み直してください。');return;}
        if(!meta){clear('納入便を確認できないため登録しませんでした。');return;}
        const event={...meta,eventId:crypto.randomUUID(),matchedAt:logEntry.timestamp};
        logEntry.changepointId=event.changepointId;logEntry.changeDelivery=event;
        try{storeEvent(event);clear('通常照合OK。切替便を送信中です。');void flush();}
        catch(error){volatileEvent=event;clear('切替便を端末に保存できません。画面を閉じずに未送信分を再試行してください。');}
      }
    };
  };
})(typeof globalThis==='object'?globalThis:this);
