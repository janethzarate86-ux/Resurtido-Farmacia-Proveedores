'use strict';
// Simulation for the active supplier. Counts paid and gift stock independently.
// Existing carts and orders reduce outstanding demand; the simulation never edits them.
const oldComboSpec=comboSpec;
comboSpec=function(p,q){
 const old=oldComboSpec(p,q);if(old)return old;
 // Explicit same-product NxM offer, e.g. 3x2 or 3 por 2. Only unambiguous text.
 const t=clean(q.combo),m=t.match(/(?:^|[♣;:]\s*|promoci[oó]n\s+)(\d+)\s*(?:x|×|por)\s*(\d+)\s*$/i);
 if(!m|| (q.gift&&clean(q.gift)!==q.code))return null;
 const received=+m[1],paid=+m[2],gift=received-paid;if(!Number.isSafeInteger(received)||!Number.isSafeInteger(paid)||paid<1||gift<1||received>100000)return null;
 const price=round(q.base),total=round(price*paid);return {paid,gift,giftCode:q.code,giftName:q.name,price,total,average:total/received,reference:price,saving:round(price*gift),pct:100*gift/received};
};
// Per-supplier preference survives navigation and reloads; reset removes it with local state.
function comboExtraEnabled(p=provider()){return !!(p&&state.comboExtra?.[p.id]===true);}
function setComboExtra(p,on){if(!p)return;state.comboExtra={...(state.comboExtra||{}),[p.id]:!!on};save();}
function comboDemandPlan(p=provider(),cartLines=null,allowExtra=comboExtraEnabled(p)){
 const demand=state.demand,cartMode=Array.isArray(cartLines);if(!p||(!cartMode&&!demand?.entries?.length))return null;
 let need,used;
 if(cartMode){
  // Existing ordinary items are replaceable; existing combos remain reserved.
  const ordinary=tally(cartLines.filter(l=>!l.combo));
  need=new Map([...ordinary].map(([code,qty])=>[code,{code,qty,left:qty}]));
  used=tally(cartLines.filter(l=>l.combo));
 }else{
  const pending=tally(Object.values(state.carts).flat()),sent=tally(state.history.filter(o=>o.demandId===demand.id).flatMap(historyLines));
  need=new Map(demand.entries.map(r=>[r.code,{...r,left:Math.max(0,r.qty-(pending.get(r.code)||0)-(sent.get(r.code)||0))}]));
  used=tally(state.carts[p.id]||[]);
 }
 const by=new Map(p.products.map(q=>[q.code,q])),valid=within(p,state.date);
 const stock=code=>{const q=by.get(code);return valid&&Number.isFinite(q?.stock)?Math.max(0,Math.floor(q.stock)-(used.get(code)||0)):0;};
 const price=code=>by.has(code)?pricing(p,by.get(code)).price:0;
 const allowed=(code,cost)=>{const r=need.get(code);return cartMode||needLoss||!(r?.sale>0)||cost<r.sale;};
 const counts=new Map(),chosen=new Map();
 function normal(code,n=counts.get(code)||0){const remaining=Math.max(0,(need.get(code)?.left||0)-n);return allowed(code,price(code))?(cartMode?remaining:Math.max(0,Math.min(remaining,stock(code)-n))):0;}
 function impact(code,n=counts.get(code)||0){const qty=normal(code,n);return {qty,covered:Math.min(need.get(code)?.left||0,n+qty),extra:Math.max(0,n-(need.get(code)?.left||0)),cost:round(qty*price(code))};}
 const baseline=[...need.keys()].map(code=>({code,...impact(code,0)}));
 const candidates=p.products.filter(q=>q.combo).map(q=>({q,c:comboSpec(p,q)})).filter(({q,c})=>(need.get(q.code)?.left||0)>0||(c&&(need.get(c.giftCode)?.left||0)>0));
 // Evaluate breakpoints for each promotion; then choose non-conflicting improvements.
 // Not a global mathematical optimum for overlapping promotions.
 for(let iter=0;iter<candidates.length;iter++){
  let best=null;
  for(const {q,c} of candidates){
   if(!c||chosen.has(q.code)||!valid)continue;
   const same=q.code===c.giftCode,keys=same?[q.code]:[q.code,c.giftCode],step=same?[c.paid+c.gift]:[c.paid,c.gift];
   if(keys.some(k=>!Number.isFinite(by.get(k)?.stock)))continue;
   const cur=keys.map(k=>counts.get(k)||0),left=keys.map((k,i)=>Math.max(0,(need.get(k)?.left||0)-cur[i]));
   // Do not purchase an unrelated paid item just to obtain a gift.
   if(!left[0])continue;
   if(!allowed(q.code,same?c.average:c.price))continue;
   const max=Math.min(9999,...keys.map((k,i)=>Math.floor((stock(k)-cur[i])/step[i])),Math.max(...left.map((n,i)=>Math.ceil(n/step[i]))));
   if(max<1)continue;
   const opts=new Set([1,max]);for(let i=0;i<keys.length;i++)for(const v of [left[i]/step[i],(stock(keys[i])-cur[i])/step[i]])for(const n of [Math.floor(v)-1,Math.floor(v),Math.ceil(v),Math.ceil(v)+1])if(n>=1&&n<=max)opts.add(n);
   const before=keys.map((k,i)=>impact(k,cur[i]));
   for(const n of opts){const after=keys.map((k,i)=>impact(k,cur[i]+step[i]*n));if(after.some((a,i)=>a.covered<before[i].covered))continue;
    const covered=after.reduce((s,a,i)=>s+a.covered-before[i].covered,0),cash=round(before.reduce((s,a,i)=>s+a.cost-after[i].cost,0)-c.total*n),extra=after.reduce((s,a,i)=>s+a.extra-before[i].extra,0),matched=keys.reduce((s,k,i)=>s+Math.min(left[i],n*step[i]),0);
    if(!matched)continue;
    // When paying extra for a complete pack, require explicit opt-in unless it improves actual coverage.
    // If gift differs, extras of that code are not treated as paid product coverage.
    const sameBasket=round(keys.reduce((s,k,i)=>s+step[i]*n*price(k),0)-c.total*n);
    if(cash<0&&!covered&&!(allowExtra&&sameBasket>0))continue;
    if(cartMode&&cash<0&&cartLines.some(l=>l.combo&&l.code===q.code))continue;
    if(!covered&&cash===0&&extra<=0)continue;
    const option={q,c,n,keys,step,covered,cash,extra,matched,sameBasket};
    if(!best||covered>best.covered||(covered===best.covered&&(cash>best.cash||(cash===best.cash&&(extra>best.extra||(extra===best.extra&&sameBasket>best.sameBasket))))))best=option;
   }
  }
  if(!best)break;chosen.set(best.q.code,best);best.keys.forEach((k,i)=>counts.set(k,(counts.get(k)||0)+best.step[i]*best.n));
 }
 const lines=[...chosen.values()].map(x=>comboLine(p,x.q,x.n));
 for(const code of need.keys()){const n=normal(code);if(n&&by.has(code)){const old=cartMode?cartLines.find(l=>!l.combo&&l.code===code):null;lines.push(old?{...old,qty:n}:freshLine(p,by.get(code),n));}}
 const delivered=tally(lines),baseUnits=baseline.reduce((s,x)=>s+x.covered,0),baseCost=round(baseline.reduce((s,x)=>s+x.cost,0));
 const total=round(lines.reduce((s,l)=>s+l.qty*l.price,0)),pieces=lines.reduce((s,l)=>s+linePieces(l),0),covered=[...need].reduce((s,[k,r])=>s+Math.min(r.left,delivered.get(k)||0),0),extra=pieces-covered;
 const referenceKnown=[...delivered].every(([k])=>validPrice(price(k))),reference=referenceKnown?round([...delivered].reduce((s,[k,n])=>s+price(k)*n,0)):null;
 return {p,valid,need,candidates,chosen,lines,baseUnits,baseCost,total,pieces,covered,extra,reference,missing:[...need.values()].reduce((s,r)=>s+r.left,0)-covered};
}
// Construction uses exactly the active cart's ordinary quantities, not remaining monthly demand.
function mergeComboCart(p,existing,additions){
 const next=existing.map(l=>({...l,combo:l.combo?{...l.combo}:undefined}));
 for(const l of additions){const i=next.findIndex(x=>x.code===l.code&&!!x.combo===!!l.combo);
  if(i<0)next.push({...l,combo:l.combo?{...l.combo}:undefined});
  else if(l.combo)next[i]=comboLine(p,productBy(p,l.code),next[i].combo.n+l.combo.n);
  else next[i]={...next[i],qty:next[i].qty+l.qty};
 }
 return next.sort((a,b)=>Number(!!b.combo)-Number(!!a.combo));
}
const cartComboCount=lines=>lines.reduce((s,l)=>s+(l.combo?.n||0),0);
const cartGiftCount=lines=>lines.reduce((s,l)=>s+(l.combo?l.combo.gift*l.combo.n:0),0);
const cartPieceCount=lines=>lines.reduce((s,l)=>s+linePieces(l),0);
function cartComboProposal(p=provider(),lines=state.carts[p?.id]||[]){
 const before=lines,empty={changed:false,before,next:before,added:0,pieces:cartPieceCount(before),total:orderTotal({lines:before})};
 if(!p||!lines.length||!within(p,state.date)||lines.some(l=>stale(p,l))||stockIssue(p,lines))return empty;
 if(!lines.some(l=>!l.combo&&productBy(p,l.code)?.combo))return empty;
 const plan=comboDemandPlan(p,lines,comboExtraEnabled(p));if(!plan?.chosen.size)return empty;
 const next=mergeComboCart(p,lines.filter(l=>l.combo),plan.lines);
 // Every already-selected piece must remain covered, including gifts of pre-existing combos.
 const was=tally(before),now=tally(next);
 if([...was].some(([code,n])=>(now.get(code)||0)<n)||stockIssue(p,next)||next.some(l=>stale(p,l)))return empty;
 const added=cartComboCount(next)-cartComboCount(before);
 if(added<=0)return empty;
 return {changed:true,before,next,added,pieces:cartPieceCount(next),total:orderTotal({lines:next}),promotions:[...plan.chosen.values()]};
}
function comboConversionText(p,x){
 const old=orderTotal({lines:x.before}),delta=round(x.total-old),beforePieces=cartPieceCount(x.before);
 return 'Proveedor: '+p.name+'\\n'+x.added+' combo(s) nuevos · '+beforePieces+' → '+x.pieces+' piezas recibidas\\n'+
 'Total actual: '+money(old)+'\\nTotal con promociones: '+money(x.total)+'\\n'+(delta>0?'Inversión adicional: '+money(delta):'Ahorro: '+money(-delta))+
 '\\nSe reemplazan las piezas sueltas correspondientes, sin duplicar cantidades.';
}
function applyCartComboProposal(p,proposal,reason='Aplicar promociones al carrito'){
 if(!proposal?.changed)return false;
 if(!confirm(reason+'?\\n\\n'+comboConversionText(p,proposal)+'\\n\\nConfirma condiciones y existencias con el proveedor.'))return false;
 state.carts[p.id]=proposal.next;save();renderAll();toast(proposal.added+' combo(s) aplicados a '+p.name+'.');return true;
}
function prepareCartForExport(p){
 // The preference is an explicit request to look for promotions again, not blanket consent to spend.
 if(!comboExtraEnabled(p))return true;
 const proposal=cartComboProposal(p);
 if(!proposal.changed)return true;
 const ok=applyCartComboProposal(p,proposal,'Se encontraron promociones para tu carrito. ¿Aplicarlas antes de generar el pedido');
 if(!ok)toast('Exportación cancelada. Para conservar las partidas sueltas, desactiva la opción de mayor inversión.');
 return ok;
}
function renderComboDemand(){
 const p=provider(),a=comboDemandPlan(p),cartOpt=cartComboProposal(p);if(!a)return `<section class="mini combo-study"><h3>Resurtido con y sin combos</h3><p>Carga tu lista de resurtido para comparar promociones con las cantidades que necesitas.</p><button data-combo-plan="import">Ir a Historial de pedidos</button></section>`;
 const diff=round(a.baseCost-a.total),comparable=a.covered===a.baseUnits,comboCount=[...a.chosen.values()].reduce((s,x)=>s+x.n,0);
 const rows=a.candidates.map(({q,c})=>{const x=a.chosen.get(q.code),gift=c?`${esc(c.giftName)} · ${esc(c.giftCode)}`:'Condiciones sin reconocer',r=a.need.get(q.code),g=c&&a.need.get(c.giftCode);return `<tr><td><b>${esc(q.name)}</b><span class="code">${esc(q.code)}</span><span class="sub">Regalo: ${gift}</span></td><td>${r?.left||0}${c&&c.giftCode!==q.code?` + ${g?.left||0} del regalo`:''}</td><td>${c?`<b>${c.paid} + ${c.gift} gratis</b><span class="sub">${money(c.total)} / combo</span>`:esc(q.combo)}</td><td><span class="sub">Sin combo: <b>${money(pricing(p,q).price)}</b></span>${c?`<strong class="combo-green">${money(c.average)}</strong><span class="sub">Con combo</span>${c.price!==pricing(p,q).price?`<span class="sub">Pagada: ${money(c.price)}</span>`:''}`:'—'}</td><td>${x?`<b>${x.n} combo(s)</b><span class="sub">${x.n*c.paid} pagadas + ${x.n*c.gift} gratis</span>`:'No seleccionado'}</td><td>${x?`<span class="tag ${x.cash>=0?'low':'mid'}">${x.cash>=0?'Ahorro ':'Adicional '}${money(Math.abs(x.cash))}</span>${x.extra?`<span class="sub">${x.extra} pzs extra</span>`:''}`:!c?'Revisar condiciones':!a.valid?'Lista fuera de fecha':!r?.left?'Solo se necesita el regalo': 'No mejora el pedido o falta existencia'}</td></tr>`;}).join('');
 return `<section class="mini combo-study"><div class="section-heading"><div><h3>Resurtido con y sin combos · ${esc(p.name)}</h3><p>Simulación de tu lista pendiente para ${esc(state.date)}. Compara contra el precio individual vigente del mismo proveedor.</p></div></div>
 <div class="metrics combo-study-metrics">${metric('Sin combos',money(a.baseCost),a.baseUnits+' piezas de tu lista')}${metric('Con combos',money(a.total),a.covered+' solicitadas + '+a.extra+' adicionales')}${metric(comparable?(diff>=0?'Ahorro en inversión':'Inversión adicional'):'Diferencia de inversión',money(comparable?Math.abs(diff):diff),comparable&&a.baseCost?((Math.abs(diff)/a.baseCost)*100).toFixed(2)+'% '+(diff>=0?'menos':'más'):'Abasto distinto: '+a.baseUnits+' → '+a.covered)}${metric('Ahorro por mismas piezas',a.reference===null?'Sin dato':money(a.reference-a.total),a.reference===null?'Falta precio individual de regalo':'Valor individual de '+a.pieces+' pzs: '+money(a.reference))}</div>
 <div class="need-summary"><div><strong>${comboCount} combos recomendados · ${a.chosen.size} promociones · ${a.missing} pzs pendientes sin cubrir</strong><p>Los regalos del mismo código cubren la cantidad solicitada; otros códigos se contabilizan por separado. Las piezas sobrantes se muestran como extras.</p><label class="need-check"><input id="comboAllowExtra" type="checkbox" ${comboExtraEnabled(p)?'checked':''}> Permitir mayor inversión si el combo reduce el costo de las piezas recibidas</label><p class="fine">La preferencia se conserva por proveedor. También revisa las piezas ya agregadas al carrito antes de exportar.</p></div><div class="buy-actions"><button data-combo-plan="only" ${comboCount||cartOpt.changed?'':'disabled'}>Agregar solo combos</button><button class="primary" data-combo-plan="all" ${(a.lines.length&&a.valid)||cartOpt.changed?'':'disabled'}>Agregar resurtido optimizado</button></div></div>
 ${cartOpt.changed?`<div class="notice cart-combo-proposal"><strong>${cartOpt.added} combo(s) disponibles para las piezas que ya están en tu carrito</strong><p>${money(orderTotal({lines:cartOpt.before}))} → ${money(cartOpt.total)} · ${cartPieceCount(cartOpt.before)} → ${cartOpt.pieces} piezas. No se duplican las cantidades normales.</p><button class="primary" data-combo-plan="cart">Aplicar combos al carrito actual</button></div>`:''}
 ${!a.valid?'<p class="notice">Selecciona una fecha dentro de la lista vigente para simular y agregar promociones.</p>':''}
 <div class="tablewrap combo-study-table"><table><thead><tr><th>Producto / regalo</th><th>Pendientes</th><th>Promoción</th><th>Promedio / pza</th><th>Propuesta</th><th>Diferencia de inversión</th></tr></thead><tbody>${rows||'<tr><td colspan="6" class="empty">No hay promociones relacionadas con las piezas pendientes de tu lista.</td></tr>'}</tbody></table></div>
 <p class="fine">Solo se utilizan existencias informadas de piezas pagadas y regalos. Combos al precio I, sin acumular ofertas; los productos sueltos conservan el precio de la fecha. La propuesta prioriza cubrir la lista y luego reducir inversión; las promociones compartidas se evalúan sin duplicar stock, no se garantiza el óptimo global. Si el regalo es diferente, el costo promedio combina ambos códigos. Confirma vigencia, disponibilidad y condiciones con el proveedor.</p></section>`;
}
const previousAnalysis=renderAnalysis;
renderAnalysis=function(){previousAnalysis();const el=$('analysis');el.insertAdjacentHTML('afterbegin',renderComboDemand());};
const previousAnalysisClick=$('analysis').onclick;
$('analysis').onclick=function(e){
 const b=e.target.closest('[data-combo-plan]');if(!b)return previousAnalysisClick(e);
 const action=b.dataset.comboPlan;if(action==='import')return goToHistory();
 const p=provider(),existing=state.carts[p.id]||[];
 if(action==='cart'){const proposal=cartComboProposal(p,existing);if(!proposal.changed)return toast('No hay promociones aplicables al carrito.');return applyCartComboProposal(p,proposal);}
 const a=comboDemandPlan(p);if(!a?.valid)return toast('Carga una lista vigente.');
 if(existing.some(l=>stale(p,l)))return toast('Actualiza los precios del carrito antes de agregar el resurtido.');
 const additions=action==='only'?a.lines.filter(l=>l.combo):a.lines;
 let next=mergeComboCart(p,existing,additions);const proposal=cartComboProposal(p,next);if(proposal.changed)next=proposal.next;
 if(!additions.length&&!proposal.changed)return toast('No hay piezas o promociones nuevas para agregar.');
 const issue=stockIssue(p,next);if(issue)return toast('Existencia insuficiente: '+issue);
 const before=orderTotal({lines:existing}),total=orderTotal({lines:next}),added=cartComboCount(next)-cartComboCount(existing);
 if(!confirm('Actualizar carrito de '+p.name+'?\\n'+added+' combo(s) nuevos · '+cartComboCount(next)+' combo(s) en el pedido.\\n'+cartPieceCount(existing)+' → '+cartPieceCount(next)+' piezas recibidas.\\nTotal actual: '+money(before)+'\\nNuevo total: '+money(total)+'\\nSe conservan las piezas seleccionadas y se reemplazan las sueltas que se cubren con promociones.'))return;
 state.carts[p.id]=next;save();renderAll();toast('Resurtido agregado: '+added+' combo(s) nuevos en '+p.name+'.');
};
$('analysis').addEventListener('change',e=>{if(e.target.id==='comboAllowExtra'){setComboExtra(provider(),e.target.checked);renderAll();}});
// Cart controls are visible in Shopping and use the same supplier-specific setting.
const previousComboRenderCart=renderCart;
renderCart=function(){
 previousComboRenderCart();
 const p=provider();if(!p)return;const lines=cart(),proposal=cartComboProposal(p,lines);
 $('cartComboExtra').checked=comboExtraEnabled(p);
 $('cartComboCount').textContent=cartComboCount(lines)+' combo(s) en el carrito · '+cartGiftCount(lines)+' pzs gratis';
 $('cartComboApply').disabled=!proposal.changed;
 $('cartComboHint').textContent=proposal.changed?proposal.added+' combo(s) disponibles · total con promociones '+money(proposal.total)+' · '+proposal.pieces+' pzs.':comboExtraEnabled(p)?'Se revisarán las promociones antes de exportar.':'Activa la opción si aceptas evaluar combos que requieran comprar piezas adicionales.';
};
$('cartComboExtra').onchange=()=>{setComboExtra(provider(),$('cartComboExtra').checked);renderAll();};
$('cartComboApply').onclick=()=>{const p=provider(),proposal=cartComboProposal(p);if(!proposal.changed)return toast('No hay combos nuevos aplicables.');applyCartComboProposal(p,proposal);};
renderAll();
