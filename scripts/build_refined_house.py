"""庭院精修版：独立原创外观模板，不修改旧GLB，不对应实拍证据。"""
import io
import math
import random
from pathlib import Path
from PIL import Image
import build_sample_house as base
import build_showcase_house as house
import build_garden_house as garden

original_block=base.block


def softened_block(mat,x0,y0,z0,x1,y1,z1):
    """真正的倒角几何，轮廓与高光变化不依赖滤镜。"""
    size=min(x1-x0,y1-y0,z1-z0)
    if mat not in (3,4,14,15,16) or size<.014:
        return original_block(mat,x0,y0,z0,x1,y1,z1)
    if mat==14:
        # 固定位置决定铺石轻微色差，不使用每次变化的随机状态。
        mat=[14,19,14,20][int(round(x0*100+z0*37))%4]
    bevel=min(size*.20,.018 if mat!=4 else .004)
    def ring(y,inset):
        a,b,c,d=x0+inset,z0+inset,x1-inset,z1-inset
        k=bevel*.6
        return [(a+k,y,b),(c-k,y,b),(c,y,b+k),(c,y,d-k),
                (c-k,y,d),(a+k,y,d),(a,y,d-k),(a,y,b+k)]
    rings=[ring(y0,0),ring(y1-bevel,0),ring(y1,bevel)]
    base.face(mat,rings[0],(0,-1,0));base.face(mat,rings[-1],(0,1,0))
    for low,high in zip(rings,rings[1:]):
        for i in range(8):
            j=(i+1)%8
            base.face(mat,[low[i],low[j],high[j],high[i]],
                      ((low[i][0]+low[j][0]-x0-x1),0,(low[i][2]+low[j][2]-z0-z1)))


def rod(start,end,radius,mat=18,sides=8):
    axis=[end[i]-start[i] for i in range(3)];length=math.hypot(*axis)
    axis=[v/length for v in axis]
    helper=(1,0,0) if abs(axis[0])<.8 else (0,0,1)
    u=[axis[(i+1)%3]*helper[(i+2)%3]-axis[(i+2)%3]*helper[(i+1)%3] for i in range(3)]
    n=math.hypot(*u);u=[v/n for v in u]
    v=[axis[(i+1)%3]*u[(i+2)%3]-axis[(i+2)%3]*u[(i+1)%3] for i in range(3)]
    def point(p,j,r):return tuple(p[i]+r*(u[i]*math.cos(j*math.tau/sides)+v[i]*math.sin(j*math.tau/sides)) for i in range(3))
    a=[point(start,j,radius) for j in range(sides)];b=[point(end,j,radius*.8) for j in range(sides)]
    for j in range(sides):
        k=(j+1)%sides
        base.face(mat,[a[j],a[k],b[k],b[j]],tuple(a[j][i]-start[i] for i in range(3)))
    base.face(mat,a,tuple(-v for v in axis));base.face(mat,b,axis)


def leaf(root,angle,length,width,tilt,mat):
    # 中脉拱起、叶尖下垂，六段曲面取代平面菱形。
    dx,dz=math.cos(angle),math.sin(angle)
    def point(t,side):
        spread=width*math.sin(math.pi*t)*side
        return (root[0]+dx*length*t-dz*spread,
                root[1]+tilt*t+.045*math.sin(math.pi*t)-abs(side)*.018*math.sin(math.pi*t),
                root[2]+dz*length*t+dx*spread)
    for i in range(6):
        a,b=i/6,(i+1)/6
        for side in (-1,1):
            pts=[point(a,0),point(a,side),point(b,side),point(b,0)]
            # 尖端会重合，去掉重复点避免零面积法线。
            clean=[]
            for p in pts:
                if not any(math.dist(p,q)<1e-8 for q in clean):clean.append(p)
            if len(clean)>=3:base.face(mat,clean,(0,1,0))


