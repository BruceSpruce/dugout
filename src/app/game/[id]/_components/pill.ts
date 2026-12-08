// Pill button class of the flashscore-style switches (league table tabs, league tabs). Plain
// module, so server and client components share it.

export const pillClass = (active: boolean) =>
	`rounded-full px-3 py-1 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
		active
			? "bg-primary text-primary-foreground"
			: "bg-surface-muted text-foreground hover:bg-border"
	}`;
