import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { readCogPackages } from './workspace-packages.mjs'

export function releaseTarget(tag, read = (path) => readFileSync(path, 'utf8')) {
  const match = /^([a-z0-9-]+)-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag)
  assert(match, 'Expected <member>-X.Y.Z')
  const [, member, version] = match
  assert.notEqual(version, '0.0.0', 'Unreleased placeholder')

  const registered = readCogPackages().find((entry) => entry.member === member)
  assert(registered, `Unknown release package member: ${member}`)

  const dir = registered.path
  const pkg = JSON.parse(read(`${dir}/package.json`))
  const actualManifest = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
  assert.equal(pkg.name, actualManifest.name, 'Unexpected package name')
  assert(!pkg.private, 'Cannot publish a private package')
  assert.equal(pkg.version, version, 'Tag and package version differ')
  // Cocogitto separates package releases with this Markdown divider.
  const notes = read(registered.changelogPath)
    .split(/^- - -\r?$/m)[1]
    ?.trim()
  assert(notes?.startsWith(`## ${tag} - `), 'Expected this tag at the top of the package changelog')
  return { member, name: pkg.name, notes }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { member, name, notes } = releaseTarget(process.argv[2])
  writeFileSync(process.argv[3], `${notes}\n`)
  console.log(`member=${member}\nname=${name}`)
}
