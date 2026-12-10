# Controlled worker seam

The factory owns claim → format → deliver → finish. Its runtime graph contains only the core, canonical io-error helper, mail/contract helpers and brand data. Configuration and transport are explicit inputs. The production wrapper uses lazy configuration with SAME_AUTH_SENDER_VERIFIED=false; no sender activation is included.

The local controlled adapter calls the actual claim/begin/finish SQL functions; only transport outcomes are injected. Accepted, pre-handoff failure and post-handoff uncertainty remain distinct. Transient claim failures preserve HTTP/transport retry classification; a lost finish acknowledgement cannot repeat a completed send. Native fixtures are disposable and their logs establish executed coverage. They do not prove configured production SMTP, an inbox receipt or Auth-sender mapping.
