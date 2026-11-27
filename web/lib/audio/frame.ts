import { AudioChannel } from '@wrapup/shared';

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
  pcm: ArrayBuffer;
}

/**
 * Encodes audio PCM buffer and channel/timestamp metadata into a binary frame.
 */
export function encodeFrame(
  channel: AudioChannel,
  tMs: number,
  pcm: ArrayBuffer
): ArrayBuffer {
  const frameLength = FRAME_HEADER_SIZE + pcm.byteLength;
  const frameBuffer = new ArrayBuffer(frameLength);
  const view = new DataView(frameBuffer);

  // 1 byte channel: 0 = mic, 1 = tab
  view.setUint8(0, channel === 'mic' ? 0 : 1);

  // 4 bytes uint32 little-endian tMs
  view.setUint32(1, tMs >>> 0, true);

  // Copy PCM audio payload starting at byte 5
  new Uint8Array(frameBuffer, FRAME_HEADER_SIZE).set(new Uint8Array(pcm));

  return frameBuffer;
}

/**
 * Decodes a binary frame into typed channel, timestamp, and PCM payload.
 */
export function decodeFrame(buffer: ArrayBuffer): DecodedFrame {
  if (buffer.byteLength < FRAME_HEADER_SIZE) {
    throw new Error(
      `Frame buffer too short: expected at least ${FRAME_HEADER_SIZE} bytes, received ${buffer.byteLength}`
    );
  }

  const view = new DataView(buffer);
  const channelCode = view.getUint8(0);
  const channel: AudioChannel = channelCode === 0 ? 'mic' : 'tab';
  const tMs = view.getUint32(1, true);

  const pcm = buffer.slice(FRAME_HEADER_SIZE);

  return {
    channel,
    tMs,
    pcm
  };
}
