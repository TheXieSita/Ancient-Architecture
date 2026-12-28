import guard from '../../../../../backend/data/detail_guard.v1.json';

// Single horizontal and vertical scan of already sampled 8-bit luminance.
// A four-pixel window contributes only if at least one slope clears the noise floor.
export function detailMoments(gray:Float64Array, width:number, height:number) {
  if (width < 4 || height < 4 || width > 160 || height > 160 || gray.length !== width * height) return null
  let support = 0, e1 = 0, e2 = 0, e3 = 0
  for (const stride of [1, width]) {
    const nx = stride === 1 ? width - 3 : width
    const ny = stride === 1 ? height : height - 3
    for (let y = 0; y < ny; y++) {
      const last = y * width + nx
      for (let i = y * width; i < last; i++) {
        const a = gray[i + stride] - gray[i]
        const b = gray[i + 2 * stride] - gray[i + stride]
        const c = gray[i + 3 * stride] - gray[i + 2 * stride]
        if (Math.abs(a) < 8 && Math.abs(b) < 8 && Math.abs(c) < 8) continue
        const d = b - a, e = c - b
        e1 += a * a + b * b + c * c
        e2 += d * d + e * e
        e3 += (e - d) * (e - d)
        support++
      }
    }
  }
  if (support < 80 || !e2 || !e3) return null
  return {support, bend: 1.5 * e2 / e1, turn: 2 * e3 / e2}
}

// This binary score is independent of the frozen four-class capture model.
// A null score preserves the original decision. The floor also excludes gradual ramps.
export function detailScore(m:ReturnType<typeof detailMoments>, model:typeof guard) {
  if (!m || m.support < 80 || m.bend < model.minBend || m.turn < model.minTurn) return null
  const [u,v,bias] = model.weights
  const z = u*m.bend + v*m.turn + bias
  return Number.isFinite(z) ? 1 / (1 + Math.exp(-z)) : null
}

// The original model retains authority over exposure and all deferrals.
export function checkReference(m:ReturnType<typeof detailMoments>) {
  const score=detailScore(m,guard);
  if(!m||score===null||score<guard.review)return;
  const strong=score>=guard.strong;
  const explain='首轮接近原样。复查 '+m.support+' 组相邻像素，边缘变化比为 '+
    m.bend.toFixed(2)+'、'+m.turn.toFixed(2)+'，模糊得分 '+score.toFixed(3)+'。';
  return {label:strong?'blur':'uncertain', title:strong?'细节可能模糊':'请人工核图',
    advice:strong?'请放大细节，必要时对准同一处重新对焦。平滑表面也可能缺少纹理。':
      '两次判断有分歧，请放大核对边缘后再决定是否补拍。',
    score:strong?score:0, values:null, explain, guard:guard.version};
}
