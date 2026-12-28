/** The title picture with the game's name in its sky; fills the height of its parent. */
export function TitleArt({ as: Title }: { as: "h1" | "p" }) {
	return (
		<div className="art-frame relative h-full w-full">
			{/* biome-ignore lint/performance/noImgElement: local decorative picture, already sized and compressed */}
			<img
				alt=""
				className="art-picture"
				fetchPriority="high"
				height={1098}
				src="/art/dugout.webp"
				width={2560}
			/>
			<div aria-hidden className="art-scrim" />
			<Title className="art-title font-title font-bold">Dugout</Title>
		</div>
	);
}
