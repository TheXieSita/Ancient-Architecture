import model from '../../../../../backend/capture_model.json';
import {captureSample, captureInference} from './captureEngine.js';
import {checkReference, detailMoments} from './detailGuard';

const fields = {brightness:'平均亮度',contrast:'明暗起伏',dark_ratio:'深暗像素占比',
  bright_ratio:'高亮像素占比',edge:'细节强度',detail_ratio:'细节保留比'};

export const thresholds={minScore:.6,minMargin:.2} as const;

export function inspectCanvas(canvas: HTMLCanvasElement) {
  const {metrics,gray,nx,ny}=captureSample(canvas);
  const quality = captureInference(metrics, {
    model, fields, ...thresholds,
    hints: {
      reference:['接近原样参考', '可能漏掉轻微失焦。请放大核查目标边缘，不代表照片已合格。'],
      blur:['细节可能模糊', '对准同一处边缘，稳定机身后再拍。平整表面也可能缺乏纹理。'],
      dark:['画面可能偏暗', '核对暗部细节，适当增加曝光或调整角度。'],
      bright:['亮部可能过曝', '核对反光处的纹理，适当降低曝光。'],
    },
  });
  const review=quality.label==='reference'?checkReference(detailMoments(gray,nx,ny)):undefined;
  if(review)return {...review,metrics,version:model.version+'+'+review.guard};
  return {...quality,metrics,version:model.version};
}

// Retain the original, minimal report schema in exported field records.
export function assessCanvas(canvas: HTMLCanvasElement) {
  const quality=inspectCanvas(canvas);
  return {title:quality.title, advice:quality.advice, label:quality.label, version:quality.version};
}
