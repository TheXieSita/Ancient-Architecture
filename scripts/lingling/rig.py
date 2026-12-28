"""Fit the approved Lingling GLB in its own X-forward, Y-up coordinates.
Usage: python scripts/lingling/rig.py <polished.glb> <rigged.glb>  (NumPy)
No textures are resampled or re-encoded. Source and output must differ.
"""
import json
import math
from pathlib import Path
import struct
import sys
import numpy as np

source, target = (Path(s) for s in sys.argv[1:])
if source.resolve() == target.resolve():
    raise ValueError("Keep the original model")
data = source.read_bytes()
size = struct.unpack_from('<I',data,12)[0]
doc = json.loads(data[20:20+size])
body = bytearray(data[28+size:])
prims = doc['meshes'][0]['primitives']
assert len(prims)==2 and not doc.get('skins') and not doc.get('animations')

def view(i):
    a = doc['accessors'][i]
    b = doc['bufferViews'][a['bufferView']]
    return np.frombuffer(body, '<f4' if a['componentType']==5126 else '<u4',
                         count=b['byteLength']//4, offset=b.get('byteOffset',0))

def add(values, kind, short=False):
    raw = np.ascontiguousarray(values,dtype='<u2' if short else '<f4').tobytes()
    ix = len(doc['bufferViews'])
    doc['bufferViews'].append(dict(buffer=0,byteOffset=len(body),byteLength=len(raw)))
    body.extend(raw)
    body.extend(bytes(-len(body)%4))
    a = dict(bufferView=ix,count=len(values),type=kind,componentType=5123 if short else 5126)
    if kind=='SCALAR':
        a.update(min=[float(np.min(values))],max=[float(np.max(values))])
    doc['accessors'].append(a)
    return len(doc['accessors'])-1

def smooth(lo,hi,x):
    t=np.clip((x-lo)/(hi-lo),0,1)
    return t*t*(3-2*t)

points=[view(p['attributes']['POSITION']).reshape(-1,3).copy() for p in prims]
assert [len(p) for p in points][0]==163686, 'Expected Lingling-polished v1'
faces=np.vstack([view(p['indices']).reshape(-1,3)+offset for p,offset in zip(prims,[0,len(points[0])])])
# Weld UV seams for weights only. Keep the separate materials and all UVs.
verts,remap=np.unique(np.vstack(points),return_inverse=True,axis=0)
remap=remap.ravel()
tris=remap[faces]
x,y,z=verts.T*1000
side=z-4
r=abs(side)

def islands(mask):
    subset=tris[mask[tris].all(axis=1)]
    root=np.arange(len(verts))
    for _ in range(40):
        low=root[subset].min(1)
        for axis in range(3):
            np.minimum.at(root,root[subset[:,axis]],low)
        nxt=root[root[root]]
        if np.array_equal(nxt,root) and np.all(root[subset]==root[subset[:,:1]]):
            break
        root=nxt
    ids,count=np.unique(root,return_counts=True)
    return root,ids[np.argsort(-count)]

# The hair meets the jacket in the source mesh. Taper around the neck and
# exclude the low pigtails instead of slicing them off at shoulder height.
neck=smooth(40,-6,y)*smooth(205,110,r)*smooth(-47,1,x)
suit=np.maximum(neck,smooth(-4,-60,y))
suit=np.where((r>166)&(y>-60),suit*smooth(8,-57,y),suit)
# Inside the hem, the trouser leg and the outside of the skirt occupy almost
# the same height. Flood the two boot components within their own envelope.
lower,ids=islands((y<-220)&((((x-54)/71)**2+((r-70)/79)**2<1)|(y<-380)))
legs=np.isin(lower,ids[:2])
assert np.all(legs[y<-340])
# Align soles while preserving the upturned toes. Original UVs are untouched.
adjusted=verts.copy()
for sign in [-1,1]:
    foot=(side*sign>0)&(y<-417)
    sy=y[foot]
    adjusted[foot,1]+=(-500-sy.min())*.001*smooth(-417,-480,sy)
    adjusted[foot,1]=np.maximum(adjusted[foot,1],-.499)
for i,p in enumerate(prims):
    a=doc['accessors'][p['attributes']['POSITION']]
    coords=adjusted[remap[sum(map(len,points[:i])):sum(map(len,points[:i+1]))]]
    view(p['attributes']['POSITION'])[:]=coords.ravel()
    a.update(min=coords.min(0).tolist(),max=coords.max(0).tolist())

nodes=doc['nodes']
nodes[0].update(name='Lingling',skin=0)
bones={}
centers={}
def bone(name,parent,xyz):
    bones[name]=len(nodes)-1
    centers[name]=np.array(xyz,dtype=float)*.001
    node=dict(name=name,translation=(centers[name]-centers.get(parent,0)).tolist())
    if parent:
        nodes[bones[parent]+1].setdefault('children',[]).append(len(nodes))
    nodes.append(node)
bone('Root',None,[52,-227,4])
bone('Pelvis','Root',[52,-227,4])
bone('Spine','Pelvis',[52,-104,4])
bone('Head','Spine',[40,32,4])
bone('Hem','Pelvis',[52,-124,4])
for s,k in [(1,'R'),(-1,'L')]:
    bone('Shoulder'+k,'Spine',[42,-4,4+s*91])
    bone('Elbow'+k,'Shoulder'+k,[44,-72,4+s*149])
    bone('Wrist'+k,'Elbow'+k,[48,-123,4+s*187])
    bone('Hip'+k,'Pelvis',[52,-227,4+s*66])
    bone('Knee'+k,'Hip'+k,[52,-340,4+s*66])
    bone('Ankle'+k,'Knee'+k,[52,-450,4+s*66])
    bone('Bun'+k,'Head',[-34,310,4+s*138])
    bone('Pleat'+k,'Hem',[55,-132,4+s*65])

doc['scenes'][0]['nodes']=[0,1]
inverse=np.tile(np.eye(4),(len(bones),1,1))
inverse[:,3,:3]=-np.array(list(centers.values()))
doc['skins']=[dict(name='LinglingRig',skeleton=1,joints=list(range(1,len(nodes))),
                   inverseBindMatrices=add(inverse,'MAT4'))]
weights=np.zeros((len(verts),len(bones)),np.float32)
def paint(k,values):
    weights[:,bones[k]]=values
hair=smooth(290,355,y)*smooth(85,155,r)*smooth(75,2,x)
paint('Head',(1-suit)*(1-hair))
# Shoulder and sleeve are continuous geometry. Blend across the shoulder cap,
# keeping both the tool pouch and the collar out of the arm's influence.
sleeves,ids=islands((r>80)&(y<-18)&(y>-210))
sleeve=np.isin(sleeves,ids[:2])
arm=suit*smooth(62,110,r+.12*y)*np.maximum(smooth(-73,-27,y),sleeve)
u=.81*r-.586*y
leg=legs*smooth(-220,-289,y)
cloth=(suit-arm)*(1-leg)
hem=smooth(-125,-240,y)
paint('Spine',cloth*(1-hem))
pleat=smooth(-140,-270,y)*smooth(25,130,x)
paint('Hem',cloth*hem*(1-pleat))
for s,k in [(1,'R'),(-1,'L')]:
    mask=side*s>0
    paint('Bun'+k,hair*mask)
    paint('Pleat'+k,cloth*hem*pleat*smooth(-65,65,side*s))
    elbow=smooth(126,194,u)
    wrist=smooth(211,251,u)
    paint('Shoulder'+k,mask*arm*(1-elbow))
    paint('Elbow'+k,mask*arm*elbow*(1-wrist))
    paint('Wrist'+k,mask*arm*wrist)
    knee=smooth(-301,-378,y)
    ankle=smooth(-400,-458,y)
    paint('Hip'+k,leg*mask*(1-knee))
    paint('Knee'+k,leg*mask*knee*(1-ankle))
    paint('Ankle'+k,leg*mask*ankle)
# Laplacian smoothing is performed on the welded surface, never across an
# air gap between clothing and legs. Preserve rigid facial and hand details.
src,dst=np.unique(np.concatenate([tris[:,[0,1]],tris[:,[1,2]],tris[:,[2,0]]]),axis=0).T
degree=np.bincount(src,minlength=len(verts)).clip(1)
edges=np.nonzero((suit[src]>.01) & (y[src]>-392) & (y[src]<35))[0]
active=np.unique(src[edges])
for _ in range(10):
    for i in range(len(bones)):
        avg=np.bincount(src[edges],weights=weights[dst[edges],i],minlength=len(verts))
        weights[active,i]=.42*weights[active,i]+.58*avg[active]/degree[active]
joints=np.argsort(-weights,axis=1)[:,:4]
values=np.take_along_axis(weights,joints,axis=1)
assert values.sum(1).min()>.93
values/=values.sum(1,keepdims=True)
for prim,indices in zip(prims,np.split(remap,[len(points[0])])):
    prim['attributes'].update(JOINTS_0=add(joints[indices],'VEC4',True),WEIGHTS_0=add(values[indices],'VEC4'))

def rotate(ax=0,ay=0,az=0):
    # Compose Rz, Ry, Rx into the glTF quaternion order.
    x,y,z=np.deg2rad([ax,ay,az])*.5
    a,b,c=math.cos(x),math.cos(y),math.cos(z)
    d,e,f=math.sin(x),math.sin(y),math.sin(z)
    return [d*b*c-a*e*f,a*e*c+d*b*f,a*b*f-d*e*c,a*b*c+d*e*f]

def cubic(values,t):
    sec=(t%1)*len(values)
    k=int(sec)
    f=sec-k
    a,b,c,d=[values[(k+j)%len(values)] for j in [-1,0,1,2]]
    return b+.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))

