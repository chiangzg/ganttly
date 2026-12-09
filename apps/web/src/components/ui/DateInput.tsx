import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/**
 * DateInput — `<input type="date">` that opens the native calendar picker on a
 * click anywhere in the field. Chromium only pops the picker from the small
 * calendar icon (which is nearly invisible in the dark theme — user report
 * 2026-12-09), so we call `showPicker()` for the whole field. Manual typing
 * keeps working, and browsers without `showPicker()` support silently fall
 * back to the native behaviour.
 */
export const DateInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function DateInput({ className, onClick, ...rest }, ref) {
    return (
      <input
        ref={ref}
        type="date"
        className={cn('input', className)}
        onClick={(e) => {
          onClick?.(e);
          try {
            e.currentTarget.showPicker();
          } catch {
            // Unsupported or activation check failed — typing still works.
          }
        }}
        {...rest}
      />
    );
  },
);
