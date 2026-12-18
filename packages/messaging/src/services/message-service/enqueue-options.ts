import type { EnqueueOptions } from './ports';

/**
 * The call's options over the adapter's defaults, `trace` dropped (it never reaches the driver's job
 * options). Shared by every adapter, so all of them resolve options the same way.
 */
export function mergeEnqueueOptions(
    defaults: Omit<EnqueueOptions, 'trace'> | undefined,
    options: EnqueueOptions | undefined,
): Omit<EnqueueOptions, 'trace'> {
    const { trace: _trace, ...own } = options ?? {};
    // An explicit `undefined` in the call must not erase a default.
    const defined = Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined));
    return { ...(defaults ?? {}), ...defined };
}
