import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = file => sha256(fs.readFileSync(file))

/** Use a new immutable file spec for changed bytes; a package manager may reuse a mutable file: spec. */
export function materializeImmutableArchive(archive, directory) {
  const bytes = fs.readFileSync(archive)
  const packageHash = sha256(bytes)
  fs.mkdirSync(directory, { recursive: true })
  const packagePath = path.join(fs.realpathSync(directory), `dsh-dev-workbench-${packageHash}.tgz`)
  try { fs.writeFileSync(packagePath, bytes, { flag: 'wx' }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  if (!fs.lstatSync(packagePath).isFile() || digest(packagePath) !== packageHash) {
    throw new Error(`Immutable package hash mismatch: ${packagePath}`)
  }
  return { packagePath, packageHash }
}

function tar(args, encoding = 'utf8') {
  const result = spawnSync('tar', args, { encoding, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr || `tar failed: ${result.status}`)
  return result.stdout
}

function contained(root, filename) {
  const relative = path.relative(root, filename)
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/** The archives are locally built; still reject non-regular entries and escaping paths before extraction. */
function packedFiles(archive) {
  const entries = tar(['-tf', archive], 'latin1').split(/\r?\n/).filter(Boolean)
  const metadata = tar(['-tvf', archive], 'latin1').split(/\r?\n/).filter(Boolean)
  if (!entries.length || entries.length !== metadata.length) throw new Error('Invalid package archive listing')
  const seen = new Set()
  const files = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const kind = metadata[i][0]
    if (kind !== '-' && kind !== 'd') throw new Error(`Unsupported package archive entry: ${entry}`)
    if (!entry.startsWith('package/') || /[\\:\x00-\x1f]/.test(entry)) throw new Error(`Unsafe package archive path: ${entry}`)
    const name = entry.slice('package/'.length).replace(/\/$/, '')
    if (!name && kind === 'd') continue
    if (!name || name.split('/').some(segment => !segment || segment === '.' || segment === '..') || seen.has(name)) throw new Error(`Unsafe or duplicate package archive path: ${entry}`)
    seen.add(name)
    if (kind === '-') files.push(name)
  }
  if (!files.length) throw new Error('Package archive contains no files')
  return files.length
}

// Windows tar listings can be printed in the console codepage. Walk the verified
// extraction by native filesystem names rather than using lossy listing text as paths.
function extractedFiles(root, directory = root) {
  const files = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isSymbolicLink() || !contained(root, fs.realpathSync(full))) throw new Error(`Unsafe extracted package entry: ${entry.name}`)
    if (entry.isDirectory()) files.push(...extractedFiles(root, full))
    else if (entry.isFile()) files.push(path.relative(root, full).split(path.sep).join('/'))
    else throw new Error(`Unsupported extracted package entry: ${entry.name}`)
  }
  return files.sort()
}

// pnpm-managed dependencies are outside the package payload. Runtime creates
// Python bytecode for existing packaged sources; no other extra files are valid.
function unexpectedInstalledFiles(root, expected, directory = root) {
  const extra = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    const name = path.relative(root, full).split(path.sep).join('/')
    if (name === 'node_modules' && (entry.isDirectory() || entry.isSymbolicLink()) && !expected.has(name) && ![...expected].some(file => file.startsWith('node_modules/'))) continue
    if (entry.isSymbolicLink() || !contained(root, fs.realpathSync(full))) {
      extra.push(name)
      continue
    }
    if (entry.isDirectory()) {
      extra.push(...unexpectedInstalledFiles(root, expected, full))
      continue
    }
    if (entry.isFile() && expected.has(name)) continue
    const cached = /^(runtime(?:\/.+)?)\/__pycache__\/([^/]+)\.cpython-\d+(?:\.opt-\d+)?\.pyc$/.exec(name)
    if (entry.isFile() && cached && expected.has(cached[1] + '/' + cached[2] + '.py')) continue
    extra.push(name)
  }
  return extra
}

/** Extract only a validated archive into private scratch; preserve the actual filename bytes. */
function withPackedFiles(archive, inspect) {
  const archivePath = path.resolve(archive)
  const expectedCount = packedFiles(archivePath)
  const parent = fs.realpathSync(path.dirname(archivePath))
  const staging = fs.mkdtempSync(path.join(parent, '.verify-install-'))
  try {
    tar(['-xf', archivePath, '-C', staging])
    const packedRoot = fs.realpathSync(path.join(staging, 'package'))
    if (!contained(staging, packedRoot)) throw new Error('Package extraction escaped the staging root')
    if (fs.readdirSync(staging).some(name => name !== 'package')) throw new Error('Unexpected package extraction output')
    const filenames = extractedFiles(packedRoot)
    if (filenames.length !== expectedCount) throw new Error('Extracted file count differs from archive listing')
    return inspect(packedRoot, filenames)
  } finally {
    if (path.dirname(staging) === parent && path.basename(staging).startsWith('.verify-install-')) fs.rmSync(staging, { recursive: true, force: true })
  }
}

/** Digest installed file names and bytes, independent of tar or gzip metadata. */
export function archivePayloadHash(archive) {
  return withPackedFiles(archive, (root, filenames) => sha256(JSON.stringify(filenames.map(name => [name, digest(path.join(root, name))]))))
}

/** Compare the installed package against the exact archive (including package.json, browser, runtime and assets). */
export function compareInstalledArchive(archive, installedRoot) {
  return withPackedFiles(archive, (packedRoot, filenames) => {
    const actualRoot = fs.existsSync(installedRoot) ? fs.realpathSync(installedRoot) : null
    const mismatches = []
    for (const filename of filenames) {
      const expected = path.join(packedRoot, filename)
      if (!fs.lstatSync(expected).isFile() || !contained(packedRoot, fs.realpathSync(expected))) throw new Error(`Unsafe extracted package file: ${filename}`)
      const actual = actualRoot && path.join(actualRoot, filename)
      if (!actual || !fs.existsSync(actual) || !fs.lstatSync(actual).isFile() || !contained(actualRoot, fs.realpathSync(actual)) || digest(expected) !== digest(actual)) mismatches.push(filename)
    }
    if (actualRoot) {
      for (const name of unexpectedInstalledFiles(actualRoot, new Set(filenames)).sort()) {
        if (!mismatches.includes(name)) mismatches.push('unexpected:' + name)
      }
    }
    return { fileCount: filenames.length, mismatches }
  })
}
