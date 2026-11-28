/**
 * The whitelist, as a global JSX namespace.
 *
 * Lowercase keys are required: TypeScript consults `JSX.IntrinsicElements` only for lowercase
 * tag names, so `<canvas>` / `<text>` are checked here while `<Canvas>` would be resolved as a
 * component value and slip past the whitelist entirely.
 *
 * Every entry maps 1:1 to a class in TSX2UMGBuilder::ResolveWidgetClass. Type-only file: never
 * imported at runtime.
 */

import type {
	ButtonProps,
	ChildEntry,
	ContainerProps,
	ImageProps,
	SpacerProps,
	TextProps,
} from './jsx-runtime.ts';

declare global {
	namespace JSX {
		/** A JSX expression is one child entry: its panel slot plus the widget. */
		interface Element extends ChildEntry {}

		interface ElementChildrenAttribute {
			children: {};
		}

		interface IntrinsicElements {
			/** CanvasPanel — absolute anchors. The usual page root. */
			canvas: ContainerProps;
			/** VerticalBox — children stack top to bottom. */
			vbox: ContainerProps;
			/** HorizontalBox — children run left to right. */
			hbox: ContainerProps;
			/** Overlay — children stack on top of each other. */
			overlay: ContainerProps;
			/** SizeBox — constrains the wrapped child. */
			sizebox: ContainerProps;
			/** Button — no events; gameplay binds by widget name. At most one child. */
			button: ButtonProps;
			/** Image — texture from the assets manifest, stretch / box / border. */
			image: ImageProps;
			/** TextBlock — static or localizable string with an imported font. */
			text: TextProps;
			/** Spacer — fixed-size gap inside a box. */
			spacer: SpacerProps;
		}
	}
}

export {};
