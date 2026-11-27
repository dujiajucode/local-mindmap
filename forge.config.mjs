import { copyFile, mkdir } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import preview from './desktop/preview.cjs'

const resources = process.env.LOCAL_MINDMAP_PACKAGE_RESOURCES
const isPreviewBuild = process.env.LOCAL_MINDMAP_PREVIEW === '1'
const bundleName = isPreviewBuild ? preview.previewName : '本机思维导图'
const bundleId = isPreviewBuild ? 'com.localmindmap.desktop.preview' : 'com.localmindmap.desktop'

export default {
  outDir: process.env.LOCAL_MINDMAP_PACKAGE_OUT_DIR || (isPreviewBuild ? preview.previewOutputDirectory : 'build/desktop'),
  hooks: {
    prePackage() {
      if (!resources) throw new Error('请运行 npm run package:mac 以准备应用资源。')
    }
  },
  packagerConfig: {
    name: bundleName,
    icon: fileURLToPath(new URL('./desktop/app-icon.icns', import.meta.url)),
    appBundleId: bundleId,
    asar: true,
    prune: false,
    ignore: file => file !== '' && file !== '/package.json' && file !== '/desktop' && !file.startsWith('/desktop/'),
    extraResource: resources && ['runtime', 'local-mindmap'].map(directory => join(resources, directory)),
    afterCopyExtraResources: [async ({ buildPath }) => {
      const licenseDirectory = join(buildPath, `${bundleName}.app`, 'Contents', 'Resources', 'third-party-licenses')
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
        LSHandlerRank: isPreviewBuild ? 'None' : 'Alternate'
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
