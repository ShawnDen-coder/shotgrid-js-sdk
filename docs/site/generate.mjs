import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { languages, localizedPages, repository } from './pages.mjs'

const root = resolve(import.meta.dirname, '../..')
const content = resolve(import.meta.dirname, '.generated')
const pageRoutes = new Map(
  languages.flatMap((language) =>
    localizedPages(language).map(({ source, route }) => [source, route]),
  ),
)

async function rewriteLink(href, source) {
  const repositoryFile = `${repository}/blob/master/`
  if (href.startsWith(repositoryFile)) {
    const [file, anchor] = href.slice(repositoryFile.length).split('#', 2)
    const route = pageRoutes.get(file)
    return route ? route + (anchor ? `#${anchor}` : '') : href
  }
  if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(href)) return href
  const [file, anchor] = href.split('#', 2)
  const target = resolve(root, dirname(source), decodeURIComponent(file))
  const path = relative(root, target).replaceAll('\\', '/')
  if (path === '..' || path.startsWith('../') || isAbsolute(path)) {
    throw new Error(`Link escapes the repository: ${source}: ${href}`)
  }
  const suffix = anchor ? `#${anchor}` : ''
  const route = pageRoutes.get(path)
  if (route) return route + suffix
  const kind = (await stat(target)).isDirectory() ? 'tree' : 'blob'
  return `${repository}/${kind}/master/${path.split('/').map(encodeURIComponent).join('/')}${suffix}`
}

async function transformMarkdown(markdown, source) {
  const lines = markdown.split(/\r?\n/)
  let fence
  for (const [index, line] of lines.entries()) {
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (delimiter) {
      if (!fence) fence = delimiter
      else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = undefined
      continue
    }
    if (fence) continue
    // The site shell supplies language navigation; the online link is useful only on GitHub.
    if (/^\[(?:English|Read online|在线文档)\]\(/.test(line)) {
      lines[index] = ''
      continue
    }
    const matches = [...line.matchAll(/\]\(([^\s)]+)\)/g)]
    let rewritten = line
    for (const match of matches.reverse()) {
      const href = await rewriteLink(match[1], source)
      rewritten =
        rewritten.slice(0, match.index) +
        `](${href})` +
        rewritten.slice(match.index + match[0].length)
    }
    lines[index] = rewritten
  }
  return lines.join('\n')
}

await rm(content, { recursive: true, force: true })
for (const [source, route] of pageRoutes) {
  const markdown = await readFile(resolve(root, source), 'utf8')
  const directory = resolve(content, route.startsWith('/en/') ? route.slice(1) : `zh${route}`)
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'index.md'), await transformMarkdown(markdown, source))
}
console.log(`Generated ${pageRoutes.size} documentation pages.`)
