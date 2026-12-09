## Long runs, long waits, long collections

If there is ever a question about whether to do a long run, a long wait, a long collection of data, an observation window, a soak, a sampler, or anything that takes hours:
1. Until authorized, flag it as the first line of the report: "LONG RUN FLAGGED AND SKIPPED: <what it is, how many hours>".
2. Skip it completely until the PM confirms its necessity in writing. Do not leave it running or hold a report, merge or handover for it. A plan containing it is not a confirmation.
3. The PM's written confirmation is sufficient under RT's Nov 30 ruling: "Long runs are the PM's decision, including the test run, but be very careful because we have a bot that is monitoring the system. And if you go too long or burn too much processor, memory, or whatever, we will fucking shut you down in a moment with a goddamn sledgehammer."
4. If unsure whether something counts, treat it as a long run and apply the same gate.

Every authorized run remains subject to RT’s rule 10 in `/home/opc/pm/my-food-ai/decisions/OWNER-RULINGS-2026-11-16.md`: "server load never stops work. When the server is busy, the team runs fewer jobs at once, never zero." Keep one heavy job under the shared lock, nice 19, bounded CPU affinity, one worker, and cleanup of everything started. Obey any tighter limits in the PM’s order; never probe or work around enforcement. Under RT’s #1550 instruction, if a job is killed, pull back from parallel to less parallel to serial and run it lighter; never retry it the same way. Check or restore any production write before restarting.

Source: RT's verbatim Nov 30 long-run ruling recorded in rule 7, relayed in PM order `qitem-20261130141616-bbbbf4e124aaad85`.