def walking_boot(ph):
    """Heel strike, flat support, toe-off and a bent-knee recovery (mm).

    The rear foot rolls over the toe. Its ankle moves forward relative to
    that contact, even as the ground is moving backward under the body.
    """
    pitch=cubic([9,1,0,0,0,-1,-4,-11,-20,-32,-38,-30,-15,-4,7,13],ph)
    angle=math.radians(pitch)
    heel_or_toe=-33 if pitch>0 else 54
    lift=49*(math.cos(angle)-1)-heel_or_toe*math.sin(angle)
    roll=heel_or_toe*(1-math.cos(angle))-49*math.sin(angle)
    # 0.350 units per cycle in model space, projected at 73 degrees.
    reach=87.5-350*ph
    if ph>.55:
        u=(ph-.55)/.45
        # The swing foot overtakes the stance leg with continuous velocity.
        reach+=350*u**2*(3-2*u)
        lift+=28*math.sin(math.pi*u)**2*(1.25-.55*u)
    return reach+roll,lift,pitch

def gait(t,run):
    a=2*math.pi*t
    # Hip drops at weight acceptance, rises during flight. In support the
    # ankle retreats at the same ground speed as the page character.
    drop=cubic([-22,-34,-25,-3,8,-4,-14,-19] if run else [-18,-24,-19,-12,-6,-5,-8,-12],2*t)
    twist=(-3 if run else 4)*math.cos(a)
    pose={'Pelvis':rotate((1.4 if run else .6)*math.sin(a),twist,0),
          'Spine':rotate(0 if run else 1.7*math.sin(a-.4),-2*twist,(-13 if run else -3)+1.25*math.sin(2*a)),
          'Head':rotate(-1.5*math.cos(a),twist+(0 if run else 2*math.sin(a)), (7 if run else 2)-1.4*math.cos(2*a)),
          'Hem':rotate(0,2*math.cos(a),2*math.sin(2*a))}
    for s,k in [(1,'R'),(-1,'L')]:
        ph=(t+(.5 if s<0 else 0))%1
        v=math.cos(2*math.pi*(ph-.035))
        pose['Bun'+k]=rotate(s*3*math.sin(2*a-.9),0,4*math.cos(2*a-.7))
        pose['Shoulder'+k]=rotate(s*(16 if run else 10),s*18,(-55 if run else -33)*v-(4 if run else 5))
        pose['Elbow'+k]=rotate(-s*7,s*12,(58 if run else 18)-(7 if run else 3)*v)
        pose['Wrist'+k]=rotate(0,s*8,6*math.sin(2*math.pi*ph))
        if run:
            reach=cubic([103,47,-10,-65,-113,-139,-146,-114,-53,19,86,123],ph)
            lift=cubic([0,0,0,4,22,66,103,111,89,60,41,22],ph)
            pitch=cubic([5,0,-2,-8,-25,-48,-65,-63,-40,-12,6,9],ph)
        else:
            reach,lift,pitch=walking_boot(ph)
            reach-=s*66*math.sin(math.radians(twist))
            # Opposing arms lag the hips. The forearm follows rather than
            # reversing at exactly the same instant as the shoulder.
            swing=2*math.pi*ph
            pose['Shoulder'+k]=rotate(s*(16+4*math.sin(swing)**2),s*5,-30*v-4)
            pose['Elbow'+k]=rotate(-s*4,s*4,15-9*math.cos(swing-.65))
            pose['Wrist'+k]=rotate(-s*6,0,8*math.sin(swing-.45))
        down=223+drop-lift
        d=math.hypot(down,reach)
        bend=math.acos(max(-1,min(.999,(d*d-113**2-110**2)/(2*113*110))))
        angle=math.atan2(reach,down)+math.atan2(110*math.sin(bend),113+110*math.cos(bend))
        balance=0 if run else 2.3*math.sin(a-.12)
        pose['Hip'+k]=rotate(balance,0,math.degrees(angle))
        pose['Pleat'+k]=rotate(0,0,max(0,math.degrees(angle)-5)*.33)
        pose['Knee'+k]=rotate(0,0,-math.degrees(bend))
        pose['Ankle'+k]=rotate(-balance,0,pitch-math.degrees(angle-bend))
    # Replant the lowest point of either curved boot, including the toe roll.
    # The supporting shin is rigid below the ankle. Only running has flight.
    def matrix(q):
        i,j,k,w=q
        return np.array([[1-2*j*j-2*k*k, 2*i*j-2*k*w, 2*i*k+2*j*w],
                         [2*i*j+2*k*w, 1-2*i*i-2*k*k, 2*j*k-2*i*w],
                         [2*i*k-2*j*w, 2*j*k+2*i*w, 1-2*i*i-2*j*j]])
    floor=1.
    for s,k in [(1,'R'),(-1,'L')]:
        points=adjusted[(side*s>0)&(y<-443)]
        for joint in ['Ankle'+k,'Knee'+k,'Hip'+k,'Pelvis']:
            points=(points-centers[joint])@matrix(pose[joint]).T+centers[joint]
        floor=min(floor,points[:,1].min())
    air=max(0.,math.sin(math.pi*((t%.5)-.29)/.21)) if run and t%.5>.29 else 0.
    return pose,-499-1000*floor+29*air

