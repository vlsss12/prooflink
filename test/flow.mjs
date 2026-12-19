import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { makeServer } from '../server.mjs'
import assert from 'node:assert/strict'
const server = await makeServer()
await new Promise((ok, err) => server.once('error', err).listen(0, '127.0.0.1', ok))
const url = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
try {
  for (const [width, height] of [
    [1440, 960],
    [1024, 920],
    [390, 844],
    [320, 720],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    await page.route('**/*', (route) =>
      route
        .request()
        .url()
        .startsWith(url + '/')
        ? route.continue()
        : (errors.push('Unexpected external connection'), route.abort()),
    )
    page.setDefaultTimeout(3000)
    const act = (a) => page.locator('[data-act="' + a + '"]').click()
    const see = (text) => page.getByText(text, { exact: false }).first().waitFor()
    const fits = async () =>
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Overflow at ' + width,
      )
    await page.goto(url)
    await see('Create a proof request')
    assert.equal(await page.locator('#expiry').inputValue(), '14')
    await see('Expires in 14 days')
    await page.evaluate(() => document.fonts.ready)
    assert.equal(
      await page
        .locator('[data-act="create"]')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(254, 89, 29)',
    )
    assert.equal(
      await page.locator('nav a[aria-current]').evaluate((el) => getComputedStyle(el).color),
      'rgb(254, 89, 29)',
    )
    await page.screenshot({ path: 'test/' + width + '.png', fullPage: true })
    await fits()
    await act('source-1')
    await act('choose-1-okx')
    await see('30-day spot volume · Preview')
    await act('templates')
    const download = page.waitForEvent('download')
    await act('exportTemplate')
    const draft = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
    assert.equal(draft.draft.days, 14)
    assert.deepEqual(Object.keys(draft.draft).sort(), ['days', 'name', 'required', 'rules'])
    const file = page.locator('#draft-file')
    await file.setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    })
    await see('Choose a valid ProofLink draft')
    draft.draft.name = 'Saved request'
    await file.setInputFiles({
      name: 'saved.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(draft)),
    })
    await see('Saved request')
    await act('templates')
    await act('preset-3')
    await see('Meet at least 2 of 4')
    await act('remove-3')
    await act('add')
    await act('choose-3-bitget')
    await page.locator('#required').selectOption('4')
    await see('Meet all 4')
    await page.locator('#title').fill('<b>Access</b>')
    await page.locator('[data-value="0"]').fill('9700')
    await see('> $9,700')
    await act('preview')
    await see('Recipient preview')
    await fits()
    await act('dismiss')
    await act('create')
    await see('Request link created')
    await page.waitForFunction(
      () =>
        document.querySelector('#qr')?.width >= 180 && document.querySelector('#qr').width < 200,
    )
    const link = await page.locator('#url').inputValue()
    await page.getByText('Open request', { exact: true }).click()
    await see('Preview only · OKX')
    await see('Check a receipt')
    assert.equal(await page.locator('#toast').textContent(), '')
    const apiCalls = []
    page.on('request', (req) => {
      if (req.url().startsWith(url + '/api/')) apiCalls.push(req.method())
    })
    await page.locator('#proof').setInputFiles({
      name: 'standalone.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    })
    await see('A standalone signature cannot confirm this request')
    assert.equal(await page.locator('.passed').count(), 0)
    assert.deepEqual(apiCalls, [])
    await page.screenshot({ path: 'test/receipt-' + width + '.png', fullPage: true })
    await fits()
    assert.equal(await page.locator('h2 b').count(), 0)
    await page.getByText('My requests').click()
    await act('close-0')
    await act('confirm-0')
    await see('Closed ·')
    await page.goto(link)
    await see('This request has closed.')
    await page.getByText('Verify proof', { exact: true }).click()
    await see('What gets checked')
    apiCalls.length = 0
    await page.screenshot({ path: 'test/verifier-' + width + '.png', fullPage: true })
    const sdkDownload = page.waitForResponse((r) => /\/dist-[A-Z0-9]+\.js$/.test(r.url()))
    await page.locator('#proof').setInputFiles({
      name: 'invalid.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    })
    await see('Cannot verify.')
    const sdkUrl = (await sdkDownload).url()
    await page.locator('#proof').setInputFiles({
      name: 'large.json',
      mimeType: 'application/json',
      buffer: Buffer.alloc(262145),
    })
    await see('Choose a nonempty JSON file')
    assert.equal(await page.locator('.passed,.signature-only').count(), 0)
    assert.deepEqual(apiCalls, [])
    assert.equal(
      await page.evaluate(async (url) => {
        const { PrimusZKTLS } = await import(url)
        return typeof new PrimusZKTLS().verifyAttestation
      }, sdkUrl),
      'function',
    )
    await fits()
    await page.reload()
    await see('What gets checked')
    await fits()
    assert.deepEqual(apiCalls, [])
    assert.deepEqual(errors, [])
    console.log(
      'PASS: ' +
        width +
        'px, theme, templates, SDK, controls, preview, QR, receipt guard, close, invalid import, offline',
    )
    await page.close()
  }
} finally {
  await browser.close()
  server.close()
}
