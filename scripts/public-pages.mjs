import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const escape = text => text.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)
// "<" is written as an escape so no text can close the script element early.
const structured = data => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`

function structuredData(route, meta, { siteOrigin, articles, questions, publicPages }) {
  const person = { '@type': 'Person', name: 'Nathan Mabasa', url: `${siteOrigin}/company` }
  const organization = { '@type': 'Organization', '@id': `${siteOrigin}/#organization`, name: 'Veycord', url: `${siteOrigin}/`, logo: `${siteOrigin}/icon-512.png`, founder: person, sameAs: ['https://github.com/NathanMabasa/veycord-sentinel'] }
  const publisher = { '@id': organization['@id'] }
  const name = title => title.replace(/ \| Veycord Sentinel$/, '')
  if (route === '/') return structured({ '@context': 'https://schema.org', '@graph': [
    organization,
    { '@type': 'WebSite', name: 'Veycord Sentinel', url: `${siteOrigin}/`, inLanguage: 'en-ZA', publisher },
    { '@type': 'SoftwareApplication', name: 'Veycord Sentinel', url: `${siteOrigin}/`, description: meta.description, applicationCategory: 'SecurityApplication', operatingSystem: 'Web', license: 'https://www.apache.org/licenses/LICENSE-2.0', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, author: person, publisher, sameAs: 'https://github.com/NathanMabasa/veycord-sentinel' },
  ] })
  const article = articles.find(item => route === `/blog/${item.slug}`)
  // The trail follows the address, and only names pages that exist.
  const parents = route.split('/').slice(1, -1).map((_, index, parts) => `/${parts.slice(0, index + 1).join('/')}`).filter(parent => publicPages[parent] && !publicPages[parent].canonical)
  const trail = { '@type': 'BreadcrumbList', itemListElement: ['/', ...parents, route].map((step, index) => ({ '@type': 'ListItem', position: index + 1, name: step === '/' ? 'Home' : name(publicPages[step].title), item: siteOrigin + step })) }
  const graph = [trail]
  if (article) graph.push(organization, { '@type': 'BlogPosting', headline: article.title, description: article.summary, datePublished: article.published, dateModified: article.updated ?? article.published, inLanguage: 'en-ZA', author: person, publisher, image: `${siteOrigin}/brand/veycord-share.png`, mainEntityOfPage: siteOrigin + route })
  if (route === '/product') graph.push({ '@type': 'FAQPage', mainEntity: questions.map(item => ({ '@type': 'Question', name: item.question, acceptedAnswer: { '@type': 'Answer', text: item.answer } })) })
  return structured({ '@context': 'https://schema.org', '@graph': graph })
}

/** Turns every public address into its own complete HTML file, so search engines and link previews see the real page. */
export async function writePublicPages(clientDirectory, manifest, define) {
  const outDir = path.resolve('build/public-prerender')
  await build({ configFile: false, envDir: false, publicDir: false, logLevel: 'warn', plugins: [react()], define, build: { ssr: 'src/prerender.tsx', outDir, emptyOutDir: true } })
  const site = await import(pathToFileURL(path.join(outDir, 'prerender.js')).href)
  const shell = await readFile(path.join(clientDirectory, 'index.html'), 'utf8')
  const application = Object.values(manifest).find(chunk => chunk.name === 'App' && chunk.isDynamicEntry)
  if (!application) throw new Error('The application chunk is missing from the build manifest')
  const styles = new Set()
  const seen = new Set()
  const visit = chunk => {
    if (seen.has(chunk)) return
    seen.add(chunk)
    chunk.imports?.forEach(name => visit(manifest[name]))
    chunk.css?.forEach(file => styles.add(file))
  }
  visit(application)
  const links = [...styles].filter(file => !shell.includes(file)).map(file => `<link rel="stylesheet" crossorigin href="/${file}" />`).join('') + `<link rel="modulepreload" crossorigin href="/${application.file}" />`

  const page = (route, meta, body) => {
    const address = site.siteOrigin + (meta.canonical ?? route)
    const head = [
      `<title>${escape(meta.title)}</title>`,
      `<meta name="description" content="${escape(meta.description)}" />`,
      ...(meta.hidden ? ['<meta name="robots" content="noindex" />'] : [
        `<link rel="canonical" href="${address}" />`,
        '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />',
        '<meta property="og:locale" content="en_ZA" />',
        `<meta property="og:type" content="${route.startsWith('/blog/') ? 'article' : 'website'}" />`,
        '<meta property="og:site_name" content="Veycord Sentinel" />',
        `<meta property="og:title" content="${escape(meta.title.replace(/ \| Veycord Sentinel$/, ''))}" />`,
        `<meta property="og:description" content="${escape(meta.description)}" />`,
        `<meta property="og:url" content="${address}" />`,
        `<meta property="og:image" content="${site.siteOrigin}/brand/veycord-share.png" />`,
        '<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" />',
        '<meta property="og:image:alt" content="Veycord Sentinel. Understand your web app’s security." />',
        '<meta name="twitter:card" content="summary_large_image" />',
        structuredData(route, meta, site),
      ]),
    ].join('')
    const html = shell.replace(/<title>[^<]*<\/title>/, '').replace(/<meta name="description"[^>]*>/, '').replace('</head>', () => `${head}${body ? links : ''}</head>`)
    if (!body) return html
    const filled = html.replace(/<div id="root">[\s\S]*?<\/noscript>/, () => `<div id="root" data-page>${body}</div>`)
    if (filled === html) throw new Error('The page shell no longer matches; update scripts/public-pages.mjs')
    return filled
  }
  const save = async (name, html) => {
    const file = path.join(clientDirectory, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, html)
  }
  for (const [route, meta] of Object.entries(site.publicPages)) {
    // Hidden pages load their own code on demand, so they keep the loading screen.
    const body = meta.hidden ? '' : site.render(route)
    if (body && !body.includes('<h1')) throw new Error(`${route} did not render a heading`)
    await save(route === '/' ? 'index.html' : `${route.slice(1)}.html`, page(route, meta, body))
  }
  await save('404.html', page('/404', site.notFoundMeta, site.render('/404')))
  const listed = Object.entries(site.publicPages).filter(([, meta]) => !meta.hidden && !meta.canonical).map(([route]) => route)
  const published = Object.fromEntries(site.articles.map(article => [`/blog/${article.slug}`, article.published]))
  const entries = listed.map(route => `  <url><loc>${site.siteOrigin}${route}</loc>${published[route] ? `<lastmod>${published[route]}</lastmod>` : ''}</url>`)
  await save('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`)
  // A short plain-text guide for AI assistants, made from the same titles, descriptions and answers as the pages.
  const line = route => `- [${site.publicPages[route].title.replace(/ \| Veycord Sentinel$/, '')}](${site.siteOrigin}${route}): ${site.publicPages[route].description}`
  await save('llms.txt', [
    '# Veycord Sentinel', '', `> ${site.questions[0].answer}`, '',
    'Built in South Africa by Nathan Mabasa. Source code: https://github.com/NathanMabasa/veycord-sentinel (Apache-2.0).', '',
    '## Questions', '', ...site.questions.slice(1).flatMap(item => [`### ${item.question}`, '', item.answer, '']),
    '## Pages', '', ...listed.filter(route => !route.startsWith('/blog/')).map(line), '',
    '## Articles', '', ...listed.filter(route => route.startsWith('/blog/')).map(line), '',
  ].join('\n'))
  await rm(outDir, { recursive: true, force: true })
  return { sitemap: `${site.siteOrigin}/sitemap.xml` }
}
