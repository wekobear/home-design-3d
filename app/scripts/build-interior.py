"""Original furnishing pack and editable apartment for Blender 5.2.
blender -b --factory-startup --python app/scripts/build-interior.py -- /path/to/apartment.blend
Coordinates used below are (x, z, height) in plan metres. The web runtime
keeps its live wall and floor meshes; only the furnishing collections ship.
"""
from pathlib import Path
from math import sin, cos, pi, atan2, sqrt, hypot
import json, sys, random
import bpy, numpy as np
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
dest = Path(sys.argv[sys.argv.index('--')+1]).resolve()
house = json.loads((ROOT / 'src/data/house.json').read_text())
items = json.loads((ROOT / 'src/data/default-layout.json').read_text())['items']
drawing = json.loads((ROOT / 'src/data/drawing-layout.json').read_text())
sheet_only = [i for i in drawing if not any(j['id']==i['id'] for j in items)]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system='METRIC'
bpy.context.preferences.filepaths.save_version = 0
rng = random.Random(20261228)
tau=pi*2
oak='bc8d62'; honey='d7b187'; walnut='835636'; ash='a88467'; linen='eee3ce'
rice='faf6ec'; parchment='e3d6c3'; sage='869d88'; lake='526962'; rust='ba6d45'
sand='c99760'; brass='bf914e'; coal='25262b'; iron='4d5252'; glass='8ca4af'; ink='343736'
stone='e5e0d6'; tea='69503f'; khaki='beb495'; cream='fff3db'; lamp='ffe4ad'
pal=[linen,ash,sage,rice,tea,rust,lake,khaki]
mats={}

# Seamless procedural surface maps. No file paths or third party textures.
def material(name, rough, pattern=None):
    m=bpy.data.materials.new(name)
    graph=m.node_tree; nodes=graph.nodes
    p=nodes.get('Principled BSDF')
    p.inputs['Roughness'].default_value=rough
    if name=='Brushed': p.inputs['Metallic'].default_value=.25
    c=nodes.new('ShaderNodeVertexColor'); c.layer_name='Color'; c.location=(-740,80)
    color=c.outputs['Color']
    if pattern is not None:
        n=len(pattern)
        im=bpy.data.images.new(name+' grain',n,n,alpha=False)
        a=np.ones((n,n,4),dtype='f');a[:,:,:3]=np.clip(pattern,.48,1.)[:,:,None]
        im.pixels.foreach_set(a.ravel()); im.update(); im.pack()
        t=nodes.new('ShaderNodeTexImage'); t.image=im; t.location=(-740,-100)
        mul=nodes.new('ShaderNodeMixRGB'); mul.blend_type='MULTIPLY'; mul.inputs[0].default_value=1; mul.location=(-270,80)
        graph.links.new(c.outputs[0],mul.inputs[1]);graph.links.new(t.outputs[0],mul.inputs[2])
        color=mul.outputs[0]
    graph.links.new(color,p.inputs['Base Color'])
    mats[name]=m
v,u=np.mgrid[:256,:256]/256*tau
noise=np.random.default_rng(302).normal(0,1,u.shape)
g=v+.027*sin(1.)*np.cos(2*u+np.cos(3*v))+.015*np.sin(u*4+v*8)
material('Natural oak',.56,.915+.033*np.sin(35*g)+.04*np.sin(g*77+np.cos(4*u))+.026*np.cos(12*g)+noise*.022)
material('Linen',.92,.926+.023*np.sin(71*u)+.021*np.sin(97*v)+noise*.045)
material('Porcelain',.24,.962-.072*np.power(.5+.5*np.sin(4*u+3*v+2*np.sin(3*u+v)+np.cos(6*v)),18)+noise*.009)
material('Brushed',.28)
material('Satin',.68)
material('Panel light',.52)
W='Natural oak'; T='Linen'; M='Brushed'; S='Satin'; P='Porcelain'; L='Panel light'
groups={}
def collection(name):
    col=bpy.data.collections.new(name)
    scene.collection.children.link(col)
    return col
fixed=collection('01   Interior')
movable=collection('02   Furniture')
shell=collection('03   Architecture')
lamps=collection('04   Lights and cameras')
def group(name,collection=fixed):
    global geo
    geo=([],[],[],[],[],collection)
    groups[name]=geo

def mesh(points,faces,col,mat=S,smooth=False,shades=None):
    verts,polys,tints,indices,soft,_=geo
    k=len(verts)
    verts.extend((x,-z,y) for x,z,y in points)
    polys.extend(tuple(k+i for i in reversed(face)) for face in faces)
    indices.extend([mat]*len(faces));soft.extend([smooth]*len(faces))
    rgb=tuple(int(col[i:i+2],16)/255 for i in (0,2,4))
    if shades is None:tints.extend([rgb+(1.,)]*len(points))
    else:tints.extend(tuple(min(1.,x*t) for x in rgb)+(1.,) for t in shades)

def skin(loops,col,mat=S,smooth=True,closed=True,shades=None):
    n=len(loops[0]);k=(len(loops)-1)*n
    fs=[]
    for start in range(0,k,n):
        for i in range(n):
            a=start+i;b=start+(i+1)%n
            fs.append((a,b,b+n,a+n))
    if closed:fs.extend([tuple(reversed(range(n))),tuple(range(k,k+n))])
    mesh([p for ring in loops for p in ring],fs,col,mat,smooth,shades)

def rect(x,z,y,w,d,h,col,mat=S,r=0,a=0,tilt=0):
    """Centred in plan, y at bottom. Corners with a beveled profile."""
    r=min(r,w*.47,h*.47,d*.47)
    ca,sa=cos(a),sin(a)
    def at(dx,dz,dy):
        if tilt:
            dz,dy=cos(tilt)*dz-sin(tilt)*(dy-h/2),cos(tilt)*(dy-h/2)+sin(tilt)*dz+h/2
        return (x+dx*ca-dz*sa,z+dx*sa+dz*ca,y+dy)
    if not r:
        ends=[(w/2,d/2),(-w/2,d/2),(-w/2,-d/2),(w/2,-d/2)]
        skin([[at(X,Z,Y) for X,Z in ends] for Y in (0,h)],col,mat,False,True,[.91]*4+[1]*4)
        return
    corners=[(w/2-r,d/2-r),(-w/2+r,d/2-r),(-w/2+r,-d/2+r),(w/2-r,-d/2+r)]
    loops=[];sh=[]
    for b,dy,t in ((.13,0,.74),(.76,.23*r,.9),(1,r,.98),(1,h-r,1),(.76,h-.23*r,1.02),(.13,h,1)):
        ring=[]
        for j,(X,Z) in enumerate(corners):
            for i in range(3):
                q=(j+i*.5)*pi/2
                ring.append(at(X+r*b*cos(q),Z+r*b*sin(q),dy))
                sh.append(t)
        loops.append(ring)
    skin(loops,col,mat,True,True,sh)

