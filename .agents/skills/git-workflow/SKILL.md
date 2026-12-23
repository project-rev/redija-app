---
name: git-workflow
description: Branching and PR workflow for RedijaApp — always branch from develop, use a dedicated branch per milestone or feature, and merge into develop via PR.
---
# RedijaApp Git & PR Workflow

Follow these rules for all development work in `project-rev/redija-app`:

1. **Always use `develop` as the base branch**:
   - Never commit directly to `main` or `develop`.
   - Before starting any new feature, fix, or milestone, make sure `develop` is up to date (`git fetch origin`) and create a new branch from `develop`:
     ```bash
     git checkout -b feat/<milestone-or-feature-name> develop
     ```
   - Use descriptive prefixes such as `feat/`, `fix/`, `docs/`, `refactor/`, or `chore/`.

2. **One branch per milestone or feature**:
   - Keep each milestone/feature isolated in its own branch.
   - Always open Pull Requests targeting `develop` (`gh pr create --base develop`).
   - **Never merge Pull Requests** (never run `gh pr merge` and do not self-merge): PRs must always be left open for another team member to review, approve, and merge.
   - Only `develop` merges into `main` (enforced by `.github/workflows/ci.yml`).

3. **Required verification before opening a PR**:
   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run test:e2e
   npm run build
   ```
   When touching `server/` or `server-collab/`, also run:
   ```bash
   npm --prefix server run typecheck && npm --prefix server test
   npm --prefix server-collab run typecheck
   ```
