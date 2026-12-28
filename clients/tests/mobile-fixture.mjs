// This module is only substituted by the offline mobile test.
export default {productionUrl:'https://DEMO.invalid:443/', trustedOrigins:[]};
export const Capacitor = {isNativePlatform:() => true};
export const CapacitorHttp = {
  async get({url}) {
    const response = await fetch(url, {redirect:'error'});
    return {status:response.status, data:await response.json()};
  }
};
export const App = {addListener() {}};
export const Directory = {Cache:'cache'};
export const Filesystem = {
  async writeFile({path, data}) {
    document.body.dataset.saved = atob(data);
    return {uri:path};
  },
  async deleteFile() { document.body.dataset.cleaned = 'yes'; }
};
export const Share = {
  async share({title}) { document.body.dataset.shared = title; }
};