def turn(x,z,y,profile,col,mat=S,n=16,ratio=1,smooth=True):
    loops=[[(x+r*cos(tau*i/n),z+r*ratio*sin(tau*i/n),y+h) for i in range(n)] for h,r in profile]
    skin(loops,col,mat,smooth)
def disc(x,z,y,r,h,col,mat=S,n=16,ratio=1):
    turn(x,z,y,[(0,r),(h,r)],col,mat,n,ratio,False)
def rod(A,B,r,col,mat=M,n=8,r2=None):
    a,b=Vector(A),Vector(B)
    axis=(b-a).normalized()
    p=axis.orthogonal().normalized()
    q=axis.cross(p)
    profile=[cos(i*tau/n)*p+sin(i*tau/n)*q for i in range(n)]
    skin([[v+t*u for u in profile] for v,t in ((a,r),(b,r2 or r))],col,mat,False)
def arc(x,z,y,r,start,end,thick,col,mat=M,n=15):
    last=None
    for i in range(n+1):
        a=start+(end-start)*i/n;pt=(x+r*cos(a),z,y+r*sin(a))
        if last:rod(last,pt,thick,col,mat,6)
        last=pt

def books(x,z,y,n=6):
    for i in range(n):
        h=rng.uniform(.145,.235);zz=z+rng.uniform(-.015,.015)
        rect(x,z if i==0 else zz,y,.038,.135,h,rng.choice(pal))
        if i%3: rect(x,zz,y+.045,.039,.138,.009,honey)
        x+=.041
def plant(x,z,y,s=1,leaves=11):
    turn(x,z,y,[(0,.076*s),(.015*s,.1*s),(.19*s,.123*s),(.22*s,.118*s)],parchment,P,n=18)
    disc(x,z,y+.218*s,.1*s,.006*s,tea,n=16)
    for i in range(leaves):
        a=i*2.4;h=rng.uniform(.32,.69)*s;d=(.11+.07*sin(i))*s
        root=Vector((x,z,y+.205*s));side=Vector((sin(a),-cos(a),0));fwd=Vector((cos(a),sin(a),0))
        base=root+fwd*d+Vector((0,0,h*.72))
        rod(root,base,.006*s,lake,S,5)
        pts=[];faces=[]
        for j in range(6):
            t=j/5;w=.057*s*(sin(pi*t)**.66+.01)
            mid=base+fwd*(.14*s*t)+Vector((0,0,h*.29*t+.07*s*sin(t*pi)))
            pts.extend([mid+side*w,mid+Vector((0,0,.22*w)),mid-side*w])
            if j:
                for k in range(2):
                    q=(j-1)*3+k;faces.append((q,q+3,q+4,q+1))
        mesh(pts,faces,rng.choice(['486245','557456','739362','67814d','8d9d68']),S,True,[.9,1.12,.85]*6)

def vase(x,z,y,s=1):
    turn(x,z,y,[(a*s,b*s) for a,b in [(0,.054),(.08,.083),(.13,.076),(.18,.037),(.23,.035)]],rice,P,18)
    for j in range(4):
        a=j*2.4
        A=Vector((x,z,y+.2*s)); B=Vector((x+cos(a)*.14*s,z+sin(a)*.13*s,y+(.45+.08*sin(a))*s))
        rod(A,B,.0025*s,tea,S,5)
        for i in range(5):
            start=A.lerp(B,.27+i*.17);off=Vector((cos(a+i*3)*.038*s,sin(a+i*3)*.042*s,.033*s))
            end=start+off
            broad=Vector((-.32*off.y,.32*off.x,.006*s))
            mesh([start,start+off*.5+broad,end,start+off*.5-broad],[(0,1,2,3)],rng.choice([sage,lake,khaki]))
def cup(x,z,y):
    turn(x,z,y,[(0,.034),(.012,.04),(.082,.043),(.083,.038),(.072,.037)],rice,P,n=14)
    disc(x,z,y+.074,.036,.002,tea,n=14)
    arc(x+.043,z,y+.046,.026,-1.6,1.6,.005,rice,P,7)

def cabinet(x,z,w,d,h,n,color=oak,front=-1):
    rect(x,z,.022,w-.06,d-.06,.095,tea)
    rect(x,z,.105,w-.015,d-.04,h-.148,tea)
    for i in range(n):
        xx=x-w/2+w*(i+.5)/n
        rect(xx,z,.11,w/n-.008,d-.008,h-.178,color,W)
        rect(xx,z+front*(d/2+.007),h-.16,.112,.014,.012,brass,M)
    rect(x,z,h-.047,w,d+.008,.047,stone,'Kitchen worktop' if geo is groups.get('builtins_kitchen') else P,.008)
def molding(x,z,w,h,n,mat=oak):
    for i in range(n):
        rect(x-w/2+w*(i+.5)/n,z,.105,w/n*.63,.024,h,mat,W)

def picture(x,z,y,w,h,sign):
    """Recessed mat, terracotta sun and layered mountain relief."""
    rect(x,z,y,w,.046,h,walnut,W)
    zz=z+sign*.024
    rect(x,zz,y+.019,w-.038,.003,h-.038,rice)
    width=w*.88; height=h*.82
    bottom=y+h*.09
    def at(u,v,layer):return (x+(u-.5)*width,zz+sign*(.003+.001*layer),bottom+v*height)
    mesh([at(i,j,0) for i,j in [(0,0),(1,0),(1,1),(0,1)]],[(0,1,2,3)],'e8d6b6',T)
    pts=[at(.69+cos(i*tau/32)*.12*height/width,.67+sin(i*tau/32)*.12,1) for i in range(32)]
    mesh(pts,[tuple(range(32))],rust)
    for i,c in enumerate(['b4b49b','849689','496660','344944']):
        pts=[];faces=[]
        for j in range(49):
            t=j/48
            top=.51-i*.115+.083*sin(t*9+i*4)+.04*sin(t*18+i*5)+.02*cos(30*t)
            pts.extend([at(t,0,i+2),at(t,top,i+2)])
            if j:faces.append((2*j-2,2*j-1,2*j+1,2*j))
        mesh(pts,faces,c,T)

