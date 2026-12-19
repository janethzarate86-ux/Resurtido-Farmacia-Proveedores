'use strict';
/* Lectura local, sin consultas remotas. Solo se conservan referencias de compras. */
const pdvReferences=()=>state.pdvProviders||[];
const catalogProviders=()=>[...state.providers,...pdvReferences()];
const pdvText=v=>String(v??'').replace(/\s+/g,' ').trim();
const pdvNorm=v=>pdvText(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
function pdvNum(v){if(typeof v==='number')return Number.isFinite(v)?v:NaN;let s=pdvText(v).replace(/[$,\s]/g,'');return /^-?\d+(\.\d+)?$/.test(s)?Number(s):NaN;}
function pdvDate(v){let s=pdvText(v),m=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/);if(!m){const d=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:$|\s)/);if(d)m=[null,d[3],d[2].padStart(2,'0'),d[1].padStart(2,'0')];}if(!m)return '';const date=m.slice(1,4).join('-'),t=new Date(date+'T12:00:00Z');return !isNaN(t)&&t.toISOString().slice(0,10)===date?date:'';}
function pdvJSON(v){return typeof v==='string'?JSON.parse(v):v;}
function pdvFlags(e){return [e.cancelada,e.cancelado,e.cancelled,e.cancelacion_venta,e.origen_devolucion_cliente].some(x=>x===true||x===1||/^(1|true|si|sí)$/i.test(String(x??'')))||[e.estado,e.estatus,e.status,e.row_class,e.tipo_cancelacion].some(x=>/cancelad[oa]|anulad[oa]|reversad[oa]|cancelacion/i.test(String(x??'')));}
function pdvBase64(s){if(typeof s!=='string'||s.length>220e6)throw Error('Base de datos operativa inválida o demasiado grande.');const bin=atob(s),b=new Uint8Array(bin.length);for(let i=0;i<b.length;i++)b[i]=bin.charCodeAt(i);return b;}
// Lector de tablas SQLite (solo b-tree de tablas rowid, incluidas páginas de desbordamiento).
function pdvSQLite(bytes){
 const b=bytes,d=new DataView(b.buffer,b.byteOffset,b.byteLength),size=b.length;
 if(size<100||new TextDecoder().decode(b.subarray(0,16))!=='SQLite format 3\0')throw Error('El respaldo no contiene una base SQLite válida.');
 let ps=d.getUint16(16);if(ps===1)ps=65536;const us=ps-b[20],pages=size/ps,encoding=d.getUint32(56)||1;
 if(ps<512||ps>65536||(ps&(ps-1))||!Number.isInteger(pages)||us<480||![1,2,3].includes(encoding))throw Error('Formato SQLite no compatible.');
 const decoder=new TextDecoder(encoding===2?'utf-16le':encoding===3?'utf-16be':'utf-8');
 const fail=()=>{throw Error('Base SQLite incompleta, dañada o no compatible.');};
 const pageOffset=p=>{if(!Number.isInteger(p)||p<1||p>pages)fail();return (p-1)*ps;};
 function vi(a,i,end){let n=0;for(let k=0;k<9;k++){if(i>=end)fail();const v=a[i++];if(k===8){n=n*256+v;return [n,i];}n=n*128+(v&127);if(!(v&128))return [n,i];}fail();}
 function record(payload){const [head,at]=vi(payload,0,payload.length);if(head<at||head>payload.length)fail();let h=at,pos=head,values=[];const dv=new DataView(payload.buffer,payload.byteOffset,payload.byteLength);
  while(h<head){let t;[t,h]=vi(payload,h,head);let len=0,v=null;
   if(t>=1&&t<=6)len=[0,1,2,3,4,6,8][t];else if(t===7)len=8;else if(t>=12)len=Math.floor((t-12)/2);else if(t===10||t===11)fail();
   if(!Number.isSafeInteger(len)||len<0||pos+len>payload.length)fail();
   if(t>=1&&t<=6){v=(payload[pos]&128)?-1:0;for(let j=0;j<len;j++)v=v*256+payload[pos+j];}
   else if(t===7)v=dv.getFloat64(pos);else if(t===8||t===9)v=t-8;else if(t>=13&&(t%2))v=decoder.decode(payload.subarray(pos,pos+len));
   values.push(v);pos+=len;
  }return values;
 }
 function table(root,visit){const stack=[root],seen=new Set();while(stack.length){const pg=stack.pop();if(seen.has(pg))fail();seen.add(pg);const off=pageOffset(pg),h=off+(pg===1?100:0),type=b[h],n=d.getUint16(h+3),end=off+us,head=type===5?12:8;if(type!==5&&type!==13)fail();if(h+head+n*2>end)fail();
   const children=[];for(let j=0;j<n;j++){const c=off+d.getUint16(h+head+j*2);if(c<h+head+n*2||c>=end)fail();
    if(type===5){if(c+4>end)fail();children.push(d.getUint32(c));continue;}
    let len,i,rowid;[len,i]=vi(b,c,end);[rowid,i]=vi(b,i,end);if(!Number.isSafeInteger(len)||len<1||len>size)fail();
    const max=us-35,min=Math.floor((us-12)*32/255)-23,k=min+(len-min)%(us-4),local=len<=max?len:k<=max?k:min;if(i+local>end)fail();
    let payload=b.subarray(i,i+local);
    if(local<len){if(i+local+4>end)fail();payload=new Uint8Array(len);payload.set(b.subarray(i,i+local));let used=local,next=d.getUint32(i+local),visited=new Set();while(used<len){if(visited.has(next))fail();visited.add(next);const a=pageOffset(next),count=Math.min(len-used,us-4);payload.set(b.subarray(a+4,a+4+count),used);used+=count;next=d.getUint32(a);}if(next!==0)fail();}
    visit(record(payload),rowid);
   }
   if(type===5){children.push(d.getUint32(h+8));for(let j=children.length-1;j>=0;j--)stack.push(children[j]);}
  }}
 let master=null;table(1,r=>{if(r[0]==='table'&&String(r[1]).toLowerCase()==='kardex_movimientos')master=r;});
 if(!master)throw Error('No se encontró la tabla kardex_movimientos en la base operativa.');
 // Separar las definiciones sin confundir comas de restricciones o expresiones.
 const sql=String(master[4]||''),body=sql.slice(sql.indexOf('(')+1,sql.lastIndexOf(')')),defs=[];let start=0,level=0,quote='';
 for(let i=0;i<body.length;i++){const c=body[i];if(quote){if(c===quote){if(body[i+1]===quote)i++;else quote='';}continue;}if(c==="'"||c==='"'||c==='\x60'){quote=c;continue;}if(c==='(')level++;else if(c===')')level--;else if(c===','&&level===0){defs.push(body.slice(start,i));start=i+1;}}defs.push(body.slice(start));
 const cols=defs.map(x=>x.trim().match(/^(?:"([^"]+)"|\[([^\]]+)\]|([\w]+))/)).filter(Boolean).map(m=>(m[1]||m[2]||m[3]).toLowerCase()).filter(x=>!['constraint','primary','unique','check','foreign'].includes(x));
 if(!['codigo','costo','proveedor','cantidad','movimiento'].every(x=>cols.includes(x)))throw Error('La estructura del Kardex SQLite no tiene las columnas necesarias.');
 const wanted=['order_index','fecha','date_key','folio','codigo','generica','distintiva','movimiento','movement_key','cantidad','proveedor','costo','cancelacion_venta','origen_devolucion_cliente','tipo_cancelacion','row_class','updated_at'];
 return visit=>table(master[3],(r,rowid)=>{const obj={rowid};for(const k of wanted){const i=cols.indexOf(k);if(i>=0)obj[k]=r[i];}visit(obj);});
}
function pdvFindRows(root){
 const sources=[root?.store?.data,root?.localStorage,root?.data,root];for(let src of sources){try{src=pdvJSON(src);}catch{continue;}if(!src)continue;for(const k of ['kardex','kardex_movimientos','Kardex']){if(src[k]!==undefined){const a=pdvJSON(src[k]);if(Array.isArray(a))return a;}}}if(Array.isArray(root))return root;return null;
}
function pdvAggregate(root,filename){
 const map=new Map(),stats={scanned:0,entries:0,valid:0,omitted:0},full=!!root?.databases?.operativo?.data;
 function visit(e){stats.scanned++;if(!e||typeof e!=='object')return;
  const kind=pdvNorm(e.movement_key||e.tipo||e.movimiento||e.type);if(!['ENTRADA','ENTRADAS','COMPRA'].includes(kind))return;stats.entries++;
  const code=pdvText(e.codigo??e.code??e.barcode),supplier=pdvText(e.proveedor??e.provider??e.supplier),cost=pdvNum(e.costo??e.costoUnitario??e.unitCost??e.cost),qty=pdvNum(e.cantidad??e.qty??e.quantity);
  const date=pdvDate(e.date_key||e.date||e.fecha||e.createdAt),brand=pdvText(e.distintiva??e.denominacionDistintiva),generic=pdvText(e.generica??e.nombreBase),name=pdvText(e.name??e.nombre)||[brand,generic].filter(x=>x&&x!=='-').filter((x,i,a)=>a.indexOf(x)===i).join(' · ');
  if(pdvFlags(e)||!code||!name||!supplier||['-','SIN PROVEEDOR','TRASPASO','AJUSTE','INVENTARIO','INVENTARIO INICIAL','ALMACEN','INTERNO'].includes(pdvNorm(supplier))||!Number.isFinite(cost)||cost<=0||!Number.isFinite(qty)||qty<=0||!date){stats.omitted++;return;}
  stats.valid++;const providerKey=pdvNorm(supplier);if(!map.has(providerKey))map.set(providerKey,{supplier,products:new Map()});
  const p=map.get(providerKey),key=code,order=Number(e.order_index)||Date.parse(e.registradoEn||e.createdAt||e.updated_at||'')||Number(e.rowid)||stats.scanned;
  let q=p.products.get(key);if(!q){q={code,name,base:cost,stock:null,historyDate:date,historyOrder:order,historyMin:cost,historyMax:cost,historyQty:0,purchaseCount:0,weightedCost:0};p.products.set(key,q);}
  q.historyMin=Math.min(q.historyMin,cost);q.historyMax=Math.max(q.historyMax,cost);q.historyQty+=qty;q.purchaseCount++;q.weightedCost+=qty*cost;
  if(date>q.historyDate||(date===q.historyDate&&order>=q.historyOrder)){q.base=cost;q.name=name;q.historyDate=date;q.historyOrder=order;}
 }
 if(full){const read=pdvSQLite(pdvBase64(root.databases.operativo.data));read(visit);}
 else{const rows=pdvFindRows(root);if(!rows)throw Error('No se encontró el Kardex en el JSON. Selecciona un respaldo completo del PDV o un JSON de Kardex.');rows.forEach(visit);}
 const sourceDate=pdvDate(root?.createdAt||root?.fecha||''),providers=[...map.values()].sort((a,b)=>a.supplier.localeCompare(b.supplier,'es')).map((p,i)=>{const products=[...p.products.values()].map(({historyOrder,weightedCost,...q})=>({...q,historyAvg:weightedCost/q.historyQty}));return {id:'pdv-'+i,name:p.supplier+' · Kardex PDV',supplierName:p.supplier,historical:true,date:sourceDate||products.reduce((d,q)=>q.historyDate>d?q.historyDate:d,''),source:'Kardex PDV · '+filename,products};});
 return {providers,stats,full,sourceDate,unique:new Set(providers.flatMap(p=>p.products.map(q=>q.code))).size,references:providers.reduce((n,p)=>n+p.products.length,0)};
}
async function pdvReadFile(file){if(file.size>200e6)throw Error('El archivo excede 200 MB.');const sig=new Uint8Array(await file.slice(0,2).arrayBuffer());let stream=file.stream();if(sig[0]===31&&sig[1]===139){if(typeof DecompressionStream==='undefined')throw Error('Usa una versión reciente de Edge o Chrome para abrir respaldos comprimidos.');stream=stream.pipeThrough(new DecompressionStream('gzip'));}
 const reader=stream.getReader(),decode=new TextDecoder(),parts=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>500e6)throw Error('El respaldo descomprimido excede 500 MB.');parts.push(decode.decode(value,{stream:true}));}parts.push(decode.decode());return JSON.parse(parts.join('').replace(/^\uFEFF/,''));}finally{reader.releaseLock();}}
