import { RuntimeInstallError } from './errors.ts'

/** 固定 Python 发行版版本；升级必须显式改这里，安装目录与状态文件随之切换。 */
export const RUNTIME_PYTHON_VERSION = '3.12.7'
export const RUNTIME_RELEASE_TAG = '20241016'

export interface RuntimeManifest {
  pythonVersion: string
  releaseTag: string
  /** 覆盖下载地址；用于镜像或离线验收。 */
  url?: string
  /** 归档 SHA256；缺省时读取发行版提供的 .sha256 旁车文件。 */
  sha256?: string
  /** 本地归档；用于完全离线安装。 */
  archive?: string
}

export interface RuntimeAsset {
  name: string
  url: string
  /** 解压后基础解释器相对 python 目录的路径。 */
  baseInterpreter: string
  /** 虚拟环境解释器相对 venv 目录的路径。 */
  venvInterpreter: string
  platform: string
  arch: string
}

function tripleOf(platform: NodeJS.Platform, arch: string): string {
  if (platform === 'win32') {
    // 20241016 没有 Windows arm64 发行版；x64 版本可在 Windows 11 arm64 上运行。
    return 'x86_64-pc-windows-msvc'
  }
  if (platform === 'darwin') {
    if (arch === 'arm64') return 'aarch64-apple-darwin'
    if (arch === 'x64') return 'x86_64-apple-darwin'
    throw new RuntimeInstallError('RUNTIME_PLATFORM_UNSUPPORTED', `不支持的 macOS 架构：${arch}`)
  }
  if (platform === 'linux') {
    if (arch === 'arm64') return 'aarch64-unknown-linux-gnu'
    if (arch === 'x64') return 'x86_64-unknown-linux-gnu'
    throw new RuntimeInstallError('RUNTIME_PLATFORM_UNSUPPORTED', `不支持的 Linux 架构：${arch}`)
  }
  throw new RuntimeInstallError('RUNTIME_PLATFORM_UNSUPPORTED', `不支持的操作系统：${platform}`)
}

function encodedPath(url: string): string {
  return url.replaceAll('+', '%2B')
}

export function resolveRuntimeAsset(
  platform: NodeJS.Platform,
  arch: string,
  manifest: RuntimeManifest = { pythonVersion: RUNTIME_PYTHON_VERSION, releaseTag: RUNTIME_RELEASE_TAG },
): RuntimeAsset {
  const triple = tripleOf(platform, arch)
  const name = `cpython-${manifest.pythonVersion}+${manifest.releaseTag}-${triple}-install_only_stripped.tar.gz`
  const url = manifest.url || process.env.DSH_WORKBENCH_PYTHON_URL || `https://github.com/astral-sh/python-build-standalone/releases/download/${manifest.releaseTag}/${encodedPath(name)}`
  return {
    name,
    url,
    baseInterpreter: platform === 'win32' ? 'python.exe' : 'bin/python3',
    venvInterpreter: platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
    platform,
    arch,
  }
}
