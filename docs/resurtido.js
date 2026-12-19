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
function needPlan(date=state.date){
 const d=state.demand;if(!d?.entries?.length)return [];
 const providers=state.providers.map(p=>({p,by:new Map(p.products.map(q=>[q.code,q])),used:tally(state.carts[p.id]||[])}));
 const pending=tally(Object.values(state.carts).flat()),sent=tally(state.history.filter(o=>o.demandId===d.id).flatMap(historyLines));
 return d.entries.map(r=>{
  const inCart=pending.get(r.code)||0,done=sent.get(r.code)||0,remaining=Math.max(0,r.qty-inCart-done);
  const offers=providers.flatMap(({p,by,used})=>{const q=by.get(r.code);if(!q)return [];const price=pricing(p,q,date).price,available=q.stock==null?null:Math.max(0,q.stock-(used.get(q.code)||0));return [{p,q,price,available,loss:r.sale!==null&&r.sale>0&&price>=r.sale,dated:within(p,date)}]});
  offers.sort((a,b)=>a.price-b.price||b.available-a.available||a.p.name.localeCompare(b.p.name));
  const scope=offers.filter(o=>needScope==='all'||o.p.id===needScope),usable=scope.filter(o=>o.available>0&&(needLoss||!o.loss)&&o.dated);
  let rest=remaining;const allocation=[];for(const o of usable){const qty=Math.min(rest,o.available);if(qty>0){allocation.push({...o,qty});rest-=qty;}if(!rest)break;}
  const units=remaining-rest,total=round(allocation.reduce((s,o)=>s+o.price*o.qty,0));
  let status=remaining===0?'covered':units===remaining?'full':units>0?'partial':!scope.length?'missing':scope.some(o=>o.available>0&&!o.dated)?'dated':scope.some(o=>o.available>0&&o.loss)?'loss':scope.some(o=>o.available===null)?'unknown':'empty';
  return {r,inCart,done,remaining,offers,scope,allocation,units,total,rest,status};
 }).sort((a,b)=>(a.r.stock===0?0:1)-(b.r.stock===0?0:1)||(a.r.coverage??Infinity)-(b.r.coverage??Infinity)||b.remaining-a.remaining||a.r.name.localeCompare(b.r.name,'es'));
}
const needLabels={covered:'Ya preparado / pedido',full:'Abasto completo',partial:'Abasto parcial',missing:'Sin coincidencia',dated:'Lista fuera de fecha',loss:'Sin ganancia',unknown:'Existencia sin informar',empty:'Sin existencia disponible'};
function filteredNeeds(plan){return plan.filter(x=>x.units>0&&(!needSearch||norm(x.r.name+' '+x.r.code).includes(norm(needSearch)))&&(needFilter==='all'||(needFilter==='urgent'?x.r.stock===0:x.status===needFilter)));}
function renderNeeds(){
 const el=$('needs'),d=state.demand;
 if(!d?.entries?.length){el.innerHTML='<div class="section-heading"><div><h2>Mi lista de resurtido</h2><p>Importa el reporte de abastecimiento de Macroxel para encontrar coincidencias por código.</p></div><button class="primary" data-need-action="import">Cargar mi lista Excel</button></div><p class="empty">Sin lista de resurtido. No se incluyen datos de ejemplo.</p>';return;}
 if(needScope!=='all'&&!state.providers.some(p=>p.id===needScope))needScope='all';
 const plan=needPlan(),visible=filteredNeeds(plan),sum=(a,k)=>a.reduce((s,x)=>s+x[k],0),total=round(sum(plan,'total')),base=plan.reduce((s,x)=>s+(x.r.cost>0?x.r.cost*x.units:0),0),comp=plan.reduce((s,x)=>s+(x.r.cost>0?x.total:0),0),byProvider=new Map();for(const x of visible)for(const o of x.allocation){let a=byProvider.get(o.p.id)||{p:o.p,n:0,cost:0};a.n+=o.qty;a.cost+=o.qty*o.price;byProvider.set(o.p.id,a);}
 const cartLinks=state.providers.filter(p=>state.carts[p.id]?.length).map(p=>`<button data-need-open="${esc(p.id)}">Abrir carrito de ${esc(p.name)} · ${state.carts[p.id].reduce((s,l)=>s+linePieces(l),0)} pzs</button>`).join(' ');
 const dayOptions=[];if(state.providers.length&&plan.some(x=>x.remaining)){for(let i=0;i<7;i++){const date=new Date(state.date+'T12:00:00');date.setDate(date.getDate()+i);const iso=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;const a=i===0?plan:needPlan(iso);dayOptions.push({date:iso,units:sum(a,'units'),total:round(sum(a,'total'))});}}const best=dayOptions.sort((a,b)=>b.units-a.units||a.total-b.total||a.date.localeCompare(b.date))[0];
 el.innerHTML=`<div class="section-heading"><div><h2>Mi lista de resurtido · Abasto y rentabilidad</h2><p>${esc(d.source)} · ${esc(d.sheet)} · ${d.entries.length} códigos · ${d.entries.reduce((s,r)=>s+r.qty,0)} piezas sugeridas</p></div><div class="buy-actions"><button data-need-action="import">Cambiar lista</button><button class="danger" data-need-action="clear">Quitar lista</button></div></div>
 <div class="need-controls"><label>Proveedor a evaluar<select id="needScope"><option value="all">Todos · mejor precio y abasto</option>${state.providers.map(p=>`<option value="${esc(p.id)}" ${needScope===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><label>Buscar producto<input id="needSearch" placeholder="Nombre o código" value="${esc(needSearch)}"></label><label>Mostrar<select id="needFilter">${[['all','Todos con abasto'],['full','Abasto completo'],['partial','Abasto parcial'],['urgent','Agotados en farmacia con abasto']].map(([v,t])=>`<option value="${v}" ${needFilter===v?'selected':''}>${t}</option>`).join('')}</select></label><label class="need-check"><input id="needLoss" type="checkbox" ${needLoss?'checked':''}> Permitir costo igual o mayor a venta</label></div>
 ${!state.providers.length?'<div class="notice">Carga uno o más catálogos de proveedores para evaluar el abasto. <button data-need-action="catalog">Cargar catálogo</button></div>':''}
 <div class="metrics need-metrics">${metric('Piezas pendientes',sum(plan,'remaining'),'Descuenta carritos y pedidos de esta lista')}${metric('Piezas surtibles',sum(plan,'units'),plan.filter(x=>x.units>0).length+' productos con abasto informado')}${metric('Piezas faltantes',sum(plan,'rest'),'No se agregan al pedido')}${metric('Inversión propuesta',money(total),'Diferencia vs costo registrado: '+money(base-comp))}</div>
 <div class="need-summary"><div><strong>Distribución de productos visibles · ${esc(state.date)}</strong><p>Se asigna primero al menor costo disponible y después a otros proveedores con existencia. No mezcla códigos ni acumula combos. Se excluyen listas fuera de fecha y productos sin existencia confirmada en el archivo.</p>${[...byProvider.values()].map(a=>`<span class="need-chip">${esc(a.p.name)} · ${a.n} pzs · ${money(a.cost)} <button data-need-open="${esc(a.p.id)}">Carrito</button></span>`).join('')||'<span class="muted">Sin asignaciones posibles.</span>'}</div><button class="primary" data-need-action="addVisible" ${visible.some(x=>x.units>0)?'':'disabled'}>Agregar ${sum(visible,'units')} pzs visibles a carritos</button></div>
 ${cartLinks?`<div class="need-cartlinks"><strong>Pedidos en preparación: </strong>${cartLinks}</div>`:''}${best?.units?`<div class="need-day"><b>Mejor fecha de compra (próximos 7 días): ${esc(dayOf(best.date))} ${esc(best.date)}</b> · ${best.units} pzs · ${money(best.total)} ${best.date!==state.date?`<button data-need-date="${esc(best.date)}">Usar fecha</button>`:''}<span class="sub">Prioriza mayor abasto y después menor inversión. Simulación con existencias de la lista, no una reserva; no cambies fecha con carritos sin revisar sus precios.</span></div>`:''}
 <div class="fine">Solo se muestran productos pendientes con abasto disponible y precio elegible en los proveedores seleccionados. Los faltantes se conservan en el resumen, no en la tabla. Comparación por código exacto. El costo de tu Excel es una referencia histórica, no una cotización. La ganancia es bruta estimada (venta − costo), sin gastos ni impuestos adicionales. Los combos se pueden elegir manualmente en catálogo. Confirma disponibilidad real con el proveedor.</div>
 <div class="tablewrap need-table"><table><thead><tr><th>Código / Producto</th><th>Farmacia<br>Exist. / Pedido</th><th>Por pedir</th><th>Costo actual / Venta</th><th>Proveedor(es) / abasto</th><th>Total / Ganancia</th><th>Resultado</th><th>Acción</th></tr></thead><tbody>${visible.map(x=>{const r=x.r,profit=r.sale>0?round(r.sale*x.units-x.total):null,avg=x.units?x.total/x.units:0;return `<tr><td><span class="product">${esc(r.name)}</span><span class="code">${esc(r.code)}</span>${r.stock===0?'<span class="tag high">Agotado en farmacia</span>':''}</td><td>${r.stock??'—'} / <b>${r.qty}</b><span class="sub">En orden original: ${r.ordered??'—'}</span></td><td><b>${x.remaining}</b><span class="sub">Carrito: ${x.inCart} · Pedido: ${x.done}</span></td><td>${r.cost>0?money(r.cost):'—'}<span class="sub">Venta: ${r.sale>0?money(r.sale):'—'}</span>${x.units&&r.cost>0?`<span class="tag ${avg<r.cost?'low':avg>r.cost?'high':'mid'}">${avg<r.cost?'Ahorro ':avg>r.cost?'Sube ':'Igual '}${money(Math.abs(avg-r.cost))}/pz</span>`:''}</td><td>${x.allocation.map(o=>`<div class="need-offer"><b>${esc(o.p.name)}</b> · ${o.qty} pzs × ${money(o.price)}<span class="sub">Disp. ${o.available} · ${esc(pricing(o.p,o.q).label)}</span></div>`).join('')||'—'}${x.scope.filter(o=>o.available>0&&o.dated&&(needLoss||!o.loss)).length?`<details><summary>Comparar ${x.scope.filter(o=>o.available>0&&o.dated&&(needLoss||!o.loss)).length} cotización(es)</summary>${x.scope.filter(o=>o.available>0&&o.dated&&(needLoss||!o.loss)).map(o=>`<div class="need-quote">${esc(o.p.name)} · <b>${money(o.price)}</b> · Disp. ${o.available??'sin dato'}${o.loss?' · Sin ganancia':''}${o.dated?'':' · Fuera de fecha'}</div>`).join('')}</details>`:''}</td><td>${x.units?`<b>${money(x.total)}</b><span class="sub">Ganancia: ${profit===null?'—':money(profit)}${profit!==null&&r.sale>0?' ('+(100*profit/(r.sale*x.units)).toFixed(1)+'% margen)':''}</span>`:'—'}</td><td><span class="tag ${x.status==='full'||x.status==='covered'?'low':x.status==='partial'?'mid':'high'}">${needLabels[x.status]}</span>${x.rest?`<span class="sub">Faltan ${x.rest} pzs</span>`:''}</td><td><button data-need-add="${esc(r.code)}" ${x.units?'':'disabled'}>＋ ${x.units||''}</button></td></tr>`}).join('')||'<tr><td colspan="8" class="empty">No hay productos pendientes con abasto disponible para esta selección.</td></tr>'}</tbody></table></div><p class="fine">${visible.length} productos surtibles visibles de ${plan.length} códigos de tu lista. ${plan.filter(x=>x.remaining>0&&x.units===0).length} códigos pendientes sin abasto elegible (ocultos). La fecha de compra y los precios de oferta se toman de la configuración de arriba. El reporte ya contiene el pedido sugerido: no se vuelve a restar la columna «En orden».</p>`;
}
function applyNeeds(rows){
 const proposed=new Map(),added=[];for(const x of rows)for(const o of x.allocation){const a=proposed.get(o.p.id)||[...(state.carts[o.p.id]||[])];const i=a.findIndex(l=>l.code===o.q.code&&!l.combo);if(i>=0){if(stale(o.p,a[i])){toast('Actualiza el carrito de '+o.p.name+' antes de agregar '+o.q.code);return;}a[i]={...a[i],qty:a[i].qty+o.qty};}else a.push(freshLine(o.p,o.q,o.qty));proposed.set(o.p.id,a);added.push(o.qty);}
 for(const [id,a] of proposed){const p=state.providers.find(p=>p.id===id),issue=stockIssue(p,a);if(issue){toast('No se agregó: '+issue);return;}}
 if(!added.length)return toast('No hay piezas disponibles para agregar.');
 const converted=[];for(const [id,a] of proposed){const p=state.providers.find(x=>x.id===id);if(!comboExtraEnabled(p))continue;const proposal=cartComboProposal(p,a);if(proposal.changed){converted.push(comboConversionText(p,proposal));proposed.set(id,proposal.next);}}
 if(converted.length&&!confirm('Aplicar promociones al resurtido?\\n\\n'+converted.join('\\n\\n')+'\\n\\nSi cancelas, no se agregarán las partidas.'))return;
 for(const [id,a] of proposed)state.carts[id]=a;save();renderAll();toast(added.reduce((s,n)=>s+n,0)+' piezas agregadas a '+proposed.size+' carrito(s). Consulta los pedidos en Análisis de descuentos.');
}
const needFile=document.createElement('input');needFile.type='file';needFile.accept='.xlsx';needFile.hidden=true;document.body.append(needFile);
function openNeedImport(){needFile.value='';needFile.click()}
$('needImportBtn').onclick=openNeedImport;
needFile.onchange=async()=>{const f=needFile.files[0];if(!f)return;try{if(f.size>30e6)throw Error('El límite es 30 MB.');const r=readNeeds(await readWorkbook(f));const summary=`${r.entries.length} productos · ${r.entries.reduce((s,x)=>s+x.qty,0)} piezas. ${r.omitted} filas omitidas.\n${state.demand?'Se reemplazará la lista actual; los carritos existentes se conservan. Los pedidos de la lista anterior no se descontarán de la nueva.\n':''}¿Importar esta lista?`;if(!confirm(summary))return;state.demand={id:'d-'+Date.now(),source:f.name,sheet:r.sheet,entries:r.entries};needScope='all';needFilter='all';needSearch='';tab='needs';save();renderAll();toast('Lista de resurtido importada.')}catch(e){toast('No se pudo importar: '+e.message)}};
$('needs').onclick=e=>{const b=e.target.closest('button');if(!b)return;const action=b.dataset.needAction;if(action==='import')return openNeedImport();if(action==='catalog')return openImport();if(action==='clear'){if(confirm('¿Quitar la lista de resurtido? No se borrarán los carritos ni el historial.')){delete state.demand;save();renderAll();}return;}if(b.dataset.needDate){state.date=b.dataset.needDate;save();renderAll();return;}if(b.dataset.needOpen){state.active=b.dataset.needOpen;catalogScope='';page=0;tab='analysis';save();renderAll();return;}if(action==='addVisible'){const rows=filteredNeeds(needPlan());if(confirm('Agregar '+rows.reduce((s,x)=>s+x.units,0)+' piezas a los carritos recomendados?'))applyNeeds(rows);return;}if(b.dataset.needAdd)applyNeeds(filteredNeeds(needPlan()).filter(x=>x.r.code===b.dataset.needAdd));};
$('needs').onchange=e=>{const t=e.target;if(t.id==='needScope')needScope=t.value;else if(t.id==='needFilter')needFilter=t.value;else if(t.id==='needLoss')needLoss=t.checked;else return;renderNeeds()};
$('needs').oninput=e=>{if(e.target.id!=='needSearch')return;needSearch=e.target.value;const pos=e.target.selectionStart;renderNeeds();$('needSearch').focus();$('needSearch').setSelectionRange(pos,pos);};
const previousRenderAll=renderAll;
renderAll=function(){const p=provider(),has=!!catalogProviders().length;if(!has&&tab!=='needs')tab='needs';if(has&&!p&&['analysis','history'].includes(tab))tab='compare';previousRenderAll();$('tabs').hidden=false;for(const b of document.querySelectorAll('#tabs button')){b.disabled=(!has&&b.dataset.tab!=='needs')||(!p&&['analysis','history'].includes(b.dataset.tab));b.classList.toggle('active',b.dataset.tab===tab)}$('needs').hidden=tab!=='needs';$('mainWorkspace').hidden=!has||tab==='needs';$('emptyStart').hidden=has||tab==='needs';$('metrics').hidden=!has||tab==='needs';if(tab==='needs')renderNeeds();};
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
