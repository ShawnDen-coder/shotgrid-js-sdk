import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const PACKAGE_NAMES = {
  sdk: 'shotgrid-js-sdk',
  cli: 'shotgrid-cli',
  'pi-shotgrid': 'pi-shotgrid-guard',
}

export function releaseTarget(tag, read = (path) => readFileSync(path, 'utf8')) {
  const match = /^(sdk|cli|pi-shotgrid)-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag)
  assert(match, 'Expected sdk-X.Y.Z, cli-X.Y.Z or pi-shotgrid-X.Y.Z')
  const [, member, version] = match
  assert.notEqual(version, '0.0.0', 'Unreleased placeholder')
  const dir = `packages/${member}`
  const pkg = JSON.parse(read(`${dir}/package.json`))
  assert.equal(pkg.name, PACKAGE_NAMES[member], 'Unexpected package name')
  assert(!pkg.private, 'Cannot publish a private package')
  assert.equal(pkg.version, version, 'Tag and package version differ')
  // Cocogitto separates package releases with this Markdown divider.
  const notes = read(`${dir}/CHANGELOG.md`)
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
