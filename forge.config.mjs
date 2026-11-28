import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const resources = process.env.LOCAL_MINDMAP_PACKAGE_RESOURCES
const { productName } = createRequire(import.meta.url)('./package.json')
const documentIcon = 'sizhi-smm-file.icns'
const rendererAssets = ['/public', '/public/sizhi-icon.svg', '/public/sizhi-icon.png', '/public/sizhi-wordmark.svg', '/public/sizhi-smm-file.svg']

export default {
  outDir: process.env.LOCAL_MINDMAP_PACKAGE_OUT_DIR || 'build/desktop',
  hooks: {
    prePackage() {
      if (!resources) throw new Error('请运行 npm run package:mac 以准备应用资源。')
    }
  },
  packagerConfig: {
    name: productName,
    icon: fileURLToPath(new URL('./desktop/app-icon.icns', import.meta.url)),
    appBundleId: 'com.localmindmap.desktop',
    asar: true,
    prune: false,
    ignore: file => !['', '/package.json', '/desktop', ...rendererAssets].includes(file) && !file.startsWith('/desktop/'),
    extraResource: resources && [
      join(resources, 'runtime'),
      join(resources, 'local-mindmap'),
      join(resources, 'document-icon.node'),
      fileURLToPath(new URL(`./design/${documentIcon}`, import.meta.url))
    ],
    afterCopyExtraResources: [async ({ buildPath }) => {
      const licenseDirectory = join(buildPath, `${productName}.app`, 'Contents', 'Resources', 'third-party-licenses')
      await mkdir(licenseDirectory)
      await Promise.all([
        copyFile(join(buildPath, 'LICENSE'), join(licenseDirectory, 'Electron-LICENSE.txt')),
        copyFile(join(buildPath, 'LICENSES.chromium.html'), join(licenseDirectory, 'Chromium-LICENSES.html'))
      ])
    }],
    extendInfo: {
      CFBundleDevelopmentRegion: 'zh-CN',
      CFBundleLocalizations: ['zh-CN'],
      LSMinimumSystemVersion: '13.5',
      CFBundleDocumentTypes: [{
        CFBundleTypeName: 'SimpleMindMap 导图',
        CFBundleTypeRole: 'Editor',
        CFBundleTypeExtensions: ['smm'],
        CFBundleTypeIconFile: documentIcon,
        LSHandlerRank: 'Alternate'
      }],
      NSHighResolutionCapable: true
    },
    osxSign: {
      identity: '-',
      identityValidation: false,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      optionsForFile: file => file.endsWith(`${sep}Resources${sep}runtime${sep}bin${sep}node`)
        ? { hardenedRuntime: false, entitlements: [] }
        : { entitlements: ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.disable-library-validation'] }
    }
  }
}
