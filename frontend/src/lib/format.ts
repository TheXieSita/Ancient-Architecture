export const money = (v: number) => new Intl.NumberFormat('zh-CN').format(v);
export const yuan = (v: number) => '¥' + money(v);
export const pad2 = (n: number) => String(n).padStart(2, '0');
export const dateTime = (seconds: number) => new Date(seconds * 1000).toLocaleString('zh-CN');
export const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1) + ' MB';
