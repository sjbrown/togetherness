"""Photographs each toy as the app renders it, at 6x on transparency.
Usage: snap_toys.py APP_URL OUT_DIR"""
import sys
from playwright.sync_api import sync_playwright
C=[]
def a(n,t,**o): C.append([n,t,o])
for c,n in(('#ff6b57','a'),('#3f9dff','b'),('#ffd21f','c'),('#a868ff','d')):
    a('mU'+n,'meeple',color=c,size=2,orientation=2); a('mL'+n,'meeple',color=c,size=2,orientation=1)
for f,c in((6,'#a4e25a'),(8,'#f0a830'),(10,'#2fc4dd'),(12,'#ea54b8'),(20,'#9a55ea')):
    a(f'd{f}','polyhedron',color=c,numFaces=f,showNumFaces=False);a(f'supply{f}','supply',color=c)
a('supplyFriend','supply',color='#ff6b57');a('supplyPlain','supply',color='#ff8a3d')
a('back','single_poker_card',color='#3b56d9',suit=1,rank=13,topSide='.card_back')
for n,s,r in(('9s',4,9),('10h',1,10),('8d',3,8),('kc',2,13)): a(n,'single_poker_card',color='#3b56d9',suit=s,rank=r)
a('deck','poker_deck',color='#3b56d9',show_count=False,show_deck_name=False)
JS='''async ([n,t,o])=>{const L=await import('/layer_toys.js');const x=await L.fetchToySvgText(t);const P=L.buildToyPreview(t,x,o,{});
 const sv=P.querySelector('svg');for(const k of['x','y'])sv.setAttribute(k,0);const w=+sv.getAttribute('width'),h=+sv.getAttribute('height');
 P.querySelectorAll('.object_shadow,.tt_shadow,.shadow,.tt_positions,.tt_target,.name_container,.result_container,[class*="tt_positions"],[class*="tt_shadow"],[class*="object_shadow"]').forEach(e=>e.remove());
 document.body.innerHTML='';document.documentElement.style.background=document.body.style.background='transparent';document.body.style.cssText='margin:0;background:transparent;position:static';
 const m=16,S=document.createElementNS('http://www.w3.org/2000/svg','svg');S.setAttribute('viewBox',`${-m} ${-m} ${w+2*m} ${h+2*m}`);const k=6;S.setAttribute('width',(w+2*m)*k);S.setAttribute('height',(h+2*m)*k);S.id='SHOT';S.style.cssText='display:block;background:transparent;position:absolute;left:0;top:0';S.appendChild(P);document.body.appendChild(S);return [w,h]}'''
meta={}
with sync_playwright() as p:
    b=p.chromium.launch();g=b.new_page(viewport={'width':1300,'height':1300});g.goto(sys.argv[1]+'/index.html');g.wait_for_timeout(3000)
    for c in C:
        try:
            w,h=g.evaluate(JS,c);g.wait_for_timeout(60)
            g.screenshot(path=f'{sys.argv[2]}/{c[0]}.png',omit_background=True,clip=dict(x=0,y=0,width=(w+32)*6,height=(h+32)*6));meta[c[0]]=[w,h]
        except Exception as e: sys.exit(f'could not photograph {c[0]}: {e}')
print(len(meta),'toys')
