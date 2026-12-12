import {defineConfig} from "@playwright/test";

export default defineConfig({
  testDir:"./tests",
  fullyParallel:false,
  workers:1,
  reporter:"list",
  use:{
    baseURL:process.env.MOVEKOCHI_TEST_URL??"http://127.0.0.1:3000",
    browserName:"chromium",
    launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]},
    trace:"retain-on-failure",
    screenshot:"only-on-failure",
  },
});
