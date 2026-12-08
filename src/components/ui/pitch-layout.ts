import { FORMATIONS, type FormationId, type Role } from "~/engine/tactics";

/** Slot rows from attack down to the goalkeeper: consecutive equal roles share a row. */
export function pitchRows(formation: FormationId) {
	const rows: { role: Role; indices: number[] }[] = [];
	for (const [i, role] of FORMATIONS[formation].entries()) {
		const last = rows[rows.length - 1];
		if (last && last.role === role) last.indices.push(i);
		else rows.push({ role, indices: [i] });
	}
	return rows.reverse();
}

/** Short pitch caption: one word stays, with several the given name (first word) is dropped. */
export function pitchName(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	return (words.length > 1 ? words.slice(1) : words).join(" ");
}
