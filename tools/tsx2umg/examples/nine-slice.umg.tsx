/**
 * NineSlice — one white rounded-rect texture, four sizes, four tints.
 *
 * Slate's `Box` draw type is a nine-slice, and its slice sheet is a **fraction of the texture**,
 * not pixels: `FSlateBrush::Margin` is fed into the batcher's UV math directly, so `0.25` on a 64px
 * texture means a 16px corner that also occupies the outer quarter of the widget. Colour still
 * comes from the brush tint, so one white asset serves every palette.
 *
 * That fraction is the thing the web preview has to reproduce, and the reason this page exists:
 * a plain `background-size: 100% 100%` stretch blurs the corners (see PlainStretch).
 *
 * Not included on purpose: `drawAs="border"` (centre omitted). UMG tiles its sides, so it is not a
 * 9-slice of the same slice sheet, and CSS `border-image` cannot carry the brush tint.
 */

import { definePage } from '../src/page.ts';

const at = (x: number, y: number, w: number, h: number) => ({
	anchors: [0, 0, 0, 0] as [number, number, number, number],
	offsets: [x, y, x + w, y + h] as [number, number, number, number],
});

// 0.25 = the 16px corner of a 64px texture, as Slate wants it.
const CARD = { src: 'T_Card', drawAs: 'box' as const, margin: [0.25, 0.25, 0.25, 0.25] as [number, number, number, number] };

export default definePage({
	name: 'NineSlice',
	design: { width: 980, height: 320 },
	root: (
		<canvas name="Root">
			<image name="CardSmall" {...CARD} color="#2D6CDFFF" slot={at(30, 40, 180, 90)} />
			<image name="CardTall" {...CARD} color="#26262EFF" slot={at(240, 30, 260, 250)} />
			<image name="CardWide" {...CARD} color="#6FB3FFFF" slot={at(530, 130, 420, 60)} />
			<image name="CardBig" {...CARD} color="#3A3A42FF" slot={at(530, 30, 420, 80)} />
			{/* Control: the same texture stretched the old way, no nine-slice (corners blur). */}
			<image name="PlainStretch" src="T_Card" slot={at(30, 200, 180, 90)} />
			{/*
			 * Smaller than two corners (2 x 16px = 32px): Slate shrinks the slices to fit and CSS
			 * mask-box-image does the same thing, so both must still agree here. Height-only
			 * underflow (18px tall) is the second shape of that case.
			 */}
			<image name="CardTiny" {...CARD} color="#6FB3FFFF" slot={at(700, 205, 24, 24)} />
			<image name="CardSquat" {...CARD} color="#2D6CDFFF" slot={at(740, 205, 96, 18)} />
		</canvas>
	),
});
