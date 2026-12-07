import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function PageShell({
	className,
	children,
}: {
	className?: string;
	children: ReactNode;
}) {
	const base = "bg-background text-foreground";
	return (
		<main className={className ? `${base} ${className}` : base}>
			{children}
		</main>
	);
}

export function BackLink({
	className,
	...rest
}: Omit<ComponentProps<typeof Link>, "className"> & { className?: string }) {
	const base =
		"text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
	return (
		<Link className={className ? `${base} ${className}` : base} {...rest} />
	);
}
