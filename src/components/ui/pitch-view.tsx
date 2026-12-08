import type { ReactNode } from "react";
import type { FormationId, Role } from "~/engine/tactics";
import { pitchName, pitchRows } from "./pitch-layout";

type PitchViewProps = {
	formation: FormationId;
	/** Content of one slot; `index` is the slot index of the formation, `role` its role. */
	renderSlot: (index: number, role: Role) => ReactNode;
	/** `sm` = compact preview (match screen). */
	size?: "md" | "sm";
	className?: string;
};

const PITCH_PADDING = { md: "gap-3 p-3", sm: "gap-1.5 p-1.5" } as const;

/** Grass with a half-way line (top) and a penalty box at the goalkeeper end (bottom); rows spread evenly. */
export function PitchView({
	formation,
	renderSlot,
	size = "md",
	className,
}: PitchViewProps) {
	const base = `bg-pitch text-pitch-foreground border-pitch-line relative flex flex-col justify-around overflow-hidden rounded-lg border-2 ${PITCH_PADDING[size]}`;
	return (
		<div className={className ? `${base} ${className}` : base}>
			<div
				aria-hidden="true"
				className="border-pitch-line pointer-events-none absolute inset-x-0 top-0 mx-auto h-1/6 w-1/4 rounded-b-full border-2 border-t-0"
			/>
			<div
				aria-hidden="true"
				className="border-pitch-line pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-1/5 w-3/5 border-2 border-b-0"
			/>
			{pitchRows(formation).map((row) => (
				<div
					className="relative flex justify-around gap-1"
					key={`${row.role}-${row.indices[0]}`}
				>
					{row.indices.map((i) => (
						<div
							className="flex max-w-20 min-w-0 flex-1 justify-center"
							key={i}
						>
							{renderSlot(i, row.role)}
						</div>
					))}
				</div>
			))}
		</div>
	);
}

type PlayerIconProps = {
	/** Text in the circle (overall). */
	label: ReactNode;
	/** Full player name; null = empty slot (shown as "—"). */
	name: string | null;
	/** Role abbreviation shown before the caption; comes from the view (localised). */
	role?: string;
	/** Highlight (out of position, unavailable). */
	muted?: boolean;
	size: "md" | "sm";
};

const CIRCLE = {
	md: "size-11 text-sm",
	sm: "size-7 text-2xs",
} as const;

const CAPTION = { md: "text-xs", sm: "text-2xs" } as const;

/** Round player marker with the overall inside and the short name below. */
export function PlayerIcon({
	label,
	name,
	role,
	muted,
	size,
}: PlayerIconProps) {
	const caption = name ? pitchName(name) : "—";
	return (
		<div className="flex max-w-full min-w-0 flex-col items-center gap-0.5">
			<div
				className={`bg-player-icon text-player-icon-foreground border-pitch-line flex items-center justify-center rounded-full border-2 font-bold tabular-nums ${CIRCLE[size]} ${muted ? "opacity-60" : ""}`}
			>
				{label}
			</div>
			<div
				className={`text-pitch-foreground w-full truncate text-center leading-tight font-medium ${CAPTION[size]} ${muted ? "text-danger" : ""}`}
				title={name ?? undefined}
			>
				{role ? (
					<span className="text-2xs mr-0.5 font-bold opacity-70">{role}</span>
				) : null}
				{caption}
			</div>
		</div>
	);
}