def upholstery(x,z,y,w,d,h,col,lean=0):
    rect(x,z,y,w,d,h,col,T,min(w,d,h)*.39,tilt=lean)

def movable_furniture():
    for item in items+sheet_only:
        group(item['id'],movable)
        tp=item['assetId'];x,z,w,d,h=[item[s] for s in ('x','z','w','d','h')]
        if tp=='sofa_long':
            for i in [-1,1]:
                for j in [-1,1]:disc(x+i*.73,z+j*.34,0,.04,.14,walnut,W,10)
            rect(x,z,.11,w-.1,d-.06,.085,walnut,W,.03)
            rect(x,z,.17,w,d-.035,.143,'cdb69d',T,.06)
            for i in [-1,1]:
                upholstery(x+i*.813,z,.235,.174,.917,.368,'e8dac3')
                upholstery(x+i*.36,z-.115,.283,.71,.69,.186,'efe4d1')
                upholstery(x+i*.37,z+.309,.31,.726,.243,.492,'e8dac3',-.13)
                upholstery(x+i*.586,z+.074,.419,.311,.154,.317,sage if i==1 else rust,-.32)
            upholstery(x-.147,z+.101,.417,.423,.115,.22,parchment,-.32)
        elif item['id']=='f_perch':
            # The drawing shows a cantilever above the upholstered seat.
            rect(x-.114,z,.019,.348,.31,.023,iron,M,.01)
            for off in (-.12,.12):
                rect(x-.24,z+off,.038,.022,.021,.623,walnut,W)
            rect(x,z,.659,w,d,.04,stone,P,.019)
            disc(x-.067,z,.7,.128,.014,honey,W,24)
            cup(x-.069,z,.714)
        elif item['id'].startswith('f_stool_'):
            for i in (-1,1):
                for j in (-1,1):
                    rod((x+.128*i,z+.127*j,.01),(x+.101*i,z+.101*j,.57),.015,walnut,W,8)
                rod((x-.116,z+.117*i,.222),(x+.116,z+.117*i,.222),.011,brass,M,8)
            disc(x,z,.553,.187,.047,honey,W,24)
            disc(x,z,.6,w/2,.06,sage,T,32)
        elif tp=='coffee_table':
            # Fluted, low-profile travertine coffee table
            turn(x,z,.015,[(0,.195),(.04,.216),(.377,.189),(.394,.23)],oak,W,32,.8)
            for i in range(32):
                a=tau*i/32
                rod((x+.211*cos(a),z+.168*sin(a),.055),(x+.187*cos(a),z+.148*sin(a),.392),.008,walnut,W,6)
            rect(x,z,.393,w,d,.055,'f0e5d4',P,.026)
            rect(x-.18,z,.45,.276,.185,.026,sage,T,a=.2)
            rect(x-.18,z,.479,.24,.176,.02,linen,a=-.08)
            disc(x+.207,z-.045,.45,.128,.012,honey,W,24)
            cup(x+.177,z-.041,.462)
            turn(x+.26,z-.017,.462,[(0,.034),(.061,.031),(.075,.015)],lake,P,12)
        elif tp=='rug_rect':
            rect(x,z,.003,w,d,.011,'ddc9aa',T)
            for distance,t in ((.04,.007),(.089,.018),(.128,.007)):
                for s in [-1,1]:
                    rect(x,z+s*(d/2-distance),.014,w-2*distance+t,t,.001,ash,T)
                    rect(x+s*(w/2-distance),z,.014,t,d-2*distance,.001,ash,T)
            for j in range(12):
                cx=x+(j-5.5)*.126
                for i in [-1,1]:
                    pts=[(cx+off,z+i*(.45+delta),.015) for off,delta in [(-.044,0),(0,-.029),(.044,0),(0,.029)]]
                    mesh(pts,[(0,1,2,3)],tea,T)
        elif tp=='tv_cabinet':
            cabinet(x,z,w,d,h,4,oak,1)
            for i in range(4):
                rect(x+.48,z,.45+i*.021,.217,.161,.021,pal[i],T,a=.1*i)
            vase(x-.606,z,h,.72)
        elif tp=='plant':
            plant(x,z,0,1.49,19)
            # The canopy belongs inside the specified planter footprint.
            pts=geo[0]
            pts[:]=[(x+.45*(px-x),-z+.45*(py+z),pz) for px,py,pz in pts]
        elif tp=='dining_table_oval':
            turn(x,z,.018,[(0,.39),(.019,.395),(.057,.31),(.121,.21),(.598,.137),(.69,.34)],walnut,W,32,.75)
            turn(x,z,.687,[(0,.61),(.026,.646),(.058,.647),(.063,.632)],honey,W,48,.842)
            vase(x,z,.751)
            for i in [-1,1]:
                for j in [-1,1]:
                    xx=x+i*.245;zz=z+j*.294
                    disc(xx,zz,.751,.155,.006,khaki,T,24)
                    turn(xx,zz,.757,[(0,.064),(.015,.116),(.022,.115),(.013,.099)],rice,P,24)
                    disc(xx,zz,.77,.085,.003,stone,P,16)
                    rect(xx+.14,zz,.76,.01,.183,.01,brass,M)
        elif tp=='chair':
            s=1 if item['rotY'] else -1
            for i in [-1,1]:
                for j in [-1,1]:
                    rod((x+i*.197,z+j*.202,.005),(x+i*.142,z+j*.139,.426),.015,walnut,W,8,.024)
                rod((x+i*.164,z+s*.18,.405),(x+i*.179,z+s*.195,.75),.021,oak,W,8)
            rect(x,z,.388,w-.015,d-.025,.052,oak,W,.018)
            upholstery(x,z,.43,w-.03,d-.04,.065,parchment)
            rect(x,z+.182*s,.705,w,.056,.122,oak,W,.024)
        elif tp=='lounge_chair':
            for i in [-1,1]:
                for j in [-1,1]:
                    rod((x+i*.302,z+j*.33,.01),(x+i*.27,z+j*.295,.389),.025,walnut,W,12)
                rect(x+i*.344,z,.35,.079,d-.115,.21,honey,W,.03)
            upholstery(x,z,.268,w-.11,d-.12,.165,sand)
            upholstery(x,z-.319,.366,w-.1,.217,.378,sand,.13)
            upholstery(x-.051,z-.179,.419,.379,.142,.223,rust,.22)
            # Chair is modelled facing +Z before the drawing rotation.
            a=item['rotY']*pi/180
            pts=geo[0]
            pts[:]=[(x+(u-x)*cos(a)-(v+z)*sin(a),-z+(u-x)*sin(a)+(v+z)*cos(a),h0) for u,v,h0 in pts]
        elif item['id']=='f_bed_2':
            rect(x,z,.02,w-.08,d-.07,.216,walnut,W,.016)
            rect(x,z,.23,w,d,.112,honey,W,.024)
            upholstery(x,z,.324,w-.016,d-.028,.165,parchment)
            for offset in [-.346,.346]:
                upholstery(x+offset,z-.884,.47,.634,.397,.116,rice,.065)
            upholstery(x,z+.248,.436,w-.009,d-.535,.097,linen)
            upholstery(x,z+.623,.509,w-.03,.523,.046,sage)
        elif tp=='bed_double':
            rect(x,z,.038,w-.16,d-.12,.086,tea,W)
            rect(x,z,.122,w,d,.168,ash,T,.054)
            rect(x,z,.269,w-.041,d-.03,.191,rice,T,.05)
            for i in [-1,1]:
                upholstery(x+i*.366,z-.669,.454,.638,.475,.155,rice,.14)
                upholstery(x+i*.302,z-.638,.492,.54,.242,.34,parchment,.45)
                upholstery(x+i*.284,z-.447,.48,.404,.235,.248,sage,.33)
            # Tessellated linen with a softly hanging hem and a folded throw.
            for border,color in [(False,'f4ebdb'),(True,'9caa92')]:
                pts=[];faces=[];tints=[]
                n=32
                for j in range(23):
                    v=j/22
                    for i in range(n+1):
                        u=i/n
                        drop=max(0,(abs(u-.5)-.423)*13)**1.7
                        xx=x+.761*sin((u-.5)*2.93)
                        zz=z+(.33+.475*v if border else -.371+1.35*v)
                        zz+=.021*sin(u*13+.8*v)+.012*sin(24*u+v*3)
                        yy=.548+.016*sin(u*11+v*3)+.011*sin(u*38+v*2)+.008*sin(v*17-7*u)
                        if border: yy=.611+.014*cos(5*u+v*3)+.01*sin(51*u+v*7)
                        yy-=drop*.212
                        if not border:yy-=max(0,v-.918)*1.63
                        pts.append((xx,zz,yy))
                        tints.append(.97-.118*drop-.044*cos(u*27+v*11))
                        if i*j:
                            k=j*(n+1)+i;faces.append((k-n-2,k-n-1,k,k-1))
                mesh(pts,faces,color,T,True,tints)
            upholstery(x,z-.347,.485,1.468,.184,.117,linen)
        elif tp=='side_table':
            rect(x,z,.035,w-.09,d-.09,.08,tea,W)
            rect(x,z,.1,w,d,.392,honey,W,.022)
            for i in range(2):
                rect(x,z+.201,.118+i*.18,w-.027,.025,.17,oak,W)
                disc(x,z+.204,.193+i*.18,.016,.027,brass,M,10)
            if x<2:books(x-.14,z,.494,4)
            else: vase(x+.06,z,.495,.59)
        else:raise KeyError(tp)

