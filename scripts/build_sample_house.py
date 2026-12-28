"""原创灰瓦屋教学模型。沿用旧稿的占地、坡顶、中央门与两侧窗。"""
import io
import json
import math
import random
import struct
from pathlib import Path

from PIL import Image

rng = random.Random(781)
materials = ["灰瓦", "瓦口", "灰白墙面", "石脚", "木构", "窗内暗面", "灰缝", "朱砂灯绢", "旧黄铜", "素窗纸", "乌木收边"]
faces = [[] for _ in materials]


def face(material, points, toward):
    a,b,c = points[:3]
    u = [b[i]-a[i] for i in range(3)]
    v = [c[i]-a[i] for i in range(3)]
    n = [u[(i+1)%3]*v[(i+2)%3]-u[(i+2)%3]*v[(i+1)%3] for i in range(3)]
    if sum(n[i]*toward[i] for i in range(3)) < 0:
        points = points[::-1]
        n = [-x for x in n]
    normal = tuple(x/math.hypot(*n) for x in n)
    for k in range(1,len(points)-1):
        for pt in (points[0],points[k],points[k+1]):
            x,y,z = pt
            uv = (z*1.5,y) if abs(normal[0])>.85 else (x,z if abs(normal[1])>.55 else y)
            faces[material].append((*pt,*normal,*uv))


def block(mat,x0,y0,z0,x1,y1,z1):
    for x,sign in [(x0,-1),(x1,1)]:
        face(mat,[(x,y0,z0),(x,y1,z0),(x,y1,z1),(x,y0,z1)],(sign,0,0))
    for z,sign in [(z0,-1),(z1,1)]:
        face(mat,[(x0,y0,z),(x1,y0,z),(x1,y1,z),(x0,y1,z)],(0,0,sign))
    for y,sign in [(y0,-1),(y1,1)]:
        face(mat,[(x0,y,z0),(x1,y,z0),(x1,y,z1),(x0,y,z1)],(0,sign,0))


def tile_strip(side,start,end,z,radius,base,mat):
    # 每块盖瓦有独立弧截面和外露端口，横向瓦垄真实参与轮廓与投影。
    def arc(distance,angle,inner=False):
        r=radius*(1.13 if distance==end else .94)-(.009 if inner else 0)
        return (side*distance,base-.47*distance+r*math.sin(angle),z+r*math.cos(angle))
    for i in range(8):
        a,b=math.pi*i/8,math.pi*(i+1)/8
        face(mat,[arc(start,a),arc(end,a),arc(end,b),arc(start,b)],(.47*side,math.sin((a+b)/2),math.cos((a+b)/2)))
        face(1,[arc(end,a),arc(end,b),arc(end,b,True),arc(end,a,True)],(side,0,0))



def moulding(x0,y0,x1,y1,z,r,mat):
    """在立面上挤出一根有厚度的窄木条。"""
    length=math.hypot(x1-x0,y1-y0)
    dx,dy=-(y1-y0)*r/length,(x1-x0)*r/length
    ring=[(x0+dx,y0+dy),(x1+dx,y1+dy),(x1-dx,y1-dy),(x0-dx,y0-dy)]
    front=[(x,y,z+r) for x,y in ring]
    rear=[(x,y,z-r) for x,y in ring]
    face(mat,front,(0,0,1))
    face(mat,rear,(0,0,-1))
    for i in range(4):
        j=(i+1)%4
        face(mat,[front[i],front[j],rear[j],rear[i]],(ring[i][0]+ring[j][0]-x0-x1,ring[i][1]+ring[j][1]-y0-y1,0))


