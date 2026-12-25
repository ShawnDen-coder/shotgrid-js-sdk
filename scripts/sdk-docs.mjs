// SDK prepack runs in packages/sdk. Keep the existing package paths for shared files.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

mkdirSync('scripts', { recursive: true })
copyFileSync('../../scripts/install-hooks.mjs', 'scripts/install-hooks.mjs')
for (const suffix of ['.md', '.zh-CN.md']) {
  for (const file of ['README', 'CONTRIBUTING']) {
    const text = readFileSync(`../../${file}${suffix}`, 'utf8')
    writeFileSync(
      file + suffix,
      text.replaceAll('](packages/sdk/', '](').replaceAll('](docs/cli/', '](docs/'),
    )
  }
  const brief = readFileSync(`../../docs/cli/brief${suffix}`, 'utf8')
  writeFileSync(
    `docs/brief${suffix}`,
    brief
      .replaceAll('](../../packages/cli/README', '](../README')
      .replaceAll('](../../packages/sdk/docs/', '](')
      .replaceAll(
        '](../../packages/sdk/src/',
        '](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/packages/sdk/src/',
      ),
  )
}