def dress_windows():
    group('builtins_window')
    for op in house['openings']:
        if op['type']!='window':continue
        x,z=op['center'];s=1 if x>0 else -1;w=op['width']
        if op['id'] in ('win_living_east','win_master_east','win_second_bed_west'):
            rod((x-s*.204,z-w/2-.08,2.685),(x-s*.204,z+w/2+.08,2.685),.014,brass)
            for i in [-1,1]:
                for layer,color in [(0,'fffaf2'),(1,'c8bba7')]:
                    pts=[];faces=[];tints=[]
                    for j in range(11):
                        v=j/10
                        for k in range(29):
                            t=k/28
                            a=9*pi*t+.3*sin(6*v+t)
                            xx=x-s*(.166+.057*layer+.035*cos(a))
                            zz=z+i*(w/2+.086-t*(.235 if layer else .358)*(1+.134*(1-v)))
                            hem=.76 if op['id']=='win_second_bed_west' else .04
                            pts.append((xx,zz,hem+v*(2.67-hem)+.009*sin(t*29)))
                            tints.append(.84+.156*cos(a)-.12*v**8)
                            if j*k:
                                p=j*29+k;faces.append((p-30,p-29,p,p-1))
                    mesh(pts,faces,color,T,True,tints)
        else:
            for i in range(6):
                rect(x-s*.146,z,op['top']-.022-i*.044,.063,w-.041,.014,honey,W)
            for side in [-1,1]:
                disc(x-s*.175,z+side*w*.37,op['top']-.321,.005,.32,tea,n=6)

def living():
    group('builtins_feeder')
    # Recess between the media wall returns, facing into the living room.
    rect(3.86,-4.20,.008,.541,.397,.019,sage,T,.009)
    rect(3.86,-4.299,.027,.297,.207,.327,rice,P,.057)
    rect(3.86,-4.303,.348,.288,.204,.026,honey,W,.012)
    rect(3.86,-4.196,.079,.109,.012,.072,coal,M)
    for x in [3.727,3.993]:
        turn(x,-4.096,.028,[(0,.072),(.044,.087),(.056,.088),(.056,.073),(.021,.061)],stone,P,20)
        disc(x,-4.096,.046,.062,.006,lake if x>3.86 else tea,P,16)
    group('builtins_high_living')
    picture(3.811,-.924,1.143,1.421,.812,-1)
    molding(2.178,-.921,.698,2.57,25,honey)
    # Television niche backed with oak battens, opposite the upholstered sofa
    for i in range(16):
        rect(1.522+(i-7.5)*.031,-4.431,.464,.019,.014,2.18,oak,W)
    tv_x=1.45
    rect(tv_x,-4.393,.69,1.302,.058,.744,coal)
    rect(tv_x,-4.357,.706,1.265,.01,.707,'354549',M)
    rect(tv_x,-4.338,.529,.731,.092,.077,iron,T,.023)
    for x in (2.99,4.57):
        rect(x,-.931,2.291,.085,.062,.21,brass,M)
        rect(x,-.965,2.31,.058,.017,.174,cream,L)
    group('builtins_high_pendant')
    # Sculpted paper pendant centered over the dining table
    disc(-.55,-2.7,2.744,.097,.055,tea)
    disc(-.55,-2.7,1.844,.007,.92,coal,n=8)
    turn(-.55,-2.7,1.568,[(0,.11),(.03,.24),(.09,.334),(.156,.369),(.225,.3),(.285,.133),(.31,.04)],linen,L,n=32)
    for y,r in [(1.604,.253),(1.663,.344),(1.724,.372),(1.794,.305),(1.852,.142)]:
        disc(-.55,-2.7,y,r,.005,honey,W,32)

