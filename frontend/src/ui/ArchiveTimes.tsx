import {dateTime} from '../lib/format';

export type ArchiveDates = {
  photo_registered_at?: number | null;
  region_saved_at?: number | null;
};

function recorded(seconds?: number | null) {
  if (seconds == null) return '未存档';
  return <time dateTime={new Date(seconds * 1000).toISOString()}>{dateTime(seconds)}</time>;
}

export function ArchiveTimes({photo_registered_at, region_saved_at}: ArchiveDates) {
  return <span className="muted">
    <span>原图首次登记　{recorded(photo_registered_at)}</span><br/>
    <span>选区首次保存　{recorded(region_saved_at)}</span><br/>
    归档时间按本地时区显示，不代表拍摄时间。
  </span>;
}
