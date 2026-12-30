import {streamPDNGames,makeMasterRecord,commitMasterBatch} from './master-index.js';
let running=false;
self.onmessage=async e=>{
 if(running||e.data?.type!=='import')return;running=true;
 const {file,encoding}=e.data;let added=0,duplicates=0,invalid=0,bytes=0,batch=[],errors=[],batchChars=0,batchRows=0,gameNo=0;
 const progress=()=>self.postMessage({type:'progress',bytes,total:file.size,added,duplicates,invalid});
 const flush=async()=>{if(!batch.length)return;const r=await commitMasterBatch(batch);added+=r.added;duplicates+=r.duplicates;batch=[];batchChars=0;batchRows=0;progress();};
 try{
   for await(const text of streamPDNGames(file,n=>{bytes=n;progress();},encoding)){
     gameNo++;try{const record=await makeMasterRecord(text);batch.push(record);batchChars+=text.length;batchRows+=record.rows.length;}catch(err){invalid++;if(errors.length<10000)errors.push('Партия '+gameNo+': '+String(err.message).slice(0,300));}
     if(batch.length>=64||batchChars>=1024*1024||batchRows>=4096)await flush();
   }
   await flush();self.postMessage({type:'done',added,duplicates,invalid,errors});
 }catch(err){self.postMessage({type:'error',error:err.message,added,duplicates,invalid,errors});}
 finally{running=false;}
};
