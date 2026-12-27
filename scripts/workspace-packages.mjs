import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const SECTION_RE = /^\[monorepo\.packages\.([a-z0-9-]+)\]\s*$/
const KV_RE = /^([a-z_]+)\s*=\s*"([^"]+)"\s*$/

/**
 * Parses `[monorepo.packages.<member>]` entries from `cog.toml`.
 * `cog.toml` is the single source of truth for workspace release members.
 */
export function readCogPackages(read = (path) => readFileSync(path, 'utf8')) {
  const text = read('cog.toml')
  const packages = []
  let current = null

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    const section = SECTION_RE.exec(line)
    if (section) {
      current = { member: section[1] }
      packages.push(current)
      continue
    }
    if (line.startsWith('[')) {
      current = null
      continue
    }
    if (!current) continue

    const kv = KV_RE.exec(line)
    if (kv) current[kv[1]] = kv[2]
  }

  return packages.map(({ member, path, changelog_path: changelogPath }) => ({
    member,
    path: path ?? `packages/${member}`,
    changelogPath: changelogPath ?? `packages/${member}/CHANGELOG.md`,
  }))
}

export function listWorkspacePackages(repoRoot = process.cwd()) {
  const read = (rel) => readFileSync(resolve(repoRoot, rel), 'utf8')
  return readCogPackages(read).map((entry) => {
    const manifest = JSON.parse(read(`${entry.path}/package.json`))
    return {
      ...entry,
      name: manifest.name,
      version: manifest.version,
      private: Boolean(manifest.private),
    }
  })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = process.argv[2]
  const packages = listWorkspacePackages()
  if (flag === '--ci-matrix') {
    console.log(JSON.stringify(['quality', ...packages.map((p) => p.name)]))
  } else if (flag === '--members') {
    console.log(packages.map((p) => p.member).join(' '))
  } else {
    console.log(JSON.stringify(packages, null, 2))
  }
}