def sleep():
    group('builtins_master_bedroom')
    rect(2.523,-7.946,.047,3.308,.015,1.074,oak,W)
    for i in range(8):
        rect(2.355+(i-3.5)*.222,-7.884,.48,.216,.115,.61,'c7b29c',T,.04)
    rect(2.523,-7.931,1.128,3.291,.018,.018,lamp,L)
    picture(2.355,-7.919,1.392,1.158,.627,1)
    for x in [1.114,3.65]:
        rect(x,-7.907,1.192,.08,.079,.19,brass,M)
        rod((x,-7.903,1.313),(x,-7.69,1.313),.019,brass)
        turn(x,-7.69,1.038,[(0,.114),(.024,.114),(.243,.076),(.254,.057)],cream,L,24)
        disc(x,-7.69,1.298,.044,.026,brass,M)
    cabinet(2.39,-4.96,3.18,.54,.84,6,linen)
    books(2.971,-4.947,.84);vase(3.63,-4.982,.84)
    group('builtins_bedroom_b')
    cabinet(-5.21,-6.31,2.19,.42,.53,4,oak,1)
    upholstery(-5.21,-6.31,.534,2.14,.399,.11,sage)
    upholstery(-5.996,-6.37,.653,.401,.211,.359,linen,.22)
    upholstery(-5.748,-6.328,.642,.319,.196,.263,rust,.18)
    for y in [1.1,1.59]:
        rect(-5.2,-6.405,y,1.86,.22,.035,honey,W)
        books(-5.928 if y>1.25 else -5.16,-6.39,y+.035,9)
        rect(-5.2,-6.399,y-.008,1.76,.016,.009,lamp,L)
    plant(-4.47,-6.39,1.625,.6)
    picture(-4.731,-6.481,1.208,.364,.328,1)
    cabinet(-3.85,-6.24,.56,.53,1.88,2,linen,1)
    for x in [-3.884,-3.816]:disc(x,-5.959,.62,.012,.503,brass,M,8)

def kitchen():
    group('builtins_kitchen')
    cabinet(-3.29,.62,2.6,.55,.86,5,sage)
    cabinet(-5.18,.62,.62,.55,.86,1,sage)
    cabinet(-5.18,.015,.64,.71,.86,1,sage)
    rect(-5.14,.01,.86,.435,.562,.012,iron,M)
    rect(-5.14,.01,.873,.385,.493,.009,glass,M)
    disc(-5.145,.012,.882,.038,.007,coal,M)
    disc(-5.41,.01,.86,.017,.233,iron,M)
    arc(-5.315,.01,1.092,.095,0,pi,.014,iron)
    disc(-5.22,.01,1.063,.017,.034,iron,M)
    group('builtins_high_kitchen')
    # Offset tiled splashback, extractor and continuous under-cabinet task light
    for i in range(10):
        for j in range(4):
            rect(-4.458+i*.26,.885,.859+j*.161,.258,.019,.158,stone if (i+j)%3 else rice,P)
    rect(-3.29,.728,1.516,2.6,.31,.839,tea)
    for i in range(6):
        rect(-4.368+.432*i,.715,1.532,.426,.344,.84,linen,W)
    rect(-3.29,.589,1.51,2.51,.034,.018,lamp,L)
    rect(-3.06,.673,1.438,.81,.415,.077,iron,M,.012)
    group('builtins_hob')
    rect(-3.06,.665,.86,.71,.42,.022,coal,M)
    for x in [-3.22,-2.9]:
        disc(x,.665,.882,.113,.01,iron,M,n=24)
        disc(x,.665,.892,.095,.01,coal,n=24)
        for j in range(4):
            a=tau*j/4
            rect(x+.078*cos(a),.665+.078*sin(a),.901,.097,.018,.018,iron,M,a=a)
        disc(x,.504,.884,.018,.022,iron,M)
    rect(-2.41,.63,.86,.39,.28,.028,oak,W,.012)
    plant(-2.168,.747,.861,.454)
    for x in [-4.38,-4.22,-4.06]:
        disc(x,.79,.86,.059,.174,rice,P)
        disc(x,.79,1.034,.061,.023,oak,W)
        disc(x,.79,1.057,.019,.015,walnut,W,8)
    group('builtins_balcony_living')
    cabinet(-5.56,-2.89,1.46,.53,1.94,3,oak,1)
    rect(-4.42,-2.89,.02,.72,.57,1.88,iron,M,.025)
    for y,h in [(.06,.66),(.75,1.14)]:
        rect(-4.42,-2.585,y,.711,.043,h,'b9bebc',M)
        rect(-4.713,-2.546,y+h*.52,.023,.046,.233,iron,M)
    rect(-4.42,-2.56,1.354,.121,.014,.223,coal,M)
    rect(-4.42,-2.549,1.507,.067,.011,.008,cream,L)
    cabinet(-2.93,-2.96,2.22,.395,.85,4,honey,1)
    cabinet(-5.21,-1.07,2.22,.59,.88,4,rice)
    # Stools slide beneath the overhang. Keep the front of the carcass recessed.
    cabinet(-3.31,-.985,1.51,.39,.84,3,oak)
    rect(-3.31,-1.1,.84,1.51,.62,.06,stone,P,.009)
    # Washer & espresso machine, wall shelves
    rect(-5.755,-1.364,.117,.567,.036,.726,linen,M,.014)
    for z,r,c in [(-1.399,.202,iron),(-1.418,.169,coal),(-1.425,.126,glass)]:
        rod((-5.755,z,.423),(-5.755,z-.017,.423),r,c,M,24)
    rect(-5.67,-1.391,.75,.23,.018,.043,coal)
    rect(-3.55,-2.96,.85,.33,.27,.32,iron,M,.028)
    rect(-3.55,-2.816,.895,.29,.033,.182,coal)
    rect(-3.55,-2.715,.85,.32,.17,.028,iron,M)
    cup(-3.55,-2.71,.878)
    for x in [-3.635,-3.492]:rod((x,-2.81,1.117),(x,-2.766,1.117),.021,brass)
    for y in (1.367,1.746):
        rect(-2.977,-3.165,y,1.98,.209,.037,honey,W)
        for x in [-3.68,-3.515,-3.35]:
            cup(x,-3.139,y+.037)
        books(-2.712,-3.138,y+.037,7)
    plant(-2.05,-2.96,.85,.615);plant(-5.96,-1.1,.88,.79)
    vase(-3.072,-1.128,.901,.836)

