import {photoDigest} from './crypto';

export type Photo = {id: string; file: File; url: string; mime: string; width: number; height: number};
export type Point = {x: number; y: number};
/** 归一化坐标：相对按 EXIF 方向显示的图像，左上右下四条边。 */
export type Box = {left: number; top: number; right: number; bottom: number};

const LIMIT = 10 * 1024 * 1024;

export async function readPhoto(file: File): Promise<Photo> {
  if (!file.size) throw new Error('这是一份空文件，请重新选择照片。');
  if (file.size > LIMIT) throw new Error('照片超过 10 MB，请缩小后重新选择。');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const magic = String.fromCharCode(...bytes);
  let mime = '';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mime = 'image/jpeg';
  if (magic.startsWith('\x89PNG\r\n\x1a\n')) mime = 'image/png';
  if (magic.startsWith('RIFF') && magic.slice(8) === 'WEBP') mime = 'image/webp';
  if (!mime || (file.type && mime !== file.type)) throw new Error('文件格式不符，请选择真实的 JPG、PNG 或 WebP 图片。');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (img.naturalWidth * img.naturalHeight > 24_000_000) throw new RangeError();
    const id = photoDigest(await file.arrayBuffer());
    return {id, file, url, mime, width: img.naturalWidth, height: img.naturalHeight};
  } catch (error) {
    URL.revokeObjectURL(url);
    throw new Error(error instanceof RangeError ? '照片超过 2400 万像素，请缩小后再试。' : '浏览器无法解码这张照片，请重新导出后再试。');
  }
}

/** 把指针位置换算为对齐到像素网格的归一化坐标；页面留白不参与换算。 */
export function pixelPoint(clientX: number, clientY: number, rect: DOMRect, width: number, height: number): Point {
  const axis = (v: number, origin: number, length: number, pixels: number) =>
    Math.round(Math.min(1, Math.max(0, (v - origin) / length)) * pixels) / pixels;
  return {x: axis(clientX, rect.left, rect.width, width), y: axis(clientY, rect.top, rect.height, height)};
}

export const boxStyle = (b: Box) => ({
  left: b.left * 100 + '%',
  top: b.top * 100 + '%',
  width: (b.right - b.left) * 100 + '%',
  height: (b.bottom - b.top) * 100 + '%',
});

export const regionLabel = (n: number) => 'R-' + String(n).padStart(2, '0');

export function tooSmall(b: Box, photo: {width: number; height: number}) {
  return (b.right - b.left) * photo.width < 1.99 || (b.bottom - b.top) * photo.height < 1.99;
}
