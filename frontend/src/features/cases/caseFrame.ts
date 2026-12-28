import {readPhoto, type Box, type Photo} from '../../lib/photo';
import {validBox} from '../desk/offline/caseFiles';
import type {Source} from '../desk/FollowupPanel';

export type Frame = {photo:Photo; box:Box};

// No request may follow a link from imported notes. Public files are checked
// against the bundled location, full digest and archived pixel coordinates.
export async function loadCaseFrame({original, photo_id, pixels}: Source, view: 'wide' | 'near', controlled:boolean, signal:AbortSignal, urls:string[]): Promise<Frame> {
  if (!/^[a-f0-9]{64}$/.test(photo_id)) throw Error();
  const expected = controlled ? '/examples/retake/' + photo_id.slice(0, 20) : '/examples/qinian/' + view;
  if (original !== expected + '.jpg') throw Error();
  const response = await fetch(original, {signal, mode: 'same-origin', redirect: 'error'});
  if (!response.ok) throw Error();
  const blob = await response.blob();
  const photo = await readPhoto(new File([blob], original, {type: blob.type}));
  if (signal.aborted) URL.revokeObjectURL(photo.url);
  signal.throwIfAborted();
  urls.push(photo.url);
  const {width, height} = photo;
  if (photo.id !== photo_id || !validBox(pixels, {width, height, photo_id})) throw Error();
  // Use the actual archived crop edges. Rounding the relative box loses a pixel in V2.
  const [x, y, r, b] = pixels;
  return {photo, box: {left: x/width, top: y/height, right: r/width, bottom: b/height}};
}
