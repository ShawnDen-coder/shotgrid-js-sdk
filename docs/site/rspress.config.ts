import { defineConfig } from '@rspress/core'
import { base, languages, localizedPages, repository } from './pages.mjs'

const names: Record<string, string> = { zh: '简体中文', en: 'English' }

export default defineConfig({
  root: '.generated',
  outDir: 'dist',
  base,
  siteOrigin: 'https://shawnden-coder.github.io',
  lang: 'zh',
  route: { localeRedirect: 'never' },
  title: 'ShotGrid JS SDK',
  description: 'ShotGrid TypeScript SDK 与离线命令行工具。',
  locales: [
    { lang: 'zh', label: names.zh },
    { lang: 'en', label: names.en, description: 'ShotGrid TypeScript SDK and offline CLI.' },
  ],
  themeConfig: {
    socialLinks: [{ icon: 'github', mode: 'link', content: repository }],
    enableContentAnimation: false,
    locales: languages.map((lang) => ({
      lang,
      label: names[lang],
      sidebar: {
        [lang === 'zh' ? '/' : '/en/']: localizedPages(lang).map(({ route, label }) => ({
          text: label,
          link: route,
        })),
      },
    })),
  },
})
