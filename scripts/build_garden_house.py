"""原创庭院陈设，不对应实拍建筑；独立文件保留旧版。"""
import math
import random
from pathlib import Path
import build_sample_house as base
import build_showcase_house as house


def vessel(x,z,r=.26,height=.43):
    # 有内壁、底和卷口的陶盆，不使用封闭实心圆柱代替盆口。
    bottom=-.32;profile=[(bottom,r*.65),(bottom+.04,r*.75),(bottom+height-.05,r),
                            (bottom+height,r*1.04),(bottom+height+.018,r),
                            (bottom+height+.018,r-.025),(bottom+height-.05,r-.03),
                            (bottom+.09,r*.62)]
    for (y,a),(yy,b) in zip(profile,profile[1:]):
        for j in range(32):
            t,u=j*math.tau/32,(j+1)*math.tau/32
            def point(angle,h,rad):return (x+rad*math.cos(angle),h,z+rad*math.sin(angle))
            base.face(11,[point(t,y,a),point(u,y,a),point(u,yy,b),point(t,yy,b)],(math.cos(t),0,math.sin(t)))
    base.face(11,[(x+r*.65*math.cos(j*math.tau/32),bottom,z+r*.65*math.sin(j*math.tau/32)) for j in range(32)],(0,-1,0))
    # 可见泥土，低于盆沿。
    base.face(13,[(x+(r-.035)*math.cos(j*math.tau/32),bottom+height-.065,z+(r-.035)*math.sin(j*math.tau/32)) for j in range(32)],(0,1,0))
    return bottom+height-.06


def planting(x,z,bamboo=False):
    y=vessel(x,z);rng=random.Random(935 if bamboo else 942)
    for k in range(7 if bamboo else 11):
        angle=k*2.4;radius=.12 if bamboo else .18
        xx=x+radius*math.cos(angle);zz=z+radius*math.sin(angle)
        top=y+(rng.uniform(.65,.95) if bamboo else rng.uniform(.28,.48))
        base.block(4,xx-.009,y,zz-.009,xx+.009,top,zz+.009)
        for j in range(3):
            h=top-j*.15
            for side in (-1,1):
                a=angle+side*.8;dx,dz=math.cos(a),math.sin(a);length=.22 if bamboo else .15
                root=(xx,h,zz);tip=(xx+dx*length,h+.045,zz+dz*length)
                width=.025 if bamboo else .065
                mid=((xx+tip[0])/2,h+.06,(zz+tip[2])/2)
                base.face(12,[root,(mid[0]-dz*width,mid[1],mid[2]+dx*width),tip,
                              (mid[0]+dz*width,mid[1],mid[2]-dx*width)],(0,1,0))


def build(omit_tile=None):
    house.build()
    # 同色侧面在环境光下与铺地连成一片；给石材立面更深的材质。
    stone=base.faces[3];base.faces[3]=[]
    for i in range(0,len(stone),3):
        tri=stone[i:i+3]
        base.faces[16 if abs(tri[0][4])<.5 else 3].extend(tri)
    # 地面板与铺地独立闭合，台基最低点-.32恰好落在铺装上。
    base.block(6,-3.25,-.42,-1.7,3.25,-.34,3.05)
    for i in range(13):
        for j in range(10):
            x=-3.25+i*.5;z=-1.7+j*.475
            # 房屋下方无需重复铺装。
            covered=omit_tile(x,z) if omit_tile else (-2.05<x<1.55 and z<1.15)
            if covered:continue
            base.block(14,x+.012,-.34,z+.012,x+.488,-.32,z+.463)
    # 门前石凳留出中间步行通道。
    for x in (-2.65,-1.55):base.block(16,x-.10,-.32,2.34,x+.10,.08,2.69)
    base.block(15,-2.88,.08,2.25,-1.30,.20,2.78)
    # 一侧竹叶，一侧低矮盆栽；不遮挡门窗或屋檐。
    planting(-2.62,1.25,True);planting(2.62,1.65)
    vessel(2.60,.45,.30,.58)


if __name__=='__main__':
    base.materials.extend(['素陶盆','叶片','盆土','院落石板','石凳面','石材立面']);base.faces.extend([[] for _ in range(6)])
    base.build=build;base.texture=house.texture
    base.write(Path(__file__).resolve().parents[1]/'frontend/public/examples/gray-house-garden.glb',
               [.85,.9,.96,.92,.86,.98,.95,.90,.55,.97,.87,.93,.91,1.0,.97,.95,.98],
               [(129,81,57),(74,98,59),(62,51,40),(164,160,147),(120,119,108),(112,108,98)])
