import { AudioChannel } from './index.js';

/**
 * Binary Frame Format:
 * [Byte 0]: Channel identifier (0 = mic, 1 = tab)
 * [Bytes 1-4]: 32-bit unsigned integer (Little-Endian), milliseconds since recording start (tMs)
 * [Bytes 5..]: Raw 16kHz mono PCM16 audio bytes (typically 3200 bytes for 100ms chunk)
 *
 * Total standard frame size: 5 + 3200 = 3205 bytes.
 */

export const FRAME_HEADER_SIZE = 5;

export interface DecodedFrame {
  channel: AudioChannel;
  tMs: number;
  pcm: Uint8Array | ArrayBuffer;
}

/**
 * Encodes audio PCM buffer and channel/timestamp metadata into a binary frame.
 * Works seamlessly in both browser (ArrayBuffer) and Node.js (Buffer / Uint8Array).
 */
export function encodeFrame(
  channel: AudioChannel,
  tMs: number,
  pcm: ArrayBuffer | Uint8Array
): ArrayBuffer {
  const pcmByteLength = pcm.byteLength;
  const frameLength = FRAME_HEADER_SIZE + pcmByteLength;
  const frameBuffer = new ArrayBuffer(frameLength);
  const view = new DataView(frameBuffer);

  // 1 byte channel: 0 = mic, 1 = tab
  view.setUint8(0, channel === 'mic' ? 0 : 1);

  // 4 bytes uint32 little-endian tMs
  view.setUint32(1, tMs >>> 0, true);

  // Copy PCM audio payload starting at byte 5
  if (pcm instanceof ArrayBuffer) {
    new Uint8Array(frameBuffer, FRAME_HEADER_SIZE).set(new Uint8Array(pcm));
  } else {
    new Uint8Array(frameBuffer, FRAME_HEADER_SIZE).set(pcm);
  }

  return frameBuffer;
}

/**
 * Decodes a binary frame into typed channel, timestamp, and PCM payload.
 * Supports ArrayBuffer or Uint8Array (including Node.js Buffer).
 */
export function decodeFrame(buffer: ArrayBuffer | Uint8Array): DecodedFrame {
  const byteLength = buffer.byteLength;

  if (byteLength < FRAME_HEADER_SIZE) {
    throw new Error(
      `Frame buffer too short: expected at least ${FRAME_HEADER_SIZE} bytes, received ${byteLength}`
    );
  }

  // Handle Node.js Buffer or Uint8Array with buffer view
  if ('buffer' in buffer && buffer.buffer) {
    const uint8 = buffer as Uint8Array;
    const view = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
    const channelCode = view.getUint8(0);
    const channel: AudioChannel = channelCode === 0 ? 'mic' : 'tab';
    const tMs = view.getUint32(1, true);
    const pcm = uint8.subarray(FRAME_HEADER_SIZE);

    return { channel, tMs, pcm };
  }

  // Handle pure ArrayBuffer
  const arrayBuffer = buffer as ArrayBuffer;
  const view = new DataView(arrayBuffer);
  const channelCode = view.getUint8(0);
  const channel: AudioChannel = channelCode === 0 ? 'mic' : 'tab';
  const tMs = view.getUint32(1, true);
  const pcm = arrayBuffer.slice(FRAME_HEADER_SIZE);

  return { channel, tMs, pcm };
}

