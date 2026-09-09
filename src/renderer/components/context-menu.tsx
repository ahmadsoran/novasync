import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export type ContextMenuItem =
  | {
      type: 'item';
      label: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { type: 'separator' }
  | { type: 'label'; label: string }
  | { type: 'colors'; value: string; colors: readonly string[]; onSelect: (color: string) => void }
  | { type: 'submenu'; label: string; items: ContextMenuItem[] };

/**
 * Fixed-position right-click menu. Closes on outside click or Escape.
 *
 * @param x - Viewport X coordinate.
 * @param y - Viewport Y coordinate.
 * @param items - Menu entries.
 * @param onClose - Dismiss handler.
 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    /**
     * Closes when the click lands outside the menu.
     *
     * @param event - Pointer event.
     */
    function onPointerDown(event: PointerEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose();
      }
    }
    /**
     * Closes on Escape.
     *
     * @param event - Keyboard event.
     */
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const maxX = typeof window !== 'undefined' ? window.innerWidth - 220 : x;
  const maxY = typeof window !== 'undefined' ? window.innerHeight - 16 : y;
  const left = Math.min(x, Math.max(8, maxX));
  const top = Math.min(y, Math.max(8, maxY));

  return (
    <div
      ref={ref}
      role='menu'
      className='fixed z-50 min-w-44 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg'
      style={{ left, top }}>
      {items.map((item, i) => (
        <MenuEntry key={i} item={item} onClose={onClose} />
      ))}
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
    return <div className='my-1 h-px bg-border' />;
  }
  if (item.type === 'label') {
    return (
      <div className='px-2 py-1 font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase'>
        {item.label}
      </div>
    );
  }
  if (item.type === 'colors') {
    return (
      <div className='flex flex-wrap gap-1.5 px-2 py-1.5'>
        {item.colors.map((color) => (
          <button
            key={color}
            type='button'
            aria-label={color}
            onClick={() => {
              item.onSelect(color);
              onClose();
            }}
            className={cn(
              'size-4 rounded-full border border-border',
              item.value === color && 'ring-2 ring-ring ring-offset-1 ring-offset-popover',
            )}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
    );
  }
  if (item.type === 'submenu') {
    return (
      <div className='group relative'>
        <div className='flex cursor-default items-center justify-between rounded-sm px-2 py-1.5 text-sm text-foreground'>
          {item.label}
          <span className='text-muted-foreground'>›</span>
        </div>
        <div className='invisible absolute top-0 left-full z-10 min-w-40 rounded-md border border-border bg-popover p-1 shadow-lg group-hover:visible'>
          {item.items.map((child, i) => (
            <MenuEntry key={i} item={child} onClose={onClose} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <button
      type='button'
      role='menuitem'
      disabled={item.disabled}
      onClick={() => {
        if (item.disabled) return;
        item.onSelect();
        onClose();
      }}
      className={cn(
        'flex w-full rounded-sm px-2 py-1.5 text-left text-sm transition-colors',
        item.danger
          ? 'text-destructive hover:bg-destructive/10'
          : 'text-foreground hover:bg-muted',
        item.disabled && 'pointer-events-none opacity-40',
      )}>
      {item.label}
    </button>
  );
}
