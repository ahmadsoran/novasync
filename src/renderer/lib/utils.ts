import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/**
 * Merges Tailwind class names, resolving conflicting utilities.
 *
 * @param inputs - Class values to combine.
 * @returns A single className string.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