def lantern(x):
    # 分瓣灯腹与木枋相连，铜色口圈、灯筋和垂穗均有实体侧面。
    z=1.37
    profile=[(1.09,.045),(1.105,.079),(1.12,.079),(1.15,.126),(1.20,.151),
             (1.26,.155),(1.32,.141),(1.37,.098),(1.385,.068),(1.403,.068),(1.41,.043)]
    def point(y,r,i):
        t=2*math.pi*i/48
        rr=r*(1+.044*math.cos(t*12))
        return (x+rr*math.cos(t),y,z+rr*math.sin(t))
    for level,((y,r),(h,rr)) in enumerate(zip(profile,profile[1:])):
        for i in range(48):
            t=2*math.pi*(i+.5)/48
            face(8 if level in (0,1,8,9) else 7,
                 [point(y,r,i),point(y,r,i+1),point(h,rr,i+1),point(h,rr,i)],
                 (math.cos(t),0,math.sin(t)))
    for rib in range(12):
        angle=rib*math.tau/12
        for (y,r),(h,rr) in zip(profile[2:8],profile[3:9]):
            def seam(t,level,radius):
                radius=radius*1.044+.0008
                return (x+radius*math.cos(t),level,z+radius*math.sin(t))
            face(8,[seam(angle-.013,y,r),seam(angle+.013,y,r),seam(angle+.013,h,rr),seam(angle-.013,h,rr)],
                 (math.cos(angle),0,math.sin(angle)))
    for y,r in (profile[0],profile[-1]):
        face(8,[point(y,r,i) for i in range(48)],(0,1 if y>1.3 else -1,0))
    block(10,x-.008,1.405,z-.008,x+.008,1.54,z+.008)
    for k in range(-2,3):
        moulding(x+k*.003,1.093,x+k*.009,.966+.007*abs(k),z,.0035,7)


def decorate_facade():
    # 木额枋的两端悬灯，中间以素木压线收口。
    block(4,-.84,1.49,1.145,.84,1.56,1.425)
    block(10,-.87,1.56,1.14,.87,1.58,1.44)
    for side in (-1,1):
        lantern(side*.67)
        moulding(side*.37,1.32,side*.56,1.49,1.23,.026,4)
        # 门扇嵌板和铜环拉手。
        mid=side*.155
        for y0,y1 in ((.12,.46),(.51,1.19)):
            for x in (mid-.113,mid+.113):
                moulding(x,y0,x,y1,1.215,.012,10)
            for y in (y0,y1):
                moulding(mid-.113,y,mid+.113,y,1.215,.012,10)
        cx=side*.067
        block(8,cx-.022,.724,1.203,cx+.022,.772,1.243)
        for i in range(18):
            a,b=math.tau*i/18,math.tau*(i+1)/18
            moulding(cx+.032*math.cos(a),.710+.040*math.sin(a),
                     cx+.032*math.cos(b),.710+.040*math.sin(b),1.246,.006,8)
        # 菱花窗心配折角纹，保留原窗洞尺度。
        x=side*1.26;cy=.91
        block(9,x-.303,.617,1.19,x+.303,1.206,1.200)
        for r in (.213,.154):
            pts=[(x-r,cy),(x,cy+r),(x+r,cy),(x,cy-r),(x-r,cy)]
            for a,b in zip(pts,pts[1:]):
                moulding(*a,*b,1.226,.010,4)
        for direction in (-1,1):
            moulding(x+direction*.154,cy,x+direction*.302,cy,1.226,.009,4)
            moulding(x,cy+direction*.154,x,cy+direction*.296,1.226,.009,4)
        for dx in (-1,1):
            for dy in (-1,1):
                pts=[(.30,.18),(.22,.18),(.22,.255),(.142,.255),(.142,.291)]
                for a,b in zip(pts,pts[1:]):
                    moulding(x+dx*a[0],cy+dy*a[1],x+dx*b[0],cy+dy*b[1],1.226,.008,10)
        block(3,x-.38,.553,1.144,x+.38,.59,1.245)
    # 每根瓦垄末端增加同色陶瓦当，五瓣浅浮雕只在近看时显现。
    for side in (-1,1):
        for col in range(21):
            z=-1.458+col*.139
            def pt(t,r,out):
                return (side*out,1.705+r*math.sin(t),z+r*math.cos(t))
            for i in range(30):
                a,b=math.tau*i/30,math.tau*(i+1)/30
                face(1,[pt(a,.048,2.338),pt(b,.048,2.338),pt(b,.048,2.364),pt(a,.048,2.364)],(0,math.sin(a),math.cos(a)))
                face(1,[pt(a,.048,2.364),pt(b,.048,2.364),pt(b,.039,2.368),pt(a,.039,2.368)],(side,0,0))
                def relief(t):return .023+.008*math.cos(5*t)
                face(0,[pt(a,.039,2.368),pt(b,.039,2.368),pt(b,relief(b),2.365),pt(a,relief(a),2.365)],(side,0,0))
                face(1,[pt(a,relief(a),2.365),pt(b,relief(b),2.365),pt(0,0,2.376)],(side,0,0))


