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
export function splitPDNGames(text){const splitter=new PDNGameSplitter(),out=[];for(const l of String(text).split(/\r?\n/))out.push(...splitter.line(l));const tail=splitter.flush();if(tail)out.push(tail);return out;}
export async function detectPDNEncoding(file,encoding='auto'){
 if(encoding!=='auto')return encoding;
 const head=new Uint8Array(await file.slice(0,4).arrayBuffer());
 if(head[0]===255&&head[1]===254)return 'utf-16le';if(head[0]===254&&head[1]===255)return 'utf-16be';
 // Validate all bytes, not just the ASCII prefix, before making any
 // persistent imports. Use a streaming decoder to bound memory.
 const reader=file.stream().getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 try{for(;;){const {done,value}=await reader.read();if(done)break;decoder.decode(value,{stream:true});}decoder.decode();return 'utf-8';}
 catch(e){if(e instanceof TypeError)return 'windows-1251';throw e;}
 finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
export async function decodePDNFile(file,encoding='auto'){
 const chosen=await detectPDNEncoding(file,encoding);
 return new TextDecoder(chosen,{fatal:true}).decode(await file.arrayBuffer());
}
