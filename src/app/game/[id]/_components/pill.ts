// Pill button class of the flashscore-style switches (league table tabs, league tabs). Plain
// module, so server and client components share it.

export const pillClass = (active: boolean) =>
	`rounded-full px-3 py-1 text-sm font-semibold ${
		active
			? "bg-green-500 text-[#071a0e]"
			: "bg-white/10 text-green-100 hover:bg-white/20"
	}`;