def build():
    block(2,-2,0,-1.15,2,1.68,1.15)
    for sign in (-1,1):
        z=sign*1.15
        face(2,[(-2,1.68,z),(2,1.68,z),(0,2.62,z)],(0,0,sign))
    # 石脚和勾缝只表现原有墙脚材料层。
    block(6,-2.015,0,-1.165,2.015,.18,1.165)
    for row in range(2):
        for i in range(-1,8):
            left=max(-2.02,-2.02+i*.58+row*.29)
            right=min(2.02,-2.02+(i+1)*.58+row*.29)
            if right-left>.02:
                for sign in (-1,1):
                    z=sign*1.17
                    block(3,left+.004,row*.09,z-.007,right-.004,(row+1)*.09-.006,z+.007)
    for sign in (-1,1):
        z=sign*1.18
        for x,width,low,high in [(0,.32,.015,1.32),(-1.26,.32,.60,1.22),(1.26,.32,.60,1.22)]:
            block(5,x-width,low,z-.012,x+width,high,z+.012)
            outer=z+sign*.027
            for edge in (x-width,x+width):
                block(4,edge-.025,low-.018,outer-.026,edge+.025,high+.03,outer+.026)
            for y in (low,high):
                block(4,x-width-.04,y-.025,outer-.025,x+width+.04,y+.025,outer+.025)
            if x==0:
                for i in range(6):
                    start=x-width+i*width/3
                    block(4,start+.004,low,z-.021,start+width/3-.004,high,z+.021)
            elif sign<0:
                for offset in (-.16,0,.16):
                    block(4,x+offset-.009,low,outer-.011,x+offset+.009,high,outer+.011)
                for y in (.80,1.04):
                    block(4,x-width,y-.009,outer-.011,x+width,y+.009,outer+.011)
    decorate_facade()
    for side in (-1,1):
        def roof(d,z,h):return (side*d,2.79-.47*d+h,z)
        face(0,[roof(0,-1.45,0),roof(2.35,-1.45,0),roof(2.35,1.45,0),roof(0,1.45,0)],(side,1,0))
        face(4,[roof(0,-1.45,-.09),roof(2.35,-1.45,-.09),roof(2.35,1.45,-.09),roof(0,1.45,-.09)],(-side,-1,0))
        for sign in (-1,1):
            z=sign*1.45
            face(4,[roof(0,z,0),roof(2.35,z,0),roof(2.35,z,-.09),roof(0,z,-.09)],(0,0,sign))
        face(4,[roof(2.35,-1.45,0),roof(2.35,1.45,0),roof(2.35,1.45,-.09),roof(2.35,-1.45,-.09)],(side,0,0))
        for row in range(10):
            start,end=row*.235,(row+1)*.235
            for col in range(21):
                z=-1.39+col*.139
                # 底瓦由内向外叠压形成可辨认的横向接缝。
                face(0,[roof(start,z-.069,.003),roof(end,z-.069,.023),roof(end,z+.068,.023),roof(start,z+.068,.003)],(side,1,0))
                face(1,[roof(end,z-.069,.023),roof(end,z+.068,.023),roof(end,z+.068,.005),roof(end,z-.069,.005)],(side,0,0))
                tile_strip(side,start,end+.007,z-.068,.042,2.81+.002*(row%2),0)
    for i in range(14):
        z=-1.45+i*2.9/14
        for k in range(12):
            a,b=math.pi*k/12,math.pi*(k+1)/12
            def pt(t,depth):return (.095*math.cos(t),2.795+.09*math.sin(t),depth)
            face(1,[pt(a,z),pt(b,z),pt(b,z+.205),pt(a,z+.205)],(math.cos((a+b)/2),math.sin((a+b)/2),0))
        for depth,sign in [(z,-1),(z+.205,1)]:
            face(1,[pt(math.pi*j/12,depth) for j in range(13)],(0,0,sign))


