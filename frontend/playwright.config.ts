import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./tests', timeout:45000,
  use:{
    baseURL:process.env.BASE_URL||'http://127.0.0.1:8000',
    headless:true, channel:process.env.GUJIAN_BROWSER === 'headless-shell' ? undefined : 'msedge',
    viewport:{width:1440,height:1050},
  },
  reporter:'list',outputDir:process.env.GUJIAN_TEST_OUTPUT || '../work/playwright-results',
});
