"""Repack verified release JSTB 1-3 as a browser-friendly lossless dense gzip."""
from pathlib import Path
import sys, hashlib, gzip, struct, math
b=Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(b).hexdigest()=='44126f13b39c5a9109b6e982add20d99467e2583710dea551c55d662d45dfecd'
chunks=[bytearray([255])*(math.comb(32,n)*4**n*2) for n in range(1,4)]
for *boards,side,wdl,dtm in struct.iter_unpack('<IIIIBbH',b[32:]):
    pieces=[]
    for t,mask in enumerate(boards):
        while mask:
            bit=mask&-mask;pieces.append((bit.bit_length()-1,t));mask^=bit
    pieces.sort()
    n=len(pieces);rank=0;prev=-1;assignment=0
    for i,(s,t) in enumerate(pieces):
        rank+=sum(math.comb(31-c,n-i-1) for c in range(prev+1,s))
        assignment+=t*4**i;prev=s
    ix=(rank*4**n+assignment)*2+side
    assert chunks[n-1][ix]==255 and dtm<64
    chunks[n-1][ix]=(wdl+1)*64+dtm
raw=b''.join(chunks)
assert hashlib.sha256(raw).hexdigest()=='b4c04e8ad1035283b5725ab9a3a4fbea0d3bfbedf875f65b41d7f9768c679c40'
Path('data/rd-tb-123.gz').write_bytes(gzip.compress(raw,mtime=0))
