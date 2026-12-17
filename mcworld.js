/* ============================================================
   mcworld.js — Editor de mundos Bedrock (.mcworld) para NBT Inspector
   - Lee el zip, la base LevelDB (db/), y edita jugador / inventario / claves NBT
   - Reexporta un .mcworld con la DB reescrita (un solo .ldb + MANIFEST nuevo)
   Uso: <script src="mcworld.js"></script> antes de </body>
   ============================================================ */
(function(root){
"use strict";

const TAG={END:0,BYTE:1,SHORT:2,INT:3,LONG:4,FLOAT:5,DOUBLE:6,BYTE_ARRAY:7,STRING:8,LIST:9,COMPOUND:10,INT_ARRAY:11,LONG_ARRAY:12};
const TNAME=["end","byte","short","int","long","float","double","byteArray","string","list","compound","intArray","longArray"];

/* ---------------- buffer de escritura ---------------- */
class W{
  constructor(n){this.b=new Uint8Array(n||256);this.dv=new DataView(this.b.buffer);this.n=0;}
  _e(k){const need=this.n+k;if(need>this.b.length){let c=this.b.length*2;while(c<need)c*=2;const nb=new Uint8Array(c);nb.set(this.b.subarray(0,this.n));this.b=nb;this.dv=new DataView(nb.buffer);}}
  u8(v){this._e(1);this.b[this.n++]=v&255;}
  u16(v){this._e(2);this.dv.setUint16(this.n,v,true);this.n+=2;}
  u32(v){this._e(4);this.dv.setUint32(this.n,v>>>0,true);this.n+=4;}
  i16(v){this._e(2);this.dv.setInt16(this.n,v,true);this.n+=2;}
  i32(v){this._e(4);this.dv.setInt32(this.n,v,true);this.n+=4;}
  i64(v){this._e(8);this.dv.setBigInt64(this.n,BigInt(v),true);this.n+=8;}
  f32(v){this._e(4);this.dv.setFloat32(this.n,v,true);this.n+=4;}
  f64(v){this._e(8);this.dv.setFloat64(this.n,v,true);this.n+=8;}
  bytes(a){this._e(a.length);this.b.set(a,this.n);this.n+=a.length;}
  varint(v){while(v>=128){this.u8((v%128)|128);v=Math.floor(v/128);}this.u8(v);}
  out(){return this.b.slice(0,this.n);}
}

/* ---------------- CRC ---------------- */
function mkTable(poly){const t=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let k=0;k<8;k++)c=(c&1)?(poly^(c>>>1)):(c>>>1);t[i]=c>>>0;}return t;}
const T32=mkTable(0xEDB88320), T32C=mkTable(0x82F63B78);
function crc32(u8){let c=0xFFFFFFFF;for(let i=0;i<u8.length;i++)c=T32[(c^u8[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
function crc32cMasked(...parts){
  let c=0xFFFFFFFF;
  for(const p of parts)for(let i=0;i<p.length;i++)c=T32C[(c^p[i])&255]^(c>>>8);
  c=(c^0xFFFFFFFF)>>>0;
  return ((((c>>>15)|(c<<17))+0xa282ead8)>>>0);
}

/* ---------------- NBT little-endian (Bedrock) ---------------- */
function nbtRead(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const td=new TextDecoder(); let o=0;
  const need=n=>{if(o+n>u8.length)throw new Error("eof");};
  const str=()=>{need(2);const l=dv.getUint16(o,true);o+=2;need(l);const s=td.decode(u8.subarray(o,o+l));o+=l;return s;};
  const len=()=>{need(4);const l=dv.getInt32(o,true);o+=4;if(l<0||l>u8.length-o)throw new Error("len");return l;};
  function pay(t,d){
    if(d>64)throw new Error("deep");
    switch(t){
      case 1:need(1);return dv.getInt8(o++);
      case 2:{need(2);const v=dv.getInt16(o,true);o+=2;return v;}
      case 3:{need(4);const v=dv.getInt32(o,true);o+=4;return v;}
      case 4:{need(8);const v=dv.getBigInt64(o,true);o+=8;return v;}
      case 5:{need(4);const v=dv.getFloat32(o,true);o+=4;return v;}
      case 6:{need(8);const v=dv.getFloat64(o,true);o+=8;return v;}
      case 7:{const n=len();need(n);const a=new Array(n);for(let i=0;i<n;i++)a[i]=dv.getInt8(o++);return a;}
      case 8:return str();
      case 9:{need(1);const it=u8[o++];const n=len();if(it===0&&n>0)throw new Error("list");if(it>12)throw new Error("type");const items=new Array(n);for(let i=0;i<n;i++)items[i]=pay(it,d+1);return {itemType:it,items};}
      case 10:{const e=[];for(;;){need(1);const tt=u8[o++];if(tt===0)break;if(tt>12)throw new Error("type");const name=str();e.push({type:tt,name,value:pay(tt,d+1)});}return e;}
      case 11:{const n=len();need(n*4);const a=new Array(n);for(let i=0;i<n;i++){a[i]=dv.getInt32(o,true);o+=4;}return a;}
      case 12:{const n=len();need(n*8);const a=new Array(n);for(let i=0;i<n;i++){a[i]=dv.getBigInt64(o,true);o+=8;}return a;}
      default:throw new Error("type");
    }
  }
  const roots=[];
  while(o<u8.length){
    if(u8[o++]!==10)throw new Error("no compound");
    const name=str();roots.push({type:10,name,value:pay(10,0)});
  }
  if(!roots.length)throw new Error("vacío");
  return roots;
}
function nbtWrite(roots){
  const w=new W(1024),te=new TextEncoder();
  const str=s=>{const b=te.encode(s==null?"":s);w.u16(b.length);w.bytes(b);};
  function pay(t,v){
    switch(t){
      case 1:w.u8(v);break;
      case 2:w.i16(v);break;
      case 3:w.i32(v);break;
      case 4:w.i64(v);break;
      case 5:w.f32(v);break;
      case 6:w.f64(v);break;
      case 7:w.i32(v.length);for(const x of v)w.u8(x);break;
      case 8:str(v);break;
      case 9:w.u8(v.itemType);w.i32(v.items.length);for(const it of v.items)pay(v.itemType,it);break;
      case 10:for(const e of v){w.u8(e.type);str(e.name);pay(e.type,e.value);}w.u8(0);break;
      case 11:w.i32(v.length);for(const x of v)w.i32(x);break;
      case 12:w.i32(v.length);for(const x of v)w.i64(x);break;
      default:throw new Error("tipo "+t);
    }
  }
  for(const r of roots){w.u8(10);str(r.name);pay(10,r.value);}
  return w.out();
}

/* ---------------- compresión (streams del navegador / Node) ---------------- */
async function streamOp(u8,stream){
  const s=new Blob([u8]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const inflateRaw=u=>streamOp(u,new DecompressionStream("deflate-raw"));
const inflateZlib=u=>streamOp(u,new DecompressionStream("deflate"));
const deflateRaw=u=>streamOp(u,new CompressionStream("deflate-raw"));

function snappyDecompress(src){
  let p=0,len=0,shift=0;
  for(;;){const b=src[p++];len|=(b&127)<<shift;if(!(b&128))break;shift+=7;}
  const out=new Uint8Array(len);let o=0;
  while(p<src.length){
    const tag=src[p++],t=tag&3;
    if(t===0){
      let l=tag>>>2;
      if(l<60)l+=1;else{const nb=l-59;l=0;for(let i=0;i<nb;i++)l|=src[p++]<<(8*i);l+=1;}
      out.set(src.subarray(p,p+l),o);p+=l;o+=l;
    }else{
      let l,off;
      if(t===1){l=((tag>>>2)&7)+4;off=((tag>>>5)<<8)|src[p++];}
      else if(t===2){l=(tag>>>2)+1;off=src[p]|(src[p+1]<<8);p+=2;}
      else{l=(tag>>>2)+1;off=src[p]|(src[p+1]<<8)|(src[p+2]<<16)|(src[p+3]<<24);p+=4;}
      for(let i=0;i<l;i++){out[o]=out[o-off];o++;}
    }
  }
  return out;
}

/* ---------------- ZIP ---------------- */
async function zipRead(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  let e=-1;
  for(let i=u8.length-22;i>=Math.max(0,u8.length-65557);i--){if(dv.getUint32(i,true)===0x06054b50){e=i;break;}}
  if(e<0)throw new Error("No es un archivo ZIP/.mcworld válido.");
  const n=dv.getUint16(e+10,true);let p=dv.getUint32(e+16,true);
  const td=new TextDecoder(),entries=[];
  for(let i=0;i<n;i++){
    if(dv.getUint32(p,true)!==0x02014b50)throw new Error("Directorio central del ZIP dañado.");
    const flags=dv.getUint16(p+8,true),method=dv.getUint16(p+10,true),time=dv.getUint16(p+12,true),date=dv.getUint16(p+14,true);
    const crc=dv.getUint32(p+16,true),csize=dv.getUint32(p+20,true),usize=dv.getUint32(p+24,true);
    const nl=dv.getUint16(p+28,true),el=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),lho=dv.getUint32(p+42,true);
    if(csize===0xFFFFFFFF||usize===0xFFFFFFFF||lho===0xFFFFFFFF)throw new Error("ZIP64 no soportado.");
    const name=td.decode(u8.subarray(p+46,p+46+nl));
    const lnl=dv.getUint16(lho+26,true),lel=dv.getUint16(lho+28,true),ds=lho+30+lnl+lel;
    entries.push({name,flags,method,time,date,crc,csize,usize,raw:u8.subarray(ds,ds+csize)});
    p+=46+nl+el+cl;
  }
  return entries;
}
async function zipExtract(en){
  if(en.method===0)return en.raw;
  if(en.method===8)return inflateRaw(en.raw);
  throw new Error("Método de compresión ZIP no soportado: "+en.method);
}
function dosNow(){const d=new Date();return{time:(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1),date:((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate()};}
async function zipItem(name,bytes,compress){
  const crc=crc32(bytes);let method=0,raw=bytes;
  if(compress&&bytes.length>64){const c=await deflateRaw(bytes);if(c.length<bytes.length){method=8;raw=c;}}
  const d=dosNow();
  return{name,flags:0x800,method,time:d.time,date:d.date,crc,csize:raw.length,usize:bytes.length,raw};
}
function zipWrite(items){
  const w=new W(1<<20),te=new TextEncoder(),cen=[];
  for(const it of items){
    const nb=te.encode(it.name),off=w.n;
    w.u32(0x04034b50);w.u16(20);w.u16(it.flags&~8);w.u16(it.method);w.u16(it.time);w.u16(it.date);
    w.u32(it.crc);w.u32(it.csize);w.u32(it.usize);w.u16(nb.length);w.u16(0);w.bytes(nb);w.bytes(it.raw);
    cen.push({it,nb,off});
  }
  const cs=w.n;
  for(const {it,nb,off} of cen){
    w.u32(0x02014b50);w.u16(20);w.u16(20);w.u16(it.flags&~8);w.u16(it.method);w.u16(it.time);w.u16(it.date);
    w.u32(it.crc);w.u32(it.csize);w.u32(it.usize);w.u16(nb.length);w.u16(0);w.u16(0);w.u16(0);w.u16(0);w.u32(0);w.u32(off);w.bytes(nb);
  }
  const csz=w.n-cs;
  w.u32(0x06054b50);w.u16(0);w.u16(0);w.u16(cen.length);w.u16(cen.length);w.u32(csz);w.u32(cs);w.u16(0);
  return w.out();
}

/* ---------------- LevelDB: lectura ---------------- */
let VP=0;
function rv(u8,p){let r=0,m=1;for(;;){const b=u8[p++];r+=(b&127)*m;if(b<128)break;m*=128;}VP=p;return r;}
const LAT=new TextDecoder("latin1");
const ks=u=>LAT.decode(u);

function parseBlock(b,cb){
  const dv=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const nr=dv.getUint32(b.length-4,true),end=b.length-4-4*nr;
  let p=0,key=new Uint8Array(0);
  while(p<end){
    const sh=rv(b,p);p=VP;const ns=rv(b,p);p=VP;const vl=rv(b,p);p=VP;
    const nk=new Uint8Array(sh+ns);nk.set(key.subarray(0,sh));nk.set(b.subarray(p,p+ns),sh);p+=ns;
    key=nk;cb(key,b.subarray(p,p+vl));p+=vl;
  }
}
async function readBlockAt(u8,off,size){
  const type=u8[off+size],raw=u8.subarray(off,off+size);
  if(type===0)return raw;
  if(type===1)return snappyDecompress(raw);
  if(type===2)return inflateZlib(raw);
  if(type===4)return inflateRaw(raw);
  throw new Error("Compresión de bloque LevelDB no soportada: "+type);
}
const MAGIC=[0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb];
async function readTable(u8,put){
  if(u8.length<48)throw new Error("Tabla LevelDB demasiado corta.");
  const f=u8.subarray(u8.length-48);
  for(let i=0;i<8;i++)if(f[40+i]!==MAGIC[i])throw new Error("Tabla LevelDB inválida (firma).");
  rv(f,0);rv(f,VP);const io=rv(f,VP),is=rv(f,VP);
  const idx=await readBlockAt(u8,io,is),handles=[];
  parseBlock(idx,(k,v)=>{const o=rv(v,0),s=rv(v,VP);handles.push([o,s]);});
  for(const [o,s] of handles){
    const blk=await readBlockAt(u8,o,s);
    parseBlock(blk,(ik,val)=>{
      if(ik.length<8)return;
      const n=ik.length,lo=(ik[n-8]|(ik[n-7]<<8)|(ik[n-6]<<16)|(ik[n-5]<<24))>>>0,hi=(ik[n-4]|(ik[n-3]<<8)|(ik[n-2]<<16)|(ik[n-1]<<24))>>>0;
      put(ik.subarray(0,n-8),Math.floor(lo/256)+hi*16777216,lo&255,val);
    });
  }
}
function concat(arr){let n=0;for(const a of arr)n+=a.length;const o=new Uint8Array(n);let p=0;for(const a of arr){o.set(a,p);p+=a.length;}return o;}
function readLog(u8,onRec){
  const B=32768;let pos=0,frag=null;
  while(pos<u8.length){
    const left=B-(pos%B);
    if(left<7){pos+=left;continue;}
    if(pos+7>u8.length)break;
    const len=u8[pos+4]|(u8[pos+5]<<8),type=u8[pos+6];pos+=7;
    if(type===0&&len===0)continue;
    if(pos+len>u8.length)break;
    const d=u8.subarray(pos,pos+len);pos+=len;
    if(type===1){onRec(d);frag=null;}
    else if(type===2)frag=[d];
    else if(type===3){if(frag)frag.push(d);}
    else if(type===4){if(frag){frag.push(d);onRec(concat(frag));frag=null;}}
    else break;
  }
}
function applyBatch(d,put){
  if(d.length<12)return;
  const dv=new DataView(d.buffer,d.byteOffset,d.byteLength);
  const seq=dv.getUint32(0,true)+dv.getUint32(4,true)*4294967296,cnt=dv.getUint32(8,true);let p=12;
  for(let i=0;i<cnt&&p<d.length;i++){
    const t=d[p++],kl=rv(d,p);p=VP;const k=d.subarray(p,p+kl);p+=kl;
    if(t===1){const vl=rv(d,p);p=VP;const v=d.subarray(p,p+vl);p+=vl;put(k,seq+i,1,v);}
    else put(k,seq+i,0,null);
  }
}
function parseEdit(d,st){
  let p=0;
  while(p<d.length){
    const tag=rv(d,p);p=VP;
    switch(tag){
      case 1:{const l=rv(d,p);p=VP;st.cmp=new TextDecoder().decode(d.subarray(p,p+l));p+=l;break;}
      case 2:st.log=rv(d,p);p=VP;break;
      case 3:case 4:case 9:rv(d,p);p=VP;break;
      case 5:{rv(d,p);p=VP;const l=rv(d,p);p=VP+l;break;}
      case 6:{rv(d,p);p=VP;const n=rv(d,p);p=VP;st.live.delete(n);break;}
      case 7:{rv(d,p);p=VP;const n=rv(d,p);p=VP;rv(d,p);p=VP;let l=rv(d,p);p=VP+l;l=rv(d,p);p=VP+l;st.live.add(n);break;}
      default:throw new Error("VersionEdit desconocido: "+tag);
    }
  }
}

/* ---------------- descripción de claves ---------------- */
const CHUNK_TAGS={43:"Data3D",45:"Data2D",47:"SubChunk",49:"BlockEntity",50:"Entity",54:"Finalizado",118:"Versión"};
const hexs=(u,max)=>{let s="";for(let i=0;i<Math.min(u.length,max||u.length);i++)s+=(u[i]<16?"0":"")+u[i].toString(16)+" ";return s.trim()+(max&&u.length>max?" …":"");};
function describeKey(k){
  let pr=k.length>=3;
  for(let i=0;i<k.length&&pr;i++){const c=k[i];if(c<0x20||c>0x7e)pr=false;}
  if(pr)return{kind:"text",label:String.fromCharCode.apply(null,k),nbt:true};
  const L=k.length;
  if(L===9||L===10||L===13||L===14){
    const dv=new DataView(k.buffer,k.byteOffset,k.byteLength);
    const x=dv.getInt32(0,true),z=dv.getInt32(4,true);
    let dim=0,ti=8;if(L>=13){dim=dv.getInt32(8,true);ti=12;}
    const tag=k[ti],sub=(L===10||L===14)?(k[ti+1]<<24>>24):null;
    const dn=dim===0?"Overworld":dim===1?"Nether":dim===2?"End":"Dim "+dim;
    return{kind:"chunk",label:dn+" ("+x+", "+z+") · "+(CHUNK_TAGS[tag]||("tag "+tag))+(sub!==null?" y="+sub:""),nbt:tag===49||tag===50,tag,dim};
  }
  return{kind:"bin",label:"bin "+hexs(k,24),nbt:true};
}

/* ---------------- leer mundo ---------------- */
async function readWorld(buf,fileName,status){
  status=status||function(){};
  const zip=await zipRead(buf);
  const lv=zip.find(e=>/(^|\/)level\.dat$/.test(e.name));
  if(!lv)throw new Error("No se encontró level.dat dentro del archivo. ¿Es un .mcworld de Bedrock?");
  const prefix=lv.name.slice(0,lv.name.length-"level.dat".length),dbp=prefix+"db/";
  const files=new Map();
  for(const e of zip)if(e.name.startsWith(dbp)&&!e.name.endsWith("/"))files.set(e.name.slice(dbp.length),e);
  if(!files.size)throw new Error("No se encontró la carpeta db/ dentro del mundo.");
  const get=async n=>{const e=files.get(n);return e?zipExtract(e):null;};

  let live=null,logNum=0,cmp="leveldb.BytewiseComparator";
  try{
    const cur=await get("CURRENT");let mn=cur?new TextDecoder().decode(cur).trim():null;
    if(!mn||!files.has(mn))mn=[...files.keys()].filter(n=>/^MANIFEST-/.test(n)).sort().pop();
    if(mn){const st={live:new Set(),log:0,cmp};readLog(await get(mn),r=>parseEdit(r,st));if(st.live.size){live=st.live;logNum=st.log;}cmp=st.cmp||cmp;}
  }catch(e){live=null;logNum=0;}

  const map=new Map();
  const put=(k,seq,type,val)=>{
    const s=ks(k),ex=map.get(s);
    if(!ex||seq>ex.seq)map.set(s,{key:new Uint8Array(k),value:val,seq,type});
  };
  const tables=[...files.keys()].map(n=>({n,m:/^(\d+)\.(ldb|sst)$/.exec(n)})).filter(x=>x.m).filter(x=>!live||live.has(parseInt(x.m[1],10))).sort((a,b)=>parseInt(a.m[1],10)-parseInt(b.m[1],10));
  let i=0;
  for(const t of tables){status("Leyendo tablas "+(++i)+"/"+tables.length+"…");await readTable(await get(t.n),put);}
  const logs=[...files.keys()].map(n=>({n,m:/^(\d+)\.log$/.exec(n)})).filter(x=>x.m&&parseInt(x.m[1],10)>=logNum).sort((a,b)=>parseInt(a.m[1],10)-parseInt(b.m[1],10));
  for(const l of logs){status("Leyendo registro "+l.n+"…");readLog(await get(l.n),r=>applyBatch(r,put));}

  const db=new Map();
  for(const [s,e] of map){if(e.type!==1)continue;e.meta=describeKey(e.key);db.set(s,e);}
  if(!db.size)throw new Error("La base de datos está vacía o no se pudo leer.");
  /* level.dat de Bedrock: 4 bytes versión + 4 bytes longitud + NBT little-endian */
  let level=null,levelError=null;
  try{
    const lb=await zipExtract(lv),ldv=new DataView(lb.buffer,lb.byteOffset,lb.byteLength);
    if(lb.length<9)throw new Error("level.dat vacío o demasiado corto ("+lb.length+" bytes).");
    const ver=ldv.getInt32(0,true),ln=ldv.getInt32(4,true);
    const end=(ln>0&&ln<=lb.length-8)?8+ln:lb.length;
    const body=lb.slice(8,end);
    level={version:ver,roots:nbtRead(body),dirty:false,orig:body};
  }catch(e){level=null;levelError=e&&e.message?e.message:String(e);}
  return{zip,prefix,db,cmp,level,levelError,levelEntry:lv,fileName:fileName||"world.mcworld"};
}

/* ---------------- LevelDB: escritura ---------------- */
function cmpBytes(a,b){const n=Math.min(a.length,b.length);for(let i=0;i<n;i++)if(a[i]!==b[i])return a[i]-b[i];return a.length-b.length;}
function buildBlock(entries){
  const w=new W(4096),restarts=[];let prev=null;
  entries.forEach(([k,v],i)=>{
    let sh=0;
    if(i%16===0)restarts.push(w.n);
    else{const m=Math.min(prev.length,k.length);while(sh<m&&prev[sh]===k[sh])sh++;}
    w.varint(sh);w.varint(k.length-sh);w.varint(v.length);w.bytes(k.subarray(sh));w.bytes(v);prev=k;
  });
  if(!restarts.length)restarts.push(0);
  for(const r of restarts)w.u32(r);
  w.u32(restarts.length);
  return w.out();
}
function writeBlock(w,contents){w.bytes(contents);w.u8(0);w.u32(crc32cMasked(contents,[0]));}
function logRecord(data){const w=new W(data.length+16);w.u32(crc32cMasked([1],data));w.u16(data.length);w.u8(1);w.bytes(data);return w.out();}
function buildDb(db,cmpName){
  const arr=[...db.values()].sort((a,b)=>cmpBytes(a.key,b.key));
  if(!arr.length)throw new Error("No hay claves que escribir.");
  const tw=new W(1<<20),index=[];let blk=[],sz=0,first=null,last=null;
  const ikey=k=>{const o=new Uint8Array(k.length+8);o.set(k);o[k.length]=1;o[k.length+1]=1;return o;};
  const flush=()=>{
    if(!blk.length)return;
    const off=tw.n,b=buildBlock(blk);writeBlock(tw,b);
    const h=new W(16);h.varint(off);h.varint(b.length);
    index.push([blk[blk.length-1][0],h.out()]);blk=[];sz=0;
  };
  for(const e of arr){
    const ik=ikey(e.key);if(!first)first=ik;last=ik;
    blk.push([ik,e.value]);sz+=ik.length+e.value.length+8;
    if(sz>=4096)flush();
  }
  flush();
  const mOff=tw.n,mb=buildBlock([]);writeBlock(tw,mb);
  const iOff=tw.n,ib=buildBlock(index);writeBlock(tw,ib);
  const f=new W(48);f.varint(mOff);f.varint(mb.length);f.varint(iOff);f.varint(ib.length);
  while(f.n<40)f.u8(0);f.bytes(MAGIC);tw.bytes(f.out());
  const table=tw.out(),te=new TextEncoder().encode(cmpName||"leveldb.BytewiseComparator");
  const me=new W(256);
  me.varint(1);me.varint(te.length);me.bytes(te);
  me.varint(2);me.varint(3);
  me.varint(3);me.varint(4);
  me.varint(4);me.varint(1);
  me.varint(7);me.varint(0);me.varint(2);me.varint(table.length);
  me.varint(first.length);me.bytes(first);me.varint(last.length);me.bytes(last);
  return{
    "CURRENT":new TextEncoder().encode("MANIFEST-000001\n"),
    "MANIFEST-000001":logRecord(me.out()),
    "000002.ldb":table,
    "000003.log":new Uint8Array(0)
  };
}
async function verifyDb(files,db){
  const m=new Map();
  await readTable(files["000002.ldb"],(k,seq,type,v)=>{if(type===1)m.set(ks(k),v);});
  if(m.size!==db.size)throw new Error("Verificación fallida: "+m.size+" claves escritas vs "+db.size+" esperadas.");
  for(const [k,e] of db){
    const v=m.get(k);
    if(!v||v.length!==e.value.length)throw new Error("Verificación fallida: tamaño distinto en una clave.");
    for(let i=0;i<v.length;i++)if(v[i]!==e.value[i])throw new Error("Verificación fallida: contenido distinto en una clave.");
  }
  const st={live:new Set(),log:0};
  readLog(files["MANIFEST-000001"],r=>parseEdit(r,st));
  if(!st.live.has(2)||st.log!==3)throw new Error("Verificación fallida: MANIFEST inválido.");
}
async function exportWorld(S,status){
  status=status||function(){};
  for(const e of S.db.values())if(e.p&&e.p.dirty)e.value=nbtWrite(e.p.roots);
  status("Reconstruyendo la base de datos…");
  const files=buildDb(S.db,S.cmp);
  status("Verificando la salida…");
  await verifyDb(files,S.db);
  status("Empaquetando .mcworld…");
  const dbp=S.prefix+"db/",items=[];
  let lvDirty=false;
  if(S.level&&S.levelEntry){
    lvDirty=!!S.level.dirty;
    if(!lvDirty&&S.level.orig){const nb=nbtWrite(S.level.roots),o=S.level.orig;lvDirty=nb.length!==o.length;for(let i=0;!lvDirty&&i<nb.length;i++)if(nb[i]!==o[i])lvDirty=true;}
  }
  for(const en of S.zip){
    if(en.name.startsWith(dbp))continue;
    if(lvDirty&&en===S.levelEntry)continue;
    items.push(en);
  }
  if(lvDirty){
    const body=nbtWrite(S.level.roots),hw=new W(body.length+8);
    hw.i32(S.level.version);hw.i32(body.length);hw.bytes(body);
    items.push(await zipItem(S.levelEntry.name,hw.out(),false));
    /* levelname.txt: el juego muestra este nombre en la lista de mundos, así que lo mantenemos igual al de level.dat */
    const ln=S.level.roots[0].value.find(e=>e.name==="LevelName"),ti=items.findIndex(i=>i.name===S.prefix+"levelname.txt");
    if(ln&&ti>=0)items[ti]=await zipItem(S.prefix+"levelname.txt",new TextEncoder().encode(ln.value),false);
  }
  for(const n of Object.keys(files))items.push(await zipItem(dbp+n,files[n],n.endsWith(".ldb")));
  return zipWrite(items);
}

/* ---------------- helpers puros (también disponibles en Node para pruebas) ---------------- */
const ch=(arr,name)=>arr.find(e=>e.name===name)||null;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const dimName=d=>d===0?"Overworld":d===1?"Nether":d===2?"End":"Dim "+d;
function ensureParsed(e){
  if(e.p!==undefined)return e.p;
  e.p=null;
  if(e.meta.nbt){try{e.p={roots:nbtRead(e.value),dirty:false};}catch(_){e.p=null;}}
  return e.p;
}
/* nombre y lore del ítem (Bedrock: tag.display.Name / tag.display.Lore) */
function readDisplay(it){
  const tg=it&&ch(it,"tag"),d=tg&&tg.type===10?ch(tg.value,"display"):null;
  if(!d||d.type!==10)return{name:"",lore:[]};
  const n=ch(d.value,"Name"),l=ch(d.value,"Lore");
  return{name:n&&n.type===8?n.value:"",lore:l&&l.type===9&&l.value.itemType===8?l.value.items.slice():[]};
}
function setDisplay(item,disp){
  const name=String(disp.name||"").trim(),lore=(disp.lore||[]).slice();
  while(lore.length&&!String(lore[lore.length-1]).trim())lore.pop();
  const want=!!(name||lore.length);
  let tg=ch(item,"tag");
  if(tg&&tg.type!==10)return;
  if(!tg){if(!want)return;tg={type:10,name:"tag",value:[]};item.push(tg);}
  let d=ch(tg.value,"display");
  if(d&&d.type!==10)return;
  if(!d&&want){d={type:10,name:"display",value:[]};tg.value.push(d);}
  if(d){
    d.value=d.value.filter(e=>e.name!=="Name"&&e.name!=="Lore");
    if(name)d.value.push({type:8,name:"Name",value:name});
    if(lore.length)d.value.push({type:9,name:"Lore",value:{itemType:8,items:lore}});
    if(!d.value.length)tg.value.splice(tg.value.indexOf(d),1);
  }
  if(!tg.value.length)item.splice(item.indexOf(tg),1);
}
/* contenedores: block entities (clave de chunk con tag 49) que tienen una lista Items */
const CONT_SLOTS={chest:27,trappedchest:27,barrel:27,shulkerbox:27,hopper:5,dispenser:9,dropper:9,furnace:3,blastfurnace:3,smoker:3,brewingstand:5,chiseledbookshelf:6,crafter:9};
function slotCountFor(id,items){
  const k=String(id||"").toLowerCase().replace(/[^a-z]/g,"");
  let mx=-1;for(const it of items){const s=Array.isArray(it)&&ch(it,"Slot");if(s&&Number(s.value)>mx)mx=Number(s.value);}
  const base=CONT_SLOTS[k]||Math.max(9,Math.ceil((mx+1)/9)*9);
  return Math.max(base,mx+1);
}
function findContainers(db){
  const out=[];
  for(const e of db.values()){
    if(!e.meta||e.meta.kind!=="chunk"||e.meta.tag!==49)continue;
    const p=ensureParsed(e);if(!p)continue;
    p.roots.forEach(r=>{
      const l=ch(r.value,"Items");
      if(!l||l.type!==9||(l.value.itemType!==10&&l.value.items.length))return;
      const g=n=>{const x=ch(r.value,n);return x?Number(x.value):0;},idE=ch(r.value,"id");
      out.push({ent:e,root:r.value,id:idE?String(idE.value):"?",x:g("x"),y:g("y"),z:g("z"),dim:e.meta.dim});
    });
  }
  return out;
}

const core={TAG,TNAME,nbtRead,nbtWrite,zipRead,zipExtract,zipWrite,zipItem,readWorld,exportWorld,buildDb,verifyDb,readTable,readLog,snappyDecompress,describeKey,readDisplay,setDisplay,findContainers,slotCountFor,ensureParsed,dimName,crc32,crc32cMasked,logRecord,W};
if(typeof module!=="undefined"&&module.exports)module.exports=core;
root.MCW=core;

/* ============================================================
   INTERFAZ (solo navegador)
   ============================================================ */
if(typeof document==="undefined")return;

let S=null,tab="player",curKey="~local_player",keyFilter={q:"",cat:"all",limit:150},selKey=null;

function h(tag,props){
  const e=document.createElement(tag);
  if(props)for(const k in props){
    const v=props[k];
    if(v==null||v===false)continue;
    if(k==="class")e.className=v;
    else if(k==="text")e.textContent=v;
    else if(k==="value")e.value=v;
    else if(k==="disabled")e.disabled=true;
    else if(k.slice(0,2)==="on")e.addEventListener(k.slice(2),v);
    else e.setAttribute(k,v);
  }
  for(let i=2;i<arguments.length;i++){
    const c=arguments[i];
    (Array.isArray(c)?c:[c]).forEach(x=>{if(x==null||x===false)return;e.append(x.nodeType?x:document.createTextNode(String(x)));});
  }
  return e;
}
const css=`
#bdbPanel{margin-top:26px;}
.bdb-list{max-height:380px;overflow:auto;border:1px solid var(--line);border-radius:6px;background:var(--panel);margin-top:10px;}
.bdb-row{display:flex;gap:8px;align-items:center;padding:8px 10px;border-left:2px solid transparent;cursor:pointer;font-family:var(--mono);font-size:12.5px;color:var(--ink);}
.bdb-row:hover{background:var(--panel-2);border-left-color:var(--line-bright);}
.bdb-row.sel{background:var(--panel-2);border-left-color:var(--diamond);}
.bdb-row .sz{margin-left:auto;color:var(--ink-faint);font-size:11px;white-space:nowrap;}
.bdb-row .lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.bdb-detail{margin-top:14px;padding:12px;border:1px solid var(--line);border-radius:6px;background:var(--void-2);}
.bdb-detail pre{margin:0;font-family:var(--mono);font-size:11.5px;color:var(--ink-dim);white-space:pre-wrap;word-break:break-all;max-height:300px;overflow:auto;}
.bdb-filters{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;}
.bdb-filters input,.bdb-filters select,.bdb-sel{font-family:var(--mono);font-size:12.5px;background:var(--panel-2);border:1px solid var(--line);color:var(--ink);border-radius:5px;padding:8px 10px;}
.bdb-filters input{flex:1 1 160px;min-width:0;}
.bdb-warn{margin:0 0 16px;}
.slot-editor-box{max-height:92vh;overflow:auto;}
.ench-box{margin-bottom:12px;}
.ench-box>label{display:block;font-family:var(--mono);font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-faint);margin-bottom:6px;}
.ench-row{display:flex;gap:6px;align-items:center;margin-bottom:6px;}
.ench-row select,.ench-row input{font-family:var(--mono);font-size:12.5px;background:var(--panel-2);border:1px solid var(--line);color:var(--ink);border-radius:5px;padding:8px;min-width:0;}
.ench-row select,.ench-row input[type=text]{flex:1 1 auto;width:auto;color:var(--ink);}
.ench-row input{width:72px;flex:0 0 auto;color:var(--gold);}
.sv-field textarea{font-family:var(--mono);font-size:13px;background:transparent;border:none;color:var(--ink);padding:0;resize:vertical;}
.sv-field textarea:focus{outline:none;}
.chips{display:flex;flex-wrap:wrap;gap:4px;margin:-4px 0 12px;}
.chip{padding:5px 7px;font-size:11px;font-family:var(--mono);min-width:36px;justify-content:center;border-radius:4px;box-shadow:none;top:0;}
.chip:active{top:0;box-shadow:none;}
.ench-hint{font-family:var(--mono);font-size:10.5px;color:var(--ink-faint);margin-top:6px;line-height:1.4;}
`;

const msgErr=t=>{document.getElementById("errBox").innerHTML='<div class="err">'+esc(t)+"</div>";};
const msgWarn=t=>{document.getElementById("warnBox").innerHTML=t?'<div class="warn">'+esc(t)+"</div>":"";};
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

/* ---- helpers NBT ---- */
function setNum(ref,raw){
  switch(ref.type){
    case 1:{const v=parseInt(raw,10);if(!isNaN(v))ref.value=clamp(v,-128,127);break;}
    case 2:{const v=parseInt(raw,10);if(!isNaN(v))ref.value=clamp(v,-32768,32767);break;}
    case 3:{const v=parseInt(raw,10);if(!isNaN(v))ref.value=clamp(v,-2147483648,2147483647);break;}
    case 4:{const t=String(raw).trim();if(/^-?\d+$/.test(t))ref.value=BigInt(t);break;}
    case 5:case 6:{const v=parseFloat(raw);if(!isNaN(v))ref.value=v;break;}
    case 8:ref.value=String(raw);break;
  }
}
function defVal(t){
  switch(t){case 4:return 0n;case 7:case 11:case 12:return [];case 8:return "";case 9:return{itemType:1,items:[]};case 10:return [];default:return 0;}
}
function listRef(list,i){return{type:list.itemType,get value(){return list.items[i];},set value(v){list.items[i]=v;}};}

function markDirty(e){if(e.p)e.p.dirty=true;updateMeta();}
function dirtyCount(){let n=0;for(const e of S.db.values())if(e.p&&e.p.dirty)n++;return n+(S.deleted||0)+(S.level&&S.level.dirty?1:0);}

/* ---- panel ---- */
let panel,metaEl,bodyEl,tabBtns={};
function buildPanel(){
  if(panel)return;
  const st=document.createElement("style");st.textContent=css;document.head.appendChild(st);
  metaEl=h("span",{class:"meta"});
  const exportBtn=h("button",{class:"primary",id:"bdbExport",onclick:doExport,text:"Exportar .mcworld"});
  const closeBtn=h("button",{class:"ghost",onclick:closeWorld,text:"Cerrar mundo"});
  const toolbar=h("div",{class:"toolbar"},metaEl,h("span",{class:"pill bedrock",text:"Bedrock · mundo"}),exportBtn,closeBtn);
  const tabbar=h("div",{class:"tabbar"});
  [["world","🌍 Mundo"],["player","🧍 Jugador"],["inv","🎒 Inventario"],["cont","📦 Contenedores"],["keys","🗝️ Claves (DB)"],["ltree","🌳 level.dat"]].forEach(([id,t])=>{
    const b=h("button",{class:"tab-btn",type:"button",text:t,onclick:()=>{tab=id;renderBody();}});tabBtns[id]=b;tabbar.append(b);
  });
  bodyEl=h("div",{class:"special-view"});
  panel=h("section",{id:"bdbPanel",style:"display:none"},
    h("section",{class:"intro-row"},h("span",{class:"label",text:"03 · mundo bedrock (.mcworld)"}),h("span",{class:"rule"})),
    h("div",{class:"warn bdb-warn",text:"Haz un respaldo de tu mundo antes de importar el archivo editado. Editar la base de datos puede corromper el mundo si algo sale mal."}),
    toolbar,tabbar,bodyEl);
  document.querySelector("main").append(panel);
}
function hidePanel(){if(panel)panel.style.display="none";S=null;msgWarn("");}
function closeWorld(){const lk=S&&S.linked;hidePanel();if(lk){const rb=document.getElementById("btnReload");if(rb)rb.click();}}
function updateMeta(){
  if(!S||!metaEl)return;
  metaEl.innerHTML="archivo: <b>"+esc(S.fileName)+"</b> · claves: <b>"+S.db.size+"</b> · cambios: <b>"+dirtyCount()+"</b>";
}
function renderBody(){
  for(const k in tabBtns)tabBtns[k].classList.toggle("active",k===tab);
  bodyEl.replaceChildren();
  updateMeta();
  if(tab==="world")renderWorld();
  else if(tab==="player")renderPlayer();
  else if(tab==="inv")renderInventory();
  else if(tab==="cont")renderContainers();
  else if(tab==="ltree")renderLevelTree();
  else renderKeys();
}

/* ---- mundo (level.dat) ---- */
function markLevel(){if(S.level)S.level.dirty=true;updateMeta();}
function noLevel(){bodyEl.append(h("div",{class:"sv-note",text:"No se pudo leer el level.dat de este mundo."+(S.levelError?" Detalle: "+S.levelError:"")}));}
function renderWorld(){
  if(!S.level)return noLevel();
  const root=S.level.roots[0].value;
  const f=(l,n,o)=>field(l,ch(root,n),markLevel,o);
  const yn=[[0,"No"],[1,"Sí"]];
  const b=(l,n)=>f(l,n,{select:yn});
  const sec=(t,fields)=>h("div",{class:"sv-section"},h("div",{class:"sv-title",text:t}),h("div",{class:"sv-grid"},fields));
  bodyEl.append(
    sec("Identidad del mundo",[f("Nombre del mundo","LevelName"),f("Semilla (seed)","RandomSeed"),f("Tiempo total (ticks)","Time"),f("Tick actual","currentTick")]),
    sec("Modo y dificultad",[
      f("Modo de juego","GameType",{select:[[0,"Survival"],[1,"Creative"],[2,"Adventure"]]}),
      f("Dificultad","Difficulty",{select:[[0,"Peaceful"],[1,"Easy"],[2,"Normal"],[3,"Hard"]]}),
      b("Hardcore","IsHardcore"),b("Trucos (cheats)","cheatsEnabled"),b("Comandos activados","commandsEnabled")]),
    sec("Punto de reaparición (spawn)",[f("Spawn X","SpawnX"),f("Spawn Y","SpawnY"),f("Spawn Z","SpawnZ"),f("Radio de aparición","spawnradius")]),
    sec("Reglas del juego",[
      b("Mantener inventario","keepinventory"),b("Mostrar coordenadas","showcoordinates"),b("Mostrar días jugados","showdaysplayed"),
      b("Ciclo de día","dodaylightcycle"),b("Ciclo de clima","doweathercycle"),b("Aparición de mobs","domobspawning"),
      b("Destrucción por mobs","mobgriefing"),b("PvP","pvp"),b("Daño por caída","falldamage"),b("Daño por fuego","firedamage"),
      b("Daño por ahogo","drowningdamage"),b("Daño por congelación","freezedamage"),b("TNT explota","tntexplodes"),
      b("Reaparición inmediata","doimmediaterespawn"),b("Regeneración natural","naturalregeneration"),b("Insomnio (phantoms)","doinsomnia"),
      f("Velocidad de ticks aleatorios","randomtickspeed"),f("% de jugadores durmiendo","playerssleepingpercentage")]),
    h("div",{class:"sv-note",text:"Todo lo demás del level.dat (experimentos, abilities, etc.) está en la pestaña level.dat. Si cambias el modo de juego aquí, el jugador conserva el suyo propio (pestaña Jugador)."}));
}
function renderLevelTree(){
  if(!S.level)return noLevel();
  const ctx={dirty:markLevel},tw=h("div",{class:"tree-wrap",style:"font-size:12.5px"});
  S.level.roots.forEach(r=>tw.append(treeNode(r,ctx,null)));
  bodyEl.append(tw);
}

/* ---- jugador ---- */
function playerEntries(){
  return [...S.db.values()].filter(e=>e.meta.kind==="text"&&(e.meta.label==="~local_player"||/^player_/.test(e.meta.label)));
}
function playerSummary(e){
  const p=ensureParsed(e);if(!p)return "";
  const r=p.roots[0].value,lv=ch(r,"PlayerLevel"),pos=ch(r,"Pos"),dm=ch(r,"DimensionId"),parts=[];
  if(lv)parts.push("Nv "+lv.value);
  if(dm)parts.push(dimName(Number(dm.value)));
  if(pos&&pos.type===9&&pos.value.items.length>=3)parts.push("("+pos.value.items.slice(0,3).map(v=>Math.round(v)).join(", ")+")");
  return parts.join(" · ");
}
function playerLabel(e){const l=e.meta.label;return l==="~local_player"?"Jugador local":l.length>30?l.slice(0,22)+"…"+l.slice(-6):l;}
function playerSelector(ents){
  const wrap=h("div",{style:"margin-bottom:16px;display:flex;gap:8px;flex-wrap:wrap"});
  const sel=h("select",{class:"bdb-sel",style:"flex:1 1 220px;min-width:0",onchange:e=>{if(e.target.value){curKey=e.target.value;renderBody();}}});
  const fill=q=>{
    sel.replaceChildren();
    const ql=String(q||"").trim().toLowerCase();
    const list=ents.filter(e=>!ql||e.meta.label===curKey||(e.meta.label+" "+playerSummary(e)).toLowerCase().includes(ql));
    list.forEach(e=>{const sm=playerSummary(e);sel.append(h("option",{value:e.meta.label,text:playerLabel(e)+(sm?" — "+sm:""),selected:e.meta.label===curKey?"selected":null}));});
    if(!list.length)sel.append(h("option",{value:"",text:"(sin resultados)"}));
  };
  fill("");
  if(ents.length>3){
    const q=h("input",{class:"bdb-sel",placeholder:"buscar entre "+ents.length+" jugadores…",style:"flex:1 1 140px;min-width:0"});
    q.addEventListener("input",()=>fill(q.value));wrap.append(q);
  }
  wrap.append(sel);
  return wrap;
}
function getPlayer(){
  const ents=playerEntries();
  if(!ents.length){bodyEl.append(h("div",{class:"sv-note",text:"No se encontró ningún jugador (~local_player) en la base de datos. Abre el mundo en Minecraft al menos una vez y vuelve a exportarlo."}));return null;}
  let ent=ents.find(e=>e.meta.label===curKey);
  if(!ent){ent=ents[0];curKey=ent.meta.label;}
  const p=ensureParsed(ent);
  if(!p){bodyEl.append(playerSelector(ents),h("div",{class:"sv-note",text:"No se pudo interpretar el NBT de este jugador."}));return null;}
  bodyEl.append(playerSelector(ents));
  return{ent,root:p.roots[0].value};
}
function field(label,ref,onchg,opts){
  opts=opts||{};
  const w=h("div",{class:"sv-field"+(ref?"":" missing")},h("label",{text:label}));
  if(!ref){w.append(h("input",{disabled:true,value:"no encontrado"}));return w;}
  if(opts.select){
    const sel=h("select");
    const o=opts.select.slice();
    if(!o.some(x=>String(x[0])===String(ref.value)))o.push([ref.value,String(ref.value)]);
    o.forEach(([v,t])=>sel.append(h("option",{value:v,text:t,selected:String(v)===String(ref.value)?"selected":null})));
    sel.addEventListener("change",()=>{setNum(ref,sel.value);onchg();});
    w.append(sel);return w;
  }
  const inp=h("input",{class:ref.type===8?"str":"num",value:ref.type===4?String(ref.value):ref.value});
  inp.addEventListener("input",()=>{setNum(ref,inp.value);onchg();});
  w.append(inp);return w;
}
const ATTR={
  "minecraft:health":"Salud","minecraft:player.hunger":"Hambre","minecraft:player.saturation":"Saturación",
  "minecraft:player.level":"Nivel (atributo)","minecraft:player.experience":"Progreso de XP (atributo)","minecraft:movement":"Velocidad"
};
/* Minecraft omite Current/Max cuando valen lo mismo que Base/DefaultMax: leemos el valor de respaldo y creamos la entrada al editar */
function attrRef(it,name,fallback){
  const e=ch(it,name);if(e)return e;
  const b=ch(it,fallback);if(!b)return null;
  return{type:5,
    get value(){const x=ch(it,name);return x?x.value:b.value;},
    set value(v){const x=ch(it,name);if(x)x.value=v;else it.push({type:5,name,value:v});}};
}
/* ---- efectos activos (ActiveEffects) ---- */
/* IDs de Bedrock. Se omiten los instantáneos (curación/daño/saturación instantáneos), que no tienen sentido con duración. */
const EFFECTS=[[1,"Velocidad"],[2,"Lentitud"],[3,"Prisa"],[4,"Fatiga de minería"],[5,"Fuerza"],[8,"Salto mejorado"],[9,"Náusea"],
  [10,"Regeneración"],[11,"Resistencia"],[12,"Resistencia al fuego"],[13,"Respiración acuática"],[14,"Invisibilidad"],[15,"Ceguera"],
  [16,"Visión nocturna"],[17,"Hambre"],[18,"Debilidad"],[19,"Veneno"],[20,"Wither"],[21,"Salud mejorada"],[22,"Absorción"],[23,"Saturación"],
  [24,"Levitación"],[25,"Veneno mortal"],[26,"Poder del conducto"],[27,"Caída lenta"],[28,"Mal presagio"],[29,"Héroe de la aldea"],
  [30,"Oscuridad"],[31,"Presagio de prueba"],[32,"Carga de viento"],[33,"Tejido"],[34,"Supurante"],[35,"Infestado"],[36,"Presagio de asedio"]];
const EFFECT_NAMES=Object.fromEntries(EFFECTS.concat([[6,"Curación instantánea"],[7,"Daño instantáneo"]]));
const DUR_KEYS=["Duration","DurationEasy","DurationHard","DurationNormal"];
/* nivel (1–256) <-> byte con signo del NBT (amplificador = nivel-1) */
const ampToLevel=b=>((b%256)+256)%256+1;
const levelToAmp=l=>{const a=clamp(Math.round(l),1,256)-1;return a>127?a-256:a;};
function newEffect(id,level,ticks,particles){
  const e=[
    {type:1,name:"Ambient",value:0},
    {type:1,name:"Amplifier",value:levelToAmp(level)},
    {type:1,name:"DisplayOnScreenTextureAnimation",value:0}];
  DUR_KEYS.forEach(k=>e.push({type:3,name:k,value:ticks}));
  e.push({type:10,name:"FactorCalculationData",value:[
    {type:5,name:"factor_current",value:0},{type:5,name:"factor_previous",value:0},
    {type:5,name:"factor_start",value:0},{type:5,name:"factor_target",value:0},
    {type:1,name:"had_applied",value:0},{type:1,name:"had_last_tick",value:0},
    {type:3,name:"padding_duration",value:0},{type:3,name:"ticks_active",value:0}]});
  e.push({type:1,name:"Id",value:id},{type:1,name:"ShowParticles",value:particles?1:0});
  return e;
}
function setEffectField(e,name,type,v){
  const f=ch(e,name);if(f)f.value=v;else e.push({type,name,value:v});
}
function setEffectDuration(e,ticks){DUR_KEYS.forEach(k=>setEffectField(e,k,3,ticks));}
/* devuelve la lista de efectos; si create=true la crea cuando no existe */
function effectList(root,create){
  let ae=ch(root,"ActiveEffects");
  if(!ae||ae.type!==9){
    if(!create)return null;
    if(ae)root.splice(root.indexOf(ae),1);
    ae={type:9,name:"ActiveEffects",value:{itemType:10,items:[]}};root.unshift(ae);
  }
  if(ae.value.itemType!==10){ae.value.itemType=10;ae.value.items=[];}
  return ae.value;
}
function renderEffects(ent,root){
  const chg=()=>markDirty(ent);
  const redraw=()=>{chg();renderBody();};
  const sec=h("div",{class:"sv-section"},h("div",{class:"sv-title",text:"Efectos activos"}));
  const lst=effectList(root,false);
  const items=lst?lst.items.filter(Array.isArray):[];
  if(!items.length)sec.append(h("div",{class:"sv-note",text:"Sin efectos activos."}));
  items.forEach(e=>{
    const id=ch(e,"Id"),amp=ch(e,"Amplifier"),dur=ch(e,"Duration"),pt=ch(e,"ShowParticles");
    const idv=id?Number(id.value):0;
    const inf=!dur||dur.value<0;
    const row=h("div",{style:"border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin-bottom:10px"});
    row.append(h("div",{style:"font-weight:600;margin-bottom:8px",text:(EFFECT_NAMES[idv]||"Efecto #"+idv)+"  (id "+idv+")"}));
    const g=h("div",{class:"sv-grid"});
    /* nivel */
    const lv=h("div",{class:"sv-field"},h("label",{text:"Nivel (1 = I, 5 = V)"}));
    const lvIn=h("input",{class:"num",value:amp?ampToLevel(amp.value):1});
    lvIn.addEventListener("input",()=>{const v=parseInt(lvIn.value,10);if(!isNaN(v)){setEffectField(e,"Amplifier",1,levelToAmp(v));chg();}});
    lv.append(lvIn);
    /* duración */
    const dw=h("div",{class:"sv-field"},h("label",{text:"Duración (segundos)"}));
    const dIn=h("input",{class:"num",value:inf?"":Math.round(dur.value/20)});
    if(inf){dIn.disabled=true;dIn.placeholder="infinita";}
    dIn.addEventListener("input",()=>{const v=parseFloat(dIn.value);if(!isNaN(v)&&v>0){setEffectDuration(e,Math.round(v*20));chg();}});
    dw.append(dIn);
    /* infinito */
    const iw=h("div",{class:"sv-field"},h("label",{text:"Infinito"}));
    const iCk=h("input",{type:"checkbox"});iCk.checked=inf;
    iCk.addEventListener("change",()=>{setEffectDuration(e,iCk.checked?-1:6000);redraw();});
    iw.append(iCk);
    /* partículas */
    const pw=h("div",{class:"sv-field"},h("label",{text:"Partículas"}));
    const pCk=h("input",{type:"checkbox"});pCk.checked=!!(pt&&pt.value);
    pCk.addEventListener("change",()=>{setEffectField(e,"ShowParticles",1,pCk.checked?1:0);chg();});
    pw.append(pCk);
    g.append(lv,dw,iw,pw);
    row.append(g,h("button",{class:"small danger",style:"margin-top:8px",text:"Quitar",onclick:()=>{
      const l=effectList(root,false);if(l){l.items.splice(l.items.indexOf(e),1);}redraw();}}));
    sec.append(row);
  });
  /* añadir */
  const sel=h("select",{class:"bdb-sel",style:"flex:1 1 200px;min-width:0"});
  EFFECTS.forEach(([id,n])=>sel.append(h("option",{value:id,text:n+" ("+id+")"})));
  const idNew=h("input",{class:"bdb-sel",style:"width:90px",title:"ID personalizado (opcional)",placeholder:"ID otro"});
  const lvNew=h("input",{class:"bdb-sel",style:"width:90px",value:"256",title:"Nivel",placeholder:"nivel"});
  const durNew=h("input",{class:"bdb-sel",style:"width:110px",value:"",title:"Segundos (vacío = infinito)",placeholder:"seg (vacío=∞)"});
  const addBtn=h("button",{class:"small",text:"Añadir efecto",onclick:()=>{
    const cid=parseInt(idNew.value,10),id=(!isNaN(cid)&&cid>0&&cid<128)?cid:parseInt(sel.value,10),lvl=parseInt(lvNew.value,10)||256,sec_=parseFloat(durNew.value);
    const ticks=isNaN(sec_)||sec_<=0?-1:Math.round(sec_*20);
    const l=effectList(root,true);
    const ex=l.items.find(e=>{const i=ch(e,"Id");return i&&Number(i.value)===id;});
    if(ex){setEffectField(ex,"Amplifier",1,levelToAmp(lvl));setEffectDuration(ex,ticks);}
    else l.items.push(newEffect(id,lvl,ticks,false));
    redraw();}});
  sec.append(h("div",{style:"display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px"},sel,idNew,lvNew,durNew,addBtn));
  /* atajos */
  const quick=(text,fn)=>h("button",{class:"small",text,onclick:()=>{fn();redraw();}});
  const put=(id,lvl)=>{
    const l=effectList(root,true);
    const ex=l.items.find(e=>{const i=ch(e,"Id");return i&&Number(i.value)===id;});
    if(ex){setEffectField(ex,"Amplifier",1,levelToAmp(lvl));setEffectDuration(ex,-1);setEffectField(ex,"ShowParticles",1,0);}
    else l.items.push(newEffect(id,lvl,-1,false));
  };
  sec.append(h("div",{style:"display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"},
    quick("🛡️ Invulnerable (Resistencia máx. infinita)",()=>put(11,256)),
    quick("🌙 Visión nocturna máx. infinita",()=>put(16,256)),
    quick("💚 Regeneración máx. infinita",()=>put(10,256)),
    quick("🔥 Resistencia al fuego máx. infinita",()=>put(12,256)),
    quick("🫧 Respiración acuática máx. infinita",()=>put(13,256)),
    quick("🍗 Saturación máx. infinita",()=>put(23,256)),
    quick("⛏️ Prisa máx. infinita",()=>put(3,256)),
    quick("💪 Fuerza máx. infinita",()=>put(5,256)),
    quick("🪶 Caída lenta máx. infinita",()=>put(27,256)),
    quick("🐚 Poder del conducto máx. infinito",()=>put(26,256)),
    h("button",{class:"small danger",text:"Quitar todos",onclick:()=>{const l=effectList(root,false);if(l)l.items.length=0;redraw();}})));
  sec.append(h("div",{class:"sv-note",style:"margin-top:10px",text:"Nivel = amplificador + 1; el máximo es 256 (amplificador 255, como «effect … 255»). Resistencia a partir del nivel 5 ya es 100 % de reducción de daño (no protege del vacío ni de /kill). Para un efecto que no esté en la lista, escribe su ID en «ID otro». Los instantáneos (curación y daño instantáneos) no están porque no tienen sentido con duración. Ojo: en efectos como Velocidad o Salto mejorado el nivel 256 es extremo; bájalo si lo necesitas. Duración vacía o infinita guarda -1, igual que el comando «effect … infinite». Los efectos se aplican al abrir el mundo."}));
  return sec;
}
function renderPlayer(){
  const pl=getPlayer();if(!pl)return;
  const {ent,root}=pl,chg=()=>markDirty(ent);
  const s1=h("div",{class:"sv-section"},h("div",{class:"sv-title",text:"Estado"}));
  const g1=h("div",{class:"sv-grid"});
  const attrs=ch(root,"Attributes");
  if(attrs&&attrs.type===9)attrs.value.items.forEach(it=>{
    if(!Array.isArray(it))return;
    const nm=ch(it,"Name");if(!nm||!ATTR[nm.value])return;
    g1.append(field(ATTR[nm.value],attrRef(it,"Current","Base"),chg));
    if(nm.value==="minecraft:health")g1.append(field("Salud máxima",attrRef(it,"Max","DefaultMax"),chg));
  });
  s1.append(g1);
  const s2=h("div",{class:"sv-section"},h("div",{class:"sv-title",text:"Progreso y modo"}));
  const g2=h("div",{class:"sv-grid"});
  g2.append(field("Nivel de experiencia",ch(root,"PlayerLevel"),chg));
  g2.append(field("Progreso al siguiente nivel (0–1)",ch(root,"PlayerLevelProgress"),chg));
  g2.append(field("Modo de juego",ch(root,"PlayerGameMode"),chg,{select:[[0,"Survival"],[1,"Creative"],[2,"Adventure"],[5,"Default"],[6,"Spectator"]]}));
  s2.append(g2);
  const s3=h("div",{class:"sv-section"},h("div",{class:"sv-title",text:"Posición"}));
  const g3=h("div",{class:"sv-grid"});
  const pos=ch(root,"Pos"),rot=ch(root,"Rotation");
  const lf=(l,list,i)=>field(l,list&&list.type===9&&list.value.items.length>i?listRef(list.value,i):null,chg);
  g3.append(lf("X",pos,0),lf("Y",pos,1),lf("Z",pos,2),lf("Rotación (yaw)",rot,0),lf("Inclinación (pitch)",rot,1));
  g3.append(field("Dimensión",ch(root,"DimensionId"),chg,{select:[[0,"Overworld"],[1,"Nether"],[2,"End"]]}));
  s3.append(g3);
  bodyEl.append(s1,s2,s3,renderEffects(ent,root),h("div",{class:"sv-note",text:"Los encantamientos se editan en Inventario (toca un ítem). Demás datos anidados, en la pestaña Claves (DB) → ~local_player."}));
}

/* ---- inventario ---- */
const LISTN={inv:"Inventory",armor:"Armor",off:"Offhand",cont:"Items"};
function itemAt(root,kind,idx){
  const l=ch(root,LISTN[kind]);
  if(!l||l.type!==9||l.value.itemType!==10&&l.value.items.length)return null;
  if(kind==="inv"||kind==="cont")return l.value.items.find(it=>{const s=Array.isArray(it)&&ch(it,"Slot");return s&&s.value===idx;})||null;
  return l.value.items[idx]||null;
}
function emptyItem(kind,slot){
  const it=[{type:1,name:"Count",value:0},{type:2,name:"Damage",value:0},{type:8,name:"Name",value:""},{type:1,name:"WasPickedUp",value:0}];
  if(kind==="inv"||kind==="cont")it.push({type:1,name:"Slot",value:slot});
  return it;
}
function setEntry(arr,name,type,val){const e=ch(arr,name);if(e)e.value=val;else arr.push({type,name,value:val});}
function makeSlot(ent,root,kind,idx,label){
  const it=itemAt(root,kind,idx),nm=it&&ch(it,"Name"),cn=it&&ch(it,"Count");
  const filled=!!(it&&nm&&nm.value&&(!cn||cn.value>0));
  const cell=h("div",{class:"slot"+(filled?" filled":""),onclick:()=>openSlot(ent,root,kind,idx)});
  if(filled){
    cell.append(h("div",{class:"slot-id",text:String(nm.value).replace("minecraft:","")}));
    if(cn)cell.append(h("div",{class:"slot-count",text:"x"+cn.value}));
  }else cell.append(h("div",{class:"slot-plus",text:"+"}));
  return h("div",{class:"slot-wrap"},cell,label?h("div",{class:"slot-label",text:label}):null);
}
function renderInventory(){
  const pl=getPlayer();if(!pl)return;
  const {ent,root}=pl;
  const slot=(kind,idx,label)=>makeSlot(ent,root,kind,idx,label);
  const row=(arr,g9)=>h("div",{class:"inv-row"+(g9?" grid9":"")},arr.map(a=>slot(a[0],a[1],a[2])));
  const blk=(t,r)=>h("div",{class:"inv-block"},h("div",{class:"sv-title",text:t}),r);
  const rng=(n,o)=>Array.from({length:n},(_,i)=>["inv",o+i,""]);
  bodyEl.append(
    blk("Armadura y mano secundaria",row([["armor",0,"Casco"],["armor",1,"Pechera"],["armor",2,"Pantalones"],["armor",3,"Botas"],["off",0,"Mano sec."]],false)),
    blk("Inventario principal",row(rng(27,9),true)),
    blk("Barra rápida (hotbar)",row(rng(9,0),true)),
    h("div",{class:"sv-note",style:"margin-top:16px",text:"Toca un espacio para añadir, cambiar o quitar un ítem. Dentro de cada espacio también puedes poner nombre, descripción y encantamientos. Los IDs son los de Bedrock (minecraft:diamond). Al cambiar de ítem se descartan sus datos extra de bloque."}));
}

/* ---- contenedores (cofres, barriles, shulkers…) ---- */
let contSel=null,contFilter={q:"",limit:80};
function renderContainers(){
  if(!S.conts)S.conts=findContainers(S.db);
  const all=S.conts;all.forEach(c=>{c._s=undefined;});
  const q=h("input",{placeholder:"buscar: chest, diamond, coordenadas…",value:contFilter.q});
  const countEl=h("div",{class:"count",style:"margin-top:8px"}),listEl=h("div",{class:"bdb-list"}),detail=h("div");
  bodyEl.append(h("div",{class:"bdb-filters"},q),countEl,listEl,detail);
  const filled=c=>ch(c.root,"Items").value.items.filter(it=>{const n=Array.isArray(it)&&ch(it,"Name"),k=Array.isArray(it)&&ch(it,"Count");return n&&n.value&&(!k||k.value>0);});
  const hay=c=>{
    if(c._s===undefined)c._s=(c.id+" "+dimName(c.dim)+" "+c.x+" "+c.y+" "+c.z+" "+filled(c).map(it=>String(ch(it,"Name").value)).join(" ")).toLowerCase();
    return c._s;
  };
  q.addEventListener("input",()=>{contFilter.q=q.value;contFilter.limit=80;draw();});
  function draw(){
    const ql=contFilter.q.trim().toLowerCase();
    const list=all.filter(c=>!ql||hay(c).includes(ql));
    countEl.textContent=list.length+" contenedores"+(list.length>contFilter.limit?" (mostrando "+contFilter.limit+")":"");
    listEl.replaceChildren();
    list.slice(0,contFilter.limit).forEach(c=>listEl.append(h("div",{class:"bdb-row"+(contSel===c?" sel":""),onclick:()=>{contSel=c;draw();openCont(c);}},
      h("span",{class:"lbl",text:c.id+" · "+dimName(c.dim)+" ("+c.x+", "+c.y+", "+c.z+")"}),h("span",{class:"sz",text:filled(c).length+" ítems"}))));
    if(list.length>contFilter.limit)listEl.append(h("div",{class:"bdb-row",onclick:()=>{contFilter.limit+=200;draw();},text:"mostrar más…"}));
    if(!list.length)listEl.append(h("div",{class:"empty-hint",text:all.length?"Sin resultados":"No se encontraron contenedores en este mundo."}));
  }
  function openCont(c){
    detail.replaceChildren();
    const items=ch(c.root,"Items").value.items,n=slotCountFor(c.id,items);
    const cells=Array.from({length:n},(_,i)=>makeSlot(c.ent,c.root,"cont",i,""));
    detail.append(h("div",{class:"bdb-detail"},
      h("div",{class:"sv-title",text:c.id+" · "+dimName(c.dim)+" ("+c.x+", "+c.y+", "+c.z+")"}),
      h("div",{class:"inv-row"+(n%9===0?" grid9":"")},cells),
      h("div",{class:"sv-note",style:"margin-top:12px",text:"Toca un espacio para añadir, cambiar o quitar un ítem. Un cofre doble son dos contenedores en la lista (uno por cada mitad)."})));
  }
  draw();
  if(contSel&&all.includes(contSel))openCont(contSel);else contSel=null;
}
const COMMON=["minecraft:diamond","minecraft:netherite_ingot","minecraft:emerald","minecraft:iron_ingot","minecraft:gold_ingot","minecraft:golden_apple","minecraft:enchanted_golden_apple","minecraft:diamond_sword","minecraft:diamond_pickaxe","minecraft:netherite_sword","minecraft:elytra","minecraft:totem_of_undying","minecraft:ender_pearl","minecraft:cooked_beef","minecraft:torch","minecraft:oak_log","minecraft:stone","minecraft:tnt","minecraft:firework_rocket","minecraft:bow","minecraft:arrow","minecraft:shield"];

/* ---- encantamientos (Bedrock: item.tag.ench = lista de {id:short, lvl:short}) ---- */
const ENCH={0:"Protección",1:"Protección contra fuego",2:"Caída de pluma",3:"Protección contra explosiones",4:"Protección contra proyectiles",5:"Espinas",6:"Respiración",7:"Agilidad acuática",8:"Afinidad acuática",9:"Filo",10:"Castigo",11:"Perdición de los artrópodos",12:"Empuje",13:"Aspecto ígneo",14:"Botín",15:"Eficiencia",16:"Toque de seda",17:"Irrompibilidad",18:"Fortuna",19:"Poder",20:"Retroceso (arco)",21:"Llama",22:"Infinidad",23:"Suerte del mar",24:"Atracción",25:"Paso helado",26:"Reparación",27:"Maldición de ligamiento",28:"Maldición de desaparición",29:"Empalamiento",30:"Propulsión acuática",31:"Lealtad",32:"Canalización",33:"Multidisparo",34:"Perforación",35:"Carga rápida",36:"Velocidad de las almas",37:"Sigilo veloz",38:"Ráfaga de viento",39:"Densidad",40:"Brecha",41:"Lanzada"};
function readEnch(it){
  const tg=it&&ch(it,"tag"),en=tg&&tg.type===10?ch(tg.value,"ench"):null;
  if(!en||en.type!==9||en.value.itemType!==10)return [];
  return en.value.items.map(e=>{const a=Array.isArray(e)?ch(e,"id"):null,b=Array.isArray(e)?ch(e,"lvl"):null;return{id:a?Number(a.value):0,lvl:b?Number(b.value):1};});
}
function setEnch(item,ens){
  let tg=ch(item,"tag");
  if(!ens.length){
    if(tg&&tg.type===10){const k=tg.value.findIndex(e=>e.name==="ench");if(k>=0)tg.value.splice(k,1);if(!tg.value.length)item.splice(item.indexOf(tg),1);}
    return;
  }
  if(!tg){tg={type:10,name:"tag",value:[]};item.push(tg);}
  const items=ens.map(x=>[{type:2,name:"id",value:x.id},{type:2,name:"lvl",value:x.lvl}]);
  const ex=ch(tg.value,"ench");
  if(ex)ex.value={itemType:10,items};else tg.value.push({type:9,name:"ench",value:{itemType:10,items}});
}
const ENCH_KEY="protection fire_protection feather_falling blast_protection projectile_protection thorns respiration depth_strider aqua_affinity sharpness smite bane_of_arthropods knockback fire_aspect looting efficiency silk_touch unbreaking fortune power punch flame infinity luck_of_the_sea lure frost_walker mending binding vanishing impaling riptide loyalty channeling multishot piercing quick_charge soul_speed swift_sneak wind_burst density breach lunge".split(" ");
const normN=t=>String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/^minecraft:/,"").replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"");
function resolveEnch(txt){
  const n=normN(txt);if(!n)return null;
  if(/^\d+$/.test(n))return clamp(parseInt(n,10),0,32767);
  const alias={curse_of_binding:27,curse_of_vanishing:28,binding_curse:27,vanishing_curse:28,bow_infinity:22};
  if(n in alias)return alias[n];
  let i=ENCH_KEY.indexOf(n);if(i>=0)return i;
  for(const k in ENCH)if(normN(ENCH[k])===n)return +k;
  return null;
}
const enchLabel=id=>ENCH[id]||("ID "+id);
function enchEditor(init){
  const list=init.map(x=>({id:x.id,lvl:x.lvl,typing:false})),rows=h("div");
  const msg=h("div",{class:"ench-hint"});
  const draw=()=>{
    rows.replaceChildren();
    list.forEach((en,i)=>{
      let nm;
      if(en.typing){
        nm=h("input",{type:"text",value:"",placeholder:"nombre o ID (ej. sharpness, 38)",autocomplete:"off"});
        const done=()=>{
          const t=nm.value.trim();if(!t){en.typing=false;draw();return;}
          const id=resolveEnch(t);
          if(id===null){msg.textContent="No conozco «"+t+"». Escribe el nombre en español o inglés (ej. sharpness) o su número de ID.";msg.style.color="var(--redstone)";return;}
          msg.textContent="";en.id=id;en.typing=false;draw();
        };
        nm.addEventListener("change",done);
        setTimeout(()=>nm.focus(),0);
      }else{
        nm=h("select");
        const ids=Object.keys(ENCH).map(Number);if(!ids.includes(en.id))ids.push(en.id);
        ids.forEach(id=>nm.append(h("option",{value:id,text:enchLabel(id),selected:id===en.id?"selected":null})));
        nm.append(h("option",{value:"type",text:"✎ Escribir nombre o ID…"}));
        nm.addEventListener("change",()=>{
          if(nm.value==="type"){en.typing=true;draw();return;}
          msg.textContent="";en.id=parseInt(nm.value,10);
        });
      }
      const lv=h("input",{type:"number",min:"1",max:"32767",value:en.lvl});
      lv.addEventListener("input",()=>{en.lvl=clamp(parseInt(lv.value,10)||1,1,32767);});
      rows.append(h("div",{class:"ench-row"},nm,lv,h("button",{class:"small danger",type:"button",text:"✕",onclick:()=>{list.splice(i,1);draw();}})));
    });
  };
  draw();
  const el=h("div",{class:"ench-box"},h("label",{text:"Encantamientos"}),rows,
    h("button",{class:"small",type:"button",text:"+ encantamiento",onclick:()=>{list.push({id:9,lvl:1,typing:false});draw();}}),msg,
    h("div",{class:"ench-hint",text:"Elige de la lista. ¿Falta alguno? Usa «✎ Escribir nombre o ID…» (acepta español, inglés o el número). Sirve en cualquier ítem; niveles altos (ej. 255) funcionan en el juego."}));
  return{el,get:()=>list.map(x=>({id:x.id,lvl:x.lvl}))};
}
function openSlot(ent,root,kind,idx){
  const it=itemAt(root,kind,idx),nm=it&&ch(it,"Name"),cn=it&&ch(it,"Count"),dm=it&&ch(it,"Damage");
  const has=!!(it&&nm&&nm.value&&(!cn||cn.value>0));
  const dl=h("datalist",{id:"bdbItems"},COMMON.map(x=>h("option",{value:x})));
  const idI=h("input",{list:"bdbItems",value:has?nm.value:"minecraft:diamond"});
  const ctI=h("input",{type:"number",min:"1",max:"64",value:has&&cn?cn.value:1});
  const dmI=h("input",{type:"number",min:"0",value:dm?dm.value:0});
  const close=()=>ov.remove();
  const ed=enchEditor(has?readEnch(it):[]);
  const dsp=has?readDisplay(it):{name:"",lore:[]};
  const nameI=h("input",{type:"text",value:dsp.name,placeholder:"(vacío = nombre normal)",autocomplete:"off"});
  const loreT=h("textarea",{rows:"3",placeholder:"una línea por renglón"});loreT.value=dsp.lore.join("\n");
  let lastFocus=nameI;
  nameI.addEventListener("focus",()=>{lastFocus=nameI;});loreT.addEventListener("focus",()=>{lastFocus=loreT;});
  const ins=t=>{const el=lastFocus,a=el.selectionStart==null?el.value.length:el.selectionStart,b=el.selectionEnd==null?a:el.selectionEnd;el.value=el.value.slice(0,a)+t+el.value.slice(b);el.focus();try{el.setSelectionRange(a+t.length,a+t.length);}catch(_){}};
  const CC=[["0","#000000"],["1","#0000aa"],["2","#00aa00"],["3","#00aaaa"],["4","#aa0000"],["5","#aa00aa"],["6","#ffaa00"],["7","#aaaaaa"],["8","#555555"],["9","#5555ff"],["a","#55ff55"],["b","#55ffff"],["c","#ff5555"],["d","#ff55ff"],["e","#ffff55"],["f","#ffffff"],["g","#ddd605"],["l",""],["o",""],["r",""]];
  const chips=h("div",{class:"chips"},CC.map(([c,col])=>h("button",{type:"button",class:"chip",text:"§"+c,title:c==="l"?"negrita":c==="o"?"cursiva":c==="r"?"restablecer":"color",
    style:col?"background:"+col+";color:"+("6abcdefg".includes(c)||c==="7"?"#000":"#fff"):null,onclick:()=>ins("§"+c)})));
  const save=h("button",{class:"primary",text:"Guardar",onclick:()=>{
    const name=idI.value.trim(),count=clamp(parseInt(ctI.value,10)||1,1,64),dmg=clamp(parseInt(dmI.value,10)||0,0,32767);
    apply(name,name?count:0,dmg,name?ed.get():[],name?{name:nameI.value,lore:loreT.value.split("\n")}:{name:"",lore:[]});close();renderBody();
  }});
  const acts=h("div",{class:"slot-editor-actions"},save,h("button",{text:"Cancelar",onclick:close}));
  if(has)acts.append(h("button",{class:"danger",text:"Quitar",onclick:()=>{apply("",0,0,[],{name:"",lore:[]});close();renderBody();}}));
  const ov=h("div",{class:"slot-editor",onclick:e=>{if(e.target===ov)close();}},
    h("div",{class:"slot-editor-box"},h("h4",{text:kind==="inv"?"Espacio #"+idx:kind==="cont"?"Contenedor · espacio "+idx:kind==="armor"?"Armadura "+(idx+1):"Mano secundaria"}),dl,
      h("div",{class:"sv-field"},h("label",{text:"ID del ítem"}),idI),
      h("div",{class:"sv-field"},h("label",{text:"Cantidad (1–64)"}),ctI),
      h("div",{class:"sv-field"},h("label",{text:"Daño / durabilidad usada"}),dmI),
      h("div",{class:"sv-field"},h("label",{text:"Nombre personalizado (usa § para colores)"}),nameI),chips,
      h("div",{class:"sv-field"},h("label",{text:"Descripción (lore)"}),loreT),
      ed.el,acts));
  document.body.append(ov);
  function apply(name,count,dmg,ens,disp){
    let list=ch(root,LISTN[kind]);
    if(!list){list={type:9,name:LISTN[kind],value:{itemType:10,items:[]}};root.push(list);}
    if(!list.value.items.length)list.value.itemType=10;
    let item=it;
    if(kind!=="inv"&&kind!=="cont"){
      const need=kind==="armor"?4:1;
      while(list.value.items.length<need)list.value.items.push(emptyItem(kind,list.value.items.length));
      item=list.value.items[idx];
    }else if(!item){item=emptyItem(kind,idx);list.value.items.push(item);}
    const old=ch(item,"Name");
    if(old&&old.value!==name){const bi=item.findIndex(e=>e.name==="Block");if(bi>=0)item.splice(bi,1);}
    setEntry(item,"Name",8,name);setEntry(item,"Count",1,count);setEntry(item,"Damage",2,dmg);
    setEnch(item,ens||[]);
    setDisplay(item,disp||{});
    markDirty(ent);
  }
}

/* ---- claves + editor de árbol ---- */
function badge(t){return h("span",{class:"type-badge","data-type":t,text:TNAME[t]||("#"+t)});}
function treeNode(node,ctx,onRemove){
  const wrap=h("div",{class:"node"}),row=h("div",{class:"row","data-type":node.type});wrap.append(row);
  const cont=node.type===9||node.type===10;
  const tw=h("span",{class:"twisty"+(cont?"":" leaf"),text:"▸"});
  row.append(tw,badge(node.type),h("span",{class:"tag-name",text:node.name||"(sin nombre)"}));
  const box=h("div",{class:"children",style:"display:none"});
  const cnt=h("span",{class:"count"});
  const upd=()=>{
    if(node.type===10)cnt.textContent="{"+node.value.length+"}";
    else if(node.type===9)cnt.textContent="["+node.value.items.length+" × "+TNAME[node.value.itemType]+"]";
    else cnt.textContent="("+node.value.length+" elementos)";
  };
  if(cont||node.type===7||node.type===11||node.type===12){
    upd();row.append(cnt);
    if(!cont)row.append(h("button",{class:"small",text:"editar array",onclick:()=>{
      const lg=node.type===12;
      const nx=prompt("Valores separados por comas:",node.value.map(v=>String(v)).join(", "));
      if(nx===null)return;
      try{const parts=nx.split(",").map(s=>s.trim()).filter(Boolean);
        node.value=lg?parts.map(s=>BigInt(s)):parts.map(s=>parseInt(s,10)||0);ctx.dirty();upd();}catch(e){alert("Valor inválido: "+e.message);}
    }}));
  }else{
    const inp=h("input",{class:"val-input "+(node.type===8?"str":"num"),value:node.type===4?String(node.value):node.value});
    inp.addEventListener("input",()=>{setNum(node,inp.value);ctx.dirty();});
    row.append(inp);
  }
  if(onRemove)row.append(h("span",{class:"row-actions"},h("button",{class:"small danger",text:"✕",title:"Eliminar",onclick:e=>{e.stopPropagation();onRemove();}})));
  function fill(){
    box.replaceChildren();
    if(node.type===10){
      node.value.forEach((c,i)=>box.append(treeNode(c,ctx,()=>{node.value.splice(i,1);ctx.dirty();fill();upd();})));
    }else{
      const L=node.value;
      L.items.forEach((_,i)=>box.append(treeNode(Object.assign(listRef(L,i),{name:"["+i+"]"}),ctx,()=>{L.items.splice(i,1);ctx.dirty();fill();upd();})));
    }
    const sel=h("select");
    TNAME.forEach((n,i)=>{if(!i)return;if(node.type===9&&node.value.items.length&&i!==node.value.itemType)return;sel.append(h("option",{value:i,text:n}));});
    const nm=node.type===10?h("input",{placeholder:"nombre del tag"}):null;
    box.append(h("div",{class:"add-form"},sel,nm,h("button",{class:"small",text:"+ añadir",onclick:()=>{
      const t=parseInt(sel.value,10),v=defVal(t);
      if(node.type===10)node.value.push({type:t,name:(nm.value.trim()||"nuevo"),value:v});
      else{if(!node.value.items.length)node.value.itemType=t;node.value.items.push(v);}
      ctx.dirty();fill();upd();
    }})));
  }
  if(cont)row.addEventListener("click",e=>{
    if(e.target.closest("input,button"))return;
    const open=box.style.display!=="none";box.style.display=open?"none":"block";tw.textContent=open?"▸":"▾";
    if(!open)fill();
  });
  wrap.append(box);return wrap;
}
function sortedList(){
  if(S.list)return S.list;
  const rank={text:0,chunk:1,bin:2};
  S.list=[...S.db.values()].sort((a,b)=>rank[a.meta.kind]-rank[b.meta.kind]||(a.meta.label<b.meta.label?-1:a.meta.label>b.meta.label?1:0));
  return S.list;
}
function renderKeys(){
  const listEl=h("div",{class:"bdb-list"}),detail=h("div");
  const countEl=h("div",{class:"count",style:"margin-top:8px"});
  const q=h("input",{placeholder:"buscar clave…",value:keyFilter.q}),cat=h("select");
  [["all","Todas"],["text","Ajustes y jugadores"],["chunk","Chunks"],["bin","Otras"]].forEach(([v,t])=>cat.append(h("option",{value:v,text:t,selected:v===keyFilter.cat?"selected":null})));
  q.addEventListener("input",()=>{keyFilter.q=q.value;keyFilter.limit=150;draw();});
  cat.addEventListener("change",()=>{keyFilter.cat=cat.value;keyFilter.limit=150;draw();});
  bodyEl.append(h("div",{class:"bdb-filters"},q,cat),countEl,listEl,detail);
  function draw(){
    const ql=keyFilter.q.trim().toLowerCase();
    const all=sortedList().filter(e=>(keyFilter.cat==="all"||e.meta.kind===keyFilter.cat)&&(!ql||e.meta.label.toLowerCase().includes(ql)));
    countEl.textContent=all.length+" claves"+(all.length>keyFilter.limit?" (mostrando "+keyFilter.limit+")":"");
    listEl.replaceChildren();
    all.slice(0,keyFilter.limit).forEach(e=>listEl.append(h("div",{class:"bdb-row"+(selKey===e?" sel":""),onclick:()=>{selKey=e;draw();openKey(e);}},
      h("span",{class:"lbl",text:e.meta.label}),h("span",{class:"sz",text:e.value.length+" B"}))));
    if(all.length>keyFilter.limit)listEl.append(h("div",{class:"bdb-row",onclick:()=>{keyFilter.limit+=300;draw();},text:"mostrar más…"}));
    if(!all.length)listEl.append(h("div",{class:"empty-hint",text:"Sin resultados"}));
  }
  function openKey(e){
    detail.replaceChildren();
    const p=ensureParsed(e);
    const head=h("div",{style:"display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px"},
      h("b",{text:e.meta.label,style:"font-family:var(--mono);font-size:13px;word-break:break-all"}),
      h("button",{class:"small danger",style:"margin-left:auto",text:"Eliminar clave",onclick:()=>{
        if(!confirm("¿Eliminar esta clave de la base de datos?"))return;
        S.db.delete(ks(e.key));S.list=null;S.conts=null;S.deleted=(S.deleted||0)+1;selKey=null;detail.replaceChildren();draw();updateMeta();
      }}));
    const box=h("div",{class:"bdb-detail"},head);
    if(p){
      const ctx={dirty:()=>markDirty(e)};
      const tw=h("div",{class:"tree-wrap",style:"font-size:12.5px"});
      p.roots.forEach(r=>tw.append(treeNode(r,ctx,null)));
      box.append(tw);
    }else box.append(h("div",{class:"sv-note",style:"margin-bottom:10px",text:"Contenido binario (no es NBT editable). Tamaño: "+e.value.length+" bytes."}),h("pre",{text:hexs(e.value,512)}));
    detail.append(box);
  }
  draw();
  if(selKey&&S.db.has(ks(selKey.key)))openKey(selKey);
}

/* ---- exportar ---- */
async function saveBlob(blob,name){
  try{
    const f=new File([blob],name,{type:"application/octet-stream"});
    if(navigator.canShare&&navigator.canShare({files:[f]})){
      try{await navigator.share({files:[f],title:name});return;}
      catch(e){if(e&&e.name==="AbortError")return;}
    }
  }catch(_){}
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}
async function doExport(){
  const btn=document.getElementById("bdbExport");btn.disabled=true;
  try{
    const out=await exportWorld(S,msgWarn);
    const base=S.fileName.replace(/\.(mcworld|zip)$/i,"");
    await saveBlob(new Blob([out],{type:"application/octet-stream"}),base+"_editado.mcworld");
    msgWarn("Listo: "+base+"_editado.mcworld ("+(out.length/1048576).toFixed(1)+" MB). Impórtalo en Minecraft como mundo nuevo para probarlo.");
  }catch(e){console.error(e);msgWarn("");msgErr("No se pudo exportar el mundo:\n"+e.message);}
  btn.disabled=false;
}

/* ---- abrir ---- */
async function openWorld(file){
  const rb=document.getElementById("btnReload");if(rb)rb.click();
  msgWarn("Leyendo mundo…");
  try{
    const buf=new Uint8Array(await file.arrayBuffer());
    S=await readWorld(buf,file.name,msgWarn);
    S.deleted=0;S.list=null;S.conts=null;contSel=null;selKey=null;curKey="~local_player";tab="world";
    msgWarn("");buildPanel();panel.style.display="block";renderBody();
    /* el level.dat del mundo también se abre en el visor principal (árbol NBT, Mundo…), compartiendo los mismos datos */
    let target=panel;
    if(S.level&&root.NBTInspector&&root.NBTInspector.load){
      try{root.NBTInspector.load(S.level.roots[0],"bedrock",S.level.version,"level.dat");S.linked=true;target=document.getElementById("editRowLabel")||panel;}catch(err){console.error(err);}
    }else if(!S.level&&S.levelError){msgWarn("No se pudo leer el level.dat del mundo: "+S.levelError);}
    target.scrollIntoView({behavior:"smooth",block:"start"});
  }catch(e){console.error(e);S=null;msgWarn("");msgErr("No se pudo leer el mundo:\n"+e.message);}
}
const isWorld=f=>/\.(mcworld|zip)$/i.test(f.name);
const fi=document.getElementById("fileInput");
if(fi)fi.accept=".dat,.mcworld,.zip,application/zip,application/octet-stream";
document.addEventListener("change",e=>{
  const t=e.target;if(!t||t.id!=="fileInput")return;
  const f=t.files&&t.files[0];if(!f)return;
  if(isWorld(f)){e.stopImmediatePropagation();t.value="";openWorld(f);}
  else hidePanel();
},true);
document.addEventListener("drop",e=>{
  const dz=document.getElementById("dropZone");
  if(!dz||!dz.contains(e.target))return;
  const f=e.dataTransfer&&e.dataTransfer.files[0];
  if(f&&isWorld(f)){e.preventDefault();e.stopImmediatePropagation();dz.classList.remove("drag");openWorld(f);}
  else hidePanel();
},true);

})(typeof window!=="undefined"?window:globalThis);
