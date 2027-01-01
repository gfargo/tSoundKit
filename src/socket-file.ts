import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

/**
A runtime folder the user has set, when it is there. Anything else is ignored.
*/
export const privateFolder = (
  folder: string | undefined
): string | undefined => {
  if (folder === undefined || !path.isAbsolute(folder)) {
    return undefined
  }

  try {
    return fs.statSync(folder).isDirectory() ? folder : undefined
  } catch {
    return undefined
  }
}

/**
What is at a socket address on macOS and Linux: nothing, a socket this user
owns, or something else (a file, or another user's socket) that the link
must not talk to or remove.
*/
export const addressState = (address: string): 'none' | 'ours' | 'foreign' => {
  if (process.platform === 'win32') {
    return 'ours'
  }

  let stats: fs.Stats
  try {
    stats = fs.lstatSync(address)
  } catch {
    return 'none'
  }

  const uid = process.getuid?.()
  return stats.isSocket() && (uid === undefined || stats.uid === uid)
    ? 'ours'
    : 'foreign'
}

/**
Which file is at a path, to tell one socket file from another put in its
place. The change time tells a new file apart from an old one whose inode
number it was given again.
*/
export type FileIdentity = { dev: bigint; ino: bigint; ctime: bigint }

export const fileAt = (address: string): FileIdentity | undefined => {
  try {
    const stats = fs.lstatSync(address, { bigint: true })
    return { dev: stats.dev, ino: stats.ino, ctime: stats.ctimeNs }
  } catch {
    return undefined
  }
}

export const sameFile = (
  a: FileIdentity | undefined,
  b: FileIdentity | undefined
): boolean =>
  a !== undefined && a.dev === b?.dev && a.ino === b.ino && a.ctime === b.ctime
