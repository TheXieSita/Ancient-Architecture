import type {Item, Source, Version} from './FollowupPanel';

type ImageSet = Pick<Version, 'version' | 'images'>;

/** Resolve a whole opinion within its originating version. Never mix parts of different reviews. */
export function itemEvidence(item: Item, current: ImageSet, history: ImageSet[]): Source[] {
  const origin = item.carried_forward
    ? history.find(v => v.version === item.source_version && v.version < current.version)
    : current;
  if (!origin) return [];
  const {images, version} = origin;
  // V1 has the initial crop. Later reviews compare two crops, even for a correction on the same photo.
  if (!Array.isArray(images) || images.length !== (version === 1 ? 1 : 2)) return [];
  if (!images.every(image => typeof image?.photo_id === 'string' && image.photo_id &&
      typeof image.crop === 'string' && image.crop && Array.isArray(image.pixels) && image.pixels.length === 4)) return [];
  // The initial observation and older records only identify a version.
  const refs = item.evidence_sources === undefined ? images : item.evidence_sources;
  if (!Array.isArray(refs) || refs.length !== images.length) return [];
  const matched = new Set<Source>();
  for (const ref of refs) {
    if (!Array.isArray(ref?.pixels) || ref.pixels.length !== 4) return [];
    const source = images.find(image =>
      image.photo_id === ref.photo_id && image.crop === ref.crop &&
      image.pixels.every((value, i) => value === ref.pixels[i]));
    if (!source || matched.has(source)) return [];
    matched.add(source);
  }
  // The case viewer and field sheet use submission order to distinguish original and follow-up.
  return images;
}
