import { test, expect } from '@playwright/test'

test('UMD bundle exposes a working createClient', async ({ page }) => {
  await page.goto('/')
  const log = page.locator('#log')
  await expect(log).toContainText('All clients bundled correctly')

  const logContent = await log.textContent()
  expect(logContent).not.toContain('Error in UMD bundle test')
  expect(logContent).not.toContain('Global error')
  expect(logContent).not.toContain('Unhandled promise rejection')
})