def study_and_entry():
    group('builtins_study')
    cabinet(3.22,2.06,1.8,.32,.85,4,oak)
    rect(4.711,.633,.71,.648,2.403,.075,honey,W,.018)
    for z in [-.46,.85,1.766]:rect(4.71,z,0,.55,.12,.71,linen)
    for z in [.13,1.5]:
        rect(4.78,z,.785,.16,.29,.024,iron,M)
        rect(4.78,z,.809,.038,.06,.24,iron,M)
        rect(4.78,z,.946,.035,.59,.343,coal)
        rect(4.756,z,.958,.014,.566,.321,'708796',M)
        rect(4.535,z,.785,.14,.38,.016,rice)
        for i in range(4):
            rect(4.49+i*.027,z,.801,.005,.354,.002,stone)
        rect(4.517,z+.274,.785,.083,.051,.028,stone,S,.013)
    disc(4.786,.627,.785,.047,.117,lake,P)
    for j in range(5):rod((4.786,.627,.858),(4.756+.065*sin(j),.625+.047*cos(j),1.023+.015*sin(j)),.004,pal[j])
    rect(4.64,.827,.786,.26,.19,.032,sage,T,a=.137)
    plant(4.78,2,.785,.524);books(2.52,2.05,.85,9)
    group('builtins_high_study')
    picture(3.04,2.205,1.122,.893,.665,-1)
    rect(4.941,.633,1.872,.203,2.403,.039,oak,W)
    for z in [-.125,.049,.239,1.375,1.586]:
        rect(4.947,z,1.911,.152,.124,.228,rng.choice(pal),T)
        rect(4.867,z,2.042,.011,.069,.052,rice)
    plant(4.938,1.69,1.911,.56)
    group('builtins_entry')
    cabinet(.76,.79,1.21,.31,.91,3,oak)
    group('builtins_high_entry')
    molding(.759,.968,1.196,2.56,28,honey)
    rod((.754,.946,1.637),(.754,.904,1.637),.45,brass,M,36)
    rod((.754,.904,1.637),(.754,.898,1.637),.426,'b5c6cc',M,36)
    group('builtins_entry_tray')
    disc(.48,.79,.91,.138,.028,brass,M,24,.65)
    plant(1.19,.79,.91,.642)
    for i in range(3):rect(.74,.79,.91+i*.022,.201,.153,.021,pal[i],T,a=i*.13)

def bathroom():
    for main in (True,False):
        group('builtins_bath_main' if main else 'builtins_bath_second_dry')
        x,z,w,d=(-.92,-7.63,1.04,.51) if main else (-1.71,-4.97,.52,.75)
        cabinet(x,z,w,d,.8,2,oak,1)
        turn(x,z,.8,[(0,.146),(.048,.198),(.089,.223),(.096,.216),(.086,.199),(.032,.148),(.02,.095)],rice,P,24,.81)
        disc(x,z,.822,.022,.009,iron,M,12)
        a,b=(x,z-.195) if main else (x+.192,z)
        disc(a,b,.8,.017,.235,iron,M)
        rod((a,b,1.03),((x if main else x+.062),z-.091 if main else z,1.03),.015,iron)
        for i in range(2):
            xx,zz=(x-.412+i*.106,z) if main else (x,z+.235+i*.078)
            disc(xx,zz,.803,.033,.115+i*.038,lake if i else sand,P,12)
            disc(xx,zz,.918+i*.038,.013,.039,brass,M,8)
        if main:
            rect(x,-7.921,1.014,.776,.048,.86,brass,M,.019)
            rect(x,-7.888,1.042,.726,.023,.805,'b4c7cc',M)
            rect(x,-7.846,1.942,.651,.042,.044,cream,L)
        else:
            group('builtins_high_mirror')
            rect(-1.49,z,1.014,.045,.57,.825,brass,M,.021)
            rect(-1.52,z,1.042,.017,.524,.769,'b4c7cc',M)
            rect(-1.551,z,1.916,.042,.513,.044,cream,L)
    group('builtins_bath_main_wc')
    # Urinal on the west partition and a ladder towel rail on the east wall.
    rect(-1.038,-6.438,.38,.084,.286,.596,rice,P,.041)
    turn(-.91,-6.438,.349,[(0,.086),(.135,.148),(.17,.156),(.184,.122),(.072,.087)],rice,P,24,.91)
    disc(-.91,-6.438,.42,.084,.012,glass,P,18,.87)
    for z in [-7.358,-6.673]:
        disc(.58,z,.713,.017,.97,iron,M,12)
    for j in range(9):
        y=.802+j*.092
        rod((.58,-7.358,y),(.58,-6.673,y),.012,iron,M,10)
    rect(.534,-6.913,.862,.052,.281,.514,sage,T,.018)
    turn(.04,-7.54,.024,[(0,.137),(.229,.134),(.338,.187),(.406,.193),(.435,.187)],rice,P,24,1.52)
    disc(.04,-7.523,.446,.183,.033,stone,P,24,1.43)
    rect(.04,-7.81,0,.42,.16,.74,rice,P,.04)
    disc(.04,-7.81,.741,.032,.011,iron,M)
    rect(-2.57,-7.33,.004,.022,1.07,.021,iron,M)
    rect(-2.57,-7.33,.025,.019,1.07,.44,glass,M)
    for i in range(3):
        rect(-1.773,-7.892,.96+i*.321,.531,.114,.035,oak,W)
        rect(-1.773,-7.883,1+i*.321,.341,.126,.076,pal[2-i],T,.035)
    group('builtins_high_shower')
    for x in [-2.32]:
        disc(x,-6.361,.91,.016,1.192,iron,M)
        rect(x,-6.367,.904,.28,.06,.05,iron,M,.018)
        rect(x,-6.25,2.08,.028,.26,.032,iron,M)
        disc(x,-6.13,2.05,.112,.034,iron,M,24)
        disc(x,-6.13,2.046,.097,.004,glass,M,20)
    group('builtins_bath_second_wet')
    rect(-1.665,-5.81,.004,.12,.12,.008,iron,M)
    rect(-1.81,-5.935,.006,.55,.39,.04,rice,P,.019)
    disc(-1.81,-5.935,.046,.17,.006,glass,M,16,.47)
    group('builtins_high_tile')
    for i in range(6):
        for j in range(7):
            rect(-2.923+.247*i,-6.425,.106+.36*j,.245,.012,.358,stone if (i+j)%2 else parchment,P)

