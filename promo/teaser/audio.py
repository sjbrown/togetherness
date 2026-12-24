"""Synthesizes the soundtrack for film.html. Usage: audio.py OUT.wav"""
import sys
import numpy as np, wave
SR=44100;N=SR*30;rng=np.random.default_rng(4)
L=np.zeros(N+SR*3);Rr=L.copy()
def put(x,t,g=1,p=0):
    i=int(t*SR)
    if i>=N: return
    n=min(len(x),len(L)-i);L[i:i+n]+=x[:n]*g*np.sqrt((1-p)/2)*1.41;Rr[i:i+n]+=x[:n]*g*np.sqrt((1+p)/2)*1.41
T=lambda d:np.arange(int(d*SR))/SR
f=lambda m:440*2**((m-69)/12)
def pluck(m,d=.7,b=1.):
    t=T(d);F=f(m);x=sum(np.sin(2*np.pi*F*k*t)*np.exp(-t*(5+k*3.2)/b)/k**1.25 for k in range(1,8));return x*np.minimum(1,t/.003)*np.minimum(1,(d-t)/.03)
def bell(m,d=1.6):
    t=T(d);F=f(m);return sum(a*np.sin(2*np.pi*F*k*t)*np.exp(-t*e) for k,a,e in[(1,1,3),(2.76,.35,6),(5.4,.15,10)])*np.minimum(1,t/.002)
def whis(m,d):
    t=T(d);F=f(m)*(1+.006*np.sin(2*np.pi*5.6*t)*np.minimum(1,t/.15))*(1-.05*np.exp(-t*40));p=2*np.pi*np.cumsum(F)/SR;e=np.minimum(1,t/.025)*np.minimum(1,(d-t)/.05);return (np.sin(p)+.12*np.sin(2*p))*e
def bass(m,d=.42):
    t=T(d);return (np.sin(2*np.pi*f(m)*t)+.35*np.sin(4*np.pi*f(m)*t))*np.exp(-t*4)*np.minimum(1,t/.004)*np.minimum(1,(d-t)/.03)
def sweep(a,b,d,e=6,curve=1):
    t=T(d);u=(t/d)**curve;F=a*(b/a)**u;return np.sin(2*np.pi*np.cumsum(F)/SR)*np.exp(-t*e)*np.minimum(1,t/.003)*np.minimum(1,(d-t)/.02)
def noise(d,e,lo=0):
    x=rng.standard_normal(int(d*SR));
    if lo: x=np.convolve(x,np.ones(lo)/lo,'same')*np.sqrt(lo)
    else: x=np.diff(x,prepend=0)*.7
    return x*np.exp(-T(d)*e)
def kick(): return sweep(140,45,.28,11,.4)
def clap(): 
    x=noise(.16,26);t=T(.16);return x*(1+.8*(np.sin(2*np.pi*70*t)>0)*(t<.03))*.6
def boing(a=180,d=.55):
    t=T(d);F=a*(1+.45*np.sin(2*np.pi*13*t)*np.exp(-t*5))*(1+.5*t);return np.sin(2*np.pi*np.cumsum(F)/SR)*np.exp(-t*5.5)*np.minimum(1,t/.003)
pop=lambda a=420:sweep(a,a*2.6,.09,18)
def thud(): return np.concatenate([sweep(170,55,.25,12,.5)])+np.pad(noise(.06,60,6)*.5,(0,int(.25*SR)-int(.06*SR)))
B=.5
# lullaby
for i,m in enumerate([76,72,67,72,74]): put(bell(m),.05+i*.5,.17,(-1)**i*.3)
for i in range(4): put(pluck(48+[0,7,12,7][i],.4),.75+i*.333,.2,-.6)
# groove
CH=[[60,64,67,72],[57,60,64,69],[53,57,60,65],[55,59,62,67]];RT=[36,33,29,31]
def groove(t0,bars,drums=1,st=0,g=1):
    for b in range(bars):
        c=CH[(b+st)%4];r=RT[(b+st)%4]+12;t=t0+b*2
        for k,o in enumerate([0,.75,1.5,2,2.75,3.5]):
            for j,m in enumerate(c if k%2==0 else c[::-1]): put(pluck(m,.5,.8),t+o*B+j*.011,.075*g,.15)
        for o,m in[(0,r),(1.5,r+7),(2,r+12),(3,r+7)]: put(bass(m),t+o*B,.34*g)
        if drums:
            for o in(0,2): put(kick(),t+o*B,.5*g)
            for o in(1,3): put(clap(),t+o*B,.22*g,.1)
            for o in range(8): put(noise(.05,70),t+o*B/2,(.035,.065)[o%2]*g,-.3)
def tune(t0,ns,g=.1):
    for o,d,m in ns: put(whis(m,d*B*.95),t0+o*B,g,.05)
for i,(o,m) in enumerate([(0,67),(.5,72),(1,76)]): put(pluck(m,.5),3+o*B,.2)
groove(4,2,0,0);groove(8,2,1,0)
tune(8,[(0,.5,79),(.5,.5,76),(1,1,72),(2,.5,74),(2.5,.5,76),(3,1,79),(4,.5,81),(4.5,.5,79),(5,1,76),(6,1.4,72)])
# bag
for t in(12.5,13,13.5):
    put(bass(41),t,.36);[put(pluck(m,.25,.5),t+.25,.09) for m in(65,69,72)]
