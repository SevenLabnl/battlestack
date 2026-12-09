---
"battlestack": minor
---

- `nuxt4:prompts` 1.4.0: a prompt nobody edited now follows its default in
  code. Before, a changed default only changed what reset restored, and the
  app kept using the first version of every prompt. On boot and on `db:seed`,
  a prompt whose content still equals its stored default moves to the new
  default, gets a new version and is dropped from the prompt cache. A prompt
  edited by hand is never overwritten. When its default changes, the admin
  page marks it, shows your version next to the new default, and offers "Use
  new default" or "Keep my version", which hides the notice until the default
  changes again. A prompt that still holds an older default it was created
  with gets the same notice on the first boot after the update, so you can
  take the default it missed. Existing projects get a new nullable
  `prompts.default_reviewed` column via `battlestack pull`, which generates
  the migration; commit it with the pull. Until it is applied the prompts
  admin page errors and the boot sync logs a failure, while agents keep their
  current prompts.
