import type { ReactNode } from "react";

type PanelProps = {
	/** Heading slot; nothing is rendered without it. */
	title?: ReactNode;
	/** Body scrolls inside the panel (the panel must get a bounded height from its parent). */
	scroll?: boolean;
	className?: string;
	children: ReactNode;
};

export function Panel({ title, scroll, className, children }: PanelProps) {
	const base =
		"flex flex-col rounded-lg border border-border bg-surface p-3 text-foreground";
	return (
		<section className={className ? `${base} ${className}` : base}>
			{title ? (
				<h2 className="text-muted-foreground mb-2 text-sm font-semibold">
					{title}
				</h2>
			) : null}
			<div className={scroll ? "min-h-0 overflow-y-auto" : undefined}>
				{children}
			</div>
		</section>
	);
}
