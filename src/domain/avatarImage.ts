// The avatar upload sends the picker's base64 payload, so the object's extension
// and Content-Type must describe that payload. The picker URI cannot be used for
// this: on web it is a blob: URL whose last path segment has no file extension,
// and a Content-Type built from it is rejected by Supabase Storage.

export type PickedImage = {
  uri?: string | null
  mimeType?: string | null
  fileName?: string | null
}

export type AvatarImageFormat = { extension: string; contentType: string }

const BY_TYPE: Record<string, AvatarImageFormat> = {
  'image/jpeg': { extension: 'jpg', contentType: 'image/jpeg' },
  'image/jpg': { extension: 'jpg', contentType: 'image/jpeg' },
  'image/pjpeg': { extension: 'jpg', contentType: 'image/jpeg' },
  'image/png': { extension: 'png', contentType: 'image/png' },
  'image/webp': { extension: 'webp', contentType: 'image/webp' },
  'image/gif': { extension: 'gif', contentType: 'image/gif' },
  'image/heic': { extension: 'heic', contentType: 'image/heic' },
  'image/heif': { extension: 'heif', contentType: 'image/heif' },
}

const BY_EXTENSION: Record<string, AvatarImageFormat> = {
  jpg: BY_TYPE['image/jpeg'],
  jpeg: BY_TYPE['image/jpeg'],
  png: BY_TYPE['image/png'],
  webp: BY_TYPE['image/webp'],
  gif: BY_TYPE['image/gif'],
  heic: BY_TYPE['image/heic'],
  heif: BY_TYPE['image/heif'],
}

const FALLBACK = BY_TYPE['image/jpeg']

function normaliseType(value?: string | null): string {
  return (value ?? '').split(';')[0].trim().toLowerCase()
}

function extensionOf(value?: string | null): string | null {
  if (!value) return null
  const tail = value.split(/[?#]/)[0].split(/[/\\]/).pop() ?? ''
  const dot = tail.lastIndexOf('.')
  if (dot < 1) return null
  const ext = tail.slice(dot + 1).toLowerCase()
  return /^[a-z0-9]{2,5}$/.test(ext) ? ext : null
}

function typeOfDataUri(uri?: string | null): string {
  if (!uri || !uri.startsWith('data:')) return ''
  return normaliseType(uri.slice(5).split(',')[0])
}

export function describeAvatarImage(asset: PickedImage): AvatarImageFormat {
  const declared = BY_TYPE[normaliseType(asset.mimeType)] ?? BY_TYPE[typeOfDataUri(asset.uri)]
  if (declared) return declared

  const named = extensionOf(asset.fileName)
  if (named && BY_EXTENSION[named]) return BY_EXTENSION[named]

  const fromUri = extensionOf(asset.uri)
  if (fromUri && BY_EXTENSION[fromUri]) return BY_EXTENSION[fromUri]

  return FALLBACK
}