groove(14.5,.0 and 1 or 0);put(kick(),14.5,.7)
for i in range(3): put(kick(),14.5+i*.5,.4);put(clap(),14.75+i*.5,.2);[put(pluck(m,.4,.8),14.5+i*.5+j*.01,.09) for j,m in enumerate((65,69,72,77))]
# goblin: sneaky A minor pizz
for i,m in enumerate([45,52,51,52,45,52,50,47,45,52,51,52,45,44,45,None]):
    t=16+i*.25
    if m and not 17.9<=t<18.3: put(pluck(m,.22,.55),t,.27,-.1);put(noise(.03,90),t+.125,.05,.4)
# breathless
for i in range(7):
    t=20.95+i*.42
    if t<23.5: put(sweep(75,42,.16,12),t,.75);put(sweep(68,40,.16,14),t+.14,.5)
t=T(2.6);tr=sum(np.sin(2*np.pi*f(m)*(1+.003*np.sin(2*np.pi*(5+j)*t))*t) for j,m in enumerate((64,67,70,73)))*(.55+.45*np.sin(2*np.pi*13*t))*(t/2.6)**2;tr[-400:]*=np.linspace(1,0,400);put(tr,21,.075)
# finale (cut at 23.8)
[put(pluck(m,1.4,2),23.8+j*.01,.12) for j,m in enumerate((48,60,64,67,72,76))];put(kick(),23.8,.7);put(noise(1.2,4.5),23.8,.12)
groove(24,2,1,0,1);groove(28,1,1,3,1)
tune(24,[(0,.5,79),(.5,.5,76),(1,1,72),(2,.5,74),(2.5,.5,76),(3,1,79),(4,.5,81),(4.5,.5,84),(5,1,79),(6,.5,76),(6.5,.5,74),(7,.8,72),(8,.5,74),(8.5,.5,76),(9,.5,77),(9.5,.5,79),(10,1.3,83)])
[put(pluck(m,1.2,2),29.5+j*.02,.13) for j,m in enumerate((48,60,64,67,72,84))]
# sfx
for i in range(4): put(sweep(500,700,.05,30),.92+i*.333,.12,-.5)
put(boing(),2.55,.5);put(pop(600),2.6,.2)
for i in range(4):
    put(pop(380+i*70),4.1+i*.42,.35,(-.4,.4)[i%2]);put(sweep(300+i*50,1300+i*150,.32,4),6.75+i*.16,.17,(-.4,.4)[i%2])
    put(thud(),8.75+i*.5,.5);put(boing(230+i*45,.35),8.75+i*.5,.22,-.45+i*.3)
put(sweep(900,200,.4,3),7.6,.12);put(noise(.35,7,20),7.65,.07)
put(thud(),12.12,.8)
for h,a in((13.5,330),(14,430)): put(sweep(a*.6,a*2.4,.13,8),h,.5);put(pop(a),h+.02,.2)
put(sweep(120,420,.3,.5),14.2,.2);put(boing(140,.7),14.5,.45);put(noise(.3,14,3),14.5,.18)
for i in range(16): put(pluck(84+int(rng.integers(0,14)),.15,.4),14.6+i*.055,.08,rng.uniform(-.8,.8))
put(sweep(260,900,.18,4),15.32,.3);put(boing(260,.3),15.45,.15)
for i in range(18): put(thud(),14.98+i*.022,.13,rng.uniform(-.8,.8));put(noise(.03,120,2),14.98+i*.022,.16,rng.uniform(-.8,.8))
for t0 in(13.92,14.42): put(thud(),t0,.45);put(noise(.03,120,2),t0,.25)
put(noise(.3,6,14),16.45,.12,-.5);put(noise(.3,7,10),16.05,.1,.5)
put(thud(),17.45,.6);put(sweep(350,1500,.25,3),17.95,.28);put(bell(84,.7),18.27,.2,-.4);put(boing(300,.3),18.27,.22,-.4)
put(noise(.6,4,10),18.95,.12,-.5);put(sweep(400,1400,.45,2),18.95,.12,-.6);put(noise(.35,6,16),19.1,.13,.4);put(thud(),19.48,.3,.4)
for t0,g in((20.35,1),(20.95,.6)): put(thud(),t0,.8*g);[put(noise(.03,120,2),t0+k*.05,.2*g/(k+1)) for k in range(4)]
put(thud(),25.1,.35,-.6);put(pop(350),26.92,.3);put(sweep(1100,350,.2,5),28.6,.16);put(pop(800),28.78,.2)
x=np.stack([L,Rr],1)[:N]
# small room
for d,g in((.031,.16),(.047,.12),(.073,.08)):
    k=int(d*SR);x[k:]+=x[:-k][:,::-1]*g
x=np.tanh(x*1.5/np.percentile(abs(x),99.9))*.8
x[-6000:]*=np.linspace(1,0,6000)[:,None]
w=wave.open(sys.argv[1],'wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR);w.writeframes((x*32767).astype('<i2').tobytes())