function pdvHistoryDetail(p,q){$('detailBody').innerHTML='<h2>'+esc(q.name)+'</h2><p>'+esc(p.supplierName)+' · '+esc(q.code)+'</p><div class="notice">Costo histórico de entradas del Kardex. No confirma existencia, promoción ni precio actual del proveedor.</div><div class="analysisgrid">'+[['Último costo real / pza',money(q.base)],['Última compra',q.historyDate],['Costo menor registrado',money(q.historyMin)],['Costo mayor registrado',money(q.historyMax)],['Costo promedio ponderado',money(q.historyAvg)],['Registros de entrada / piezas',q.purchaseCount+' / '+q.historyQty]].map(([label,value])=>'<div class="mini"><h3>'+esc(label)+'</h3><strong>'+esc(value)+'</strong></div>').join('')+'</div><p class="fine">'+esc(p.source)+'</p>';$('detailDialog').showModal();}
function pdvInit(){
 let preview=null,busy=false;
 const dialog=$('pdvDialog'),status=$('pdvStatus'),file=$('pdvFile'),read=$('pdvRead'),apply=$('pdvApply');
 $('pdvBtn').onclick=()=>{preview=null;file.value='';status.textContent='Selecciona el respaldo .json o .mxbak.';apply.disabled=true;dialog.showModal();};
 $('pdvClose').onclick=()=>{if(!busy)dialog.close();};
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 file.onchange=()=>{preview=null;apply.disabled=true;status.textContent='Pulsa Leer Kardex para verificar los registros.';};
 read.onclick=async()=>{if(!file.files[0])return status.textContent='Selecciona un archivo primero.';busy=true;read.disabled=true;file.disabled=true;$('pdvClose').disabled=true;apply.disabled=true;preview=null;status.textContent='Leyendo y descomprimiendo el respaldo…';try{const f=file.files[0],root=await pdvReadFile(f);status.textContent='Extrayendo costos de entradas del Kardex…';await new Promise(r=>setTimeout(r,20));preview=pdvAggregate(root,f.name);let a=preview;status.innerHTML='<strong>'+a.stats.valid.toLocaleString('es-MX')+' entradas válidas · '+a.unique.toLocaleString('es-MX')+' códigos · '+a.providers.length+' proveedores</strong><br>'+a.stats.scanned.toLocaleString('es-MX')+' movimientos revisados · '+a.stats.omitted+' entradas omitidas (sin costo válido, transferencia o datos incompletos).<br>'+a.references+' referencias de costo por proveedor y código.<br>'+ (a.full?'Fuente: tabla completa del Kardex (base operativa SQLite).':'Fuente: Kardex del JSON; puede contener solo el historial resumido.')+'<br>'+a.providers.map(p=>esc(p.supplierName)+' ('+p.products.length+')').join(' · ');apply.disabled=!a.providers.length;}catch(e){status.textContent='No se pudo leer el respaldo: '+e.message;}finally{busy=false;read.disabled=false;file.disabled=false;$('pdvClose').disabled=false;}};
 apply.onclick=()=>{if(!preview?.providers.length)return;if(pdvReferences().length&&!confirm('¿Reemplazar las referencias anteriores del Kardex? No se modificarán tus catálogos de precios, carritos ni pedidos.'))return;const old=state.pdvProviders;state.pdvProviders=preview.providers;catalogScope='';page=comparePage=0;if(!save()){if(old)state.pdvProviders=old;else delete state.pdvProviders;status.textContent='No hay espacio local para guardar las referencias. No se modificaron tus datos anteriores.';return;}tab='compare';dialog.close();renderAll();toast('Kardex PDV cargado: '+preview.providers.length+' proveedores históricos.');preview=null;};
}
document.addEventListener('DOMContentLoaded',pdvInit);
