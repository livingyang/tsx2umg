/**
 * Text probe — the same three strings at three sizes, each in a fixed box at a known rect.
 *
 * The anchor probe shows geometry and colour are exact, so whatever is left in the diff has to be
 * text. This page makes the text error measurable: the box origin is known, so the glyph bounding
 * box inside it says whether the baseline is offset by a constant (Slate line box) or proportionally
 * to the size (a points-vs-pixels conversion bug), and whether CJK and Latin drift together.
 */

import { definePage } from '../src/page.ts';

const box = (x: number, y: number, w = 420, h = 72) => ({
	anchors: [0, 0, 0, 0] as [number, number, number, number],
	offsets: [x, y, x + w, y + h] as [number, number, number, number],
});

export default definePage({
	name: 'TextProbe',
	design: { width: 480, height: 480 },
	root: (
		<canvas name="Root">
			<text name="T32" text="HxH" size={32} color="#FFFFFFFF" slot={box(30, 30)} />
			<text name="T48" text="HxH" size={48} color="#FFFFFFFF" slot={box(30, 170)} />
			<text name="T32Cjk" text="组件文字" size={32} color="#FFFFFFFF" slot={box(30, 310)} />
		</canvas>
	),
});
