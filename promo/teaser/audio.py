"""Synthesizes the soundtrack for film.html. Usage: audio.py OUT.wav"""
import sys
import numpy as np, wave
SR=44100;N=SR*32;rng=np.random.default_rng(4)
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
# 1 together
groove(0,3);tune(0,[(0,.5,79),(.5,.5,76),(1,1,72),(2,.5,74),(2.5,.5,76),(3,1,79),(4,.5,81),(4.5,.5,79),(5,.7,76),(6,.5,79),(6.5,.5,76),(7,1,72),(8,.5,74),(8.5,.5,76),(9,.5,77),(9.5,.5,79),(10,1.5,83)])
for i in range(6): put(pop(500+60*(i%3)),i*.5,.1,(-.3,.3)[i%2])
for i in range(8): put(noise(.05,60,4),3.4+i/3*.95,.12,np.sin(i))
# 2 the draw: tense plucks, a card at a time, then everyone hops off
put(thud(),6.4,.5)
for i in range(7): put(pluck((45,52)[i%2],.3,.6),6+i*.5,.26);put(noise(.03,90),6.25+i*.5,.05,.4)
for i in range(4):
    p=-.6+i*.4;put(noise(.16,18,5),6.95+i*.2,.3,p);put(noise(.12,22,3),8+i*.35,.3,p);put(pluck((76,79,72,83)[i],.5),8.2+i*.35,.24,p);put(pop(420),8.05+i*.35,.12,p)
for i,n in enumerate((9,10,8,13)):
    for j in range(n): put(pluck((72,76,67,79)[i]-j%5*2+(j//5),.22,.6),9.6+(j+1)*.18,.13*(1-j*.045),(-.8,.8)[i%2]*min(1,j/5))
put(sweep(900,300,1.6,1.4),9.6,.06)
for i,m in enumerate((76,72,69,64)): put(bell(m),12.0+i*.36,.16*(1-i*.12),(-.7,.7,-.5,.5)[i])
# 3 the supply
put(thud(),13.72,.8);groove(14,1,0,2,.8);
for i,m in enumerate((53,57,60,57,53,57)): put(pluck(m,.3,.6),16+i*.125,.12)
for w in range(5):
    for k in range(5):
        f0=560-w*60;t=14.35+w*.42+k*.08;put(pop(f0+(k*97)%240),t,.2,rng.uniform(-.4,.4));put(noise(.04,80,2),t+.5,.2,rng.uniform(-.8,.8));put(pluck(84+k%5*2,.12,.4),t+.5,.04)
for i,s0 in enumerate((14.2,14.62,15.04,15.46,15.88,16.55)): put(sweep(300+i*40,800+i*90,.14,6),s0,.18)
for i in range(4): put(pop(600+i*80),16.6+i*.25,.12,-.6)
t=T(.75);put(np.sin(2*np.pi*np.cumsum(110+260*(t/.75)**2)/SR)*(.6+.4*np.sin(2*np.pi*22*t))*(t/.75)*np.minimum(1,(.75-t)/.02),16.75,.32)
put(noise(.7,6,14),17.5,.55);put(noise(.5,5,30),17.5,.4);put(sweep(190,70,.4,6),17.5,.4)
for i,m in enumerate((58,57,56)): put(whis(m,.27),17.95+i*.27,.13)
put(pop(500),18.3,.25);put(pluck(88,.3),18.79,.12,-.3);put(noise(.04,80,2),18.79,.25,-.3)
# 4 roll
groove(19,2,1,0);
for i in range(18): put(noise(.24,9,40),19+i*.25,.16,(-.2,.2)[i%2]);put(sweep(75,50,.16,12),19+i*.25,.3)
for i in range(4): t=20.1+i*.55;put(sweep(350+i*70,1300+i*200,.3,4),t,.18);put(boing(230+i*50,.35),t+.42,.24,-.5+i*.33);put(thud(),t+.42,.4)
tune(19,[(0,.5,72),(.5,.5,74),(1,.5,76),(1.5,1,79),(3,.5,76),(3.5,.5,79),(4,.5,81),(4.5,.5,79),(5,.5,76),(5.5,1,81),(7,.9,83)])
for i in range(4): put(clap(),23+i*.2,.15+.05*i);put(kick(),23+i*.2,.4)
put(sweep(300,1900,.5,1),23.4,.2);put(noise(.6,-3,8),23.35,.03)
# 5 one table
[put(pluck(m,1.4,2),23.97+j*.01,.12) for j,m in enumerate((48,60,64,67,72,76))];put(noise(1.2,4.5),23.97,.1)
groove(24,4)
tune(24,[(0,.5,79),(.5,.5,76),(1,1,72),(2,.5,74),(2.5,.5,76),(3,1,79),(4,.5,81),(4.5,.5,84),(5,1,79),(6,.5,76),(6.5,.5,74),(7,.8,72),(8,.5,79),(8.5,.5,81),(9,1,84),(10,.5,83),(10.5,.5,81),(11,1,79),(12,.5,77),(12.5,.5,79),(13,.5,81),(13.5,.5,83),(14,1.3,84)])
for i in range(4): put(pop(380+i*70),24.35+i*.22,.32,(-.4,.4)[i%2])
for k in range(3): put(boing(260+k*50,.3),26.05+k*.45,.2);put(thud(),26.05+k*.45,.35)
put(sweep(900,300,.3,3),27.9,.14);put(thud(),28.2,.7);put(boing(170,.5),28.2,.3);put(pop(600),28.5,.2);put(pop(300),29.1,.2,-.6)
for i,g in enumerate((.5,.35,.25)): put(noise(.04,90,2),29.1+i*.3,g,.8-i*.1);put(thud(),29.1+i*.3,g*.7,.7)
put(bell(84),30,.24,.4);put(bell(88),30.1,.16,.4)
[put(pluck(m,1.2,2),31.5+j*.02,.13) for j,m in enumerate((48,60,64,67,72,84))]
x=np.stack([L,Rr],1)[:N]
# small room
for d,g in((.031,.16),(.047,.12),(.073,.08)):
    k=int(d*SR);x[k:]+=x[:-k][:,::-1]*g
x=np.tanh(x*1.5/np.percentile(abs(x),99.9))*.8
x[-6000:]*=np.linspace(1,0,6000)[:,None]
w=wave.open(sys.argv[1],'wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR);w.writeframes((x*32767).astype('<i2').tobytes())
