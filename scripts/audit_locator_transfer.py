"""Check the frozen spatial ranker on pre-existing public QA pairs. Store no image bytes."""
import argparse
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.train_locator import (HERE, OUTPUT, PLANE, compact, count, digest, original,
                                   record, runner)

REF = HERE / 'locator_castle.json'
REPORT = ROOT / 'docs/locator-transfer.json'
PUBLIC_QA = {
    'A': ('followup-check/100_7101.JPG', '05de696ef02054a3d22af94f48fa3cb88df801cfe48561ad82010a130f408723'),
    'B': ('followup-check/100_7105.JPG', 'e67d29ccf210fab3227fec99e5a32862d3266f81bf4694eeb30cbe984a0b309f'),
    'courtyard': ('photo-check/courtyard.jpg', '8378025ad2519d649d02e32bd98990db4ab572357d9f09841c2fbfbb4fefad29'),
    'flower': ('photo-check/flower.jpg', 'a77f6ec41e353afdf8bdff2ea981b2955535d8d83294f8cfa49cf4e423dd5638'),
}


def read(file):
    return json.loads(file.read_text(encoding='utf8'))


def image(label):
    if label not in PUBLIC_QA:
        return original(label)
    path, expected = PUBLIC_QA[label]
    file = ROOT / 'work' / path
    if not file.is_file() or digest(file) != expected:
        raise FileNotFoundError('缺少原版公开验收照片，未尝试下载 ' + file.name)
    with Image.open(file) as im:
        if im.getexif().get(274, 1) != 1:
            raise ValueError('照片方向有变化')
        return im.convert('RGB')


def check_code():
    orig = read(ROOT / 'docs/locator-eval.json')
    for f in [PLANE / 'locator.js', HERE / 'fit_locator.mjs', OUTPUT]:
        if orig['code'][f.name] != digest(f):
            raise ValueError(f'与首轮封存版本不同 {f.name}')
    if digest(REF) != '2abcb725fa9697bec943f4417bff9acc167a2b74f1d7cdb5b7d1a57aa1e48340':
        raise ValueError('第二组基准已经变化')
    return orig['code']


def readings(rows):
    # The additional UI rule never modifies the stored unfiltered trial.
    visible = [dict(r, options=[] if r['reason'] == 'ambiguous' and len(r['options']) < 2
                    else r['options']) for r in rows]
    return {**count(rows), 'displayed':count(visible)['given'],
            'displayed_top1': count(visible)['top1'], 'displayed_top3': count(visible)['top3']}


def summary(rows):
    out = {key:readings([r for r in rows if r['id'].startswith(key+'-')])
           for key in ['castle', 'courtyard', 'wide', 'flower']}
    for label, repeat in [('repeated', True), ('distinct', False)]:
        out[label] = readings([r for r in rows if r['expected'] and r['repeat'] == repeat])
    return out


def evaluation():
    signatures = check_code()
    archive = read(REF)['pairs']
    assert len(archive) == 16
    images = {key:image(key) for key in (*PUBLIC_QA, 'wide')}
    targets = {key:compact(im) for key,im in images.items()}
    cases = []
    types = {}

    def mapped(rect, frame, target):
        dims = images[frame].size
        sides = targets[target]['width'], targets[target]['height']
        return [round(v*sides[i % 2]/dims[i % 2], 5) for i,v in enumerate(rect)]

    for i,item in enumerate(archive, 1):
        for start, goal in [('A','B'),('B','A')]:
            x,y,r,b = item[start]
            assert 0 <= x < r <= images[start].width and 0 <= y < b <= images[start].height
            template = compact(images[start].crop(item[start]), 232)
            for target in [goal,'courtyard','wide','flower']:
                key = f'{"castle" if target==goal else target}-{start}-{i:02d}'
                types[key] = item['repeat']
                cases.append(dict(id=key, template=template, target=target,
                    expected=mapped(item[goal], goal, goal) if target==goal else None,
                    naive=mapped(item[start], start, target)))
    rows = runner('evaluate', model=read(OUTPUT), targets=targets, cases=cases)
    assert len(rows)==128
    for row in rows:
        row['repeat'] = types[row['id']]
    return dict(version='spatial-transfer-v1', reference=digest(REF), code=signatures,
                photos={k:v for k,(_,v) in PUBLIC_QA.items()}, results=summary(rows), trials=rows)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--images', action='store_true', help='只在本机已准备原始 QA 文件时重新推理')
    parser.add_argument('--init', action='store_true', help='只允许首次创建')
    args=parser.parse_args()
    if args.images:
        report=evaluation()
        record(REPORT, report, args.init)
        print('已按公开验收原图复算')
    else:
        report=read(REPORT)
        if (check_code()!=report['code'] or digest(REF)!=report['reference']
                or summary(report['trials'])!=report['results'] or len(report['trials'])!=128):
            raise ValueError('第二组移交结果与封存版本不符')
        print('仅复算封存表，未读取未分发照片')
    for k,values in report['results'].items():
        print(k, values)


if __name__=='__main__':
    main()