def texture(base,grain):
    size=192
    field=Image.new("L",(12,12))
    field.putdata([rng.randrange(65,195) for _ in range(144)])
    half=field.resize((size//2,size//2),Image.Resampling.BICUBIC)
    tile=Image.new("L",(size,size))
    tile.paste(half,(0,0))
    tile.paste(half.transpose(Image.Transpose.FLIP_LEFT_RIGHT),(size//2,0))
    tile.paste(tile.crop((0,0,size,size//2)).transpose(Image.Transpose.FLIP_TOP_BOTTOM),(0,size//2))
    coarse=tile.tobytes()
    rgb=bytearray()
    for i,v in enumerate(coarse):
        noise=(v-128)*(.055 if base[0]>190 else .12)+rng.gauss(0,2.2)
        if grain:noise+=3*math.sin((i%size)*.48+v*.11)
        rgb.extend(max(0,min(255,round(c+noise))) for c in base)
    im=Image.frombytes("RGB",(size,size),bytes(rgb))
    buf=io.BytesIO();im.save(buf,"JPEG",quality=88)
    return buf.getvalue()


def write(output=None, roughness=None, extra_palette=()):
    build()
    binary=bytearray();views=[];accessors=[];primitives=[];images=[];mats=[]
    def add(data,**kwargs):
        binary.extend(b'\0'*(-len(binary)%4))
        views.append(dict(buffer=0,byteOffset=len(binary),byteLength=len(data),**kwargs))
        binary.extend(data)
        return len(views)-1
    palette=[(75,81,83),(91,92,87),(205,199,181),(142,137,124),(100,72,51),(51,58,57),(107,105,98),(169,52,38),(153,119,63),(194,177,144),(75,54,41)]
    palette.extend(extra_palette)
    for i,triangles in enumerate(faces):
        # 同一材质内共享位置、法线和 UV；折角处法线不同，保留各自顶点。
        vertices=list(dict.fromkeys(triangles))
        lookup={v:j for j,v in enumerate(vertices)}
        indices=[lookup[v] for v in triangles]
        index_view=add(struct.pack('<'+'H'*len(indices),*indices),target=34963)
        index_accessor=len(accessors)
        accessors.append(dict(bufferView=index_view,componentType=5123,count=len(indices),type='SCALAR'))
        attrs={}
        for name,idx,n in [('POSITION',0,3),('NORMAL',3,3),('TEXCOORD_0',6,2)]:
            vals=[v[idx:idx+n] for v in vertices]
            view=add(b''.join(struct.pack('<'+'f'*n,*v) for v in vals),target=34962)
            attrs[name]=len(accessors)
            accessors.append(dict(bufferView=view,componentType=5126,count=len(vals),type='VEC'+str(n),min=list(map(min,zip(*vals))),max=list(map(max,zip(*vals)))))
        images.append(dict(bufferView=add(texture(palette[i],i==4)),mimeType='image/jpeg'))
        mats.append(dict(name=materials[i],pbrMetallicRoughness=dict(baseColorTexture=dict(index=i),roughnessFactor=roughness[i] if roughness else (.73 if i==0 else .89),metallicFactor=.52 if i==8 else 0),doubleSided=True))
        primitives.append(dict(attributes=attrs,indices=index_accessor,material=i))
    binary.extend(b'\0'*(-len(binary)%4))
    model=dict(asset={'version':'2.0','generator':'古建修缮局原创灰瓦屋 v3'},scene=0,scenes=[{'nodes':[0]}],nodes=[{'mesh':0}],meshes=[{'primitives':primitives}],materials=mats,images=images,textures=[dict(source=i) for i in range(len(images))],accessors=accessors,bufferViews=views,buffers=[dict(byteLength=len(binary))])
    meta=json.dumps(model,separators=(',',':')).encode();meta+=b' '*(-len(meta)%4)
    path=output or Path(__file__).resolve().parents[1]/'frontend/public/examples/gray-house.glb'
    path.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(meta)+len(binary),len(meta),b'JSON')+meta+struct.pack('<I4s',len(binary),b'BIN\0')+binary)


if __name__=='__main__':write()
