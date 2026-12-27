// Geographic groups of one tier: which club plays in which regional group.
// Pure module: no imports outside src/engine/.

export type GeoPoint = { lat: number; lon: number };

export type GeoClub = GeoPoint & { clubId: number };

/** A group with its fixed centre and number of clubs. */
export type GeoGroup = GeoPoint & { leagueApiId: number; size: number };

const METRES_PER_DEGREE = 111_195;
/** A degree of longitude is this much of a degree of latitude at 40° N, the middle of Spain. */
const LONGITUDE_SCALE = Math.cos((40 * Math.PI) / 180);

/**
 * Squared distance in whole square metres on a flat map of Spain. An integer, so sums of a tier are
 * exact and equal distances really tie.
 */
export function squaredDistance(a: GeoPoint, b: GeoPoint): number {
	const y = (a.lat - b.lat) * METRES_PER_DEGREE;
	const x = (a.lon - b.lon) * METRES_PER_DEGREE * LONGITUDE_SCALE;
	return Math.round(x * x + y * y);
}

/**
 * League of every club with the smallest possible sum of squared distances to the group centres at
 * the given group sizes, so no swap of clubs (two or a longer cycle) makes it smaller. Independent
 * of the input order: clubs are placed by ascending id. Throws when the sizes do not add up to the
 * number of clubs, or a club or group is given twice.
 */
export function assignGroups(
	clubs: readonly GeoClub[],
	groups: readonly GeoGroup[],
): Map<number, number> {
	const places = groups.reduce((sum, g) => sum + g.size, 0);
	if (places !== clubs.length) {
		throw new Error(
			`geo-groups: ${clubs.length} clubs for ${places} places in the groups`,
		);
	}
	if (
		new Set(clubs.map((c) => c.clubId)).size !== clubs.length ||
		new Set(groups.map((g) => g.leagueApiId)).size !== groups.length
	) {
		throw new Error("geo-groups: a club or a group is given twice");
	}
	const slots = [...groups]
		.sort((a, b) => a.leagueApiId - b.leagueApiId)
		.map((group) => ({ group, members: [] as GeoClub[] }));

	// Shortest augmenting paths: a new club enters a group, which may pass a member on to another
	// one, until a group with a free place is reached. Every step keeps the assignment optimal.
	for (const club of [...clubs].sort((a, b) => a.clubId - b.clubId)) {
		const paths = slots.map((slot) => ({
			slot,
			cost: squaredDistance(club, slot.group),
			/** The member of another group who comes instead of `club`, on the best path so far. */
			via: undefined as { from: number; member: GeoClub } | undefined,
		}));
		for (let changed = true; changed; ) {
			changed = false;
			paths.forEach((path, from) => {
				for (const target of paths) {
					if (target === path) continue;
					for (const member of path.slot.members) {
						const cost =
							path.cost +
							squaredDistance(member, target.slot.group) -
							squaredDistance(member, path.slot.group);
						if (cost < target.cost) {
							target.cost = cost;
							target.via = { from, member };
							changed = true;
						}
					}
				}
			});
		}
		let end = paths
			.filter((p) => p.slot.members.length < p.slot.group.size)
			.reduce((best, p) => (p.cost < best.cost ? p : best));
		while (end.via) {
			const { from, member } = end.via;
			const source = paths[from] as (typeof paths)[number];
			end.slot.members.push(member);
			source.slot.members.splice(source.slot.members.indexOf(member), 1);
			end = source;
		}
		end.slot.members.push(club);
	}

	return new Map(
		slots
			.flatMap(({ group, members }) =>
				members.map((c): [number, number] => [c.clubId, group.leagueApiId]),
			)
			.sort((a, b) => a[0] - b[0]),
	);
}
