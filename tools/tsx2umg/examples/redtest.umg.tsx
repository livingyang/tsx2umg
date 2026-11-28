import { definePage } from '../src/page.ts';
export default definePage({
	name: 'RedTest',
	design: { width: 512, height: 512 },
	root: (
		<canvas name="Root">
			<image name="Img" src="T_Red" slot={{ anchors: [0, 0, 1, 1], offsets: [0, 0, 0, 0] }} />
		</canvas>
	),
});
