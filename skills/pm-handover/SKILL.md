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
