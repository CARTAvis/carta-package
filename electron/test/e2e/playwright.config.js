const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: '.',
  // Each test starts the real app, and its windows take the focus from each other.
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
});
