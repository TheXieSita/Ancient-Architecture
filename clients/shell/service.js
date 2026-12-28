// Apply the same root-only policy to deployment entries and user input. A path
// must not silently turn into permission for the entire origin.
function rootOrigin(raw) {
  if (typeof raw !== 'string' || !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(raw.trim())) return '';
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' && url.pathname === '/' && !url.username && !url.password
      ? url.origin : '';
  } catch { return ''; }
}

export function serviceOrigins({productionUrl, trustedOrigins}) {
  const entries = [productionUrl, ...(Array.isArray(trustedOrigins) ? trustedOrigins : [])];
  return new Set(entries.map(rootOrigin).filter(Boolean));
}

export function serviceAddress(raw, trusted) {
  const origin = rootOrigin(raw);
  if (!origin || !trusted.has(origin)) throw Error('请使用预先授权的 HTTPS 服务根地址。');
  return origin;
}

export function checkService({status, data}) {
  if (status !== 200 || data?.app !== 'gujian-workbench' || data.client_protocol !== 1)
    throw Error('服务版本不匹配，请检查地址或联系部署人员。');
  if (data.mobile_embed !== true)
    throw Error('服务未开放手机端嵌入，请联系部署人员核对版本和 GUJIAN_MOBILE_EMBED 设置。');
}

export function exportName(raw) {
  if (typeof raw !== 'string') return '';
  const name = raw.replace(/[^\p{L}\p{N}._-]/gu, '_');
  return /^[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,94}\.(json|png|jpe?g|webp|glb|blend|md|pdf|txt|zip)$/iu.test(name)
    ? name : '';
}
