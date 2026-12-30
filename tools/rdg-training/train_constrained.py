import numpy as np,json,sys
from scipy.optimize import minimize
from scipy.special import expit
from pathlib import Path
r=Path(sys.argv[1]);outdir=Path(sys.argv[3]);outdir.mkdir(parents=True,exist_ok=True);prior=json.load(open(sys.argv[2]));phase=json.load(open(r/'RDG-selected.json'));meta=json.load(open(r/'dataset.json'));report=json.load(open(r/'js-report.json'));scale=report['scale'];names=meta['featureNames'][33:]
x=np.memmap(r/'js-features.f32',dtype='<f4',mode='r').reshape(-1,50);bb=np.loadtxt(r/'positions.tsv',delimiter='\t',usecols=(2,3),dtype=np.uint32);cnt=np.bitwise_count(bb[:,0]|bb[:,1]);t=np.clip((cnt.astype(float)-6)/8,0,2);mix=np.stack([np.maximum(0,1-t),1-abs(t-1),np.maximum(0,t-1)],axis=1)
ps=np.array(prior['psqt']['man']+prior['psqt']['king']+[prior['psqt']['tempo']],float);weights=np.array([prior['weights'][n] for n in names]);base=np.r_[ps,np.tile(weights,3)]
phasevec=np.r_[np.array(phase['psqt']['man']+phase['psqt']['king']+[phase['psqt']['tempo']]),[phase['phases'][p][n] for p in ['ending','middle','opening'] for n in names]]
def data(role):
 m=x[:,48]==role;d=np.array(x[m],float);z=d[:,33:46];f=np.concatenate([d[:,:33],*(z*mix[m,i,None] for i in range(3))],axis=1);return f,d[:,46],d[:,47],d[:,49]
X,y,w,b=data(0);D,dy,dw,db=data(1);den=w.sum()
# Preserve baseline material scale and direction of strategically sensible effects.
# Bound positional terms relative to one nominal man (100 units).
lo=np.array([0,0,0,-4,0,0,0,0,-5,0,-4,0,0]);hi=np.array([4,1.5,4,0,7,2,7,10,0,5,0,4,3])
low=np.r_[ps[:16]-15,ps[16:32]-20,0,np.tile(lo,3)]
high=np.r_[ps[:16]+15,ps[16:32]+20,30,np.tile(hi,3)]
Z=np.ascontiguousarray(X*(100/scale));basez=X@base/scale
def metrics(s,y,w):
 z=s/scale;p=expit(z);dec=y!=.5;return dict(loss=float(w@(np.logaddexp(0,z)-y*z)/w.sum()),brier=float(w@((p-y)**2)/w.sum()),mae=float(w@abs(p-y)/w.sum()),decisive_accuracy=float(w[dec]@((s[dec]>0)==(y[dec]>.5))/w[dec].sum()))
def train(lam):
 def f(u):
  zz=basez+Z@u;r=expit(zz)-y;g=Z.T@(w*r)/den+lam*u
  penalty=lam*(u@u)/2
  # Material value constrained to baseline means, avoid an arbitrary rescaling.
  for i,j,k in [(0,16,10),(16,32,4)]:
   mu=u[i:j].mean();penalty+=k*mu**2/2;g[i:j]+=k*mu/(j-i)
  p=u[33:].reshape(3,13);adj=np.diff(p,axis=0);penalty+=.05*np.sum(adj**2)/2;g[33:].reshape(3,13)[:-1]-=.05*adj;g[33:].reshape(3,13)[1:]+=.05*adj
  return float(w@(np.logaddexp(0,zz)-y*zz)/den+penalty),g
 opt=minimize(f,np.zeros(72),jac=True,bounds=list(zip((low-base)/100,(high-base)/100)),method='L-BFGS-B',options={'maxiter':150,'gtol':1e-6,'ftol':2e-9});q=base+opt.x*100;q[:33]=np.floor(q[:33]+.5);q[33:]=np.round(q[33:],4)
 m=metrics(D@q,dy,dw);print(lam,opt.nit,opt.success,m,flush=True);return q,m
q,m=min([train(l) for l in [.002,.01,.05]],key=lambda a:a[1]['loss'])
T,ty,tw,tb=data(2)
out={'baseline':metrics(tb,ty,tw),'original_phase':metrics(T@phasevec,ty,tw),'constrained':metrics(T@q,ty,tw),'dev':m,'note':'same reused final; all candidates selected only by dev'}
print(json.dumps(out,indent=2),flush=True)
model=phase.copy();model['version']='rdg-constrained-phase-experimental';model['psqt']['man']=list(map(int,q[:16]));model['psqt']['king']=list(map(int,q[16:32]));model['psqt']['tempo']=int(q[32]);model['phases']={p:dict(zip(names,map(float,q[33+i*13:33+(i+1)*13]))) for i,p in enumerate(['ending','middle','opening'])};model['training']={'kind':'Constrained phase fit; preserves material scale and feature signs','accepted':False,'sampleCounts':meta['sampleCounts'],'scale':scale}
(outdir/'model.json').write_text(json.dumps(model,indent=2)+'\n');(outdir/'report.json').write_text(json.dumps(out,indent=2)+'\n')
