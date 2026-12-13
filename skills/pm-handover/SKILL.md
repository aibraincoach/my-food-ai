---
name: pm-handover
description: Package repository Markdown and describe current work for a successor.
---

# PM handover mechanics

[Owner instructions](../../docs/owner-process-rules.md).
Packaging helper: skills/pm-handover/scripts/pack.sh. It accepts an output
directory and prints archive paths. A handover can describe the actual source
commit, observed main revision, unfinished work, evidence paths and access gaps.
The former fleet-specific publication, review and waiting restrictions are removed.

pack.sh includes all tracked Markdown in its ZIP, including
[owner-process-rules.md](../../docs/owner-process-rules.md). Its separately copied
PM-Operational-Rules file is a navigation stub, not a standalone current-policy
packet. Give successors the ZIP/current instructions as well; historical fleet
links to old rule numbers refer to Git history, not live admission gates.

## Prepare and verify a package

1. Record the observation cutoff, document commit and observed main revision.
   Read relevant GitHub PR/check/review state and current decisions; distinguish
   merged source, deployed behavior, pending work and unresolved evidence gaps.
2. Reconcile affected documents with that evidence, preserve unrelated edits,
   review the diff, and commit the document revision to package. Describe the
   actual publication status; use the current task's authorized scope.
3. From a clean checkout, run the helper with an output directory outside the
   repository. It packages tracked Markdown, not the whole checkout. Credentials,
   browser profiles, environment files and private exports do not belong in it.

~~~sh
skills/pm-handover/scripts/pack.sh <outside-output-directory>
~~~

4. Check ZIP CRC (unzip -t), compare its entry set with git ls-files -- '*.md',
   and compare each entry's SHA-256 with the corresponding blob in the packaged
   commit. Compare separate Wall/contracts/navigation copies with their ZIP
   entries byte for byte.
5. Write a manifest beside the archive with document commit, observed main SHA,
   UTC/local observation times, archive hash, per-file hashes and verification
   results. Report archive/manifest paths, publication status, open work and
   remaining evidence gaps to the successor.

These are useful packaging steps, not extra owner approval or fleet admission
conditions. A dated observation remains dated; packaging does not verify live
production behavior or complete unfinished reviews.
