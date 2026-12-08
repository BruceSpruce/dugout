import type { ReactNode } from "react";

type PanelProps = {
	/** Heading slot; nothing is rendered without it. */
	title?: ReactNode;
	/** Body scrolls inside the panel (the panel must get a bounded height from its parent). */
	scroll?: boolean;
	/** Padding step; default `md` (p-3). */
	padding?: "sm" | "md" | "lg" | "xl";
	/** Extra classes of the body wrapper, e.g. `flex flex-wrap gap-4` for a panel laying out its own children. */
	bodyClassName?: string;
	className?: string;
	children: ReactNode;
};

const PADDING = { sm: "p-2", md: "p-3", lg: "p-4", xl: "p-6" } as const;

export function Panel({
	title,
	scroll,
	padding = "md",
	bodyClassName,
	className,
	children,
}: PanelProps) {
	const base = `flex flex-col rounded-lg border border-border bg-surface ${PADDING[padding]} text-foreground`;
	return (
		<section className={className ? `${base} ${className}` : base}>
			{title ? (
				<h2 className="text-muted-foreground mb-2 text-sm font-semibold">
					{title}
				</h2>
			) : null}
			<div
				className={
					[scroll ? "min-h-0 overflow-y-auto" : "", bodyClassName ?? ""]
						.filter(Boolean)
						.join(" ") || undefined
				}
			>
				{children}
			</div>
		</section>
	);
}
