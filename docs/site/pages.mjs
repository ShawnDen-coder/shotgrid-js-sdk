export const repository = 'https://github.com/ShawnDen-coder/shotgrid-js-sdk'
export const base = '/shotgrid-js-sdk/'
export const languages = ['zh', 'en']

const groups = [
  {
    zh: '开始使用',
    en: 'Getting Started',
    pages: [['/', 'README.md', '项目总览', 'Overview']],
  },
  {
    zh: 'TypeScript SDK',
    en: 'TypeScript SDK',
    pages: [
      ['/sdk/', 'packages/sdk/README.md', '快速开始', 'Quick Start'],
      ['/sdk/usage/', 'packages/sdk/docs/usage.md', '使用与认证', 'Usage & Auth'],
      [
        '/sdk/client-lifecycle/',
        'packages/sdk/docs/client-lifecycle.md',
        '客户端生命周期',
        'Client Lifecycle',
      ],
      ['/sdk/fullstack/', 'packages/sdk/docs/fullstack.md', '全栈集成', 'Full-Stack Integration'],
      [
        '/sdk/python-compatibility/',
        'packages/sdk/docs/python-compatibility.md',
        'Python 兼容性',
        'Python Compatibility',
      ],
      [
        '/sdk/dependencies/',
        'packages/sdk/docs/dependencies.md',
        '运行时依赖',
        'Runtime Dependencies',
      ],
      [
        '/sdk/architecture/',
        'packages/sdk/docs/architecture.md',
        '模块架构',
        'Module Architecture',
      ],
    ],
  },
  {
    zh: '命令行工具 (CLI)',
    en: 'CLI (shotgrid-cli)',
    pages: [
      ['/cli/', 'packages/cli/README.md', '快速开始', 'Quick Start'],
      ['/cli/skill/', 'docs/cli/install-skill.md', '安装 Agent Skill', 'Install Agent Skill'],
    ],
  },
  {
    zh: 'Pi 插件',
    en: 'Pi Plugin',
    pages: [['/pi/', 'packages/pi-shotgrid/README.md', '快速开始', 'Quick Start']],
  },
  {
    zh: '开发与设计',
    en: 'Development & Design',
    pages: [
      ['/contributing/', 'CONTRIBUTING.md', '参与贡献', 'Contributing'],
      ['/verification/', 'verification/README.md', '验证与形式化模型', 'Verification & Models'],
      ['/cli/design/', 'docs/cli/brief.md', 'CLI 架构设计', 'CLI Design Brief'],
    ],
  },
]

function localizeRoute(language, route) {
  return language === 'en' ? `/en${route}` : route
}

function localizeSource(language, source) {
  return language === 'en' ? source : source.replace(/\.md$/, '.zh-CN.md')
}

export function localizedPages(language) {
  return groups.flatMap((group) =>
    group.pages.map(([route, source, chinese, english]) => ({
      route: localizeRoute(language, route),
      source: localizeSource(language, source),
      label: language === 'en' ? english : chinese,
    })),
  )
}

export function localizedSidebar(language) {
  return groups.map((group) => ({
    text: language === 'en' ? group.en : group.zh,
    items: group.pages.map(([route, , chinese, english]) => ({
      text: language === 'en' ? english : chinese,
      link: localizeRoute(language, route),
    })),
  }))
}

export function localizedNav(language) {
  const items = [
    ['SDK', 'SDK', '/sdk/'],
    ['CLI', 'CLI', '/cli/'],
    ['Pi 插件', 'Pi Plugin', '/pi/'],
    ['参与贡献', 'Contributing', '/contributing/'],
  ]
  return items.map(([zh, en, route]) => ({
    text: language === 'en' ? en : zh,
    link: localizeRoute(language, route),
  }))
}
