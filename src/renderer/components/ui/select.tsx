import * as React from "react"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { cn } from "cn"
import { ChevronDownIcon, CheckIcon, ChevronUpIcon, SearchIcon } from "lucide-react"

/**
 * Keys that must still reach Base UI so list navigation and dismiss keep working
 * while the search field is focused.
 */
const SELECT_NAV_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  "Enter",
  "Escape",
  "Tab",
])

type SelectSearchContextValue = {
  query: string
  setQuery: (query: string) => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
}

const SelectSearchContext = React.createContext<SelectSearchContextValue | null>(
  null
)

/**
 * Reads the select search context when rendered inside {@link Select}.
 *
 * @returns The current query, setter, and search input ref, or `null` outside a Select.
 */
function useSelectSearch() {
  return React.useContext(SelectSearchContext)
}

/**
 * Pulls plain text out of mixed React children so option labels can be filtered.
 *
 * @param node - Label content rendered inside a select item.
 * @returns Concatenated searchable text.
 */
function getSearchableText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") {
    return ""
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(getSearchableText).join(" ")
  }
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode }
    return getSearchableText(props.children)
  }
  return ""
}

/**
 * Converts a select item value into a string used as a secondary search haystack.
 *
 * @param value - The item's `value` prop.
 * @returns A lowercase-friendly string, or an empty string for unsupported values.
 */
function getValueSearchText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") {
    return String(value)
  }
  if (value && typeof value === "object" && "label" in value) {
    return String((value as { label: unknown }).label ?? "")
  }
  return ""
}

/**
 * Returns whether an item should stay visible for the current search query.
 *
 * @param query - Raw search text from the filter input.
 * @param label - Visible item label, including nested text.
 * @param value - Item value used as a fallback match.
 * @returns `true` when the query is empty or appears in the label or value.
 */
function itemMatchesQuery(query: string, label: string, value: unknown) {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return true
  }
  const haystack = `${label} ${getValueSearchText(value)}`.toLowerCase()
  return haystack.includes(needle)
}

/**
 * Select root. Holds search state so the query clears on close and the filter
 * input can take focus when the popup opens.
 *
 * @param props - Base UI Select.Root props, including open-change handlers.
 * @returns The select tree wrapped with search context.
 */
function Select<Value, Multiple extends boolean | undefined = false>({
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: SelectPrimitive.Root.Props<Value, Multiple>) {
  const [query, setQuery] = React.useState("")
  const searchInputRef = React.useRef<HTMLInputElement | null>(null)

  const search = React.useMemo(
    () => ({ query, setQuery, searchInputRef }),
    [query]
  )

  return (
    <SelectSearchContext.Provider value={search}>
      <SelectPrimitive.Root
        onOpenChange={(open, details) => {
          if (open) {
            // Portal may not have committed yet; try again after paint.
            requestAnimationFrame(() => searchInputRef.current?.focus())
          } else {
            setQuery("")
          }
          onOpenChange?.(open, details)
        }}
        onOpenChangeComplete={(open) => {
          if (open) {
            searchInputRef.current?.focus()
          }
          onOpenChangeComplete?.(open)
        }}
        {...props}
      />
    </SelectSearchContext.Provider>
  )
}

/**
 * Groups related items. Empty groups hide themselves after search filtering.
 *
 * @param props - Base UI Select.Group props.
 * @returns A labeled option group.
 */
function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn(
        "scroll-my-1 p-1 [&:not(:has([data-slot=select-item]))]:hidden",
        className
      )}
      {...props}
    />
  )
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("flex flex-1 text-left", className)}
      {...props}
    />
  )
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
        }
      />
    </SelectPrimitive.Trigger>
  )
}

/**
 * Popup list with an optional sticky search field that filters {@link SelectItem}s.
 *
 * @param props - Popup/positioner props plus search UI options.
 * @param props.searchable - When true, shows the filter input. Defaults to true.
 * @param props.searchPlaceholder - Placeholder text for the filter input.
 * @param props.emptyText - Message shown when no items match the query.
 * @returns The portaled select popup.
 */
function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger,
  searchable = true,
  searchPlaceholder = "Search...",
  emptyText = "No results found.",
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  > & {
    searchable?: boolean
    searchPlaceholder?: string
    emptyText?: string
  }) {
  const search = useSelectSearch()
  // Search sits at the top of the popup, so overlapping the trigger would hide it.
  const alignWithTrigger = alignItemWithTrigger ?? !searchable

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignWithTrigger}
        className="isolate z-50"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger={alignWithTrigger}
          className={cn(
            "relative isolate z-50 flex max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) flex-col overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            !searchable && "overflow-x-hidden overflow-y-auto",
            className
          )}
          {...props}
        >
          {searchable && search ? (
            <SelectSearchInput
              placeholder={searchPlaceholder}
              query={search.query}
              onQueryChange={search.setQuery}
              inputRef={search.searchInputRef}
            />
          ) : null}
          <SelectScrollUpButton />
          <SelectPrimitive.List
            data-slot="select-list"
            className={cn(searchable && "min-h-0 flex-1 overflow-x-hidden overflow-y-auto")}
          >
            {children}
            {searchable ? (
              <div
                data-slot="select-empty"
                className="hidden px-2 py-6 text-center text-sm text-muted-foreground [[data-slot=select-list]:not(:has([data-slot=select-item]))]:block"
              >
                {emptyText}
              </div>
            ) : null}
          </SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

/**
 * Sticky search field inside the select popup. Printable keys stay in the input
 * so Base UI typeahead does not steal them; arrow keys still move the highlight.
 *
 * @param props.query - Current filter string.
 * @param props.onQueryChange - Updates the shared search query.
 * @param props.placeholder - Input placeholder.
 * @param props.inputRef - Ref used to focus the field when the popup opens.
 * @returns The search row pinned to the top of the popup.
 */
function SelectSearchInput({
  query,
  onQueryChange,
  placeholder,
  inputRef,
}: {
  query: string
  onQueryChange: (query: string) => void
  placeholder: string
  inputRef: React.RefObject<HTMLInputElement | null>
}) {
  return (
    <div
      data-slot="select-search"
      className="sticky top-0 z-10 flex shrink-0 items-center gap-2 border-b border-border bg-popover px-2"
    >
      <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-8 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          // Clear the filter first; a second Escape still closes the popup.
          if (event.key === "Escape" && query) {
            event.preventDefault()
            event.stopPropagation()
            onQueryChange("")
            return
          }
          if (event.key === "Enter") {
            event.preventDefault()
          }
          if (!SELECT_NAV_KEYS.has(event.key)) {
            event.stopPropagation()
          }
        }}
      />
    </div>
  )
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

/**
 * A selectable option. Hidden when it does not match the current search query.
 *
 * @param props - Base UI Select.Item props.
 * @returns The option row, or `null` when filtered out.
 */
function SelectItem({
  className,
  children,
  label,
  value,
  ...props
}: SelectPrimitive.Item.Props) {
  const search = useSelectSearch()
  const text = label ?? getSearchableText(children)

  if (search && !itemMatchesQuery(search.query, text, value)) {
    return null
  }

  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      label={label ?? text}
      value={value}
      className={cn(
        "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center" />
        }
      >
        <CheckIcon className="pointer-events-none" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronUpIcon
      />
    </SelectPrimitive.ScrollUpArrow>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronDownIcon
      />
    </SelectPrimitive.ScrollDownArrow>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
