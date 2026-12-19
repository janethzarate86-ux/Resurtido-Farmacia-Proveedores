'use strict';
// Module: purchasing requirements from the pharmacy, exact barcode matching.
let needScope='all',needFilter='all',needSearch='',needLoss=false;
const needHeader=s=>norm(s).replace(/\s+/g,' ');
const needNumber=v=>numeric(v);
function readNeeds(sheets){
 const aliases={code:['codigo','codigo de barras','ean','sku'],name:['producto','nombre','descripcion'],qty:['pedido sugerido','cantidad sugerida','cantidad a pedir','cantidad resurtido','cantidad'],stock:['existencia','existencia actual','stock'],minimum:['minimo','stock minimo'],cost:['costo','costo actual','costo unitario'],sale:['precio venta','precio de venta'],coverage:['cobertura dias','dias de cobertura'],ordered:['en orden'],supplier:['proveedor'],department:['departamento']};
 for(const sh of sheets){for(let i=0;i<Math.min(100,sh.rows.length);i++){
  const cols=Object.entries(sh.rows[i].cells),map={};for(const [f,names] of Object.entries(aliases))map[f]=cols.find(([k,v])=>names.includes(needHeader(v)))?.[0];
  if(!map.code||!map.name||!map.qty)continue;
  const entries=[],seen=new Set();let omitted=0;const duplicates=[];
  for(const r of sh.rows.slice(i+1)){const c=r.cells,code=clean(c[map.code]),name=clean(c[map.name]),qty=needNumber(c[map.qty]);if(!code&&!name)continue;if(!code||!Number.isSafeInteger(qty)||qty<=0){omitted++;continue;}if(seen.has(code)){duplicates.push(code);continue;}seen.add(code);const x={code,name:name||'Producto sin nombre en reporte',qty};for(const f of ['stock','minimum','cost','sale','coverage','ordered'])x[f]=needNumber(c[map[f]]);for(const f of ['supplier','department'])x[f]=clean(c[map[f]]);entries.push(x);}
  if(duplicates.length)throw Error('Códigos repetidos en la lista: '+duplicates.slice(0,5).join(', ')+'. Consolida las cantidades antes de importar.');
  if(entries.length)return {entries,omitted,sheet:sh.name};
 }}throw Error('No encontré columnas Código, Producto y Pedido sugerido con cantidades enteras positivas.');
}
function tally(lines){const m=new Map();for(const l of lines){m.set(l.code,(m.get(l.code)||0)+l.qty);if(l.combo){const c=l.combo;m.set(c.giftCode,(m.get(c.giftCode)||0)+c.gift*c.n)}}return m;}
// Reuse indexed catalogues across the current plan and the seven-day simulation.
function makeNeedContext(){
 const d=state.demand;
 return {
  providers:state.providers.map(p=>({p,by:new Map(p.products.filter(q=>!q.webUnverified).map(q=>[q.code,q])),used:tally(state.carts[p.id]||[])})),
  pending:tally(Object.values(state.carts).flat()),
  sent:tally(state.history.filter(o=>o.demandId===d?.id).flatMap(historyLines))
 };
}
function needPlan(date=state.date,context=makeNeedContext()){
 const d=state.demand;if(!d?.entries?.length)return [];
 const {providers,pending,sent}=context;
 return d.entries.map(r=>{
  const inCart=pending.get(r.code)||0,done=sent.get(r.code)||0,remaining=Math.max(0,r.qty-inCart-done);
  const offers=providers.flatMap(({p,by,used})=>{const q=by.get(r.code);if(!q)return [];const price=pricing(p,q,date).price,available=q.stock==null?null:Math.max(0,Math.floor(q.stock)-(used.get(q.code)||0));return [{p,q,price,available,loss:r.sale!==null&&r.sale>0&&price>=r.sale,dated:within(p,date)}]});
  offers.sort((a,b)=>a.price-b.price||b.available-a.available||a.p.name.localeCompare(b.p.name));
  const scope=offers.filter(o=>needScope==='all'||o.p.id===needScope),usable=scope.filter(o=>o.available>0&&(needLoss||!o.loss)&&o.dated);
  let rest=remaining;const allocation=[];for(const o of usable){const qty=Math.min(rest,o.available);if(qty>0){allocation.push({...o,qty});rest-=qty;}if(!rest)break;}
  const units=remaining-rest,total=round(allocation.reduce((s,o)=>s+o.price*o.qty,0));
  let status=remaining===0?'covered':units===remaining?'full':units>0?'partial':!scope.length?'missing':scope.some(o=>o.available>0&&!o.dated)?'dated':scope.some(o=>o.available>0&&o.loss)?'loss':scope.some(o=>o.available===null)?'unknown':'empty';
  return {r,inCart,done,remaining,offers,scope,allocation,units,total,rest,status};
 }).sort((a,b)=>(a.r.stock===0?0:1)-(b.r.stock===0?0:1)||(a.r.coverage??Infinity)-(b.r.coverage??Infinity)||b.remaining-a.remaining||a.r.name.localeCompare(b.r.name,'es'));
}
const needLabels={covered:'Ya preparado / pedido',full:'Abasto completo',partial:'Abasto parcial',missing:'Sin coincidencia',dated:'Lista fuera de fecha',loss:'Sin ganancia',unknown:'Existencia sin informar',empty:'Sin existencia disponible'};
function filteredNeeds(plan){return plan.filter(x=>(needFilter==='list'||x.units>0)&&(!needSearch||norm(x.r.name+' '+x.r.code).includes(norm(needSearch)))&&(needFilter==='list'||needFilter==='all'||(needFilter==='urgent'?x.r.stock===0:x.status===needFilter)));}
let needEditContext=null;
const sumNeeds=(a,k)=>a.reduce((s,x)=>s+x[k],0);
function needOverview(plan,context){
 const d=state.demand,visible=filteredNeeds(plan),total=round(sumNeeds(plan,'total')),base=plan.reduce((s,x)=>s+(x.r.cost>0?x.r.cost*x.units:0),0),comp=plan.reduce((s,x)=>s+(x.r.cost>0?x.total:0),0),byProvider=new Map();
 for(const x of visible)for(const o of x.allocation){let a=byProvider.get(o.p.id)||{p:o.p,n:0,cost:0};a.n+=o.qty;a.cost+=o.qty*o.price;byProvider.set(o.p.id,a);}
 const cartLinks=state.providers.filter(p=>state.carts[p.id]?.length).map(p=>`<button data-need-open="${esc(p.id)}">${esc(p.name)} · ${state.carts[p.id].reduce((s,l)=>s+linePieces(l),0)} pzs →</button>`).join(' ');
 const dayOptions=[];
 if(state.providers.length&&plan.some(x=>x.remaining))for(let i=0;i<7;i++){
  const date=new Date(state.date+'T12:00:00');date.setDate(date.getDate()+i);const iso=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`,a=i===0?plan:needPlan(iso,context);
  dayOptions.push({date:iso,units:sumNeeds(a,'units'),total:round(sumNeeds(a,'total'))});
 }
 const best=dayOptions.sort((a,b)=>b.units-a.units||a.total-b.total||a.date.localeCompare(b.date))[0],pending=sumNeeds(plan,'remaining'),units=sumNeeds(plan,'units'),rest=sumNeeds(plan,'rest'),visibleUnits=sumNeeds(visible,'units');
 return `<div class="metrics need-metrics">
  ${metric('Piezas pendientes',pending,'Descuenta carritos y pedidos')}
  ${metric('Piezas surtibles',units,plan.filter(x=>x.units>0).length+' productos con abasto')}
  ${metric('Piezas faltantes',rest,'Sin abasto elegible')}
  ${metric('Inversión propuesta',money(total),'Diferencia vs costo: '+money(base-comp))}
 </div>
 <div class="need-summary"><div><strong>Distribución de compra <span class="need-date-stamp">${esc(state.date)}</span></strong><div class="need-distribution">${[...byProvider.values()].map(a=>`<span class="need-chip"><b>${esc(a.p.name)}</b> · ${a.n} pzs · ${money(a.cost)} <button data-need-open="${esc(a.p.id)}">Carrito →</button></span>`).join('')||'<span class="muted">Sin asignaciones posibles.</span>'}</div></div><button class="primary" data-need-action="addVisible" ${visibleUnits?'':'disabled'}>＋ Agregar ${visibleUnits} pzs visibles</button></div>
 ${cartLinks? `<div class="need-cartlinks"><strong>Carritos en preparación</strong><div>${cartLinks}</div></div>`:''}
 ${best?.units?`<div class="need-day"><div><span class="sub">Mejor fecha de compra · Próximos 7 días</span><b>${esc(dayOf(best.date))} ${esc(best.date)}</b> · ${best.units} pzs · ${money(best.total)}</div>${best.date!==state.date?`<button data-need-date="${esc(best.date)}">Usar fecha</button>`:''}</div>`:''}
 `;
}
function needMeta(d){
 const total=d.entries.reduce((s,r)=>s+r.qty,0),original=d.entries.reduce((s,r)=>s+(r.originalQty??r.qty),0);
 return `${esc(d.source)} · ${esc(d.sheet)} · ${d.entries.length} productos · <b>${total} pzs solicitadas</b>${original!==total?' · Original: '+original+' pzs':''}`;
}
function needProduct(x){
 const r=x.r;
 return `<div class="need-product-name">${esc(r.name)}</div><span class="code">${esc(r.code)}</span>
 <div class="need-product-meta"><span>Exist. farmacia: <b>${r.stock??'—'}</b></span><span>Costo actual: <b>${r.cost>0?money(r.cost):'—'}</b></span><span>Venta: <b>${r.sale>0?money(r.sale):'—'}</b></span></div>
 ${r.stock===0?'<span class="tag high">Agotado en farmacia</span>':''}${r.ordered>0?`<span class="sub">En orden original: ${r.ordered}</span>`:''}`;
}
function needQtyMeta(x){
 return `${x.r.originalQty!==undefined&&x.r.originalQty!==x.r.qty?`<span class="sub">Sugerida: ${x.r.originalQty}</span>`:''}<span class="sub">Pendientes: <b>${x.remaining}</b> · Carrito: ${x.inCart}${x.done?' · Pedido: '+x.done:''}</span>${x.inCart+x.done>x.r.qty?'<span class="tag mid">Ya preparado supera solicitud</span>':''}`;
}
function needProviderCell(x){
 const eligibleQuotes=x.scope.filter(o=>o.available>0&&o.dated&&(needLoss||!o.loss));
 return `${x.allocation.map(o=>`<div class="need-offer"><div class="need-offer-main"><b>${esc(o.p.name)}</b><span>${o.qty} pzs × <b>${money(o.price)}</b></span></div><span class="sub">Disp. ${o.available} · ${esc(pricing(o.p,o.q).label)}</span></div>`).join('')||'<span class="sub">Sin asignación pendiente</span>'}
 <span class="tag ${x.status==='full'||x.status==='covered'?'low':x.status==='partial'?'mid':'high'}">${x.r.qty===0?'Solicitud en cero':needLabels[x.status]}</span>${x.rest?` <span class="sub">Faltan ${x.rest} pzs</span>`:''}
 ${eligibleQuotes.length?`<details><summary>Comparar ${eligibleQuotes.length} cotización(es)</summary>${eligibleQuotes.map(o=>`<div class="need-quote">${esc(o.p.name)} · <b>${money(o.price)}</b> · Disp. ${o.available??'sin dato'}${o.loss?' · Sin ganancia':''}</div>`).join('')}</details>`:''}`;
}
function needTotalCell(x){
 const r=x.r,profit=r.sale>0?round(r.sale*x.units-x.total):null,avg=x.units?x.total/x.units:0;
 return x.units?`<strong class="need-total">${money(x.total)}</strong><span class="sub">Ganancia estimada</span><b class="need-profit ${profit===null?'':profit<0?'negative':'positive'}">${profit===null?'—':money(profit)}</b>
 ${profit!==null&&r.sale>0?`<span class="sub">${(100*profit/(r.sale*x.units)).toFixed(1)}% margen bruto</span>`:''}
 ${r.cost>0?`<span class="tag ${avg<r.cost?'low':avg>r.cost?'high':'mid'}">${avg<r.cost?'Ahorro ':avg>r.cost?'Sube ':'Igual '}${money(Math.abs(avg-r.cost))}/pz</span>`:''}`:'<span class="need-total muted">—</span>';
}
function needRow(x){
 const r=x.r;
 return `<tr data-need-row="${esc(r.code)}"><td class="need-product-cell">${needProduct(x)}</td><td class="need-quantity-cell"><input type="number" min="0" max="999999" step="1" inputmode="numeric" class="need-qty-input" aria-label="Cantidad solicitada de ${esc(r.name)}" data-need-qty="${esc(r.code)}" value="${r.qty}"><button class="primary need-add-btn" data-need-add="${esc(r.code)}" ${x.units?'':'disabled'}>${x.units?'＋ Agregar '+x.units+' pzs':'＋ Agregar'}</button><div class="need-qty-meta">${needQtyMeta(x)}</div></td><td class="need-provider-cell">${needProviderCell(x)}</td><td class="need-total-cell">${needTotalCell(x)}</td></tr>`;
}
function renderNeeds(){
 const el=$('needs'),d=state.demand;
 if(!d?.entries?.length){el.innerHTML='<div class="section-heading"><div><h2>Mi lista de resurtido</h2><p>Importa el reporte de abastecimiento de Macroxel para encontrar coincidencias por código.</p></div><button class="primary" data-need-action="history">Ir a Historial de pedidos</button></div><p class="empty">Sin lista de resurtido. No se incluyen datos de ejemplo.</p>';return;}
 if(needScope!=='all'&&!state.providers.some(p=>p.id===needScope))needScope='all';
 const context=makeNeedContext(),plan=needPlan(state.date,context),visible=filteredNeeds(plan);needEditContext=context;
 el.innerHTML=`<div class="section-heading need-heading"><div><h2>Mi lista de resurtido · Abasto y rentabilidad</h2><p id="needMeta">${needMeta(d)}</p></div><div class="buy-actions"><button data-need-action="history">Administrar cargas</button><button class="danger" data-need-action="clear">Quitar lista</button></div></div>
 <div class="need-controls"><label>Proveedor a evaluar<select id="needScope"><option value="all">Todos · mejor precio y abasto</option>${state.providers.map(p=>`<option value="${esc(p.id)}" ${needScope===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><label>Buscar producto<input id="needSearch" placeholder="Nombre o código" value="${esc(needSearch)}"></label><label>Mostrar<select id="needFilter">${[['all','Todos con abasto'],['list','Toda mi lista (incl. faltantes)'],['full','Abasto completo'],['partial','Abasto parcial'],['urgent','Agotados en farmacia con abasto']].map(([v,t])=>`<option value="${v}" ${needFilter===v?'selected':''}>${t}</option>`).join('')}</select></label><label class="need-check"><input id="needLoss" type="checkbox" ${needLoss?'checked':''}> Permitir costo igual o mayor a venta</label></div>
 ${!state.providers.length?'<div class="notice">Carga uno o más catálogos de proveedores para evaluar el abasto. <button data-need-action="history">Ir a Historial de pedidos</button></div>':''}
 <div id="needOverview">${needOverview(plan,context)}</div>
 <div class="need-table-heading"><div><h3>Productos de mi lista</h3><span class="muted" id="needStatus">${visible.length} de ${plan.length} productos · Edita la cantidad solicitada en cada fila.</span></div><button class="linklike" data-need-action="missing">Ver no encontrados →</button></div>
 <div class="tablewrap need-table"><table><colgroup><col class="need-col-product"><col class="need-col-quantity"><col class="need-col-provider"><col class="need-col-total"></colgroup><thead><tr><th>Mi lista de resurtido</th><th>Cantidad solicitada</th><th>Proveedor(es) / abasto</th><th>Total / Ganancia</th></tr></thead><tbody>${visible.map(needRow).join('')||'<tr><td colspan="4" class="empty">No hay productos para esta selección. Para consultar o editar otros códigos, elige Toda mi lista.</td></tr>'}</tbody></table></div>
 <details class="need-methodology"><summary>Cómo se calcula el abasto y la ganancia</summary><p>La solicitud editable es la cantidad total deseada; se descuentan piezas ya agregadas al carrito y pedidos de esta lista. Se asigna primero al menor costo elegible por código exacto, luego a otros proveedores con disponibilidad informada. Las listas vencidas, las cantidades sin confirmar y las compras sin ganancia se excluyen salvo la opción permitida. La ganancia es bruta estimada, sin gastos ni impuestos adicionales; el costo del Excel es histórico. La simulación de fechas no reserva existencias. La columna En orden original no se vuelve a restar.</p></details>`;
}
// Change only the edited row and overview; keep focus and the add button in place.
function setNeedQuantity(code,value){
 const r=state.demand?.entries?.find(e=>e.code===code);
 if(!r||String(value).trim()==='')return false;
 const qty=Number(value);
 if(!Number.isSafeInteger(qty)||qty<0||qty>999999)return false;
 if(qty===r.qty)return true;
 const previous=r.qty,original=r.originalQty;
 if(original===undefined)r.originalQty=previous;
 r.qty=qty;
 if(!save()){r.qty=previous;if(original===undefined)delete r.originalQty;else r.originalQty=original;return false;}
 return true;
}
function refreshEditedNeed(input){
 const context=needEditContext||makeNeedContext(),plan=needPlan(state.date,context),x=plan.find(a=>a.r.code===input.dataset.needQty),tr=input.closest('tr');
 if(!x||!tr)return;
 const btn=tr.querySelector('.need-add-btn');
 btn.disabled=!x.units;btn.textContent=x.units?'＋ Agregar '+x.units+' pzs':'＋ Agregar';
 tr.querySelector('.need-qty-meta').innerHTML=needQtyMeta(x);
 tr.querySelector('.need-provider-cell').innerHTML=needProviderCell(x);
 tr.querySelector('.need-total-cell').innerHTML=needTotalCell(x);
 $('needOverview').innerHTML=needOverview(plan,context);
 $('needMeta').innerHTML=needMeta(state.demand);
 const shown=$('needs').querySelectorAll('[data-need-row]').length;
 $('needStatus').textContent=shown+' de '+plan.length+' productos · Cantidad actualizada.';
}
function editNeedInput(input,final=false){
 const code=input.dataset.needQty;
 const current=state.demand?.entries?.find(e=>e.code===code);
 if(final&&current&&String(input.value).trim()!==''&&Number(input.value)===current.qty&&input.getAttribute('aria-invalid')!=='true')return;
 if(!setNeedQuantity(code,input.value)){
  input.setAttribute('aria-invalid','true');
  input.closest('tr').querySelector('.need-add-btn').disabled=true;
  if(final){const r=state.demand?.entries?.find(e=>e.code===code);if(r)input.value=r.qty;toast('Ingresa una cantidad entera de 0 a 999999.');input.removeAttribute('aria-invalid');refreshEditedNeed(input);}
  return;
 }
 input.removeAttribute('aria-invalid');refreshEditedNeed(input);
}
function applyNeeds(rows){
 const proposed=new Map(),added=[];for(const x of rows)for(const o of x.allocation){const a=proposed.get(o.p.id)||[...(state.carts[o.p.id]||[])];const i=a.findIndex(l=>l.code===o.q.code&&!l.combo);if(i>=0){if(stale(o.p,a[i])){toast('Actualiza el carrito de '+o.p.name+' antes de agregar '+o.q.code);return;}a[i]={...a[i],qty:a[i].qty+o.qty};}else a.push(freshLine(o.p,o.q,o.qty));proposed.set(o.p.id,a);added.push(o.qty);}
 for(const [id,a] of proposed){const p=state.providers.find(p=>p.id===id),issue=stockIssue(p,a);if(issue){toast('No se agregó: '+issue);return;}}
 if(!added.length)return toast('No hay piezas disponibles para agregar.');
 const converted=[];for(const [id,a] of proposed){const p=state.providers.find(x=>x.id===id);if(!comboExtraEnabled(p))continue;const proposal=cartComboProposal(p,a);if(proposal.changed){converted.push(comboConversionText(p,proposal));proposed.set(id,proposal.next);}}
 if(converted.length&&!confirm('Aplicar promociones al resurtido?\\n\\n'+converted.join('\\n\\n')+'\\n\\nSi cancelas, no se agregarán las partidas.'))return;
 for(const [id,a] of proposed)state.carts[id]=a;save();renderAll();toast(added.reduce((s,n)=>s+n,0)+' piezas agregadas a '+proposed.size+' carrito(s). Consulta los pedidos en Carrito de compras.');
}
const needFile=document.createElement('input');needFile.type='file';needFile.accept='.xlsx';needFile.hidden=true;document.body.append(needFile);
function openNeedImport(){needFile.value='';needFile.click()}
$('needImportBtn').onclick=openNeedImport;
needFile.onchange=async()=>{const f=needFile.files[0];if(!f)return;try{if(f.size>30e6)throw Error('El límite es 30 MB.');const r=readNeeds(await readWorkbook(f));const summary=`${r.entries.length} productos · ${r.entries.reduce((s,x)=>s+x.qty,0)} piezas. ${r.omitted} filas omitidas.\n${state.demand?'Se reemplazará la lista actual; los carritos existentes se conservan. Los pedidos de la lista anterior no se descontarán de la nueva.\n':''}¿Importar esta lista?`;if(!confirm(summary))return;state.demand={id:'d-'+Date.now(),source:f.name,sheet:r.sheet,entries:r.entries};needScope='all';needFilter='all';needSearch='';tab='needs';save();renderAll();toast('Lista de resurtido importada.')}catch(e){toast('No se pudo importar: '+e.message)}};
$('needs').onclick=e=>{const b=e.target.closest('button');if(!b)return;const action=b.dataset.needAction;if(action==='history')return goToHistory();if(action==='missing')return openMissingDialog();if(action==='clear'){if(confirm('¿Quitar la lista de resurtido? No se borrarán los carritos ni el historial.')){delete state.demand;save();renderAll();}return;}if(b.dataset.needDate){state.date=b.dataset.needDate;save();renderAll();return;}if(b.dataset.needOpen){state.active=b.dataset.needOpen;catalogScope='';page=0;tab='shopping';save();renderAll();return;}if(action==='addVisible'){const rows=filteredNeeds(needPlan());if(confirm('Agregar '+rows.reduce((s,x)=>s+x.units,0)+' piezas a los carritos recomendados?'))applyNeeds(rows);return;}if(b.dataset.needAdd)applyNeeds(needPlan().filter(x=>x.r.code===b.dataset.needAdd&&x.units>0));};
$('needs').onchange=e=>{const t=e.target;if(t.dataset.needQty!==undefined)return editNeedInput(t,true);if(t.id==='needScope')needScope=t.value;else if(t.id==='needFilter')needFilter=t.value;else if(t.id==='needLoss')needLoss=t.checked;else return;renderNeeds()};
$('needs').oninput=e=>{if(e.target.dataset.needQty!==undefined)return editNeedInput(e.target);if(e.target.id!=='needSearch')return;needSearch=e.target.value;const pos=e.target.selectionStart;renderNeeds();$('needSearch').focus();$('needSearch').setSelectionRange(pos,pos);};
$('needs').addEventListener('focusout',e=>{if(e.target.dataset.needQty!==undefined&&e.target.getAttribute('aria-invalid')==='true')editNeedInput(e.target,true);});
const previousRenderAll=renderAll;
renderAll=function(){const p=provider(),has=!!catalogProviders().length;if(!has&&!['needs','history','shopping'].includes(tab))tab=state.demand?.entries?.length?'needs':'history';if(has&&!p&&tab==='analysis')tab='compare';previousRenderAll();$('tabs').hidden=false;for(const b of document.querySelectorAll('#tabs button')){b.disabled=(!has&&!['needs','history','shopping'].includes(b.dataset.tab))||(!p&&b.dataset.tab==='analysis');b.classList.toggle('active',b.dataset.tab===tab)}$('needs').hidden=tab!=='needs';$('mainWorkspace').hidden=tab==='needs'||(!has&&!['history','shopping'].includes(tab));$('emptyStart').hidden=has||['needs','history','shopping'].includes(tab);$('metrics').hidden=!has||['needs','shopping'].includes(tab);if(tab==='needs')renderNeeds();};
renderAll();

// Independent report: exact barcode match, current supplier catalogues only.
const MISSING_PAGE_SIZE=60;
let missingSnapshot=null,missingPageIndex=0,missingFiltered=null;
function buildMissingSnapshot(){
 const providers=state.providers.filter(p=>!p.historical&&p.products.length>0);
 const providerIds=new Set(providers.map(p=>p.id));
 const report=missingReport(),rows=report.rows.filter(r=>providerIds.has(r.providerId));
 const byCode=new Map();
 for(const r of rows){
  let a=byCode.get(r.code);if(!a){a=[];byCode.set(r.code,a)}a.push(r);
 }
 const global=[];
 if(providers.length)for(const a of byCode.values()){
  if(new Set(a.map(r=>r.providerId)).size!==providers.length)continue;
  const zero=a.some(r=>r.reason==='Sin existencia (0)'),absent=a.some(r=>r.reason!=='Sin existencia (0)');
  global.push({...a[0],provider:'Todos los proveedores',providerId:'',reason:zero&&absent?'Sin coincidencia o existencia cero en todos los catálogos':zero?'Existencia cero en todos los catálogos':'Sin código coincidente en ningún catálogo'});
 }
 global.sort((a,b)=>a.name.localeCompare(b.name,'es')||a.code.localeCompare(b.code));
 return {source:report.source,rows,global,providers,loaded:!!state.demand?.entries?.length};
}
function renderMissingDialog(){
 const snapshot=missingSnapshot;if(!snapshot)return;
 const scope=$('missingScope').value,query=$('missingSearch').value,filter=norm(query);
 const selection=scope==='global'?snapshot.global:scope==='all'?snapshot.rows:snapshot.rows.filter(r=>r.providerId===scope);
 const rows=selection.filter(r=>!filter||norm(r.code+' '+r.name+' '+r.provider+' '+r.reason).includes(filter));
 const scopeLabel=$('missingScope').selectedOptions[0]?.textContent||'';
 missingFiltered={source:snapshot.source,scope:scopeLabel+(filter?' | Búsqueda: '+query:''),rows};
 const totalPages=Math.max(1,Math.ceil(rows.length/MISSING_PAGE_SIZE));
 missingPageIndex=Math.max(0,Math.min(missingPageIndex,totalPages-1));
 const pageRows=rows.slice(missingPageIndex*MISSING_PAGE_SIZE,(missingPageIndex+1)*MISSING_PAGE_SIZE);
 const hasData=snapshot.loaded&&snapshot.providers.length>0;
 $('missingCount').textContent=!snapshot.loaded?'Carga primero tu lista de resurtido.':!snapshot.providers.length?'Carga al menos un catálogo de proveedor para poder verificar coincidencias.':rows.length.toLocaleString('es-MX')+' registros · '+new Set(rows.map(r=>r.code)).size.toLocaleString('es-MX')+' productos distintos';
 $('missingRows').innerHTML=pageRows.map(r=>`<tr><td>${esc(r.provider)}</td><td><span class="product">${esc(r.name)}</span><span class="code">${esc(r.code)}</span></td><td class="num">${r.requested}</td><td class="num">${r.pending}</td><td>${esc(r.reason)}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">No hay resultados para esta consulta.</td></tr>';
 $('missingPrev').disabled=missingPageIndex===0;
 $('missingNext').disabled=missingPageIndex>=totalPages-1;
 $('missingPage').textContent='Página '+(missingPageIndex+1)+' de '+totalPages;
 $('missingDownload').disabled=!hasData||!rows.length;$('missingShare').disabled=!hasData||!rows.length;
}
function openMissingDialog(){
 missingSnapshot=buildMissingSnapshot();missingPageIndex=0;
 $('missingSource').textContent=missingSnapshot.loaded?'Lista: '+missingSnapshot.source+' · '+missingSnapshot.providers.length+' catálogos de proveedores':'Sin lista de resurtido cargada';
 $('missingInfo').textContent='Se comparan códigos exactos. Incluye artículos que no aparecen o tienen existencia cero. La existencia no informada no equivale a cero. Pendientes descuenta carritos y pedidos de esta lista.';
 $('missingScope').innerHTML='<option value="global">En ningún proveedor (sin coincidencia o existencia cero)</option><option value="all">Todos los faltantes, por proveedor</option>'+missingSnapshot.providers.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
 $('missingSearch').value='';renderMissingDialog();$('missingDialog').showModal();
}
$('missingBtn').onclick=openMissingDialog;
$('missingClose').onclick=()=>$('missingDialog').close();
for(const [id,event] of [['missingScope','change'],['missingSearch','input']])$(id).addEventListener(event,()=>{missingPageIndex=0;renderMissingDialog()});
$('missingPrev').onclick=()=>{missingPageIndex--;renderMissingDialog();$('missingRows').closest('.tablewrap').scrollTop=0};
$('missingNext').onclick=()=>{missingPageIndex++;renderMissingDialog();$('missingRows').closest('.tablewrap').scrollTop=0};
function missingDocument(){
 if(!missingFiltered?.rows.length)return null;
 const date=localDate();
 return {blob:makeMissingPDF(missingFiltered,date),name:'Productos_no_encontrados_'+date+'.pdf'};
}
$('missingDownload').onclick=()=>{
 try{const file=missingDocument();if(file)download(file.blob,file.name);}
 catch(e){$('missingCount').textContent='No se pudo generar el PDF: '+e.message;}
};
$('missingShare').onclick=async()=>{
 let file;
 try{
  file=missingDocument();if(!file)return;
  if(typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&typeof File==='function'){
   const share={files:[new File([file.blob],file.name,{type:'application/pdf'})]};
   if(navigator.canShare(share)){await navigator.share(share);return;}
  }
  download(file.blob,file.name);
 }catch(e){
  if(e.name==='AbortError')return;
  if(file){download(file.blob,file.name);return;}
  $('missingCount').textContent='No se pudo generar el PDF: '+e.message;
 }
};
$('missingDialog').addEventListener('close',()=>{missingSnapshot=null;missingFiltered=null});
