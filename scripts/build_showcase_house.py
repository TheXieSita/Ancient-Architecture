"""原创演示模板v4。非实拍重建，不覆盖已有GLB。运行本脚本可复现。"""
import io
import math
import random
from pathlib import Path
from PIL import Image
import build_sample_house as base

old_build=base.build
def build():
    old_build()
    # 台基连续支撑全屋；三层门阶落在同一最低地面，不悬空。
    base.block(3,-2.04,-.32,-1.20,2.04,0,1.20)
    for width,depth,height in [(1.04,2.08,-.20),(.89,1.78,-.08),(.74,1.45,.02)]:
        base.block(3,-width,-.32,1.18,width,height,depth)
    # 可见檐下短椽与墙顶相接，构造仅用于教学外观模板。
    for sign in (-1,1):
        for i in range(11):
            z=-1.25+i*.25
            a,b=sorted((sign*1.94,sign*2.28))
            base.block(4,a,1.55,z-.035,b,1.62,z+.035)
    for x in (-.37,.37):
        base.block(4,x-.03,.02,1.13,x+.03,1.40,1.29)
    base.block(4,-.43,1.34,1.13,.43,1.40,1.29)

rng=random.Random(1313)
def texture(color,grain):
    # 非镜像噪声，低对比度墙面与纵向木纹；不模拟照片中未经证实的损伤。
    size=512;pixels=bytearray()
    for y in range(size):
        for x in range(size):
            noise=rng.gauss(0,1.3 if color[0]>190 else 2.5)
            if grain:
                noise+=4*math.sin(x*.31+1.2*math.sin(y*.025))+2*math.sin(x*.91)
            pixels.extend(max(0,min(255,round(c+noise))) for c in color)
    im=Image.frombytes('RGB',(size,size),bytes(pixels));buf=io.BytesIO();im.save(buf,'JPEG',quality=88)
    return buf.getvalue()

if __name__=='__main__':
    base.build=build;base.texture=texture
    base.write(Path(__file__).resolve().parents[1]/'frontend/public/examples/gray-house-showcase.glb',
               [.85,.9,.96,.92,.86,.98,.95,.90,.55,.97,.87])
