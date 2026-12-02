# Evidence

`npm run evidence` (from `backend/`) writes a timestamped pack here: `run-<timestamp>/` with an `INDEX.md`.

`reference-run-build-environment/` was generated when this project was prepared, so that a
backup evidence path exists for the demo. **It is not your evidence.** Before you submit, run
`npm run evidence` on your own machine. Then add your own screenshots (responsive widths, the
validation, error and recovery states, Operations after failure injection) and your manual or UAT
records, and cite those.

Suggested screenshot names: `ui-desktop-slots.png`, `ui-narrow-form-validation.png`,
`ui-network-error.png`, `ops-transient-recovered.png`, `ops-needs-action.png`, `board-published.png`.
