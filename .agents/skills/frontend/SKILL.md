---
name: frontend
description: >-
  Frontend rules for TH Studio's Next.js app: design tokens, editorial-minimalist style,
  Server Actions with useHandleAction, components, forms and responsive layout. Use when
  working in apps/web, packages/ui or packages/frontend-lib, or when asked to build,
  design, review or restyle any page, component or UI.
---

# Frontend rules (Next.js + UX)

UX comes first: clear flows, obvious affordances, low friction. Immediate feedback (hover, active, skeletons, toasts) is mandatory; skeletons and optimistic UI beat raw speed. Error copy is human and says how to fix the problem.

Related skills: `a11studio-design` (art direction for public pages and the **editorial kit** in `packages/ui/src/components/custom/editorial.tsx`; read it and its `references/editorial-kit.md` before building or restyling any public page or component), `accessibility` (WCAG, keyboard, ARIA), `marketing-seo-ux` (public pages, metadata, structured data), `logging` (server-side log lines). For layout, spacing and tone details read `references/design-language.md`.

## Style in one paragraph

Editorial minimalist, light and dark: pages **breathe**, chrome is quiet, uploaded art is the focus. **Poppins is the only typeface** (`src/font.ts`; never add a serif). **Zero border-radius** (no `rounded-*` except `rounded-full` on functionally circular controls). **Accent** (scarlet `#ED2100`, `--color-accent`) is rationed to primary CTAs and deliberate emphasis, never fills, borders or links. One primary action and one focal point per view.

- **Public pages** (everything outside `(atelier)`) use the art-publication look: `SECTION / 001` labels, hairlines, large light headlines, italic standfirsts, no cards, badges or boxed panels. Build them from the editorial kit (`EditorialHeader`, `EditorialChapter`, `editorialHeadlineClass`, `EDITORIAL_*_CLASS`); don't re-type its classes.
- **Atelier** keeps its app UI (cards, `surface-card`, chips). When a component is shared with atelier, add the editorial look as an opt-in prop/variant and leave the default alone.
- **Typography gotcha:** global `p` and `h1`–`h6` rules in `globals.css` are unlayered and beat utilities. Any typographic class on a `p`/`h*` needs `!` (`text-lg!`, `font-normal!`); the kit's classes already have it.

## Tokens

All colours come from `packages/ui/src/styles/globals.css`. **Never hardcode hex or px values**; use the variables or their Tailwind aliases. Dark mode remaps automatically via `.dark`.

| Purpose | Token | Tailwind |
|---|---|---|
| Page background | `--color-bg` | `bg-bg` |
| Card / raised surface | `--color-fg` | `bg-fg` |
| Chip / hover fill | `--color-fg-1` | `bg-fg-1` |
| Card border | `--color-fg-2` | `border-fg-2` |
| Primary / secondary text | `--color-text` / `--color-text-muted` | `text-text` / `text-text-muted` |
| Accent (rationed) | `--color-accent` | `bg-accent`, `text-accent` |
| Borders | `--color-border` / `--color-border-em` | `border-border` / `border-border-em` |
| Status | `--color-{success,error,warning,info}` and `-fg` | `text-success`, `bg-success-fg`, … |

App-UI cards (atelier, dialogs) use `surface-card` / `surface-card-strong`; public pages use hairlines (`border-t border-border`) and space instead. Shadows: `--shadow-soft` (cards), `--shadow-strong` (modals, dropdowns). Never use colour as the only differentiator.

## Layout and components

