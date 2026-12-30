/** Stateful lexical splitter for PDN database streams. A result ends a
 * game only outside comments, line comments and recursive variations. */
export class PDNGameSplitter{
 constructor(limit=4*1024*1024){this.limit=limit;this.reset();}
 reset(){this.parts=[];this.length=0;this.brace=0;this.paren=0;this.seenMove=false;this.terminated=false;}
 push(s){this.parts.push(s);this.length+=s.length;if(this.length>this.limit)throw Error('Одна партия больше допустимого размера или нарушены границы PDN');}
 flush(){const t=this.parts.join('');this.reset();return t.trim()?t:null;}
 line(line){
   const out=[];
   const tag=this.brace===0&&/^\s*\[[A-Za-z]\w*\s+"/.test(line);
   if(tag){if(this.seenMove||this.terminated){const g=this.flush();if(g)out.push(g);}this.push(line+'\n');return out;}
   let start=0;
   for(let i=0;i<line.length;i++){
     const c=line[i];
     if(this.brace){if(c==='}')this.brace=0;continue;}
     if(c===';'||c==='%')break;
     if(c==='{'){this.brace=1;continue;}
     if(/\s/.test(c))continue;
     // Keep comments after a result, but begin the following game on its
     // first non-comment token. A malformed trailing variation is rejected
     // later by the strict game parser rather than silently cut off.
     if(this.terminated&&this.paren===0&&c!=='('&&c!==')'){
       this.push(line.slice(start,i));const g=this.flush();if(g)out.push(g);start=i;
     }
     if(c==='('){this.paren++;continue;}
     if(c===')'){this.paren=Math.max(0,this.paren-1);continue;}
     if(this.paren===0&&(i===0||/[\s)}]/.test(line[i-1]))){
       const r=/^(1\/2-1\/2|1-0|0-1|2-0|0-2|1-1|0-0|\*)(?=$|[\s{(;%)])/.exec(line.slice(i));
       if(r){this.terminated=true;this.seenMove=true;i+=r[0].length-1;continue;}
     }
     if(/[0-9a-h]/i.test(c))this.seenMove=true;
   }
   this.push(line.slice(start)+'\n');return out;
 }
}
export function splitPDNGames(text){const splitter=new PDNGameSplitter(),out=[];for(const l of String(text).replace(/^\uFEFF/,'').split(/\r\n|\n|\r/))out.push(...splitter.line(l));const tail=splitter.flush();if(tail)out.push(tail);return out;}
// Older WebViews and some Android document providers do not support
// Blob.stream()/arrayBuffer() reliably. Read bounded slices using the
// compatibility FileReader API when necessary.
export async function readBlobBytes(blob){
 if(typeof blob.arrayBuffer==='function'){
   try{return new Uint8Array(await blob.arrayBuffer());}
   catch(e){if(typeof FileReader==='undefined')throw e;}
 }
 if(typeof FileReader==='undefined')throw Error('Чтение файла не поддерживается');
 return new Promise((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(new Uint8Array(reader.result));
   reader.onerror=()=>reject(reader.error||Error('Не удалось прочитать файл'));
   reader.onabort=()=>reject(Error('Чтение файла отменено'));
   reader.readAsArrayBuffer(blob);
 });
}
export async function* blobChunks(file,chunkSize=256*1024){
 let pos=0,reader=null;
 if(typeof file.stream==='function'){
   try{
     reader=file.stream().getReader();
     for(;;){const {done,value}=await reader.read();if(done)return;pos+=value.byteLength;yield value;}
   }catch(e){/* Resume from the last successfully consumed byte. */}
   finally{if(reader){try{await reader.cancel();}catch{}reader.releaseLock();}}
 }
 for(;pos<file.size;pos+=chunkSize)
   yield await readBlobBytes(file.slice(pos,Math.min(pos+chunkSize,file.size)));
}
function unicodeEncoding(bytes){
 if(bytes[0]===255&&bytes[1]===254)return 'utf-16le';
 if(bytes[0]===254&&bytes[1]===255)return 'utf-16be';
 // BOM-less UTF-16 is common in Windows text exports: PDN contains
 // ASCII tags, move numbers and coordinates, giving alternating NULs.
 const pairs=Math.floor(Math.min(bytes.length,4096)/2);
 let even=0,odd=0;
 for(let i=0;i<pairs;i++){if(!bytes[2*i])even++;if(!bytes[2*i+1])odd++;}
 if(pairs>=4){if(odd>=pairs*.25&&even<=pairs*.05)return 'utf-16le';if(even>=pairs*.25&&odd<=pairs*.05)return 'utf-16be';}
 return null;
}
export async function detectPDNEncoding(file,encoding='auto'){
 if(encoding!=='auto')return encoding;
 const unicode=unicodeEncoding(await readBlobBytes(file.slice(0,4096)));
 if(unicode)return unicode;
 // Validate all UTF-8 bytes before writing any persistent imports.
 // Keep I/O failures distinct from invalid UTF-8.
 const decoder=new TextDecoder('utf-8',{fatal:true});
 for await(const bytes of blobChunks(file)){
   try{decoder.decode(bytes,{stream:true});}catch{return 'windows-1251';}
 }
 try{decoder.decode();return 'utf-8';}catch{return 'windows-1251';}
}
export async function decodePDNFile(file,encoding='auto'){
 // A single-game file is read exactly once: do not reopen a temporary
 // content URI merely to guess encoding.
 const bytes=await readBlobBytes(file);
 let chosen=encoding==='auto'?unicodeEncoding(bytes):encoding;
 if(!chosen){
   try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
   catch{chosen='windows-1251';}
 }
 return new TextDecoder(chosen,{fatal:true}).decode(bytes);
}
