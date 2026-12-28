"""Research benchmark: compressed exact position index vs SQLite WITHOUT ROWID."""
import bisect,collections,json,os,random,sqlite3,struct,sys,time,zlib
from pathlib import Path
out=Path(sys.argv[1]);p=collections.defaultdict(list);width=13 if '--key13' in sys.argv else 10
def keybytes(h):
 if width==10:return bytes.fromhex(h)
 v=int(h,16);digits=[]
 for _ in range(32):v,r=divmod(v,5);digits.append(r)
 w=v
 for i,d in enumerate(reversed(digits)):w|=d<<(1+3*i)
 return w.to_bytes(13,'little')
with (out/'index.tsv').open() as f:
 for line in f:
  key,g,ply,n=line.rstrip().split('\t');p[keybytes(key)].append(int(n))
pairs=sorted(p.items());starts=json.loads((out/'starts.json').read_text());sbytes=4*len(starts)
def vi(n):
 o=bytearray()
 while n>=128:o.append((n&127)|128);n>>=7
 o.append(n);return o
keys=random.Random(7).sample(list(p),2000)+[max(p,key=lambda k:len(p[k])),bytes(width)]
# Same global ply occurrence IDs in both indexes. Last position included.
sql=out/f'positions-{width}.sqlite'
if sql.exists():sql.unlink()
con=sqlite3.connect(sql)
con.execute('CREATE TABLE positions(position BLOB NOT NULL, occurrence INTEGER NOT NULL, PRIMARY KEY(position,occurrence)) WITHOUT ROWID')
t=time.perf_counter();con.executemany('INSERT INTO positions VALUES (?,?)',((k,n)for k,ids in pairs for n in ids));con.commit();con.execute('VACUUM');build=time.perf_counter()-t
def sqlfind(k):return [n for n, in con.execute('SELECT occurrence FROM positions WHERE position=? ORDER BY occurrence',(k,))]
t=time.perf_counter()
for k in keys:assert sqlfind(k)==p.get(k,[])
metrics={'sqlite':{'bytes':sql.stat().st_size+sbytes,'build_s':build,'query_ms':(time.perf_counter()-t)*1e3/len(keys)}}
def create(bsize):
 blocks=[];directory=[];n=0
 for j in range(0,len(pairs),bsize):
  raw=bytearray();prev=b''
  for key,ids in pairs[j:j+bsize]:
   prefix=0
   while prefix<len(prev) and prev[prefix]==key[prefix]:prefix+=1
   raw.append(prefix);raw.extend(key[prefix:]);raw.extend(vi(len(ids)));last=0
   for q in ids:raw.extend(vi(q-last));last=q
   prev=key
  b=zlib.compress(raw,9);directory.append((pairs[j][0],n,len(b)));blocks.append(b);n+=len(b)
 return directory,blocks
for bsize in [128,256,512,1024]:
 t=time.perf_counter();directory,blocks=create(bsize);filename=out/f'positions-{width}-{bsize}.rdgx'
 with filename.open('wb') as f:
  f.write(b'RDGX0001');f.write(struct.pack('<II',len(directory),len(starts)))
  f.write(struct.pack(f'<{len(starts)}I',*starts))
  for k,offset,size in directory:f.write(k+struct.pack('<QI',offset,size))
  for b in blocks:f.write(b)
 build=time.perf_counter()-t;f=filename.open('rb');base=16+sbytes+len(directory)*(width+12)
 boundary=[row[0]for row in directory]
 def find(k):
  i=bisect.bisect_right(boundary,k)-1
  if i<0:return []
  _,offset,size=directory[i];f.seek(base+offset);data=zlib.decompress(f.read(size));at=0;prev=b''
  def get():
   nonlocal at
   v=0;shift=0
   while True:
    c=data[at];at+=1;v|=(c&127)<<shift;shift+=7
    if c<128:return v
  while at<len(data):
   prefix=data[at];at+=1;key=prev[:prefix]+data[at:at+width-prefix];at+=width-prefix;prev=key
   count=get();q=0;ids=[]
   for _ in range(count):q+=get();ids.append(q)
   if key==k:return ids
   if key>k:return []
  return []
 t=time.perf_counter()
 for k in keys:assert find(k)==p.get(k,[])
 qtime=(time.perf_counter()-t)*1e3/len(keys)
 # Exhaustive sequential verification independent of random search timing.
 checked=0
 for block,(_,offset,size) in enumerate(directory):
  f.seek(base+offset);data=zlib.decompress(f.read(size));at=0;prev=b''
  def getint():
   global at
   v=0;shift=0
   while True:
    c=data[at];at+=1;v|=(c&127)<<shift;shift+=7
    if c<128:return v
  while at<len(data):
   prefix=data[at];at+=1;key=prev[:prefix]+data[at:at+width-prefix];at+=width-prefix;prev=key
   count=getint();q=0;ids=[]
   for _ in range(count):q+=getint();ids.append(q)
   assert (key,ids)==pairs[checked]
   checked+=1
 assert checked==len(pairs)
 metrics[str(bsize)]={'bytes':filename.stat().st_size,'build_s':build,'query_ms':qtime,'blocks':len(directory),'exhaustive_keys':checked}
 f.close()
print(json.dumps({'positions':sum(map(len,p.values())),'unique':len(p),'queries':len(keys),'metrics':metrics},indent=2));(out/f'index-metrics-{width}.json').write_text(json.dumps({'positions':sum(map(len,p.values())),'unique':len(p),'queries':len(keys),'metrics':metrics},indent=2))