def gesture(t,stretch):
    q=math.sin(math.pi*t)**2
    if stretch:
        pose={'Head':rotate(4*q,0,7*q),'Spine':rotate(0,0,3*q)}
        for s,k in [(1,'R'),(-1,'L')]:
            pose['Shoulder'+k]=rotate(-s*57*q,0,14*q)
            pose['Elbow'+k]=rotate(-s*20*q,0,5*q)
            pose['Wrist'+k]=rotate(-s*14*math.sin(math.pi*6*t)*q,0,0)
        return pose,0
    # A small dip, then an open palm held up through two unequal beats.
    # Shoulder, elbow and wrist lead successively on the way up.
    def envelope(start,top,release,rest):
        return smooth(start,top,t)*smooth(rest,release,t)
    lift=envelope(.045,.255,.73,.96)
    bend=envelope(.085,.285,.7,.92)
    hand=envelope(.125,.32,.735,.91)
    anticipation=envelope(0,.07,.07,.18)
    settle=envelope(.85,.949,.949,1.)
    beat=(t-.26)*math.pi*8.5
    swing=envelope(.21,.32,.63,.79)*(1.12-.42*t)
    lean=envelope(.065,.325,.64,.995)
    pose={
        'Spine':rotate(-5*lean,8*lift,-5*anticipation+2*lean-2*settle),
        'Head':rotate(-6*lean+1.8*swing*math.sin(beat-.65),-6*lift,-2*q+3*math.sin(t*4*math.pi)*q),
        'ShoulderR':rotate(-70*lift+7*anticipation+4*settle,13*lift,-13*lift),
        'ElbowR':rotate(-46*bend+18*swing*math.cos(beat),-3*bend,-5*bend),
        'WristR':rotate(-8*hand+31*swing*math.cos(beat-.95),34*hand,-40*hand),
        'ShoulderL':rotate(-12*lean,0,-9*lean),
        'ElbowL':rotate(7*lean,0,14*lean),
        'BunL':rotate(4*lean,0,4*swing*math.sin(beat-1)),
        'BunR':rotate(4*lean,0,4*swing*math.sin(beat-1)),
    }
    return pose,0

