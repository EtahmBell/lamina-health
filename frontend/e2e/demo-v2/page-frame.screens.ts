/* One page frame for Home, Patients and Activity → ui-review/page-frame/<project>/. Synthetic only; not a gate.
 * Screenshots of Home (normal and busy day), Patients and Activity, plus the frame's measured sizes
 * (measure-<label>.json; PAGE_FRAME_LABEL=before|after, default "after"). At 1440 it also writes
 * home-vs-board-45.png: Home's busy day beside board 45 as the design canvas renders it (87%).
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-390 page-frame */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

const rows = (page: Page) => page.locator('.home-needs .home-rows > li.home-row:not([aria-hidden="true"])')

async function enterDemo(browser: Browser, day: 'normal' | 'busy', isMobile: boolean, viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })).newPage()
  await page.goto(day === 'busy' ? '/demo?home_day=busy' : '/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 })
  return page
}

/**
 * Board 45 on its own: the canvas runtime (support.js) isn't in the repo, so its template is filled here
 * from the board's own script (initial state: three rows shown, nothing done) and drawn at 87%, the
 * size the design canvas renders it at. The board's synthetic names only; nothing is sent anywhere.
 */
async function boardShot(browser: Browser, viewport: { width: number; height: number }): Promise<Buffer> {
  const file = path.join(ROOT_DIR, 'design_references', 'lamina_home_quiet_mockups', '45-home-busy-day.html')
  const html = readFileSync(file, 'utf8').replace(/<script src="\.\/support\.js"><\/script>/, '')
  // Drawn at 1/0.87 of the viewport and shown back at the viewport's width: the canvas's 87%.
  const page = await (await browser.newContext({ viewport: { width: Math.round(viewport.width / 0.87), height: Math.round(viewport.height / 0.87) } })).newPage()
  await page.setContent(html, { waitUntil: 'load', timeout: 20_000 }).catch(() => undefined)
  await page.evaluate(() => {
    class DCLogic { state: Record<string, unknown> = {}; setState() { /* static render */ } }
    const source = document.querySelector('script[type="text/x-dc"]')?.textContent ?? ''
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const Component = new Function('DCLogic', `${source}; return Component`)(DCLogic)
    const values = new Component().renderVals()
    type Scope = Record<string, unknown>
    const lookup = (key: string, scope: Scope) => key.split('.').reduce<unknown>((value, part) => (value == null ? undefined : (value as Scope)[part]), scope)
    const fill = (text: string, scope: Scope) => text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
      const value = lookup(key, scope)
      return value == null || typeof value === 'function' ? '' : String(value)
    })
    const keyOf = (attribute: string | null) => (attribute ?? '').replace(/[{}\s]/g, '')
    const unwrap = (node: Element) => { node.replaceWith(...Array.from(node.childNodes)) }
    const walk = (node: Node, scope: Scope) => {
      if (node.nodeType === Node.TEXT_NODE) { node.textContent = fill(node.textContent ?? '', scope); return }
      if (!(node instanceof Element)) return
      const tag = node.tagName.toLowerCase()
      if (tag === 'script' || tag === 'style') return
      if (tag === 'sc-for') {
        const list = (lookup(keyOf(node.getAttribute('list')), scope) as Scope[] | undefined) ?? []
        const as = node.getAttribute('as') ?? 'item'
        const copies = list.map((item) => {
          const copy = document.createElement('div')
          copy.innerHTML = node.innerHTML
          Array.from(copy.childNodes).forEach((child) => walk(child, { ...scope, [as]: item }))
          return Array.from(copy.childNodes)
        })
        node.replaceWith(...copies.flat())
        return
      }
      if (tag === 'sc-if') {
        if (!lookup(keyOf(node.getAttribute('value')), scope)) { node.remove(); return }
        Array.from(node.childNodes).forEach((child) => walk(child, scope))
        unwrap(node)
        return
      }
      for (const attribute of Array.from(node.attributes)) {
        if (!attribute.value.includes('{{')) continue
        if (attribute.name.startsWith('on')) node.removeAttribute(attribute.name)
        else node.setAttribute(attribute.name, fill(attribute.value, scope))
      }
      Array.from(node.childNodes).forEach((child) => walk(child, scope))
    }
    walk(document.body, values as Scope)
  })
  await page.waitForTimeout(1200)
  const shot = await page.screenshot()
  await page.context().close()
  return shot
}