- **Server Components by default**; `use client` only when needed. Pages stay thin, business logic outside UI components.
- **Mobile first**, `min-width` queries. Breakpoints in `globals.css`: `phone` 480, `phone-lg` 640, `tablet` 768, `tablet-lg` 1024, `laptop` 1280, `desktop` 1536, `desktop-lg` 1920, `ultrawide` 2560. No horizontal scroll at any breakpoint; nav collapses gracefully.
- Spacing on the Tailwind 4px scale, **defaulting upward** (`gap-6`, `gap-8`, `py-16`, `py-20`). Group related items tightly, separate unrelated ones generously.
- **Images**: always `next/image` (`fill` + `sizes` + `relative` parent, or explicit `width`/`height`), WebP, lazy by default.
- **Performance**: no CLS (skeletons, explicit dimensions). LCP < 2.5 s, CLS < 0.1, INP < 200 ms.
- **Buttons**: hierarchy primary > secondary > ghost; accent only on primary. Touch target ≥ 44×44 px. Show hover, focus, active, disabled. Label the action ("Save changes", not "Submit"). Destructive actions need confirmation.
- **Forms**: visible labels (a placeholder is not a label), inline validation on blur, correct `type` and `autocomplete`, errors that say what went wrong and how to fix it.
- **States**: every empty state has a message and a next action; loading states show progress.

## Server Actions (priority)

**Always use the `useHandleAction` hook**; never manage `isPending`/`error` by hand.

- Hook: `apps/web/src/modules/auth/hooks/useHandleAction.ts`; return type `ActionReturn<T, K>` (`@repo/common-lib/types/response`).
- Server actions may log via `@/lib/logging/logger`. `@repo/backend-lib` and `@repo/logging` are server-only: never import them, or a module that does, from a `"use client"` file (logging reaches web code only through `@/lib/logging/logger`). Web code never imports `@repo/messaging`, `@repo/media-compute` or `@repo/payments`.

```ts
const { handleSubmit, isPending, errors } = useHandleAction({
  action: loginServerAction,
  afterAction: async (result) => { if (result.data) router.push('/dashboard'); },
});
```

## React: effects, rerenders, feedback

- No `useEffect` for derived state: derive during render, or reset with a `key` or a render-time check (see `useLiveMedia` in the library). Effects are for subscriptions, timers, DOM work and reacting to an action result, with cleanup.
- No server-action reads on mount: pass the data from the server.
- React Compiler is off. Memoize context values and list derivations that many cards consume (`useMemo`, `useCallback`); skip memoization that prevents no rerender.
- Keep selection state as ids and derive the rows, so it never goes stale.
- **Shared state: consider a context, but not for everything.** When several components in one subtree share the same data *and* logic (a record plus its flows, a multi-step section, a tile and the drawer that edits it), put it in a scoped provider with a `useX()` hook that throws outside it, instead of building a big object in one component and passing it down as a prop. Examples: `EditMediaProvider` / `useEditMedia` (library tile + editor drawer + portfolio board), `FirstMinutesProvider` (landing steps). Scope the provider to the smallest subtree that needs it (key it by id when the subject changes), group its value by concern, and support a controlled mode (`open` / `onOpenChange`) when a parent must drive it. **Don't** use a context for data one or two levels down (pass props), for state only one component uses, for server data a Server Component can pass, or as a global store for unrelated things.
- The user always knows what is going on: busy items are locked and left out of bulk selection; bulk actions report counts, partial failures and queued outcomes; destructive actions on non-empty containers ask for explicit confirmation; API 4xx messages reach the user.

## Code

Domain-based file names (`user.utils.ts`, not `utils.ts`). Never import from `apps/api`.

## Audit checklist

- [ ] Only design tokens, no hex/px literals; app-UI cards use `surface-card*`, public pages none
- [ ] Public page built from the editorial kit (no copied label/headline/standfirst strings); `!` on any hand-styled `p`/`h*`; atelier untouched
- [ ] No `rounded-*` (except circular controls); accent only on CTAs and deliberate emphasis
- [ ] Layout breathes: generous section padding, constrained prose, no cramped grids; one focal point
- [ ] One clear primary CTA above the fold; text ≥ 16 px at ≥ 4.5:1 contrast
- [ ] Keyboard-usable, visible focus, alt text (see `accessibility`)
- [ ] No CLS, no horizontal scroll on mobile; nav shows active state
- [ ] Forms have visible labels and helpful errors
- [ ] Every Server Action goes through `useHandleAction`

When generating UI: structure first (does it breathe?), then tokens, then states (hover, focus, active, disabled, loading, empty, error), then check keyboard, mobile, dark mode and slow network. Say so if a decision trades one principle for another.
