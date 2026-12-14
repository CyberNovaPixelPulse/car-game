/** Gzip verifies the CRC before a level can become ready. */
export async function decodeHeights(
  bytes: Uint8Array<ArrayBuffer>,
  side: number,
) {
  if (
    bytes.length < 4 ||
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) !== 0x47313601
  )
    throw new Error("地形格式或版本錯誤");
  const stream = new Blob([bytes.subarray(4)])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const buffer = await new Response(stream).arrayBuffer();
  if (
    !Number.isSafeInteger(side) ||
    side < 2 ||
    buffer.byteLength !== side * side * 2
  )
    throw new Error("地形尺寸錯誤");
  const view = new DataView(buffer);
  for (let i = 2; i < buffer.byteLength; i += 2)
    view.setUint16(
      i,
      view.getUint16(i - 2, true) + view.getUint16(i, true),
      true,
    );
  return new Uint8Array(buffer);
}
