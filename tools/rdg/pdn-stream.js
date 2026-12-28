// Streaming lexer: top-level result or next tag after movetext ends a game.
// Comments, annotations in variations, and tag-like text inside comments ignored.
const RES=/^(?:1-0|0-1|2-0|0-2|1-1|1\/2-1\/2|0-0|\*)$/;
export async function* pdnRecords(file,encoding='auto',progress=()=>{},cancel=()=>false){
 if(encoding==='auto'){const h=new Uint8Array(await file.slice(0,65536).arrayBuffer());if(h[0]===255&&h[1]===254)encoding='utf-16le';else if(h[0]===254&&h[1]===255)encoding='utf-16be';else try{new TextDecoder('utf-8',{fatal:true}).decode(h,{stream:true});encoding='utf-8';}catch{encoding='windows-1251';}}
 const decoder=new TextDecoder(encoding,{fatal:true});let h={},tokens=[],token='',tag='',tagMode=false,quoted=false,escaped=false,brace=0,depth=0,lineComment=false,seen=false,chars=0,errors=[],queue=[];
 function emit(ending=null){if(seen||Object.keys(h).length||errors.length)queue.push({headers:h,text:tokens.join(' '),ending,error:errors.join('; ')});h={};tokens=[];seen=false;chars=0;errors=[];}
 function flush(){if(!token)return;const v=token;token='';if(RES.test(v)){emit(v);return;}tokens.push(v);seen=true;chars+=v.length;if(chars>4*1024*1024)throw Error('Одна партия превышает 4 МБ');}
 function feed(str){
  for(const c of str){
   if(lineComment){if(c==='\n')lineComment=false;continue;}
   if(brace){if(c==='{')brace++;else if(c==='}')brace--;continue;}
   if(tagMode){tag+=c;if(tag.length>65536)throw Error('Слишком длинный тег PDN');if(escaped){escaped=false;continue;}if(c==='\\'&&quoted){escaped=true;continue;}if(c==='"')quoted=!quoted;else if(c===']'&&!quoted){tagMode=false;const m=/^\[\s*([A-Za-z]\w*)\s+"((?:\\.|[^"\\])*)"\s*\]$/.exec(tag);if(!m)errors.push('Неверный заголовок PDN');else h[m[1]]=m[2].replace(/\\(["\\])/g,'$1');tag='';}continue;}
   if(c==='{'){if(!depth)flush();brace=1;continue;}
   if(c===';'||c==='%'){if(!depth)flush();lineComment=true;continue;}
   if(c==='('){if(!depth)flush();depth++;continue;}
   if(c===')'){if(depth)depth--;else errors.push('Лишняя скобка');continue;}
   if(depth)continue;
   if(c==='['){flush();if(seen)emit();tagMode=true;tag='[';quoted=false;continue;}
   if(/\s/.test(c)||c==='\ufeff'){flush();continue;}
   token+=c;if(token.length>65536)throw Error('Слишком длинный токен PDN');
  }
 }
 for(let p=0;p<file.size;p+=262144){if(cancel())break;const end=Math.min(file.size,p+262144);feed(decoder.decode(await file.slice(p,end).arrayBuffer(),{stream:true}));for(const x of queue){if(cancel())return;yield x;}queue=[];progress(end,file.size);}
 if(cancel())return;feed(decoder.decode());flush();if(tagMode||brace||depth)errors.push('Незакрытый тег, комментарий или вариант');emit();for(const x of queue)yield x;
}
