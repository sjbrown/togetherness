"""Photographs each toy as the app renders it, at 6x on transparency.
Usage: snap_toys.py APP_URL OUT_DIR"""
import sys
from playwright.sync_api import sync_playwright
C=[]
def a(n,t,**o): C.append([n,t,o])
for c,n in(('#ff6b57','a'),('#3f9dff','b'),('#ffd21f','c'),('#a868ff','d')):
    a('mU'+n,'meeple',color=c,size=2,orientation=2); a('mL'+n,'meeple',color=c,size=2,orientation=1)
for f,c in((4,'#5de085'),(8,'#dcb054'),(10,'#e85860'),(12,'#ea54b8'),(20,'#9a55ea')): a(f'd{f}','polyhedron',color=c,numFaces=f,showNumFaces=False)
for v in (1,20,7,13): a(f'gold{v}','polyhedron',color='#ffc62e',numFaces=20,showNumFaces=False,_v=v)
a('d100','polyhedron',color='#59c8e8',numFaces=100,showNumFaces=False)
a('d6','dice_d6',color='#a4e25a');a('bag','bag',color='#7b45d6');a('supply','supply',color='#ff8a3d')
for n,c in((0,'#fafafa'),): a('tok0','token_glass',color=c,value=0)
for n,v,c in(('goblin','goblin-head','#ee2222'),('elf','woman-elf-face','#ff6fae'),('wiz','wizard-face','#4a63ff'),('drag','dragon-head','#ffae00'),('cowl','cowled','#22c9ea'),('orc','orc-head','#38b26a'),('vamp','vampire-dracula','#8a35d8')): a(n,'token_glass',color=c,_icon=v,value=0)
a('kh','single_poker_card',color='#3b56d9',suit=1,rank=13);a('khno','single_poker_card',color='#3b56d9',suit=1,rank=13,_noheart=1);a('heart','single_poker_card',color='#3b56d9',suit=1,rank=13,_onlyheart=1)
a('back','single_poker_card',color='#3b56d9',suit=1,rank=13,topSide='.card_back')
for n,s,r in(('qs',4,12),('ad',3,1),('7c',2,7),('jh',1,11)): a(n,'single_poker_card',color='#3b56d9',suit=s,rank=r)
a('deck','poker_deck',color='#3b56d9',show_count=False,show_deck_name=False)
for v,c in((5,'#ff5a4f'),(10,'#2f6bff'),(25,'#1fae6a')): a(f'chip{v}','chip',color=c,value=v)
JS='''async ([n,t,o])=>{const L=await import('/layer_toys.js');const x=await L.fetchToySvgText(t);const P=L.buildToyPreview(t,x,o,{});
 const sv=P.querySelector('svg');for(const k of['x','y'])sv.setAttribute(k,0);const w=+sv.getAttribute('width'),h=+sv.getAttribute('height');
 if(o._v)P.querySelector('tspan.value').textContent=o._v;
 if(o._icon){P.querySelectorAll('.game-icon').forEach(e=>e.setAttribute('display',e.getAttribute('class').includes(o._icon)?'':'none'))}
 P.querySelectorAll('.object_shadow,.tt_shadow,.shadow,.tt_positions,.tt_target,.name_container,.result_container,[class*="tt_positions"],[class*="tt_shadow"],[class*="object_shadow"]').forEach(e=>e.remove());
 const txt=[...P.querySelectorAll('.card_front text')];const info=txt.map(e=>e.textContent.trim());
 if(o._noheart)P.querySelector('.tspan_suit').textContent='';
 if(o._onlyheart){P.querySelectorAll('.card_back').forEach(e=>e.remove());P.querySelectorAll('.card_front rect,.card_front path').forEach(e=>e.remove());P.querySelectorAll('.tspan_rank').forEach(e=>e.textContent='');[...P.querySelectorAll('.tspan_suit')].slice(1).forEach(e=>e.textContent='')}
 document.body.innerHTML='';document.documentElement.style.background=document.body.style.background='transparent';document.body.style.cssText='margin:0;background:transparent;position:static';
 const m=16,S=document.createElementNS('http://www.w3.org/2000/svg','svg');S.setAttribute('viewBox',`${-m} ${-m} ${w+2*m} ${h+2*m}`);const k=6;S.setAttribute('width',(w+2*m)*k);S.setAttribute('height',(h+2*m)*k);S.id='SHOT';S.style.cssText='display:block;background:transparent;position:absolute;left:0;top:0';S.appendChild(P);document.body.appendChild(S);return [w,h,info]}'''
meta={}
with sync_playwright() as p:
    b=p.chromium.launch();g=b.new_page(viewport={'width':1300,'height':1300});g.goto(sys.argv[1]+'/index.html');g.wait_for_timeout(3000)
    for c in C:
        try:
            w,h,i=g.evaluate(JS,c);g.wait_for_timeout(60)
            g.screenshot(path=f'{sys.argv[2]}/{c[0]}.png',omit_background=True,clip=dict(x=0,y=0,width=(w+32)*6,height=(h+32)*6));meta[c[0]]=[w,h]
        except Exception as e: sys.exit(f'could not photograph {c[0]}: {e}')
print(len(meta),'toys')
