export function encodeBase64(bytes, url = false) {
  if (bytes.toBase64) return url ? bytes.toBase64({ alphabet: 'base64url', omitPadding: true }) : bytes.toBase64()
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  const encoded = btoa(text)
  return url ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : encoded
}

export function decodeBase64(text, url = false) {
  if (Uint8Array.fromBase64) {
    return url ? Uint8Array.fromBase64(text, { alphabet: 'base64url' }) : Uint8Array.fromBase64(text)
  }
  const binary = atob(url ? text.replace(/-/g, '+').replace(/_/g, '/') : text)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}
