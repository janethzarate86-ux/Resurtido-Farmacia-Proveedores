'use strict';
/* v1.16: resultados en filas compactas, rango de precios y carrito de inicio. Usa los mismos carritos y pedidos. */
const SHOP_PAGE_SIZE=35;
let shoppingPage=0, shoppingTimer=null, shoppingOpen=false;
const shoppingFmt=n=>Number(n).toLocaleString('es-MX');
function shoppingGroups(){
 const suppliers=state.providers.filter(p=>!p.historical),query=$('shoppingSearch').value.trim(),onlyStock=$('shoppingStock').checked;
 if(!query)return [];
 // A match in any catalogue shows EVERY quote with the same verified code.
 // Products without a verified code are kept separate by supplier.
 const key=(p,q)=>q.webUnverified?JSON.stringify([p.id,q.code]):JSON.stringify([q.code]);
 const wanted=new Set(suppliers.flatMap(p=>p.products.filter(q=>matches(q,query)).map(q=>key(p,q))));
 if(!wanted.size)return [];
 const groups=new Map();
 for(const p of suppliers)for(const q of p.products){
  const id=key(p,q);if(!wanted.has(id))continue;
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push({p,q,...pricing(p,q),valid:within(p,state.date)});
 }
 const result=[...groups.values()].filter(a=>!onlyStock||a.some(x=>x.q.stock!=null&&x.q.stock>0));
 for(const a of result)a.sort((x,y)=>x.price-y.price||x.p.name.localeCompare(y.p.name,'es'));
 result.sort((a,b)=>a[0].q.name.localeCompare(b[0].q.name,'es')||String(a[0].q.code).localeCompare(String(b[0].q.code)));
 return result;
}
function shoppingAvailability(p,q,counts){
 const n=counts.byProvider.get(p.id)?.get(q.code)||0;
 return {n,remaining:q.stock==null?null:Math.max(0,Math.floor(q.stock-n))};
}
// Compare the effective per-piece prices of ALL results, not only this page.
// Equal or single prices are neutral; a price range is not an equivalence of presentations.
function shoppingPriceRange(groups){
 let min=Infinity,max=-Infinity;
 for(const a of groups)for(const x of a){const n=Number(x.price);if(Number.isFinite(n)&&n>0){min=Math.min(min,n);max=Math.max(max,n);}}
 return Number.isFinite(min)?{min,max}:{min:null,max:null};
}
function shoppingPriceClass(price,range){
 if(!Number.isFinite(price)||range.min==null||range.min===range.max)return 'neutral';
 return price===range.max?'high':price===range.min?'low':'mid';
}
function shoppingStockText(q,remaining){
 return q.stock==null?'Sin dato':remaining===0?'Agotado':shoppingFmt(remaining)+' pzs';
}
function shoppingOffer(x,counts,range){
 const {p,q,price,valid}=x,{n,remaining}=shoppingAvailability(p,q,counts),soldOut=remaining===0,c=comboSpec(p,q),all=counts.total.get(q.code)||0;
 const level=shoppingPriceClass(price,range),levelName={low:'Más bajo',mid:'Intermedio',high:'Más alto',neutral:'Único o igual'}[level];
 return `<div class="shopping-offer" data-shopping-offer data-shop-provider="${esc(p.id)}" data-shop-code="${esc(q.code)}">
  <div class="shopping-item"><strong title="${esc(q.name)}">${esc(q.name)}</strong><span class="code">${esc(q.webUnverified?'Sin código verificado':q.code)}<span class="shopping-group-count" data-shop-total="${esc(q.code)}" ${all?'':'hidden'}> · En carritos: <b>${shoppingFmt(all)} pzs</b></span></span></div>
  <div class="shopping-supplier"><strong>${esc(p.name)}</strong><span class="shopping-meta">${esc(x.label)}${valid?'':' · Lista fuera de fecha'}${c?` · <button type="button" class="shopping-detail" data-shop-detail title="Ver condiciones del combo">Combo ${c.paid} + ${c.gift}</button>`:''}</span></div>
  <div class="shopping-availability"><span class="shopping-stock ${soldOut?'out':q.stock==null?'unknown':'in'}" data-shop-stock>${esc(shoppingStockText(q,remaining))}</span><span class="shopping-in-cart" data-shop-count>${shoppingFmt(n)} en carrito</span></div>
  <div class="shopping-quote"><strong class="shopping-price-pill ${level}" title="${levelName}: precio unitario dentro de los resultados" aria-label="${money(price)} · ${levelName}">${money(price)}</strong></div>
  <div class="shopping-add"><input type="number" min="1" max="${remaining==null?999999:Math.min(999999,Math.max(1,remaining))}" step="1" value="1" data-shop-qty aria-label="Cantidad de ${esc(q.name)} en ${esc(p.name)}" ${soldOut?'disabled':''}><button class="primary" type="button" data-shop-add title="Agregar al carrito de ${esc(p.name)}" aria-label="Agregar ${esc(q.name)} de ${esc(p.name)}" ${soldOut?'disabled':''}>＋</button></div>
 </div>`;
}
function shoppingDropdown(open){
 $('shoppingDropdown').hidden=!open;
 $('shoppingSearch').setAttribute('aria-expanded',String(open));
 if(!open){$('shoppingResults').innerHTML='';$('shoppingPagination').hidden=true;}
}
function closeShoppingSearch(clear=false){
 clearTimeout(shoppingTimer);shoppingOpen=false;shoppingDropdown(false);
 if(clear){$('shoppingSearch').value='';shoppingPage=0;}
}
function renderShopping(){
 const suppliers=state.providers.filter(p=>!p.historical&&p.products.length),has=!!suppliers.length;
 $('shoppingNoCatalog').hidden=has;
 $('shoppingSearch').disabled=!has;$('shoppingClear').disabled=!has;$('shoppingStock').disabled=!has;
 if(!has||!shoppingOpen||!$('shoppingSearch').value.trim()){
  shoppingDropdown(false);refreshShoppingOverview();return;
 }
 const groups=shoppingGroups(),counts=compareCartCounts(),len=groups.length,maxPage=Math.max(0,Math.ceil(len/SHOP_PAGE_SIZE)-1);
 shoppingPage=Math.max(0,Math.min(shoppingPage,maxPage));
 const quotes=groups.reduce((s,a)=>s+a.length,0);
 shoppingDropdown(true);
 $('shoppingInfo').textContent=`${shoppingFmt(len)} productos · ${shoppingFmt(quotes)} precios de catálogo · ${shoppingFmt(suppliers.length)} proveedores cargados`;
 const range=shoppingPriceRange(groups);
 $('shoppingPriceLegend').hidden=range.min==null||range.min===range.max;
 $('shoppingResults').innerHTML=len?`<div class="shopping-columns" aria-hidden="true"><span>Producto / código</span><span>Proveedor</span><span>Existencia</span><span>Precio / pza</span><span>Cant. / Agregar</span></div>`+groups.slice(shoppingPage*SHOP_PAGE_SIZE,(shoppingPage+1)*SHOP_PAGE_SIZE).map(a=>`<article class="shopping-product">${a.map(x=>shoppingOffer(x,counts,range)).join('')}</article>`).join(''):'<div class="shopping-empty"><h3>Sin coincidencias</h3><p>Prueba otro nombre o código de barras, o desactiva el filtro de existencia.</p></div>';
 $('shoppingPagination').hidden=maxPage===0;
 $('shoppingPrev').disabled=shoppingPage===0;$('shoppingNext').disabled=shoppingPage>=maxPage;
 $('shoppingPage').textContent=`Página ${shoppingPage+1} de ${maxPage+1}`;$('shoppingPageJump').max=maxPage+1;$('shoppingPageJump').value=shoppingPage+1;
 refreshShoppingOverview();
}
function shoppingTotals(){
 const orders=state.providers.map(p=>({p,a:state.carts[p.id]||[]})).filter(x=>x.a.length);
 return {orders,lines:orders.reduce((n,{a})=>n+a.length,0),pieces:orders.reduce((n,{a})=>n+a.reduce((s,l)=>s+linePieces(l),0),0),total:orders.reduce((n,{a})=>n+orderTotal({lines:a}),0)};
}
function refreshShoppingOverview(){
 const s=shoppingTotals();
 $('shoppingTabCount').textContent=shoppingFmt(s.pieces);$('shoppingTabCount').hidden=!s.pieces;
 if(tab!=='shopping')return;
 $('shoppingOverview').innerHTML=`<div><small>Proveedores con pedido</small><strong>${shoppingFmt(s.orders.length)}</strong></div><div><small>Piezas en carritos</small><strong>${shoppingFmt(s.pieces)}</strong></div><div><small>Total de todos los pedidos</small><strong>${money(s.total)}</strong></div>`;
 $('shoppingCartSwitch').innerHTML=s.orders.length?`<div class="fine">Cambiar de carrito</div><div class="shopping-cart-chips">${s.orders.map(({p,a})=>`<button type="button" class="${provider()?.id===p.id?'selected':''}" data-shop-switch="${esc(p.id)}" aria-pressed="${provider()?.id===p.id}"><b>${esc(p.name)}</b><span>${shoppingFmt(a.reduce((n,l)=>n+linePieces(l),0))} pzs · ${money(orderTotal({lines:a}))}</span></button>`).join('')}</div>`:'';
 // Refresh counts and remaining stock without replacing inputs or moving focus.
 const counts=compareCartCounts();
 for(const row of $('shoppingResults').querySelectorAll('[data-shopping-offer]')){
  const p=state.providers.find(p=>p.id===row.dataset.shopProvider),q=p&&productBy(p,row.dataset.shopCode);if(!q)continue;
  const {n,remaining}=shoppingAvailability(p,q,counts),field=row.querySelector('[data-shop-qty]'),disabled=remaining===0,stock=row.querySelector('[data-shop-stock]');
  row.querySelector('[data-shop-count]').textContent=shoppingFmt(n)+' en carrito';
  stock.textContent=shoppingStockText(q,remaining);stock.className='shopping-stock '+(disabled?'out':remaining==null?'unknown':'in');
  field.max=remaining==null?999999:Math.min(999999,Math.max(1,remaining));field.disabled=disabled;row.querySelector('[data-shop-add]').disabled=disabled;
  if(!disabled&&(Number(field.value)>Number(field.max)))field.value=field.max;
 }
 for(const node of $('shoppingResults').querySelectorAll('[data-shop-total]')){const n=counts.total.get(node.dataset.shopTotal)||0;node.hidden=!n;node.innerHTML=' · En carritos: <b>'+shoppingFmt(n)+' pzs</b>';}
}
function openShoppingSearch(){
 if(!$('shoppingSearch').value.trim()){closeShoppingSearch();return;}
 shoppingOpen=true;renderShopping();
}
$('shoppingSearch').oninput=()=>{
 shoppingPage=0;clearTimeout(shoppingTimer);
 if(!$('shoppingSearch').value.trim()){closeShoppingSearch();return;}
 // Never let the old product remain selectable while a new barcode is typed.
 shoppingDropdown(false);shoppingOpen=true;shoppingTimer=setTimeout(renderShopping,100);
};
$('shoppingSearch').onclick=()=>{if(!shoppingOpen&&$('shoppingSearch').value.trim())openShoppingSearch()};
$('shoppingSearch').onkeydown=e=>{
 if(e.key==='Enter'){e.preventDefault();clearTimeout(shoppingTimer);shoppingPage=0;openShoppingSearch()}
 if(e.key==='Escape'){e.preventDefault();closeShoppingSearch()}
};
$('shoppingStock').onchange=()=>{shoppingPage=0;renderShopping()};
$('shoppingClear').onclick=()=>{closeShoppingSearch(true);$('shoppingStock').checked=false;$('shoppingSearch').focus()};
$('shoppingClose').onclick=()=>{closeShoppingSearch();$('shoppingSearch').focus({preventScroll:true});};
$('shoppingImportLink').onclick=goToHistory;
document.addEventListener('pointerdown',e=>{if(tab==='shopping'&&shoppingOpen&&!e.target.closest('#shoppingSearchArea'))closeShoppingSearch()});
document.addEventListener('keydown',e=>{if(tab==='shopping'&&shoppingOpen&&e.key==='Escape'){closeShoppingSearch();e.preventDefault();}});
function shoppingGoPage(n){shoppingPage=Math.max(0,n);renderShopping();$('shoppingResults').scrollTop=0;}
$('shoppingPrev').onclick=()=>shoppingGoPage(shoppingPage-1);$('shoppingNext').onclick=()=>shoppingGoPage(shoppingPage+1);$('shoppingPageJump').onchange=()=>shoppingGoPage(Math.floor(Number($('shoppingPageJump').value)||1)-1);
$('shoppingResults').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-shop-history'))return goToHistory();
 const row=b.closest('[data-shopping-offer]');if(!row)return;
 const p=state.providers.find(p=>p.id===row.dataset.shopProvider),q=p&&productBy(p,row.dataset.shopCode);if(!q)return;
 if(b.hasAttribute('data-shop-detail'))return showDetail(p,q);
 if(!b.hasAttribute('data-shop-add'))return;
 const field=row.querySelector('[data-shop-qty]'),qty=Number(field.value);
 if(!Number.isSafeInteger(qty)||qty<1||qty>999999||qty>Number(field.max))return toast('Ingresa una cantidad válida según la existencia disponible.');
 if((q.stock==null||!within(p,state.date))&&!confirm('La existencia no está confirmada o la lista está fuera de fecha. ¿Agregar como referencia y confirmar con el proveedor?'))return;
 if(addProduct(p,q.code,qty)){closeShoppingSearch(true);refreshShoppingOverview();$('shoppingSearch').focus({preventScroll:true});}
};
$('shoppingResults').onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('[data-shop-qty]')){e.preventDefault();e.target.closest('[data-shopping-offer]').querySelector('[data-shop-add]').click()}};
$('shoppingCartSwitch').onclick=e=>{const b=e.target.closest('[data-shop-switch]');if(!b)return;state.active=b.dataset.shopSwitch;save();renderAll();};
const beforeShoppingCart=renderCart;
renderCart=function(){beforeShoppingCart();refreshShoppingOverview();};
const beforeShoppingAll=renderAll;
renderAll=function(){if(tab!=='shopping'&&shoppingOpen)closeShoppingSearch();beforeShoppingAll();$('mainWorkspace').classList.toggle('shopping-workspace',tab==='shopping');refreshShoppingOverview();};

