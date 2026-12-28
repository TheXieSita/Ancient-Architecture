"""Fit and audit the public-only retake window ranker. Defaults to read-only verification."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.train_capture_quality import SOURCES, EXAMPLES  # noqa: E402

HERE = Path(__file__).resolve().parent
PLANE = ROOT / 'frontend/src/features/desk/offline'
OUTPUT = PLANE / 'locatorModel.json'
REPORT = ROOT / 'docs/locator-eval.json'
ARCHIVE = HERE / 'locator_pairs.json'
REFERENCE_SHA = 'e92937ab71072501deef8f1eed81bfcc367fffc6b9ca45cdf212f4690c96a7b0'
SIDE = 512
PHOTOS = {'old': 'jintang/original.jpg', 'near': 'qinian/near.jpg', 'wide': 'qinian/wide.jpg'}


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def original(name):
    file = EXAMPLES / PHOTOS[name]
    if digest(file) != SOURCES[PHOTOS[name]]:
        raise ValueError(f'公开照片摘要不符 {name}')
    with Image.open(file) as im:
        return im.convert('RGB')


def compact(im, side=SIDE):
    photo = im.copy()
    photo.thumbnail((side, side), Image.Resampling.LANCZOS)
    return dict(width=photo.width, height=photo.height,
                data=base64.b64encode(photo.convert('RGBA').tobytes()).decode('ascii'))


def runner(action, **inputs):
    data = json.dumps({'action': action, **inputs}, separators=(',', ':')).encode()
    result = subprocess.run(['node', HERE / 'fit_locator.mjs'], check=True, input=data, stdout=subprocess.PIPE)
    return json.loads(result.stdout)


def record(path, data, write):
    if write:
        with path.open('x', encoding='utf8', newline='\n') as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write('\n')
    elif json.loads(path.read_text(encoding='utf8')) != data:
        raise ValueError('复算结果有差异 ' + path.name)


def count(rows):
    def hit(row):
        return bool(row and (row['overlap'] or 0) >= .5)
    return dict(n=len(rows), copy=sum((r['copy'] or 0) >= .5 for r in rows),
                coarse=sum(hit(r['coarse']) for r in rows),
                raw1=sum(hit(next(iter(r['ungated']), None)) for r in rows),
                raw3=sum(any(map(hit, r['ungated'])) for r in rows),
                given=sum(bool(r['options']) for r in rows),
                top1=sum(hit(next(iter(r['options']), None)) for r in rows),
                top3=sum(any(map(hit, r['options'])) for r in rows),
                ambiguous=sum(r['reason'] == 'ambiguous' for r in rows))


def evaluate(fit, synthetic):
    if digest(ARCHIVE) != REFERENCE_SHA:
        raise ValueError('参考框文件与独立标注时不同')
    ref = json.loads(ARCHIVE.read_text(encoding='utf8'))
    assert (len(ref['pairs']), len(ref['absent'])) == (14, 4)
    full = {k: original(k) for k in PHOTOS}
    targets = {k: compact(im) for k, im in full.items()}
    cases = []

    def mapped(frame, rect, target):
        dims = full[frame].size
        sides = [targets[target]['width'], targets[target]['height']]
        return [round(v * sides[i % 2] / dims[i % 2], 5) for i, v in enumerate(rect)]

    def add(key, item, source, target, paired=False):
        left, top, right, bottom = item[source]
        w, h = full[source].size
        if not (0 <= left < right <= w and 0 <= top < bottom <= h):
            raise ValueError('参考框越出原图 ' + key)
        cases.append(dict(id=key, template=compact(full[source].crop(item[source]), 232), target=target,
                          expected=mapped(target, item[target], target) if paired else None,
                          naive=mapped(source, item[source], target)))

    for i, item in enumerate(ref['pairs'], 1):
        for source, target in [('near', 'wide'), ('wide', 'near')]:
            add(f'{source}-{i:02d}', item, source, target, True)
            add(f'other-{source}-{i:02d}', item, source, 'old')
    for i, item in enumerate(ref['absent'], 1):
        add(f'absent-{i:02d}', item, 'wide', 'near')
    for target in targets:
        cases.append(dict(id=f'plain-{target}', template=compact(Image.new('RGB', (128, 72), '#808080')),
                          target=target, expected=None, naive=None))
    rows = runner('evaluate', model=fit['model'], targets=targets, cases=cases)
    groups = {k: count([r for r in rows if r['id'].startswith(k + '-')])
              for k in ['near', 'wide', 'absent', 'other', 'plain']}
    return dict(version='locator-study-v1', source_sha256=SOURCES, reference=REFERENCE_SHA,
                code={f.name: digest(f) for f in [PLANE / 'locator.js', HERE / 'fit_locator.mjs', OUTPUT]},
                train=fit['figures'], side=SIDE, synthetic=synthetic, results=groups, trials=rows)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--train-only', action='store_true', help='不载入任何实拍参考标注')
    p.add_argument('--init-model', action='store_true', help='仅允许首次创建参数文件')
    p.add_argument('--init-report', action='store_true', help='仅允许首次创建诊断报告')
    args = p.parse_args()
    train = compact(original('old'))
    result = runner('train', training=train)
    print(result['figures'])
    synthetic = runner('validate', training=train, model=result['model'])
    print('同源不同种子的 48 个开发窗口', {k: sum(r[k] >= .5 for r in synthetic)
                                       for k in ['raw', 'ungated', 'first', 'best']})
    if args.init_model or not args.train_only:
        record(OUTPUT, result['model'], args.init_model)
    if not args.train_only:
        report = evaluate(result, synthetic)
        print(json.dumps(report['results'], ensure_ascii=False, indent=2))
        record(REPORT, report, args.init_report)


if __name__ == '__main__':
    main()
