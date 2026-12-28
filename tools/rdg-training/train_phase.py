"""Train stage-aware strategic weights on the existing leakage-controlled RDG split.
PSQT weights are shared, strategic features taper by piece count exactly as v0.4.2.
"""
import numpy as np,json,sys,time
from scipy.optimize import minimize
from scipy.special import expit
from pathlib import Path
root=Path(sys.argv[1]); prior=json.loads(Path(sys.argv[2]).read_text()); static=json.loads((root/'JS-HCE-RDG-v1.json').read_text()); stat_report=json.loads((root/'js-report.json').read_text()); meta=json.loads((root/'dataset.json').read_text())
names=meta['featureNames'][33:]; scale=stat_report['scale']
data=np.memmap(root/'js-features.f32',mode='r',dtype='<f4').reshape(-1,50)
W=np.loadtxt(root/'positions.tsv',delimiter='\t',usecols=(2,3),dtype=np.uint32)
cnt=np.bitwise_count(W[:,0]|W[:,1]); t=np.clip((cnt.astype(float)-6)/8,0,2); mix=np.stack([np.maximum(0,1-t),1-abs(t-1),np.maximum(0,t-1)],axis=1)
def vec(model):return np.array(model['psqt']['man']+model['psqt']['king']+[model['psqt']['tempo']]+[model['weights'][n] for n in names],float)
base=vec(prior); st=vec(static); init=np.r_[st[:33],np.tile(st[33:],3)]
def arrays(role):
 m=data[:,48]==role; d=np.array(data[m],dtype=float); z=d[:,33:46]; x=np.concatenate([d[:,:33],*(z*mix[m,i,None] for i in range(3))],axis=1);return x,d[:,46],d[:,47],d[:,49],d[:,:46]
X,y,w,_,_=arrays(0); D,dy,dw,ds,DX=arrays(1);den=w.sum()
def metrics(s,y,w):
 z=s/scale;p=expit(z);dec=y!=.5;return dict(loss=float(w@(np.logaddexp(0,z)-y*z)/w.sum()),brier=float(w@((p-y)**2)/w.sum()),mae=float(w@abs(p-y)/w.sum()),decisive_accuracy=float(w[dec]@((s[dec]>0)==(y[dec]>.5))/w[dec].sum()),samples=len(y))
Z=np.ascontiguousarray(X[:,33:]*(100/scale)); bz=X@init/scale
def fit(lam):
 def fun(u):
  zz=bz+Z@u;r=expit(zz)-y;diff=u.reshape(3,13);adj=np.diff(diff,axis=0);smoothing=.02; g=Z.T@(w*r)/den+lam*u;g=g.reshape(3,13);g[:-1]-=smoothing*adj;g[1:]+=smoothing*adj
  return float(w@(np.logaddexp(0,zz)-y*zz)/den+lam*(u@u)/2+smoothing*np.sum(adj*adj)/2),g.ravel()
 opt=minimize(fun,np.zeros(39),jac=True,bounds=[((-30-x)/100,(30-x)/100) for x in init[33:]],method='L-BFGS-B',options={'maxiter':100,'ftol':2e-9,'gtol':1e-6})
 p=init.copy();p[33:]=np.round(p[33:]+100*opt.x,4)
 return p,dict(lam=lam,nit=opt.nit,success=bool(opt.success),dev=metrics(D@p,dy,dw))
cands=[fit(l) for l in [.002,.02]]
baseDev=metrics(ds,dy,dw);staticDev=metrics(DX@st,dy,dw); p,r=min(cands,key=lambda a:a[1]['dev']['loss']); phase=r['dev']['loss']<staticDev['loss'] and r['dev']['loss']<baseDev['loss']
T,ty,tw,ts,TX=arrays(2)
report={'training':'same RDG split as earlier experiment; final reused for comparison only','dev':{'baseline':baseDev,'static':staticDev,'phase':[r for p,r in cands]},'selection':'phase' if phase else 'static','final':{'baseline':metrics(ts,ty,tw),'static':metrics(TX@st,ty,tw),'phase':metrics(T@p,ty,tw)}}
model=static.copy()
if phase:
 model['format']='js-russian-draughts-strategic-phase-v1';model['version']='rdg-wdl-phase-v2-experimental';model.pop('weights',None);model['phases']={n:dict(zip(names,map(float,p[33+i*13:33+(i+1)*13]))) for i,n in enumerate(['ending','middle','opening'])};model['training']={**model['training'],'kind':'RDG phase strategic expected-score fit','phase_fit':r,'accepted':False}
(root/'RDG-selected.json').write_text(json.dumps(model,indent=2)+'\n');(root/'phase-report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2),flush=True)
