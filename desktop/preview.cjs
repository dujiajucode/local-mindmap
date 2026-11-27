const { existsSync, mkdirSync } = require('node:fs')
const { join, resolve } = require('node:path')

const previewName = '本机思维导图 试用版'
const previewMarker = 'preview-build'
const previewOutputDirectory = 'build/desktop-redesign'

function configurePreview(app) {
  if (!app.isPackaged || !existsSync(join(process.resourcesPath, 'local-mindmap', previewMarker))) {
    return { enabled: false }
  }

  const profileSwitch = app.commandLine.getSwitchValue('user-data-dir')
  const profile = profileSwitch ? resolve(profileSwitch) : join(app.getPath('appData'), previewName)
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)

  const stateDirectory = process.env.MINDMAP_STATE_DIR || join(profile, 'service')
  process.env.MINDMAP_STATE_DIR = stateDirectory
  process.env.MINDMAP_PORT ||= '0'
  return { enabled: true, stateDirectory }
}

module.exports = { configurePreview, previewMarker, previewName, previewOutputDirectory }
