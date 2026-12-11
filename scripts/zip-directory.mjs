import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

// Fixed DOS timestamp (2026-01-01 00:00) so the same source always yields the same archive bytes.
const DOS_TIME = 0
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1
const UTF8_NAMES = 0x0800

async function collectEntries(directory, prefix) {
  const entries = [{ name: `${prefix}/`, data: Buffer.alloc(0) }]
  const children = (await readdir(directory, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const child of children) {
    const childPath = path.join(directory, child.name)
    const childName = `${prefix}/${child.name}`
    if (child.isDirectory()) entries.push(...await collectEntries(childPath, childName))
    else if (child.isFile()) entries.push({ name: childName, data: await readFile(childPath) })
    else throw new Error(`Unsupported archive entry: ${childName}`)
  }
  return entries
}

/** Builds a deterministic ZIP of `directory`, with every entry under `rootName/`. */
export async function zipDirectory(directory, rootName) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data } of await collectEntries(directory, rootName)) {
    const nameBytes = Buffer.from(name, 'utf8')
    const isDirectory = name.endsWith('/')
    const compressed = isDirectory ? data : deflateRawSync(data, { level: 9 })
    const method = isDirectory ? 0 : 8
    const checksum = isDirectory ? 0 : crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(UTF8_NAMES, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBytes, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(UTF8_NAMES, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(DOS_TIME, 12)
    central.writeUInt16LE(DOS_DATE, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(isDirectory ? 0x10 : 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)

    offset += local.length + nameBytes.length + compressed.length
  }
  const centralDirectory = Buffer.concat(centrals)
  const entryCount = centrals.length / 2
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entryCount, 8)
  end.writeUInt16LE(entryCount, 10)
  end.writeUInt32LE(centralDirectory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralDirectory, end])
}
