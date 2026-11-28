import { definePage } from '../src/page.ts';

export default definePage({
	name: 'BgTest',
	design: { width: 1920, height: 1080 },
	root: (
		<canvas name="Root">
			<text
				name="Txt_Only"
				text="PROBE"
				size={64}
				color="#FFFFFFFF"
				slot={{ anchors: [0, 0, 0, 0], offsets: [760, 500, 1160, 580] }}
			/>
		</canvas>
	),
});
