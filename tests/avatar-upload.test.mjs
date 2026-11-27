import assert from 'node:assert/strict'
import test from 'node:test'
import { describeAvatarImage } from '../src/domain/avatarImage.ts'

test('a web blob URI takes its type from the picker mimeType', () => {
  assert.deepEqual(
    describeAvatarImage({ uri: 'blob:https://ryqen.vercel.app/6f1c2a7e-1c3b-4a1f', mimeType: 'image/png' }),
    { extension: 'png', contentType: 'image/png' },
  )
})

test('a blob URI with no mimeType never leaks the URI into the Content-Type', () => {
  const format = describeAvatarImage({ uri: 'blob:https://ryqen.vercel.app/6f1c2a7e-1c3b-4a1f' })

  assert.deepEqual(format, { extension: 'jpg', contentType: 'image/jpeg' })
  assert.match(format.contentType, /^image\/[a-z]+$/)
})

test('a blob URI falls back to the picker file name', () => {
  assert.deepEqual(
    describeAvatarImage({ uri: 'blob:https://ryqen.vercel.app/6f1c2a7e', fileName: 'IMG_0001.JPG' }),
    { extension: 'jpg', contentType: 'image/jpeg' },
  )
})

test('a native file URI keeps its real extension', () => {
  assert.deepEqual(
    describeAvatarImage({ uri: 'file:///data/user/0/cache/ImagePicker/photo.webp' }),
    { extension: 'webp', contentType: 'image/webp' },
  )
})

test('a mimeType with parameters is normalised', () => {
  assert.deepEqual(
    describeAvatarImage({ uri: 'blob:https://ryqen.vercel.app/x', mimeType: 'image/png; charset=binary' }),
    { extension: 'png', contentType: 'image/png' },
  )
})

test('an inline data URI supplies its own type', () => {
  assert.deepEqual(
    describeAvatarImage({ uri: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }),
    { extension: 'gif', contentType: 'image/gif' },
  )
})

test('an unknown type falls back to jpeg rather than passing it through', () => {
  assert.deepEqual(
    describeAvatarImage({ uri: 'blob:https://ryqen.vercel.app/x', mimeType: 'application/octet-stream' }),
    { extension: 'jpg', contentType: 'image/jpeg' },
  )
})
