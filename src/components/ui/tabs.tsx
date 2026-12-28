"use client";

import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

export type TabItem = { id: string; label: ReactNode; content: ReactNode };

type TabsProps = {
	tabs: TabItem[];
	/** Controlled active tab id; with `onValueChange` the parent owns the state. */
	value?: string;
	onValueChange?: (id: string) => void;
	/** Initial tab when uncontrolled (default: the first). */
	defaultValue?: string;
	className?: string;
	/** Extra classes of the tab panel, e.g. `flex-1 overflow-y-auto` for a panel scrolling inside. */
	panelClassName?: string;
};

export function Tabs({
	tabs,
	value,
	onValueChange,
	defaultValue,
	className,
	panelClassName,
}: TabsProps) {
	const uid = useId();
	const [inner, setInner] = useState(defaultValue ?? tabs[0]?.id);
	const requested = value ?? inner;
	// The requested tab may have left `tabs` (e.g. a hidden ranking): fall back to the first.
	const active = tabs.some((t) => t.id === requested) ? requested : tabs[0]?.id;

	const select = (id: string) => {
		if (value === undefined) setInner(id);
		onValueChange?.(id);
	};
	const tabId = (id: string) => `${uid}-tab-${id}`;
	const panelId = (id: string) => `${uid}-panel-${id}`;

	const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
		let target: number;
		if (e.key === "ArrowRight") target = (index + 1) % tabs.length;
		else if (e.key === "ArrowLeft")
			target = (index - 1 + tabs.length) % tabs.length;
		else if (e.key === "Home") target = 0;
		else if (e.key === "End") target = tabs.length - 1;
		else return;
		e.preventDefault();
		const next = tabs[target];
		if (!next) return;
		select(next.id);
		document.getElementById(tabId(next.id))?.focus();
	};

	const current = tabs.find((t) => t.id === active);

	return (
		<div className={className ? `flex flex-col ${className}` : "flex flex-col"}>
			<div className="flex flex-wrap gap-1" role="tablist">
				{tabs.map((t, i) => {
					const selected = t.id === active;
					return (
						<button
							aria-controls={selected ? panelId(t.id) : undefined}
							aria-selected={selected}
							className={`focus-visible:ring-ring rounded-full px-3 py-1 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none ${
								selected
									? "bg-primary text-primary-foreground"
									: "bg-surface-muted text-foreground hover:bg-border"
							}`}
							id={tabId(t.id)}
							key={t.id}
							onClick={() => select(t.id)}
							onKeyDown={(e) => onKeyDown(e, i)}
							role="tab"
							tabIndex={selected ? 0 : -1}
							type="button"
						>
							{t.label}
						</button>
					);
				})}
			</div>
			{current ? (
				<div
					aria-labelledby={tabId(current.id)}
					className={
						panelClassName ? `min-h-0 pt-2 ${panelClassName}` : "min-h-0 pt-2"
					}
					id={panelId(current.id)}
					role="tabpanel"
				>
					{current.content}
				</div>
			) : null}
		</div>
	);
}
