# Pull Pilot interface direction

The user rejected both the flight-desk concept and the subsequent stripped-back
page, which felt like a 2012 website. The current explicit reference is **GitHub:
a familiar developer workspace**.

## Design plan

- Palette: white surface `#ffffff`, cool page background `#f8fafc`, navy
  navigation `#202c3a`, copper actions `#ad482b`, secondary text `#576575`,
  border `#dce2e9`. Copper is a small brand accent, not a theme applied to
  every element. Use semantic red and green for findings and code changes.
- Type: Inter for interface text and JetBrains Mono for code and paths.
  Use 13-16px readable interface type, 30px section headings and a 36-48px
  introduction. Use hierarchy, weight and spacing instead of colored or
  italic headline fragments.
- Layout: a short introduction above a full-width repository workspace.
  Show file navigation, a diff and contextual findings as real, distinct panes.
  Supporting setup uses a light panel with dark command blocks. Provider
  choices and repository capabilities have different layouts, rather than
  identical feature cards or a plain definition list.
- Interaction: every apparent control works. File filtering, file selection,
  keyboard-accessible tabs, a review summary and suggested changes all operate
  on explicitly labelled sample data. Do not imply an actual review ran.

```text
Pull Pilot    Features / Example / Setup               Sign in / Install

Code review before you push.
What it reviews, where the findings appear, and setup actions.

example / api-service                                  Example repository
Handle API errors correctly                            2 findings
Files changed (2) | Review summary (2)
+------------------+-----------------------------+-----------------------+
| Filter files     | src/api/users.ts            | Findings              |
| users.ts         | @@ diff hunk                | Pull Pilot / severity |
| webhooks.ts      | Source with line numbers    | Explanation           |
|                  | Changed line                | [Show suggestion]     |
+------------------+-----------------------------+-----------------------+
Explicit sample-data disclosure

Local setup + copyable commands
Provider panel + repository capabilities
GitHub setup / review limits / FAQ
```

## Constraints

- Keep copy direct. No uppercase slogans, flight metaphors, arbitrary section
  numbers, dotted backgrounds, tilted mockups or animated decorative borders.
- Plain must not mean unstyled: preserve surface hierarchy, deliberate spacing,
  polished controls and a clear visual focus on the review workspace.
- Repository paths, branch names, diff hunks and counts describe actual sample
  content. Do not invent customer metrics, completed review claims or endorsements.
- At tablet widths place findings below the diff; on mobile put the file selector
  above the code. Retain all sample controls and scroll long source lines locally.
- Shared CSS should have a single rule for each component. Do not accumulate
  overrides or accidentally replace a selector that belongs to a grouped rule.

## References and validation

- [GitHub Primer layout](https://primer.style/product/getting-started/foundations/layout/)
- [GitHub Primer typography](https://primer.style/product/getting-started/foundations/typography/)
- [Anthropic frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design)
- [Vercel web-design-guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines)

Check keyboard access, visible focus, mobile overflow, sample controls, copy
controls and navigation. Check runtime behavior without bypassing authentication.
Browser screenshots require an available browser-access host; report that limit
when it is unavailable, and do not operate the user's native browser as a fallback.
