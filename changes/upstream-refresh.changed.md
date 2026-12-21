- **The `react-view-transitions` skill renames its full guide to `REFERENCE.md`.** It was `AGENTS.md`.
  This follows upstream.
- **`react-reviewer` also covers `.ts` and `.js` files that import React.**
- **`develop` names the mock-drift anti-pattern.** A mock must behave as the real dependency does.
- **`wayfinder` and `brainstorm` close their gaps.** A research ticket blocks the grilling ticket
  that discusses it. A map is not done while **Not yet specified** has fog. An interview does not
  end while a fact is still to be looked up.
- **`brainstorm` asks less for a small change.** When the whole change fits in one message, it shows
  the exact lines and needs one yes. Deletions, public interfaces and sensitive changes keep the full
  interview. It states a plain reason as its reading instead of asking it.
- **A plan run in parallel slices never integrates on `main`.** It also runs the plan's
  whole-change check before the final review, and its report lists every finding left unfixed.
