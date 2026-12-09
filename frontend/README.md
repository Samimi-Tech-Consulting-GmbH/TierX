# TierX frontend

Install lockfile-pinned dependencies with `npm ci`, then use
`npm run dev` for local development. Set `NEXT_PUBLIC_TIERX_API_URL` to the URL
of your local TierX API. Use `npm test`, `npm run lint`, and `npm run build`
to validate changes.

## Design tokens

Edit `src/styles/tierx-tokens.json` and run `npm run design:tokens`.
The generated CSS is checked by `npm test`, along with the contrast of the
defined text, fill, control-border and focus pairs. Use the semantic classes
defined in `src/styles/tierx-theme.css` rather than local palette literals.
Use tonal containers for status and emphasis, with a matching foreground and
a visible label. Workflow context uses a distinct violet treatment plus labels
or dashed links; it does not represent an execution outcome.
