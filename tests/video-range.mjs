import assert from "node:assert/strict";

export async function checkVideoRange(request, url, movie, owner, other) {
  const size = movie.length;
  for (const [range, start, end] of [
    ["bytes=0-1", 0, 1], ["bytes=7-15", 7, 15],
    ["bytes=-8", size - 8, size - 1], [`bytes=${size - 3}-`, size - 3, size - 1],
  ]) {
    const response = await request(url, 206, null, owner, { range });
    assert.equal(response.headers.get("accept-ranges"), "bytes");
    assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/${size}`);
    assert.equal(response.headers.get("content-type"), "video/mp4");
    assert.equal(response.headers.get("content-length"), String(end - start + 1));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), movie.subarray(start, end + 1));
  }
  const invalid = await request(url, 416, null, owner, { range: `bytes=${size}-` });
  assert.equal(invalid.headers.get("content-range"), `bytes */${size}`);
  assert.equal((await invalid.arrayBuffer()).byteLength, 0);
  await request(url, 404, null, other, { range: "bytes=0-1" });
  console.log("Private MP4 range: 206, 416, owner isolation OK");
}
