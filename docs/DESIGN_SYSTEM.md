# Spendime interface guide

## Design for a friend using Spendime alone

Lead with the question a screen answers. On a dashboard, make period and
currency obvious and give totals a path to their underlying entries. In
Transactions, show what moved, which account changed and how the entry affects
reports before presenting advanced actions. Explain the effect of a correction
before confirmation. These are review goals for new work.

Test discoverability with a task such as “Find why spending changed this
month.” Let a friend try without coaching. Record where they hesitate and
whether they can explain the result. Use synthetic amounts in shared notes.

## Choose the surface

| Surface | Start here | Scope |
|---|---|---|
| Signed-in Experimental (default) | [Home](../src/client/ExperimentalHome.tsx), [styles](../src/client/experimental.css) | Scope rules to `.experimental`. It builds on the shared shell. |
| Signed-in New | [Interface](../src/client/newInterface/Interface.tsx), [shared shell styles](../src/client/newInterface/interface.css) | Changes here reach both modes. |
| Public pages | [PublicLayout](../src/client/public/PublicLayout.tsx), [public styles](../src/client/public/public.css) | Keep public copy and previews consistent with available features. |

Both signed-in modes share data and routes. The preference is per user on
the current device. See [frontend](frontend.md) for fallback behavior.

## Build a screen

- Use the [Tailwind theme](../tailwind.config.ts) and semantic colors.
  Use canvas behind surface cards, ink for primary text, muted for supporting
  text and brand for emphasis. Signed-in screens override accent and muted and
  define a green action color. Keep the Inter/system sans stack.
- Compose [shared controls](../src/client/components/ui.tsx). Card supplies
  responsive padding and rounded corners. Use Field with Input or Select for
  associated labels and errors. Use Button variants for hierarchy and Modal
  for dialogs. Reuse empty, loading and retry states.
- Keep currency visible near totals. Use [money helpers](../src/client/utils/money.ts)
  for display and [chart adapter](../src/client/utils/chartAdapter.ts) for
  approximate plot coordinates. Keep exact values accessible in text.
  Pair status colors with words or signs.
- Use [language helpers](../src/client/i18n.tsx) and [Bulgarian copy](../src/client/bg.ts).
  Keep user-entered names intact. Test long labels and large balances.

## Review a change

Check narrow screens at 320 and 390 px and a desktop at 1440 px. Verify
navigation clearance, safe areas, scrollable dialogs, keyboard focus and
return focus after closing. Check both languages and both affected modes.
Use `npm run test:client` alongside visual checks.

Current references are in [implemented](implemented/home.png), next to the
approved [prototype](redesign/home.png). Files under `experimental-screens`
show earlier interfaces under their original names.