/** The frame's sizes as rendered: the bar, the column, the title and the line under it, and the list rows. */
function measure(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element | null) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { x: Math.round(rect.x * 10) / 10, y: Math.round(rect.y * 10) / 10, w: Math.round(rect.width * 10) / 10, h: Math.round(rect.height * 10) / 10 }
    }
    const style = (element: Element | null, ...props: string[]) => {
      if (!element) return null
      const computed = getComputedStyle(element)
      return Object.fromEntries(props.map((prop) => [prop, computed.getPropertyValue(prop)]))
    }
    const q = (selector: string) => document.querySelector(selector)
    const bar = q('.calm-bar')
    const title = q('main h1')
    const sub = q('.home-watch, .calm-sub, .calm-narrative, .frame-sub')
    const main = q('main')
    const links = Array.from(document.querySelectorAll('.calm-nav .calm-nav-link'))
    const row = q('.home-row, .patients-row, .activity-log li')
    const later = Array.from(document.querySelectorAll('.home-row .home-button:not(.primary)')).map((element) => box(element)?.x)
    const primary = Array.from(document.querySelectorAll('.home-row .home-button.primary')).map((element) => box(element)?.w)
    return {
      bar: { box: box(bar), inner: box(q('.calm-bar-inner')), padding: style(q('.calm-bar-inner'), 'padding-top', 'padding-bottom') },
      wordmark: style(q('.calm-wordmark'), 'font-size', 'letter-spacing'), mark: box(q('.calm-brand .brand-symbol')),
      navLinks: { size: style(links[0] ?? null, 'font-size'), gap: links.length > 1 ? Math.round((box(links[1])!.x - box(links[0])!.x - box(links[0])!.w) * 10) / 10 : null },
      avatar: box(q('.calm-avatar-button')),
      column: { main: box(main), padding: style(main?.parentElement ?? null, 'padding-left', 'padding-right', 'padding-top', 'padding-bottom') },
      title: { box: box(title), navToTitle: bar && title ? Math.round((title.getBoundingClientRect().top - bar.getBoundingClientRect().bottom) * 10) / 10 : null,
        style: style(title, 'font-size', 'line-height', 'font-family') },
      sub: { box: box(sub), gap: sub && title ? Math.round((sub.getBoundingClientRect().top - title.getBoundingClientRect().bottom) * 10) / 10 : null, style: style(sub, 'font-size') },
      narrative: style(q('.home-narrative'), 'font-size', 'line-height', 'margin-top'),
      needs: { label: style(q('.home-label'), 'font-size', 'letter-spacing'), order: style(q('.home-order'), 'font-size'), gapAbove: style(q('.home-needs'), 'margin-top') },
      row: { box: box(row), padding: style(row, 'padding-top', 'padding-bottom', 'padding-left'), name: style(q('.home-row-link, .patients-name, .activity-what'), 'font-size'),
        reason: style(q('.home-row-reason, .patients-detail, .activity-when'), 'font-size', 'color') },
      button: { box: box(q('.home-row .home-button')), style: style(q('.home-row .home-button'), 'font-size', 'padding-top', 'padding-left', 'border-radius') },
      laterXs: [...new Set(later)], primaryWidths: [...new Set(primary)],
      away: style(q('.home-away'), 'font-size', 'margin-top'), footnote: style(q('.home-footnote'), 'font-size'),
      askbar: { box: box(q('.calm-askbar')), send: box(q('.calm-send')), input: style(q('.calm-askbar input'), 'font-size', 'font-family') },
    }
  })
}

