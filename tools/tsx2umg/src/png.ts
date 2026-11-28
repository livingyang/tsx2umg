/**
 * Minimal PNG reader — enough for the two channels this repo produces (our exporter writes 8-bit
 * RGBA; headless Edge writes 8-bit RGBA or RGB). No dependencies, no colour management: the pixels
 * are already sRGB bytes and every consumer here compares them channel by channel.
 *
 * Deliberately narrow: 8 bits per channel, non-interlaced, colour types 0/2/4/6. Anything else
 * throws instead of guessing, because a wrong decode would silently move the acceptance numbers.
 */

import { inflateSync } from 'node:zlib';

export interface Bitmap {
	width: number;
	height: number;
	/** RGBA, 4 bytes per pixel, row-major. */
	data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePng(buffer: Uint8Array): Bitmap {
	for (let i = 0; i < SIGNATURE.length; i += 1) {
		if (buffer[i] !== SIGNATURE[i]) throw new Error('decodePng: not a PNG');
	}

	const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
	let offset = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = 0;
	let interlace = 0;
	const idat: Uint8Array[] = [];

	while (offset + 8 <= buffer.byteLength) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(buffer[offset + 4], buffer[offset + 5], buffer[offset + 6], buffer[offset + 7]);
		const body = buffer.subarray(offset + 8, offset + 8 + length);
		offset += 12 + length; // length + type + body + crc

		if (type === 'IHDR') {
			const header = new DataView(body.buffer, body.byteOffset, body.byteLength);
			width = header.getUint32(0);
			height = header.getUint32(4);
			bitDepth = body[8]!;
			colorType = body[9]!;
			interlace = body[12]!;
		} else if (type === 'IDAT') {
			idat.push(body);
		} else if (type === 'IEND') {
			break;
		}
	}

	if (!width || !height) throw new Error('decodePng: missing IHDR');
	if (bitDepth !== 8) throw new Error(`decodePng: unsupported bit depth ${bitDepth}`);
	if (interlace !== 0) throw new Error('decodePng: interlaced PNG is unsupported');
	const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
	if (!channels) throw new Error(`decodePng: unsupported colour type ${colorType}`);

	const total = idat.reduce((sum, chunk) => sum + chunk.length, 0);
	const raw = new Uint8Array(total);
	let cursor = 0;
	for (const chunk of idat) {
		raw.set(chunk, cursor);
		cursor += chunk.length;
	}
	const inflated = inflateSync(raw);

	const stride = width * channels;
	const pixels = new Uint8Array(height * stride);
	let source = 0;
	for (let y = 0; y < height; y += 1) {
		const filter = inflated[source++]!;
		const rowStart = y * stride;
		for (let x = 0; x < stride; x += 1) {
			const value = inflated[source++]!;
			const left = x >= channels ? pixels[rowStart + x - channels]! : 0;
			const up = y > 0 ? pixels[rowStart + x - stride]! : 0;
			const upLeft = y > 0 && x >= channels ? pixels[rowStart + x - stride - channels]! : 0;
			let decoded = value;
			if (filter === 1) decoded = value + left;
			else if (filter === 2) decoded = value + up;
			else if (filter === 3) decoded = value + ((left + up) >> 1);
			else if (filter === 4) decoded = value + paeth(left, up, upLeft);
			else if (filter !== 0) throw new Error(`decodePng: unknown filter ${filter}`);
			pixels[rowStart + x] = decoded & 0xff;
		}
	}

	const data = new Uint8Array(width * height * 4);
	for (let i = 0, p = 0; i < width * height; i += 1, p += channels) {
		const base = i * 4;
		if (channels === 4) {
			data[base] = pixels[p]!;
			data[base + 1] = pixels[p + 1]!;
			data[base + 2] = pixels[p + 2]!;
			data[base + 3] = pixels[p + 3]!;
		} else if (channels === 3) {
			data[base] = pixels[p]!;
			data[base + 1] = pixels[p + 1]!;
			data[base + 2] = pixels[p + 2]!;
			data[base + 3] = 255;
		} else if (channels === 2) {
			data[base] = data[base + 1] = data[base + 2] = pixels[p]!;
			data[base + 3] = pixels[p + 1]!;
		} else {
			data[base] = data[base + 1] = data[base + 2] = pixels[p]!;
			data[base + 3] = 255;
		}
	}
	return { width, height, data };
}
