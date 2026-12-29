import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

const repo = 'apheresis'
const site = 'https://dass-blood.github.io'
const base = '/' + repo + '/'
const group = (label, ...slugs) => ({ label, items: slugs.map((slug) => ({ slug })) })

export default defineConfig({
  site,
  base,
  publicDir: '../assets',
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: repo,
      favicon: '/icon.png',
      logo: { src: '../assets/icon.png', alt: '' },
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: site + base + 'social-preview.png' } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: site + base + 'banner.png' } },
      ],
      customCss: ['./src/theme.css'],
      components: {
        Hero: './src/components/Home.astro',
        Footer: './src/components/Footer.astro',
      },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/dass-blood/' + repo }],
      sidebar: [
        group('Get started', 'overview', 'installation', 'quickstart'),
        group('Concepts', 'concepts/bindings', 'concepts/componentization'),
        group('Guides', 'guides/hosts', 'guides/runtimes', 'guides/guests', 'guides/troubleshooting'),
        group('Reference', 'reference/cli', 'reference/types', 'reference/files'),
        group(
          'Compatibility',
          'compatibility/platforms',
          'compatibility/versions',
          'compatibility/limitations',
        ),
        group(
          'Development',
          'development/architecture',
          'development/tests',
          'development/contributing',
          'development/security',
        ),
      ],
    }),
  ],
})