def planting(x,z,bamboo=False):
    soil=garden.vessel(x,z);rng=random.Random(715 if bamboo else 869)
    for k in range(6 if bamboo else 9):
        a=rng.uniform(0,math.tau);r=rng.uniform(.025,.12)
        root=(x+r*math.cos(a),soil,z+r*math.sin(a))
        height=rng.uniform(.65,1.05) if bamboo else rng.uniform(.30,.53)
        tip=(root[0]+rng.uniform(-.08,.08),soil+height,root[2]+rng.uniform(-.06,.06))
        rod(root,tip,.010 if bamboo else .006)
        for j in range(1,5):
            t=j/5;node=tuple(root[i]+(tip[i]-root[i])*t for i in range(3))
            if bamboo:rod((node[0],node[1]-.006,node[2]),(node[0],node[1]+.006,node[2]),.013,17)
            for side in (-1,1):
                angle=a+side*1.2+rng.uniform(-.5,.5)
                end=(node[0]+.13*math.cos(angle),node[1]+.035,node[2]+.13*math.sin(angle))
                rod(node,end,.003)
                for q in range(3):
                    origin=tuple(node[i]+(end[i]-node[i])*(.45+q*.25) for i in range(3))
                    leaf(origin,angle+(q-1)*.62,rng.uniform(.16,.27) if bamboo else rng.uniform(.12,.19),
                         .023 if bamboo else .045,rng.uniform(-.10,.025),12 if rng.random()<.6 else 17)


def build():
    # 只有完整落在台基下方的石板才省略，避免浮点边界漏铺前排/屋后。
    garden.build(omit_tile=lambda x,z:x>=-2.04 and x+.5<=2.04 and z>=-1.20 and z+.475<=1.20)
    # 转体陶盆使用径向光滑法线，卷口/土面维持原有折角。
    pots=[(-2.62,1.25),(2.62,1.65),(2.60,.45)]
    for i,vertex in enumerate(base.faces[11]):
        x,y,z,nx,ny,nz,*uv=vertex
        if abs(ny)>.97:continue
        cx,cz=min(pots,key=lambda p:(x-p[0])**2+(z-p[1])**2)
        r=math.hypot(x-cx,z-cz);horizontal=math.hypot(nx,nz)
        sign=1 if nx*(x-cx)+nz*(z-cz)>0 else -1
        base.faces[11][i]=(x,y,z,sign*horizontal*(x-cx)/r,ny,sign*horizontal*(z-cz)/r,*uv)
    # 加窗台薄压边，原有窗洞与数量不变。
    for x in (-1.26,1.26):
        softened_block(4,x-.37,.577,1.19,x+.37,.605,1.27)


def texture(color,grain):
    # 固定种子；低频灰泥/石材颗粒与柔和木纹，避免强烈的等距条码感。
    rng=random.Random(sum(color)*19);size=512
    field=Image.new('L',(32,32));field.putdata([rng.randrange(85,171) for _ in range(1024)])
    coarse=field.resize((size,size),Image.Resampling.BICUBIC).tobytes();pixels=bytearray()
    for y in range(size):
        for x in range(size):
            strength=.08 if grain else (.035 if color[0]>190 else .055)
            value=(coarse[y*size+x]-128)*strength+rng.gauss(0,1.2)
            if grain:
                phase=x*.18+.8*math.sin(y*.021)+.35*math.sin(y*.047+x*.01)
                value+=1.8*math.sin(phase)+.8*math.sin(phase*2.7)
            pixels.extend(max(0,min(255,round(c+value))) for c in color)
    im=Image.frombytes('RGB',(size,size),bytes(pixels));out=io.BytesIO();im.save(out,'JPEG',quality=88)
    return out.getvalue()


if __name__=='__main__':
    base.materials.extend(['素陶盆','叶片','盆土','院落石板','石凳面','石材立面','浅绿叶片','植物枝茎','浅色铺石','深色铺石'])
    base.faces.extend([[] for _ in range(10)])
    base.block=softened_block;garden.planting=planting;base.build=build;base.texture=texture
    base.write(Path(__file__).resolve().parents[1]/'frontend/public/examples/gray-house-refined.glb',
               [.85,.9,.96,.92,.86,.98,.95,.90,.55,.97,.87,.90,.91,1.0,.97,.95,.98,.92,.96,.97,.97],
               [(129,81,57),(62,88,51),(62,51,40),(164,160,147),(120,119,108),(112,108,98),
                (88,111,58),(94,97,56),(169,164,151),(157,153,141)])
