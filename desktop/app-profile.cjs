const { mkdirSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { productName } = require('../package.json')

const previousProductName = '本机思维导图'

function configureAppProfile(app) {
  const profileSwitch = app.commandLine.getSwitchValue('user-data-dir')
  const appData = app.getPath('appData')
  const currentProfile = app.getPath('userData')
  let profile = currentProfile
  if (profileSwitch) {
    profile = resolve(profileSwitch)
  } else if (currentProfile === join(appData, productName)) {
    profile = join(appData, previousProductName)
  }

  if (profile !== currentProfile) {
    mkdirSync(profile, { recursive: true, mode: 0o700 })
    app.setPath('userData', profile)
    app.setPath('sessionData', profile)
  }
}

module.exports = { configureAppProfile, previousProductName }
