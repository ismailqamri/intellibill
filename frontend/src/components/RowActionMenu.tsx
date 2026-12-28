import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { EllipsisVertical, LoaderCircle } from "lucide-react";
import styles from "./row-action-menu.module.css";

export type RowAction = {
  label: string;
  disabled?: boolean;
  destructive?: boolean;
} & ({ href: string } | { onSelect: () => void });

type Props = {
  label: string;
  actions: (RowAction | false)[];
  busyLabel?: string;
};

export default function RowActionMenu({ label, actions, busyLabel }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initialItem = useRef<"first" | "last">("first");
  const [open, setOpen] = useState(false);
  const items = actions.filter((action): action is RowAction => action !== false);

  useEffect(() => {
    if (!open) return;

    function dismissOnScroll(event: Event) {
      const target = event.target;
      if (target instanceof Node && menu.current?.contains(target)) return;
      menu.current?.hidePopover();
    }

    function dismissOnResize() {
      menu.current?.hidePopover();
    }

    window.addEventListener("scroll", dismissOnScroll, true);
    window.addEventListener("resize", dismissOnResize);
    return () => {
      window.removeEventListener("scroll", dismissOnScroll, true);
      window.removeEventListener("resize", dismissOnResize);
    };
  }, [open]);

  function positionMenu(element: HTMLDivElement) {
    const anchor = trigger.current?.getBoundingClientRect();
    if (!anchor) return;

    const { clientWidth, clientHeight } = document.documentElement;
    const gutter = 8;
    const gap = 4;
    const width = Math.min(192, clientWidth - gutter * 2);
    const below = clientHeight - anchor.bottom - gap - gutter;
    const above = anchor.top - gap - gutter;
    const placeAbove = below < items.length * 40 + 10 && above > below;

    element.style.width = `${width}px`;
    element.style.left = `${Math.max(gutter, Math.min(anchor.right - width, clientWidth - width - gutter))}px`;
    element.style.top = placeAbove ? "auto" : `${anchor.bottom + gap}px`;
    element.style.bottom = placeAbove ? `${clientHeight - anchor.top + gap}px` : "auto";
    element.style.maxHeight = `${Math.max(0, placeAbove ? above : below)}px`;
  }

  function closeAndFocusTrigger() {
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }

  function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      closeAndFocusTrigger();
      return;
    }

    const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const current = options.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = (current + 1) % options.length;
        break;
      case "ArrowUp":
        next = (current - 1 + options.length) % options.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = options.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    options[next]?.focus();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        popoverTarget={id}
        aria-label={busyLabel ? `${label}, ${busyLabel}` : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onKeyDown={(event) => {
          if (event.key === "Tab" || event.key === "Escape") {
            if (menu.current?.matches(":popover-open")) {
              if (event.key === "Escape") event.preventDefault();
              closeAndFocusTrigger();
            }
            return;
          }
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          initialItem.current = event.key === "ArrowUp" ? "last" : "first";
          menu.current?.showPopover();
        }}
      >
        {busyLabel
          ? <LoaderCircle className={styles.spinner} size={18} aria-hidden="true" />
          : <EllipsisVertical size={18} aria-hidden="true" />}
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={label}
        popover="auto"
        className={styles.menu}
        onBeforeToggle={(event) => {
          if (event.newState === "open") positionMenu(event.currentTarget);
        }}
        onToggle={(event) => {
          const isOpen = event.newState === "open";
          setOpen(isOpen);
          if (!isOpen) return;

          const options = event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]');
          options[initialItem.current === "last" ? options.length - 1 : 0]?.focus();
          initialItem.current = "first";
        }}
        onKeyDown={handleMenuKey}
      >
        {items.map((action) => (
          "href" in action ? (
            <Link
              key={action.label}
              className={styles.item}
              role="menuitem"
              tabIndex={-1}
              href={action.href}
              onClick={closeAndFocusTrigger}
              onKeyDown={(event) => {
                if (event.key === " ") {
                  event.preventDefault();
                  event.currentTarget.click();
                }
              }}
            >
              {action.label}
            </Link>
          ) : (
            <button
              key={action.label}
              type="button"
              className={styles.item}
              role="menuitem"
              tabIndex={-1}
              aria-disabled={action.disabled || undefined}
              data-destructive={action.destructive || undefined}
              onClick={() => {
                if (action.disabled) return;
                closeAndFocusTrigger();
                action.onSelect();
              }}
            >
              {action.label}
            </button>
          )
        ))}
      </div>
    </>
  );
}
