import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../desktop/document-icon.m', import.meta.url))

export function buildDocumentIcon(output) {
  const directory = dirname(output)
  const headers = join(dirname(process.execPath), '..', 'include', 'node')
  mkdirSync(directory, { recursive: true })
  const staging = mkdtempSync(join(directory, '.document-icon-'))
  const module = join(staging, 'document-icon.node')
  try {
    execFileSync('/usr/bin/xcrun', [
      '--sdk', 'macosx', 'clang', '-arch', process.arch, '-mmacosx-version-min=13.5',
      '-bundle', '-undefined', 'dynamic_lookup', '-fobjc-arc', '-framework', 'AppKit',
      '-DNAPI_VERSION=1', '-I', headers, source, '-o', module
    ], { stdio: 'inherit' })
    renameSync(module, output)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
