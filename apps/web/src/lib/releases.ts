const GITHUB_REPO = 'TheStableFoundation/notwallet'

interface GitHubAsset {
  id: number
  name: string
  size: number
  browser_download_url: string
  content_type: string
}

interface GitHubRelease {
  tag_name: string
  name: string
  published_at: string
  assets: GitHubAsset[]
}

export interface PlatformDownload {
  platform: string
  arch?: string
  filename: string
  size: number
  downloadUrl: string
}

export interface DownloadsData {
  version: string
  published_at: string
  downloads: {
    macos: PlatformDownload[]
    windows: PlatformDownload[]
    linux: PlatformDownload[]
  }
}

const platformPatterns = {
  macos: {
    apple: /aarch64|arm64/i,
    intel: /x64|x86_64|intel/i,
    universal: /universal/i,
  },
  windows: {
    x64: /win.*x64|windows.*x64|win.*setup|x64.*\.exe|x64.*\.msi/i,
    arm64: /win.*arm64|windows.*arm64|arm64.*\.exe/i,
  },
  linux: {
    x64: /linux.*x64|x86_64|\.AppImage$|\.deb$|\.rpm$/i,
    arm64: /linux.*arm64|linux.*aarch64|aarch64.*\.rpm/i,
  },
}

function categorizeAsset(asset: GitHubAsset): PlatformDownload | null {
  const filename = asset.name
  const lower = filename.toLowerCase()

  // macOS
  if (lower.includes('mac') || lower.includes('darwin') || lower.endsWith('.dmg')) {
    let arch = 'Universal'
    if (platformPatterns.macos.apple.test(filename)) {
      arch = 'Apple Silicon'
    } else if (platformPatterns.macos.intel.test(filename)) {
      arch = 'Intel'
    } else if (platformPatterns.macos.universal.test(filename)) {
      arch = 'Universal'
    }
    return {
      platform: 'macos',
      arch,
      filename,
      size: asset.size,
      downloadUrl: asset.browser_download_url,
    }
  }

  // Windows
  if (lower.includes('win') || lower.endsWith('.exe') || lower.endsWith('.msi')) {
    const arch = platformPatterns.windows.arm64.test(filename) ? 'ARM64' : 'x64'
    return {
      platform: 'windows',
      arch,
      filename,
      size: asset.size,
      downloadUrl: asset.browser_download_url,
    }
  }

  // Linux
  if (
    lower.includes('linux') ||
    lower.endsWith('.appimage') ||
    lower.endsWith('.deb') ||
    lower.endsWith('.rpm')
  ) {
    const arch = platformPatterns.linux.arm64.test(filename) ? 'ARM64' : 'x64'
    return {
      platform: 'linux',
      arch,
      filename,
      size: asset.size,
      downloadUrl: asset.browser_download_url,
    }
  }

  return null
}

const TTL_MS = 60 * 60 * 1000
// After a failure, wait before asking GitHub again.
const RETRY_MS = 60 * 1000

let cached: DownloadsData | null = null
let fetchAfter = 0

async function fetchDownloads(): Promise<DownloadsData> {
  const response = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error(`GitHub API error: ${response.status}`)

  const release: GitHubRelease = await response.json()
  const data: DownloadsData = {
    version: release.tag_name,
    published_at: release.published_at,
    downloads: { macos: [], windows: [], linux: [] },
  }
  for (const asset of release.assets) {
    const download = categorizeAsset(asset)
    if (download) data.downloads[download.platform as keyof DownloadsData['downloads']].push(download)
  }
  return data
}

/**
 * Desktop installers of the latest GitHub release, cached for an hour.
 * A failed refresh keeps serving the previous answer; null means there is none.
 */
export async function getDownloads(): Promise<DownloadsData | null> {
  if (Date.now() >= fetchAfter) {
    try {
      cached = await fetchDownloads()
      fetchAfter = Date.now() + TTL_MS
    } catch (error) {
      console.error('Error fetching releases:', error)
      fetchAfter = Date.now() + RETRY_MS
    }
  }
  return cached
}
