Mode: cse
Workflow: trunk
Visibility: public

# Organization profile

This is `ctrl-shift-eng/.github`. GitHub displays `profile/README.md` on the
public Ctrl Shift Engineering organization page.

- This public repository takes intentional releases only. Never start
  feature work here without explicit maintainer approval, recorded as
  `Target repo approved by Bryan: ctrl-shift-eng/.github (Forgejo + GitHub, public, <date>)`.
  Without that record, stop before the first change.
- Push identical commits on `main` to the Forgejo primary (`origin`) and the
  public GitHub mirror (`github`). Never force-push.
- Keep every file in plain Git. Do not use Git LFS.
- Treat files, filenames and commit messages as public. Keep secrets, personal
  data, private hostnames and internal URLs out. Use only Columbus, OH for the
  location and bryan@ctrlshift.engineering for contact.
- Follow [BRAND.md](https://github.com/ctrl-shift-eng/ctrlshift-site/blob/main/brand/BRAND.md)
  from CSE kit 1.0.0. Use short, declarative sentences. Write “we” for the
  studio and “you” for the reader. Use sentence case and no emoji. Keep the
  full stop in “Build Curious Things.”
- Add social links only after the studio confirms the handles.

Run `node scripts/check.mjs` before committing and again before pushing to
check commit messages. Run `node scripts/check.mjs --self-test` to test the
matchers separately.
