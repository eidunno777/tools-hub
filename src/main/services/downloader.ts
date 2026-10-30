import { createWriteStream, mkdirSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import https from 'https'
import http from 'http'
import { HubConfig } from '../../shared/hub.config'

export interface DownloadProgress {
  received: number
  total: number
  percent: number
}

export function downloadFromGoogleDrive(
  fileUrl: string,
  fileName: string,
  onProgress?: (progress: DownloadProgress) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const tempDir = join(app.getPath('temp'), HubConfig.tempFolderName)
    mkdirSync(tempDir, { recursive: true })
    const destPath = join(tempDir, fileName)

    const download = (url: string, redirectCount = 0): void => {
      if (redirectCount > 5) {
        reject(new Error('Too many redirects'))
        return
      }

      const client = url.startsWith('https') ? https : http

      client
        .get(url, (response) => {
          // Handle redirects
          if (response.statusCode && [301, 302, 303, 307].includes(response.statusCode)) {
            const redirectUrl = response.headers.location
            if (redirectUrl) {
              download(redirectUrl, redirectCount + 1)
              return
            }
          }

          // Handle Google Drive virus scan confirmation page
          if (response.headers['content-type']?.includes('text/html')) {
            let html = ''
            response.on('data', (chunk) => (html += chunk))
            response.on('end', () => {
              const confirmMatch = html.match(/confirm=([^&"]+)/)
              if (confirmMatch) {
                const separator = fileUrl.includes('?') ? '&' : '?'
                download(`${fileUrl}${separator}confirm=${confirmMatch[1]}`, redirectCount + 1)
              } else {
                reject(new Error('Failed to get download confirmation from Google Drive'))
              }
            })
            return
          }

          const total = parseInt(response.headers['content-length'] || '0', 10)
          let received = 0

          const fileStream = createWriteStream(destPath)

          response.on('data', (chunk: Buffer) => {
            received += chunk.length
            if (onProgress) {
              onProgress({
                received,
                total,
                percent: total > 0 ? Math.round((received / total) * 100) : -1
              })
            }
          })

          response.pipe(fileStream)

          fileStream.on('finish', () => {
            fileStream.close()
            resolve(destPath)
          })

          fileStream.on('error', reject)
        })
        .on('error', reject)
    }

    download(fileUrl)
  })
}
