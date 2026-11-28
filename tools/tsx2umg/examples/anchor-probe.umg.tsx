/**
 * Anchor probe — five solid squares at exact canvas rects, no text.
 *
 * The comparison site reports a small best-shift for pages whose content is laid out from canvas
 * slots. Text cannot answer whether that shift is the render path (render target size, DPI scale,
 * a root inset) or the text metrics themselves, so this page removes text from the question:
 * every square here has a known rect, and both channels must place it at exactly that pixel.
 *
 * Design size is deliberately small so a wrong pixel is visible without measuring 1920 rows.
 */

import { definePage } from '../src/page.ts';

const at = (x: number, y: number, w = 20, h = 20) => ({
	anchors: [0, 0, 0, 0] as [number, number, number, number],
	offsets: [x, y, x + w, y + h] as [number, number, number, number],
});

export default definePage({
	name: 'AnchorProbe',
	design: { width: 480, height: 270 },
	root: (
		<canvas name="Root">
			<border name="M_TL" color="#FF0000FF" slot={at(10, 10)} />
			<border name="M_TR" color="#00FF00FF" slot={at(450, 10)} />
			<border name="M_BL" color="#0000FFFF" slot={at(10, 240)} />
			<border name="M_BR" color="#FFFF00FF" slot={at(450, 240)} />
			<border name="M_C" color="#FF00FFFF" slot={at(230, 125)} />
		</canvas>
	),
});
