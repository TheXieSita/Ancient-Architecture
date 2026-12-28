"""使用实际运行的工作台 API 验证清晰及树木遮挡照片。请求和结果由同一实现生成。"""
import argparse
import hashlib
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

import httpx

CASES = [
    ("clear","courtyard.jpg","上层屋面",(.15,.08,.50,.30)),
    ("occluded","trees.jpg","画面右侧局部",(.60,.454,.76,.702)),
]


def run(directory, output, base, *, fresh=False):
    failed=[]
    output.mkdir(parents=True,exist_ok=True)
    with httpx.Client(base_url=base,trust_env=False,timeout=165) as client:
        for tag,file,name,edges in CASES:
            data=(directory/file).read_bytes()
            photo=hashlib.sha256(data).hexdigest()
            root="/api/detail-photos/"+photo
            client.put(root,content=data,headers={"Content-Type":"image/jpeg"}).raise_for_status()
            selection={"key":str(uuid5(NAMESPACE_URL,"review-v1-"+photo+tag)),
                       "name":name,"box":dict(zip(("left","top","right","bottom"),edges))}
            region=client.post(root+"/regions",json=selection)
            region.raise_for_status()
            seq=region.json()["number"]
            print(f"{tag}：{photo[:10]} / R-{seq:02}，请求双角色会勘",flush=True)
            response=client.post(f"{root}/regions/{seq}/survey",params={"fresh":fresh})
            response.raise_for_status()
            result=response.json()
            (output/(tag+".json")).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
            if result["state"] != "已完成": failed.append(tag)
            print(tag,result["state"],result["error"] or "",[(c["role"],c["status"]) for c in result["calls"]],flush=True)

    if failed: raise SystemExit("存在未通过的会勘："+", ".join(failed))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--photos",type=Path,default=Path("work/photo-check"))
    parser.add_argument("--output",type=Path,default=Path("work/vision-check"))
    parser.add_argument("--base",default="http://127.0.0.1:8000")
    parser.add_argument("--fresh",action="store_true",help="重新进行两轮真实推理，保留历史调用")
    args=parser.parse_args()
    run(args.photos,args.output,args.base,fresh=args.fresh)
