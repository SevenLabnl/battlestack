---
"battlestack": minor
---

- `nuxt4:mastra` 2.3.0: prompt defaults now live in one file per prompt,
  `server/prompts/<key>.md`, with `name` and `description` in frontmatter and
  the prompt text as the body. The file name is the key plus `.md`, dots
  included. A production build inlines these files into the server bundle and
  fails on a malformed one, so the Docker image, which only ships `.output`,
  still has them. The seed and Vitest read them from disk.
  `getDefaultPrompts()` keeps its name and return shape.
- `nuxt4:prompts` 1.4.0: new `pnpm prompts:export` brings prompts tuned in the
  admin back into code. It writes every prompt whose `content` differs from
  `default_content` to `server/prompts/<key>.md`, taking name and description
  from the row. It reads `NUXT_DATABASE_URL` (or `--database-url <url>`), only
  ever reads the database, and `--dry-run` lists what would change. Then
  commit and deploy.
- Existing projects: `battlestack pull` adds
  `server/prompts/agent.default.system.md`, the loader and the
  `prompts:export` script. An unedited `server/utils/prompts/defaults.ts` is
  replaced. If you added entries to it, pull either merges your copy with the
  new one in place, where your entries usually end in a conflict because the
  shipped entry next to them is gone, or, when it has no earlier upstream
  version to merge against, leaves your file as it is and stages the new one
  in `.battlestack/pull/`. Either way, move your entries into the `inCode`
  list of the new `getDefaultPrompts()`, or into their own
  `server/prompts/<key>.md`: both are read. A file wins over an `inCode` entry
  with the same key and logs a warning, so if you had changed the text of
  `agent.default.system` in `defaults.ts`, put that text in its `.md` file.
  Until the new `defaults.ts` is in place the `.md` files are not read, and
  `prompts:export` says so and exits with an error.