def clip(name,duration,sample,count):
    frames=[sample(i/count) for i in range(count+1)]
    timeline=add(np.linspace(0,duration,count+1),'SCALAR')
    tracks=[];samplers=[]
    def track(bone,path,values,kind):
        tracks.append(dict(sampler=len(samplers),target=dict(node=bones[bone]+1,path=path)))
        samplers.append(dict(input=timeline,output=add(values,kind),interpolation='LINEAR'))
    for k in frames[0][0]:
        track(k,'rotation',[p[k] for p,_ in frames],'VEC4')
    if name=='Walk':
        sway=[[0,0,.011*math.sin(2*math.pi*i/count-.12)] for i in range(count+1)]
        track('Pelvis','translation',sway,'VEC3')
    track('Root','translation',[centers['Root']+[0,drop*.001,0] for _,drop in frames],'VEC3')
    doc.setdefault('animations',[]).append(dict(name=name,samplers=samplers,channels=tracks))

clip('Walk',.96,lambda t:gait(t,False),80)
clip('Run',.58,lambda t:gait(t,True),48)
clip('Wave',1.8,lambda t:gesture(t,False),54)
clip('Stretch',2.2,lambda t:gesture(t,True),48)
doc['buffers']=[dict(byteLength=len(body))]
header=json.dumps(doc,separators=(',',':')).encode()
header+=b' '*(-len(header)%4)
target.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(body),len(header),b'JSON')+header+
                   struct.pack('<I4s',len(body),b'BIN\0')+body)
print(target,len(bones),'joints',len(tris),'triangles',len(doc['animations']),'clips')