test('page frame screens', async ({ browser }, info) => {
  test.setTimeout(6 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'page-frame', info.project.name)
  mkdirSync(dir, { recursive: true })
  const label = process.env.PAGE_FRAME_LABEL || 'after'
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const shot = async (page: Page, name: string, fullPage = true) => {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(900)
    if (fullPage) {
      const hidden = await page.evaluate(() => Math.max(0, ...Array.from(document.querySelectorAll('*'), (node) => node.scrollHeight - node.clientHeight)))
      await page.setViewportSize({ width: viewport.width, height: Math.min(viewport.height + hidden, 4000) })
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: path.join(dir, `${label === 'after' ? '' : `${label}-`}${name}.png`) })
    if (fullPage) await page.setViewportSize(viewport)
  }
  const go = async (page: Page, name: 'Home' | 'Patients' | 'Activity') => {
    await page.locator(isMobile ? '.calm-tabs' : '.calm-nav').getByRole('link', { name: new RegExp(`^${name}`) }).click()
    await expect(page.locator('main h1')).toBeVisible()
    await page.waitForTimeout(1200)
  }

  const measured: Record<string, unknown> = {}
  const normal = await enterDemo(browser, 'normal', isMobile, viewport)
  await normal.waitForTimeout(1200)
  measured.home = await measure(normal)
  await shot(normal, '01-home-normal', false)
  await shot(normal, '01-home-normal-full')
  await go(normal, 'Patients')
  await expect(normal.locator('.patients-row').first()).toBeVisible()
  measured.patients = await measure(normal)
  await shot(normal, '03-patients', false)
  await go(normal, 'Activity')
  await expect(normal.locator('.activity-log li').first()).toBeVisible()
  measured.activity = await measure(normal)
  await shot(normal, '04-activity', false)

  const busy = await enterDemo(browser, 'busy', isMobile, viewport)
  await busy.waitForTimeout(1200)
  measured.homeBusy = await measure(busy)
  await shot(busy, '02-home-busy', false)
  // Scrolled to the very end: the last item clears the ask bar.
  await busy.evaluate(() => { const scroller = document.querySelector('.calm-scroll'); if (scroller) scroller.scrollTop = scroller.scrollHeight })
  await shot(busy, '02b-home-busy-scrolled-end', false)
  writeFileSync(path.join(dir, `measure-${label}.json`), JSON.stringify(measured, null, 2))

  // Home's busy day beside board 45 at the same width (1440 each, the board drawn at the canvas's 87%).
  if (!isMobile && label === 'after') {
    await busy.evaluate(() => { const scroller = document.querySelector('.calm-scroll'); if (scroller) scroller.scrollTop = 0 })
    await busy.mouse.move(0, 0)
    await busy.waitForTimeout(400)
    const ours = await busy.screenshot()
    const board = await boardShot(browser, viewport)
    const pair = await (await browser.newContext({ viewport: { width: viewport.width * 2 + 24, height: viewport.height + 44 } })).newPage()
    const img = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`
    await pair.setContent(`<body style="margin:0;background:#d9d6cf;font:13px Inter,system-ui,sans-serif;color:#1c2430">
      <div style="display:flex;gap:24px"><figure style="margin:0"><figcaption style="padding:12px 16px">Lamina Home, busy day (1440 × 900, 100% zoom)</figcaption><img src="${img(ours)}" width="${viewport.width}" height="${viewport.height}"></figure>
      <figure style="margin:0"><figcaption style="padding:12px 16px">Board 45 as the design canvas renders it (87%)</figcaption><img src="${img(board)}" width="${viewport.width}" height="${viewport.height}"></figure></div></body>`)
    await pair.waitForTimeout(300)
    await pair.screenshot({ path: path.join(dir, 'home-vs-board-45.png') })
    await pair.context().close()
  }
})
