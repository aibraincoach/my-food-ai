# My Food AI

Current sourced owner instructions: [docs/owner-process-rules.md](docs/owner-process-rules.md).
Perplexity reviews every code PR at its final pushed head through server Firefox over WebDriver BiDi.

Shared-server heavy jobs use the shared heavy lock, nice19, bounded CPU affinity
and one worker, and clean up what they start. Under load reduce parallelism;
after a kill investigate and run lighter rather than repeating the same launch.
See [runner controls](docs/testing.md).
