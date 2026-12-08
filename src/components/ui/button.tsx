import type { ComponentProps } from "react";

export type ButtonVariant =
	| "primary"
	| "secondary"
	| "ghost"
	| "danger"
	| "destructive";
export type ButtonSize = "sm" | "md";

const BASE =
	"inline-flex items-center justify-center rounded-md font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

const VARIANT: Record<ButtonVariant, string> = {
	primary: "bg-primary text-primary-foreground hover:bg-primary/80",
	secondary:
		"border border-border bg-surface text-foreground hover:bg-surface-muted",
	ghost: "text-foreground hover:bg-surface-muted",
	/** Outlined, turns red on hover (delete / remove). */
	danger:
		"border border-border bg-surface text-foreground hover:bg-danger hover:text-surface",
	/** Solid red (confirming a delete). */
	destructive: "bg-danger text-surface hover:bg-danger/80",
};

const SIZE: Record<ButtonSize, string> = {
	sm: "px-2.5 py-1 text-sm",
	md: "px-4 py-2 text-base",
};

/** Class string of a button, also for a Next `<Link>` styled as one. */
export function buttonClass(
	variant: ButtonVariant = "primary",
	size: ButtonSize = "md",
): string {
	return `${BASE} ${VARIANT[variant]} ${SIZE[size]}`;
}

type ButtonProps = ComponentProps<"button"> & {
	variant?: ButtonVariant;
	size?: ButtonSize;
};

export function Button({
	variant,
	size,
	className,
	type = "button",
	...rest
}: ButtonProps) {
	const base = buttonClass(variant, size);
	return (
		<button
			className={className ? `${base} ${className}` : base}
			type={type}
			{...rest}
		/>
	);
}
