import {expect, test} from 'vitest';
import {detailMoments, detailScore, checkReference} from '../src/features/desk/offline/detailGuard';
import guard from '../../backend/data/detail_guard.v1.json';

test('Python 与浏览器用相同的边缘统计，换轴后结果不变', () => {
  const width = 17, height = 11;
  const gray = new Float64Array(width * height), transposed = gray.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      gray[y * width + x] = transposed[x * height + y] = (x*x*5 + y*22 + x*y) % 254;
    }
  }
  const expected = {support:290, bend:2.9218390900350566, turn:3.3840016724305313};
  expect(detailMoments(gray, width, height)).toEqual(expected);
  expect(detailMoments(transposed, height, width)).toEqual(expected);
  for (const n of [4, 50, 161]) {
    expect(detailMoments(new Float64Array(n*n), n, n)).toBeNull();
  }
  expect(detailMoments(gray, width - 1, height)).toBeNull();
});

test('信息不足时跳过复核，两次判断冲突时不给四分类伪分值', () => {
  const sample = {support:3984, bend:.6929537426016186, turn:1.5176325181681631};
  expect(detailScore(sample, guard)).toBeCloseTo(.984462, 6);
  expect(checkReference(sample)).toMatchObject({label:'blur', values:null, guard:'detail-v1'});
  expect(checkReference({support:90, bend:1, turn:2})).toMatchObject({label:'uncertain', score:0, values:null});
  for (const edge of [null, {...sample, support:79}, {...sample, bend:.12},
    {...sample, turn:.49}, {...sample, turn:NaN}, {...sample, bend:3, turn:3}]) {
    expect(checkReference(edge)).toBeUndefined();
  }
});
