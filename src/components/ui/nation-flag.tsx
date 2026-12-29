import { flagEmoji, flagImage } from "~/i18n/nationality";

/**
 * The flag of a nationality code at the size of the text around it: an emoji, or a local picture
 * where there is none; nothing for an unknown code. Decorative: the country name stands next to it
 * or in the label of its parent.
 */
export function NationFlag({ code }: { code: string | null }) {
	const image = flagImage(code);
	if (image === null) return flagEmoji(code);
	return (
		// biome-ignore lint/performance/noImgElement: tiny local SVG, nothing to optimise
		<img alt="" className="nation-flag" height={40} src={image} width={60} />
	);
}
