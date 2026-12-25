export const repository = 'https://github.com/ShawnDen-coder/shotgrid-js-sdk'
export const base = '/shotgrid-js-sdk/'
export const languages = ['zh', 'en']

const pages = [
  ['/', 'README.md', '项目首页', 'Overview'],
  ['/sdk/usage/', 'packages/sdk/docs/usage.md', 'SDK 用法', 'SDK usage'],
  [
    '/sdk/client-lifecycle/',
    'packages/sdk/docs/client-lifecycle.md',
    '客户端生命周期',
    'Client lifecycle',
  ],
  ['/sdk/fullstack/', 'packages/sdk/docs/fullstack.md', '全栈集成', 'Full-stack integration'],
  [
    '/sdk/python-compatibility/',
    'packages/sdk/docs/python-compatibility.md',
    'Python 兼容性',
    'Python compatibility',
  ],
  ['/sdk/dependencies/', 'packages/sdk/docs/dependencies.md', '运行时依赖', 'Runtime dependencies'],
  ['/sdk/architecture/', 'packages/sdk/docs/architecture.md', 'SDK 架构', 'SDK architecture'],
  ['/cli/', 'packages/cli/README.md', 'CLI 安装与使用', 'CLI installation and usage'],
  ['/cli/skill/', 'docs/cli/install-skill.md', '安装 CLI skill', 'Install the CLI skill'],
  ['/cli/design/', 'docs/cli/brief.md', 'CLI 设计与实施阶段', 'CLI design and phases'],
  ['/contributing/', 'CONTRIBUTING.md', '参与贡献', 'Contributing'],
]

export function localizedPages(language) {
  return pages.map(([route, source, chinese, english]) => ({
    route: language === 'en' ? `/en${route}` : route,
    source: language === 'en' ? source : source.replace(/\.md$/, '.zh-CN.md'),
    label: language === 'en' ? english : chinese,
  }))
}
