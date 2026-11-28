/**
 * The one definition of "how different are these two renders", shared by the site (at build time)
 * and by the acceptance gate, so the number in the header and the number that fails CI are the same
 * number computed the same way:
 *
 *   mean      — average |Δ| per channel, over the overlapping rectangle, 0…255
 *   over      — share of pixels whose largest channel delta exceeds the threshold, %
 *   bestShift — the (dx, dy) translation with the lowest mean, i.e. "is the whole page off by
 *               a couple of pixels?" plus how much that translation actually buys.
 *
 * Channel alpha is ignored: both channels composite onto an opaque background, and including alpha
 * would just measure how far a PNG encoder trimmed its transparent border.
 */

import type { Bitmap } from './png.ts';

export interface Metric {
	width: number;
	height: number;
	mean: number;
	over: number;
	threshold: number;
}

export interface Shift {
	dx: number;
	dy: number;
	/** Mean |Δ| at zero offset, before compensation. */
	meanBefore: number;
	/** Mean |Δ| at the best offset. */
	meanAfter: number;
}

function overlap(a: Bitmap, b: Bitmap): { width: number; height: number } {
	return { width: Math.min(a.width, b.width), height: Math.min(a.height, b.height) };
}

export function diffMetric(a: Bitmap, b: Bitmap, threshold = 8): Metric {
	const { width, height } = overlap(a, b);
	let sum = 0;
	let over = 0;
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const pa = (y * a.width + x) * 4;
			const pb = (y * b.width + x) * 4;
			const dr = Math.abs(a.data[pa]! - b.data[pb]!);
			const dg = Math.abs(a.data[pa + 1]! - b.data[pb + 1]!);
			const db = Math.abs(a.data[pa + 2]! - b.data[pb + 2]!);
			sum += dr + dg + db;
			if (dr > threshold || dg > threshold || db > threshold) over += 1;
		}
	}
	const pixels = width * height;
	return { width, height, mean: sum / (pixels * 3), over: (over * 100) / pixels, threshold };
}

/** Column and row profiles: how many pixels exceed the threshold, per column and per row. */
export function diffProfiles(a: Bitmap, b: Bitmap, threshold = 8): { columns: Int32Array; rows: Int32Array } {
	const { width, height } = overlap(a, b);
	const columns = new Int32Array(width);
	const rows = new Int32Array(height);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const pa = (y * a.width + x) * 4;
			const pb = (y * b.width + x) * 4;
			const dr = Math.abs(a.data[pa]! - b.data[pb]!);
			const dg = Math.abs(a.data[pa + 1]! - b.data[pb + 1]!);
			const db = Math.abs(a.data[pa + 2]! - b.data[pb + 2]!);
			if (dr > threshold || dg > threshold || db > threshold) {
				columns[x] = columns[x]! + 1;
				rows[y] = rows[y]! + 1;
			}
		}
	}
	return { columns, rows };
}

interface Gray {
	width: number;
	height: number;
	/** Packed luma-ish value per pixel (channel average), 0…255. */
	data: Float32Array;
}

/** Box-downsamples to `maxWidth` so the shift search stays under a few tens of millions of ops. */
function downsample(bitmap: Bitmap, maxWidth: number): Gray {
	const scale = Math.max(1, Math.floor(bitmap.width / maxWidth));
	const width = Math.floor(bitmap.width / scale);
	const height = Math.floor(bitmap.height / scale);
	const data = new Float32Array(width * height);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			let sum = 0;
			let count = 0;
			for (let sy = 0; sy < scale; sy += 1) {
				for (let sx = 0; sx < scale; sx += 1) {
					const p = ((y * scale + sy) * bitmap.width + (x * scale + sx)) * 4;
					sum += bitmap.data[p]! + bitmap.data[p + 1]! + bitmap.data[p + 2]!;
					count += 3;
				}
			}
			data[y * width + x] = sum / count;
		}
	}
	return { width, height, data };
}

/**
 * Searches ±`radius` pixels (in downsampled space, so a 1920-wide page searches about ±16 real
 * pixels) and returns the offset with the lowest mean difference. A near-zero result with a
 * meaningful `meanAfter` drop means the whole render is translated, not that a widget is wrong.
 */
export function bestShift(a: Bitmap, b: Bitmap, radius = 4, maxWidth = 480): Shift {
	const ga = downsample(a, maxWidth);
	const gb = downsample(b, maxWidth);
	const width = Math.min(ga.width, gb.width);
	const height = Math.min(ga.height, gb.height);

	const meanAt = (dx: number, dy: number): number => {
		let sum = 0;
		let count = 0;
		for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y += 1) {
			for (let x = Math.max(0, -dx); x < Math.min(width, width - dx); x += 1) {
				sum += Math.abs(ga.data[y * ga.width + x]! - gb.data[(y + dy) * gb.width + (x + dx)]!);
				count += 1;
			}
		}
		return count ? sum / count : Number.POSITIVE_INFINITY;
	};

	let best = { dx: 0, dy: 0, mean: meanAt(0, 0) };
	for (let dy = -radius; dy <= radius; dy += 1) {
		for (let dx = -radius; dx <= radius; dx += 1) {
			if (dx === 0 && dy === 0) continue;
			const mean = meanAt(dx, dy);
			if (mean < best.mean) best = { dx, dy, mean };
		}
	}
	const pixelsPerStep = Math.max(1, Math.floor(a.width / Math.max(1, ga.width)));
	return { dx: best.dx * pixelsPerStep, dy: best.dy * pixelsPerStep, meanBefore: meanAt(0, 0), meanAfter: best.mean };
}
