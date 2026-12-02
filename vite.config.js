import { defineConfig } from 'vite'
import { resolve } from 'path'
import { readFileSync } from 'fs'

const headPath = resolve(__dirname, 'site/src/partials/head.html')
const headerPath = resolve(__dirname, 'site/src/partials/header.html')
const footerPath = resolve(__dirname, 'site/src/partials/footer.html')
const versionPath = resolve(__dirname, 'site/public/js/site_version.json')

function loadSiteVersion() {
  try {
    const data = JSON.parse(readFileSync(versionPath, 'utf-8'))
    const v = data?.version ? String(data.version).trim() : ''
    return v || '1.0.0'
  } catch {
    return '1.0.0'
  }
}

const COPYRIGHT_START_YEAR = 2025

function formatCopyrightYears(now = new Date()) {
  const end = now.getFullYear()
  return end > COPYRIGHT_START_YEAR
    ? `${COPYRIGHT_START_YEAR}\u2013${end}`
    : String(COPYRIGHT_START_YEAR)
}

/** Fill version + copyright year placeholders in HTML. */
function injectSiteMeta(html, version) {
  const years = formatCopyrightYears()
  return html
    .replace(
      /(<[^>]*\bdata-site-years\b[^>]*>)([^<]*)(<\/[^>]*>)/g,
      `$1${years}$3`
    )
    .replace(
      /(<[^>]*\bdata-site-version-plain\b[^>]*>)([^<]*)(<\/[^>]*>)/g,
      `$1${version}$3`
    )
    .replace(
      /(<[^>]*\bdata-site-version\b(?!-plain)[^>]*>)([^<]*)(<\/[^>]*>)/g,
      `$1v${version}$3`
    )
}

export default defineConfig({
  root: 'site',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    hmr: {
      host: '127.0.0.1',
    },
    watch: {
      // Script-generated assets should not trigger reload/restart storms.
      ignored: ['**/images/**', '**/*.py', '**/BH_Catalog.snapshot.json'],
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index:      resolve(__dirname, 'site/index.html'),
        contact:    resolve(__dirname, 'site/html/contact.html'),
        references: resolve(__dirname, 'site/html/references.html'),
        updates:    resolve(__dirname, 'site/html/updates.html'),
      }
    }
  },
  plugins: [
    {
      name: 'catnoir:html-partials',
      transformIndexHtml(html) {
        const sharedHead = readFileSync(headPath, 'utf-8')
        const header = readFileSync(headerPath, 'utf-8')
        const footer = readFileSync(footerPath, 'utf-8')
        const version = loadSiteVersion()
        const assembled = html
          .replace('<!-- @shared-head -->', sharedHead)
          .replace('<!-- @catnoir-header -->', header)
          .replace('<!-- @catnoir-footer -->', footer)
        return injectSiteMeta(assembled, version)
      }
    }
  ]
})