def lighting():
    group('builtins_coving')
    for r in house['rooms']:
        x,_,z=r['cameraIso']['target']
        if r['id']=='living': x=3.76
        disc(x,z,2.72,.208,.072,honey,W,24)
        disc(x,z,2.713,.186,.009,lamp,L,24)
    for j in range(3):
        for i in range(2):
            x=1.786+j*1.346;z=-1.233-i*2.235
            disc(x,z,2.76,.06,.035,brass,M,12)
            disc(x,z,2.755,.048,.009,cream,L,12)
    for x,z,w in [(3.029,-1.012,3.933),(2.51,-7.771,3.324),(-4.846,-6.371,3.062)]:
        rect(x,z,2.63,w,.229,.164,linen)
        rect(x,z+.116,2.677,w,.017,.021,cream,L)

def outlook():
    # Visual landmarks only. No surveyed heights or obstruction angles are known.
    # Looking out of the living room, +Z appears on the viewer's right.
    group('outlook')
    haze='ced8db'
    rect(38,-.2,-10.72,79,117,.16,'a8bba0')
    rect(37,15,-10.53,71,8,.08,'989ea3')
    for i in range(14):
        rect(5+i*5,15,-10.435,2.1,.13,.014,parchment)
    for i in [-1,1]:
        rect(36,15+i*4.45,-10.51,70,1.03,.11,'d5cdbd')
    # Side elevation, projecting bays and a recessed band of windows.
    rect(41,-1,-10.6,23,13,26.6,'e4dbcb')
    for i in [-1,1]:
        rect(29.31,-1+i*5.24,-10.5,.51,1.46,26.7,'d3cabb')
        rect(29.45,-1+i*2.62,-10.5,.29,2.88,26.1,'b9bfbe')
    for j in range(9):
        y=-10.4+j*2.94
        rect(29.29,-1,y+.08,.68,13.11,.165,haze)
        for i in [-1,1]:
            z=-1+i*2.62
            rect(29.19,z,y+.675,.29,2.55,1.86,'a3b2ba')
            for k in [-1,1]:
                c=rng.choice(['95abb8','94a9b3','b2c4cd'])
                rect(29.031,z+k*.595,y+.75,.055,1.1,1.64,c,'Distant windows' if rng.random()<.26 else S)
            rect(29.016,z,y+1.22,.095,2.42,.063,haze)
            rect(29.12,z,y+.55,.65,2.82,.16,'ded9cd')
    rect(40.95,-1,16,23.4,13.6,.41,'b2bcbc')
    # The courtyard sits to the left, with trees extending toward the road.
    for i in range(31):
        x=rng.uniform(11,28)
        z=rng.uniform(-29,9) if i>5 else rng.uniform(20,30)
        height=rng.uniform(4.9,9.7)
        rect(x,z,-10.5,.24,.27,height-1.6,'807464')
        for j in range(3):
            radius=rng.uniform(1.18,2.45)
            profile=[(radius*(1.1+sin(t)),radius*cos(t)) for t in (-1.54,-.8,.1,.96,1.55)]
            turn(x+rng.uniform(-1,1),z+rng.uniform(-1.3,1.3),height-13.9+rng.uniform(-1,.4),
                 profile,rng.choice(['a0ad76','8aa57d','779983','92a86b','b2bb89']),S,7)

def architecture():
    for r in house['rooms']:
        group('floor_'+r['id'],shell)
        pts=[(x,z,0) for x,z in r['boundary']]
        mesh(pts,[tuple(range(len(pts)))],honey if r['floor']['material']=='herringbone_wood' else stone,
             W if r['floor']['material']=='herringbone_wood' else P)
        group('ceiling_'+r['id'],shell)
        mesh([(x,z,2.8) for x,z,_ in pts],[tuple(reversed(range(len(pts))))],cream)
    for wall in house['walls']:
        group(wall['id'],shell)
        (x,z),(x1,z1)=wall['points']
        a=atan2(z1-z,x1-x); length=hypot(x1-x,z1-z)
        def segment(lo,hi,bottom,top):
            if hi-lo<.005 or top-bottom<.005:return
            cx=x+cos(a)*(lo+hi)/2;cz=z+sin(a)*(lo+hi)/2
            rect(cx,cz,bottom,hi-lo,wall['thickness'],top-bottom,linen,a=a)
            if bottom==0:rect(cx,cz,.001,hi-lo,wall['thickness']+.032,.091,honey,W,a=a)
        def dist(op):return (op['center'][0]-x)*cos(a)+(op['center'][1]-z)*sin(a)
        cursor=0
        for op in sorted((o for o in house['openings'] if o['wall']==wall['id']),key=dist):
            w=op['width'];lo=max(0,dist(op)-w/2);hi=min(length,dist(op)+w/2)
            segment(cursor,lo,0,wall['height'])
            segment(lo,hi,0,op['sill']);segment(lo,hi,op['top'],wall['height'])
            cursor=hi
            cx,cz=op['center'];bottom=op['sill'];h=op['top']-bottom
            window=op['type']=='window'
            color=iron if window else walnut
            for i in (-1,1):
                rect(cx+i*(w/2-.021)*cos(a),cz+i*(w/2-.021)*sin(a),bottom,.042,.078,h,color,a=a)
            rect(cx,cz,op['top']-.048,w,.087,.048,color,a=a)
            if window:
                rect(cx,cz,bottom,w,.107,.022,color,a=a)
                rect(cx,cz,bottom+.72*h,w,.046,.022,color,a=a)
                count=int(np.ceil(w/1.15))
                for i in range(1,count):
                    d=(i/count-.5)*(w-.042)
                    rect(cx+d*cos(a),cz+d*sin(a),bottom,.042,.08,h,color,a=a)
                rect(cx,cz,bottom+.022,w-.063,.006,h-.075,'e3f7ff','Glazing',a=a)
            elif wall['kind']=='exterior':rect(cx,cz,bottom,w-.06,.065,h-.08,oak,W,a=a)
        segment(cursor,length,0,wall['height'])

