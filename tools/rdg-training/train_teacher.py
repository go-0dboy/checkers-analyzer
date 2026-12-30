import numpy as np,json,sys,time
from scipy.optimize import minimize
from scipy.special import expit
from pathlib import Path
r=Path(sys.argv[1]);prior=json.load(open(sys.argv[2]));meta=json.load(open(r/'dataset.json'));names=meta['featureNames'][33:]
x=np.memmap(r/'js-features.f32',dtype='<f4',mode='r').reshape(-1,50);bb=np.loadtxt(r/'positions.tsv',delimiter='\t',usecols=(2,3,4,5),dtype=np.uint32);cnt=np.bitwise_count(bb[:,0]|bb[:,1]);t=np.clip((cnt.astype(float)-6)/8,0,2);mix=np.stack([np.maximum(0,1-t),1-abs(t-1),np.maximum(0,t-1)],axis=1)
# Exclude the regression game and its 180-degree color swaps from all raw training roles.
ex=np.loadtxt(r/'exclude.tsv',delimiter='\t',dtype=np.uint32).reshape(-1,4) if (r/'exclude.tsv').stat().st_size else np.empty((0,4),dtype=np.uint32);exmask=np.zeros(len(x),bool)
for q in ex:exmask|=np.all(bb==q,axis=1)
print('fixture overlap excluded',int(exmask.sum()),flush=True)
teacher=np.memmap(r/'teacher.f32',dtype='<f4',mode='r').reshape(-1,51);tt=np.clip((teacher[:,48].astype(float)-6)/8,0,2);tmix=np.stack([np.maximum(0,1-tt),1-abs(tt-1),np.maximum(0,tt-1)],axis=1)
def data(role):
 m=(x[:,48]==role)&~exmask;d=np.asarray(x[m],dtype=float);z=d[:,33:46];f=np.concatenate([d[:,:33],*(z*mix[m,i,None] for i in range(3))],axis=1);return f,d[:,46],d[:,47],d[:,49]
def teachers(role):
 m=teacher[:,47]==role;d=np.asarray(teacher[m],dtype=float);z=d[:,33:46];f=np.concatenate([d[:,:33],*(z*tmix[m,i,None] for i in range(3))],axis=1);return f,d[:,46],d[:,50]
ps=np.array(prior['psqt']['man']+prior['psqt']['king']+[prior['psqt']['tempo']],float);weights=np.array([prior['weights'][n] for n in names]);base=np.r_[ps,np.tile(weights,3)]
X,y,w,b=data(0);D,dy,dw,db=data(1);Q,qy,qb=teachers(0);V,vy,vb=teachers(1)
from scipy.optimize import minimize_scalar
scale=float(np.exp(minimize_scalar(lambda u:float(w@(np.logaddexp(0,b/np.exp(u))-y*b/np.exp(u))/w.sum()),bounds=(np.log(20),np.log(1000)),method='bounded').x))
den=w.sum();Z=np.ascontiguousarray(X*(100/scale));basez=X@base/scale;A=np.ascontiguousarray(X);Q=np.ascontiguousarray(Q);Q0=Q@base
lo=np.array([0,0,0,-3,0,0,0,0,-4,0,-3,0,0]);hi=np.array([3,1.25,3,0,5,1.5,6,8,0,4,0,3,2])
lower=np.r_[ps[:16]-12,ps[16:32]-15,0,np.tile(lo,3)]
upper=np.r_[ps[:16]+12,ps[16:32]+15,30,np.tile(hi,3)]
def metric(s,y,w):
 z=s/scale;p=expit(z);dec=y!=.5;return dict(loss=float(w@(np.logaddexp(0,z)-y*z)/w.sum()),brier=float(w@((p-y)**2)/w.sum()),mae=float(w@abs(p-y)/w.sum()),decisive_accuracy=float(w[dec]@((s[dec]>0)==(y[dec]>.5))/w[dec].sum()))
def huber(v,m=.6):return np.where(abs(v)<=m,.5*v*v,m*(abs(v)-.5*m))
def tm(s,y):return dict(mae=float(np.mean(abs(s-y))),rmse=float(np.sqrt(np.mean((s-y)**2))),huber=float(np.mean(huber((s-y)/100))))
def fit(lam):
 def f(u):
  zz=basez+Z@u; r=expit(zz)-y;g=Z.T@(w*r)/den+.003*u;pen=.003*(u@u)/2
  # Teacher on tactically resolved leaf: depth-8 target in centi-men.
  err=(Q0+100*Q@u-qy)/100;pen+=lam*np.mean(huber(err));g+=lam*(Q.T@np.clip(err,-.6,.6))/len(err)
  # discourage score inflation unrelated to game signal; retain original scale
  aerr=A@u;pen+=.012*(w@huber(aerr))/den;g+=.012*(A.T@(w*np.clip(aerr,-.6,.6)))/den
  for i,j,k in [(0,16,12),(16,32,6)]:
   mu=u[i:j].mean();pen+=k*mu**2/2;g[i:j]+=k*mu/(j-i)
  a=u[33:].reshape(3,13);d=np.diff(a,axis=0);pen+=.05*np.sum(d**2)/2;g[33:].reshape(3,13)[:-1]-=.05*d;g[33:].reshape(3,13)[1:]+=.05*d
  return float(w@(np.logaddexp(0,zz)-y*zz)/den+pen),g
 opt=minimize(f,np.zeros(72),jac=True,bounds=list(zip((lower-base)/100,(upper-base)/100)),method='L-BFGS-B',options={'maxiter':100,'ftol':2e-9,'gtol':1e-6})
 q=base+100*opt.x;q[:33]=np.floor(q[:33]+.5);q[33:]=np.round(q[33:],4)
 dm=metric(D@q,dy,dw);vm=tm(V@q,vy);score=dm['loss']+.04*vm['huber'];print(lam,opt.nit,opt.success,dm,vm,score,flush=True)
 return q,dict(lambda_teacher=lam,dev=dm,teacher_dev=vm,selection=score)
cands=[fit(l) for l in [.025,.075,.2]];q,selected=min(cands,key=lambda a:a[1]['selection'])
# Model choice is locked before reading final.
T,ty,tw,tb=data(2);U,uy,ub=teachers(2);rep={'fixture_overlap_excluded':int(exmask.sum()),'scale':scale,'teacher_samples':[len(qy),len(vy),len(uy)],'candidates':[m for _,m in cands],'selected':selected,'final':{'baseline':metric(tb,ty,tw),'candidate':metric(T@q,ty,tw),'teacher_baseline':tm(ub,uy),'teacher_candidate':tm(U@q,uy)}}
print(json.dumps(rep,indent=2),flush=True)
model={'format':'js-russian-draughts-strategic-phase-v1','version':'rdg-qresolved-teacher-r22-experimental','rulesRevision':3,'psqt':{**prior['psqt'],'rulesRevision':3,'man':list(map(int,q[:16])),'king':list(map(int,q[16:32])),'tempo':int(q[32])},'phases':{k:dict(zip(names,map(float,q[33+i*13:33+(i+1)*13]))) for i,k in enumerate(['ending','middle','opening'])},'training':{'kind':'RDG expected points plus capture-resolved depth-8 teacher, bounded phase weights','accepted':False,'sampleCounts':meta['sampleCounts'],'teacherSamples':rep['teacher_samples'],'scale':scale}}
(r/'R22-model.json').write_text(json.dumps(model,indent=2)+'\n');(r/'R22-report.json').write_text(json.dumps(rep,indent=2)+'\n')
