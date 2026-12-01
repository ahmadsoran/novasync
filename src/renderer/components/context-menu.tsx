import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRightIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ContextMenuItem =
  | {
      type: 'item';
      label: string;
      icon?: ReactNode;
      dotColor?: string;
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { type: 'separator' }
  | { type: 'label'; label: string }
  | { type: 'colors'; value: string; colors: readonly string[]; onSelect: (color: string) => void }
  | {
      type: 'submenu';
      label: string;
      icon?: ReactNode;
      disabled?: boolean;
      items: ContextMenuItem[];
    };

/**
 * Fixed-position menu that clamps to viewport bounds and closes on outside click or Escape.
 *
 * @param x - Requested viewport X coordinate.
 * @param y - Requested viewport Y coordinate.
 * @param items - Menu entries.
 * @param onClose - Dismiss handler.
 * @param ignoreElement - Optional trigger element excluded from outside-click dismissal.
 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
  ignoreElement,
  alignBottom,
}: {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  ignoreElement?: HTMLElement | null;
  alignBottom?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
    const preferredTop = alignBottom ? y - rect.height : y;
    const top = Math.max(pad, Math.min(preferredTop, window.innerHeight - rect.height - pad));
    setPos({ left, top });
  }, [x, y, items, alignBottom]);

  useEffect(() => {
    /**
     * Closes when the click lands outside the menu.
     *
     * @param event - Pointer event.
     */
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (ignoreElement && ignoreElement.contains(target)) {
        return;
      }
      if (ref.current && !ref.current.contains(target)) {
        onClose();
      }
    }
    /**
     * Closes on Escape.
     *
     * @param event - Keyboard event.
     */
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, ignoreElement]);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-50 min-w-48 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl ring-1 ring-black/15 animate-in fade-in-0 zoom-in-95 duration-75"
      style={{ left: pos.left, top: pos.top }}
    >
      {items.map((item, i) => (
        <MenuEntry key={i} item={item} onClose={onClose} />
      ))}
    </div>
  );
}

/**
 * Renders a nested submenu that flips horizontally or vertically if near a viewport edge.
 *
 * @param item - Submenu descriptor.
 * @param onClose - Root menu close callback.
 */
function SubmenuEntry({
  item,
  onClose,
}: {
  item: Extract<ContextMenuItem, { type: 'submenu' }>;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [flipLeft, setFlipLeft] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !rowRef.current || !subRef.current) return;
    const rowRect = rowRef.current.getBoundingClientRect();
    const subRect = subRef.current.getBoundingClientRect();
    setFlipLeft(rowRect.right + subRect.width + 8 > window.innerWidth);
    setFlipUp(rowRect.top + subRect.height + 8 > window.innerHeight);
  }, [open]);

  if (item.disabled) {
    return (
      <div className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground opacity-45">
        {item.icon ? <span className="flex size-3.5 shrink-0 items-center justify-center">{item.icon}</span> : null}
        <span className="flex-1 truncate">{item.label}</span>
        <ChevronRightIcon className="size-3.5 shrink-0" />
      </div>
    );
  }

  return (
    <div
      ref={rowRef}
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <div
        className={cn(
          'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-xs text-foreground transition-colors',
          open && 'bg-muted',
        )}
      >
        {item.icon ? (
          <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
            {item.icon}
          </span>
        ) : null}
        <span className="flex-1 truncate">{item.label}</span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </div>
      {open ? (
        <div
          ref={subRef}
          className={cn(
            'absolute z-20 min-w-44 rounded-lg border border-border bg-popover p-1 shadow-xl ring-1 ring-black/15',
            flipLeft ? 'right-full mr-0.5' : 'left-full ml-0.5',
            flipUp ? 'bottom-0' : 'top-0',
          )}
        >
          {item.items.map((child, i) => (
            <MenuEntry key={i} item={child} onClose={onClose} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Renders one context-menu row.
 *
 * @param item - Menu entry.
 * @param onClose - Dismiss after a leaf action.
 */
function MenuEntry({
  item,
  onClose,
}: {
  item: ContextMenuItem;
  onClose: () => void;
}) {
  if (item.type === 'separator') {
    return <div className="my-1 h-px bg-border" />;
  }
  if (item.type === 'label') {
    return (
      <div className="px-2 py-1 font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase">
        {item.label}
      </div>
    );
  }
  if (item.type === 'colors') {
    return (
      <div className="flex flex-wrap gap-1.5 px-2 py-1.5">
        {item.colors.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            onClick={() => {
              item.onSelect(color);
              onClose();
            }}
            className={cn(
              'size-4 rounded-full border border-border transition-transform hover:scale-110',
              item.value === color && 'ring-2 ring-ring ring-offset-1 ring-offset-popover',
            )}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
    );
  }
  if (item.type === 'submenu') {
    return <SubmenuEntry item={item} onClose={onClose} />;
  }
  return (
    <button
      type="button"
      role="menuitem"
      disabled={item.disabled}
      onClick={() => {
        if (item.disabled) return;
        item.onSelect();
        onClose();
      }}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
        item.danger
          ? 'text-destructive hover:bg-destructive/12'
          : 'text-foreground hover:bg-muted',
        item.disabled && 'pointer-events-none opacity-40',
      )}
    >
      {item.dotColor ? (
        <span
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: item.dotColor }}
        />
      ) : item.icon ? (
        <span
          className={cn(
            'flex size-3.5 shrink-0 items-center justify-center',
            item.danger ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {item.icon}
        </span>
      ) : null}
      <span className="flex-1 truncate">{item.label}</span>
      {item.hint ? (
        <span className="ml-2 font-mono text-[0.65rem] text-muted-foreground">{item.hint}</span>
      ) : null}
    </button>
  );
}
