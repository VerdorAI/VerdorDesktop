import * as React from 'react';
import { cn } from '@/lib/utils';

export interface IconBaseProps
  extends Omit<React.SVGProps<SVGSVGElement>, 'width' | 'height' | 'children'> {
  /** Uniform pixel or CSS length for width & height (default 20). */
  size?: number | string;
  viewBox?: string;
  /** Accessible label. When provided, sets role="img" and aria-label; otherwise aria-hidden="true". */
  label?: string;
  children: React.ReactNode;
}

/**
 * Base wrapper for multi-color SVG icons.
 * Preserves internal fill/stroke/gradient colors strictly without applying currentColor overrides.
 */
export const IconBase = React.forwardRef<SVGSVGElement, IconBaseProps>(
  ({ size = 20, viewBox = '0 0 24 24', label, className, children, ...props }, ref) => (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-block shrink-0 select-none', className)}
      {...props}
    >
      {children}
    </svg>
  ),
);
IconBase.displayName = 'IconBase';
