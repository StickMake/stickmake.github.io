(function (globalScope) {
  'use strict';

  const MAX_ANIMATED_DURATION_MS = 10000;
  const MIN_DECODE_STEP_MS = 45;

  function ascii(bytes, offset, length) {
    let out = '';
    for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]);
    return out;
  }

  function readU16LE(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function readU32LE(bytes, offset) {
    return (
      bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)
    ) >>> 0;
  }

  function writeU16LE(out, offset, value) {
    out[offset] = value & 0xff;
    out[offset + 1] = (value >>> 8) & 0xff;
  }

  function writeU24LE(out, offset, value) {
    out[offset] = value & 0xff;
    out[offset + 1] = (value >>> 8) & 0xff;
    out[offset + 2] = (value >>> 16) & 0xff;
  }

  function writeU32LE(out, offset, value) {
    out[offset] = value & 0xff;
    out[offset + 1] = (value >>> 8) & 0xff;
    out[offset + 2] = (value >>> 16) & 0xff;
    out[offset + 3] = (value >>> 24) & 0xff;
  }

  function writeAscii(out, offset, text) {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  }

  function lzwDecode(minCodeSize, data, pixelCount) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    const output = new Uint8Array(pixelCount);

    const prefix = new Int32Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4096);

    for (let i = 0; i < clearCode; i++) {
      prefix[i] = -1;
      suffix[i] = i;
    }

    let codeSize = minCodeSize + 1;
    let codeMask = (1 << codeSize) - 1;
    let nextCode = eoiCode + 1;
    let prevCode = -1;
    let firstChar = 0;

    let bitPos = 0;
    const totalBits = data.length * 8;
    let outPos = 0;

    function readCode() {
      if (bitPos + codeSize > totalBits) return -1;
      const bytePos = bitPos >> 3;
      const bitOffset = bitPos & 7;
      let val = data[bytePos] | ((data[bytePos + 1] || 0) << 8) | ((data[bytePos + 2] || 0) << 16);
      val = (val >>> bitOffset) & codeMask;
      bitPos += codeSize;
      return val;
    }

    while (outPos < pixelCount) {
      const code = readCode();
      if (code < 0 || code === eoiCode) break;

      if (code === clearCode) {
        codeSize = minCodeSize + 1;
        codeMask = (1 << codeSize) - 1;
        nextCode = eoiCode + 1;
        prevCode = -1;
        continue;
      }

      let inCode = code;
      let stackPos = 0;

      if (code >= nextCode) {
        if (prevCode < 0 || code > nextCode) break;
        stack[stackPos++] = firstChar;
        inCode = prevCode;
      }

      while (inCode >= clearCode && stackPos < 4096) {
        stack[stackPos++] = suffix[inCode];
        inCode = prefix[inCode];
      }

      if (inCode < 0 || inCode >= clearCode) break;
      firstChar = suffix[inCode];
      stack[stackPos++] = firstChar;

      while (stackPos > 0 && outPos < pixelCount) {
        output[outPos++] = stack[--stackPos];
      }

      if (prevCode >= 0 && nextCode < 4096) {
        prefix[nextCode] = prevCode;
        suffix[nextCode] = firstChar;
        nextCode++;
        if (nextCode === (1 << codeSize) && codeSize < 12) {
          codeSize++;
          codeMask = (1 << codeSize) - 1;
        }
      }

      prevCode = code;
    }

    return output;
  }

  /**
   * Decodes a GIF87a/GIF89a byte buffer into composited RGBA frames.
   * Caps total duration to maxDurationMs (default 10s for WhatsApp).
   */
  function parseGif(bytes, options) {
    const opts = options || {};
    const maxDurationMs = opts.maxDurationMs || MAX_ANIMATED_DURATION_MS;
    const minStepMs = opts.minStepMs !== undefined ? opts.minStepMs : MIN_DECODE_STEP_MS;

    if (bytes.length < 13) throw new Error('Geçersiz GIF dosyası.');
    const header = ascii(bytes, 0, 6);
    if (header !== 'GIF87a' && header !== 'GIF89a') {
      throw new Error('Geçersiz GIF başlığı.');
    }

    const width = readU16LE(bytes, 6);
    const height = readU16LE(bytes, 8);
    if (!width || !height) throw new Error('Geçersiz GIF boyutları.');

    const packed = bytes[10];
    let pos = 13;

    let gct = null;
    if (packed & 0x80) {
      const gctSize = 1 << ((packed & 0x07) + 1);
      gct = bytes.subarray(pos, pos + gctSize * 3);
      pos += gctSize * 3;
    }

    const canvasRgba = new Uint8ClampedArray(width * height * 4);
    const frames = [];
    let totalDuration = 0;
    let sinceLastKept = 0;
    let rawFrameCount = 0;

    let gce = { disposal: 0, delay: 100, transparentIndex: -1 };

    function skipSubBlocks() {
      while (pos < bytes.length) {
        const len = bytes[pos++];
        if (!len) break;
        pos += len;
      }
    }

    while (pos < bytes.length) {
      const introducer = bytes[pos++];
      if (introducer === 0x3b) break; // Trailer

      if (introducer === 0x21) {
        // Extension block
        if (pos >= bytes.length) break;
        const label = bytes[pos++];
        if (label === 0xf9 && pos + 5 < bytes.length) {
          const blockSize = bytes[pos++];
          if (blockSize === 4) {
            const gcePacked = bytes[pos++];
            const delayCs = readU16LE(bytes, pos);
            pos += 2;
            const transparentIndex = bytes[pos++];
            gce = {
              disposal: (gcePacked >> 2) & 0x07,
              delay: delayCs <= 1 ? 100 : delayCs * 10,
              transparentIndex: (gcePacked & 0x01) ? transparentIndex : -1
            };
          } else {
            pos += blockSize;
          }
          skipSubBlocks();
        } else {
          skipSubBlocks();
        }
        continue;
      }

      if (introducer === 0x2c) {
        // Image Descriptor
        if (pos + 9 > bytes.length) break;
        const left = readU16LE(bytes, pos);
        const top = readU16LE(bytes, pos + 2);
        const w = readU16LE(bytes, pos + 4);
        const h = readU16LE(bytes, pos + 6);
        const imgPacked = bytes[pos + 8];
        pos += 9;

        let palette = gct;
        if (imgPacked & 0x80) {
          const lctSize = 1 << ((imgPacked & 0x07) + 1);
          palette = bytes.subarray(pos, pos + lctSize * 3);
          pos += lctSize * 3;
        }

        if (pos >= bytes.length) break;
        const minCodeSize = bytes[pos++];
        if (minCodeSize < 2 || minCodeSize > 11) {
          skipSubBlocks();
          gce = { disposal: 0, delay: 100, transparentIndex: -1 };
          continue;
        }

        // Gather LZW sub-blocks
        const subBlocks = [];
        let totalSubBytes = 0;
        while (pos < bytes.length) {
          const subLen = bytes[pos++];
          if (!subLen) break;
          const end = Math.min(pos + subLen, bytes.length);
          subBlocks.push(bytes.subarray(pos, end));
          totalSubBytes += end - pos;
          pos = end;
        }

        const lzwData = new Uint8Array(totalSubBytes);
        let writeOffset = 0;
        for (const chunk of subBlocks) {
          lzwData.set(chunk, writeOffset);
          writeOffset += chunk.length;
        }

        const indices = lzwDecode(minCodeSize, lzwData, w * h);
        const prevBuffer = gce.disposal === 3 ? new Uint8ClampedArray(canvasRgba) : null;
        const interlaced = (imgPacked & 0x40) !== 0;

        if (palette) {
          const passStarts = interlaced ? [0, 4, 2, 1] : [0];
          const passSteps = interlaced ? [8, 8, 4, 2] : [1];
          let srcRow = 0;

          for (let pass = 0; pass < passStarts.length; pass++) {
            for (let y = passStarts[pass]; y < h; y += passSteps[pass]) {
              const dstY = top + y;
              if (dstY >= 0 && dstY < height) {
                const srcRowOffset = srcRow * w;
                const dstRowOffset = dstY * width;
                for (let x = 0; x < w; x++) {
                  const dstX = left + x;
                  if (dstX < 0 || dstX >= width) continue;
                  const colorIndex = indices[srcRowOffset + x];
                  if (colorIndex === gce.transparentIndex) continue;
                  const palOffset = colorIndex * 3;
                  if (palOffset + 2 >= palette.length) continue;
                  const outOffset = (dstRowOffset + dstX) * 4;
                  canvasRgba[outOffset] = palette[palOffset];
                  canvasRgba[outOffset + 1] = palette[palOffset + 1];
                  canvasRgba[outOffset + 2] = palette[palOffset + 2];
                  canvasRgba[outOffset + 3] = 255;
                }
              }
              srcRow++;
            }
          }
        }

        const delay = Math.max(10, gce.delay);
        rawFrameCount++;

        if (frames.length === 0) {
          frames.push({
            rgba: new Uint8ClampedArray(canvasRgba),
            duration: delay
          });
          totalDuration += delay;
          sinceLastKept = 0;
        } else {
          if (totalDuration + delay > maxDurationMs && frames.length >= 2) {
            break;
          }
          sinceLastKept += delay;
          totalDuration += delay;

          if (sinceLastKept >= minStepMs) {
            frames.push({
              rgba: new Uint8ClampedArray(canvasRgba),
              duration: delay
            });
            sinceLastKept = 0;
          } else {
            frames[frames.length - 1].duration += delay;
          }
        }

        // Apply disposal for next frame
        if (gce.disposal === 2) {
          const yStart = Math.max(0, top);
          const yEnd = Math.min(height, top + h);
          const xStart = Math.max(0, left);
          const xEnd = Math.min(width, left + w);
          for (let y = yStart; y < yEnd; y++) {
            const rowOffset = y * width;
            for (let x = xStart; x < xEnd; x++) {
              const outOffset = (rowOffset + x) * 4;
              canvasRgba[outOffset] = 0;
              canvasRgba[outOffset + 1] = 0;
              canvasRgba[outOffset + 2] = 0;
              canvasRgba[outOffset + 3] = 0;
            }
          }
        } else if (gce.disposal === 3 && prevBuffer) {
          canvasRgba.set(prevBuffer);
        }

        gce = { disposal: 0, delay: 100, transparentIndex: -1 };
        continue;
      }

      // Unknown byte: stop safely
      break;
    }

    return { width, height, frames, rawFrameCount };
  }

  /**
   * Thins a frame list to at most maxFrames while preserving total playback duration
   * and always retaining frame 0 (WhatsApp's resting frame).
   */
  function sampleFrames(frames, maxFrames) {
    if (frames.length <= maxFrames) {
      return frames.map(frame => ({ ...frame }));
    }
    const sampled = [];
    const step = frames.length / maxFrames;
    for (let i = 0; i < maxFrames; i++) {
      const start = Math.floor(i * step);
      const end = i === maxFrames - 1 ? frames.length : Math.floor((i + 1) * step);
      let duration = 0;
      for (let j = start; j < end; j++) duration += frames[j].duration;
      sampled.push({ ...frames[start], duration: Math.max(10, Math.round(duration)) });
    }
    return sampled;
  }

  /**
   * Extracts ALPH + VP8 / VP8L sub-chunks from a single-frame WebP file
   * for embedding inside an ANMF chunk.
   */
  function extractWebpFramePayload(bytes) {
    if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') {
      throw new Error('Tarayıcın WebP dönüştürmeyi desteklemiyor.');
    }

    const subChunks = [];
    let hasAlpha = false;
    let offset = 12;

    while (offset + 8 <= bytes.length) {
      const fourcc = ascii(bytes, offset, 4);
      const chunkSize = readU32LE(bytes, offset + 4);
      const paddedSize = chunkSize + (chunkSize & 1);
      const chunkEnd = offset + 8 + paddedSize;
      if (offset + 8 + chunkSize > bytes.length) break;

      if (fourcc === 'ALPH') {
        hasAlpha = true;
        const copy = new Uint8Array(8 + paddedSize);
        copy.set(bytes.subarray(offset, offset + 8 + chunkSize), 0);
        subChunks.push(copy);
      } else if (fourcc === 'VP8 ' || fourcc === 'VP8L') {
        if (fourcc === 'VP8L' && chunkSize >= 5 && (bytes[offset + 12] & 0x10)) {
          hasAlpha = true;
        }
        const copy = new Uint8Array(8 + paddedSize);
        copy.set(bytes.subarray(offset, offset + 8 + chunkSize), 0);
        subChunks.push(copy);
      }

      offset = chunkEnd;
    }

    if (!subChunks.length) {
      throw new Error('WebP karesi oluşturulamadı.');
    }

    const totalLength = subChunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const payload = new Uint8Array(totalLength);
    let pos = 0;
    for (const chunk of subChunks) {
      payload.set(chunk, pos);
      pos += chunk.length;
    }

    return { payload, hasAlpha };
  }

  /**
   * Muxes single-frame WebP payloads into an RFC 9649 compliant Animated WebP.
   * Each frame entry: { payload: Uint8Array, hasAlpha: boolean, duration: number }
   */
  function muxAnimatedWebp(frames, width, height) {
    if (!frames.length) throw new Error('Animasyon karesi bulunamadı.');

    const anyAlpha = frames.some(frame => frame.hasAlpha);

    // VP8X (18 bytes) + ANIM (14 bytes)
    const vp8xSize = 18;
    const animSize = 14;
    let anmfTotalSize = 0;

    for (const frame of frames) {
      const anmfPayloadLen = 16 + frame.payload.length;
      anmfTotalSize += 8 + anmfPayloadLen + (anmfPayloadLen & 1);
    }

    const riffPayloadSize = 4 + vp8xSize + animSize + anmfTotalSize;
    const out = new Uint8Array(8 + riffPayloadSize);
    let pos = 0;

    // RIFF header
    writeAscii(out, pos, 'RIFF'); pos += 4;
    writeU32LE(out, pos, riffPayloadSize); pos += 4;
    writeAscii(out, pos, 'WEBP'); pos += 4;

    // VP8X chunk
    writeAscii(out, pos, 'VP8X'); pos += 4;
    writeU32LE(out, pos, 10); pos += 4;
    out[pos++] = 0x02 | (anyAlpha ? 0x10 : 0); // Animation bit + optional Alpha bit
    out[pos++] = 0;
    out[pos++] = 0;
    out[pos++] = 0;
    writeU24LE(out, pos, width - 1); pos += 3;
    writeU24LE(out, pos, height - 1); pos += 3;

    // ANIM chunk
    writeAscii(out, pos, 'ANIM'); pos += 4;
    writeU32LE(out, pos, 6); pos += 4;
    out[pos++] = 0; // Blue
    out[pos++] = 0; // Green
    out[pos++] = 0; // Red
    out[pos++] = 0; // Alpha (transparent)
    writeU16LE(out, pos, 0); pos += 2; // Loop infinitely

    // ANMF chunks
    for (const frame of frames) {
      const anmfPayloadLen = 16 + frame.payload.length;
      const duration = Math.max(10, Math.min(0xffffff, Math.round(frame.duration || 100)));

      writeAscii(out, pos, 'ANMF'); pos += 4;
      writeU32LE(out, pos, anmfPayloadLen); pos += 4;

      writeU24LE(out, pos, 0); pos += 3;          // Frame X / 2
      writeU24LE(out, pos, 0); pos += 3;          // Frame Y / 2
      writeU24LE(out, pos, width - 1); pos += 3;  // Frame Width - 1
      writeU24LE(out, pos, height - 1); pos += 3; // Frame Height - 1
      writeU24LE(out, pos, duration); pos += 3;   // Duration in ms
      out[pos++] = 0x03;                          // Do not blend (bit 1) + dispose to bg (bit 0)

      out.set(frame.payload, pos);
      pos += frame.payload.length;
      if (anmfPayloadLen & 1) out[pos++] = 0;
    }

    return out;
  }

  /**
   * Fast structural scan to check whether a GIF contains 2 or more frames
   * without performing LZW decompression.
   */
  function isAnimatedGif(bytes) {
    if (bytes.length < 13) return false;
    const header = ascii(bytes, 0, 6);
    if (header !== 'GIF87a' && header !== 'GIF89a') return false;

    const packed = bytes[10];
    let pos = 13;
    if (packed & 0x80) {
      pos += (1 << ((packed & 0x07) + 1)) * 3;
    }

    let frameCount = 0;
    function skipSubBlocks() {
      while (pos < bytes.length) {
        const len = bytes[pos++];
        if (!len) break;
        pos += len;
      }
    }

    while (pos < bytes.length) {
      const introducer = bytes[pos++];
      if (introducer === 0x3b) break;
      if (introducer === 0x21) {
        if (pos >= bytes.length) break;
        pos++; // label
        skipSubBlocks();
        continue;
      }
      if (introducer === 0x2c) {
        frameCount++;
        if (frameCount >= 2) return true;
        if (pos + 9 > bytes.length) break;
        const imgPacked = bytes[pos + 8];
        pos += 9;
        if (imgPacked & 0x80) {
          pos += (1 << ((imgPacked & 0x07) + 1)) * 3;
        }
        if (pos >= bytes.length) break;
        pos++; // minCodeSize
        skipSubBlocks();
        continue;
      }
      break;
    }
    return false;
  }

  const api = {
    MAX_ANIMATED_DURATION_MS,
    isAnimatedGif,
    parseGif,
    sampleFrames,
    extractWebpFramePayload,
    muxAnimatedWebp
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalScope.StickMakeAnim = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