def commit(name,g,parent=None):
    vertices,faces,colors,indices,smooth,col=g
    if not vertices:return
    # Single-material batches keep COLOR_0 on every glTF primitive, including
    # the combination of textured and untextured upholstery in Blender 5.2.
    if len(set(indices))>1 and col in (fixed,movable):
        top=bpy.data.objects.new(name,None)
        col.objects.link(top); top.select_set(True)
        for material_name in dict.fromkeys(indices):
            ids=[i for i,m in enumerate(indices) if m==material_name]
            remap={k:i for i,k in enumerate(sorted(set(k for i in ids for k in faces[i])))}
            commit(name+'_'+material_name,([vertices[k] for k in remap],
                [tuple(remap[k] for k in faces[i]) for i in ids], [colors[k] for k in remap],
                [material_name]*len(ids),[smooth[i] for i in ids],col), top)
        return
    me=bpy.data.meshes.new(name)
    me.from_pydata(vertices,[],faces)
    me.update()
    obj=bpy.data.objects.new(name,me)
    col.objects.link(obj)
    if parent:obj.parent=parent
    used=list(dict.fromkeys(indices))
    for k in used:me.materials.append(mats[k])
    me.polygons.foreach_set('material_index',np.array([used.index(k) for k in indices],dtype=np.int32))
    me.polygons.foreach_set('use_smooth',np.array(smooth,dtype=bool))
    rgb=me.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    rgb.data.foreach_set('color_srgb',np.asarray(colors,dtype='f').ravel())
    uv=me.uv_layers.new(name='UVMap')
    coords=[]
    for p in me.polygons:
        axis=max(range(3),key=lambda i:abs(p.normal[i]))
        for k in p.vertices:
            x,z,h=vertices[k]
            coords.extend((z if axis==0 else x,h if axis!=2 else z))
    uv.data.foreach_set('uv',np.array(coords,dtype='f'))
    me.update()
    if col==movable or col==fixed:obj.select_set(True)

def lights_and_cameras():
    for r in house['rooms']:
        x,_,z=r['cameraIso']['target']
        light=bpy.data.lights.new('Spot '+r['id'],'AREA')
        light.energy=42;light.color=(1,.82,.62);light.shape='DISK';light.size=1.4
        obj=bpy.data.objects.new(light.name,light)
        lamps.objects.link(obj);obj.location=(x,-z,2.52)
    sun=bpy.data.lights.new('Sun','SUN');sun.energy=2.5;sun.angle=.055
    o=bpy.data.objects.new('Sun',sun);lamps.objects.link(o)
    o.rotation_euler=Vector((-.85,.31,-.42)).to_track_quat('-Z','Y').to_euler()
    def camera(name,x,z,tx,tz):
        c=bpy.data.cameras.new(name);c.lens=19;c.clip_start=.025
        obj=bpy.data.objects.new(name,c);lamps.objects.link(obj)
        obj.location=(x,-z,1.46);obj.rotation_euler=Vector((tx-x,z-tz,-.52)).to_track_quat('-Z','Y').to_euler()
        return obj
    camera('Master',.43,-5.54,2.8,-6.88)
    camera('Studio',2.08,-.22,4.64,1.04)
    camera('Kitchen',-2.18,-.27,-4.5,.35)
    scene.camera=camera('Salon',1.28,-3.65,4.28,-2.04)
    scene.world=bpy.data.worlds.new('Day')
    world_light=scene.world.node_tree.nodes.get('Background')
    world_light.inputs['Color'].default_value=(.68,.84,1.,1.)
    world_light.inputs['Strength'].default_value=1.5
    scene.render.engine='CYCLES';scene.cycles.samples=48
    scene.render.resolution_x=1440;scene.render.resolution_y=900
    scene.render.resolution_percentage=100

material('Kitchen worktop',.22,.976-.143*np.power(.5+.5*np.sin(3*u+3*v+2*np.sin(2*u+v)+np.cos(6*v)),30)+noise*.011)
material('Distant windows',.24)
material('Glazing',.06)
# Thin window panes pass daylight without requiring a caustics solver.
glazing=mats['Glazing'].node_tree
transmit=glazing.nodes.new('ShaderNodeBsdfTransparent')
transmit.inputs[0].default_value=(.965,.982,1,1)
glazing.links.new(transmit.outputs[0],glazing.nodes.get('Material Output').inputs['Surface'])
movable_furniture();dress_windows();living();sleep();kitchen();study_and_entry();bathroom();lighting()
architecture();outlook()
for name,g in groups.items():commit(name,g)
lights_and_cameras()
# Keep the illustrative skyline out of the solar calculation.
for obj in bpy.data.objects['outlook'].children_recursive:obj.visible_shadow=False
bpy.context.view_layer.update()
out=ROOT / 'public/models/interior.glb'
bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',use_selection=True,export_yup=True,
                          export_vertex_color='ACTIVE',export_all_vertex_colors=False,
                          export_image_format='JPEG',export_image_quality=82,export_texcoords=True)
print('MODEL',len(groups),'nodes',len(bpy.context.selected_objects),'exported',out.stat().st_size,'bytes',flush=True)
bpy.ops.object.select_all(action='DESELECT')
# The editable .blend opens on the sheet layout. Export the library before
# repositioning it, so that all saved plans can still share the original GLB.
targets={i['id']:i for i in drawing}
for src in items:
    obj=bpy.data.objects[src['id']]
    dst=targets.get(src['id'])
    if not dst:
        for part in [obj,*obj.children_recursive]:
            part.hide_render=part.hide_viewport=True
        continue
    def pose(i):
        return Matrix.Translation((i['x'],-i['z'],0)) @ Matrix.Rotation(i['rotY']*pi/180,4,'Z')
    scale=Matrix.Diagonal(tuple(dst[k]/src[k] for k in ('w','d','h'))+(1,))
    obj.matrix_world=pose(dst) @ scale @ pose(src).inverted()
# Feet resting on the rug clear its top surface and woven border.
for ident in ('f_lounge_1','f_sofa_1'):bpy.data.objects[ident].location.z+=.0151
pendant=bpy.data.objects['builtins_high_pendant']
for part in [pendant,*pendant.children_recursive]:
    part.hide_render=part.hide_viewport=True
bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=str(dest),compress=True)
