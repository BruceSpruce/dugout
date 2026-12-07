// Club crest: the logo when known, otherwise a coloured circle with the club's initials.

const PALETTE = [
	"bg-badge-1",
	"bg-badge-2",
	"bg-badge-3",
	"bg-badge-4",
	"bg-badge-5",
	"bg-badge-6",
	"bg-badge-7",
	"bg-badge-8",
	"bg-badge-9",
	"bg-badge-10",
];

const SKIP = new Set([
	"fc",
	"cf",
	"afc",
	"sc",
	"ac",
	"as",
	"cd",
	"ud",
	"rc",
	"de",
	"the",
]);

/** Code when set, otherwise 2–3 initials of the name's main words. */
export function initialsOf(name: string, code: string | null): string {
	if (code) return code.slice(0, 3).toUpperCase();
	const words = name
		.split(/[\s.-]+/)
		.filter((w) => w.length > 0 && !SKIP.has(w.toLowerCase()));
	const picked = words.length > 0 ? words : name.split(/\s+/);
	if (picked.length === 1) return (picked[0] ?? "").slice(0, 3).toUpperCase();
	return picked
		.slice(0, 3)
		.map((w) => w[0] ?? "")
		.join("")
		.toUpperCase();
}

export function ClubBadge({
	clubId,
	name,
	code,
	logoUrl,
	size = 20,
}: {
	clubId: number;
	name: string;
	code: string | null;
	logoUrl: string | null;
	size?: number;
}) {
	if (logoUrl) {
		return (
			// biome-ignore lint/performance/noImgElement: plain <img> by plan (no next/image, remote crests)
			<img
				alt={name}
				className="inline-block shrink-0 object-contain"
				height={size}
				src={logoUrl}
				// Preflight sets `img { height: auto }`, which would let a tall crest stretch its row.
				style={{ width: size, height: size }}
				width={size}
			/>
		);
	}
	const initials = initialsOf(name, code);
	return (
		<span
			aria-label={name}
			className={`text-badge-foreground inline-flex shrink-0 items-center justify-center rounded-full font-bold ${PALETTE[clubId % PALETTE.length]}`}
			role="img"
			style={{
				width: size,
				height: size,
				fontSize: size * (initials.length > 2 ? 0.36 : 0.45),
			}}
		>
			{initials}
		</span>
	);
}
