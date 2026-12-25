import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { base, languages, localizedPages } from './pages.mjs'

const output = join(import.meta.dirname, 'dist')
for (const language of languages) {
  for (const { route } of localizedPages(language)) {
    assert.ok(existsSync(join(output, route.slice(1), 'index.html')), `Missing page: ${route}`)
  }
}

let checked = 0
for (const file of readdirSync(output, { recursive: true }).filter((name) =>
  name.endsWith('.html'),
)) {
  const source = readFileSync(join(output, file), 'utf8')
  const page = new URL(base + file.replaceAll('\\', '/'), 'https://docs.invalid')
  for (const [, href] of source.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue
    const target = new URL(href.replaceAll('&amp;', '&'), page)
    assert.ok(target.pathname.startsWith(base), `${file}: link escaped deployment base: ${href}`)
    let path = join(output, decodeURIComponent(target.pathname.slice(base.length)))
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html')
    assert.ok(existsSync(path), `${file}: broken static link: ${href}`)
    checked++
  }
}
assert.ok(checked > 0, 'Expected local links and assets in the rendered site.')
console.log(`Checked ${checked} static links and assets under ${base}.`)
