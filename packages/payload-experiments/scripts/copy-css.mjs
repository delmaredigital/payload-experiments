import { copyFile, mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

async function copyCss(sourceDir, targetDir) {
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    // Match the original glob's treatment of dotfiles and dot directories.
    if (entry.name.startsWith('.')) continue

    const source = join(sourceDir, entry.name)
    const target = join(targetDir, entry.name)
    if (entry.isDirectory()) {
      await copyCss(source, target)
    } else if (entry.name.endsWith('.css') && (await stat(source)).isFile()) {
      await mkdir(targetDir, { recursive: true })
      await copyFile(source, target)
    }
  }
}

await copyCss(join(import.meta.dirname, '../src'), join(import.meta.dirname, '../dist'))
