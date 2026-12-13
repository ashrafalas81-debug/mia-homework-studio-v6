# Homework agent implementation plan

1. Separate the chat view, controlled project brief, file operations, source lookup, review and project delivery. Keep existing engines and direct URLs usable.
2. Classify common requests locally. For unstructured briefs use the server's fast model to extract explicit settings only. Never let a document trigger an operation. Keep personal cover fields local to the project and exclude them from routing.
3. Ask for missing details in stages. Preserve corrections, uploaded text and explicit choices. Allow skipping optional details. Show a plan before starting generation.
4. Persist the unfinished project brief locally. Keep completed projects in the existing project store. Connect delivery to live project state, validate completeness and expose download and next actions.
5. Validate intent and brief parsing, cancellation and recovery. Test mobile flows, exports and the production build before deploying. Separate simulated provider results from live checks.
