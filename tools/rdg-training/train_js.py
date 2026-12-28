"""Fit existing JS strategic+PSQT HCE using RDG expected-game-score labels.
Validation selects regularization. Final is evaluated only after selection.
"""
import json,sys,os,time
from pathlib import Path
import numpy as np
from scipy.optimize import minimize,minimize_scalar
from scipy.special import expit
p=Path(sys.argv[1]);prior=json.loads(Path(sys.argv[2]).read_text());meta=json.loads((p/'dataset.json').read_text());names=meta['featureNames'][33:]
raw=np.memmap(p/'js-features.f32',dtype='<f4',mode='r').reshape(-1,50)
base=np.array(prior['psqt']['man']+prior['psqt']['king']+[prior['psqt']['tempo']]+[prior['weights'][x] for x in names],dtype=np.float64)
assert len(base)==46
def role(k):
 d=np.asarray(raw[raw[:,48]==k],dtype=np.float64)
 return np.ascontiguousarray(d[:,:46]),d[:,46].copy(),d[:,47].copy(),d[:,49].copy()
X,y,w,bscore=role(0);D,dy,dw,dscore=role(1)
assert np.max(np.abs(X@base-bscore))<=1.001
def loss(s,y,w,scale):
 z=s/scale
 return float(w@ (np.logaddexp(0,z)-y*z)/w.sum())
scale=float(np.exp(minimize_scalar(lambda u:loss(bscore,y,w,np.exp(u)),bounds=(np.log(20),np.log(1000)),method='bounded').x))
print('scale',scale,'baseline train/dev',loss(bscore,y,w,scale),loss(dscore,dy,dw,scale),'samples',len(y),len(dy),flush=True)
den=w.sum();basez=X@base/scale
# Bound changes and preserve approximate centi-man scale. Draw=0.5 is expected
# points, not a calibrated W/D/L probability distribution.
lo=np.r_[np.maximum(60,base[:16]-40),np.maximum(180,base[16:32]-100),-30,np.full(13,-30)]
hi=np.r_[np.minimum(190,base[:16]+40),np.minimum(450,base[16:32]+100),50,np.full(13,30)]
def quant(w):
 q=w.copy();q[:33]=np.floor(q[:33]+.5);q[33:]=np.round(q[33:],4);return q
def metrics(s,y,w,k):
 prob=expit(s/k);eps=1e-12;dec=y!=.5
 return {'loss':loss(s,y,w,k),'brier':float(w@((prob-y)**2)/w.sum()),'mae':float(w@np.abs(prob-y)/w.sum()),'decisive_accuracy':float(np.sum(w[dec]*((s[dec]>0)==(y[dec]>0.5)))/w[dec].sum()),'samples':len(y)}
def fit(lam,only):
 # Optimize offsets in units of 100 cp, anchor material scale.
 idx=np.arange(33,46)if only else np.arange(46)
 A=np.ascontiguousarray(X[:,idx]*(100/scale));bounds=list(zip((lo[idx]-base[idx])/100,(hi[idx]-base[idx])/100))
 def fun(u):
  zz=basez+A@u;r=expit(zz)-y
  data=float(w@(np.logaddexp(0,zz)-y*zz)/den)
  g=A.T@(w*r)/den+lam*u
  penalty=lam*.5*float(u@u)
  if not only:
   mu=u[:16].mean();penalty+=10*mu**2/2;g[:16]+=10*mu/16
  return data+penalty,g
 t=time.monotonic();opt=minimize(fun,np.zeros(len(idx)),jac=True,bounds=bounds,method='L-BFGS-B',options={'maxiter':100,'ftol':2e-9,'gtol':1e-6})
 o=base.copy();o[idx]+=opt.x*100;o=quant(o)
 res={'lambda':lam,'strategic_only':only,'iterations':int(opt.nit),'converged':bool(opt.success),'train':metrics(X@o,y,w,scale),'dev':metrics(D@o,dy,dw,scale),'seconds':time.monotonic()-t};print(json.dumps(res),flush=True)
 return res,o
candidates=[]
for only,lam in [(True,.002),(True,.02),(False,.002),(False,.02)]:
 candidates.append(fit(lam,only))
base_dev=metrics(dscore,dy,dw,scale);best=min(candidates,key=lambda x:x[0]['dev']['loss']);chosen=best[1] if best[0]['dev']['loss']<base_dev['loss'] else base
# Only after candidate selection is the final role read.
T,ty,tw,tscore=role(2)
model=json.loads(json.dumps(prior));model['version']='rdg-wdl-v1-experimental';model['rulesRevision']=3;model['psqt']['rulesRevision']=3
model['psqt']['man']=[int(x)for x in chosen[:16]];model['psqt']['king']=[int(x)for x in chosen[16:32]];model['psqt']['tempo']=int(chosen[32]);model['weights']={n:float(x)for n,x in zip(names,chosen[33:])}
report={'model':'JS strategic HCE, same runtime features','scale':scale,'baseline':{'train':metrics(bscore,y,w,scale),'dev':base_dev,'final':metrics(tscore,ty,tw,scale)},'candidates':[r for r,_ in candidates],'selected':best[0] if chosen is not base else 'baseline','final':metrics(T@chosen,ty,tw,scale)}
model['training']={'kind':'RDG quiet expected-score fit','sourceSha256':meta['sourceSha256'],'rules':meta['rules'],'sampleCounts':meta['sampleCounts'],'scale':scale,'selected':report['selected'],'accepted':False}
(p/'JS-HCE-RDG-v1.json').write_text(json.dumps(model,indent=2)+'\n');(p/'js-report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2),flush=True)