/* Comparison graphs. Only matched, verified codes with positive known stock
   from current supplier lists are comparable. Historic PDV costs are excluded. */
function supplierGraphData(){
 const providers=state.providers.filter(p=>!p.historical&&p.products.length),stats=providers.map(p=>({
  p,current:within(p,state.date),items:p.products.length,stock:p.products.filter(q=>q.stock!=null&&q.stock>0).length,zero:p.products.filter(q=>q.stock!=null&&q.stock<=0).length,
  unknown:p.products.filter(q=>q.stock==null).length,offers:0,savings:0,wins:0,ties:0,comparable:0,basket:0
 }));
 const current=stats.filter(s=>s.current),codes=new Map();
 for(const s of current)for(const q of s.p.products){
  if(q.stock==null||q.stock<=0)continue;
  if(eligible(s.p,q,state.date)){s.offers++;s.savings+=(q.base-q.promo)/q.base*100;}
  if(q.webUnverified)continue;
  if(!codes.has(q.code))codes.set(q.code,new Map());
  const row=codes.get(q.code),price=pricing(s.p,q).price;if(!row.has(s.p.id)||price<row.get(s.p.id))row.set(s.p.id,price);
 }
 const byId=new Map(current.map(s=>[s.p.id,s]));let matched=0,basketCount=0;
 for(const row of codes.values()){
  if(row.size<2)continue;matched++;
  const prices=[...row.values()],least=Math.min(...prices),winners=prices.filter(p=>p===least).length;
  for(const [id,price] of row){
   const s=byId.get(id);s.comparable++;if(price===least){s.wins++;if(winners>1)s.ties++;}
   if(row.size===current.length)s.basket+=price;
  }
  if(row.size===current.length)basketCount++;
 }
 return {stats,current,matched,basketCount};
}
function supplierBar(s,value,max,display,detail='',color=''){
 return `<div class="supplier-bar-row"><div class="supplier-bar-label"><strong>${esc(s.p.name)}</strong><b>${esc(display)}</b></div><div class="supplier-bar-track" role="img" aria-label="${esc(s.p.name+': '+display)}"><span class="${esc(color)}" style="width:${max?Math.max(0,Math.min(100,value/max*100)):0}%"></span></div>${detail?`<span class="fine">${esc(detail)}</span>`:''}</div>`;
}
function supplierChart(title,description,body){return `<section class="supplier-chart"><h3>${esc(title)}</h3><p>${esc(description)}</p><div class="supplier-chart-body">${body}</div></section>`;}
function supplierGraphHTML(){
 const {stats,current,matched,basketCount}=supplierGraphData(),maxWins=Math.max(1,...current.map(s=>s.wins)),maxOffer=Math.max(1,...current.map(s=>s.offers)),maxBasket=Math.max(1,...current.map(s=>s.basket)),basketMin=Math.min(...current.map(s=>s.basket)),expired=stats.length-current.length;
 const empty=t=>`<div class="supplier-chart-empty">${esc(t)}</div>`;
 const priceChart=matched?current.slice().sort((a,b)=>b.wins-a.wins||a.p.name.localeCompare(b.p.name,'es')).map(s=>supplierBar(s,s.wins,maxWins,shoppingFmt(s.wins)+' códigos',shoppingFmt(s.comparable)+' comparables · '+shoppingFmt(s.ties)+' empate(s)')).join(''):empty('No hay códigos con abasto confirmado en dos listas vigentes. Carga otros catálogos para comparar.');
 const basket=basketCount?current.slice().sort((a,b)=>a.basket-b.basket).map(s=>supplierBar(s,s.basket,maxBasket,money(s.basket),Math.abs(s.basket-basketMin)<0.005?'Menor inversión':money(s.basket-basketMin)+' más que el menor costo',Math.abs(s.basket-basketMin)<0.005?'best':'')).join(''):empty('Aún no existe una canasta de códigos comunes con abasto en todos los proveedores vigentes.');
 const offers=current.length?current.slice().sort((a,b)=>b.offers-a.offers).map(s=>supplierBar(s,s.offers,maxOffer,shoppingFmt(s.offers)+' ofertas',s.offers?(s.savings/s.offers).toFixed(1)+'% de descuento promedio anunciado':'Sin promociones con stock confirmado')).join(''):empty('No hay listas vigentes para la fecha elegida.');
 const stock=stats.length?stats.map(s=>`<div class="supplier-bar-row"><div class="supplier-bar-label"><strong>${esc(s.p.name)}${s.current?'':' · referencia'}</strong><b>${(100*s.stock/s.items).toFixed(1)}%</b></div><div class="supplier-stock-track" role="img" aria-label="${esc(s.p.name+': '+s.stock+' con existencia, '+s.zero+' sin existencia, '+s.unknown+' sin dato')}"><span style="width:${100*s.stock/s.items}%"></span><span style="width:${100*s.zero/s.items}%"></span><span style="width:${100*s.unknown/s.items}%"></span></div><span class="fine">${shoppingFmt(s.stock)} con existencia · ${shoppingFmt(s.zero)} agotados · ${shoppingFmt(s.unknown)} sin dato</span></div>`).join(''):empty('No hay catálogos cargados.');
 return `<section class="supplier-dashboard"><div class="supplier-dashboard-title"><div><h2>Comparativo de proveedores</h2><p>${shoppingFmt(stats.length)} proveedores · ${shoppingFmt(current.length)} listas vigentes · ${esc(state.date)}</p></div></div><div class="supplier-kpis"><div><small>Códigos comparables</small><strong>${shoppingFmt(matched)}</strong></div><div><small>Canasta común</small><strong>${shoppingFmt(basketCount)} <span>productos</span></strong></div><div><small>Ofertas con abasto</small><strong>${shoppingFmt(current.reduce((n,s)=>n+s.offers,0))}</strong></div><div><small>Listas fuera de fecha</small><strong>${shoppingFmt(expired)}</strong></div></div><div class="supplier-chart-grid">
 ${supplierChart('Liderazgo de precio','Códigos con menor precio por proveedor; los empates cuentan para cada proveedor.',priceChart)}
 ${supplierChart('Inversión en la misma canasta',basketCount?'Una pieza de cada uno de los '+shoppingFmt(basketCount)+' códigos comunes a todas las listas vigentes.':'Compara una pieza por código común entre todos los proveedores con listas vigentes.',basket)}
 ${supplierChart('Ofertas en la fecha elegida','Promociones semanales activas con existencia confirmada. Descuento medio por producto.',offers)}
 ${supplierChart('Disponibilidad de catálogo','Existencias informadas en cada lista, no existencias verificadas en tiempo real.',`<div class="supplier-stock-legend"><span>Con existencia</span><span>Agotado</span><span>Sin dato</span></div>`+stock)}
 </div><p class="fine">Comparación económica por código exacto; no sustituye confirmación de vigencia, existencias y condiciones. Se excluyen costos históricos y códigos sin verificar de las comparaciones de precio.</p></section>`;
}
const beforeSupplierAnalysis=renderAnalysis;
renderAnalysis=function(){beforeSupplierAnalysis();$('analysis').insertAdjacentHTML('afterbegin',supplierGraphHTML());};
renderAll();
