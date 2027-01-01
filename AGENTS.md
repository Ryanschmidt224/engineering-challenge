# BuildingSchmidt testing

- For a small change, recommend a quick test and ask Ryan whether he wants a full site test instead. Start the quick checks while waiting. Only start the full suite for a small change if he chooses it. An unattended release uses quick checks for small changes.
- Run `npm run check:quick` and the tests covering the specific change. A failed quick check needs investigation. Ask before expanding to the full suite.
- GitHub uses quick checks for up to eight changed files and 250 added and removed lines combined. Check the diff before opening the PR. If a small task exceeds either cutoff, explain that GitHub will select full tests and ask before triggering them.
- For an approved full test, add `[full test]` to the PR title before opening it or run **Validate application** manually for the branch. Larger changes retain full coverage. Check the results before merging.
