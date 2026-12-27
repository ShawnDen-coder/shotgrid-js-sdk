import { resolve } from 'node:path'
import { defineConfig } from '@rspress/core'
import { base, languages, localizedNav, localizedSidebar, repository } from './pages.mjs'

const names: Record<string, string> = { zh: '简体中文', en: 'English' }

export default defineConfig({
  root: '.generated',
  outDir: 'dist',
  base,
  siteOrigin: 'https://shawnden-coder.github.io',
  lang: 'zh',
  route: { localeRedirect: 'never' },
  globalStyles: resolve(import.meta.dirname, 'pele.css'),
  title: 'ShotGrid JS SDK',
  description: 'ShotGrid TypeScript SDK、命令行工具（CLI）与 Pi coding agent 插件文档。',
  locales: [
    { lang: 'zh', label: names.zh },
    {
      lang: 'en',
      label: names.en,
      description:
        'Documentation for the ShotGrid TypeScript SDK, CLI, and Pi coding agent plugin.',
    },
  ],
  themeConfig: {
    socialLinks: [{ icon: 'github', mode: 'link', content: repository }],
    enableContentAnimation: false,
    locales: languages.map((lang) => ({
      lang,
      label: names[lang],
      nav: localizedNav(lang),
      sidebar: {
        [lang === 'zh' ? '/' : '/en/']: localizedSidebar(lang),
      },
    })),
  },
})
